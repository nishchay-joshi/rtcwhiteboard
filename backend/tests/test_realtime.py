import json

import pytest
from conftest import add, code_of, get, patch, send
from starlette.websockets import WebSocketDisconnect


def test_edits_reach_others_and_are_saved(server, board, pair):
    a, b = pair
    send(a, 1, add())
    assert get(b, "ops")["ops"][0]["e"]["id"] == "e1"
    assert get(a, "ack")["n"] == 1
    from app import db

    assert db.one("SELECT COUNT(*) FROM elements")[0] == 1  # an ack means it is on disk
    with server.websocket_connect(f"/api/boards/{board[0]}/ws", headers=board[1]) as late:
        assert get(late, "sync")["doc"]["elements"]["page-1"][0]["id"] == "e1"


def test_everything_survives_a_restart(server, board, pair):
    a, _ = pair
    send(
        a,
        1,
        add("e1"),
        add("e2", text="héllo 🎉"),
        {"k": "page", "page": {"id": "p2", "name": "Two", "order": 1}, "new": True},
    )
    send(a, 2, add("e3", page="p2"), {"k": "del", "p": "page-1", "id": "e1"}, {"k": "name", "name": "New name"})
    while get(a, "ack")["n"] != 2:
        pass
    hub = server.app.state.hub
    live = hub.rooms[board[0]].doc.json()
    hub.rooms.clear()
    loaded = hub.open(board[0]).doc
    assert json.loads(loaded.json()) == json.loads(live)
    assert loaded.name == "New name" and list(loaded.elements["p2"]) == ["e3"]
    assert loaded.elements["page-1"]["e2"].data["text"] == "héllo 🎉"


def test_different_fields_merge(server, board, pair):
    a, b = pair
    send(a, 1, add())
    get(b, "ops")
    send(a, 2, patch(x=50))
    get(b, "ops")
    send(b, 1, patch(fill="#ff0000", text="hi"))
    get(a, "ops")
    send(b, 2, patch("e1", "gone", x=1))
    stored = get(b, "sync")["doc"]["elements"]["page-1"][0]
    assert (stored["x"], stored["fill"], stored["text"]) == (50, "#ff0000", "hi")


def test_edit_of_deleted_thing_resyncs_sender(pair):
    a, b = pair
    send(a, 1, patch("ghost", x=1), add("e2"))
    reply = get(a, "sync")
    assert reply["ack"] == 1 and not reply["refused"]
    assert [o["k"] for o in get(b, "ops")["ops"]] == ["add"]


def test_last_page_stays(pair):
    a, _ = pair
    send(a, 1, {"k": "delpage", "id": "page-1"})
    assert len(get(a, "sync")["doc"]["pages"]) == 1


@pytest.mark.parametrize("op", [
    add(src="https://evil.example/x.png"),
    add(type="script"),
    add(type=["x"]),
    add(w=-5),
    add(opacity=True),
    add(points=[{"x": 1}]),
    add(points=[]),
    add(fontSize=5000),
    add(page="__proto__"),
    add("constructor"),
    patch("e0", x="1"),
    patch("e0", x=None),
    patch("e0", id="other"),
    {"k": "what"},
    7,
])  # fmt: skip
def test_bad_ops_are_refused_whole(pair, op):
    a, b = pair
    send(a, 1, add("e0"))
    get(b, "ops")
    send(a, 2, add("fine"), op)
    reply = get(a, "sync")
    assert reply["refused"] and [e["id"] for e in reply["doc"]["elements"]["page-1"]] == ["e0"]


def test_unknown_fields_are_dropped(pair):
    a, b = pair
    send(a, 1, add(onclick="alert(1)"))
    assert "onclick" not in get(b, "ops")["ops"][0]["e"]


