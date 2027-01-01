"""Runtime configuration, read from the environment."""

import os
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent

DB_PATH = os.getenv("WHITEBOARD_DB", str(BACKEND_DIR / "data" / "whiteboard.db"))

# Only needed when the frontend is served from a different host than the API.
ALLOWED_ORIGINS = {o.strip().rstrip("/") for o in os.getenv("ALLOWED_ORIGINS", "").split(",") if o.strip()}

# Turn on in production (HTTPS). Browsers refuse secure cookies over plain http.
COOKIE_SECURE = os.getenv("COOKIE_SECURE", "0") == "1"

# Lets workers share rate limits and news, e.g. redis://localhost:6379. Optional.
REDIS_URL = os.getenv("REDIS_URL", "")

# Turn off only to measure raw throughput.
RATE_LIMITS = os.getenv("RATE_LIMITS", "1") == "1"

SESSION_DAYS = 30

# `npm run build` output. When it exists, the backend serves the whole app.
FRONTEND_DIST = BACKEND_DIR.parent / "frontend" / "dist"
