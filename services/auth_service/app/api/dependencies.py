import uuid
from typing import Optional, Tuple
from fastapi import Request, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.security import decode_access_token
from app.core.exceptions import (
    AuthException,
    InvalidTokenException,
    TokenExpiredException,
    AccountDisabledException,
    RateLimitExceededException,
)
from app.database.session import get_db
from app.models.user import User
from app.models.session import UserSession
from app.repositories.auth_repo import AuthRepository
from app.integrations.redis_client import redis_manager

def get_client_ip(request: Request) -> str:
    """Extracts client IP safely considering NGINX gateway forwarding"""
    x_real_ip = request.headers.get("X-Real-IP")
    if x_real_ip:
        return x_real_ip.strip()
    x_forwarded_for = request.headers.get("X-Forwarded-For")
    if x_forwarded_for:
        return x_forwarded_for.split(",")[0].strip()
    if request.client:
        return request.client.host
    return "127.0.0.1"

async def get_current_user_and_session(
    request: Request,
    db: AsyncSession = Depends(get_db)
) -> Tuple[User, UserSession]:
    token = request.cookies.get(settings.ACCESS_COOKIE_NAME)
    if not token:
        # Check Authorization header as fallback
        auth_header = request.headers.get("Authorization")
        if auth_header and auth_header.startswith("Bearer "):
            token = auth_header.split(" ", 1)[1].strip()

    if not token:
        raise InvalidTokenException("Not authenticated.")

    payload = decode_access_token(token)
    user_id_str = payload.get("sub")
    session_id_str = payload.get("sid")

    if not user_id_str or not session_id_str:
        raise InvalidTokenException("Token payload missing required identifiers.")

    try:
        user_uuid = uuid.UUID(user_id_str)
        session_uuid = uuid.UUID(session_id_str)
    except ValueError:
        raise InvalidTokenException("Invalid UUID identifier format.")

    repo = AuthRepository(db)
    user = await repo.get_user_by_id(user_uuid)
    if not user:
        raise InvalidTokenException("User no longer exists.")
    if not user.is_active:
        raise AccountDisabledException()

    session = await repo.get_session(session_uuid)
    if not session or not session.is_active:
        raise InvalidTokenException("Session is revoked or expired.")

    return user, session

async def get_current_user(
    user_and_session: Tuple[User, UserSession] = Depends(get_current_user_and_session)
) -> User:
    return user_and_session[0]

async def get_current_session(
    user_and_session: Tuple[User, UserSession] = Depends(get_current_user_and_session)
) -> UserSession:
    return user_and_session[1]

async def require_admin(
    user: User = Depends(get_current_user),
) -> User:
    if (user.role or "").lower() != "admin":
        raise AuthException(
            status_code=403,
            code="FORBIDDEN",
            message="Administrator privileges required.",
        )
    return user

# ── Dynamic Distributed Rate Limiter Dependency ─────────────────────────────
class RateLimiter:
    def __init__(self, key_prefix: str, limit: int, window_seconds: int = 60, per_account: bool = False):
        self.key_prefix = key_prefix
        self.limit = limit
        self.window_seconds = window_seconds
        self.per_account = per_account

    async def __call__(self, request: Request) -> None:
        client_ip = get_client_ip(request)
        if self.per_account:
            try:
                # Attempt to extract account identifier if present in JSON body
                body = await request.json()
                ident = body.get("email") or client_ip
            except Exception:
                ident = client_ip
            key = f"{self.key_prefix}:{ident}"
        else:
            key = f"{self.key_prefix}:{client_ip}"

        allowed, count, retry_after = await redis_manager.check_rate_limit(
            identifier=key,
            limit=self.limit,
            window_seconds=self.window_seconds
        )
        if not allowed:
            raise RateLimitExceededException(retry_after=retry_after)
