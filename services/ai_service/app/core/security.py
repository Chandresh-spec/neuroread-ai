import jwt
from fastapi import HTTPException, Request, status
from jwt import PyJWKClient

from app.core.config import settings

_jwks_client = PyJWKClient(
    settings.AUTH_JWKS_URL,
    cache_jwk_set=True,
    lifespan=300,
    timeout=5,
)


def get_current_user(request: Request) -> dict:
    """Validate RS256 access token from HttpOnly cookie or Authorization header via JWKS."""
    token = request.cookies.get(settings.AUTH_ACCESS_COOKIE_NAME)
    if not token:
        auth_header = request.headers.get("Authorization", "")
        if auth_header.startswith("Bearer "):
            token = auth_header[7:].strip()

    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"error": {"code": "UNAUTHORIZED", "message": "Authentication required."}},
        )

    try:
        signing_key = _jwks_client.get_signing_key_from_jwt(token)
        payload = jwt.decode(
            token,
            signing_key.key,
            algorithms=["RS256"],
            issuer=settings.AUTH_JWT_ISSUER,
            audience=settings.AUTH_JWT_AUDIENCE,
            options={"require": ["sub", "exp", "iat", "iss", "aud", "type"]},
        )
        if payload.get("type") != "access":
            raise ValueError("Invalid token type")
        return {
            "user_uuid": payload["sub"],
            "role": payload.get("role", "user"),
            "session_id": payload.get("sid"),
        }
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"error": {"code": "INVALID_TOKEN", "message": "Invalid or expired access token."}},
        )
