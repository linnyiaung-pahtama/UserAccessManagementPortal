"""The app owners' integration guide: admins can download it; nobody else can."""
from fastapi.testclient import TestClient

from app.main import app

GUIDE = "/api/admin/integration-guide"


def test_admin_downloads_guide(client):
    assert client.post("/api/auth/login", json={"username": "admin@pahtama.com", "password": "test-admin-pass"}).status_code == 200
    r = client.get(GUIDE)
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/markdown")
    assert 'filename="uam-integration-guide.md"' in r.headers["content-disposition"]
    assert r.text.startswith("# Integrating an app with the Access Portal (UAM)")


def test_guide_needs_sign_in(client):
    with TestClient(app) as public:
        assert public.get(GUIDE).status_code == 401
