"""The staff list (employees) HR sends: preview an upload, import it, and look at who is on it."""
import re
from collections import Counter

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile
from sqlalchemy import or_, select
from sqlalchemy.orm import Session as DbSession

from ..config import settings
from ..database import get_db
from ..deps import require_admin
from ..models import Employee, StaffUpload, User
from ..schemas import (EmployeeOut, LinkedAccountDiffModel, StaffChangeModel, StaffImport, StaffPreview,
                       StaffProblemModel, StaffRowModel, StaffUploadOut, UserOut)
from ..staff import StaffRow, apply_staff, diff_staff, employee_outs, parse_staff_file

router = APIRouter(prefix="/api/admin/employees", tags=["admin: staff list"])

MAX_FILE_BYTES = 10 * 1024 * 1024


def _row_model(r: StaffRow) -> StaffRowModel:
    return StaffRowModel(**r.__dict__)


@router.post("/preview", response_model=StaffPreview)
async def preview(file: UploadFile = File(...), db: DbSession = Depends(get_db), _: User = Depends(require_admin)):
    data = await file.read(MAX_FILE_BYTES + 1)
    if len(data) > MAX_FILE_BYTES:
        raise HTTPException(400, "The file is too large.")
    try:
        rows, problems = parse_staff_file(file.filename or "", data)
    except ValueError as e:
        raise HTTPException(400, str(e))
    diff = diff_staff(db, rows, {p.employee_no for p in problems})
    return StaffPreview(
        file_name=file.filename or "", total=len(rows), rows=[_row_model(r) for r in rows],
        problems=[StaffProblemModel(**p.__dict__) for p in problems],
        added=[_row_model(r) for r in diff.added],
        changed=[StaffChangeModel(**c.__dict__) for c in diff.changed], left=diff.left,
        linked_accounts_differ=[
            LinkedAccountDiffModel(user_id=u, username=n, field=f, account_value=a, list_value=v)
            for u, n, f, a, v in diff.linked_accounts_differ])


def _validated(rows: list[StaffRowModel]) -> list[StaffRow]:
    """The import comes from the browser, so check it again as the parser would."""
    domain = "@" + settings.allowed_email_domain.lower()
    out = []
    for m in rows:
        no = m.employee_no.strip()
        if not re.fullmatch(r"\d{8}", no):
            raise HTTPException(400, f"Employee No. must be 8 digits: {no!r}")
        email = (m.email or "").strip().lower() or None
        if email and not email.endswith(domain):
            raise HTTPException(400, f"{no}: email must end with {domain}")
        if not m.name.strip():
            raise HTTPException(400, f"{no}: name is required")
        old = (m.old_employee_no or "").strip() or None
        out.append(StaffRow(
            employee_no=no, name=m.name.strip(), position=m.position.strip(), department=m.department.strip(),
            sub_department=m.sub_department.strip(), work_location=m.work_location.strip(),
            old_employee_no=old, email=email))
    for no, n in Counter(r.employee_no for r in out).items():
        if n > 1:
            raise HTTPException(400, f"Employee No. appears more than once: {no}")
    for email, n in Counter(r.email for r in out if r.email).items():
        if n > 1:
            raise HTTPException(400, f"Email is used by more than one employee: {email}")
    return out


@router.post("/import", response_model=StaffUploadOut)
def import_staff(body: StaffImport, request: Request, db: DbSession = Depends(get_db),
                 admin: User = Depends(require_admin)):
    rows = _validated(body.rows)
    skipped = {n.strip() for n in body.problem_nos}
    rows = [r for r in rows if r.employee_no not in skipped]
    upload = apply_staff(db, rows, skipped, admin, body.file_name, request)
    return StaffUploadOut.model_validate(upload)


@router.get("", response_model=list[EmployeeOut])
def list_employees(q: str | None = None, filter: str = Query("all", pattern="^(all|account|no_account|left)$"),
                   db: DbSession = Depends(get_db), _: User = Depends(require_admin)):
    stmt = select(Employee).order_by(Employee.employee_no).limit(1000)
    if q and q.strip():
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(Employee.employee_no.ilike(like), Employee.name.ilike(like),
                              Employee.department.ilike(like)))
    has_account = select(User.id).where(User.employee_no == Employee.employee_no).exists()
    if filter == "account":
        stmt = stmt.where(has_account)
    elif filter == "no_account":
        stmt = stmt.where(~has_account)
    elif filter == "left":
        stmt = stmt.where(Employee.on_list.is_(False))
    return employee_outs(db, list(db.scalars(stmt)))


def leavers_stmt():
    """Employees off the staff list whose account is still enabled (flagged, never disabled automatically)."""
    return (select(Employee).join(User, User.employee_no == Employee.employee_no)
            .where(Employee.on_list.is_(False), User.is_active.is_(True)))


@router.get("/leavers", response_model=list[EmployeeOut])
def leavers(db: DbSession = Depends(get_db), _: User = Depends(require_admin)):
    stmt = leavers_stmt().order_by(Employee.employee_no)
    return employee_outs(db, list(db.scalars(stmt)))


@router.get("/unlinked-accounts", response_model=list[UserOut])
def unlinked_accounts(db: DbSession = Depends(get_db), _: User = Depends(require_admin)):
    stmt = select(User).where(User.employee_no.is_(None), User.not_staff_reason.is_(None)).order_by(User.username)
    return [UserOut.model_validate(u) for u in db.scalars(stmt)]


@router.get("/uploads", response_model=list[StaffUploadOut])
def uploads(db: DbSession = Depends(get_db), _: User = Depends(require_admin)):
    stmt = select(StaffUpload).order_by(StaffUpload.id.desc()).limit(20)
    return [StaffUploadOut.model_validate(u) for u in db.scalars(stmt)]
