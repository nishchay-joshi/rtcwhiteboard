"""Live rooms: the boards that are open right now, held in memory.

An edit is applied to the room and passed on immediately. Saving happens in the
background: every few milliseconds all unsaved edits, of all rooms, go to disk
in a single transaction. Only then does the sender get its "ack", so "saved"
really means saved, while thousands of edits share the cost of one commit.

Each board must live in one worker process. The load balancer takes care of
that by routing on the board id. If a board ever ends up in two workers, the
version check in `_save` notices: the losing room closes, its clients reconnect
and resend whatever was not acknowledged. With Redis, a worker that opens a
board also tells the others right away.
"""

import asyncio
import logging
import sqlite3
import time
from collections import Counter

import orjson

from . import auth, db, names, shared
from .activity import KEEP, Log, describe
from .document import Changes, Document, Invalid

log = logging.getLogger("uvicorn.error")

SAVE_EVERY = 0.02
KEEP_WARM = 60  # an empty room stays in memory this long, for quick returns
RECHECK_ACCESS = 15
HEARTBEAT = 10
LOG_EVERY = 0.25
MAX_CLIENTS_PER_ROOM = 250
MAX_CLIENTS_PER_ADDRESS = 200
MAX_BACKLOG = 1_000  # messages
MAX_BACKLOG_SIZE = 48 * 1024 * 1024
MAX_EVENTS = 20  # activity entries from one message
PRESENCE_BACKLOG = 20

# websocket close codes
LOGGED_OUT, NO_ACCESS, TOO_MANY, RESTART, OVERLOADED = 4401, 4404, 4429, 1012, 1013


class Client:
    """One connected browser tab. `serve` runs until something calls `disconnect`."""

    def __init__(self, user: dict, session: str, address: str):
        self.user = user
        self.session = session
        self.address = address
        self.info: dict = {}
        self.presence: dict | None = None
        self.outbox: asyncio.Queue[str | None] = asyncio.Queue(MAX_BACKLOG)
        self.outbox_size = 0
        self.sync_due: tuple[int | None, bool] | None = None
        self.closing: asyncio.Future[int] = asyncio.get_running_loop().create_future()

    def send(self, message: str | None) -> None:
        self.outbox_size += len(message or "")
        try:
            self.outbox.put_nowait(message)
        except asyncio.QueueFull:
            self.disconnect(OVERLOADED)
        if self.outbox_size > MAX_BACKLOG_SIZE:
            # too slow to keep up: let them reconnect and start fresh
            self.disconnect(OVERLOADED)

    def send_sync(self, ack: int | None = None, refused: bool = False) -> None:
        """Queue the full board. It is only written out when its turn comes, so one is ever pending."""
        due, self.sync_due = self.sync_due, (ack, refused or bool(self.sync_due and self.sync_due[1]))
        if not due:
            self.send(None)

    async def next_message(self, room: "Room") -> str:
        message = await self.outbox.get()
        if message is None:
            ack, refused = self.sync_due or (None, False)
            self.sync_due = None
            return room.sync(self, ack, refused)
        self.outbox_size -= len(message)
        return message

    def disconnect(self, code: int) -> None:
        if not self.closing.done():
            self.closing.set_result(code)


