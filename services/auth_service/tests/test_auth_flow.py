import pytest
from httpx import AsyncClient

@pytest.mark.asyncio
async def test_csrf_endpoint(client: AsyncClient):
    res = await client.get("/api/auth/v1/csrf")
    assert res.status_code == 200
    data = res.json()
    assert "csrf_token" in data
    assert "csrf_token" in res.cookies

@pytest.mark.asyncio
async def test_registration_and_duplicate_email(client: AsyncClient):
    # 1. Fetch CSRF token
    csrf_res = await client.get("/api/auth/v1/csrf")
    csrf_token = csrf_res.json()["csrf_token"]

    # 2. Register new user
    reg_payload = {
        "email": "testreader@neuroread.app",
        "password": "SecurePassword123!",
        "first_name": "Test",
        "last_name": "Reader",
    }
    headers = {"X-CSRF-Token": csrf_token}
    res = await client.post("/api/auth/v1/register", json=reg_payload, headers=headers)
    assert res.status_code == 200
    assert "Registration successful" in res.json()["message"]

    # 3. Duplicate registration should return generic success (user enumeration protection)
    dup_res = await client.post("/api/auth/v1/register", json=reg_payload, headers=headers)
    assert dup_res.status_code == 200
    assert "Registration successful" in dup_res.json()["message"]

@pytest.mark.asyncio
async def test_email_verification_and_login_flow(client: AsyncClient):
    csrf_res = await client.get("/api/auth/v1/csrf")
    csrf_token = csrf_res.json()["csrf_token"]
    headers = {"X-CSRF-Token": csrf_token}

    email = "verified@neuroread.app"
    password = "StrongPassword456!"

    # Register
    await client.post("/api/auth/v1/register", json={"email": email, "password": password}, headers=headers)

    # Login before verification should be blocked
    login_res = await client.post("/api/auth/v1/login", json={"email": email, "password": password}, headers=headers)
    assert login_res.status_code == 403
    assert login_res.json()["error"]["code"] == "ACCOUNT_UNVERIFIED"

    # Verify Email with 6-digit OTP (mock returns verified)
    verify_res = await client.post("/api/auth/v1/verify-email", json={"email": email, "otp": "123456"}, headers=headers)
    assert verify_res.status_code == 200
    assert verify_res.json()["is_verified"] is True

    # Login after verification should succeed
    login_success = await client.post("/api/auth/v1/login", json={"email": email, "password": password}, headers=headers)
    assert login_success.status_code == 200
    user_data = login_success.json()
    assert user_data["email"] == email

    # Check cookies
    cookies = login_success.cookies
    assert "access_token" in cookies
    assert "refresh_token" in cookies
    assert "csrf_token" in cookies

    # Access protected /me endpoint
    client.cookies.update(cookies)
    me_res = await client.get("/api/auth/v1/me")
    assert me_res.status_code == 200
    assert me_res.json()["email"] == email

@pytest.mark.asyncio
async def test_invalid_credentials_returns_401(client: AsyncClient):
    csrf_res = await client.get("/api/auth/v1/csrf")
    csrf_token = csrf_res.json()["csrf_token"]
    headers = {"X-CSRF-Token": csrf_token}

    res = await client.post(
        "/api/auth/v1/login",
        json={"email": "nonexistent@neuroread.app", "password": "WrongPassword"},
        headers=headers
    )
    assert res.status_code == 401
    assert res.json()["error"]["code"] == "INVALID_CREDENTIALS"

@pytest.mark.asyncio
async def test_forgot_and_reset_password_flow(client: AsyncClient):
    csrf_res = await client.get("/api/auth/v1/csrf")
    csrf_token = csrf_res.json()["csrf_token"]
    headers = {"X-CSRF-Token": csrf_token}

    email = "forgotpw@neuroread.app"
    pw = "InitialPassword123!"

    # Register & verify
    await client.post("/api/auth/v1/register", json={"email": email, "password": pw}, headers=headers)
    await client.post("/api/auth/v1/verify-email", json={"email": email, "otp": "123456"}, headers=headers)

    # Forgot password request
    forgot_res = await client.post("/api/auth/v1/forgot-password", json={"email": email}, headers=headers)
    assert forgot_res.status_code == 200

    # Verify reset OTP
    otp_res = await client.post("/api/auth/v1/verify-reset-otp", json={"email": email, "otp": "123456"}, headers=headers)
    assert otp_res.status_code == 200
    reset_token = otp_res.json()["reset_token"]
    assert len(reset_token) >= 20

    # Reset password
    new_pw = "BrandNewSecurePassword789!"
    reset_res = await client.post(
        "/api/auth/v1/reset-password",
        json={"reset_token": reset_token, "new_password": new_pw},
        headers=headers
    )
    assert reset_res.status_code == 200

    # Login with new password
    login_new = await client.post("/api/auth/v1/login", json={"email": email, "password": new_pw}, headers=headers)
    assert login_new.status_code == 200

    # Old password should fail
    login_old = await client.post("/api/auth/v1/login", json={"email": email, "password": pw}, headers=headers)
    assert login_old.status_code == 401
