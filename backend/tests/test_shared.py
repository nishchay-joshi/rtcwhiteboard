"""Two real workers, one database, one Redis."""

import os
import shutil
import socket
import subprocess
import sys
import time
from pathlib import Path

import httpx
import orjson
import pytest
from websockets.exceptions import ConnectionClosed
from websockets.sync.client import connect

BACKEND = Path(__file__).resolve().parent.parent


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def wait_for(check, seconds=15):
    end = time.time() + seconds
    while True:
        try:
            if check():
                return
        except (OSError, httpx.HTTPError):
            pass
        assert time.time() < end, "timed out"
        time.sleep(0.05)


class Redis:
    def __init__(self):
        self.port = free_port()
        self.url = f"redis://127.0.0.1:{self.port}"
        self.start()

    def start(self):
        command = ["redis-server", "--port", str(self.port), "--save", "", "--appendonly", "no"]
        self.process = subprocess.Popen(command, stdout=subprocess.DEVNULL)
        wait_for(lambda: socket.create_connection(("127.0.0.1", self.port)).close() is None)

    def stop(self):
        self.process.kill()
        self.process.wait()


@pytest.fixture
def redis():
    if not shutil.which("redis-server"):
        # skipping is fine on a laptop, but CI must not quietly test less
        assert not os.getenv("CI"), "CI needs redis-server"
        pytest.skip("redis-server is not installed")
    r = Redis()
    yield r
    r.stop()


@pytest.fixture
def workers(tmp_path, redis):
    """Base addresses of two workers."""
    env = {**os.environ, "WHITEBOARD_DB": str(tmp_path / "w.db"), "REDIS_URL": redis.url, "RATE_LIMITS": "1"}
    urls, processes = [], []
    for _ in range(2):
        port = free_port()
        command = [sys.executable, "-m", "uvicorn", "app.main:app", "--port", str(port), "--log-level", "warning"]
        processes.append(subprocess.Popen(command, cwd=BACKEND, env=env))
        urls.append(f"http://127.0.0.1:{port}")
        wait_for(lambda url=urls[-1]: httpx.get(f"{url}/health").status_code == 200)
    time.sleep(0.3)  # let both subscribe
    yield urls
    for p in processes:
        p.terminate()
    for p in processes:
        p.wait()


def guest(url: str) -> dict:
    r = httpx.post(f"{url}/api/auth/guest")
    return {"Cookie": r.headers["set-cookie"].split(";")[0]}


def new_board(url: str, who: dict) -> str:
    return httpx.post(f"{url}/api/boards", json={"name": "x"}, headers=who).json()["id"]


def live(url: str, board: str, who: dict):
    ws = connect(f"{url.replace('http', 'ws')}/api/boards/{board}/ws", additional_headers=who).__enter__()
    assert orjson.loads(ws.recv())["t"] == "sync"
    return ws


def closed_with(ws, within: float) -> int:
    end = time.time() + within
    with pytest.raises(ConnectionClosed) as e:
        while True:
            ws.recv(timeout=end - time.time())
    return e.value.rcvd.code


def try_login(url: str) -> int:
    return httpx.post(f"{url}/api/auth/login", json={"email": "a@x.io", "password": "no"}, timeout=10).status_code


def test_login_attempts_are_counted_together(workers):
    a, b = workers
    assert [try_login(url) for url in [a, b] * 5] == [401] * 10
    assert [try_login(a), try_login(b)] == [429, 429]


def test_logout_reaches_the_other_worker(workers):
    a, b = workers
    ann = guest(a)
    board = new_board(a, ann)
    ws = live(b, board, ann)
    httpx.post(f"{a}/api/auth/logout", headers=ann)
    assert closed_with(ws, 2) == 4401
    # and the other worker no longer remembers the session either
    assert httpx.get(f"{b}/api/auth/me", headers=ann).json()["user"] is None


def test_removal_and_deletion_reach_the_other_worker(workers):
    a, b = workers
    ann, bob = guest(a), guest(a)
    board = new_board(a, ann)
    token = httpx.get(f"{a}/api/boards/{board}/share", headers=ann).json()["token"]
    httpx.post(f"{a}/api/join/{token}", headers=bob)
    ann_live, bob_live = live(b, board, ann), live(b, board, bob)
    bob_id = httpx.get(f"{a}/api/auth/me", headers=bob).json()["user"]["id"]
    httpx.delete(f"{a}/api/boards/{board}/members/{bob_id}", headers=ann)
    assert closed_with(bob_live, 2) == 4404
    httpx.delete(f"{a}/api/boards/{board}", headers=ann)
    assert closed_with(ann_live, 2) in (4404, 1012)


def test_a_board_that_moves_takes_its_viewers_along(workers):
    a, b = workers
    ann = guest(a)
    board = new_board(a, ann)
    left_behind = live(a, board, ann)
    moved = live(b, board, ann)
    assert closed_with(left_behind, 2) == 1012  # its browser reconnects, and gets sent to the new worker
    moved.close()


def test_everything_works_while_redis_is_down(workers, redis):
    a, b = workers
    redis.stop()
    ann = guest(a)
    board = new_board(a, ann)
    ws = live(b, board, ann)
    ws.send('{"t":"ops","n":1,"ops":[{"k":"name","name":"still here"}]}')
    while orjson.loads(ws.recv(timeout=2))["t"] != "ack":
        pass
    ws.close()
    assert [try_login(a) for _ in range(11)] == [401] * 10 + [429]  # limits still hold, per worker
    start = time.time()
    for _ in range(20):
        httpx.get(f"{a}/api/boards", headers=ann)
    assert time.time() - start < 2  # and nobody waits for it

    redis.start()
    time.sleep(6)  # left alone for 5 seconds after failing
    codes = [try_login(b) for _ in range(5)] + [try_login(a)]
    assert codes[:5] == [401] * 5
    bob = guest(a)
    board = new_board(a, bob)
    ws = live(b, board, bob)
    httpx.post(f"{a}/api/auth/logout", headers=bob)
    assert closed_with(ws, 2) == 4401  # back to instant
