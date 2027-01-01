"""What the workers tell each other, through Redis: rate limits and news.

Redis is optional. Without REDIS_URL, or while Redis is down, each worker keeps
its own counts and finds out about changes by looking at the database every few
seconds. Nothing is stored here that would be missed.
"""

import asyncio
import logging
import secrets
import time
from collections.abc import Awaitable, Callable

import orjson
from redis.asyncio import BlockingConnectionPool, Redis
from redis.asyncio.retry import Retry
from redis.backoff import NoBackoff
from redis.exceptions import RedisError

log = logging.getLogger("uvicorn.error")

CHANNEL = "whiteboard:news"
PATIENCE = 0.25  # seconds to wait for Redis before doing without
RETRY_AFTER = 5

# A token bucket, in one step so that workers can't both take the last token.
TAKE = """
local time = redis.call('TIME')
local now = time[1] + time[2] / 1000000
local rate, burst = tonumber(ARGV[1]), tonumber(ARGV[2])
local saved = redis.call('HMGET', KEYS[1], 'tokens', 'at')
local tokens = math.min(burst, (tonumber(saved[1]) or burst) + math.max(0, now - (tonumber(saved[2]) or now)) * rate)
local taken = tokens >= 1
if taken then tokens = tokens - 1 end
redis.call('HSET', KEYS[1], 'tokens', string.format('%.6f', tokens), 'at', string.format('%.6f', now))
redis.call('PEXPIRE', KEYS[1], math.ceil((burst - tokens) / rate * 1000) + 1000)
return {taken and 1 or 0, string.format('%.6f', tokens)}
"""

Handler = Callable[[dict], Awaitable[None]]


class Shared:
    def __init__(self, url: str = ""):
        self.url = url
        self.worker = secrets.token_hex(8)
        self._redis: Redis | None = None
        self._retry_at = 0.0
        self._tasks: set[asyncio.Task] = set()

    def start(self, handler: Handler) -> None:
        if not self.url:
            return
        options = {"socket_connect_timeout": PATIENCE, "retry": Retry(NoBackoff(), 0)}
        pool = BlockingConnectionPool.from_url(
            self.url, max_connections=16, timeout=PATIENCE, socket_timeout=PATIENCE, **options
        )
        self._redis = Redis.from_pool(pool)
        self._take = self._redis.register_script(TAKE)
        self._spawn(self._listen(Redis.from_url(self.url, health_check_interval=15, **options), handler))

    async def stop(self) -> None:
        for task in self._tasks:
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)
        if self._redis:
            await self._redis.aclose()
            self._redis = None

    def _spawn(self, work) -> None:
        task = asyncio.create_task(work)
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    @property
    def _available(self) -> bool:
        return self._redis is not None and time.monotonic() >= self._retry_at

    def _failed(self, error: Exception) -> None:
        # leave it alone for a moment, or every request would wait for it
        self._retry_at = time.monotonic() + RETRY_AFTER
        log.warning("Carrying on without Redis for now. %s: %.200s", type(error).__name__, error)

    async def take(self, key: str, rate: float, burst: float) -> tuple[bool, float] | None:
        """Take a token from a bucket all workers share: (got one, tokens left). None without Redis."""
        if not self._available:
            return None
        try:
            taken, tokens = await self._take(keys=[key], args=[rate, burst])
            return bool(taken), float(tokens)
        except (RedisError, OSError, TimeoutError) as error:
            self._failed(error)
            return None

    async def forget(self, key: str) -> None:
        if self._available:
            try:
                await self._redis.delete(key)
            except (RedisError, OSError, TimeoutError) as error:
                self._failed(error)

    def tell(self, kind: str, **details: str) -> None:
        """Let the other workers know something. Doesn't wait for it to arrive."""
        if self._available:
            self._spawn(self._publish(orjson.dumps({"kind": kind, "from": self.worker, **details})))

    async def _publish(self, message: bytes) -> None:
        try:
            await self._redis.publish(CHANNEL, message)
        except (RedisError, OSError, TimeoutError) as error:
            self._failed(error)

    async def _listen(self, redis: Redis, handler: Handler) -> None:
        while True:
            try:
                async with redis.pubsub() as news:
                    await news.subscribe(CHANNEL)
                    await handler({"kind": "connected"})  # we may have missed something
                    while True:
                        message = await news.get_message(ignore_subscribe_messages=True, timeout=5)
                        event = orjson.loads(message["data"]) if message else None
                        if event and event.get("from") != self.worker:
                            await handler(event)
            except (RedisError, OSError, TimeoutError):
                await asyncio.sleep(1)
            except Exception:
                log.exception("Could not handle news from another worker")
                await asyncio.sleep(1)


# replaced when the app starts
current = Shared()
