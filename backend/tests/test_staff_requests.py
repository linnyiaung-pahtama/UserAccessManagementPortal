"""Request access by Employee No. or email; approval links or creates the employee's account."""
import pytest

import app.routers.access_requests as access_requests
from app.models import AccessRequest, AuditLog, Employee, User
from app.security import hash_password
from tests.staff_helpers import seed_csv

HEADER = "Employee No. (new),Employee Name,Position / Job Title,Organization Unit/ Department,Sub Department," \
         "Work Location,Employee No. (old),Email\n"
L1 = "00070001,A,Clerk,Sales,North,Yangon,1001,a@pahtama.com\n"
L2 = "00070002,B,Manager,Finance,,Yangon,1002,#N/A\n"
L3 = "00070003,C,Driver,Logistics,,Mandalay,,c@pahtama.com\n"
CSV_A = (HEADER + L1 + L2 + L3).encode()
ADM = "/api/admin/access-requests"
REDIRECT = "http://req.local/callback"
NOT_FOUND = "We couldn't find you on the staff list. Ask your manager or IT."


@pytest.fixture()
def admin_client(client, db_session, monkeypatch):
    access_requests._recent.clear()
    mails = []
    monkeypatch.setattr(access_requests, "send_mail", lambda to, subject, body: mails.append((to, subject)) or True)
    client.mails = mails
    assert client.post("/api/auth/login", json={"username": "admin@pahtama.com", "password": "test-admin-pass"}).status_code == 200
    yield client
    access_requests._recent.clear()


@pytest.fixture()
def system(admin_client):
    s = admin_client.post("/api/admin/applications", json={"name": "Staff Req System", "redirect_uris": [REDIRECT]}).json()
    admin_client.patch(f"/api/admin/applications/{s['id']}", json={"allow_access_requests": True})
    role = admin_client.post(f"/api/admin/applications/{s['id']}/roles", json={"name": "viewer"}).json()
    s["role_id"] = role["id"]
    yield s
    admin_client.delete(f"/api/admin/applications/{s['id']}")


def imp(c, data):
    seed_csv(data)


def ask(c, system, **kw):
    return c.post("/api/access-requests", json={"application_id": system["id"], **kw})


def open_requests(c):
    return c.get(f"{ADM}?status=open").json()


def approve(c, req, system, **kw):
    return c.post(f"{ADM}/{req['id']}/approve", json={"role_id": system["role_id"], **kw})


def test_request_by_employee_no_without_email(admin_client, system):
    imp(admin_client, CSV_A)
    assert ask(admin_client, system, employee_no="00070002").status_code == 202
    req = open_requests(admin_client)[0]
    assert req["employee_name"] == "B" and req["employee_no"] == "00070002" and req["email"] is None
    assert req["department"] == "Finance"
    assert admin_client.mails[-1][1] == "Access request: B (00070002) for Staff Req System"


def test_request_by_email_finds_employee(admin_client, system):
    imp(admin_client, CSV_A)
    assert ask(admin_client, system, email="A@pahtama.com").status_code == 202
    req = open_requests(admin_client)[0]
    assert req["employee_no"] == "00070001" and req["email"] == "a@pahtama.com"


def test_unknown_employee_told_plainly(admin_client, system):
    imp(admin_client, CSV_A)
    r = ask(admin_client, system, employee_no="09999999")
    assert r.status_code == 404 and r.json()["detail"] == NOT_FOUND
    r = ask(admin_client, system, email="nobody@pahtama.com")
    assert r.status_code == 404 and r.json()["detail"] == NOT_FOUND
    assert open_requests(admin_client) == []


def test_employee_no_with_someone_elses_email_is_refused(admin_client, system):
    imp(admin_client, CSV_A)
    r = ask(admin_client, system, employee_no="00070001", email="attacker@pahtama.com")
    assert r.status_code == 404 and r.json()["detail"] == NOT_FOUND
    assert open_requests(admin_client) == []
    # the employee's own address (any case) is fine, and the stored email is the list's
    assert ask(admin_client, system, employee_no="00070001", email="A@Pahtama.com").status_code == 202
    assert open_requests(admin_client)[0]["email"] == "a@pahtama.com"


