"""Rate limiting with token buckets.

Counters live in this process. That stays accurate behind the load balancer
because it always sends one client address (or one board) to the same worker.
"""

import time

from fastapi import HTTPException, Request

from . import config


class Bucket:
    """Holds up to `burst` tokens and refills at `rate` per second."""

    __slots__ = ("burst", "rate", "stamp", "tokens")

    def __init__(self, rate: float, burst: float):
        self.rate = rate
        self.burst = burst
        self.tokens = burst
        self.stamp = time.monotonic()

    def _refill(self) -> None:
        now = time.monotonic()
        self.tokens = min(self.burst, self.tokens + (now - self.stamp) * self.rate)
        self.stamp = now

    def allow(self, cost: float = 1) -> bool:
        """Take the tokens if they are there."""
        self._refill()
        if self.tokens < cost:
            return False
        self.tokens -= cost
        return True

    def spend(self, cost: float = 1) -> float:
        """Take the tokens regardless. Returns how long to pause to be back in budget."""
        self._refill()
        self.tokens -= cost
        return max(0.0, -self.tokens / self.rate)


class Limiter:
    """One bucket per key, e.g. per client address."""

    MAX_KEYS = 50_000

    def __init__(self, rate: float, burst: float):
        self.rate = rate
        self.burst = burst
        self.buckets: dict[object, Bucket] = {}

    def check(self, key: object) -> None:
        bucket = self._bucket(key)
        if not bucket.allow() and config.RATE_LIMITS:
            wait = max(1, round((1 - bucket.tokens) / self.rate))
            raise HTTPException(429, "Too many requests. Slow down a little.", {"Retry-After": str(wait)})

    def allow(self, key: object) -> bool:
        return self._bucket(key).allow() or not config.RATE_LIMITS

    def _bucket(self, key: object) -> Bucket:
        bucket = self.buckets.get(key)
        if not bucket:
            if len(self.buckets) >= self.MAX_KEYS:
                self._prune()
            bucket = self.buckets[key] = Bucket(self.rate, self.burst)
        return bucket

    def _prune(self) -> None:
        """Forget full buckets: they behave exactly like new ones."""
        now = time.monotonic()
        self.buckets = {k: b for k, b in self.buckets.items() if b.tokens + (now - b.stamp) * b.rate < b.burst}
        if len(self.buckets) >= self.MAX_KEYS:
            self.buckets.clear()


def address(request: Request) -> str:
    return request.client.host if request.client else ""


REQUESTS = Limiter(rate=50, burst=200)  # any API call, per address
ACCOUNTS = Limiter(rate=1 / 6, burst=30)  # new accounts and guests, per address
LOGINS = Limiter(rate=1 / 60, burst=10)  # per address and email
LOGIN_FLOOD = Limiter(rate=1 / 2, burst=40)  # per address, whatever the email
CONNECTIONS = Limiter(rate=20, burst=200)  # new websockets, per address
CREATIONS = Limiter(rate=1 / 3, burst=30)  # new boards, per user

ALL = (REQUESTS, ACCOUNTS, LOGINS, LOGIN_FLOOD, CONNECTIONS, CREATIONS)