def test_optional_fields_can_be_removed(pair):
    a, b = pair
    send(a, 1, add(locked=True), patch(locked=None))
    assert get(b, "ops")["ops"][1]["f"] == {"locked": None}
    send(b, 1, patch("ghost", x=1))
    assert "locked" not in get(b, "sync")["doc"]["elements"]["page-1"][0]


PRESENCE = {"t": "presence", "page": "page-1", "cursor": {"x": 1, "y": 2}, "laser": False, "sel": ["e1"], "live": None}


def test_presence_is_batched(pair):
    a, b = pair
    for x in range(20):
        a.send_json({**PRESENCE, "cursor": {"x": x, "y": 0}})
    batches = 0
    while True:
        batches += 1
        (seen,) = get(b, "presence")["peers"].values()
        if seen["cursor"]["x"] == 19:
            break
    assert batches < 10


def test_everyone_gets_their_own_colour(server, board, login):
    board_id, ann, _ = board
    token = server.get(f"/api/boards/{board_id}/share", headers=ann).json()["token"]
    sockets, colors = [], set()
    for _ in range(25):
        guest = login(None)
        server.post(f"/api/join/{token}", headers=guest)
        ws = server.websocket_connect(f"/api/boards/{board_id}/ws", headers=guest).__enter__()
        sockets.append(ws)
        colors.add(get(ws, "sync")["you"]["color"])
    assert len(colors) == 25
    for ws in sockets:
        ws.__exit__(None, None, None)


@pytest.mark.parametrize(
    "raw",
    [
        "",
        "[]",
        "{",
        '{"t":"x"}',
        '{"t":"ops","n":1,"ops":[NaN]}',
        '{"t":"presence"}',
        '{"t":"ops","n":true,"ops":[]}',
        "[" * 100_000,
    ],
)
def test_garbage_closes_only_the_sender(pair, raw):
    a, b = pair
    a.send_text(raw)
    assert code_of(a) == 1008
    get(b, "leave")


def test_access(server, board, login):
    url = f"/api/boards/{board[0]}/ws"
    with server.websocket_connect(url) as ws:
        assert code_of(ws) == 4401
    with server.websocket_connect(url, headers=login("eve")) as ws:
        assert code_of(ws) == 4404
    with pytest.raises(WebSocketDisconnect):
        with server.websocket_connect(url, headers={**board[1], "origin": "https://evil.example"}):
            pass


def test_removed_member_is_disconnected(server, board, pair):
    board_id, ann, _ = board
    a, b = pair
    people = server.get(f"/api/boards/{board_id}/share", headers=ann).json()["members"]
    bob = next(m["id"] for m in people if m["name"] == "bob")
    server.delete(f"/api/boards/{board_id}/members/{bob}", headers=ann)
    assert code_of(b) == 4404
    get(a, "leave")


def test_logout_disconnects(server, board, pair):
    server.post("/api/auth/logout", headers=board[2])
    assert code_of(pair[1]) == 4401


def test_deleting_the_board_disconnects_everyone(server, board, pair):
    send(pair[0], 1, add())
    server.delete(f"/api/boards/{board[0]}", headers=board[1])
    assert [code_of(ws) for ws in pair] == [4404, 4404]


def test_another_worker_taking_over_closes_the_room(server, board, pair):
    """Two workers serving one board must never overwrite each other."""
    from app import db

    a, _ = pair
    server.portal.call(db.write, lambda c: c.execute("UPDATE boards SET version = version + 1"))
    send(a, 1, add())
    assert code_of(a) == 1012  # not acknowledged: the client reconnects and sends it again
    with server.websocket_connect(f"/api/boards/{board[0]}/ws", headers=board[1]) as again:
        get(again, "sync")
        send(again, 1, add())
        assert get(again, "ack")["n"] == 1


def test_viewers_of_a_stale_room_are_moved_along(server, board, pair):
    """Nobody edits here, so only housekeeping can notice that another worker took over."""
    from app import db

    server.portal.call(db.write, lambda c: c.execute("UPDATE boards SET version = version + 5"))
    server.portal.call(server.app.state.hub.check_access)
    assert [code_of(ws) for ws in pair] == [1012, 1012]


