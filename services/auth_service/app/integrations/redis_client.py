import time
import secrets
import hashlib
from typing import Optional, Tuple, Dict, Any
import redis.asyncio as aioredis
from app.core.config import settings
from app.core.logging import logger

# ── Redis Lua Scripts ────────────────────────────────────────────────────────

# 1. Sliding Window Distributed Rate Limiter
# KEYS[1]: rate limit key
# ARGV[1]: current timestamp in milliseconds
# ARGV[2]: window size in milliseconds
# ARGV[3]: max allowed requests
# Returns: [allowed (1 or 0), current_count, retry_after_ms]
SLIDING_WINDOW_LUA = """
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local clear_before = now - window

-- Remove timestamps older than the sliding window
redis.call('ZREMRANGEBYSCORE', key, 0, clear_before)

-- Count entries in current window
local current_requests = redis.call('ZCARD', key)

if current_requests < limit then
    -- Add current request timestamp
    redis.call('ZADD', key, now, now .. '-' .. redis.call('INCR', key .. ':seq'))
    redis.call('PEXPIRE', key, window)
    redis.call('PEXPIRE', key .. ':seq', window)
    return {1, current_requests + 1, 0}
else
    -- Find oldest request to calculate exact retry_after
    local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
    local retry_after = 0
    if oldest and #oldest >= 2 then
        local oldest_ts = tonumber(oldest[2])
        retry_after = math.max(0, (oldest_ts + window) - now)
    end
    return {0, current_requests, retry_after}
end
"""

# 2. Atomic OTP Send with Cooldown and Hourly Counter
# KEYS[1]: otp_key (stores otp_hash, attempts)
# KEYS[2]: cooldown_key
# KEYS[3]: hourly_counter_key
# ARGV[1]: otp_hash
# ARGV[2]: expiry_seconds (300)
# ARGV[3]: cooldown_seconds (60)
# ARGV[4]: max_hourly_sends (5)
# Returns: [status (0=cooldown, 1=hourly_exceeded, 2=ok), remaining_cooldown_or_retry]
OTP_SEND_LUA = """
local otp_key = KEYS[1]
local cooldown_key = KEYS[2]
local hourly_key = KEYS[3]
local otp_hash = ARGV[1]
local expiry_sec = tonumber(ARGV[2])
local cooldown_sec = tonumber(ARGV[3])
local max_hourly = tonumber(ARGV[4])

-- Check cooldown
local cooldown_ttl = redis.call('TTL', cooldown_key)
if cooldown_ttl > 0 then
    return {0, cooldown_ttl}
end

-- Check hourly send limit
local hourly_count = tonumber(redis.call('GET', hourly_key) or '0')
if hourly_count >= max_hourly then
    local hourly_ttl = redis.call('TTL', hourly_key)
    return {1, hourly_ttl > 0 and hourly_ttl or 3600}
end

-- Store OTP hash and reset attempt counter
redis.call('HSET', otp_key, 'hash', otp_hash, 'attempts', 0)
redis.call('EXPIRE', otp_key, expiry_sec)

-- Set cooldown
redis.call('SET', cooldown_key, '1', 'EX', cooldown_sec)

-- Increment hourly counter
local new_count = redis.call('INCR', hourly_key)
if new_count == 1 then
    redis.call('EXPIRE', hourly_key, 3600)
end

return {2, 0}
"""

# 3. Atomic OTP Verification with Attempt Counter
# KEYS[1]: otp_key
# ARGV[1]: input_otp_hash
# ARGV[2]: max_attempts (5)
# Returns: [status (0=expired/not_found, 1=max_attempts_exceeded, 2=invalid_code, 3=verified), remaining_attempts]
OTP_VERIFY_LUA = """
local otp_key = KEYS[1]
local input_hash = ARGV[1]
local max_attempts = tonumber(ARGV[2])

local exists = redis.call('EXISTS', otp_key)
if exists == 0 then
    return {0, 0}
end

local attempts = tonumber(redis.call('HINCRBY', otp_key, 'attempts', 1))
local expected_hash = redis.call('HGET', otp_key, 'hash')

if attempts > max_attempts then
    redis.call('DEL', otp_key)
    return {1, 0}
end

if expected_hash == input_hash then
    redis.call('DEL', otp_key)
    return {3, max_attempts - attempts}
else
    local remaining = max_attempts - attempts
    if remaining <= 0 then
        redis.call('DEL', otp_key)
    end
    return {2, math.max(0, remaining)}
end
"""

