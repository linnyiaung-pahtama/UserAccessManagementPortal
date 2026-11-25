"""Reading the staff list HR sends (.xlsx or .csv)."""
import csv
import io
import re
from collections import Counter
from dataclasses import dataclass

import openpyxl
from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import settings
from .deps import audit
from .models import Employee, StaffUpload, User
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

    domain = "@" + settings.allowed_email_domain.lower()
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
        elif not email.endswith(domain):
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


# ---------------------------------------------------------------- importing

_FIELDS = ("name", "position", "department", "sub_department", "work_location", "old_employee_no", "email")


@dataclass
class StaffChange:
    employee_no: str
    name: str
    field: str
    old: str | None
    new: str | None


@dataclass
class StaffDiff:
    added: list[StaffRow]
    changed: list[StaffChange]
    left: list[EmployeeOut]
    linked_accounts_differ: list[tuple[int, str, str, str | None, str | None]]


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


def diff_staff(db: Session, rows: list[StaffRow], problem_nos: set[str]) -> StaffDiff:
    existing = {e.employee_no: e for e in db.scalars(select(Employee))}
    added: list[StaffRow] = []
    changed: list[StaffChange] = []
    for r in rows:
        e = existing.get(r.employee_no)
        if e is None:
            added.append(r)
            continue
        if not e.on_list:
            changed.append(StaffChange(r.employee_no, r.name, "on_list", "left", "on the list"))
        for f in _FIELDS:
            old, new = getattr(e, f), getattr(r, f)
            if (old or None) != (new or None):
                changed.append(StaffChange(r.employee_no, r.name, f, old, new))
    in_file = {r.employee_no for r in rows} | set(problem_nos)
    gone = [e for n, e in existing.items() if e.on_list and n not in in_file]
    gone.sort(key=lambda e: e.employee_no)

    by_no = {r.employee_no: r for r in rows}
    differ: list[tuple[int, str, str, str | None, str | None]] = []
    if by_no:
        for u in db.scalars(select(User).where(User.employee_no.in_(list(by_no))).order_by(User.id)):
            r = by_no[u.employee_no]
            if (u.full_name or "").strip() != r.name:
                differ.append((u.id, u.username, "name", u.full_name, r.name))
            if (u.email or None) != (r.email or None):
                differ.append((u.id, u.username, "email", u.email, r.email))
    return StaffDiff(added, changed, employee_outs(db, gone), differ)


def link_by_email(db: Session) -> int:
    """Link accounts that have no employee yet to the employee with the same email, when that is unambiguous:
    the email belongs to one employee only, that employee has no account, and exactly one unlinked account has
    the email. An account is never moved from the employee it is linked to."""
    linked_nos = {n for (n,) in db.execute(select(User.employee_no).where(User.employee_no.is_not(None)))}
    by_email: dict[str, list[User]] = {}
    for u in db.scalars(select(User).where(User.employee_no.is_(None), User.email.is_not(None))):
        by_email.setdefault(u.email.lower(), []).append(u)
    owners: dict[str, list[Employee]] = {}
    for e in db.scalars(select(Employee).where(Employee.email.is_not(None)).order_by(Employee.employee_no)):
        owners.setdefault(e.email.lower(), []).append(e)
    count = 0
    for email, emps in owners.items():
        users = by_email.get(email, [])
        if len(emps) != 1 or len(users) != 1 or emps[0].employee_no in linked_nos:
            continue
        if re.fullmatch(r"\d{8}", users[0].username) and users[0].username != emps[0].employee_no:
            continue  # an 8-digit username is somebody's Employee No.: it may only belong to that employee
        users[0].employee_no = emps[0].employee_no
        users[0].not_staff_reason = None
        linked_nos.add(emps[0].employee_no)
        count += 1
    return count


def apply_staff(db: Session, rows: list[StaffRow], problem_nos: set[str], admin: User, file_name: str,
                request) -> StaffUpload:
    """Save the list in one transaction: add and update employees, flag leavers (never disabling accounts),
    leave employees with problem rows as they were, link accounts by email, and record the upload."""
    diff = diff_staff(db, rows, problem_nos)
    existing = {e.employee_no: e for e in db.scalars(select(Employee))}
    now = utcnow()
    for r in rows:
        e = existing.get(r.employee_no)
        if e is None:
            e = Employee(employee_no=r.employee_no)
            db.add(e)
        if e.id is None or not e.on_list or not _same(e, r):
            e.updated_at = now
        for f in _FIELDS:
            setattr(e, f, getattr(r, f))
        e.on_list = True
    for out in diff.left:
        existing[out.employee_no].on_list = False
        existing[out.employee_no].updated_at = now
    db.flush()
    link_by_email(db)
    changed_people = len({c.employee_no for c in diff.changed})
    upload = StaffUpload(uploaded_by=admin.username, file_name=file_name[:255], added=len(diff.added),
                         changed=changed_people, left=len(diff.left), problems=len(problem_nos), total=len(rows))
    db.add(upload)
    audit(db, admin, "staff.upload", file_name,
          f"added {upload.added}, changed {upload.changed}, left {upload.left}, problems {upload.problems}, "
          f"total {upload.total}", request)
    db.commit()
    return upload


def _same(e: Employee, r: StaffRow) -> bool:
    return all((getattr(e, f) or None) == (getattr(r, f) or None) for f in _FIELDS)