def test_one_failing_board_does_not_hurt_others(server, login):
    """All rooms share a transaction, so a broken one has to be isolated."""
    from app import db

    ann = login("ann")
    ids = [server.post("/api/boards", json={"name": n}, headers=ann).json()["id"] for n in "xy"]
    with (
        server.websocket_connect(f"/api/boards/{ids[0]}/ws", headers=ann) as x,
        server.websocket_connect(f"/api/boards/{ids[1]}/ws", headers=ann) as y,
    ):
        get(x, "sync"), get(y, "sync")
        # its page vanishes behind the room's back, so saving breaks a foreign key
        server.portal.call(db.write, lambda c: c.execute("DELETE FROM pages WHERE board_id = ?", (ids[0],)))
        send(x, 1, add())
        send(y, 1, add())
        assert get(y, "ack")["n"] == 1
        assert code_of(x) == 1012


def test_activity(server, board, pair):
    a, b = pair
    send(a, 1, add("e1"), add("e2"), add("arrow", type="arrow", startBind="e1"))
    send(a, 2, patch("e1", x=5), patch("arrow", x=2, w=4))
    send(a, 3, patch("e1", x=9))
    send(b, 1, patch("e2", text="Launch plan"))
    send(b, 2, {"k": "del", "p": "page-1", "id": "e1"})
    seen = {}
    while "deleted" not in {e["verb"] for e in seen.values()}:
        seen |= {e["seq"]: e for e in get(a, "log")["entries"]}
    told = [(e["name"], e["verb"], e["count"], e["detail"]) for e in seen.values() if e["verb"] != "joined"]
    assert told == [
        ("ann", "added", 3, ""),
        ("ann", "moved", 1, ""),  # two drags merged, and the trailing arrow left out
        ("bob", "wrote", 1, "Launch plan"),
        ("bob", "deleted", 1, ""),
    ]


def test_two_busy_people_make_two_log_entries(server, board, pair):
    a, b = pair
    send(a, 1, add("e1"), add("e2"))
    for n in range(2, 22):
        send(a, n, patch("e1", x=n))
        send(b, n, patch("e2", x=n))
    get(a, "ack"), get(b, "ack")
    log = server.app.state.hub.rooms[board[0]].log
    assert log.seq == 5  # created, joined, added, and one "moved" each


def test_pointless_deletes_make_no_noise(pair):
    a, b = pair
    send(
        a, 1, add("e1"), *({"k": "delpage", "id": f"x{i}"} for i in range(400)), {"k": "del", "p": "page-1", "id": "no"}
    )
    assert get(a, "ack")["n"] == 1
    assert [o["k"] for o in get(b, "ops")["ops"]] == ["add"]
    assert [e["verb"] for e in get(b, "log")["entries"]] == ["added"]


def test_syncs_do_not_pile_up(server, board, pair):
    """Someone who keeps getting out of step but never reads must not fill the memory."""
    a, _ = pair
    room = server.app.state.hub.rooms[board[0]]
    client = next(c for c in room.clients.values() if c.user["name"] == "ann")

    def flood():
        for n in range(500):
            client.send_sync(n)
        return client.outbox.qsize()

    assert server.portal.call(flood) <= 2
    assert get(a, "sync")["ack"] == 499


def test_nothing_is_confirmed_before_it_is_saved(server, board, pair, monkeypatch):
    from app import db

    a, _ = pair
    server.portal.call(db.write, lambda c: c.execute("UPDATE boards SET version = version + 1"))
    send(a, 1, add("e1"))
    send(a, 2, patch("ghost", x=1))  # out of date: answered with a sync, which confirms 1 as well
    with pytest.raises(WebSocketDisconnect):
        while True:
            assert a.receive_json()["t"] not in ("ack", "sync")