class RedisManager:
    def __init__(self):
        self._client: Optional[aioredis.Redis] = None
        self._sliding_window_script = None
        self._otp_send_script = None
        self._otp_verify_script = None

    async def get_client(self) -> aioredis.Redis:
        if self._client is None:
            self._client = aioredis.from_url(
                settings.resolved_redis_url,
                encoding="utf-8",
                decode_responses=True,
                max_connections=20,
            )
            self._sliding_window_script = self._client.register_script(SLIDING_WINDOW_LUA)
            self._otp_send_script = self._client.register_script(OTP_SEND_LUA)
            self._otp_verify_script = self._client.register_script(OTP_VERIFY_LUA)
        return self._client

    async def check_rate_limit(
        self,
        identifier: str,
        limit: int,
        window_seconds: int
    ) -> Tuple[bool, int, int]:
        """
        Sliding-window rate limiter.
        Returns: (allowed: bool, current_count: int, retry_after_seconds: int)
        """
        try:
            client = await self.get_client()
            key = f"ratelimit:{identifier}"
            now_ms = int(time.time() * 1000)
            window_ms = window_seconds * 1000

            res = await self._sliding_window_script(
                keys=[key],
                args=[now_ms, window_ms, limit],
                client=client
            )
            allowed = bool(res[0])
            count = int(res[1])
            retry_after_ms = int(res[2])
            retry_after_sec = max(1, (retry_after_ms + 999) // 1000) if not allowed else 0
            return allowed, count, retry_after_sec
        except Exception as e:
            logger.error("redis_rate_limit_error", error=str(e), identifier=identifier)
            # Fail-open policy for Redis transient outage to prevent blocking legitimate traffic, but log warning
            return True, 0, 0

    async def store_otp(
        self,
        email: str,
        purpose: str,
        raw_otp: str
    ) -> Tuple[bool, str, int]:
        """
        Atomic OTP generation and cooldown tracking.
        Returns: (success: bool, status_msg: str, wait_seconds: int)
        """
        client = await self.get_client()
        clean_email = email.strip().lower()
        otp_hash = hashlib.sha256(raw_otp.encode("utf-8")).hexdigest()

        otp_key = f"otp:{purpose}:{clean_email}"
        cooldown_key = f"otp_cd:{purpose}:{clean_email}"
        hourly_key = f"otp_hr:{purpose}:{clean_email}"

        res = await self._otp_send_script(
            keys=[otp_key, cooldown_key, hourly_key],
            args=[
                otp_hash,
                settings.OTP_EXPIRY_SECONDS,
                settings.OTP_RESEND_COOLDOWN_SECONDS,
                settings.OTP_MAX_HOURLY_SENDS
            ],
            client=client
        )

        status_code = res[0]
        wait_val = res[1]

        if status_code == 0:
            return False, "COOLDOWN_ACTIVE", int(wait_val)
        elif status_code == 1:
            return False, "HOURLY_LIMIT_EXCEEDED", int(wait_val)
        return True, "OK", 0

    async def verify_otp(
        self,
        email: str,
        purpose: str,
        raw_otp: str
    ) -> Tuple[bool, str, int]:
        """
        Atomic OTP verification.
        Returns: (verified: bool, status_msg: str, remaining_attempts: int)
        """
        client = await self.get_client()
        clean_email = email.strip().lower()
        input_hash = hashlib.sha256(raw_otp.encode("utf-8")).hexdigest()

        otp_key = f"otp:{purpose}:{clean_email}"
        res = await self._otp_verify_script(
            keys=[otp_key],
            args=[input_hash, settings.OTP_MAX_VERIFY_ATTEMPTS],
            client=client
        )

        status_code = res[0]
        remaining = res[1]

        if status_code == 3:
            return True, "VERIFIED", remaining
        elif status_code == 0:
            return False, "EXPIRED_OR_NOT_FOUND", 0
        elif status_code == 1:
            return False, "MAX_ATTEMPTS_EXCEEDED", 0
        else:
            return False, "INVALID_CODE", remaining

    async def store_reset_auth_token(self, email: str, token: str, expiry_seconds: int = 600) -> None:
        """Single-use password reset authorization token issued upon OTP verification"""
        client = await self.get_client()
        key = f"pwd_reset_token:{token}"
        await client.set(key, email.strip().lower(), ex=expiry_seconds)

    async def consume_reset_auth_token(self, token: str) -> Optional[str]:
        """Atomically validates and deletes the password reset token"""
        client = await self.get_client()
        key = f"pwd_reset_token:{token}"
        # Atomic get and delete
        email = await client.getdel(key)
        return email

    async def store_oauth_state(self, state: str, nonce: str, expiry_seconds: int = 300) -> None:
        """Stores OAuth state & nonce to prevent replay and CSRF in OAuth flow"""
        client = await self.get_client()
        key = f"oauth_state:{state}"
        await client.set(key, nonce, ex=expiry_seconds)

    async def verify_oauth_state(self, state: str) -> Optional[str]:
        client = await self.get_client()
        key = f"oauth_state:{state}"
        return await client.getdel(key)

redis_manager = RedisManager()
