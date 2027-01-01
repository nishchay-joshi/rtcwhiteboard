"""Accounts, guests and sessions.

A guest is a user without an email. Signing up later keeps the same user, so
nothing they made is lost.
"""

import asyncio
import hashlib
import hmac
import re
import secrets
import sqlite3
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Annotated
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, field_validator
from starlette.requests import HTTPConnection

from . import config, db, limits, names, shared

COOKIE = "whiteboard_session"
EMAIL = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s]+")

router = APIRouter(prefix="/api/auth")


# ── passwords ──────────────────────────────────────────────────────────────

SCRYPT = {"n": 2**15, "r": 8, "p": 1, "maxmem": 64 * 1024 * 1024}


def _hash(password: str) -> str:
    salt = secrets.token_bytes(16)
    return f"{salt.hex()}${hashlib.scrypt(password.encode(), salt=salt, **SCRYPT).hex()}"


def _verify(password: str, stored: str) -> bool:
    salt, digest = stored.split("$")
    actual = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), **SCRYPT)
    return hmac.compare_digest(actual.hex(), digest)


# Hashing is slow and memory hungry on purpose, so only a few run at a time.
_hashing = ThreadPoolExecutor(2, thread_name_prefix="password")


async def _slowly(work, *args):
    return await asyncio.get_running_loop().run_in_executor(_hashing, work, *args)


# Checked when the email is unknown, so that both failures take equally long.
_DUMMY = _hash(secrets.token_hex(8))


# ── sessions ───────────────────────────────────────────────────────────────

# Who a session belongs to, remembered briefly. Without Redis, a logout handled by
# another worker takes that long to reach this one.
CACHE_SECONDS = 10
_cache: dict[str, tuple[dict, float]] = {}


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def session_of(connection: HTTPConnection) -> str | None:
    token = connection.cookies.get(COOKIE)
    return token_hash(token) if token else None


def user_of_session(session: str) -> dict | None:
    row = db.one(
        "SELECT u.id, u.name, u.email FROM sessions s JOIN users u ON u.id = s.user_id"
        " WHERE s.token_hash = ? AND s.expires > ?",
        session,
        time.time(),
    )
    return public(row) if row else None


def current_user(connection: HTTPConnection) -> dict | None:
    session = session_of(connection)
    if not session:
        return None
    now = time.monotonic()
    hit = _cache.get(session)
    if hit and hit[1] > now:
        return hit[0]
    user = user_of_session(session)
    if user:
        if len(_cache) > 20_000:
            _cache.clear()
        _cache[session] = (user, now + CACHE_SECONDS)
    else:
        _cache.pop(session, None)
    return user


def forget(user_id: str | None = None, session: str | None = None) -> None:
    """Stop trusting what we remember about a user or a session, or about everyone."""
    if session:
        _cache.pop(session, None)
        return
    if user_id is None:
        _cache.clear()
    for session in [s for s, (user, _) in _cache.items() if user["id"] == user_id]:
        del _cache[session]


async def require_user(request: Request) -> dict:
    user = current_user(request)
    if not user:
        raise HTTPException(401, "Please log in")
    return user


User = Annotated[dict, Depends(require_user)]


def same_origin(connection: HTTPConnection) -> bool:
    """Block other websites from acting through a logged-in browser (CSRF, and its websocket cousin)."""
    origin = connection.headers.get("origin")
    if not origin:
        return True  # not a browser cross-site request: those always send Origin
    try:
        host = urlsplit(origin).netloc
    except ValueError:
        return False
    return origin in config.ALLOWED_ORIGINS or host == connection.headers.get("host")


def _new_session(c: sqlite3.Connection, user_id: str) -> str:
    token, now = secrets.token_urlsafe(32), time.time()
    c.execute("DELETE FROM sessions WHERE expires < ?", (now,))
    c.execute("INSERT INTO sessions VALUES (?, ?, ?)", (token_hash(token), user_id, now + config.SESSION_DAYS * 86400))
    return token


def _set_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        COOKIE,
        token,
        max_age=config.SESSION_DAYS * 86400,
        httponly=True,
        samesite="lax",
        secure=config.COOKIE_SECURE,
        path="/",
    )


async def prune_guests() -> None:
    """Drop guests who can never come back and own nothing."""
    await db.write(
        lambda c: c.execute(
            "DELETE FROM users WHERE email IS NULL"
            " AND id NOT IN (SELECT user_id FROM sessions WHERE expires > ?)"
            " AND id NOT IN (SELECT user_id FROM members WHERE role = 'owner')",
            (time.time(),),
        )
    )


