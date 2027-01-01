"""FastAPI application entry point."""

from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from starlette.types import Receive, Scope, Send

from . import auth, boards, config, db, limits, realtime, shared
from .rooms import Hub


@asynccontextmanager
async def lifespan(app: FastAPI):
    db.connect(config.DB_PATH)
    await auth.prune_guests()
    app.state.hub = Hub()
    app.state.hub.start()
    shared.current = shared.Shared(config.REDIS_URL)
    shared.current.start(app.state.hub.hear)
    yield
    await shared.current.stop()
    await app.state.hub.stop()
    db.close()


MAX_BODY = 16 * 1024


class Guard:
    """Rate limits and cross-site protection for the API, before anything else runs."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope["path"].startswith("/api/"):
            request = Request(scope)
            writes = scope["method"] not in ("GET", "HEAD", "OPTIONS")
            try:
                await limits.REQUESTS.check(limits.address(request))
                if writes and not auth.same_origin(request):
                    raise HTTPException(403, "Cross-site request blocked")
                if writes and scope["path"] != "/api/boards":  # board files can be big, and have their own limit
                    receive = await self.small_body(receive)
            except HTTPException as e:
                response = JSONResponse({"detail": e.detail}, e.status_code, e.headers)
                return await response(scope, receive, send)
        await self.app(scope, receive, send)

    @staticmethod
    async def small_body(receive: Receive) -> Receive:
        """Read the body before anything tries to parse it, refusing what no form here would send."""
        body, more = b"", True
        while more:
            message = await receive()
            if message["type"] == "http.disconnect":
                break
            body += message.get("body", b"")
            more = message.get("more_body", False)
            if len(body) > MAX_BODY:
                raise HTTPException(413, "That is too much data")
        pending = [{"type": "http.request", "body": body, "more_body": False}]

        async def replay():
            return pending.pop() if pending else await receive()

        return replay


app = FastAPI(title="rtcwhiteboard backend", lifespan=lifespan)
app.add_middleware(Guard)
app.include_router(auth.router)
app.include_router(boards.router)
app.include_router(realtime.router)


@app.exception_handler(RequestValidationError)
async def invalid_request(*_) -> JSONResponse:
    # the default repeats the input, which may not even be valid text
    return JSONResponse({"detail": "Some of that doesn't look right. Check it and try again."}, 422)


@app.get("/health")
async def health() -> dict:
    return {"status": "ok"}


@app.get("/{path:path}", include_in_schema=False)
async def frontend(path: str) -> FileResponse:
    """Serve the built app. Unknown paths get index.html: the frontend does its own routing."""
    root = config.FRONTEND_DIST.resolve()
    index = root / "index.html"
    if path.startswith("api/") or not index.is_file():
        raise HTTPException(404, "Not found")
    try:
        file = (root / path).resolve()
        found = file.is_relative_to(root) and file.is_file()
    except (ValueError, OSError):  # not a possible file name
        found = False
    if not found:
        file = index
    # built assets have a content hash in their name, so they never go stale
    forever = path.startswith("assets/") and file is not index
    cache = "public, max-age=31536000, immutable" if forever else "no-cache"
    return FileResponse(file, headers={"Cache-Control": cache})
