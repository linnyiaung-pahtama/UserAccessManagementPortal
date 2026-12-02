"""The guide for app owners on connecting an app to UAM (app/docs/uam-integration-guide.md), for admins to download."""
from pathlib import Path

from fastapi import APIRouter, Depends
from fastapi.responses import FileResponse

from ..deps import require_admin
from ..models import User

GUIDE = Path(__file__).resolve().parent.parent / "docs" / "uam-integration-guide.md"

router = APIRouter(prefix="/api/admin/integration-guide", tags=["admin: applications"])


@router.get("")
def integration_guide(_: User = Depends(require_admin)):
    return FileResponse(GUIDE, media_type="text/markdown; charset=utf-8", filename=GUIDE.name)
