"""Capitals don't matter in usernames: at sign-in, and for uniqueness, whatever database is used.
(SQL Server ignored them by itself; PostgreSQL and SQLite compare text exactly.)"""
import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import IntegrityError

from app.database import SessionLocal
from app.main import app
from app.models import User


def test_sign_in_ignores_capitals(client: TestClient):
    assert client.post("/api/auth/login", json={"username": "admin", "password": "test-admin-pass"}).status_code == 200
    user = client.post("/api/admin/users", json={
        "not_staff_reason": "test", "username": "case.mya", "full_name": "Case Mya", "email": "case.mya@pahtama.com",
        "password": "case-temp-1"}).json()
    try:
        with TestClient(app) as browser:
            for name in ("case.mya", "Case.Mya", "CASE.MYA", " case.mya ", "Case.Mya@Pahtama.com"):
                assert browser.post("/api/auth/login", json={"username": name, "password": "case-temp-1"}).status_code == 200, name
            assert browser.post("/api/auth/login", json={"username": "Case.Mya", "password": "wrong"}).status_code == 401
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
