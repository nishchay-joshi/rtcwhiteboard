"""SQLite access: one connection for reads, one thread for writes.

Reads are quick local lookups and run directly on the event loop. Writes queue
up for a single thread, so they never block the loop or fight each other. Other
worker processes may share the file: WAL mode lets them read while one writes.
"""

import asyncio
import sqlite3
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE COLLATE NOCASE,  -- NULL for guests
    name TEXT NOT NULL,
    password TEXT,
    created REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_by_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS sessions_by_expiry ON sessions(expires);
CREATE TABLE IF NOT EXISTS boards (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    share_token TEXT NOT NULL UNIQUE,
    created REAL NOT NULL,
    updated REAL NOT NULL,
    version INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS members (
    board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('owner', 'editor')),
    seen INTEGER NOT NULL DEFAULT 0,  -- has opened the board
    PRIMARY KEY (board_id, user_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS members_by_user ON members(user_id);
CREATE TABLE IF NOT EXISTS pages (
    board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    name TEXT NOT NULL,
    position REAL NOT NULL,
    PRIMARY KEY (board_id, id)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS elements (
    board_id TEXT NOT NULL,
    page_id TEXT NOT NULL,
    id TEXT NOT NULL,
    data BLOB NOT NULL,
    PRIMARY KEY (board_id, page_id, id),
    FOREIGN KEY (board_id, page_id) REFERENCES pages(board_id, id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS activity (
    board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    data BLOB NOT NULL,
    PRIMARY KEY (board_id, seq)
) WITHOUT ROWID;
"""

_reader: sqlite3.Connection | None = None
_writer: sqlite3.Connection | None = None
_thread: ThreadPoolExecutor | None = None


def _open(path: str) -> sqlite3.Connection:
    c = sqlite3.connect(path, check_same_thread=False, timeout=15, isolation_level=None)
    c.row_factory = sqlite3.Row
    c.execute("PRAGMA journal_mode=WAL")
    c.execute("PRAGMA synchronous=FULL")
    c.execute("PRAGMA foreign_keys=ON")
    c.execute("PRAGMA cache_size=-32000")
    c.execute("PRAGMA mmap_size=268435456")
    return c


def connect(path: str) -> None:
    global _reader, _writer, _thread
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    _writer = _open(path)
    _writer.executescript(SCHEMA)
    _reader = _open(path)
    _thread = ThreadPoolExecutor(1, thread_name_prefix="db-writer")


def close() -> None:
    global _reader, _writer, _thread
    if _thread and _reader and _writer:
        _thread.shutdown()
        _reader.close()
        _writer.close()
    _reader = _writer = _thread = None


def one(sql: str, *args) -> sqlite3.Row | None:
    assert _reader, "Database is not connected"
    return _reader.execute(sql, args).fetchone()


def rows(sql: str, *args) -> list[sqlite3.Row]:
    assert _reader, "Database is not connected"
    return _reader.execute(sql, args).fetchall()


async def write[T](change: Callable[[sqlite3.Connection], T]) -> T:
    """Run `change` in its own transaction on the writer thread. Raising rolls it back."""
    assert _writer and _thread, "Database is not connected"
    c = _writer

    def run() -> T:
        c.execute("BEGIN IMMEDIATE")
        try:
            result = change(c)
            c.execute("COMMIT")
            return result
        except BaseException:
            if c.in_transaction:
                c.execute("ROLLBACK")
            raise

    return await asyncio.get_running_loop().run_in_executor(_thread, run)
