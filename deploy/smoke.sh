#!/usr/bin/env bash
# Does the running `docker compose` setup really work? Used by CI, and fine to run by hand.
set -euo pipefail
# (no `grep -q` after a pipe: it hangs up early, which pipefail takes for an error)
cd "$(dirname "$0")/.."
url="http://localhost:${PORT:-8080}"

echo "— the page loads, also on a link into the app"
curl -fsS "$url/" | grep '<div id="root">' >/dev/null
curl -fsS "$url/b/some-board" | grep '<div id="root">' >/dev/null

echo "— people edit together, and nothing goes missing"
(cd backend && python -m benchmarks.realtime --url "$url" --boards 8 --people 3 --seconds 5)


echo "— the workers share their rate limits through Redis"
docker compose exec -T redis redis-cli --scan --pattern 'whiteboard:limit:*' | grep . >/dev/null
test "$(docker compose exec -T redis redis-cli pubsub numsub whiteboard:news | tail -1)" = 4

echo "— boards survive a restart"
jar=$(mktemp)
curl -fsS -c "$jar" -X POST "$url/api/auth/guest" >/dev/null
curl -fsS -b "$jar" -X POST "$url/api/boards" -d '{"name":"survivor"}' >/dev/null
docker compose restart app
for _ in $(seq 60); do curl -fs "$url/api/auth/me" >/dev/null && break; sleep 1; done
curl -fsS -b "$jar" "$url/api/boards" | grep survivor >/dev/null

echo "All good."
