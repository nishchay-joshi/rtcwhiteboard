import asyncio

import pytest
from app import config, limits, names
from conftest import add, code_of, get, send


def test_bucket_refills(monkeypatch):
    now = [0.0]
    monkeypatch.setattr(limits.time, "monotonic", lambda: now[0])
    b = limits.Bucket(rate=10, burst=2)
    assert [b.allow(), b.allow(), b.allow()] == [True, True, False]
    now[0] = 0.1
    assert [b.allow(), b.allow()] == [True, False]
    now[0] = 100
    assert b.spend(5) == pytest.approx(0.3)


def test_login_attempts(server, login):
    login("ann")
    codes = [
        server.post("/api/auth/login", json={"email": "ann@x.io", "password": "nope"}).status_code for _ in range(11)
    ]
    assert codes == [401] * 10 + [429]
    # the lock is per account, not on everything
    assert server.post("/api/auth/login", json={"email": "bob@x.io", "password": "nope"}).status_code == 401


def test_api_flood(server):
    replies = [server.get("/api/auth/me") for _ in range(260)]
    refused = [r for r in replies if r.status_code == 429]
    assert replies[199].status_code == 200 and refused
    assert int(refused[0].headers["retry-after"]) >= 1
    assert server.get("/health").status_code == 200


def test_can_be_switched_off(server, monkeypatch):
    monkeypatch.setattr(config, "RATE_LIMITS", False)
    assert {server.get("/api/auth/me").status_code for _ in range(300)} == {200}


def test_fast_editor_is_slowed_not_dropped(pair, monkeypatch):
    a, _ = pair
    for n in range(330):
        send(a, n, add(f"e{n}"))
    assert [get(a, "applied")["n"] for _ in range(330)] == list(range(330))
    assert get(a, "ack")["n"] == 329


def test_limiter_memory_is_bounded(monkeypatch):
    monkeypatch.setattr(limits.Limiter, "MAX_KEYS", 100)
    limiter = limits.Limiter("test", rate=1, burst=5)
    for i in range(1000):
        asyncio.run(limiter.allow(i))
    assert len(limiter.buckets) <= 100


def test_colours_never_repeat():
    assert len({names.color(i) for i in range(250)}) == 250


def test_huge_bodies_are_not_parsed(server):
    for path in ("/api/auth/login", "/api/auth/signup"):
        assert server.post(path, content=b'{"email":[' + b"[]," * 100_000 + b"[]]}").status_code == 413


def test_login_flood_over_many_emails(server):
    codes = [
        server.post("/api/auth/login", json={"email": f"{i}@x.io", "password": "x"}).status_code for i in range(45)
    ]
    assert codes.count(429) >= 3


def test_connection_flood(server, board, monkeypatch):
    monkeypatch.setattr(limits.CONNECTIONS, "burst", 3)
    monkeypatch.setattr(limits.CONNECTIONS, "rate", 0.001)
    codes = []
    for _ in range(5):
        with server.websocket_connect(f"/api/boards/{board[0]}/ws") as ws:
            codes.append(code_of(ws))
    assert codes == [4401] * 3 + [4429] * 2


def test_big_presence_is_refused(pair):
    a, _ = pair
    a.send_json({"t": "presence", "page": "x" * 300_000})
    assert code_of(a) == 1008
