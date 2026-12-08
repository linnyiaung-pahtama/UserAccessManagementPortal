"""Access requests: someone without access asks for it on the public Request access page (linked under the sign-in
form), and an admin approves (creating the account if needed and giving a role in the system) or declines it.

The public side never says whether an account exists: every accepted request gets the same answer."""

import time
from collections import defaultdict, deque

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from sqlalchemy import func, select, true
from sqlalchemy.orm import Session as DbSession

from ..config import settings
from ..database import get_db
from ..deps import audit, require_admin
from ..mailer import mail_configured, send_mail
from ..models import AccessRequest, Application, Employee, Role, User
from ..schemas import (
    AccessRequestApprove,
    AccessRequestCreate,
    AccessRequestDecline,
    AccessRequestOut,
    RequestableSystem,
    RoleChoice,
)
from ..security import hash_password, utcnow
from .users import _check_domain, _check_username_vs_employee, _ensure_unique, _sign_in_lines

public = APIRouter(prefix="/api/access-requests", tags=["access requests"])
router = APIRouter(prefix="/api/admin/access-requests", tags=["admin: access requests"])

STATUSES = ("open", "approved", "declined")

# The page is public, so requests are limited per hour: per person (the Employee No. or email they enter), and per
# address with a much higher cap, since the whole office reaches the portal from one public address. In memory: a
# restart resets both.
LIMIT_PER_PERSON_PER_HOUR = 5
LIMIT_PER_ADDRESS_PER_HOUR = 100
_recent: dict[str, deque[float]] = defaultdict(deque)


NOT_ON_LIST = "We couldn't find you on the staff list. Ask your manager or IT."


def _find_employee(db: DbSession, employee_no: str | None, email: str | None) -> Employee | None:
    """The employee still on the staff list: by number, else by email (only when the email is unambiguous)."""
    if employee_no:
        e = db.scalar(select(Employee).where(Employee.employee_no == employee_no, Employee.on_list == true()))
        if e:
            return e
    if email:
        found = db.scalars(select(Employee).where(Employee.email == email, Employee.on_list == true()).limit(2)).all()
        if len(found) == 1:
            return found[0]
    return None


def _rate_limited(ip: str, who: str) -> bool:
    """Whether this address or this person has used up the hour; if neither has, the attempt counts for both."""
    now = time.monotonic()
    for key in list(_recent):  # drop attempts older than an hour, and keys left empty (small: a few per hour)
        hits = _recent[key]
        while hits and now - hits[0] > 3600:
            hits.popleft()
        if not hits:
            del _recent[key]
    buckets = ((f"ip:{ip}", LIMIT_PER_ADDRESS_PER_HOUR), (f"who:{who}", LIMIT_PER_PERSON_PER_HOUR))
    if any(len(_recent.get(key, ())) >= limit for key, limit in buckets):
        return True
    for key, _ in buckets:
        _recent[key].append(now)
    return False


# ---------------------------------------------------------------- public

@public.get("/systems", response_model=list[RequestableSystem])
def requestable_systems(db: DbSession = Depends(get_db)):
    """Active systems whose Settings allow access requests (others are never shown or accepted)."""
    apps = db.scalars(select(Application).where(
        Application.is_active == true(), Application.allow_access_requests == true()).order_by(Application.name)).all()
    return [RequestableSystem(id=a.id, name=a.name, client_id=a.client_id) for a in apps]