class Room:
    def __init__(self, hub: "Hub", board: str, version: int, doc: Document, activity: Log):
        self.hub = hub
        self.board = board
        self.version = version
        self.doc = doc
        self.log = activity
        self.clients: dict[str, Client] = {}
        self.colors: dict[str, int] = {}  # client id -> colour index
        self.favourite: dict[str, int] = {}  # user id -> the colour they had last
        self.acks: list[tuple[Client, int, str]] = []
        self.idle_since = time.monotonic()
        self.saving = False
        self._moved: set[str] = set()
        self._tick: asyncio.TimerHandle | None = None
        self._news: dict[int, dict] = {}  # activity to pass on, by number
        self._last_tick = 0.0
        self._ids = 0

    # ── people ──

    def join(self, client: Client) -> None:
        self._ids += 1
        client_id = str(self._ids)
        used = set(self.colors.values())
        index = self.favourite.get(client.user["id"], 0)
        if index in used:
            index = next(i for i in range(len(used) + 1) if i not in used)
        elif client.user["id"] not in self.favourite:
            # prefer colours nobody has had yet, so a returning user finds theirs free
            taken = used | set(self.favourite.values())
            index = next(i for i in range(len(taken) + 1) if i not in taken)
        self.colors[client_id] = self.favourite[client.user["id"]] = index
        client.info = {
            "id": client_id,
            "user": client.user["id"],
            "name": client.user["name"],
            "guest": client.user["guest"],
            "color": names.color(index),
        }
        client.send_sync()
        self.broadcast(orjson.dumps({"t": "join", "peer": client.info}))
        self.clients[client_id] = client

    def leave(self, client: Client) -> None:
        client_id = client.info["id"]
        if self.clients.pop(client_id, None):
            del self.colors[client_id]
            self._moved.discard(client_id)
            self.idle_since = time.monotonic()
            self.broadcast(orjson.dumps({"t": "leave", "id": client_id}))
        if not self.clients:
            self.favourite.clear()

    def broadcast(self, raw: bytes, skip: Client | None = None) -> None:
        message = raw.decode()
        for client in list(self.clients.values()):
            if client is not skip:
                client.send(message)

    def sync(self, client: Client, ack: int | None = None, refused: bool = False) -> str:
        """The full board, for a new arrival or a client that got out of step."""
        peers = [{**c.info, "presence": c.presence} for c in self.clients.values() if c is not client]
        head = orjson.dumps({"t": "sync", "ack": ack, "refused": refused, "you": client.info, "peers": peers})
        return (head[:-1] + b',"doc":' + self.doc.json() + b"}").decode()

    # ── edits ──

    def edit(self, client: Client, n: int, ops: list[dict]) -> None:
        """Apply a message. Raises Invalid, with nothing changed, if the board can't take it."""
        before: dict[tuple[str, str], dict] = {}
        for op in ops:
            if op["k"] in ("set", "add", "del"):
                key = (op["p"], op["e"]["id"] if op["k"] == "add" else op["id"])
                item = self.doc.elements.get(key[0], {}).get(key[1])
                if item:
                    before[key] = item.data
        applied, stale = self.doc.apply(ops)
        if applied:
            self.broadcast(orjson.dumps({"t": "ops", "ops": applied}), skip=client)
            events = describe(applied, lambda page, key: before.get((page, key)))
            self.record(client.user, *events[:MAX_EVENTS])
        self.answer(client, n, "stale" if stale else "ok")

        client.send(f'{{"t":"applied","n":{n}}}')

    def answer(self, client: Client, n: int, result: str) -> None:
        """Confirm a message, once it and everything before it is on disk."""
        self.acks.append((client, n, result))
        self.hub.save_soon(self)

    def record(self, user: dict, *events: dict) -> None:
        if not events:
            return
        if not self._news:
            # nobody reads a log live: a few bundles a second will do
            asyncio.get_running_loop().call_later(LOG_EVERY, self._send_news)
        for entry in (self.log.add(user, event) for event in events):
            self._news[entry["seq"]] = entry
        self.hub.save_soon(self)

    def _send_news(self) -> None:
        entries, self._news = list(self._news.values()), {}
        self.broadcast(orjson.dumps({"t": "log", "entries": entries}))

    # ── presence ──

    def move(self, client: Client, presence: dict) -> None:
        """Cursors and live drags. Sent on in batches: one message per tick, the same bytes for everyone."""
        client.presence = presence
        self._moved.add(client.info["id"])
        if self._tick is None:
            loop = asyncio.get_running_loop()
            # 20 updates a second for a normal room, easing off for a crowd
            interval = min(0.25, max(0.05, len(self.clients) * 0.002))
            delay = max(0.0, self._last_tick + interval - loop.time())
            self._tick = loop.call_later(delay, self._send_presence)

    def _send_presence(self) -> None:
        self._tick = None
        self._last_tick = asyncio.get_running_loop().time()
        peers = {i: self.clients[i].presence for i in self._moved if i in self.clients}
        self._moved.clear()
        if not peers:
            return
        message = orjson.dumps({"t": "presence", "peers": peers}).decode()
        for client in list(self.clients.values()):
            # someone on a slow line skips frames instead of falling further behind
            if client.outbox.qsize() < PRESENCE_BACKLOG and not (len(peers) == 1 and client.info["id"] in peers):
                client.send(message)

    def close(self, code: int) -> None:
        for client in list(self.clients.values()):
            client.disconnect(code)


