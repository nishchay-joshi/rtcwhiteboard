"""Run several workers on one machine, for a load balancer to spread boards over.

    python cluster.py --workers 4      # ports 8001 to 8004, see deploy/nginx.conf

A worker that dies is started again.
"""

import argparse
import os
import signal
import subprocess
import sys
import time
from pathlib import Path


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--workers", type=int, default=min(4, os.cpu_count() or 1))
    parser.add_argument("--port", type=int, default=8001, help="port of the first worker")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--trust", default="127.0.0.1", help="address of the load balancer")
    args = parser.parse_args()

    def start(index: int) -> subprocess.Popen:
        command = [sys.executable, "-m", "uvicorn", "app.main:app", "--host", args.host]
        command += ["--port", str(args.port + index), "--no-access-log", "--log-level", "warning"]
        command += ["--forwarded-allow-ips", args.trust, "--ws-per-message-deflate", "false"]
        # the answer to a ping waits behind whatever a slow line is still downloading
        command += ["--ws-ping-timeout", "120"]
        command += ["--ws-max-size", str(12 * 1024 * 1024), "--timeout-graceful-shutdown", "10"]
        return subprocess.Popen(command, cwd=Path(__file__).parent)

    workers = [start(i) for i in range(args.workers)]
    print(f"{args.workers} workers on ports {args.port} to {args.port + args.workers - 1}", flush=True)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    try:
        while True:
            time.sleep(1)
            for i, worker in enumerate(workers):
                if worker.poll() is not None:
                    print(f"worker {i} stopped, starting it again", flush=True)
                    workers[i] = start(i)
    except KeyboardInterrupt:
        pass
    finally:
        for worker in workers:
            worker.terminate()
        for worker in workers:
            worker.wait()


if __name__ == "__main__":
    main()