def test_entered_email_ignored_when_list_has_none(admin_client, system):
    imp(admin_client, CSV_A)  # 00070002 has no email on the list
    assert ask(admin_client, system, employee_no="00070002", email="attacker@pahtama.com").status_code == 202
    req = open_requests(admin_client)[0]
    assert req["email"] is None
    before = len(admin_client.mails)
    r = approve(admin_client, req, system, username="00070002", password="Temp-pass-1")
    assert r.status_code == 200 and r.json()["emailed"] is False
    assert len(admin_client.mails) == before
    users = [u for u in admin_client.get("/api/admin/users?q=00070002").json() if u["username"] == "00070002"]
    assert users[0]["email"] is None


def test_approve_refuses_employee_not_on_list(admin_client, system, db_session):
    imp(admin_client, CSV_A)
    ask(admin_client, system, employee_no="00070001")
    req = open_requests(admin_client)[0]
    db_session.query(Employee).filter(Employee.employee_no == "00070001").one().on_list = False
    db_session.commit()
    r = approve(admin_client, req, system, username="a.new", password="Temp-pass-1")
    assert r.status_code == 400
    assert not [u for u in admin_client.get("/api/admin/users?q=a.new").json() if u["username"] == "a.new"]


def test_approve_new_account_takes_name_from_staff_list(admin_client, system):
    imp(admin_client, CSV_A)
    ask(admin_client, system, employee_no="00070003")
    req = open_requests(admin_client)[0]
    r = approve(admin_client, req, system, username="c.new", password="Temp-pass-1", full_name="Someone Else")
    assert r.status_code == 200, r.text
    d = admin_client.get(f"/api/admin/users/{r.json()['user_id']}").json()
    assert d["full_name"] == "C" and d["email"] == "c@pahtama.com"


def test_needs_employee_no_or_email(admin_client, system):
    assert ask(admin_client, system).status_code == 422


def test_not_found_counts_toward_rate_limit(admin_client, system):
    codes = [ask(admin_client, system, employee_no="09999999").status_code
             for _ in range(access_requests.LIMIT_PER_PERSON_PER_HOUR + 1)]
    assert codes == [404] * access_requests.LIMIT_PER_PERSON_PER_HOUR + [429]


def test_duplicate_open_request_not_repeated(admin_client, system):
    imp(admin_client, CSV_A)
    assert ask(admin_client, system, employee_no="00070002").status_code == 202
    assert ask(admin_client, system, employee_no="00070002").status_code == 202
    assert len(open_requests(admin_client)) == 1


def test_approve_links_existing_unlinked_account(admin_client, system, db_session):
    imp(admin_client, CSV_A)
    db_session.add(User(username="a.old", full_name="A Old", email="a@pahtama.com",
                        password_hash=hash_password("Temp-pass-1"), not_staff_reason="before the list"))
    db_session.commit()
    uid = db_session.query(User).filter(User.username == "a.old").one().id
    ask(admin_client, system, employee_no="00070001", email="a@pahtama.com")
    req = open_requests(admin_client)[0]
    assert req["user_id"] == uid  # shown as the account to receive the role
    r = approve(admin_client, req, system)
    assert r.status_code == 200, r.text
    assert r.json()["username"] == "a.old" and r.json()["current_roles"] == ["viewer"]
    d = admin_client.get(f"/api/admin/users/{uid}").json()
    assert d["employee_no"] == "00070001" and d["not_staff_reason"] is None
    assert d["full_name"] == "A"  # takes the staff list's name ("A Old" before)
    assert "user.link_employee" in {a.action for a in db_session.query(AuditLog).filter(AuditLog.target == "a.old")}
    assert admin_client.mails[-1] == (["a@pahtama.com"], "Your access to Staff Req System is approved")


