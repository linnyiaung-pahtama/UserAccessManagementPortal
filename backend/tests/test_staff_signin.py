"""Sign in with Employee No. and the employee_no token claim."""
import jwt
from fastapi.testclient import TestClient
from urllib.parse import parse_qs, urlparse

from app.main import app
from tests.test_staff_users import CSV_A, admin_client, create, imp  # noqa: F401
from tests.test_sso_flow import REDIRECT, authorize, first_sign_in, pkce


def test_sign_in_with_employee_no(admin_client, client):
    imp(admin_client, CSV_A)
    assert create(admin_client, username="bee", employee_no="00070002", password="Temp-pass-1").status_code == 201
    with TestClient(app) as browser:
        r = browser.post("/api/auth/login", json={"username": "00070002", "password": "Temp-pass-1"})
        assert r.status_code == 200 and r.json()["username"] == "bee"


def test_unknown_employee_no_same_error(client):
    r = client.post("/api/auth/login", json={"username": "09999999", "password": "x"})
    assert r.status_code == 401 and r.json()["detail"] == "Invalid email, Employee No. or password"


def test_token_has_employee_no_and_no_email(admin_client):
    imp(admin_client, CSV_A)
    c = admin_client
    hr = c.post("/api/admin/applications", json={"name": "Claims check", "redirect_uris": [REDIRECT],
                                                 "home_url": "http://hr.local/"}).json()
    role = c.post(f"/api/admin/applications/{hr['id']}/roles", json={"name": "viewer"}).json()
    made = create(c, username="bee", employee_no="00070002", password="Temp-pass-1")
    assert made.status_code == 201, made.text
    bee = made.json()
    assert c.put(f"/api/admin/users/{bee['id']}/roles", json={"role_ids": [role["id"]]}).status_code == 200

    supported = c.get("/.well-known/openid-configuration").json()["claims_supported"]
    assert "employee_no" in supported and "department" in supported

    with TestClient(app) as browser:
        first_sign_in(browser, "00070002", "Temp-pass-1")
        verifier, challenge = pkce()
        r = authorize(browser, hr["client_id"], challenge)
        code = parse_qs(urlparse(r.headers["location"]).query)["code"][0]
        tokens = c.post("/oauth/token", data={
            "grant_type": "authorization_code", "code": code, "redirect_uri": REDIRECT,
            "code_verifier": verifier}, auth=(hr["client_id"], hr["client_secret"])).json()
        jwk = c.get("/oauth/jwks").json()["keys"][0]
        claims = jwt.decode(tokens["id_token"], jwt.PyJWK(jwk).key, algorithms=["RS256"],
                            audience=hr["client_id"], issuer="http://testserver")
        assert claims["employee_no"] == "00070002" and "email" not in claims
        assert claims["department"] == "Finance"  # the staff list's
        info = c.get("/oauth/userinfo", headers={"Authorization": f"Bearer {tokens['access_token']}"}).json()
        assert info["employee_no"] == "00070002" and "email" not in info
        assert info["department"] == "Finance"


def _tokens_for(c, app_, login, password):
    with TestClient(app) as browser:
        first_sign_in(browser, login, password)
        verifier, challenge = pkce()
        r = authorize(browser, app_["client_id"], challenge)
        code = parse_qs(urlparse(r.headers["location"]).query)["code"][0]
        tokens = c.post("/oauth/token", data={
            "grant_type": "authorization_code", "code": code, "redirect_uri": REDIRECT,
            "code_verifier": verifier}, auth=(app_["client_id"], app_["client_secret"])).json()
        jwk = c.get("/oauth/jwks").json()["keys"][0]
        claims = jwt.decode(tokens["access_token"], jwt.PyJWK(jwk).key, algorithms=["RS256"],
                            audience=app_["client_id"], issuer="http://testserver")
        info = c.get("/oauth/userinfo", headers={"Authorization": f"Bearer {tokens['access_token']}"}).json()
        return claims, info


def test_department_claim_for_accounts_not_on_the_list(admin_client):
    imp(admin_client, CSV_A)
    c = admin_client
    sys_ = c.post("/api/admin/applications", json={"name": "Dept claims", "redirect_uris": [REDIRECT]}).json()
    role = c.post(f"/api/admin/applications/{sys_['id']}/roles", json={"name": "viewer"}).json()
    with_dept = create(c, username="cee", full_name="Cee", email="cee@pahtama.com", not_staff_reason="contractor",
                       department="Logistics", password="Temp-pass-1").json()
    without = create(c, username="dee", full_name="Dee", email="dee@pahtama.com", not_staff_reason="contractor",
                     password="Temp-pass-1").json()
    for u in (with_dept, without):
        assert c.put(f"/api/admin/users/{u['id']}/roles", json={"role_ids": [role["id"]]}).status_code == 200

    claims, info = _tokens_for(c, sys_, "cee@pahtama.com", "Temp-pass-1")
    assert claims["department"] == "Logistics" and info["department"] == "Logistics"
    claims, info = _tokens_for(c, sys_, "dee@pahtama.com", "Temp-pass-1")
    assert "department" not in claims and "department" not in info