# ── routes ─────────────────────────────────────────────────────────────────


class Login(BaseModel):
    email: str = Field(max_length=200)
    password: str = Field(max_length=200)

    @field_validator("*")
    @classmethod
    def encodable(cls, value: str) -> str:
        value.encode()  # lone surrogates are valid JSON but not valid text
        return value


class Signup(Login):
    name: str = Field(max_length=60)


def public(user) -> dict:
    return {"id": user["id"], "name": user["name"], "email": user["email"], "guest": user["email"] is None}


@router.post("/guest")
async def guest(request: Request, response: Response) -> dict:
    """Come in without an account, under a random name."""
    if user := current_user(request):
        return user
    await limits.ACCOUNTS.check(limits.address(request))
    user = {"id": secrets.token_urlsafe(12), "name": names.guest_name(), "email": None}

    def create(c: sqlite3.Connection) -> str:
        c.execute("INSERT INTO users VALUES (?, NULL, ?, NULL, ?)", (user["id"], user["name"], time.time()))
        return _new_session(c, user["id"])

    _set_cookie(response, await db.write(create))
    return public(user)


@router.post("/signup")
async def signup(body: Signup, request: Request, response: Response) -> dict:
    name, email = body.name.strip(), body.email.strip()
    if not name:
        raise HTTPException(422, "Enter your name")
    if not EMAIL.fullmatch(email):
        raise HTTPException(422, "That email doesn't look right")
    if len(body.password) < 8:
        raise HTTPException(422, "Use at least 8 characters for the password")
    await limits.ACCOUNTS.check(limits.address(request))
    hashed = await _slowly(_hash, body.password)
    current = current_user(request)
    user_id = current["id"] if current and current["guest"] else secrets.token_urlsafe(12)

    def create(c: sqlite3.Connection) -> str:
        c.execute(
            "INSERT INTO users VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE"
            " SET email = excluded.email, name = excluded.name, password = excluded.password WHERE email IS NULL",
            (user_id, email, name, hashed, time.time()),
        )
        # whoever else holds this guest's cookie doesn't get the account
        c.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
        return _new_session(c, user_id)

    try:
        _set_cookie(response, await db.write(create))
    except sqlite3.IntegrityError:
        raise HTTPException(409, "That email already has an account") from None
    forget(user_id)
    shared.current.tell("user", user=user_id)
    return public({"id": user_id, "name": name, "email": email})


@router.post("/login")
async def login(body: Login, request: Request, response: Response) -> dict:
    email = body.email.strip()
    key = (limits.address(request), email.lower())
    await limits.LOGIN_FLOOD.check(limits.address(request))
    await limits.LOGINS.check(key)
    user = db.one("SELECT * FROM users WHERE email = ?", email)
    ok = await _slowly(_verify, body.password, user["password"] if user else _DUMMY)
    if not user or not ok:
        raise HTTPException(401, "Wrong email or password")
    await limits.LOGINS.reset(key)
    current = current_user(request)

    def start(c: sqlite3.Connection) -> str:
        if current and current["guest"]:
            # bring along the boards they had as a guest
            _merge(c, guest=current["id"], user=user["id"])
        return _new_session(c, user["id"])

    _set_cookie(response, await db.write(start))
    if current:
        forget(current["id"])
        shared.current.tell("user", user=current["id"])
    return public(user)


def _merge(c: sqlite3.Connection, guest: str, user: str) -> None:
    owned = "SELECT board_id FROM members WHERE user_id = ? AND role = 'owner'"
    c.execute(f"UPDATE members SET role = 'owner' WHERE user_id = ? AND board_id IN ({owned})", (user, guest))
    c.execute("UPDATE OR IGNORE members SET user_id = ? WHERE user_id = ?", (user, guest))
    c.execute("DELETE FROM users WHERE id = ?", (guest,))


@router.post("/logout")
async def logout(request: Request, response: Response) -> dict:
    session = session_of(request)
    if session:
        await db.write(lambda c: c.execute("DELETE FROM sessions WHERE token_hash = ?", (session,)))
        forget(session=session)
        request.app.state.hub.end_session(session)
        shared.current.tell("session", session=session)
    response.delete_cookie(COOKIE, path="/")
    return {"ok": True}


@router.get("/me")
async def me(request: Request) -> dict:
    return {"user": current_user(request)}
