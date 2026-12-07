"""The application tiles on the sign-in page: chosen and ordered by an admin, shown to everyone (active ones only)."""
from fastapi.testclient import TestClient

from app.main import app

REDIRECT = "http://tiles.local/callback"


def test_admin_chooses_sign_in_tiles(client: TestClient):
    assert client.post("/api/auth/login", json={"username": "admin@pahtama.com", "password": "test-admin-pass"}).status_code == 200
    a, b, c = (client.post("/api/admin/applications", json={"name": f"Tile {n}", "redirect_uris": [REDIRECT]}).json()
               for n in ("A", "B", "C"))
    assert a["sign_in_tile"] is None  # not on the sign-in page until an admin picks it

    put = lambda ids: client.put("/api/admin/sign-in-tiles", json={"application_ids": ids})  # noqa: E731
    chosen = put([c["id"], a["id"]])
    assert chosen.status_code == 200
    assert [t["name"] for t in chosen.json()] == ["Tile C", "Tile A"]  # the admin's order, not alphabetical
    assert client.get(f"/api/admin/applications/{c['id']}").json()["sign_in_tile"] == 1

    with TestClient(app) as public:  # nobody signed in
        assert [t["name"] for t in public.get("/api/sign-in-tiles").json()] == ["Tile C", "Tile A"]
        assert public.put("/api/admin/sign-in-tiles", json={"application_ids": []}).status_code == 401

        # A disabled system keeps its place but isn't shown.
        client.patch(f"/api/admin/applications/{c['id']}", json={"is_active": False})
        assert [t["name"] for t in public.get("/api/sign-in-tiles").json()] == ["Tile A"]
        client.patch(f"/api/admin/applications/{c['id']}", json={"is_active": True})

        # Replacing the list clears the ones left out.
        assert put([b["id"]]).status_code == 200
        assert [t["name"] for t in public.get("/api/sign-in-tiles").json()] == ["Tile B"]
        assert client.get(f"/api/admin/applications/{a['id']}").json()["sign_in_tile"] is None

    assert put([a["id"], a["id"]]).status_code == 400  # duplicates
    assert put([999999]).status_code == 400  # unknown system
    too_many = put(list(range(1, 14)))  # thirteen: more than the twelve places
    assert too_many.status_code == 400 and "up to 12" in too_many.json()["detail"]

    # The admin picks how many: here ten, in their own order.
    more = [client.post("/api/admin/applications", json={"name": f"Tile {n}", "redirect_uris": [REDIRECT]}).json()["id"]
            for n in "DEFGHIJ"]
    ten = [c["id"], b["id"], a["id"], *more]
    assert put(ten).status_code == 200
    with TestClient(app) as public:
        shown = public.get("/api/sign-in-tiles").json()
        assert [t["id"] for t in shown] == ten
    assert "app.sign_in_tiles" in {e["action"] for e in client.get("/api/admin/audit").json()}

    assert put([]).status_code == 200  # none: the sign-in page shows no tiles