class Hub:
    """All live rooms of this worker, and the background jobs that serve them."""

    def __init__(self) -> None:
        self.rooms: dict[str, Room] = {}
        self.addresses: Counter[str] = Counter()
        self._unsaved: set[Room] = set()
        self._wake = asyncio.Event()
        self._save_lock = asyncio.Lock()
        self.big_sends = asyncio.Lock()
        self._tasks: list[asyncio.Task] = []

    def start(self) -> None:
        self._tasks = [
            asyncio.create_task(self._save_loop()),
            asyncio.create_task(self._housekeeping()),
            asyncio.create_task(self._heartbeat()),
        ]

    async def stop(self) -> None:
        for room in self.rooms.values():
            room.close(RESTART)
        for task in self._tasks:
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)
        await self.save()

    def open(self, board: str) -> Room | None:
        """The room for a board, from memory if it is still current."""
        row = db.one("SELECT name, version FROM boards WHERE id = ?", board)
        room = self.rooms.get(board)
        if room and (room.clients or room.saving or room in self._unsaved or (row and row["version"] == room.version)):
            return room
        if not row:
            self.rooms.pop(board, None)
            return None
        doc = Document.load(
            row["name"],
            db.rows("SELECT id, name, position FROM pages WHERE board_id = ?", board),
            db.rows("SELECT page_id, id, data FROM elements WHERE board_id = ?", board),
        )
        seq = db.one("SELECT MAX(seq) FROM activity WHERE board_id = ?", board)[0] or 0
        room = self.rooms[board] = Room(self, board, row["version"], doc, Log(seq))
        shared.current.tell("opened", board=board)
        return room

    def drop(self, board: str, code: int = NO_ACCESS) -> None:
        """Forget a room, unsaved edits included."""
        room = self.rooms.pop(board, None)
        if room:
            self._unsaved.discard(room)
            room.close(code)

    def kick(self, board: str, user: str) -> None:
        room = self.rooms.get(board)
        for client in list(room.clients.values()) if room else ():
            if client.user["id"] == user:
                client.disconnect(NO_ACCESS)

    def end_session(self, session: str) -> None:
        for room in list(self.rooms.values()):
            for client in list(room.clients.values()):
                if client.session == session:
                    client.disconnect(LOGGED_OUT)

    async def hear(self, news: dict) -> None:
        """News from another worker. `check_access` would find out too, only later."""
        kind, board = news["kind"], news.get("board", "")
        if kind == "connected":
            auth.forget()
            await self.check_access()
        elif kind == "session":
            auth.forget(session=news["session"])
            self.end_session(news["session"])
        elif kind == "user":
            auth.forget(news["user"])
        elif kind == "board":
            await self.check_access(board)
        elif kind == "opened":
            # it lives there now: whoever is still here should follow
            self.drop(board, RESTART)

    # ── saving ──

    def save_soon(self, room: Room) -> None:
        if self.rooms.get(room.board) is room:
            self._unsaved.add(room)
            self._wake.set()

    async def _save_loop(self) -> None:
        while True:
            await self._wake.wait()
            await asyncio.sleep(SAVE_EVERY)  # let more edits pile into the same transaction
            self._wake.clear()
            await self.save()

    async def save(self) -> None:
        async with self._save_lock:
            batch = []
            for room in self._unsaved:
                batch.append((room, room.doc.take_changes(), room.log.take_changes(), room.acks))
                room.acks = []
                room.saving = True
            self._unsaved = set()
            if not batch:
                return
            try:
                saved = await db.write(
                    lambda c: [_save(c, room.board, room.version, doc, entries) for room, doc, entries, _ in batch]
                )
            except sqlite3.Error:
                log.exception("Saving failed")
                saved = [False] * len(batch)
            for (room, _, _, acks), ok in zip(batch, saved, strict=True):
                room.saving = False
                if ok:
                    room.version += 1
                    _confirm(acks)
                elif self.rooms.get(room.board) is room:
                    # disk trouble, or another worker has this board: start over from what is saved
                    self.drop(room.board, RESTART)

    # ── housekeeping ──

    async def _heartbeat(self) -> None:
        """So that browsers can tell a quiet board from a dead connection."""
        while True:
            await asyncio.sleep(HEARTBEAT)
            for room in list(self.rooms.values()):
                room.broadcast(b'{"t":"ping"}')

    async def _housekeeping(self) -> None:
        while True:
            await asyncio.sleep(RECHECK_ACCESS)
            try:
                await self.check_access()
                stale = time.monotonic() - KEEP_WARM
                for board, room in list(self.rooms.items()):
                    if not room.clients and not room.saving and room not in self._unsaved and room.idle_since < stale:
                        del self.rooms[board]
            except sqlite3.Error:
                log.exception("Housekeeping failed")

    async def check_access(self, board: str | None = None) -> None:
        """Disconnect whoever logged out or was removed, even if another worker handled that."""
        for number, room in enumerate(list(self.rooms.values())):
            if not room.clients or board not in (None, room.board):
                continue
            row = db.one("SELECT version FROM boards WHERE id = ?", room.board)
            if not row:
                self.drop(room.board, NO_ACCESS)
                continue
            if row["version"] != room.version and not room.saving and room not in self._unsaved:
                # another worker has been editing this board: send everyone there
                self.drop(room.board, RESTART)
                continue
            members = {r["user_id"] for r in db.rows("SELECT user_id FROM members WHERE board_id = ?", room.board)}
            for client in list(room.clients.values()):
                if not auth.user_of_session(client.session):
                    client.disconnect(LOGGED_OUT)
                elif client.user["id"] not in members:
                    client.disconnect(NO_ACCESS)
            if number % 20 == 19:
                await asyncio.sleep(0)


