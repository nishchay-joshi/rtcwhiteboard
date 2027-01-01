"""Boards: listing, creating, sharing, membership and activity."""

import secrets
import sqlite3
import time

import orjson
from anyio import to_thread
from fastapi import APIRouter, HTTPException, Request, Response

from . import db, limits, shared
from .activity import KEEP, event
from .auth import User
from .document import Changes, Document, Invalid, text
from .rooms import NO_ACCESS

router = APIRouter(prefix="/api")

MAX_IMPORT = 32 * 1024 * 1024


def role_of(board_id: str, user_id: str) -> str | None:
    row = db.one("SELECT role FROM members WHERE board_id = ? AND user_id = ?", board_id, user_id)
    return row and row["role"]


def require(board_id: str, user: dict, *roles: str) -> None:
    role = role_of(board_id, user["id"])
    if not role:
        # same answer whether it doesn't exist or just isn't yours
        raise HTTPException(404, "Board not found")
    if roles and role not in roles:
        raise HTTPException(403, "Only the owner can do that")


def record(request: Request, board_id: str, user: dict, verb: str, detail: str = "") -> None:
    room = request.app.state.hub.open(board_id)
    if room:
        room.record(user, event(verb, detail))


def json(data) -> Response:
    """Plain data straight to bytes: a few times quicker than the framework's own encoder."""
    return Response(orjson.dumps(data), media_type="application/json")


@router.get("/boards")
async def list_boards(user: User) -> Response:
    found = db.rows(
        "SELECT b.id, b.name, b.updated, m.role, o.name AS owner,"
        " (SELECT COUNT(*) FROM members WHERE board_id = b.id) AS people"
        " FROM members m JOIN boards b ON b.id = m.board_id"
        " JOIN members om ON om.board_id = b.id AND om.role = 'owner' JOIN users o ON o.id = om.user_id"
        " WHERE m.user_id = ? ORDER BY b.updated DESC LIMIT 500",
        user["id"],
    )
    return json([dict(r) for r in found])


def _read_board(body: bytearray) -> tuple[str, Changes]:
    data = orjson.loads(body)
    if not isinstance(data, dict) or not isinstance(data.get("doc"), dict | None):
        raise Invalid("body")
    name = text(data.get("name"), 200).strip() or "Untitled board"
    return name, Document.create(name, data.get("doc")).take_changes()


@router.post("/boards")
async def create_board(request: Request, user: User) -> Response:
    """Body: {"name": text, "doc": optional document to start from}."""
    await limits.CREATIONS.check(user["id"])
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_IMPORT:
            raise HTTPException(413, "That board file is too big")
    board_id, now = secrets.token_urlsafe(12), time.time()
    try:
        # a big file takes a moment: don't keep everyone else waiting
        name, changes = await to_thread.run_sync(_read_board, body)
    except (ValueError, RecursionError, Invalid):
        raise HTTPException(422, "That is not a valid board") from None

    def create(c: sqlite3.Connection) -> None:
        c.execute("INSERT INTO boards VALUES (?, ?, ?, ?, ?, 0)", (board_id, name, secrets.token_urlsafe(24), now, now))
        c.execute("INSERT INTO members VALUES (?, ?, 'owner', 1)", (board_id, user["id"]))
        changes.save(c, board_id)
        entry = {"seq": 1, "user": user["id"], "name": user["name"], "at": now, "count": 0, **event("created board")}
        c.execute("INSERT INTO activity VALUES (?, 1, ?)", (board_id, orjson.dumps(entry)))

    await db.write(create)
    return json({"id": board_id})


@router.delete("/boards/{board_id}")
async def delete_board(board_id: str, request: Request, user: User) -> Response:
    require(board_id, user, "owner")
    await db.write(lambda c: c.execute("DELETE FROM boards WHERE id = ?", (board_id,)))
    request.app.state.hub.drop(board_id, NO_ACCESS)
    shared.current.tell("board", board=board_id)
    return json({"ok": True})


@router.get("/boards/{board_id}/activity")
async def activity(board_id: str, user: User, before: int = 2**62, limit: int = 50) -> Response:
    """Newest first. Page back with `before`."""
    require(board_id, user)
    found = db.rows(
        "SELECT data FROM activity WHERE board_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?",
        board_id,
        before if abs(before) < 2**63 else 0,
        max(1, min(limit, KEEP)),
    )
    return Response(b"[" + b",".join([r["data"] for r in found]) + b"]", media_type="application/json")


@router.get("/boards/{board_id}/share")
async def sharing(board_id: str, user: User) -> Response:
    require(board_id, user)
    token = db.one("SELECT share_token FROM boards WHERE id = ?", board_id)["share_token"]
    people = db.rows(
        "SELECT u.id, u.name, m.role, u.email IS NULL AS guest FROM members m JOIN users u ON u.id = m.user_id"
        " WHERE m.board_id = ? ORDER BY m.role DESC, u.name LIMIT 500",
        board_id,
    )
    return json({"token": token, "members": [{**dict(p), "guest": bool(p["guest"])} for p in people]})


@router.post("/boards/{board_id}/share/reset")
async def reset_link(board_id: str, request: Request, user: User) -> Response:
    require(board_id, user, "owner")
    token = secrets.token_urlsafe(24)
    await db.write(lambda c: c.execute("UPDATE boards SET share_token = ? WHERE id = ?", (token, board_id)))
    record(request, board_id, user, "reset the invite link")
    return await sharing(board_id, user)


@router.delete("/boards/{board_id}/members/{member_id}")
async def remove_member(board_id: str, member_id: str, request: Request, user: User) -> Response:
    """The owner removes someone, or someone leaves."""
    leaving = member_id == user["id"]
    require(board_id, user, *(() if leaving else ("owner",)))
    if role_of(board_id, member_id) == "owner":
        raise HTTPException(400, "The owner can't leave. Delete the board instead.")
    person = db.one("SELECT name FROM users WHERE id = ?", member_id)

    def remove(c: sqlite3.Connection) -> int:
        if not leaving:  # they know the old invite link
            c.execute("UPDATE boards SET share_token = ? WHERE id = ?", (secrets.token_urlsafe(24), board_id))
        return c.execute("DELETE FROM members WHERE board_id = ? AND user_id = ?", (board_id, member_id)).rowcount

    removed = await db.write(remove)
    if removed and person:
        request.app.state.hub.kick(board_id, member_id)
        shared.current.tell("board", board=board_id)
        record(request, board_id, user, "left the board" if leaving else "removed", "" if leaving else person["name"])
    return json({"ok": True})


@router.post("/join/{token}")
async def join(token: str, user: User) -> Response:
    board = db.one("SELECT id FROM boards WHERE share_token = ?", token)
    if not board:
        raise HTTPException(404, "This invite link no longer works")
    # this request can land on any worker, so the board's own worker is not told:
    # it logs the arrival when they connect
    await db.write(
        lambda c: c.execute("INSERT OR IGNORE INTO members VALUES (?, ?, 'editor', 0)", (board["id"], user["id"]))
    )
    return json({"id": board["id"]})
