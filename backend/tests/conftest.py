import os
import tempfile

_tmp = tempfile.mkdtemp()
os.environ.update(
    # SQLite by default. To run against PostgreSQL, set TEST_DATABASE_URL to an EMPTY database, e.g.
    # postgresql+psycopg://uam_app:<password>@127.0.0.1:5432/uam_test (the tests create their own tables and admin).
    DATABASE_URL=os.environ.get("TEST_DATABASE_URL") or f"sqlite:///{_tmp}/test.db",
    KEYS_DIR=f"{_tmp}/keys",
    ISSUER="http://testserver",
    FRONTEND_URL="http://testserver",
    ADMIN_USERNAME="admin",
    ADMIN_EMAIL="admin@pahtama.com",  # the tests sign in as admin with this
    ADMIN_PASSWORD="test-admin-pass",
    FRONTEND_DIST=f"{_tmp}/no-dist",
)

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402


@pytest.fixture(scope="session")
def client():
    with TestClient(app) as c:
        yield c


@pytest.fixture()
def db_session(client):
    """A session on the test database; rows it adds to users/employee_profiles/access_requests are
    removed afterwards."""
    from app.database import SessionLocal
    from app.models import AccessRequest, Employee, User

    tables = (User, Employee, AccessRequest)
    s = SessionLocal()
    before = {t: {i for (i,) in s.query(t.id)} for t in tables}
    try:
        yield s
    finally:
        s.rollback()
        for t in (AccessRequest, User, Employee):
            for row in s.query(t).filter(t.id.notin_(before[t]) if before[t] else True).all():
                s.delete(row)
        s.commit()
        s.close()
