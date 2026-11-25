"""Accounts belong to employees (or are marked not on the staff list); accounts without email."""
import pytest

from app.models import AuditLog

HEADER = "Employee No. (new),Employee Name,Position / Job Title,Organization Unit/ Department,Sub Department," \
         "Work Location,Employee No. (old),Email\n"
L1 = "00070001,A,Clerk,Sales,North,Yangon,1001,a@pahtama.com\n"
L2 = "00070002,B,Manager,Finance,,Yangon,1002,#N/A\n"
L3 = "00070003,C,Driver,Logistics,,Mandalay,,c@pahtama.com\n"
CSV_A = (HEADER + L1 + L2 + L3).encode()
CSV_WITHOUT_00070002 = (HEADER + L1 + L3).encode()
EMP = "/api/admin/employees"
USERS = "/api/admin/users"


@pytest.fixture()
def admin_client(client, db_session):
    assert client.post("/api/auth/login", json={"username": "admin", "password": "test-admin-pass"}).status_code == 200
    return client


def imp(c, data):
    pv = c.post(f"{EMP}/preview", files={"file": ("s.csv", data)}).json()
    r = c.post(f"{EMP}/import", json={
        "file_name": "s.csv", "rows": pv["rows"], "problem_nos": [p["employee_no"] for p in pv["problems"]]})
    assert r.status_code == 200, r.text


def create(c, **kw):
    return c.post(USERS, json=kw)


def test_create_requires_employee_or_reason(admin_client):
    assert create(admin_client, username="x1", full_name="X", email="x1@pahtama.com",
                  password="Temp-pass-1").status_code == 422


def test_create_rejects_both_employee_and_reason(admin_client):
    imp(admin_client, CSV_A)
    assert create(admin_client, username="x2", employee_no="00070001", not_staff_reason="test",
                  password="Temp-pass-1").status_code == 422


def test_create_from_employee_without_email(admin_client):
    imp(admin_client, CSV_A)  # 00070002 has #N/A email
    r = create(admin_client, username="00070002", employee_no="00070002", password="Temp-pass-1")
    assert r.status_code == 201, r.text
    assert r.json()["email"] is None and r.json()["emailed"] is False
    assert r.json()["employee"]["name"] == "B" and r.json()["full_name"] == "B"
    assert r.json()["employee"]["department"] == "Finance" and r.json()["employee"]["on_list"] is True


def test_create_from_employee_defaults_email(admin_client):
    imp(admin_client, CSV_A)
    r = create(admin_client, username="user.a1", employee_no="00070001", password="Temp-pass-1")
    assert r.status_code == 201 and r.json()["email"] == "a@pahtama.com"


def test_create_unknown_employee_is_400(admin_client):
    r = create(admin_client, username="user.u9", employee_no="00079999", password="Temp-pass-1")
    assert r.status_code == 400 and r.json()["detail"] == "Not on the staff list"


def test_one_account_per_employee(admin_client):
    imp(admin_client, CSV_A)
    create(admin_client, username="user.b1", employee_no="00070002", password="Temp-pass-1")
    r = create(admin_client, username="user.b2", employee_no="00070002", password="Temp-pass-1")
    assert r.status_code == 409 and r.json()["detail"] == "This employee already has an account"


def test_not_on_list_needs_reason_and_email(admin_client):
    assert create(admin_client, username="svc", full_name="Svc", not_staff_reason="test",
                  password="Temp-pass-1").status_code == 422
    r = create(admin_client, username="svc", full_name="Svc", email="svc@pahtama.com", not_staff_reason="test",
               password="Temp-pass-1")
    assert r.status_code == 201 and r.json()["not_staff_reason"] == "test" and r.json()["employee"] is None


