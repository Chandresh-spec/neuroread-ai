import time
import logging
from typing import Optional, Tuple

import redis
from django.conf import settings
from rest_framework.throttling import BaseThrottle

from storage.exceptions import RateLimitExceededError, StorageError

logger = logging.getLogger(__name__)

SLIDING_WINDOW_LUA = """
local key = KEYS[1]
local now_ms = tonumber(ARGV[1])
local window_ms = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local clear_before = now_ms - window_ms

redis.call('ZREMRANGEBYSCORE', key, 0, clear_before)
local count = redis.call('ZCARD', key)

if count < limit then
    local seq = redis.call('INCR', key .. ':seq')
    redis.call('ZADD', key, now_ms, now_ms .. '-' .. seq)
    local ttl_sec = math.ceil(window_ms / 1000)
    redis.call('EXPIRE', key, ttl_sec)
    redis.call('EXPIRE', key .. ':seq', ttl_sec)
    return {1, count + 1, 0}
end

local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
local retry_ms = window_ms
if oldest and #oldest >= 2 then
    retry_ms = math.max(1000, (tonumber(oldest[2]) + window_ms) - now_ms)
end
return {0, count, math.ceil(retry_ms / 1000)}
"""


class _RedisThrottleClient:
    def __init__(self):
        self._client: Optional[redis.Redis] = None
        self._script = None

    def get(self):
        if self._client is None:
            self._client = redis.from_url(
                settings.REDIS_URL,
                decode_responses=True,
                max_connections=64,
                socket_connect_timeout=2,
                socket_timeout=2,
            )
            self._script = self._client.register_script(SLIDING_WINDOW_LUA)
        return self._client, self._script


_redis_holder = _RedisThrottleClient()


def check_storage_rate_limit(scope: str, identifier: str) -> Tuple[bool, int]:
    limit, window_sec = settings.STORAGE_RATE_LIMITS.get(scope, (60, 60))
    key = f"storage_rl:{scope}:{identifier}"
    now_ms = int(time.time() * 1000)
    try:
        client, script = _redis_holder.get()
        res = script(keys=[key], args=[now_ms, window_sec * 1000, limit], client=client)
        allowed = bool(int(res[0]))
        retry_after = int(res[2])
        return allowed, retry_after
    except Exception as exc:
        logger.error("Redis rate-limit check failed for scope=%s: %s", scope, type(exc).__name__)
        if settings.REDIS_RATE_LIMIT_FAIL_CLOSED and scope in ("upload_initiate", "upload_complete", "file_delete"):
            raise StorageError(
                detail="Rate-limiting service temporarily unavailable.",
                code="SERVICE_UNAVAILABLE",
                status_code=503,
            )
        return True, 0


class StorageRedisThrottle(BaseThrottle):
    """Per-user atomic Lua sliding-window Redis throttle (falls back to IP for unauthenticated)."""

    scope: str = "file_list"

    def allow_request(self, request, view) -> bool:
        scope = getattr(view, "throttle_scope", self.scope)
        if request.user and getattr(request.user, "is_authenticated", False):
            ident = str(request.user.user_uuid)
        else:
            ident = self.get_ident(request)

        allowed, retry_after = check_storage_rate_limit(scope, ident)
        if not allowed:
            raise RateLimitExceededError(
                retry_after=retry_after,
                detail=f"Rate limit exceeded for {scope}. Retry in {retry_after} seconds.",
            )
        return True

    def wait(self):
        return None
