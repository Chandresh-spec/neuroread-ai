import pytest
from httpx import AsyncClient

@pytest.mark.asyncio
async def test_csrf_middleware_blocks_missing_token(client: AsyncClient):
    # State-changing POST without CSRF header or cookie must return 403
    res = await client.post(
        "/api/auth/v1/login",
        json={"email": "any@neuroread.app", "password": "AnyPassword123"}
    )
    assert res.status_code == 403
    assert res.json()["error"]["code"] == "CSRF_FAILED"

@pytest.mark.asyncio
async def test_jwks_public_endpoint(client: AsyncClient):
    res = await client.get("/.well-known/jwks.json")
    assert res.status_code == 200
    data = res.json()
    assert "keys" in data
    assert len(data["keys"]) >= 1
    key = data["keys"][0]
    assert key["kty"] == "RSA"
    assert key["alg"] == "RS256"
    assert key["use"] == "sig"

@pytest.mark.asyncio
async def test_health_endpoints(client: AsyncClient):
    live_res = await client.get("/health/live")
    assert live_res.status_code == 200
    assert live_res.json() == {"status": "ok"}

    ready_res = await client.get("/health/ready")
    assert ready_res.status_code == 200
    assert ready_res.json() == {"status": "ready"}
