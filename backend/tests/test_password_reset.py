"""An admin's password reset is emailed to the user; users can reset a forgotten password with an emailed link."""
import re
from datetime import timedelta

from fastapi.testclient import TestClient

import app.routers.auth as auth
import app.routers.users as users
from app.database import SessionLocal
from app.main import app
from app.models import PasswordResetToken

ADMIN = {"username": "admin@pahtama.com", "password": "test-admin-pass"}


def _make(client: TestClient, name: str) -> dict:
    return client.post("/api/admin/users", json={
        "not_staff_reason": "test", "username": name, "full_name": f"Test {name}", "email": f"{name}@pahtama.com",
        "password": "first-pass-1"}).json()


def test_admin_reset_is_emailed(client: TestClient, monkeypatch):
    sent: list[tuple[list[str], str, str]] = []
    monkeypatch.setattr(users, "send_mail", lambda to, subject, body: sent.append((to, subject, body)) or True)
    monkeypatch.setattr(users, "mail_configured", lambda: True)
    assert client.post("/api/auth/login", json=ADMIN).status_code == 200
    user = _make(client, "reset.mail")
    try:
        sent.clear()
        r = client.patch(f"/api/admin/users/{user['id']}", json={"password": "reset-pass-9"}).json()
        assert r["emailed"] is True and r["must_change_password"] is True
        assert len(sent) == 1
        to, subject, body = sent[0]
        assert to == ["reset.mail@pahtama.com"] and subject == "Your Access Portal password was reset"
        assert "Temporary password: reset-pass-9" in body and "Email: reset.mail@pahtama.com" in body
        assert "/login" in body
        # Other edits send nothing.
        assert client.patch(f"/api/admin/users/{user['id']}", json={"is_admin": False}).json()["emailed"] is False
        assert len(sent) == 1
    finally:
        client.delete(f"/api/admin/users/{user['id']}")


def test_admin_reset_without_mail_server_says_not_emailed(client: TestClient):
    assert client.post("/api/auth/login", json=ADMIN).status_code == 200
    user = _make(client, "reset.nomail")
    try:
        assert client.patch(f"/api/admin/users/{user['id']}", json={"password": "reset-pass-9"}).json()["emailed"] is False
    finally:
        client.delete(f"/api/admin/users/{user['id']}")


def test_forgot_password_without_mail_server_is_unavailable(client: TestClient):
    r = client.post("/api/auth/forgot-password", json={"email": "admin@pahtama.com"})
    assert r.status_code == 503


def test_forgot_password_flow(client: TestClient, monkeypatch):
    sent: list[tuple[list[str], str, str]] = []
    monkeypatch.setattr(auth, "send_mail", lambda to, subject, body: sent.append((to, subject, body)) or True)
    monkeypatch.setattr(auth, "mail_configured", lambda: True)
    assert client.post("/api/auth/login", json=ADMIN).status_code == 200
    user = _make(client, "forgot.mya")
    try:
        with TestClient(app) as browser:
            assert browser.post("/api/auth/login", json={"username": "forgot.mya@pahtama.com", "password": "first-pass-1"}).status_code == 200

            # Unknown accounts get the same answer, and no email.
            assert browser.post("/api/auth/forgot-password", json={"email": "nobody@pahtama.com"}).status_code == 204
            assert sent == []
            # Only an email is taken: a username or an Employee No. is refused, and nothing is sent.
            assert browser.post("/api/auth/forgot-password", json={"email": "forgot.mya"}).status_code == 422
            assert browser.post("/api/auth/forgot-password", json={"email": "00070001"}).status_code == 422
            assert sent == []

            assert browser.post("/api/auth/forgot-password", json={"email": " Forgot.Mya@Pahtama.com "}).status_code == 204
            assert len(sent) == 1
            to, subject, body = sent[0]
            assert to == ["forgot.mya@pahtama.com"] and subject == "Reset your Access Portal password"
            token = re.search(r"/reset-password\?token=(\S+)", body).group(1)

            # Asking again within a minute sends nothing more; the first link still works.
            assert browser.post("/api/auth/forgot-password", json={"email": "forgot.mya@pahtama.com"}).status_code == 204
            assert len(sent) == 1

            assert browser.post("/api/auth/reset-password", json={"token": "wrong", "new_password": "brand-new-9"}).status_code == 400
            assert browser.post("/api/auth/reset-password", json={"token": token, "new_password": "short"}).status_code == 422
            assert browser.post("/api/auth/reset-password", json={"token": token, "new_password": "brand-new-9"}).status_code == 204
            # Single use; and the reset signed this browser out.
            assert browser.post("/api/auth/reset-password", json={"token": token, "new_password": "brand-new-10"}).status_code == 400
            assert browser.get("/api/auth/me").status_code == 401

            assert browser.post("/api/auth/login", json={"username": "forgot.mya@pahtama.com", "password": "first-pass-1"}).status_code == 401
            me = browser.post("/api/auth/login", json={"username": "forgot.mya@pahtama.com", "password": "brand-new-9"})
            assert me.status_code == 200 and me.json()["must_change_password"] is False

        actions = {e["action"] for e in client.get("/api/admin/audit").json() if e["target"] == "forgot.mya"}
        assert {"password.reset_requested", "password.reset"} <= actions
    finally:
        client.delete(f"/api/admin/users/{user['id']}")


def test_expired_reset_link_is_refused(client: TestClient, monkeypatch):
    sent: list[str] = []
    monkeypatch.setattr(auth, "send_mail", lambda to, subject, body: sent.append(body) or True)
    monkeypatch.setattr(auth, "mail_configured", lambda: True)
    assert client.post("/api/auth/login", json=ADMIN).status_code == 200
    user = _make(client, "forgot.old")
    try:
        assert client.post("/api/auth/forgot-password", json={"email": "forgot.old@pahtama.com"}).status_code == 204
        token = re.search(r"token=(\S+)", sent[0]).group(1)
        with SessionLocal() as db:
            row = db.query(PasswordResetToken).filter_by(user_id=user["id"]).one()
            row.expires_at = row.expires_at - timedelta(hours=1)
            db.commit()
        assert client.post("/api/auth/reset-password", json={"token": token, "new_password": "brand-new-9"}).status_code == 400
    finally:
        client.delete(f"/api/admin/users/{user['id']}")
