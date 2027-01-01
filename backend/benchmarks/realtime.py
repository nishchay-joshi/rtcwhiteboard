"""Load test for live boards. Swarm covers the HTTP API; this covers the websockets.

    RATE_LIMITS=0 uvicorn app.main:app --ws-per-message-deflate false
    python -m benchmarks.realtime --boards 50 --people 4

Everyone moves their cursor and edits. An edit carries its send time, so the
other people on the board measure how long it took to reach them. At the end
every copy of every board must be identical, and match the database.
"""

import argparse
import asyncio
import json
import multiprocessing
import sqlite3
import time
import urllib.request

import orjson
from websockets.asyncio.client import connect

from .micro import ELEMENT


def call(base: str, method: str, path: str, cookie: str = "", body=None):
    data = json.dumps(body).encode() if body is not None else b""
    request = urllib.request.Request(base + path, data if method != "GET" else None, method=method)
    request.add_header("Content-Type", "application/json")
    if cookie:
        request.add_header("Cookie", cookie)
    with urllib.request.urlopen(request, timeout=30) as r:
        return json.loads(r.read()), (r.headers.get("Set-Cookie") or "").split(";")[0]


class Person:
    def __init__(self, args, url: str, cookie: str, number: int):
        self.args, self.url, self.cookie, self.number = args, url, cookie, number
        self.elements: dict[str, dict] = {}
        self.reach: list[float] = []
        self.acks: list[float] = []
        self.sent: dict[int, float] = {}
        self.received = self.edits = self.moves = self.lost = 0
        self.mine = f"p{number}"

    async def run(self, start: asyncio.Event, ready: asyncio.Semaphore) -> None:
        async with connect(
            self.url, additional_headers={"Cookie": self.cookie}, max_size=None, compression=None, ping_interval=None
        ) as ws:
            self.load(orjson.loads(await ws.recv()))
            ready.release()
            reader = asyncio.create_task(self.read(ws))
            await start.wait()
            await asyncio.gather(self.edit(ws), self.move(ws))
            deadline = time.time() + 10
            while self.sent and time.time() < deadline:
                await asyncio.sleep(0.05)
            await asyncio.sleep(1)
            self.lost = len(self.sent)
            reader.cancel()

    def load(self, message: dict) -> None:
        self.elements = {e["id"]: e for e in message["doc"]["elements"]["page-1"]}

    async def read(self, ws) -> None:
        async for raw in ws:
            self.received += 1
            if raw.startswith('{"t":"ops"'):
                now = time.time()
                for op in orjson.loads(raw)["ops"]:
                    self.apply(op)
                    if "text" in op.get("f", ()):
                        self.reach.append(now - float(op["f"]["text"]))
            elif raw.startswith('{"t":"ack"'):
                self.acks.append(time.time() - self.sent.pop(orjson.loads(raw)["n"]))
            elif raw.startswith('{"t":"sync"'):
                raise RuntimeError("out of step")

    def apply(self, op: dict) -> None:
        if op["k"] == "add":
            self.elements[op["e"]["id"]] = op["e"]
        else:
            self.elements[op["id"]] = {**self.elements[op["id"]], **op["f"]}

    async def edit(self, ws) -> None:
        if not self.args.edits:
            return
        pause, end = 1 / self.args.edits, time.time() + self.args.seconds
        await asyncio.sleep(pause * (self.number % 17) / 17)
        op = {"k": "add", "p": "page-1", "e": {**ELEMENT, "id": self.mine}}
        while time.time() < end:
            now = time.time()
            self.apply(op)
            self.edits += 1
            self.sent[self.edits] = now
            await ws.send(orjson.dumps({"t": "ops", "n": self.edits, "ops": [op]}).decode())
            await asyncio.sleep(max(0, pause - (time.time() - now)))
            fields = {"x": self.edits, "y": self.number, "text": repr(time.time())}
            op = {"k": "set", "p": "page-1", "id": self.mine, "f": fields}

    async def move(self, ws) -> None:
        if not self.args.moves:
            return
        pause, end = 1 / self.args.moves, time.time() + self.args.seconds
        x = 0
        while time.time() < end:
            x += 3
            presence = {
                "t": "presence",
                "page": "page-1",
                "cursor": {"x": x, "y": 5},
                "laser": False,
                "sel": [self.mine],
                "live": None,
            }
            await ws.send(orjson.dumps(presence).decode())
            self.moves += 1
            await asyncio.sleep(pause)


