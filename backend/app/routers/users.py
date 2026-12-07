import re

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from sqlalchemy import func, or_, select, true
from sqlalchemy.orm import Session as DbSession, selectinload

from ..config import settings
from ..database import get_db
from ..deps import audit, require_admin, terminate_user_sessions
from ..mailer import mail_configured, send_mail
from ..models import Employee, Role, User
from ..schemas import (
    AssignRolesRequest,
    SystemAccess,
    UserCreate,
    UserDetail,
    UserListItem,
    UserOut,
    UserUpdate,
)
from ..security import hash_password

router = APIRouter(prefix="/api/admin/users", tags=["admin: users"])


def _get_user(db: DbSession, user_id: int) -> User:
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(404, "User not found")
    return user


def _detail(user: User) -> UserDetail:
    return UserDetail(
        **UserOut.model_validate(user).model_dump(), role_ids=sorted(r.id for r in user.roles)
    )


def _ensure_unique(db: DbSession, *, username: str | None = None, email: str | None = None,
                   exclude_id: int | None = None) -> None:
    if username:
        # Capitals don't make a different username ("Mya" = "mya"), as SQL Server already treats them.
        existing = db.scalar(select(User).where(func.lower(User.username) == username.lower()))
        if existing and existing.id != exclude_id:
            raise HTTPException(409, "Username is already taken")
    if email:
        existing = db.scalar(select(User).where(User.email == email))
        if existing and existing.id != exclude_id:
            raise HTTPException(409, "Email is already in use")


def _check_domain(email: str) -> None:
    """Only when ALLOWED_EMAIL_DOMAIN is set: the email must be at that domain. Empty setting: any domain."""
    domain = settings.allowed_email_domain.strip().lower()
    if domain and email.rsplit("@", 1)[-1] != domain:
        raise HTTPException(400, f"Email must be a company address (@{domain})")


def _check_username_vs_employee(username: str, employee_no: str | None) -> None:
    """A username of exactly 8 digits looks like an Employee No., so it may only be the account's own."""
    if re.fullmatch(r"\d{8}", username) and username != employee_no:
        raise HTTPException(400, "A username of 8 digits must be the account's own Employee No.")


def staff_departments(db: DbSession) -> list[str]:
    """The distinct departments on the staff list, sorted."""
    names = db.scalars(select(Employee.department).where(Employee.on_list == true(), Employee.department != "")
                       .distinct()).all()
    return sorted({n.strip() for n in names if n and n.strip()})


def _check_department(db: DbSession, department: str | None) -> str | None:
    """An account not on the staff list may have a department, but only one the staff list has."""
    if not department:
        return None
    if department not in staff_departments(db):
        raise HTTPException(400, "Unknown department")
    return department


def _role_label(role: Role) -> str:
    return f"{role.application.name}:{role.name}"


def _access(user: User) -> list[SystemAccess]:
    by_app: dict[int, SystemAccess] = {}
    for role in user.roles:
        entry = by_app.setdefault(
            role.application_id,
            SystemAccess(application_id=role.application_id, application_name=role.application.name, roles=[]),
        )
        entry.roles.append(role.name)
    for entry in by_app.values():
        entry.roles.sort()
    return sorted(by_app.values(), key=lambda a: a.application_name)


@router.get("", response_model=list[UserListItem])
def list_users(q: str | None = None, db: DbSession = Depends(get_db), _: User = Depends(require_admin)):
    stmt = (
        select(User)
        .options(selectinload(User.roles).selectinload(Role.application), selectinload(User.employee))
        .order_by(User.username)
    )
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(User.username.ilike(like), User.full_name.ilike(like), User.email.ilike(like)))
    return [
        UserListItem(**UserOut.model_validate(u).model_dump(), access=_access(u))
        for u in db.scalars(stmt).all()
    ]


