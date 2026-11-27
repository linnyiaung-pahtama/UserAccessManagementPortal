"""The application tiles floating around the sign-in card (and named in "Sign in once, then open ...").

Admins choose how many tiles there are (0 up to SIGN_IN_TILES_MAX), which applications fill them, and in what order,
on the Applications page. The choice is kept in the applications table itself (applications.sign_in_tile = place
1, 2, 3 ..., NULL = not shown), so it needs no table of its own: the number of tiles is the number of applications
with a place. The public list only ever includes active applications, and only their names."""

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select, true, update
from sqlalchemy.orm import Session as DbSession

from ..database import get_db
from ..deps import audit, require_admin
from ..models import Application, User
from ..schemas import SIGN_IN_TILES_MAX, SignInTile, SignInTilesUpdate

public = APIRouter(prefix="/api/sign-in-tiles", tags=["sign-in page"])
router = APIRouter(prefix="/api/admin/sign-in-tiles", tags=["admin: sign-in page"])


def _chosen(db: DbSession, active_only: bool) -> list[Application]:
    stmt = select(Application).where(Application.sign_in_tile.is_not(None))
    if active_only:
        stmt = stmt.where(Application.is_active == true())
    return list(db.scalars(stmt.order_by(Application.sign_in_tile, Application.name)).all())


@public.get("", response_model=list[SignInTile])
def sign_in_tiles(db: DbSession = Depends(get_db)):
    """Shown to everyone before they sign in: the chosen applications that are active, in the admin's order."""
    return [SignInTile(id=a.id, name=a.name) for a in _chosen(db, active_only=True)]


@router.put("", response_model=list[SignInTile])
def set_sign_in_tiles(body: SignInTilesUpdate, request: Request, db: DbSession = Depends(get_db),
                      admin: User = Depends(require_admin)):
    """Replace the chosen applications. The list order is the order on the sign-in page; an empty list shows none."""
    ids = body.application_ids
    if len(ids) > SIGN_IN_TILES_MAX:
        raise HTTPException(400, f"The sign-in page shows up to {SIGN_IN_TILES_MAX} applications. Untick one first.")
    if len(set(ids)) != len(ids):
        raise HTTPException(400, "Each application can appear only once")
    apps = {a.id: a for a in db.scalars(select(Application).where(Application.id.in_(ids))).all()} if ids else {}
    missing = [i for i in ids if i not in apps]
    if missing:
        raise HTTPException(400, f"Application id(s) {missing} not found")

    before = [a.name for a in _chosen(db, active_only=False)]
    db.execute(update(Application).values(sign_in_tile=None))
    for place, app_id in enumerate(ids, start=1):
        apps[app_id].sign_in_tile = place
    after = [apps[i].name for i in ids]
    if after != before:
        audit(db, admin, "app.sign_in_tiles", target="Sign-in page", detail=", ".join(after) or "none", request=request)
    db.commit()
    return [SignInTile(id=apps[i].id, name=apps[i].name) for i in ids]
