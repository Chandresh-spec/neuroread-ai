import pytest
from httpx import AsyncClient

@pytest.mark.asyncio
async def test_refresh_token_rotation_and_logout(client: AsyncClient):
    csrf_res = await client.get("/api/auth/v1/csrf")
    csrf_token = csrf_res.json()["csrf_token"]
    headers = {"X-CSRF-Token": csrf_token}

    email = "rotation@neuroread.app"
    password = "RotationPassword123!"

    # Register, verify, login
    await client.post("/api/auth/v1/register", json={"email": email, "password": password}, headers=headers)
    await client.post("/api/auth/v1/verify-email", json={"email": email, "otp": "123456"}, headers=headers)
    login_res = await client.post("/api/auth/v1/login", json={"email": email, "password": password}, headers=headers)
    initial_cookies = login_res.cookies

    initial_refresh = initial_cookies.get("refresh_token")
    assert initial_refresh is not None

    # Rotate refresh token
    client.cookies.update(initial_cookies)
    refresh_res = await client.post("/api/auth/v1/refresh", headers=headers)
    assert refresh_res.status_code == 200
    rotated_cookies = refresh_res.cookies
    rotated_refresh = rotated_cookies.get("refresh_token")

    # Tokens must be rotated (new distinct opaque token returned)
    assert rotated_refresh is not None
    assert rotated_refresh != initial_refresh

    # ── Test Token Reuse / Replay Detection ─────────────────────────────────
    # Presenting the consumed initial_refresh token again must trigger reuse detection
    client.cookies.clear()
    client.cookies.set("refresh_token", initial_refresh)
    client.cookies.set("csrf_token", csrf_token)
    replay_res = await client.post(
        "/api/auth/v1/refresh",
        headers=headers
    )
    assert replay_res.status_code == 401
    assert replay_res.json()["error"]["code"] == "TOKEN_REUSE_DETECTED"

    # And the rotated token must now be revoked because the entire session family was revoked!
    client.cookies.clear()
    for k, v in rotated_cookies.items():
        client.cookies.set(k, v)
    revoked_check = await client.post(
        "/api/auth/v1/refresh",
        headers=headers
    )
    assert revoked_check.status_code == 401

@pytest.mark.asyncio
async def test_session_management_and_logout_all(client: AsyncClient):
    csrf_res = await client.get("/api/auth/v1/csrf")
    csrf_token = csrf_res.json()["csrf_token"]
    headers = {"X-CSRF-Token": csrf_token}

    email = "sessions@neuroread.app"
    password = "SessionsPassword123!"

    # Register, verify, login
    await client.post("/api/auth/v1/register", json={"email": email, "password": password}, headers=headers)
    await client.post("/api/auth/v1/verify-email", json={"email": email, "otp": "123456"}, headers=headers)
    login_res = await client.post("/api/auth/v1/login", json={"email": email, "password": password}, headers=headers)
    client.cookies.update(login_res.cookies)

    # List active sessions
    sessions_res = await client.get("/api/auth/v1/sessions")
    assert sessions_res.status_code == 200
    sessions = sessions_res.json()
    assert len(sessions) >= 1
    assert sessions[0]["is_current"] is True

    # Logout all
    logout_all_res = await client.post("/api/auth/v1/logout-all", headers=headers)
    assert logout_all_res.status_code == 200

    # /me should now fail because all sessions were revoked
    me_after = await client.get("/api/auth/v1/me")
    assert me_after.status_code == 401
