"""A department on every account: the staff list's for a linked account (locked), chosen from the list otherwise."""
import pytest
from fastapi.testclient import TestClient

import app.routers.access_requests as access_requests
from app.main import app
from app.models import User
from app.security import hash_password
from tests.staff_helpers import seed_csv

CSV = ("Employee No. (new),Employee Name,Position / Job Title,Organization Unit/ Department,Sub Department,"
       "Work Location,Employee No. (old),Email\n"
       "00081001,Dept A,Clerk,Sales,,Yangon,,dept.a@pahtama.com\n"
       "00081002,Dept B,Clerk,Finance,,Yangon,,dept.b@pahtama.com\n"
       "00081003,Dept C,Clerk,Sales,,Yangon,,dept.c@pahtama.com\n"
       "00081004,Dept D,Clerk,,,Yangon,,dept.d@pahtama.com\n").encode()
USERS = "/api/admin/users"
LOCKED = "This account's name, email and department come from the staff list"
REDIRECT = "http://dept.local/callback"


@pytest.fixture()
def admin_client(client, db_session):
    assert client.post("/api/auth/login", json={"username": "admin@pahtama.com", "password": "test-admin-pass"}).status_code == 200
    seed_csv(CSV)
    return client


def create_employee(c, username, employee_no, **kw):
    return c.post(USERS, json={"username": username, "employee_no": employee_no, "password": "Temp-pass-1", **kw})


def create_other(c, username, **kw):
    body = {"username": username, "full_name": username, "email": f"{username}@pahtama.com",
            "not_staff_reason": "older account", "password": "Temp-pass-1", **kw}
    return c.post(USERS, json=body)


def patch(c, uid, **kw):
    return c.patch(f"{USERS}/{uid}", json=kw)


def test_create_from_employee_sets_department(admin_client):
    r = create_employee(admin_client, "dept.one", "00081001")
    assert r.status_code == 201, r.text
    assert r.json()["department"] == "Sales"
    assert admin_client.get(f"{USERS}/{r.json()['id']}").json()["department"] == "Sales"
    assert any(u["department"] == "Sales" for u in admin_client.get(USERS).json() if u["username"] == "dept.one")


def test_employee_without_department_has_none(admin_client):
    r = create_employee(admin_client, "dept.two", "00081004")
    assert r.status_code == 201 and r.json()["department"] is None


def test_create_with_employee_no_and_department_is_refused(admin_client):
    assert create_employee(admin_client, "dept.three", "00081001", department="Sales").status_code == 422


def test_not_staff_create_department(admin_client):
    ok = create_other(admin_client, "dept.four", department="Finance")
    assert ok.status_code == 201 and ok.json()["department"] == "Finance"
    bad = create_other(admin_client, "dept.five", department="Made Up")
    assert bad.status_code == 400 and bad.json()["detail"] == "Unknown department"
    none = create_other(admin_client, "dept.six")
    assert none.status_code == 201 and none.json()["department"] is None


def test_linking_sets_department(admin_client):
    u = create_other(admin_client, "dept.seven", department="Finance").json()
    r = patch(admin_client, u["id"], employee_no="00081001")
    assert r.status_code == 200, r.text
    assert r.json()["department"] == "Sales"


def test_linked_department_is_locked(admin_client):
    u = create_employee(admin_client, "dept.eight", "00081001").json()
    r = patch(admin_client, u["id"], department="Finance")
    assert r.status_code == 400 and r.json()["detail"] == LOCKED
    assert patch(admin_client, u["id"], department="Sales").status_code == 200  # an unchanged form is fine
    assert admin_client.get(f"{USERS}/{u['id']}").json()["department"] == "Sales"


def test_unlinked_department_can_be_set_and_cleared(admin_client):
    u = create_other(admin_client, "dept.nine").json()
    r = patch(admin_client, u["id"], department="Finance")
    assert r.status_code == 200 and r.json()["department"] == "Finance"
    r = patch(admin_client, u["id"], department="")
    assert r.status_code == 200 and r.json()["department"] is None
    bad = patch(admin_client, u["id"], department="Made Up")
    assert bad.status_code == 400 and bad.json()["detail"] == "Unknown department"


def test_unlinking_keeps_the_department(admin_client):
    u = create_employee(admin_client, "dept.ten", "00081001").json()
    r = patch(admin_client, u["id"], employee_no="", email="dept.ten@pahtama.com")
    assert r.status_code == 200 and r.json()["department"] == "Sales"
    assert patch(admin_client, u["id"], department="").json()["department"] is None


@pytest.fixture()
def system(admin_client):
    access_requests._recent.clear()
    s = admin_client.post("/api/admin/applications", json={"name": "Dept System", "redirect_uris": [REDIRECT]}).json()
    admin_client.patch(f"/api/admin/applications/{s['id']}", json={"allow_access_requests": True})
    s["role_id"] = admin_client.post(f"/api/admin/applications/{s['id']}/roles", json={"name": "viewer"}).json()["id"]
    yield s
    admin_client.delete(f"/api/admin/applications/{s['id']}")
    access_requests._recent.clear()


def _request_and_approve(c, system, employee_no, **kw):
    assert c.post("/api/access-requests", json={"application_id": system["id"], "employee_no": employee_no}
                  ).status_code == 202
    req = c.get("/api/admin/access-requests?status=open").json()[0]
    return c.post(f"/api/admin/access-requests/{req['id']}/approve", json={"role_id": system["role_id"], **kw})


def test_approve_new_account_sets_department(admin_client, system, monkeypatch):
    monkeypatch.setattr(access_requests, "send_mail", lambda *a, **k: True)
    r = _request_and_approve(admin_client, system, "00081002", username="dept.new", password="Temp-pass-1")
    assert r.status_code == 200, r.text
    user = next(u for u in admin_client.get(USERS).json() if u["username"] == "dept.new")
    assert user["department"] == "Finance"


def test_approve_linking_existing_account_sets_department(admin_client, system, db_session, monkeypatch):
    monkeypatch.setattr(access_requests, "send_mail", lambda *a, **k: True)
    db_session.add(User(username="dept.old", full_name="Old", email="dept.c@pahtama.com", department="Finance",
                        password_hash=hash_password("Temp-pass-1"), not_staff_reason="before the list"))
    db_session.commit()
    uid = db_session.query(User).filter(User.username == "dept.old").one().id
    r = _request_and_approve(admin_client, system, "00081003")
    assert r.status_code == 200, r.text
    assert admin_client.get(f"{USERS}/{uid}").json()["department"] == "Sales"


def test_departments_endpoint(admin_client):
    r = admin_client.get("/api/admin/employees/departments")
    assert r.status_code == 200
    assert r.json() == sorted(set(r.json()))
    assert {"Finance", "Sales"} <= set(r.json()) and "" not in r.json()
    assert r.json().count("Sales") == 1
    with TestClient(app) as public:
        assert public.get("/api/admin/employees/departments").status_code == 401
