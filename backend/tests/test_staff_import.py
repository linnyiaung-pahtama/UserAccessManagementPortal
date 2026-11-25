"""Staff list: preview, import, leavers and linking accounts by email."""
import pytest

from app.models import AuditLog, Employee, User

HEADER = "Employee No. (new),Employee Name,Position / Job Title,Organization Unit/ Department,Sub Department," \
         "Work Location,Employee No. (old),Email\n"
L1 = "00070001,Person A,Clerk,Sales,North,Yangon,1001,a@pahtama.com\n"
L2 = "00070002,Person B,Manager,Finance,,Yangon,1002,b@pahtama.com\n"
L3 = "00070003,Person C,Driver,Logistics,,Mandalay,,c@pahtama.com\n"
L3_BAD = "00070003,Person C,Driver,Logistics,,Mandalay,,c@gmail.com\n"
CSV_A = (HEADER + L1 + L2 + L3).encode()
CSV_WITHOUT_00070002 = (HEADER + L1 + L3).encode()
CSV_A_WITH_00070003_BAD_EMAIL = (HEADER + L1 + L2 + L3_BAD).encode()
URL = "/api/admin/employees"


@pytest.fixture()
def admin_client(client, db_session):
    assert client.post("/api/auth/login", json={"username": "admin", "password": "test-admin-pass"}).status_code == 200
    return client


def preview(c, data):
    r = c.post(f"{URL}/preview", files={"file": ("s.csv", data)})
    assert r.status_code == 200, r.text
    return r.json()


def imp(c, data):
    pv = preview(c, data)
    r = c.post(f"{URL}/import", json={
        "file_name": "s.csv", "rows": pv["rows"], "problem_nos": [p["employee_no"] for p in pv["problems"]]})
    assert r.status_code == 200, r.text
    return r.json()


def emp(c, no):
    return next(e for e in c.get(URL).json() if e["employee_no"] == no)


def add_user(db, username, email, employee_no=None, **kw):
    u = User(username=username, full_name=username, email=email, employee_no=employee_no,
             password_hash="x", **kw)
    db.add(u)
    db.commit()
    return u


def test_preview_saves_nothing(admin_client):
    r = admin_client.post(f"{URL}/preview", files={"file": ("s.csv", CSV_A)})
    assert r.status_code == 200 and len(r.json()["added"]) == 3
    assert admin_client.get(URL).json() == []


def test_preview_unreadable_file_is_400(admin_client):
    r = admin_client.post(f"{URL}/preview", files={"file": ("s.txt", b"x")})
    assert r.status_code == 400 and "Unsupported" in r.json()["detail"]
    r = admin_client.post(f"{URL}/preview", files={"file": ("s.csv", b"a,b\n1,2\n")})
    assert r.status_code == 400 and "Missing column" in r.json()["detail"]


def test_import_then_leaver_flagged_not_disabled(admin_client, db_session):
    imp(admin_client, CSV_A)
    u = add_user(db_session, "personb", "b@pahtama.com", employee_no="00070002")
    imp(admin_client, CSV_WITHOUT_00070002)
    leavers = admin_client.get(f"{URL}/leavers").json()
    assert [e["employee_no"] for e in leavers] == ["00070002"]
    assert leavers[0]["username"] == "personb" and leavers[0]["user_active"] is True
    db_session.expire_all()
    assert db_session.get(User, u.id).is_active is True


def test_second_identical_upload_changes_nothing(admin_client):
    imp(admin_client, CSV_A)
    pv = preview(admin_client, CSV_A)
    assert pv["added"] == [] and pv["changed"] == [] and pv["left"] == []


def test_changed_fields_reported_and_applied(admin_client):
    imp(admin_client, CSV_A)
    changed = (HEADER + L1.replace("Clerk", "Senior Clerk") + L2 + L3).encode()
    pv = preview(admin_client, changed)
    assert [(c["employee_no"], c["field"], c["old"], c["new"]) for c in pv["changed"]] == [
        ("00070001", "position", "Clerk", "Senior Clerk")]
    imp(admin_client, changed)
    assert emp(admin_client, "00070001")["position"] == "Senior Clerk"


def test_returning_employee_is_back_on_list(admin_client):
    imp(admin_client, CSV_A)
    imp(admin_client, CSV_WITHOUT_00070002)
    assert [e["employee_no"] for e in admin_client.get(f"{URL}?filter=left").json()] == ["00070002"]
    imp(admin_client, CSV_A)
    assert admin_client.get(f"{URL}?filter=left").json() == []


def test_problem_row_leaves_employee_unchanged(admin_client):
    imp(admin_client, CSV_A)
    pv = preview(admin_client, CSV_A_WITH_00070003_BAD_EMAIL)
    assert [p["employee_no"] for p in pv["problems"]] == ["00070003"] and pv["left"] == []
    imp(admin_client, CSV_A_WITH_00070003_BAD_EMAIL)
    e = emp(admin_client, "00070003")
    assert e["on_list"] is True and e["email"] == "c@pahtama.com"


def test_accounts_linked_by_email_on_import(admin_client, db_session):
    u = add_user(db_session, "somebody", "A@Pahtama.com")
    imp(admin_client, CSV_A)
    assert emp(admin_client, "00070001")["user_id"] == u.id
    db_session.expire_all()
    assert db_session.get(User, u.id).employee_no == "00070001"


