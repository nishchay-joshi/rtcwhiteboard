# Whiteboard

An infinite whiteboard that people draw on together, live. React and Canvas in front, FastAPI and SQLite behind.

- **Together:** live cursors, drags and typing, each person in their own colour. Works through lost connections.
- **No account needed:** open an invite link and you're in, under a random name. Sign up later and keep your boards.
- **Activity log:** who changed what. Click an entry to jump to it.
- **Tools:** pen, smart shapes, connectors that stick, sticky notes, images, frames, pages, templates, presenting,
  PNG/SVG export. Press `?` for shortcuts or `Ctrl+K` for everything.

## Run it

**With Docker**, everything at once: nginx, four workers and Redis.

```bash
docker compose up --build
```

Open http://localhost:8080. `PORT=9000 docker compose up` picks another port. Boards live in the `data` volume:
`docker compose down` keeps it, `docker compose down -v` deletes it.

**For development**, with live reload. Needs Node 22 and Python 3.12 or newer, and two terminals:

```bash
cd backend
pip install -r requirements.txt
python -m uvicorn app.main:app --reload
```

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:5173. To let others on your network join, use `npm run dev -- --host` and share that address.
If port 8000 is taken, add `--port 8010` to the first and set `BACKEND_URL` to `http://127.0.0.1:8010` for the second.

## Structure

```
frontend/src/
  core/       board data and logic: store, wire format, geometry, presence. No React.
  canvas/     drawing and pointer input
  services/   the outside world: API, live sync, export
  app/        what the user can do: commands, shortcuts, clipboard, templates, routes
  ui/         React components and styles
backend/
  app/        main, auth, boards (HTTP) · realtime (websocket) · rooms (live state) · document · activity · limits · shared · db
  benchmarks/ load tests
  cluster.py  several workers on one machine
deploy/       nginx load balancer, smoke test
compose.yaml  the whole app in Docker
e2e/          tests in a real browser
```

Frontend layers may only import from the ones above them in this list. ESLint enforces it.

## How live editing works

1. An edit shows immediately and goes out as the fields that changed, e.g. `{"k": "set", "id": …, "f": {"x": 40}}`.
   Two people changing different things about the same shape both win. For the same field, the last one does.
2. The server holds open boards in memory, applies edits in the order they arrive and passes them on at once.
3. Every 20 ms all new edits, of all boards, are saved in one transaction. Then the sender hears "saved".
4. The browser keeps edits until they are confirmed and replays them after a reconnect.

Cursors are never stored. The server bundles them: one message per person per tick instead of one for every movement.

## Scaling

nginx sends everything about one board to one worker (`hash … consistent` in `deploy/nginx.conf`), so that worker can
keep the board in memory and no message broker is needed. If a worker dies, its boards move to another one. A version
number on each board stops two workers from ever overwriting each other.

Redis connects the workers. It keeps the rate limits they share, and carries news that can't wait: someone logged out
or was removed, a board was deleted or moved to another worker. Edits don't pass through it, because everyone on a board
is on the same worker already. Redis is optional: without it, or while it is down, each worker keeps its own limits and
hears such news from the database within 15 seconds.

All workers share one SQLite file, so they have to run on one machine. Going beyond that means swapping `db.py` for
Postgres; the routing stays the same.

## Settings

| Variable          | Default                      |                                                       |
| ----------------- | ---------------------------- | ----------------------------------------------------- |
| `WHITEBOARD_DB`   | `backend/data/whiteboard.db` | where everything is stored                            |
| `REDIS_URL`       |                              | e.g. `redis://localhost:6379`. Optional               |
| `COOKIE_SECURE`   | `0`                          | set to `1` behind HTTPS                               |
| `ALLOWED_ORIGINS` |                              | only if the frontend is served from another host      |
| `RATE_LIMITS`     | `1`                          | `0` to measure raw speed                              |

In PowerShell, set one with `$env:RATE_LIMITS = "0"` before starting the backend.

## Tests

```bash
cd frontend && npm test && npm run lint
cd backend && pip install -r requirements-dev.txt && python -m pytest
cd e2e && pip install -r requirements.txt && playwright install chromium && python -m pytest   # after npm run build
```

The backend tests for Redis need `redis-server` and are skipped without it. GitHub runs all of this on every push, builds
the containers and checks that they work together (`deploy/smoke.sh`).

## Benchmarks

Results and how to repeat them: [docs/benchmarks.md](docs/benchmarks.md).