@router.post("", response_model=UserDetail, status_code=201)
def create_user(body: UserCreate, request: Request, background: BackgroundTasks, db: DbSession = Depends(get_db),
                admin: User = Depends(require_admin)):
    employee = None
    if body.employee_no:
        employee = db.scalar(select(Employee).where(Employee.employee_no == body.employee_no))
        if not employee or not employee.on_list:
            raise HTTPException(400, "Not on the staff list")
        if db.scalar(select(User.id).where(User.employee_no == employee.employee_no)):
            raise HTTPException(409, "This employee already has an account")
    _check_username_vs_employee(body.username, body.employee_no)
    # An employee's name and email come from the staff list (the schema refuses others); not-staff accounts give both.
    email = (employee.email if employee else str(body.email)) or None
    email = email.lower() if email else None
    if email and not employee:
        _check_domain(email)
    _ensure_unique(db, username=body.username, email=email)
    full_name = employee.name if employee else (body.full_name or "")
    department = (employee.department or None) if employee else _check_department(db, body.department)
    wanted = set(body.role_ids)
    roles = db.scalars(select(Role).where(Role.id.in_(wanted))).all() if wanted else []
    if len(roles) != len(wanted):
        raise HTTPException(400, "One or more role ids do not exist")
    user = User(
        username=body.username,
        full_name=full_name,
        email=email,
        employee_no=body.employee_no,
        not_staff_reason=body.not_staff_reason,
        department=department,
        password_hash=hash_password(body.password),
        is_admin=body.is_admin,
        is_active=body.is_active,
        must_change_password=True,  # the admin chose this password; the user replaces it on first sign-in
        roles=list(roles),
    )
    db.add(user)
    audit(db, admin, "user.create", target=body.username,
          detail=f"employee {body.employee_no}" if body.employee_no else f"not on staff list: {body.not_staff_reason}",
          request=request)
    if roles:
        audit(db, admin, "user.roles", target=body.username,
              detail=f"added: {', '.join(sorted(_role_label(r) for r in roles))}", request=request)
    db.commit()
    # Their sign-in details, by email (when a mail server is set). The password is temporary: the portal makes them
    # choose their own at the first sign-in.
    # An account without an email (an employee with none on the list) is told in person instead.
    if email:
        background.add_task(send_mail, [email], "Your Access Portal account", _welcome_email(user, body.password))
    return _detail(user).model_copy(update={"emailed": bool(email) and mail_configured()})


def _welcome_email(user: User, password: str) -> str:
    """The new account's sign-in details, and the systems they were given (with each one's address)."""
    lines = [
        f"Hello {user.display_name},", "", "An account was created for you in the company Access Portal.", "",
        *_sign_in_lines(user), f"  Temporary password: {password}", "",
        f"Sign in here: {settings.frontend_url}/login", "",
        "You will be asked to choose your own password the first time you sign in.",
    ]
    apps = {r.application_id: r.application for r in user.roles}
    # Nobody can sign in to a disabled system, so it isn't listed.
    granted = [(apps[a.application_id], a.roles) for a in _access(user) if apps[a.application_id].is_active]
    if granted:
        lines += ["", "You have access to:"]
        for app, roles in granted:
            where = f": {app.home_url}" if app.home_url else ""
            lines.append(f"  - {app.name} ({', '.join(roles)}){where}")
    return "\n".join(lines) + "\n"


def _sign_in_lines(user: User) -> list[str]:
    """What they sign in with: their email or Employee No. (usernames don't sign in)."""
    names, lines = [], []
    if user.email:
        names.append("your email")
        lines.append(f"  Email: {user.email}")
    if user.employee_no:
        names.append("Employee No.")
        lines.append(f"  Employee No.: {user.employee_no}")
    return [f"Sign in with {' or '.join(names)}:", *lines]


def _reset_email(user: User, password: str) -> str:
    return "\n".join([
        f"Hello {user.display_name},", "", "An administrator reset your Access Portal password.", "",
        *_sign_in_lines(user), f"  Temporary password: {password}", "",
        f"Sign in here: {settings.frontend_url}/login", "",
        "You will be asked to choose your own password when you sign in.",
        "If you didn't expect this, contact IT.",
    ]) + "\n"


@router.get("/{user_id}", response_model=UserDetail)
def get_user(user_id: int, db: DbSession = Depends(get_db), _: User = Depends(require_admin)):
    return _detail(_get_user(db, user_id))