@public.post("", status_code=202)
def create_request(body: AccessRequestCreate, request: Request, background: BackgroundTasks,
                   db: DbSession = Depends(get_db)):
    email = str(body.email).lower() if body.email else None
    if email:
        _check_domain(email)
    app = db.get(Application, body.application_id)
    if not app or not app.is_active or not app.allow_access_requests:
        raise HTTPException(400, "Choose a system from the list")
    ip = request.client.host if request.client else ""
    if _rate_limited(ip, body.employee_no or email or ""):
        raise HTTPException(429, "Too many requests. Please try again later.")

    employee = _find_employee(db, body.employee_no, email)
    if not employee:
        raise HTTPException(404, NOT_ON_LIST)
    # Only the staff list's email is ever trusted (it gets the account and the mails): an entered address that is
    # not the employee's own is refused like an unknown person, and one for an employee without email is dropped.
    if email and employee.email and employee.email.lower() != email:
        raise HTTPException(404, NOT_ON_LIST)
    email = employee.email.lower() if employee.email else None

    received = {"status": "received"}
    user = db.scalar(select(User).where(User.employee_no == employee.employee_no))
    if user is None and email:
        user = db.scalar(select(User).where(User.email == email, User.employee_no.is_(None)))
    if user and user.is_active and user.roles_in(app.id):
        return received  # already has access: nothing for an admin to do
    already_open = db.scalar(select(AccessRequest).where(
        AccessRequest.employee_no == employee.employee_no, AccessRequest.application_id == app.id,
        AccessRequest.status == "open"))
    if already_open:
        return received

    db.add(AccessRequest(employee_no=employee.employee_no, email=email, application_id=app.id, ip=ip))
    who = f"{employee.name} ({employee.employee_no})"
    audit(db, None, "access.request", target=employee.employee_no, detail=app.name, request=request)
    db.commit()

    admins = db.scalars(select(User.email).where(
        User.is_admin == true(), User.is_active == true(), User.email.is_not(None))).all()
    background.add_task(
        send_mail, sorted(admins), f"Access request: {who} for {app.name}",
        f"{who} asked for access to {app.name}.\n\n"
        f"Review it in the Access Portal: {settings.frontend_url}/admin/access-requests\n",
    )
    return received


# ---------------------------------------------------------------- admin

def _account_for(db: DbSession, employee_no: str | None, email: str | None) -> User | None:
    """The account that would receive the role: the one linked to the employee, else an unlinked one with the
    employee's (staff list) email."""
    user = None
    if employee_no:
        user = db.scalar(select(User).where(User.employee_no == employee_no))
    if user is None and email:
        user = db.scalar(select(User).where(User.email == email, User.employee_no.is_(None)))
    return user


def _out(db: DbSession, r: AccessRequest) -> AccessRequestOut:
    if r.employee_no:
        user = _account_for(db, r.employee_no, r.email)  # r.email is the staff list's email, stored when it was asked
    elif r.email:
        # Filed before requests carried an Employee No.: a staff upload may have linked the account since, so any
        # account with the email counts (display only; approval resolves the employee from the staff list).
        user = db.scalar(select(User).where(User.email == r.email.lower()))
    else:
        user = None
    employee = db.scalar(select(Employee).where(Employee.employee_no == r.employee_no)) if r.employee_no else None
    return AccessRequestOut(
        id=r.id, email=r.email, employee_no=r.employee_no,
        employee_name=employee.name if employee else None, department=employee.department if employee else None,
        application_id=r.application_id, application_name=r.application.name,
        status=r.status, created_at=r.created_at, handled_at=r.handled_at, handled_by=r.handled_by, reason=r.reason,
        user_id=user.id if user else None, username=user.username if user else None,
        user_active=user.is_active if user else None,
        current_roles=user.roles_in(r.application_id) if user else [],
        roles=[RoleChoice(id=role.id, name=role.name) for role in r.application.roles],
    )


def _get_open(db: DbSession, request_id: int) -> AccessRequest:
    r = db.get(AccessRequest, request_id)
    if not r:
        raise HTTPException(404, "Request not found")
    if r.status != "open":
        raise HTTPException(409, f"This request was already {r.status}")
    return r


@router.get("", response_model=list[AccessRequestOut])
def list_requests(status: str | None = None, db: DbSession = Depends(get_db), _: User = Depends(require_admin)):
    stmt = select(AccessRequest).order_by(AccessRequest.created_at.desc(), AccessRequest.id.desc())
    if status in STATUSES:
        stmt = stmt.where(AccessRequest.status == status)
    return [_out(db, r) for r in db.scalars(stmt.limit(500)).all()]


@router.get("/count")
def open_count(db: DbSession = Depends(get_db), _: User = Depends(require_admin)):
    return {"open": db.scalar(select(func.count(AccessRequest.id)).where(AccessRequest.status == "open"))}


def _sign_in_link(app: Application) -> str:
    """Where to go after approval: the system itself (it sends them to the portal's sign-in), else the portal."""
    return app.home_url or f"{settings.frontend_url}/login"


