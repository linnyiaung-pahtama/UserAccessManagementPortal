"""The employee_profiles table (seeded from HR's staff list): search it, e.g. to pick an employee for a new account."""
from fastapi import APIRouter, Depends
from sqlalchemy import or_, select
from sqlalchemy.orm import Session as DbSession

from ..database import get_db
from ..deps import require_admin
from ..models import Employee, User
from ..schemas import EmployeeOut
from ..staff import employee_outs
from .users import staff_departments

router = APIRouter(prefix="/api/admin/employees", tags=["admin: staff list"])


@router.get("/departments", response_model=list[str])
def list_departments(db: DbSession = Depends(get_db), _: User = Depends(require_admin)):
    return staff_departments(db)


@router.get("", response_model=list[EmployeeOut])
def list_employees(q: str | None = None, db: DbSession = Depends(get_db), _: User = Depends(require_admin)):
    stmt = select(Employee).order_by(Employee.employee_no).limit(1000)
    if q and q.strip():
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(Employee.employee_no.ilike(like), Employee.name.ilike(like),
                              Employee.department.ilike(like)))
    return employee_outs(db, list(db.scalars(stmt)))
