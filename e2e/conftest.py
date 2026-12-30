"""Runs the real thing: the built frontend, served by the backend, in a browser."""

import os
import re
import socket
import sqlite3
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import orjson
import pytest
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent


class Server:
    def __init__(self, folder: Path):
        self.db = folder / "e2e.db"
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            self.port = s.getsockname()[1]
        self.url = f"http://127.0.0.1:{self.port}"
        self.process: subprocess.Popen | None = None

    def start(self) -> None:
        env = {**os.environ, "WHITEBOARD_DB": str(self.db), "RATE_LIMITS": "0"}
        command = [sys.executable, "-m", "uvicorn", "app.main:app", "--port", str(self.port), "--log-level", "warning"]
        self.process = subprocess.Popen(command, cwd=ROOT / "backend", env=env)
        for _ in range(100):
            try:
                urllib.request.urlopen(f"{self.url}/health")
                return
            except OSError:
                time.sleep(0.1)
        raise RuntimeError("the backend did not start")

    def kill(self) -> None:
        """No goodbye: like a crash."""
        self.process.kill()
        self.process.wait()

    def elements(self, page, board_page: int = 0) -> list[dict]:
        """What is saved for the board that `page` shows, in stacking order."""
        page.locator(".save-state.saved").wait_for()
        board = re.search(r"/b/([^/]+)", page.url)[1]
        c = sqlite3.connect(self.db)
        try:
            pages = [r[0] for r in c.execute("SELECT id FROM pages WHERE board_id = ? ORDER BY position, id", (board,))]
            if board_page >= len(pages):
                return []
            found = c.execute(
                "SELECT data FROM elements WHERE board_id = ? AND page_id = ?", (board, pages[board_page])
            )
            return sorted((orjson.loads(r[0]) for r in found), key=lambda e: (e["z"], e["id"]))
        finally:
            c.close()

    def pages(self, page) -> int:
        page.locator(".save-state.saved").wait_for()
        c = sqlite3.connect(self.db)
        try:
            return c.execute(
                "SELECT COUNT(*) FROM pages WHERE board_id = ?", (re.search(r"/b/([^/]+)", page.url)[1],)
            ).fetchone()[0]
        finally:
            c.close()


@pytest.fixture(scope="session")
def server(tmp_path_factory):
    if not (ROOT / "frontend" / "dist" / "index.html").is_file():
        pytest.exit("Build the frontend first: cd frontend && npm run build")
    s = Server(tmp_path_factory.mktemp("db"))
    s.start()
    yield s
    s.kill()


@pytest.fixture(scope="session")
def chromium():
    with sync_playwright() as p:
        browser = p.chromium.launch()
        yield browser
        browser.close()


@pytest.fixture
def person(server, chromium):
    """Opens a fresh browser profile. Any error on a page fails the test."""
    contexts, errors = [], []

    def open(path: str = "/", **options):
        context = chromium.new_context(
            viewport={"width": 1440, "height": 900}, permissions=["clipboard-read", "clipboard-write"], **options
        )
        contexts.append(context)
        page = context.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        # Playwright starts intercepting file dialogs in the background once someone listens.
        # Listen from the start, or a quick test gets the real dialog, which headless Chrome cancels.
        page.on("filechooser", lambda _: None)
        page.goto(server.url + path)
        return page

    yield open
    for c in contexts:
        c.close()
    assert not errors


@pytest.fixture
def board(person):
    """A guest looking at a new, empty board."""
    page = person()
    page.get_by_role("button", name="Continue as a guest").click()
    page.get_by_role("button", name="New board").click()
    page.locator(".save-state.saved").wait_for()
    return page


def drag(page, a, b, steps=8, hold=None):
    if hold:
        page.keyboard.down(hold)
    page.mouse.move(*a)
    page.mouse.down()
    page.mouse.move(*b, steps=steps)
    page.mouse.up()
    if hold:
        page.keyboard.up(hold)


def invite(page) -> str:
    """The path of the board's invite link."""
    page.get_by_role("button", name="Share").click()
    link = page.get_by_label("Invite link").input_value()
    page.keyboard.press("Escape")
    page.mouse.click(700, 500)
    return link[link.index("/join") :]


def until(check, seconds=8):
    end = time.time() + seconds
    while not (result := check()):
        assert time.time() < end, "timed out"
        time.sleep(0.05)
    return result
