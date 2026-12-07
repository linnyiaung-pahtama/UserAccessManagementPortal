"""Capitals don't matter in emails at sign-in, nor in usernames for uniqueness, whatever database is used.
People sign in with their email or Employee No., never their username.
(SQL Server ignored them by itself; PostgreSQL and SQLite compare text exactly.)"""
import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import IntegrityError

from app.database import SessionLocal
from app.main import app
from app.models import User


def test_sign_in_with_email_ignores_capitals_and_username_does_not_sign_in(client: TestClient):
    assert client.post("/api/auth/login", json={"username": "admin@pahtama.com", "password": "test-admin-pass"}).status_code == 200
    user = client.post("/api/admin/users", json={
        "not_staff_reason": "test", "username": "case.mya", "full_name": "Case Mya", "email": "case.mya@pahtama.com",
        "password": "case-temp-1"}).json()
    try:
        with TestClient(app) as browser:
            for name in ("case.mya@pahtama.com", "Case.Mya@Pahtama.com", " CASE.MYA@PAHTAMA.COM "):
                assert browser.post("/api/auth/login", json={"username": name, "password": "case-temp-1"}).status_code == 200, name
            assert browser.post("/api/auth/login", json={"username": "case.mya@pahtama.com", "password": "wrong"}).status_code == 401
            r = browser.post("/api/auth/login", json={"username": "case.mya", "password": "case-temp-1"})  # username
            assert r.status_code == 401 and r.json()["detail"] == "Invalid email, Employee No. or password"
    finally:
        client.delete(f"/api/admin/users/{user['id']}")


def test_database_refuses_same_username_with_other_capitals():
    with SessionLocal() as db:
        db.add(User(username="case.dup", email="case.dup1@pahtama.com", password_hash="x"))
        db.commit()
        try:
            db.add(User(username="Case.Dup", email="case.dup2@pahtama.com", password_hash="x"))
            with pytest.raises(IntegrityError):
                db.commit()
            db.rollback()
        finally:
            db.query(User).filter(User.email.in_(["case.dup1@pahtama.com", "case.dup2@pahtama.com"])).delete()
            db.commit()