@router.post("/{request_id}/approve", response_model=AccessRequestOut)
def approve(request_id: int, body: AccessRequestApprove, request: Request, background: BackgroundTasks,
            db: DbSession = Depends(get_db), admin: User = Depends(require_admin)):
    r = _get_open(db, request_id)
    role = db.get(Role, body.role_id)
    if not role or role.application_id != r.application_id:
        raise HTTPException(400, f"Choose one of {r.application.name}'s roles")

    # The request names the employee by number; only old email-only requests are resolved by email. Everything
    # below uses the staff list's email, never what the requester typed.
    employee = _find_employee(db, r.employee_no, None if r.employee_no else r.email)
    if not employee:
        raise HTTPException(400, "This person is no longer on the staff list")
    email = employee.email.lower() if employee.email else None
    r.employee_no = employee.employee_no  # old email-only requests get their number now
    user = _account_for(db, employee.employee_no, email)
    new_account = user is None
    if new_account:
        if not body.username or not body.password:
            raise HTTPException(400, "This person has no account yet: enter a username and a temporary password")
        _check_username_vs_employee(body.username, employee.employee_no)
        if email:
            _check_domain(email)
        _ensure_unique(db, username=body.username, email=email)
        user = User(username=body.username, full_name=employee.name, email=email,
                    employee_no=employee.employee_no, department=employee.department or None,
                    password_hash=hash_password(body.password),
                    must_change_password=True)  # temporary, like any admin-set password
        db.add(user)
        audit(db, admin, "user.create", target=user.username,
              detail=f"from an access request; employee {employee.employee_no}", request=request)
    elif user.employee_no is None:
        _check_username_vs_employee(user.username, employee.employee_no)
        user.employee_no, user.not_staff_reason = employee.employee_no, None
        user.department = employee.department or None
        user.full_name = employee.name  # a linked account's name is the staff list's (its email already matches)
        audit(db, admin, "user.link_employee", target=user.username, detail=employee.employee_no, request=request)
    if role not in user.roles:
        user.roles.append(role)
        audit(db, admin, "user.roles", target=user.username, detail=f"added: {r.application.name}:{role.name}",
              request=request)

    r.status, r.handled_at, r.handled_by = "approved", utcnow(), admin.username
    audit(db, admin, "access.approve", target=r.employee_no or r.email, detail=f"{r.application.name}:{role.name}", request=request)
    db.commit()

    app = r.application
    if new_account:
        # Chosen by the company: the temporary password goes in the email. It works once: the portal makes them
        # choose their own at the first sign-in.
        body_text = (
            f"Hello {user.display_name},\n\nYour request for access to {app.name} has been approved. "
            "An account was created for you:\n\n"
            + "\n".join(_sign_in_lines(user)) + f"\n  Temporary password: {body.password}\n\n"
            + f"Sign in here: {_sign_in_link(app)}\n\n"
            + "You will be asked to choose your own password the first time you sign in.\n"
        )
    else:
        body_text = (
            f"Hello {user.display_name},\n\nYour request for access to {app.name} has been approved. Sign in with your existing "
            f"account (your email{' or Employee No.' if user.employee_no else ''}):\n\n{_sign_in_link(app)}\n"
        )
    to = email
    if to:
        background.add_task(send_mail, [to], f"Your access to {app.name} is approved", body_text)
    return _out(db, r).model_copy(update={"emailed": bool(to) and mail_configured()})


@router.post("/{request_id}/decline", response_model=AccessRequestOut)
def decline(request_id: int, request: Request, background: BackgroundTasks, body: AccessRequestDecline | None = None,
            db: DbSession = Depends(get_db), admin: User = Depends(require_admin)):
    r = _get_open(db, request_id)
    reason = body.reason.strip() if body else ""
    r.status, r.handled_at, r.handled_by, r.reason = "declined", utcnow(), admin.username, reason
    audit(db, admin, "access.decline", target=r.employee_no or r.email,
          detail=r.application.name + (f": {reason}" if reason else ""), request=request)
    db.commit()
    if r.email:
        background.add_task(
            send_mail, [r.email], f"Your request for access to {r.application.name}",
            f"Hello,\n\nYour request for access to {r.application.name} was declined."
            + (f"\n\nReason: {reason}" if reason else "")
            + "\n\nIf you have questions, please contact your IT administrator.\n",
        )
    return _out(db, r).model_copy(update={"emailed": bool(r.email) and mail_configured()})