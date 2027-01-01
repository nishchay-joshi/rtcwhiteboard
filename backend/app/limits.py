"""Rate limiting with token buckets.

With Redis, all workers count together. Without it, each keeps its own count.
"""

import hashlib
import time

from fastapi import HTTPException, Request

from . import config, shared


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

    def __init__(self, name: str, rate: float, burst: float, share: bool = True):
        self.name = name
        self.rate = rate
        self.burst = burst
        self.share = share
        self.buckets: dict[object, Bucket] = {}

    async def check(self, key: object) -> None:
        allowed, tokens = await self._take(key)
        if not allowed:
            wait = max(1, round((1 - tokens) / self.rate))
            raise HTTPException(429, "Too many requests. Slow down a little.", {"Retry-After": str(wait)})

    async def allow(self, key: object) -> bool:
        return (await self._take(key))[0]

    async def reset(self, key: object) -> None:
        self.buckets.pop(key, None)
        await shared.current.forget(self._shared_key(key))

    async def _take(self, key: object) -> tuple[bool, float]:
        if not config.RATE_LIMITS:
            return True, self.burst
        # counted here as well, so that losing Redis doesn't hand everyone a clean slate
        bucket = self._bucket(key)
        local = bucket.allow(), bucket.tokens
        if not self.share:
            return local
        return await shared.current.take(self._shared_key(key), self.rate, self.burst) or local

    def _shared_key(self, key: object) -> str:
        # hashed: nobody's address or email needs to be in Redis
        return f"whiteboard:limit:{self.name}:{hashlib.sha256(repr(key).encode()).hexdigest()[:32]}"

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


REQUESTS = Limiter("requests", rate=50, burst=200, share=False)  # any API call, per address. Too frequent to ask Redis.
ACCOUNTS = Limiter("accounts", rate=1 / 6, burst=30)  # new accounts and guests, per address
LOGINS = Limiter("logins", rate=1 / 60, burst=10)  # per address and email
LOGIN_FLOOD = Limiter("login-flood", rate=1 / 2, burst=40)  # per address, whatever the email
CONNECTIONS = Limiter("connections", rate=20, burst=200)  # new websockets, per address
CREATIONS = Limiter("creations", rate=1 / 3, burst=30)  # new boards, per user

ALL = (REQUESTS, ACCOUNTS, LOGINS, LOGIN_FLOOD, CONNECTIONS, CREATIONS)
