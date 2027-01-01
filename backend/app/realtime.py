"""The websocket endpoint: checking who comes in and what they send.

client -> server   {"t": "ops", "n": 1, "ops": [...]}   change the board
                   {"t": "presence", ...}               cursor, selection, live drag

server -> client   {"t": "sync", "ack": n, "doc": ...}  the full board
                   {"t": "applied", "n": 1}             your edit's place among everyone's
                   {"t": "ack", "n": 1}                 that one and all before it are saved
                   {"t": "ops", "ops": [...]}           someone else's change
                   {"t": "log", "entries": [...]}       new or updated activity
                   {"t": "presence", "peers": {...}}
                   {"t": "join", "peer": {...}}, {"t": "leave", "id": id}
                   {"t": "ping"}                        still here
"""

import asyncio
import contextlib

import orjson
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from . import config, db, document
from .activity import event
from .auth import current_user, same_origin, session_of
from .document import Invalid
from .limits import CONNECTIONS, Bucket
from .rooms import LOGGED_OUT, MAX_CLIENTS_PER_ADDRESS, MAX_CLIENTS_PER_ROOM, NO_ACCESS, TOO_MANY, Client, Hub, Room

router = APIRouter()

MAX_EDIT = 10_000_000  # characters: room for one large picture
MAX_PRESENCE = 256_000


def clean_presence(data: dict) -> dict:
    """Presence is never stored, but peers draw it, so it gets the same checks."""
    cursor, selection, live = data.get("cursor"), data.get("sel"), data.get("live")
    if not isinstance(selection, list) or len(selection) > 500:
        raise Invalid("selection")
    if live is not None and (not isinstance(live, list) or len(live) > 500):
        raise Invalid("live")
    return {
        "page": document.ident(data.get("page")),
        "cursor": None if cursor is None else document.point(cursor),
        "laser": document.boolean(data.get("laser")),
        "sel": [document.ident(s) for s in selection],
        "live": [document.clean_element(e) for e in live] if live else None,
    }


async def _read(socket: WebSocket, client: Client, room: Room) -> None:
    edits = Bucket(rate=60, burst=300)
    moves = Bucket(rate=40, burst=80)
    volume = Bucket(rate=2e6, burst=32e6)
    while True:
        message = await socket.receive()
        if message["type"] == "websocket.disconnect":
            return
        raw = message.get("text") or ""
        editing = raw.startswith('{"t":"ops"')
        if len(raw) > (MAX_EDIT if editing else MAX_PRESENCE):
            raise Invalid("too long")
        if config.RATE_LIMITS:
            # never drop an edit: just stop listening until they are back within budget
            pause = max(volume.spend(len(raw)), edits.spend() if editing else 0)
            if pause:
                await asyncio.sleep(pause)
            if not editing and not moves.allow():
                continue  # losing a frame of cursor movement is harmless
        data = orjson.loads(raw)
        if not isinstance(data, dict):
            raise Invalid("message")
        kind = data.get("t")

        if kind == "presence":
            room.move(client, clean_presence(data))
        elif kind == "ops" and editing:
            n = data.get("n")
            if type(n) is not int:
                raise Invalid("n")
            try:
                room.edit(client, n, document.clean_ops(data.get("ops")))
            except Invalid:
                # nothing was applied: put the sender back on the real board
                room.answer(client, n, "refused")
        else:
            raise Invalid("type")


async def _write(socket: WebSocket, client: Client, room: Room) -> None:
    while True:
        message = await client.next_message(room)
        if len(message) > 256_000:
            # one at a time, with a breather for everyone else: copying megabytes to a full room takes a while
            async with room.hub.big_sends:
                await asyncio.sleep(0)
        await socket.send({"type": "websocket.send", "text": message})


async def _serve(socket: WebSocket, client: Client, room: Room) -> int:
    """Run until either side ends it. Returns the close code to use."""
    tasks = [asyncio.create_task(_read(socket, client, room)), asyncio.create_task(_write(socket, client, room))]
    try:
        done, _ = await asyncio.wait([*tasks, client.closing], return_when=asyncio.FIRST_COMPLETED)
        if client.closing in done:
            return client.closing.result()
        for task in tasks:
            if task in done:
                task.result()
        return 1000
    except (Invalid, ValueError, RecursionError):
        return 1008
    except (WebSocketDisconnect, RuntimeError, OSError):
        return 1000  # already gone
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)


@router.websocket("/api/boards/{board_id}/ws")
async def board_socket(socket: WebSocket, board_id: str) -> None:
    if not same_origin(socket):
        await socket.close()
        return
    hub: Hub = socket.app.state.hub
    # accept first: a browser can't read the reason of a refused handshake
    await socket.accept()
    address = socket.client.host if socket.client else ""
    if not await CONNECTIONS.allow(address):
        return await socket.close(TOO_MANY)
    user = current_user(socket)
    if not user:
        return await socket.close(LOGGED_OUT)
    member = db.one("SELECT seen FROM members WHERE board_id = ? AND user_id = ?", board_id, user["id"])
    if not member:
        return await socket.close(NO_ACCESS)
    if config.RATE_LIMITS and hub.addresses[address] >= MAX_CLIENTS_PER_ADDRESS:
        return await socket.close(TOO_MANY)
    room = hub.open(board_id)
    if not room:
        return await socket.close(NO_ACCESS)
    if len(room.clients) >= MAX_CLIENTS_PER_ROOM:
        return await socket.close(TOO_MANY)

    client = Client(user, session_of(socket) or "", address)
    hub.addresses[address] += 1
    room.join(client)
    code = 1000
    try:
        if not member["seen"]:
            room.record(user, event("joined"))
            await db.write(
                lambda c: c.execute(
                    "UPDATE members SET seen = 1 WHERE board_id = ? AND user_id = ?", (board_id, user["id"])
                )
            )
        code = await _serve(socket, client, room)
    finally:
        room.leave(client)
        hub.addresses[address] -= 1
        if not hub.addresses[address]:
            del hub.addresses[address]
        with contextlib.suppress(RuntimeError, WebSocketDisconnect, OSError):  # they hung up first
            await socket.close(code)
