import time
import uuid
import logging
from dataclasses import dataclass
from typing import Optional, Tuple

import jwt
from jwt import PyJWKClient, PyJWKClientError
from django.conf import settings
from rest_framework.authentication import BaseAuthentication
from rest_framework.exceptions import AuthenticationFailed

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class AuthenticatedUser:
    """Stateless user principal reconstructed from a verified RS256 Auth Service JWT."""

    user_uuid: uuid.UUID
    role: str = "user"
    session_id: Optional[str] = None
    jti: Optional[str] = None

    @property
    def is_authenticated(self) -> bool:
        return True

    @property
    def pk(self) -> str:
        return str(self.user_uuid)

    @property
    def id(self) -> str:
        return str(self.user_uuid)

    def __str__(self) -> str:
        return str(self.user_uuid)


class _JWKSClientHolder:
    def __init__(self):
        self._client: Optional[PyJWKClient] = None
        self._last_refresh = 0.0
        self._cooldown = 10.0

    def get_client(self) -> PyJWKClient:
        if self._client is None:
            self._client = PyJWKClient(
                uri=settings.AUTH_JWKS_URL,
                cache_jwk_set=True,
                lifespan=settings.AUTH_JWKS_CACHE_SECONDS,
                headers={"User-Agent": "NeuroReader-Storage-Service/1.0"},
                timeout=5.0,
            )
        return self._client

    def get_signing_key(self, token: str):
        client = self.get_client()
        try:
            return client.get_signing_key_from_jwt(token)
        except PyJWKClientError:
            now = time.time()
            if now - self._last_refresh > self._cooldown:
                self._last_refresh = now
                client.jwk_set = None
                return client.get_signing_key_from_jwt(token)
            raise


_jwks_holder = _JWKSClientHolder()


def decode_auth_token(token: str) -> AuthenticatedUser:
    try:
        signing_key = _jwks_holder.get_signing_key(token)
        payload = jwt.decode(
            token,
            signing_key.key,
            algorithms=["RS256"],
            issuer=settings.AUTH_JWT_ISSUER,
            audience=settings.AUTH_JWT_AUDIENCE,
            options={
                "verify_signature": True,
                "require": ["sub", "iss", "aud", "exp", "iat", "type", "sid", "jti"],
            },
        )
    except jwt.ExpiredSignatureError:
        raise AuthenticationFailed("Authentication token has expired.")
    except (jwt.InvalidTokenError, PyJWKClientError) as exc:
        logger.warning("JWT verification failed: %s", type(exc).__name__)
        raise AuthenticationFailed("Invalid authentication token.")

    if payload.get("type") != "access":
        raise AuthenticationFailed("Invalid token type.")

    try:
        user_uuid = uuid.UUID(str(payload["sub"]))
    except (ValueError, TypeError):
        raise AuthenticationFailed("Invalid user identifier in token.")

    return AuthenticatedUser(
        user_uuid=user_uuid,
        role=str(payload.get("role", "user")),
        session_id=str(payload.get("sid")),
        jti=str(payload.get("jti")),
    )


class JWKSAuthentication(BaseAuthentication):
    """
    Authenticates requests using the RS256 access token issued by the FastAPI Auth Service.
    Checks the HttpOnly access_token cookie first, then the Authorization: Bearer header.
    """

    def authenticate(self, request) -> Optional[Tuple[AuthenticatedUser, str]]:
        token = request.COOKIES.get(settings.AUTH_ACCESS_COOKIE_NAME)
        if not token:
            auth_header = request.META.get("HTTP_AUTHORIZATION", "")
            if auth_header.startswith("Bearer "):
                token = auth_header[7:].strip()

        if not token:
            return None

        user = decode_auth_token(token)
        return (user, token)

    def authenticate_header(self, request) -> str:
        return "Bearer"
