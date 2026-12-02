"""Reading the staff list HR sends (.xlsx or .csv) and seeding the employee_profiles table from it."""
import csv
import io
import re
from collections import Counter
from dataclasses import dataclass

import openpyxl
from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import settings
from .models import Employee, User
from .schemas import EmployeeOut
from .security import utcnow


@dataclass
class StaffRow:
    employee_no: str
    name: str
    position: str
    department: str
    sub_department: str
    work_location: str
    old_employee_no: str | None
    email: str | None


@dataclass
class StaffProblem:
    row: int  # line number in the file, header = 1
    employee_no: str
    message: str


def _norm(h) -> str:
    return " ".join(str(h or "").split()).lower()


_COLUMNS = {
    "employee_no": "Employee No. (new)",
    "name": "Employee Name",
    "position": "Position / Job Title",
    "department": "Organization Unit/ Department",
    "sub_department": "Sub Department",
    "work_location": "Work Location",
    "old_employee_no": "Employee No. (old)",
    "email": "Email",
}
_REQUIRED = ("employee_no", "name", "email")


def _text(v) -> str:
    if v is None:
        return ""
    if isinstance(v, float) and v == int(v):
        v = int(v)
    return str(v).strip()


def _employee_no(v) -> str:
    if isinstance(v, bool):
        return str(v)
    if isinstance(v, (int, float)):
        return f"{int(v):08d}"
    return _text(v)


def _read_rows_raw(file_name: str, data: bytes) -> list[list]:
    lower = file_name.lower()
    if lower.endswith(".xlsx"):
        wb = openpyxl.load_workbook(io.BytesIO(data), data_only=True, read_only=True)
        try:
            return [list(r) for r in wb.worksheets[0].iter_rows(values_only=True)]
        finally:
            wb.close()
    if lower.endswith(".csv"):
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:  # Excel's "CSV" export on Windows is not always UTF-8
            text = data.decode("cp1252", errors="replace")
        return list(csv.reader(io.StringIO(text, newline="")))
    raise ValueError("Unsupported file type. Upload an .xlsx or .csv file.")


def _read_rows(file_name: str, data: bytes) -> list[list]:
    try:
        return _read_rows_raw(file_name, data)
    except ValueError:
        raise
    except Exception as exc:  # corrupt or renamed file (BadZipFile, InvalidFileException, csv.Error, ...)
        raise ValueError("Could not read the file") from exc


def parse_staff_file(file_name: str, data: bytes) -> tuple[list[StaffRow], list[StaffProblem]]:
    lines = _read_rows(file_name, data)
    if not lines:
        raise ValueError("The file is empty.")
    header = [_norm(h) for h in lines[0]]
    index: dict[str, int] = {}
    for key, title in _COLUMNS.items():
        if _norm(title) in header:
            index[key] = header.index(_norm(title))
    for key in _REQUIRED:
        if key not in index:
            raise ValueError(f"Missing column: {_COLUMNS[key]}")

    def cell(line: list, key: str):
        i = index.get(key)
        return line[i] if i is not None and i < len(line) else None

    allowed = settings.allowed_email_domain.strip().lower()  # empty: any domain
    domain = "@" + allowed
    numbered: list[tuple[int, str, list]] = []
    problems: list[StaffProblem] = []
    for n, line in enumerate(lines[1:], start=2):
        emp = _employee_no(cell(line, "employee_no"))
        if not emp:
            continue
        if not re.fullmatch(r"\d{8}", emp):
            problems.append(StaffProblem(n, emp, "Employee No. must be 8 digits"))
            continue
        numbered.append((n, emp, line))

    dup_nos = {k for k, c in Counter(e for _, e, _ in numbered).items() if c > 1}
    candidates: list[tuple[int, StaffRow]] = []
    for n, emp, line in numbered:
        if emp in dup_nos:
            problems.append(StaffProblem(n, emp, "Employee No. appears more than once"))
            continue
        email = _text(cell(line, "email")).lower()
        if email in ("", "#n/a"):
            email = None
        elif not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
            problems.append(StaffProblem(n, emp, "Email is not a valid address"))
            continue
        elif allowed and not email.endswith(domain):
            problems.append(StaffProblem(n, emp, f"Email must end with {domain}"))
            continue
        old = _employee_no(cell(line, "old_employee_no")) or None
        candidates.append((n, StaffRow(
            employee_no=emp, name=_text(cell(line, "name")), position=_text(cell(line, "position")),
            department=_text(cell(line, "department")), sub_department=_text(cell(line, "sub_department")),
            work_location=_text(cell(line, "work_location")), old_employee_no=old, email=email)))

    dup_emails = {k for k, c in Counter(r.email for _, r in candidates if r.email).items() if c > 1}
    rows: list[StaffRow] = []
    for n, r in candidates:
        if r.email in dup_emails:
            problems.append(StaffProblem(n, r.employee_no, "Email is used by more than one employee"))
        else:
            rows.append(r)
    problems.sort(key=lambda p: p.row)
    return rows, problems


# ---------------------------------------------------------------- seeding

_FIELDS = ("name", "position", "department", "sub_department", "work_location", "old_employee_no", "email")


def employee_outs(db: Session, employees: list[Employee]) -> list[EmployeeOut]:
    """Employees with the account linked to each (if any)."""
    nos = [e.employee_no for e in employees]
    users = {}
    if nos:
        for u in db.scalars(select(User).where(User.employee_no.in_(nos))):
            users[u.employee_no] = u
    out = []
    for e in employees:
        u = users.get(e.employee_no)
        out.append(EmployeeOut(
            employee_no=e.employee_no, name=e.name, position=e.position, department=e.department,
            sub_department=e.sub_department, work_location=e.work_location, old_employee_no=e.old_employee_no,
            email=e.email, on_list=e.on_list, user_id=u.id if u else None, username=u.username if u else None,
            user_active=u.is_active if u else None))
    return out


def seed_employees(db: Session, rows: list[StaffRow]) -> tuple[int, int, int]:
    """Add new employees and update the details of existing ones. Never removes or flags anyone and never
    touches accounts. Returns (added, updated, unchanged); the caller commits."""
    existing = {e.employee_no: e for e in db.scalars(select(Employee))}
    added = updated = unchanged = 0
    now = utcnow()
    for r in rows:
        e = existing.get(r.employee_no)
        if e is None:
            e = Employee(employee_no=r.employee_no, on_list=True, updated_at=now)
            for f in _FIELDS:
                setattr(e, f, getattr(r, f))
            db.add(e)
            added += 1
        elif e.on_list and all((getattr(e, f) or None) == (getattr(r, f) or None) for f in _FIELDS):
            unchanged += 1
        else:
            for f in _FIELDS:
                setattr(e, f, getattr(r, f))
            e.on_list = True
            e.updated_at = now
            updated += 1
    db.flush()
    return added, updated, unchanged
