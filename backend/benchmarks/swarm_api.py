"""Load test the HTTP API with Swarm (the load_tester repo).

    RATE_LIMITS=0 python cluster.py --workers 1 --port 8000
    python -m benchmarks.swarm_api --rate 500
    python -m benchmarks.swarm_api --users 100        # as fast as the API answers
    python -m benchmarks.swarm_api --rate 500 --limited   # rate limits on: 429 is expected

Point it at a worker, not at nginx: Swarm comes from one address, which nginx sends
to one worker and holds to 100 requests a second.

Makes a user with some boards, writes a Swarm config for them and runs it.
"""

import argparse
import json
import shutil
import subprocess
import tempfile
from pathlib import Path

from .realtime import call


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", default="http://127.0.0.1:8000")
    parser.add_argument("--rate", type=float, default=200, help="requests per second")
    parser.add_argument("--users", type=int, help="virtual users without pauses, instead of a fixed rate")
    parser.add_argument("--seconds", type=float, default=15)
    parser.add_argument("--limited", action="store_true", help="count 429 as a correct answer")
    parser.add_argument("--swarm", default=shutil.which("swarm") or "swarm", help="path to the swarm command")
    parser.add_argument("--output", help="keep the JSON results here")
    args = parser.parse_args()

    _, cookie = call(args.url, "POST", "/api/auth/guest")
    # someone else creates boards, or the list we read would grow to thousands
    _, creator = call(args.url, "POST", "/api/auth/guest")
    boards = [call(args.url, "POST", "/api/boards", cookie, {"name": f"swarm {i}"})[0]["id"] for i in range(20)]
    ok = [200, 429] if args.limited else [200]
    endpoints = [
        {"name": "who am I", "path": "/api/auth/me", "weight": 30},
        {"name": "list boards", "path": "/api/boards", "weight": 30},
        *({"name": f"activity {i}", "path": f"/api/boards/{b}/activity", "weight": 1.5} for i, b in enumerate(boards)),
        {
            "name": "create board",
            "path": "/api/boards",
            "method": "POST",
            "weight": 10,
            "headers": {"Cookie": creator},
            "body": {"name": "made by swarm"},
        },
    ]
    config = {
        "target": {"base_url": args.url, "headers": {"Cookie": cookie}},
        "test": {"duration_s": args.seconds, "warmup_s": 2, "timeout_s": 5, "concurrency": args.users or 200},
        "safety": {"max_rate_rps": 5000},
        "workload": {"seed": 1, "endpoints": [{**e, "expected_status": ok} for e in endpoints]},
    }
    if args.users:
        config["workload"]["virtual_users"] = {"count": args.users, "think_time_s": 0}
    else:
        config["test"]["rate_rps"] = args.rate
        config["workload"]["arrivals"] = "poisson"

    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "swarm.yaml"
        path.write_text(json.dumps(config))  # JSON is valid YAML
        output = args.output or str(Path(folder) / "results.json")
        subprocess.run([args.swarm, "run", str(path), "--yes", "-o", output], check=True)


if __name__ == "__main__":
    main()
