from app.models import Employee, User


def test_employee_and_user_link(db_session):
    e = Employee(employee_no="00070001", name="Mya", email=None)
    u = User(username="mya", full_name="Mya", email=None, employee_no="00070001", password_hash="x")
    db_session.add_all([e, u]); db_session.commit()
    assert u.employee.name == "Mya" and u.email is None


def test_not_staff_reason_column(db_session):
    u = User(username="svc", full_name="Service", email="svc@pahtama.com", not_staff_reason="test account", password_hash="x")
    db_session.add(u); db_session.commit()
    assert db_session.get(User, u.id).not_staff_reason == "test account"
