import asyncio
import time
import pytest
from httpx import AsyncClient

from app.core.exceptions import AuthException
from app.integrations.redis_client import redis_manager


@pytest.mark.asyncio
async def test_otp_cooldown_enforcement(client: AsyncClient):
    csrf_res = await client.get("/api/auth/v1/csrf")
    headers = {"X-CSRF-Token": csrf_res.json()["csrf_token"]}
    email = "cooldown@neuroread.app"

    res1 = await client.post("/api/auth/v1/resend-otp", json={"email": email, "purpose": "verification"}, headers=headers)
    assert res1.status_code == 200

    # Immediate second request must be rejected with 429 and Retry-After
    res2 = await client.post("/api/auth/v1/resend-otp", json={"email": email, "purpose": "verification"}, headers=headers)
    assert res2.status_code == 429
    assert "Retry-After" in res2.headers
    assert int(res2.headers["Retry-After"]) > 0


@pytest.mark.asyncio
async def test_otp_hourly_sending_limit(client: AsyncClient, mock_redis):
    csrf_res = await client.get("/api/auth/v1/csrf")
    headers = {"X-CSRF-Token": csrf_res.json()["csrf_token"]}
    email = "hourly@neuroread.app"
    keys = redis_manager._otp_keys(email, "verification")

    for i in range(5):
        # Clear cooldown between sends to test hourly limit
        mock_redis.ttls.pop(keys["cooldown"], None)
        res = await client.post("/api/auth/v1/resend-otp", json={"email": email, "purpose": "verification"}, headers=headers)
        assert res.status_code == 200, f"Send {i+1} failed: {res.text}"

    # 6th send within 60 minutes must be rejected with 429
    mock_redis.ttls.pop(keys["cooldown"], None)
    res6 = await client.post("/api/auth/v1/resend-otp", json={"email": email, "purpose": "verification"}, headers=headers)
    assert res6.status_code == 429
    assert "Retry-After" in res6.headers


@pytest.mark.asyncio
async def test_otp_expiration(mock_redis):
    email = "expiry@neuroread.app"
    ok, status, _ = await redis_manager.store_otp(email, "verification", "654321")
    assert ok is True
    assert status == "OK"

    # Simulate TTL expiration
    keys = redis_manager._otp_keys(email, "verification")
    mock_redis.ttls[keys["code"]] = int(time.time() * 1000) - 1000

    verified, status_msg, _ = await redis_manager.verify_otp(email, "verification", "654321")
    assert verified is False
    assert status_msg == "EXPIRED_OR_NOT_FOUND"


@pytest.mark.asyncio
async def test_otp_correct_incorrect_and_reuse_prevention(mock_redis):
    mock_redis._allow_test_otp = False
    email = "verify_reuse@neuroread.app"
    ok, _, _ = await redis_manager.store_otp(email, "verification", "778899")
    assert ok is True

    # Incorrect OTP decrements remaining attempts
    verified, status_msg, remaining = await redis_manager.verify_otp(email, "verification", "000000")
    assert verified is False
    assert status_msg == "INVALID_CODE"
    assert remaining == 4

    # Correct OTP succeeds
    verified, status_msg, _ = await redis_manager.verify_otp(email, "verification", "778899")
    assert verified is True
    assert status_msg == "VERIFIED"

    # Reuse of same OTP must fail
    verified2, status_msg2, _ = await redis_manager.verify_otp(email, "verification", "778899")
    assert verified2 is False
    assert status_msg2 == "EXPIRED_OR_NOT_FOUND"


@pytest.mark.asyncio
async def test_max_attempts_lockout_and_resend_preserves_attempts(client: AsyncClient, mock_redis):
    mock_redis._allow_test_otp = False
    email = "lockout@neuroread.app"
    keys = redis_manager._otp_keys(email, "verification")

    ok, _, _ = await redis_manager.store_otp(email, "verification", "112233")
    assert ok is True

    # 3 wrong attempts
    for expected_rem in (4, 3, 2):
        v, msg, rem = await redis_manager.verify_otp(email, "verification", "999999")
        assert v is False
        assert msg == "INVALID_CODE"
        assert rem == expected_rem

    # Resending OTP must NOT reset failed attempts
    mock_redis.ttls.pop(keys["cooldown"], None)
    ok, _, _ = await redis_manager.store_otp(email, "verification", "445566")
    assert ok is True

    # 4th wrong attempt -> 1 remaining
    v, msg, rem = await redis_manager.verify_otp(email, "verification", "999999")
    assert v is False
    assert rem == 1

    # 5th wrong attempt -> deletes OTP and triggers 15-min lockout
    v, msg, lockout_sec = await redis_manager.verify_otp(email, "verification", "999999")
    assert v is False
    assert msg == "MAX_ATTEMPTS_EXCEEDED"
    assert lockout_sec == 900

    # Both sending and verifying are now locked out
    mock_redis.ttls.pop(keys["cooldown"], None)
    ok_send, send_msg, wait_sec = await redis_manager.store_otp(email, "verification", "777888")
    assert ok_send is False
    assert send_msg == "LOCKOUT_ACTIVE"
    assert wait_sec > 0

    v_lock, lock_msg, _ = await redis_manager.verify_otp(email, "verification", "445566")
    assert v_lock is False
    assert lock_msg == "LOCKOUT_ACTIVE"


@pytest.mark.asyncio
async def test_concurrent_sending_and_verification(mock_redis):
    mock_redis._allow_test_otp = False
    email = "concurrent@neuroread.app"

    # 100 concurrent OTP send requests -> only 1 accepted
    send_results = await asyncio.gather(
        *[redis_manager.store_otp(email, "verification", "556677") for _ in range(100)]
    )
    accepted = [r for r in send_results if r[0] is True]
    rejected = [r for r in send_results if r[0] is False and r[1] == "COOLDOWN_ACTIVE"]
    assert len(accepted) == 1
    assert len(rejected) == 99

    # 100 concurrent verification requests with correct OTP -> only 1 succeeds
    verify_results = await asyncio.gather(
        *[redis_manager.verify_otp(email, "verification", "556677") for _ in range(100)]
    )
    succeeded = [r for r in verify_results if r[0] is True]
    assert len(succeeded) == 1


@pytest.mark.asyncio
async def test_redis_connection_failure_fails_closed(monkeypatch):
    async def broken_client():
        raise ConnectionError("Redis unavailable")

    monkeypatch.setattr(redis_manager, "get_client", broken_client)

    with pytest.raises(AuthException) as exc_send:
        await redis_manager.store_otp("fail@neuroread.app", "verification", "123456")
    assert exc_send.value.status_code == 503

    with pytest.raises(AuthException) as exc_verify:
        await redis_manager.verify_otp("fail@neuroread.app", "verification", "123456")
    assert exc_verify.value.status_code == 503