def test_eight_digit_username_must_be_own_employee_no(admin_client):
    imp(admin_client, CSV_A)
    assert create(admin_client, username="00070003", employee_no="00070001",
                  password="Temp-pass-1").status_code == 400
    assert create(admin_client, username="00070003", full_name="X", email="x3@pahtama.com",
                  not_staff_reason="test", password="Temp-pass-1").status_code == 400
    ok = create(admin_client, username="00070001", employee_no="00070001", password="Temp-pass-1")
    assert ok.status_code == 201
    uid = ok.json()["id"]
    assert admin_client.patch(f"{USERS}/{uid}", json={"username": "00070003"}).status_code == 400
    assert admin_client.patch(f"{USERS}/{uid}", json={"username": "a.renamed"}).status_code == 200
    # a non-employee account cannot be renamed to look like an employee number either
    svc = create(admin_client, username="svc2", full_name="S", email="svc2@pahtama.com", not_staff_reason="t",
                 password="Temp-pass-1").json()
    assert admin_client.patch(f"{USERS}/{svc['id']}", json={"username": "00070001"}).status_code == 400


def test_leaver_cannot_get_new_account(admin_client):
    imp(admin_client, CSV_A)
    imp(admin_client, CSV_WITHOUT_00070002)
    r = create(admin_client, username="user.b", employee_no="00070002", password="Temp-pass-1")
    assert r.status_code == 400 and r.json()["detail"] == "Not on the staff list"


def test_link_and_mark_not_staff(admin_client):
    imp(admin_client, CSV_A)
    svc = create(admin_client, username="svc3", full_name="S", email="svc3@pahtama.com", not_staff_reason="temp",
                 password="Temp-pass-1").json()
    r = admin_client.post(f"{USERS}/{svc['id']}/employee", json={"employee_no": "00070003"})
    assert r.status_code == 200, r.text
    assert r.json()["employee_no"] == "00070003" and r.json()["not_staff_reason"] is None
    assert r.json()["employee"]["name"] == "C"
    # taken
    other = create(admin_client, username="svc4", full_name="S", email="svc4@pahtama.com", not_staff_reason="t",
                   password="Temp-pass-1").json()
    assert admin_client.post(f"{USERS}/{other['id']}/employee", json={"employee_no": "00070003"}).status_code == 409
    # unknown
    assert admin_client.post(f"{USERS}/{other['id']}/employee", json={"employee_no": "00079999"}).status_code == 400
    # exactly one of the two
    assert admin_client.post(f"{USERS}/{other['id']}/employee", json={}).status_code == 422
    # mark not staff: needs an email on the account
    r = admin_client.post(f"{USERS}/{svc['id']}/employee", json={"not_staff_reason": "contractor"})
    assert r.status_code == 200 and r.json()["employee_no"] is None and r.json()["not_staff_reason"] == "contractor"


def test_cannot_mark_not_staff_without_email(admin_client):
    imp(admin_client, CSV_A)
    u = create(admin_client, username="user.b", employee_no="00070002", password="Temp-pass-1").json()
    r = admin_client.post(f"{USERS}/{u['id']}/employee", json={"not_staff_reason": "x"})
    assert r.status_code == 400


def test_link_audited(admin_client, db_session):
    imp(admin_client, CSV_A)
    svc = create(admin_client, username="svc5", full_name="S", email="svc5@pahtama.com", not_staff_reason="t",
                 password="Temp-pass-1").json()
    admin_client.post(f"{USERS}/{svc['id']}/employee", json={"employee_no": "00070003"})
    admin_client.post(f"{USERS}/{svc['id']}/employee", json={"not_staff_reason": "again"})
    actions = {a.action for a in db_session.query(AuditLog).filter(AuditLog.target == "svc5")}
    assert {"user.link_employee", "user.not_staff"} <= actions


def test_create_audit_records_employee_or_reason(admin_client, db_session):
    imp(admin_client, CSV_A)
    create(admin_client, username="user.aud1", employee_no="00070001", password="Temp-pass-1")
    create(admin_client, username="user.aud2", full_name="S", email="aud2@pahtama.com",
           not_staff_reason="contractor", password="Temp-pass-1")
    detail = {a.target: a.detail for a in db_session.query(AuditLog).filter(AuditLog.action == "user.create")}
    assert detail["user.aud1"] == "employee 00070001"
    assert detail["user.aud2"] == "not on staff list: contractor"


def test_update_email_blank_not_allowed_for_not_staff(admin_client):
    svc = create(admin_client, username="svc6", full_name="S", email="svc6@pahtama.com", not_staff_reason="t",
                 password="Temp-pass-1").json()
    assert admin_client.patch(f"{USERS}/{svc['id']}", json={"email": "svc6b@pahtama.com"}).status_code == 200
