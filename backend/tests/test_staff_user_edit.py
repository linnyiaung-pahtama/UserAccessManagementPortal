"""Setting an existing account's Employee No. on its user page (PATCH /api/admin/users/{id})."""
import pytest
from sqlalchemy import select

from app.models import AuditLog
from tests.staff_helpers import seed_csv

CSV = ("Employee No. (new),Employee Name,Position / Job Title,Organization Unit/ Department,Sub Department,"
       "Work Location,Employee No. (old),Email\n"
       "00071001,Edit A,Clerk,Sales,,Yangon,,edit.a@pahtama.com\n"
       "00071002,Edit B,Clerk,Sales,,Yangon,,#N/A\n").encode()
USERS = "/api/admin/users"


@pytest.fixture()
def admin_client(client, db_session):
    assert client.post("/api/auth/login", json={"username": "admin@pahtama.com", "password": "test-admin-pass"}).status_code == 200
    seed_csv(CSV)
    return client


def make(c, username, **kw):
    body = {"username": username, "full_name": username, "email": f"{username}@pahtama.com",
            "not_staff_reason": "older account", "password": "Temp-pass-1", **kw}
    r = c.post(USERS, json=body)
    assert r.status_code == 201, r.text
    return r.json()


def patch(c, uid, **kw):
    return c.patch(f"{USERS}/{uid}", json=kw)


def test_set_employee_no_links_and_clears_reason(admin_client, db_session):
    u = make(admin_client, "edit.one")
    r = patch(admin_client, u["id"], employee_no="00071001")
    assert r.status_code == 200, r.text
    assert r.json()["employee_no"] == "00071001" and r.json()["not_staff_reason"] is None
    assert r.json()["employee"]["name"] == "Edit A"
    log = db_session.scalars(select(AuditLog).where(AuditLog.action == "user.update")
                             .order_by(AuditLog.id.desc())).first()
    assert "Employee No. none -> 00071001" in log.detail


def test_linking_takes_name_and_email_from_staff_list(admin_client):
    u = make(admin_client, "edit.ten")  # own name and email
    r = patch(admin_client, u["id"], employee_no="00071001")
    assert r.json()["full_name"] == "Edit A" and r.json()["email"] == "edit.a@pahtama.com"
    r = patch(admin_client, u["id"], employee_no="00071002")  # an employee with no email on the list
    assert r.status_code == 200 and r.json()["full_name"] == "Edit B" and r.json()["email"] is None


def test_linked_account_name_and_email_are_locked(admin_client):
    u = make(admin_client, "edit.eleven")
    assert patch(admin_client, u["id"], employee_no="00071001").status_code == 200
    for change in ({"full_name": "Someone Else"}, {"email": "other@pahtama.com"}):
        r = patch(admin_client, u["id"], **change)
        assert r.status_code == 400, change
        assert r.json()["detail"] == "This account's name, email and department come from the staff list"
    # sending the list's own values (as an unchanged form would) is fine
    assert patch(admin_client, u["id"], full_name="Edit A", email="edit.a@pahtama.com").status_code == 200
    # after removing the link they can be edited again
    assert patch(admin_client, u["id"], employee_no="").status_code == 200
    assert patch(admin_client, u["id"], full_name="Free Again").json()["full_name"] == "Free Again"


def test_linking_to_email_used_by_another_account_is_409(admin_client):
    make(admin_client, "edit.a")  # owns edit.a@pahtama.com, the email of employee 00071001
    u = make(admin_client, "edit.twelve")
    r = patch(admin_client, u["id"], employee_no="00071001")
    assert r.status_code == 409


def test_then_signs_in_with_employee_no(admin_client, client):
    u = make(admin_client, "edit.two")
    assert patch(admin_client, u["id"], employee_no="00071001").status_code == 200
    client.post("/api/auth/logout")
    assert client.post("/api/auth/login", json={"username": "00071001", "password": "Temp-pass-1"}).status_code == 200


def test_unknown_employee_no_is_400(admin_client):
    u = make(admin_client, "edit.three")
    r = patch(admin_client, u["id"], employee_no="00079998")
    assert r.status_code == 400 and r.json()["detail"] == "Not on the staff list"


def test_employee_no_already_used_is_409(admin_client):
    a = make(admin_client, "edit.four")
    b = make(admin_client, "edit.five")
    assert patch(admin_client, a["id"], employee_no="00071001").status_code == 200
    r = patch(admin_client, b["id"], employee_no="00071001")
    assert r.status_code == 409 and r.json()["detail"] == "This employee already has an account"


def test_not_eight_digits_is_422(admin_client):
    u = make(admin_client, "edit.six")
    assert patch(admin_client, u["id"], employee_no="7001").status_code == 422


def test_empty_removes_link_when_account_has_email(admin_client):
    u = make(admin_client, "edit.seven")
    assert patch(admin_client, u["id"], employee_no="00071001").status_code == 200
    r = patch(admin_client, u["id"], employee_no="")
    assert r.status_code == 200 and r.json()["employee_no"] is None


def test_no_email_account_must_keep_employee_no(admin_client):
    r = admin_client.post(USERS, json={"username": "edit.eight", "employee_no": "00071002", "password": "Temp-pass-1"})
    assert r.status_code == 201 and r.json()["email"] is None
    r = patch(admin_client, r.json()["id"], employee_no="")
    assert r.status_code == 400 and r.json()["detail"] == "An account without an email must keep its Employee No."


def test_eight_digit_username_must_match_new_employee_no(admin_client):
    u = make(admin_client, "edit.nine")
    assert patch(admin_client, u["id"], username="00071001").status_code == 400  # not linked yet
    r = patch(admin_client, u["id"], employee_no="00071001", username="00071001")  # both at once is fine
    assert r.status_code == 200 and r.json()["username"] == "00071001"