def test_approve_uses_account_linked_to_employee(admin_client, system):
    imp(admin_client, CSV_A)
    u = admin_client.post("/api/admin/users", json={
        "username": "a.linked", "employee_no": "00070001", "password": "Temp-pass-1"}).json()
    ask(admin_client, system, employee_no="00070001")
    req = open_requests(admin_client)[0]
    r = approve(admin_client, req, system)
    assert r.status_code == 200 and r.json()["user_id"] == u["id"]
    assert len(admin_client.get("/api/admin/users?q=a.linked").json()) == 1


def test_legacy_email_only_request_finds_account_linked_to_employee(admin_client, system, db_session):
    imp(admin_client, CSV_A)
    u = User(username="a.old", full_name="A Old", email="a@pahtama.com", employee_no="00070001",
             password_hash=hash_password("Temp-pass-1"))
    db_session.add(u)
    db_session.commit()
    uid = u.id
    db_session.add(AccessRequest(email="a@pahtama.com", application_id=system["id"]))  # filed before Employee No.
    db_session.commit()
    req = open_requests(admin_client)[0]
    assert req["employee_no"] is None and req["user_id"] == uid and req["username"] == "a.old"
    r = approve(admin_client, req, system)
    assert r.status_code == 200, r.text
    assert r.json()["user_id"] == uid and r.json()["current_roles"] == ["viewer"]
    assert len(db_session.query(User).filter(User.email == "a@pahtama.com").all()) == 1
    db_session.expire_all()
    assert db_session.get(AccessRequest, req["id"]).employee_no == "00070001"


def test_legacy_email_only_request_for_person_not_on_list_is_refused(admin_client, system, db_session):
    imp(admin_client, CSV_A)
    db_session.add(AccessRequest(email="nobody@pahtama.com", application_id=system["id"]))
    db_session.commit()
    req = open_requests(admin_client)[0]
    r = approve(admin_client, req, system, username="nobody", password="Temp-pass-1")
    assert r.status_code == 400
    assert not db_session.query(User).filter(User.username == "nobody").all()


def test_approve_without_email_creates_linked_account(admin_client, system):
    imp(admin_client, CSV_A)
    ask(admin_client, system, employee_no="00070002")
    req = open_requests(admin_client)[0]
    mails_before = len(admin_client.mails)
    # an account needs a username and a temporary password
    assert approve(admin_client, req, system).status_code == 400
    # an 8-digit username must be the employee's own number
    assert approve(admin_client, req, system, username="00070003", password="Temp-pass-1").status_code == 400
    r = approve(admin_client, req, system, username="00070002", password="Temp-pass-1")
    assert r.status_code == 200, r.text
    assert r.json()["emailed"] is False
    assert len(admin_client.mails) == mails_before  # nobody to write to
    users = [u for u in admin_client.get("/api/admin/users?q=00070002").json() if u["username"] == "00070002"]
    assert len(users) == 1 and users[0]["email"] is None and users[0]["employee_no"] == "00070002"
    assert users[0]["full_name"] == "B"


def test_decline_without_email_sends_nothing(admin_client, system):
    imp(admin_client, CSV_A)
    ask(admin_client, system, employee_no="00070002")
    req = open_requests(admin_client)[0]
    before = len(admin_client.mails)
    r = admin_client.post(f"{ADM}/{req['id']}/decline", json={"reason": "no"})
    assert r.status_code == 200 and r.json()["emailed"] is False
    assert len(admin_client.mails) == before


def test_admin_notification_skips_admins_without_email(admin_client, system, db_session):
    imp(admin_client, CSV_A)
    db_session.add(User(username="noemail.admin", full_name="N", employee_no=None, email=None, is_admin=True,
                        password_hash=hash_password("Temp-pass-1"), not_staff_reason="x"))
    db_session.commit()
    ask(admin_client, system, employee_no="00070001")
    assert None not in admin_client.mails[-1][0]
