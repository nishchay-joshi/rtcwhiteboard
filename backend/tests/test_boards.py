import time

import pytest
from conftest import element


def test_outsiders_see_nothing(server, board, login):
    board_id, *_ = board
    eve = login("eve")
    assert server.get("/api/boards", headers=eve).json() == []
    assert server.get(f"/api/boards/{board_id}/share", headers=eve).status_code == 404
    assert server.delete(f"/api/boards/{board_id}", headers=eve).status_code == 404


def test_only_owner_manages(server, board):
    board_id, ann, bob = board
    members = {m["name"]: m["id"] for m in server.get(f"/api/boards/{board_id}/share", headers=bob).json()["members"]}
    assert server.delete(f"/api/boards/{board_id}", headers=bob).status_code == 403
    assert server.post(f"/api/boards/{board_id}/share/reset", headers=bob).status_code == 403
    assert server.delete(f"/api/boards/{board_id}/members/{members['ann']}", headers=bob).status_code == 403
    assert server.delete(f"/api/boards/{board_id}/members/{members['ann']}", headers=ann).status_code == 400
    assert server.delete(f"/api/boards/{board_id}/members/{members['bob']}", headers=bob).status_code == 200
    assert server.get("/api/boards", headers=bob).json() == []


def test_reset_kills_old_link(server, board, login):
    board_id, ann, _ = board
    old = server.get(f"/api/boards/{board_id}/share", headers=ann).json()["token"]
    new = server.post(f"/api/boards/{board_id}/share/reset", headers=ann).json()["token"]
    eve = login("eve")
    assert server.post(f"/api/join/{old}", headers=eve).status_code == 404
    assert server.post(f"/api/join/{new}", headers=eve).status_code == 200


def test_import(server, login):
    ann = login("ann")
    doc = {"pages": [{"id": "p", "name": "P", "order": 0}], "elements": {"p": [element()]}}
    assert server.post("/api/boards", json={"name": "Imported", "doc": doc}, headers=ann).status_code == 200
    bad = {**doc, "elements": {"p": [element(src="https://evil.example/x.png")]}}
    assert server.post("/api/boards", json={"name": "Bad", "doc": bad}, headers=ann).status_code == 422
    assert [b["name"] for b in server.get("/api/boards", headers=ann).json()] == ["Imported"]


@pytest.mark.parametrize("body", [b"", b"[]", b"{}", b'{"name": 1}', b'{"name":"\\ud800"}', b"[" * 100_000])
def test_garbage_create(server, login, body):
    assert server.post("/api/boards", content=body, headers=login("ann")).status_code == 422


def names(server, board_id, headers, **params):
    entries = server.get(f"/api/boards/{board_id}/activity", headers=headers, params=params).json()
    return [f"{e['name']} {e['verb']} {e['detail']}".strip() for e in entries]


def test_activity_covers_membership(server, board):
    board_id, ann, bob = board
    server.post(f"/api/boards/{board_id}/share/reset", headers=ann)
    bob_id = server.get("/api/auth/me", headers=bob).json()["user"]["id"]
    server.delete(f"/api/boards/{board_id}/members/{bob_id}", headers=ann)
    wait_until(lambda: len(names(server, board_id, ann)) == 3)
    assert names(server, board_id, ann) == ["ann removed bob", "ann reset the invite link", "ann created board"]
    assert names(server, board_id, ann, limit=1, before=2) == ["ann created board"]
    assert server.get(f"/api/boards/{board_id}/activity", headers=bob).status_code == 404


def wait_until(check, seconds=3):
    end = time.time() + seconds
    while not check():
        assert time.time() < end, "timed out"
        time.sleep(0.02)


def test_removed_people_cannot_use_the_old_link(server, board):
    board_id, ann, bob = board
    token = server.get(f"/api/boards/{board_id}/share", headers=bob).json()["token"]
    bob_id = server.get("/api/auth/me", headers=bob).json()["user"]["id"]
    server.delete(f"/api/boards/{board_id}/members/{bob_id}", headers=ann)
    assert server.post(f"/api/join/{token}", headers=bob).status_code == 404


@pytest.mark.parametrize("pages, items", [(["p", "p"], ["a"]), (["p"], ["a", "a"]), (["__proto__"], [])])
def test_import_with_clashing_ids(server, login, pages, items):
    doc = {
        "pages": [{"id": p, "name": "P", "order": 0} for p in pages],
        "elements": {p: [element(i) for i in items] for p in pages},
    }
    assert server.post("/api/boards", json={"name": "x", "doc": doc}, headers=login("ann")).status_code == 422
