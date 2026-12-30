import pytest


def test_health(server):
    assert server.get("/health").json() == {"status": "ok"}


def test_signup_login_logout(server, login):
    headers = login("ann")
    assert server.get("/api/auth/me", headers=headers).json()["user"]["name"] == "ann"
    assert server.post("/api/auth/login", json={"email": "ANN@x.io", "password": "password1"}).status_code == 200
    server.cookies.clear()
    server.post("/api/auth/logout", headers=headers)
    assert server.get("/api/auth/me", headers=headers).json()["user"] is None


def test_cookie_is_not_readable_by_scripts(server):
    r = server.post("/api/auth/signup", json={"name": "a", "email": "a@x.io", "password": "password1"})
    assert "httponly" in r.headers["set-cookie"].lower() and "samesite=lax" in r.headers["set-cookie"].lower()


@pytest.mark.parametrize("patch", [{"password": "short"}, {"email": "nope"}, {"name": "  "}])
def test_bad_signup(server, patch):
    assert (
        server.post(
            "/api/auth/signup", json={"name": "a", "email": "a@x.io", "password": "password1", **patch}
        ).status_code
        == 422
    )


def test_duplicate_email(server, login):
    login("ann")
    assert (
        server.post("/api/auth/signup", json={"name": "b", "email": "Ann@X.io", "password": "password1"}).status_code
        == 409
    )


def test_wrong_password(server, login):
    login("ann")
    for email in ("ann@x.io", "nobody@x.io"):
        r = server.post("/api/auth/login", json={"email": email, "password": "nope"})
        assert (r.status_code, r.json()["detail"]) == (401, "Wrong email or password")


def test_guest(server):
    guest = server.post("/api/auth/guest").json()
    assert guest["guest"] and guest["name"].count(" ") == 1
    assert server.post("/api/auth/guest").json() == guest  # asking again keeps the same one
    assert server.post("/api/boards", json={"name": "Mine"}).status_code == 200


def test_guest_signs_up_and_keeps_boards(server):
    guest = server.post("/api/auth/guest").json()
    server.post("/api/boards", json={"name": "Mine"})
    user = server.post("/api/auth/signup", json={"name": "Ann", "email": "a@x.io", "password": "password1"}).json()
    assert user["id"] == guest["id"] and not user["guest"]
    assert server.get("/api/auth/me").json()["user"]["name"] == "Ann"
    assert [b["name"] for b in server.get("/api/boards").json()] == ["Mine"]


def test_guest_logs_in_and_keeps_boards(server, login):
    login("ann")
    server.post("/api/auth/guest")
    server.post("/api/boards", json={"name": "Mine"})
    server.post("/api/auth/login", json={"email": "ann@x.io", "password": "password1"})
    assert [b["name"] for b in server.get("/api/boards").json()] == ["Mine"]


def test_signup_cannot_take_over_an_account(server, login):
    headers = login("ann")
    r = server.post("/api/auth/signup", json={"name": "X", "email": "x@x.io", "password": "password2"}, headers=headers)
    assert r.json()["id"] != server.get("/api/auth/me", headers=headers).json()["user"]["id"]


def test_login_required(server):
    assert server.get("/api/boards").status_code == 401
    assert server.post("/api/boards", json={"name": "x"}).status_code == 401


def test_cross_site_write_blocked(server, login):
    headers = login("ann")
    assert (
        server.post(
            "/api/boards", json={"name": "x"}, headers={**headers, "origin": "https://evil.example"}
        ).status_code
        == 403
    )
    assert (
        server.post("/api/boards", json={"name": "x"}, headers={**headers, "origin": "http://testserver"}).status_code
        == 200
    )


def test_old_guest_cookie_does_not_open_the_new_account(server, login):
    guest = login(None)
    server.post("/api/auth/signup", json={"name": "A", "email": "a@x.io", "password": "password1"}, headers=guest)
    server.cookies.clear()
    assert server.get("/api/auth/me", headers=guest).json()["user"] is None


def test_merging_a_guest_keeps_ownership(server, login):
    ann, guest = login("ann"), login(None)
    board = server.post("/api/boards", json={"name": "Mine"}, headers=guest).json()["id"]
    token = server.get(f"/api/boards/{board}/share", headers=guest).json()["token"]
    server.post(f"/api/join/{token}", headers=ann)
    server.post("/api/auth/login", json={"email": "ann@x.io", "password": "password1"}, headers=guest)
    assert [(b["name"], b["role"], b["people"]) for b in server.get("/api/boards").json()] == [("Mine", "owner", 1)]


def test_odd_input_is_a_client_error(server):
    odd = {"content-type": "application/json"}
    assert server.post("/api/auth/login", content=b'{"email":"\\ud800","password":"x"}', headers=odd).status_code == 422
    assert server.post("/api/auth/guest", headers={"origin": "http://["}).status_code == 403
    assert server.get("/%00").status_code in (200, 404)
    assert server.get("/" + "a" * 3000).status_code in (200, 404)
