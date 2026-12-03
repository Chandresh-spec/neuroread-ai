import time
import hmac
import hashlib
from typing import Optional, Tuple, Dict
import redis.asyncio as aioredis
from app.core.config import settings
from app.core.exceptions import AuthException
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

# 2. Atomic OTP Send with Lockout, Cooldown, and Sliding-Window Hourly Limit
# KEYS[1]: code_key     otp:{purpose:id}:code
# KEYS[2]: cooldown_key otp:{purpose:id}:cooldown
# KEYS[3]: sends_key    otp:{purpose:id}:sends
# KEYS[4]: lockout_key  otp:{purpose:id}:lockout
# ARGV[1]: otp_digest
# ARGV[2]: expiry_seconds (300)
# ARGV[3]: cooldown_seconds (60)
# ARGV[4]: hourly_limit (5)
# ARGV[5]: hourly_window_ms (3600000)
# ARGV[6]: now_ms
# Returns: [status (0=cooldown, 1=hourly_exceeded, 2=ok, 3=locked_out), wait_seconds]
OTP_SEND_LUA = """
local code_key = KEYS[1]
local cooldown_key = KEYS[2]
local sends_key = KEYS[3]
local lockout_key = KEYS[4]

local otp_digest = ARGV[1]
local expiry_sec = tonumber(ARGV[2])
local cooldown_sec = tonumber(ARGV[3])
local hourly_limit = tonumber(ARGV[4])
local window_ms = tonumber(ARGV[5])
local now_ms = tonumber(ARGV[6])

local lockout_ttl = redis.call('TTL', lockout_key)
if lockout_ttl > 0 then
    return {3, lockout_ttl}
end

local cooldown_ttl = redis.call('TTL', cooldown_key)
if cooldown_ttl > 0 then
    return {0, cooldown_ttl}
end

local clear_before = now_ms - window_ms
redis.call('ZREMRANGEBYSCORE', sends_key, 0, clear_before)

local send_count = redis.call('ZCARD', sends_key)
if send_count >= hourly_limit then
    local oldest = redis.call('ZRANGE', sends_key, 0, 0, 'WITHSCORES')
    local retry_after = math.ceil(window_ms / 1000)
    if oldest and #oldest >= 2 then
        local oldest_ts = tonumber(oldest[2])
        retry_after = math.max(1, math.ceil(((oldest_ts + window_ms) - now_ms) / 1000))
    end
    return {1, retry_after}
end

-- Store new OTP digest (invalidates any previous OTP; does NOT reset attempts)
redis.call('SET', code_key, otp_digest, 'EX', expiry_sec)
redis.call('SET', cooldown_key, '1', 'EX', cooldown_sec)

local seq = redis.call('INCR', sends_key .. ':seq')
redis.call('ZADD', sends_key, now_ms, now_ms .. '-' .. seq)
local window_sec = math.ceil(window_ms / 1000)
redis.call('EXPIRE', sends_key, window_sec)
redis.call('EXPIRE', sends_key .. ':seq', window_sec)

return {2, 0}
"""

# 3. Atomic OTP Verification with Attempt Counter & Lockout Enforcement
# KEYS[1]: code_key     otp:{purpose:id}:code
# KEYS[2]: attempts_key otp:{purpose:id}:attempts
# KEYS[3]: lockout_key  otp:{purpose:id}:lockout
# ARGV[1]: input_digest
# ARGV[2]: max_attempts (5)
# ARGV[3]: lockout_seconds (900)
# Returns: [status (0=expired/not_found, 1=max_attempts_exceeded, 2=invalid_code, 3=verified, 4=locked_out), value]
OTP_VERIFY_LUA = """
local code_key = KEYS[1]
local attempts_key = KEYS[2]
local lockout_key = KEYS[3]

local input_digest = ARGV[1]
local max_attempts = tonumber(ARGV[2])
local lockout_sec = tonumber(ARGV[3])

local lockout_ttl = redis.call('TTL', lockout_key)
if lockout_ttl > 0 then
    return {4, lockout_ttl}
end

local expected_digest = redis.call('GET', code_key)
if not expected_digest then
    return {0, 0}
end

local function const_eq(a, b)
    if #a ~= #b then
        return false
    end
    local diff = 0
    for i = 1, #a do
        diff = bit.bor(diff, bit.bxor(string.byte(a, i), string.byte(b, i)))
    end
    return diff == 0
end

if const_eq(expected_digest, input_digest) then
    redis.call('DEL', code_key)
    redis.call('DEL', attempts_key)
    return {3, 0}
end

local attempts = tonumber(redis.call('INCR', attempts_key))
redis.call('EXPIRE', attempts_key, lockout_sec)

if attempts >= max_attempts then
    redis.call('DEL', code_key)
    redis.call('DEL', attempts_key)
    redis.call('SET', lockout_key, '1', 'EX', lockout_sec)
    return {1, lockout_sec}
end

return {2, max_attempts - attempts}
"""

# 4. Conditional OTP Rollback (only deletes if digest matches, preventing race with newer OTP)
OTP_ROLLBACK_LUA = """
if redis.call('GET', KEYS[1]) == ARGV[1] then
    return redis.call('DEL', KEYS[1])
end
return 0
"""

