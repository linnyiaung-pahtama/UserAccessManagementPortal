"""Portal sign-in (cookie session). This session is what makes SSO work across systems."""

from datetime import timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, Response
from sqlalchemy import delete, select, true
from sqlalchemy.orm import Session as DbSession

from ..config import settings
from ..database import get_db
from ..deps import audit, get_current_user, get_portal_session, terminate_user_sessions
from ..mailer import mail_configured, send_mail
from ..models import Application, PasswordResetToken, PortalSession, User
from ..schemas import (
    ChangePasswordRequest,
    ForgotPasswordRequest,
    LoginRequest,
    MyApplication,
    ResetPasswordRequest,
    UserOut,
)
from ..security import burn_password_check, hash_password, hash_token, new_token, utcnow, verify_password

router = APIRouter(prefix="/api", tags=["auth"])


def _find_by_login(db: DbSession, login_name: str) -> User | None:
    """The account for a sign-in name: its email (capitals don't matter) or its 8-digit Employee No.
    Usernames don't sign in; they are only display names."""
    if len(login_name) == 8 and login_name.isascii() and login_name.isdigit():
        return db.scalar(select(User).where(User.employee_no == login_name))
    if "@" in login_name:
        return db.scalar(select(User).where(User.email == login_name.lower()))  # emails are stored in lower case
    return None


@router.post("/auth/login", response_model=UserOut)
def login(body: LoginRequest, request: Request, response: Response, db: DbSession = Depends(get_db)):
    login_name = body.username.strip()
    user = _find_by_login(db, login_name)
    if user is None:
        burn_password_check(body.password)
    if user is None or not verify_password(body.password, user.password_hash) or not user.is_active:
        audit(db, None, "login.failed", target=login_name, request=request)
        db.commit()
        raise HTTPException(401, "Invalid email, Employee No. or password")

    token = new_token()
    db.add(
        PortalSession(
            id=hash_token(token),
            user_id=user.id,
            expires_at=utcnow() + timedelta(minutes=settings.session_ttl_minutes),
        )
    )
    user.last_login_at = utcnow()
    audit(db, user, "login", target=user.username, request=request)
    db.commit()

    response.set_cookie(
        settings.session_cookie_name,
        token,
        max_age=settings.session_ttl_minutes * 60,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        path="/",
    )
    return UserOut.model_validate(user)


@router.post("/auth/logout", status_code=204)
def logout(request: Request, response: Response, db: DbSession = Depends(get_db)):
    session = get_portal_session(request, db)
    if session:
        audit(db, session.user, "logout", target=session.user.username, request=request)
        terminate_user_sessions(db, session.user_id)
        db.commit()
    response.delete_cookie(settings.session_cookie_name, path="/")


@router.get("/auth/me", response_model=UserOut)
def me(user: User = Depends(get_current_user)):
    return UserOut.model_validate(user)


@router.post("/auth/change-password", status_code=204)
def change_password(
    body: ChangePasswordRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
):
    if not verify_password(body.current_password, user.password_hash):
        raise HTTPException(400, "Current password is incorrect")
    if body.new_password == body.current_password:
        raise HTTPException(400, "Choose a password different from the current one")
    user.password_hash = hash_password(body.new_password)
    user.must_change_password = False
    audit(db, user, "user.password_changed", target=user.username, request=request)
    db.commit()


RESET_LINK_MINUTES = 30
RESET_RESEND_SECONDS = 60  # one email per account per minute, so the form can't be used to flood a mailbox


@router.post("/auth/forgot-password", status_code=204)
def forgot_password(body: ForgotPasswordRequest, request: Request, background: BackgroundTasks,
                    db: DbSession = Depends(get_db)):
    """Emails a reset link to the account's address. The answer is the same whether or not the account exists,
    so the form can't be used to find out who has one."""
    if not mail_configured():
        raise HTTPException(503, "Password reset by email isn't available yet. Please contact IT.")
    email = body.email.strip().lower()
    user = db.scalar(select(User).where(User.email == email))  # emails are stored in lower case
    if user is None or not user.is_active:
        audit(db, None, "password.reset_request_unknown", target=email, request=request)
        db.commit()
        return
    now = utcnow()
    recent = db.scalar(select(PasswordResetToken.token_hash).where(
        PasswordResetToken.user_id == user.id,
        PasswordResetToken.created_at > now - timedelta(seconds=RESET_RESEND_SECONDS)))
    if recent:
        return
    db.execute(delete(PasswordResetToken).where(PasswordResetToken.user_id == user.id))  # older links stop working
    token = new_token()
    db.add(PasswordResetToken(token_hash=hash_token(token), user_id=user.id, created_at=now,
                              expires_at=now + timedelta(minutes=RESET_LINK_MINUTES)))
    audit(db, user, "password.reset_requested", target=user.username, request=request)
    db.commit()
    link = f"{settings.frontend_url}/reset-password?token={token}"
    background.add_task(send_mail, [user.email], "Reset your Access Portal password", "\n".join([
        f"Hello {user.display_name},", "",
        "Someone (hopefully you) asked to reset your Access Portal password. To choose a new one, open this link:", "",
        f"  {link}", "",
        f"The link works once, for {RESET_LINK_MINUTES} minutes.",
        "If you didn't ask for this, ignore this email: your password stays the same.",
    ]) + "\n")


@router.post("/auth/reset-password", status_code=204)
def reset_password(body: ResetPasswordRequest, request: Request, db: DbSession = Depends(get_db)):
    row = db.get(PasswordResetToken, hash_token(body.token))
    if row is None or row.expires_at < utcnow() or not row.user or not row.user.is_active:
        raise HTTPException(400, "This reset link is invalid or has expired. Please ask for a new one.")
    user = row.user
    user.password_hash = hash_password(body.new_password)
    user.must_change_password = False  # they chose this one themselves
    db.execute(delete(PasswordResetToken).where(PasswordResetToken.user_id == user.id))
    terminate_user_sessions(db, user.id)  # anyone signed in with the old password is signed out
    audit(db, user, "password.reset", target=user.username, request=request)
    db.commit()


@router.get("/me/applications",response_model=list[MyApplication])
def my_applications(user: User = Depends(get_current_user), db: DbSession = Depends(get_db)):
    """The launchpad: systems the signed-in user has at least one role in."""
    by_app: dict[int, list[str]] = {}
    for role in user.roles:
        by_app.setdefault(role.application_id, []).append(role.name)
    if not by_app:
        return []
    apps = db.scalars(
        select(Application)
        .where(Application.id.in_(by_app), Application.is_active == true())
        .order_by(Application.name)
    ).all()
    return [
        MyApplication(
            id=a.id, name=a.name, description=a.description, home_url=a.home_url,
            roles=sorted(by_app[a.id]),
            permissions=user.permissions_in(a.id),
        )
        for a in apps
    ]
