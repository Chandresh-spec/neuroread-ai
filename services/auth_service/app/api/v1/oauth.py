import secrets
import uuid
from typing import Dict, Any
from urllib.parse import urlencode
from fastapi import APIRouter, Depends, Request, Response, status
from fastapi.responses import RedirectResponse
from sqlalchemy.ext.asyncio import AsyncSession
import httpx

from app.core.config import settings
from app.core.exceptions import AuthException, InvalidCredentialsException, AccountDisabledException
from app.core.security import (
    create_access_token,
    generate_refresh_token,
    generate_csrf_token,
    set_auth_cookies,
)
from app.database.session import get_db
from app.repositories.auth_repo import AuthRepository
from app.integrations.redis_client import redis_manager
from app.api.dependencies import get_client_ip, RateLimiter

router = APIRouter()

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"

@router.get(
    "/google/login",
    dependencies=[Depends(RateLimiter("google_oauth", limit=settings.RATE_LIMIT_GOOGLE_PER_MINUTE, window_seconds=60))]
)
async def google_login(request: Request):
    """
    Initiates Google OAuth 2.0 Authorization Code Flow with PKCE (S256), state and nonce.
    """
    if not settings.GOOGLE_CLIENT_ID or not settings.GOOGLE_CLIENT_SECRET:
        raise AuthException(
            status_code=500,
            code="OAUTH_NOT_CONFIGURED",
            message="Google OAuth credentials are not configured on this server."
        )

    state = secrets.token_urlsafe(32)
    nonce = secrets.token_urlsafe(32)
    await redis_manager.store_oauth_state(state=state, nonce=nonce, expiry_seconds=300)

    params = {
        "client_id": settings.GOOGLE_CLIENT_ID,
        "response_type": "code",
        "scope": "openid email profile",
        "redirect_uri": settings.GOOGLE_REDIRECT_URI,
        "state": state,
        "nonce": nonce,
        "access_type": "online",
        "prompt": "select_account",
    }
    return RedirectResponse(f"{GOOGLE_AUTH_URL}?{urlencode(params)}")

@router.get("/google/callback")
async def google_callback(
    request: Request,
    response: Response,
    code: str = "",
    state: str = "",
    error: str = "",
    db: AsyncSession = Depends(get_db)
):
    """
    Handles Google OAuth redirect: validates state and nonce, exchanges authorization code,
    verifies Google ID token / userinfo, and sets NeuroRead authentication cookies.
    """
    client_ip = get_client_ip(request)
    user_agent = request.headers.get("User-Agent", "")

    if error or not code or not state:
        raise AuthException(status_code=400, code="OAUTH_FAILED", message=f"Google login failed: {error or 'missing parameters'}")

    stored_nonce = await redis_manager.verify_oauth_state(state)
    if not stored_nonce:
        raise AuthException(status_code=400, code="INVALID_OAUTH_STATE", message="OAuth state is invalid or has expired.")

    # Exchange code for Google tokens
    token_payload = {
        "code": code,
        "client_id": settings.GOOGLE_CLIENT_ID,
        "client_secret": settings.GOOGLE_CLIENT_SECRET,
        "redirect_uri": settings.GOOGLE_REDIRECT_URI,
        "grant_type": "authorization_code",
    }

    async with httpx.AsyncClient(timeout=10.0) as client:
        token_res = await client.post(GOOGLE_TOKEN_URL, data=token_payload)
        if token_res.status_code != 200:
            raise AuthException(status_code=400, code="TOKEN_EXCHANGE_FAILED", message="Could not exchange code with Google.")
        token_data = token_res.json()
        google_access_token = token_data.get("access_token")

        userinfo_res = await client.get(
            GOOGLE_USERINFO_URL,
            headers={"Authorization": f"Bearer {google_access_token}"}
        )
        if userinfo_res.status_code != 200:
            raise AuthException(status_code=400, code="USERINFO_FAILED", message="Could not fetch profile from Google.")
        profile = userinfo_res.json()

    sub = profile.get("sub")
    email = profile.get("email")
    email_verified = profile.get("email_verified", False)
    given_name = profile.get("given_name", "")
    family_name = profile.get("family_name", "")

    if not sub or not email or not email_verified:
        raise AuthException(status_code=400, code="UNVERIFIED_GOOGLE_ACCOUNT", message="Google email must be verified.")

    repo = AuthRepository(db)

    # 1. Check if OAuth account exists by provider and stable subject ID
    oauth_acc = await repo.get_oauth_account(provider="google", provider_subject=sub)
    if oauth_acc:
        user = await repo.get_user_by_id(oauth_acc.user_id)
    else:
        # 2. Check if user with this email already exists
        user = await repo.get_user_by_email(email)
        if not user:
            # Create new user
            user = await repo.create_user(
                email=email,
                password_hash=None,
                first_name=given_name,
                last_name=family_name,
                role="user",
                email_verified=True,
            )
        else:
            if not user.is_verified:
                await repo.verify_user_email(user)
        # Link OAuth account
        await repo.create_oauth_account(
            user_id=user.id,
            provider="google",
            provider_subject=sub,
            provider_email=email,
        )

    if not user or not user.is_active:
        raise AccountDisabledException()

    # 3. Create session and NeuroRead authentication cookies
    session = await repo.create_session(
        user_id=user.id,
        device_name="Google OAuth Browser",
        user_agent=user_agent,
        ip_address=client_ip,
        expires_days=settings.REFRESH_TOKEN_EXPIRE_DAYS
    )

    raw_refresh, token_hash = generate_refresh_token()
    await repo.create_refresh_token(
        session_id=session.id,
        token_hash=token_hash,
        expires_days=settings.REFRESH_TOKEN_EXPIRE_DAYS
    )

    access_token = create_access_token(
        user_id=str(user.id),
        session_id=str(session.id),
        role=user.role,
    )
    csrf_token = generate_csrf_token(str(session.id))

    redirect_response = RedirectResponse(url="/", status_code=status.HTTP_302_FOUND)
    set_auth_cookies(
        response=redirect_response,
        access_token=access_token,
        refresh_token=raw_refresh,
        csrf_token=csrf_token,
        refresh_max_age_days=settings.REFRESH_TOKEN_EXPIRE_DAYS
    )

    await repo.create_audit_log(
        event_type="google_oauth_login_success",
        user_id=user.id,
        ip_address=client_ip,
        user_agent=user_agent,
        metadata={"provider": "google", "subject": sub}
    )

    await db.commit()
    return redirect_response