def _confirm(acks: list[tuple[Client, int, str]]) -> None:
    """One answer per client: it covers everything up to its latest message."""
    latest: dict[Client, tuple[int, set[str]]] = {}
    for client, n, result in acks:
        results = latest[client][1] if client in latest else set()
        latest[client] = (n, results | {result})
    for client, (n, results) in latest.items():
        if results == {"ok"}:
            client.send(f'{{"t":"ack","n":{n}}}')
        else:
            client.send_sync(n, refused="refused" in results)


def _save(c: sqlite3.Connection, board: str, version: int, doc: Changes, entries: list[dict]) -> bool:
    """Runs on the writer thread. A failure here must not undo the other boards in the batch."""
    c.execute("SAVEPOINT board")
    try:
        fresh = c.execute(
            "UPDATE boards SET version = version + 1, updated = ? WHERE id = ? AND version = ?",
            (time.time(), board, version),
        ).rowcount
        if fresh:
            doc.save(c, board)
            c.executemany(
                "INSERT OR REPLACE INTO activity VALUES (?, ?, ?)",
                [(board, e["seq"], orjson.dumps(e)) for e in entries],
            )
            if any(e["seq"] % 100 == 0 for e in entries):
                c.execute("DELETE FROM activity WHERE board_id = ? AND seq <= ?", (board, entries[-1]["seq"] - KEEP))
        c.execute("RELEASE board")
        return bool(fresh)
    except (sqlite3.IntegrityError, sqlite3.DataError):
        log.exception("Could not save board %s", board)
        c.execute("ROLLBACK TO board")
        c.execute("RELEASE board")
        return False


__all__ = ["Client", "Hub", "Invalid", "Room"]