async def generator(args, boards: list, first: int, barrier) -> dict:
    ws_base = args.url.replace("http", "ws", 1)
    start, ready = asyncio.Event(), asyncio.Semaphore(0)
    groups = [
        [Person(args, f"{ws_base}/api/boards/{b}/ws", c, first + i * 1000 + j) for j, c in enumerate(cookies)]
        for i, (b, cookies) in enumerate(boards)
    ]
    people = [p for group in groups for p in group]
    tasks = [asyncio.create_task(p.run(start, ready)) for p in people]
    waiting = asyncio.gather(*tasks)
    for _ in people:
        getter = asyncio.create_task(ready.acquire())
        await asyncio.wait([getter, waiting], return_when=asyncio.FIRST_COMPLETED)
        if waiting.done():
            await waiting
    await asyncio.to_thread(barrier.wait)
    start.set()
    await waiting
    return {
        "reach": [t for p in people for t in p.reach],
        "acks": [t for p in people for t in p.acks],
        "edits": sum(p.edits for p in people),
        "moves": sum(p.moves for p in people),
        "received": sum(p.received for p in people),
        "lost": sum(p.lost for p in people),
        "differ": sum(any(p.elements != g[0].elements for p in g) for g in groups),
        "final": {b: g[0].elements for (b, _), g in zip(boards, groups, strict=True)},
    }


def generate(args, boards, first, barrier, results) -> None:
    try:
        results.put(asyncio.run(generator(args, boards, first, barrier)))
    except Exception as e:
        barrier.abort()
        results.put(repr(e))


def percentile(values: list[float], q: float) -> str:
    if not values:
        return "-"
    values = sorted(values)
    return f"{values[min(len(values) - 1, int(len(values) * q))] * 1000:.1f}"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", default="http://127.0.0.1:8000")
    parser.add_argument("--db", help="the server's database file, to compare with at the end")
    parser.add_argument("--boards", type=int, default=25)
    parser.add_argument("--people", type=int, default=4, help="per board")
    parser.add_argument("--edits", type=float, default=2, help="per person per second")
    parser.add_argument("--moves", type=float, default=20, help="cursor updates per person per second")
    parser.add_argument("--seconds", type=float, default=10)
    parser.add_argument("--processes", type=int, default=1, help="load generator processes")
    args = parser.parse_args()

    _, owner = call(args.url, "POST", "/api/auth/guest")
    guests = [call(args.url, "POST", "/api/auth/guest")[1] for _ in range(args.people - 1)]
    boards = []
    for i in range(args.boards):
        board = call(args.url, "POST", "/api/boards", owner, {"name": f"bench {i}"})[0]["id"]
        token = call(args.url, "GET", f"/api/boards/{board}/share", owner)[0]["token"]
        for g in guests:
            call(args.url, "POST", f"/api/join/{token}", g)
        boards.append((board, [owner, *guests]))

    barrier, results = multiprocessing.Barrier(args.processes), multiprocessing.Queue()
    for i in range(args.processes):
        share = boards[i :: args.processes]
        multiprocessing.Process(target=generate, args=(args, share, i * 10**7, barrier, results)).start()
    parts = [results.get() for _ in range(args.processes)]
    failed = [p for p in parts if isinstance(p, str)]
    if failed:
        raise SystemExit(f"failed: {failed}")

    checked = "not compared with the disk (use --db)"
    wrong = 0
    if args.db:
        c = sqlite3.connect(args.db)
        for part in parts:
            for board, expected in part["final"].items():
                rows = c.execute("SELECT data FROM elements WHERE board_id = ?", (board,))
                wrong += {e["id"]: e for e in (orjson.loads(r[0]) for r in rows)} != expected
        checked = f"boards that differ on disk {wrong}"
    reach = [t for p in parts for t in p["reach"]]
    acks = [t for p in parts for t in p["acks"]]
    lost, differ = sum(p["lost"] for p in parts), sum(p["differ"] for p in parts)
    edits, received = sum(p["edits"] for p in parts), sum(p["received"] for p in parts)
    print(
        f"{args.boards} boards x {args.people} people | edits {edits / args.seconds:,.0f}/s,"
        f" cursors {sum(p['moves'] for p in parts) / args.seconds:,.0f}/s in, messages {received / args.seconds:,.0f}/s out\n"
        f"  edit reaches others  p50 {percentile(reach, 0.5)}  p95 {percentile(reach, 0.95)}  p99 {percentile(reach, 0.99)} ms\n"
        f"  edit saved to disk   p50 {percentile(acks, 0.5)}  p95 {percentile(acks, 0.95)}  p99 {percentile(acks, 0.99)} ms\n"
        f"  unacknowledged {lost}, boards out of step {differ}, {checked}"
    )
    if lost or differ or wrong or not reach:
        raise SystemExit("edits went missing")


if __name__ == "__main__":
    main()
