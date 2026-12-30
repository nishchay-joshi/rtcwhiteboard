import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app import auth, config, limits
from app.main import app


@pytest.fixture(autouse=True)
def fresh_state():
    auth._cache.clear()
    for limiter in limits.ALL:
        limiter.buckets.clear()


@pytest.fixture
def server(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DB_PATH", str(tmp_path / "test.db"))
    with TestClient(app) as client:
        yield client


@pytest.fixture
def login(server):
    """Make a user; returns headers that act as them."""

    def make(name: str | None) -> dict:
        body = {"name": name, "email": f"{name}@x.io", "password": "password1"}
        r = server.post("/api/auth/signup", json=body) if name else server.post("/api/auth/guest")
        assert r.status_code == 200, r.text
        cookie = r.cookies[auth.COOKIE]
        server.cookies.clear()
        return {"cookie": f"{auth.COOKIE}={cookie}"}

    return make


@pytest.fixture
def board(server, login):
    """A board shared by ann (owner) and bob."""
    ann, bob = login("ann"), login("bob")
    board_id = server.post("/api/boards", json={"name": "Plan"}, headers=ann).json()["id"]
    token = server.get(f"/api/boards/{board_id}/share", headers=ann).json()["token"]
    assert server.post(f"/api/join/{token}", headers=bob).json()["id"] == board_id
    return board_id, ann, bob


@pytest.fixture
def pair(server, board):
    """Ann and bob, both connected."""
    board_id, ann, bob = board
    url = f"/api/boards/{board_id}/ws"
    with server.websocket_connect(url, headers=ann) as a:
        assert get(a, "sync")["peers"] == []
        with server.websocket_connect(url, headers=bob) as b:
            assert [p["name"] for p in get(b, "sync")["peers"]] == ["ann"]
            assert get(a, "join")["peer"]["name"] == "bob"
            get(b, "log")
            yield a, b


def get(ws, kind: str) -> dict:
    """The next message of this kind, skipping others."""
    for _ in range(400):
        message = ws.receive_json()
        if message["t"] == kind:
            return message
    raise AssertionError(f"no {kind}")


def code_of(ws) -> int:
    """Read until the server closes the connection."""
    with pytest.raises(WebSocketDisconnect) as e:
        for _ in range(400):
            ws.receive_json()
    return e.value.code


def element(id="e1", **patch) -> dict:
    return {
        "id": id, "type": "rectangle", "x": 0, "y": 0, "w": 10, "h": 10, "rot": 0, "z": 1, "stroke": "ink",
        "fill": "none", "strokeWidth": 2, "dash": "solid", "opacity": 1, "sketch": False, "round": True, "seed": 1,
        "text": "", "fontSize": 20, "font": "sans", "align": "center", **patch,
    }  # fmt: skip


def add(id="e1", page="page-1", **patch) -> dict:
    return {"k": "add", "p": page, "e": element(id, **patch)}


def patch(id="e1", page="page-1", /, **fields) -> dict:
    return {"k": "set", "p": page, "id": id, "f": fields}


def send(ws, n: int, *ops) -> None:
    ws.send_json({"t": "ops", "n": n, "ops": list(ops)})