@router.patch("/{user_id}", response_model=UserDetail)
def update_user(user_id: int, body: UserUpdate, request: Request, background: BackgroundTasks,
                db: DbSession = Depends(get_db), admin: User = Depends(require_admin)):
    user = _get_user(db, user_id)
    data = body.model_dump(exclude_unset=True, exclude_none=True)
    if user.id == admin.id and (data.get("is_active") is False or data.get("is_admin") is False):
        raise HTTPException(400, "You cannot deactivate or remove admin rights from your own account")

    kill_sessions = False
    old_username = user.username
    old_employee_no = user.employee_no
    if "employee_no" in data and (data["employee_no"] or None) != user.employee_no:
        new_no = data["employee_no"] or None
        if new_no:
            employee = db.scalar(select(Employee).where(Employee.employee_no == new_no))
            if not employee or not employee.on_list:
                raise HTTPException(400, "Not on the staff list")
            if db.scalar(select(User.id).where(User.employee_no == new_no, User.id != user.id)):
                raise HTTPException(409, "This employee already has an account")
            user.not_staff_reason = None  # now on the staff list
            # The account takes its name and email from the staff list from now on.
            list_email = employee.email.lower() if employee.email else None
            if list_email and list_email != user.email:
                _ensure_unique(db, email=list_email, exclude_id=user.id)
            user.full_name, user.email = employee.name, list_email
            user.department = employee.department or None
        elif not (data.get("email") or user.email):
            raise HTTPException(400, "An account without an email must keep its Employee No.")
        user.employee_no = new_no
    if user.employee_no:
        # A linked account's name and email are the staff list's; they can't be set to anything else here.
        employee = db.scalar(select(Employee).where(Employee.employee_no == user.employee_no))
        list_email = employee.email.lower() if employee and employee.email else None
        if ("full_name" in data and employee and data["full_name"] != employee.name) or \
                ("email" in data and str(data["email"]).lower() != list_email):
            raise HTTPException(400, "This account's name, email and department come from the staff list")
        if "department" in data and (data["department"] or None) != ((employee.department if employee else None) or None):
            raise HTTPException(400, "This account's name, email and department come from the staff list")
        data.pop("full_name", None)
        data.pop("email", None)
        data.pop("department", None)
    elif "department" in data:
        user.department = _check_department(db, data["department"])  # stays in `data`, so the audit lists it
    if user.employee_no != old_employee_no or "username" in data:
        _check_username_vs_employee(data.get("username", user.username), user.employee_no)
    if "username" in data and data["username"] != user.username:
        # Only the displayed name changes: people sign in with their email or Employee No.
        # (PAF links people by email, Project Hub by user id: unaffected.)
        _ensure_unique(db, username=data["username"], exclude_id=user.id)
        _check_username_vs_employee(data["username"], user.employee_no)
        user.username = data["username"]
    if "full_name" in data:
        user.full_name = data["full_name"]
    if "email" in data:
        email = str(data["email"]).lower()
        if email != user.email:  # only new addresses are checked, so older accounts can still be edited
            _check_domain(email)
        _ensure_unique(db, email=email, exclude_id=user.id)
        user.email = email
    if "is_admin" in data:
        user.is_admin = data["is_admin"]
    if "is_active" in data:
        user.is_active = data["is_active"]
        kill_sessions |= not data["is_active"]
    if "password" in data:
        user.password_hash = hash_password(data["password"])
        user.must_change_password = user.id != admin.id  # a reset password is temporary, like a new one
        kill_sessions = True
    if kill_sessions:
        terminate_user_sessions(db, user.id)

    changed = ", ".join(sorted(data))
    if user.username != old_username:
        changed += f" (username was {old_username})"
    if user.employee_no != old_employee_no:
        changed += f" (Employee No. {old_employee_no or 'none'} -> {user.employee_no or 'none'})"
    audit(db, admin, "user.update", target=user.username, detail=changed, request=request)
    db.commit()
    # A password reset by an admin is emailed to the user (not when admins reset their own).
    emailed = False
    if "password" in data and user.id != admin.id and user.email:
        background.add_task(send_mail, [user.email], "Your Access Portal password was reset",
                            _reset_email(user, data["password"]))
        emailed = mail_configured()
    return _detail(user).model_copy(update={"emailed": emailed})


@router.delete("/{user_id}", status_code=204)
def delete_user(user_id: int, request: Request, db: DbSession = Depends(get_db),
                admin: User = Depends(require_admin)):
    user = _get_user(db, user_id)
    if user.id == admin.id:
        raise HTTPException(400, "You cannot delete your own account")
    audit(db, admin, "user.delete", target=user.username, request=request)
    db.delete(user)
    db.commit()


@router.put("/{user_id}/roles", response_model=UserDetail)
def set_user_roles(user_id: int, body: AssignRolesRequest, request: Request,
                   db: DbSession = Depends(get_db), admin: User = Depends(require_admin)):
    """Replace the user's full set of roles across all systems."""
    user = _get_user(db, user_id)
    wanted = set(body.role_ids)
    roles = db.scalars(select(Role).where(Role.id.in_(wanted))).all() if wanted else []
    if len(roles) != len(wanted):
        raise HTTPException(400, "One or more role ids do not exist")

    before = {_role_label(r) for r in user.roles}
    after = {_role_label(r) for r in roles}
    user.roles = list(roles)
    added, removed = sorted(after - before), sorted(before - after)
    if added or removed:
        detail = "; ".join(
            part for part in (
                f"added: {', '.join(added)}" if added else "",
                f"removed: {', '.join(removed)}" if removed else "",
            ) if part
        )
        audit(db, admin, "user.roles", target=user.username, detail=detail, request=request)
    db.commit()
    return _detail(user)