class RedisManager:
    def __init__(self):
        self._client: Optional[aioredis.Redis] = None
        self._sliding_window_script = None
        self._otp_send_script = None
        self._otp_verify_script = None
        self._otp_rollback_script = None

    async def get_client(self) -> aioredis.Redis:
        if self._client is None:
            self._client = aioredis.from_url(
                settings.resolved_redis_url,
                encoding="utf-8",
                decode_responses=True,
                max_connections=128,
            )
            self._sliding_window_script = self._client.register_script(SLIDING_WINDOW_LUA)
            self._otp_send_script = self._client.register_script(OTP_SEND_LUA)
            self._otp_verify_script = self._client.register_script(OTP_VERIFY_LUA)
            self._otp_rollback_script = self._client.register_script(OTP_ROLLBACK_LUA)
        return self._client

        

    @staticmethod
    def _otp_keys(email: str, purpose: str) -> Dict[str, str]:
        clean_email = email.strip().lower()
        clean_purpose = purpose.strip().lower()
        ns_purpose = "email_verification" if clean_purpose == "verification" else clean_purpose
        identifier_hash = hashlib.sha256(clean_email.encode("utf-8")).hexdigest()[:32]
        tag = f"{{{identifier_hash}}}"
        return {
            "code": f"otp:{ns_purpose}:{tag}:code",
            "cooldown": f"otp:{ns_purpose}:{tag}:cooldown",
            "sends": f"otp:{ns_purpose}:{tag}:sends",
            "attempts": f"otp:{ns_purpose}:{tag}:attempts",
            "lockout": f"otp:{ns_purpose}:{tag}:lockout",
        }

    @staticmethod
    def _compute_otp_digest(email: str, purpose: str, raw_otp: str) -> str:
        clean_email = email.strip().lower()
        clean_purpose = purpose.strip().lower()
        secret = settings.resolved_otp_secret.encode("utf-8")
        msg = f"{clean_purpose}:{clean_email}:{raw_otp}".encode("utf-8")
        return hmac.new(secret, msg, hashlib.sha256).hexdigest()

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
        Atomic OTP generation, cooldown, lockout, and sliding-window hourly limit.
        Fails closed if Redis is unavailable.
        Returns: (success: bool, status_msg: str, wait_seconds: int)
        """
        keys = self._otp_keys(email, purpose)
        otp_digest = self._compute_otp_digest(email, purpose, raw_otp)
        now_ms = int(time.time() * 1000)
        window_ms = settings.OTP_HOURLY_WINDOW_SECONDS * 1000

        try:
            client = await self.get_client()
            res = await self._otp_send_script(
                keys=[keys["code"], keys["cooldown"], keys["sends"], keys["lockout"]],
                args=[
                    otp_digest,
                    settings.OTP_EXPIRY_SECONDS,
                    settings.OTP_COOLDOWN_SECONDS,
                    settings.OTP_HOURLY_LIMIT,
                    window_ms,
                    now_ms,
                ],
                client=client,
            )
        except Exception as e:
            logger.error("redis_otp_send_error", error=str(e), purpose=purpose)
            raise AuthException(
                status_code=503,
                code="SERVICE_UNAVAILABLE",
                message="Verification service is temporarily unavailable. Please try again later.",
            )

        status_code = int(res[0])
        wait_val = int(res[1])

        if status_code == 3:
            return False, "LOCKOUT_ACTIVE", wait_val
        elif status_code == 0:
            return False, "COOLDOWN_ACTIVE", wait_val
        elif status_code == 1:
            return False, "HOURLY_LIMIT_EXCEEDED", wait_val
        return True, "OK", 0

    async def rollback_otp(self, email: str, purpose: str, raw_otp: str) -> None:
        """Conditionally deletes the stored OTP only if its digest matches, avoiding races with newer OTPs."""
        keys = self._otp_keys(email, purpose)
        otp_digest = self._compute_otp_digest(email, purpose, raw_otp)
        try:
            client = await self.get_client()
            if self._otp_rollback_script is not None:
                await self._otp_rollback_script(
                    keys=[keys["code"]],
                    args=[otp_digest],
                    client=client,
                )
        except Exception as e:
            logger.warning("redis_otp_rollback_error", error=str(e), purpose=purpose)

    async def verify_otp(
        self,
        email: str,
        purpose: str,
        raw_otp: str
    ) -> Tuple[bool, str, int]:
        """
        Atomic OTP verification with attempt counting and lockout enforcement.
        Fails closed if Redis is unavailable.
        Returns: (verified: bool, status_msg: str, remaining_or_lockout_seconds: int)
        """
        keys = self._otp_keys(email, purpose)
        input_digest = self._compute_otp_digest(email, purpose, raw_otp)

        try:
            client = await self.get_client()
            res = await self._otp_verify_script(
                keys=[keys["code"], keys["attempts"], keys["lockout"]],
                args=[input_digest, settings.OTP_MAX_ATTEMPTS, settings.OTP_LOCKOUT_SECONDS],
                client=client,
            )
        except Exception as e:
            logger.error("redis_otp_verify_error", error=str(e), purpose=purpose)
            raise AuthException(
                status_code=503,
                code="SERVICE_UNAVAILABLE",
                message="Verification service is temporarily unavailable. Please try again later.",
            )

        status_code = int(res[0])
        val = int(res[1])

        if status_code == 3:
            return True, "VERIFIED", 0
        elif status_code == 4:
            return False, "LOCKOUT_ACTIVE", val
        elif status_code == 0:
            return False, "EXPIRED_OR_NOT_FOUND", 0
        elif status_code == 1:
            return False, "MAX_ATTEMPTS_EXCEEDED", val
        else:
            return False, "INVALID_CODE", val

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
