"""Seeding the employee_profiles table from HR's file: adds and updates only, never removes, never links accounts."""
import pytest

from app.models import AuditLog, Employee, User
from app.seed_staff import main
from tests.staff_helpers import seed_csv

HEADER = "Employee No. (new),Employee Name,Position / Job Title,Organization Unit/ Department,Sub Department," \
         "Work Location,Employee No. (old),Email\n"
L1 = "00070001,Person A,Clerk,Sales,North,Yangon,1001,a@pahtama.com\n"
L2 = "00070002,Person B,Manager,Finance,,Yangon,1002,b@pahtama.com\n"
L3 = "00070003,Person C,Driver,Logistics,,Mandalay,,c@pahtama.com\n"
L3_BAD = "00070003,Person C,Driver,Logistics,,Mandalay,,c.at.pahtama.com\n"  # not an email address
CSV_A = (HEADER + L1 + L2 + L3).encode()


def emp(db, no):
    db.expire_all()
    return db.query(Employee).filter(Employee.employee_no == no).one()


def test_seed_adds_new_employees(db_session):
    added, updated, unchanged, problems = seed_csv(CSV_A)
    assert (added, updated, unchanged, problems) == (3, 0, 0, [])
    e = emp(db_session, "00070001")
    assert e.name == "Person A" and e.department == "Sales" and e.on_list is True


def test_seed_updates_changed_field(db_session):
    seed_csv(CSV_A)
    changed = (HEADER + L1.replace("Clerk", "Senior Clerk") + L2 + L3).encode()
    assert seed_csv(changed)[:3] == (0, 1, 2)
    assert emp(db_session, "00070001").position == "Senior Clerk"


def test_second_run_changes_nothing(db_session):
    seed_csv(CSV_A)
    assert seed_csv(CSV_A)[:3] == (0, 0, 3)


def test_employee_missing_from_later_file_is_untouched(db_session):
    seed_csv(CSV_A)
    assert seed_csv((HEADER + L1 + L3).encode())[:3] == (0, 0, 2)
    e = emp(db_session, "00070002")
    assert e.on_list is True and e.name == "Person B" and e.email == "b@pahtama.com"


def test_seeding_never_links_accounts(db_session):
    db_session.add(User(username="somebody", full_name="Somebody", email="a@pahtama.com", password_hash="x",
                        not_staff_reason="test"))
    db_session.commit()
    seed_csv(CSV_A)
    db_session.expire_all()
    u = db_session.query(User).filter(User.username == "somebody").one()
    assert u.employee_no is None and u.not_staff_reason == "test"


def test_problem_row_leaves_employee_unchanged(db_session):
    seed_csv(CSV_A)
    added, updated, unchanged, problems = seed_csv((HEADER + L1 + L2 + L3_BAD).encode())
    assert [p.employee_no for p in problems] == ["00070003"]
    assert (added, updated, unchanged) == (0, 0, 2)
    assert emp(db_session, "00070003").email == "c@pahtama.com"


def test_main_seeds_and_audits(db_session, tmp_path, capsys):
    f = tmp_path / "hr_staff.csv"
    f.write_bytes((HEADER + L1 + L2 + L3_BAD).encode())
    assert main([str(f)]) == 0
    out = capsys.readouterr().out
    assert "added 2, updated 0, unchanged 0, problems 1" in out
    assert "00070003" in out and "Person" not in out and "a@pahtama.com" not in out
    entry = db_session.query(AuditLog).filter(AuditLog.action == "staff.seed", AuditLog.target == "hr_staff.csv").one()
    assert entry.actor_id is None and entry.detail == "added 2, updated 0, unchanged 0, problems 1"
    db_session.delete(entry)
    db_session.commit()


def test_main_unreadable_file_fails(tmp_path, capsys):
    f = tmp_path / "bad.csv"
    f.write_bytes(b"a,b\n1,2\n")
    assert main([str(f)]) != 0
    assert "Missing column" in capsys.readouterr().err
    assert main([str(tmp_path / "missing.csv")]) != 0
