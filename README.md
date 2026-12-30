# Whiteboard

An infinite whiteboard that people draw on together, live. React and Canvas in front, FastAPI and SQLite behind.

- **Together:** live cursors, drags and typing, each person in their own colour. Works through lost connections.
- **No account needed:** open an invite link and you're in, under a random name. Sign up later and keep your boards.
- **Activity log:** who changed what. Click an entry to jump to it.
- **Tools:** pen, smart shapes, connectors that stick, sticky notes, images, frames, pages, templates, presenting,
  PNG/SVG export. Press `?` for shortcuts or `Ctrl+K` for everything.

## Run it

Needs Node 22 and Python 3.12 or newer. Two terminals:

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

After `npm run build`, the backend serves the app by itself on http://localhost:8000.

## Structure

```
frontend/src/
  core/       board data and logic: store, wire format, geometry, presence. No React.
  canvas/     drawing and pointer input
  services/   the outside world: API, live sync, export
  app/        what the user can do: commands, shortcuts, clipboard, templates, routes
  ui/         React components and styles
backend/
  app/        main, auth, boards (HTTP) · realtime (websocket) · rooms (live state) · document · activity · limits · db
  benchmarks/ load tests
  cluster.py  several workers on one machine
deploy/       nginx load balancer, Docker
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

```bash
docker compose -f deploy/docker-compose.yml up --build     # nginx + 4 workers on http://localhost:8080
```

Without Docker: `python cluster.py --workers 4` and an nginx with `deploy/nginx.conf`.

All workers share one SQLite file, so they have to run on one machine. Going beyond that means swapping `db.py` for
Postgres; the routing stays the same.

## Settings

| Variable          | Default                      |                                                       |
| ----------------- | ---------------------------- | ----------------------------------------------------- |
| `WHITEBOARD_DB`   | `backend/data/whiteboard.db` | where everything is stored                            |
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

## Benchmarks

Results and how to repeat them: [docs/benchmarks.md](docs/benchmarks.md).