def test_account_with_another_employees_number_as_username_not_linked(admin_client, db_session):
    other = add_user(db_session, "00070003", "a@pahtama.com")  # someone else's Employee No. as username
    own = add_user(db_session, "00070002", "b@pahtama.com")  # the employee's own number: fine
    imp(admin_client, CSV_A)
    db_session.expire_all()
    assert db_session.get(User, other.id).employee_no is None
    assert db_session.get(User, own.id).employee_no == "00070002"


def test_two_accounts_with_same_email_not_linked_and_linked_account_kept(admin_client, db_session):
    # An employee already linked to an account is not linked to a second one.
    first = add_user(db_session, "first", None, employee_no="00070001")
    other = add_user(db_session, "other", "a@pahtama.com")
    imp(admin_client, CSV_A)
    db_session.expire_all()
    assert db_session.get(User, other.id).employee_no is None
    assert emp(admin_client, "00070001")["user_id"] == first.id


def test_linked_accounts_differ_reported(admin_client, db_session):
    imp(admin_client, CSV_A)
    u = add_user(db_session, "personb", "old-b@pahtama.com", employee_no="00070002")
    pv = preview(admin_client, CSV_A)
    got = {(d["user_id"], d["field"], d["account_value"], d["list_value"]) for d in pv["linked_accounts_differ"]}
    assert got == {(u.id, "name", "personb", "Person B"), (u.id, "email", "old-b@pahtama.com", "b@pahtama.com")}


def test_import_records_upload_and_audit(admin_client, db_session):
    out = imp(admin_client, CSV_A)
    assert (out["added"], out["changed"], out["left"], out["problems"], out["total"]) == (3, 0, 0, 0, 3)
    assert out["uploaded_by"] == "admin"
    assert admin_client.get(f"{URL}/uploads").json()[0]["id"] == out["id"]
    assert db_session.query(AuditLog).filter_by(action="staff.upload").count() >= 1


def test_import_rejects_bad_rows(admin_client):
    bad = {"employee_no": "123", "name": "X"}
    r = admin_client.post(f"{URL}/import", json={"file_name": "s.csv", "rows": [bad], "problem_nos": []})
    assert r.status_code == 400
    ok = {"employee_no": "00070009", "name": "X", "email": "x@gmail.com"}
    r = admin_client.post(f"{URL}/import", json={"file_name": "s.csv", "rows": [ok], "problem_nos": []})
    assert r.status_code == 400
    a = {"employee_no": "00070009", "name": "X", "email": "x@pahtama.com"}
    b = {"employee_no": "00070008", "name": "Y", "email": "x@pahtama.com"}
    r = admin_client.post(f"{URL}/import", json={"file_name": "s.csv", "rows": [a, b], "problem_nos": []})
    assert r.status_code == 400
    assert admin_client.get(URL).json() == []


def test_list_search_and_filters(admin_client, db_session):
    imp(admin_client, CSV_A)
    add_user(db_session, "personb", "b@pahtama.com", employee_no="00070002")
    imp(admin_client, CSV_WITHOUT_00070002)
    nos = lambda qs: [e["employee_no"] for e in admin_client.get(f"{URL}{qs}").json()]  # noqa: E731
    assert nos("") == ["00070001", "00070002", "00070003"]
    assert nos("?q=person c") == ["00070003"]
    assert nos("?q=finance") == ["00070002"]
    assert nos("?q=00070001") == ["00070001"]
    assert nos("?filter=account") == ["00070002"]
    assert nos("?filter=no_account") == ["00070001", "00070003"]
    assert nos("?filter=left") == ["00070002"]


def test_unlinked_accounts(admin_client, db_session):
    add_user(db_session, "loose", "loose@pahtama.com")
    add_user(db_session, "svc", "svc@pahtama.com", not_staff_reason="service account")
    add_user(db_session, "linked", None, employee_no="00070005")
    names = [u["username"] for u in admin_client.get(f"{URL}/unlinked-accounts").json()]
    assert "loose" in names and "svc" not in names and "linked" not in names and "admin" in names


def test_admin_only(client, db_session):
    from fastapi.testclient import TestClient

    from app.main import app
    with TestClient(app) as anon:
        assert anon.get(URL).status_code == 401
        assert anon.post(f"{URL}/preview", files={"file": ("s.csv", CSV_A)}).status_code == 401
        assert anon.get(f"{URL}/uploads").status_code == 401
        assert anon.get(f"{URL}/leavers").status_code == 401
        assert anon.get(f"{URL}/unlinked-accounts").status_code == 401


def test_shared_email_between_employees_links_nobody(admin_client, db_session):
    # A left employee still holds the address that a new employee now has.
    db_session.add(Employee(employee_no="00070009", name="Old Holder", email="a@pahtama.com", on_list=False))
    u = add_user(db_session, "somebody", "a@pahtama.com")
    imp(admin_client, CSV_A)  # 00070001 also has a@pahtama.com
    db_session.expire_all()
    assert db_session.get(User, u.id).employee_no is None


def test_linked_account_is_not_relinked_by_later_import(admin_client, db_session):
    u = add_user(db_session, "somebody", "a@pahtama.com")
    imp(admin_client, CSV_A)
    assert emp(admin_client, "00070001")["user_id"] == u.id
    moved = (HEADER + L1.replace("00070001", "00070011") + L2 + L3).encode()  # same email, new number
    imp(admin_client, moved)
    db_session.expire_all()
    assert db_session.get(User, u.id).employee_no == "00070001"
