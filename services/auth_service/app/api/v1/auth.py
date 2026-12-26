import uuid
from typing import List
from fastapi import APIRouter, Depends, Request, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.exceptions import AuthException, RateLimitExceededException
from app.core.security import generate_csrf_token
from app.database.session import get_db
from app.services.auth_service import AuthService
from app.api.dependencies import (
    get_current_user,
    get_current_session,
    get_current_user_and_session,
    get_client_ip,
    RateLimiter,
)
from app.schemas.auth import (
    RegisterRequest,
    VerifyEmailRequest,
    ResendOtpRequest,
    LoginRequest,
    ForgotPasswordRequest,
    VerifyResetOtpRequest,
    ResetPasswordRequest,
    ChangePasswordRequest,
    UserResponse,
    CSRFResponse,
    MessageResponse,
)
from app.models.user import User
from app.models.session import UserSession

router = APIRouter()

@router.get("/csrf", response_model=CSRFResponse)
async def get_csrf(request: Request, response: Response):
    session_id = request.cookies.get("sid") or "anon"
    token = generate_csrf_token(session_id)
    response.set_cookie(
        key=settings.CSRF_COOKIE_NAME,
        value=token,
        max_age=86400,
        httponly=False,
        secure=settings.COOKIE_SECURE,
        samesite=settings.COOKIE_SAMESITE,
        path="/"
    )
    return CSRFResponse(csrf_token=token)

@router.post(
    "/register",
    response_model=MessageResponse,
    dependencies=[Depends(RateLimiter("reg", limit=settings.RATE_LIMIT_REGISTER_PER_HOUR, window_seconds=3600))]
)
async def register(
    req: RegisterRequest,
    request: Request,
    db: AsyncSession = Depends(get_db)
):
    service = AuthService(db)
    client_ip = get_client_ip(request)
    request_id = getattr(request.state, "request_id", "")
    user_agent = request.headers.get("User-Agent", "")

    await service.register(
        email=req.email,
        password=req.password,
        first_name=req.first_name or "",
        last_name=req.last_name or "",
        ip_address=client_ip,
        user_agent=user_agent,
        request_id=request_id,
    )
    return MessageResponse(message="Registration successful. Please verify your email with the 6-digit code.")

@router.post(
    "/verify-email",
    response_model=UserResponse,
    dependencies=[Depends(RateLimiter("otp_v", limit=settings.RATE_LIMIT_OTP_VERIFY_ATTEMPTS, window_seconds=300))]
)
async def verify_email(
    req: VerifyEmailRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db)
):
    service = AuthService(db)
    client_ip = get_client_ip(request)
    request_id = getattr(request.state, "request_id", "")
    user_agent = request.headers.get("User-Agent", "")

    user = await service.verify_email_otp(
        email=req.email,
        otp=req.otp,
        response=response,
        ip_address=client_ip,
        user_agent=user_agent,
        request_id=request_id,
    )
    return UserResponse.model_validate(user)

@router.post(
    "/resend-otp",
    response_model=MessageResponse,
    dependencies=[Depends(RateLimiter("otp_send_ip", limit=20, window_seconds=3600))]
)
async def resend_otp(
    req: ResendOtpRequest,
    request: Request,
    db: AsyncSession = Depends(get_db)
):
    service = AuthService(db)
    sent, status_msg, wait_sec = await service.send_email_otp(req.email, purpose=req.purpose)
    if not sent:
        if status_msg == "COOLDOWN_ACTIVE":
            raise RateLimitExceededException(
                retry_after=wait_sec,
                message=f"Please wait {wait_sec} seconds before requesting a new code."
            )
        elif status_msg == "HOURLY_LIMIT_EXCEEDED":
            raise RateLimitExceededException(
                retry_after=wait_sec,
                message="Hourly OTP limit exceeded. Please try again later."
            )
        elif status_msg == "LOCKOUT_ACTIVE":
            raise RateLimitExceededException(
                retry_after=wait_sec,
                message="OTP temporarily locked due to too many failed attempts. Please try again later."
            )
        raise AuthException(status_code=503, code="EMAIL_DELIVERY_FAILED", message="Could not send code. Please try again.")
    return MessageResponse(message="Verification code sent to your email.")

@router.post(
    "/login",
    response_model=UserResponse,
    dependencies=[
        Depends(RateLimiter("login_ip", limit=settings.RATE_LIMIT_LOGIN_PER_MINUTE, window_seconds=60)),
        Depends(RateLimiter("login_acc", limit=settings.RATE_LIMIT_FAILED_LOGIN_PER_15_MIN, window_seconds=900, per_account=True)),
    ]
)
async def login(
    req: LoginRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db)
):
    service = AuthService(db)
    client_ip = get_client_ip(request)
    request_id = getattr(request.state, "request_id", "")
    user_agent = request.headers.get("User-Agent", "")

    user, _ = await service.login(
        email=req.email,
        password=req.password,
        response=response,
        device_name="Web Browser",
        user_agent=user_agent,
        ip_address=client_ip,
        request_id=request_id,
    )
    return UserResponse.model_validate(user)

@router.post(
    "/refresh",
    response_model=UserResponse,
    dependencies=[Depends(RateLimiter("refresh", limit=settings.RATE_LIMIT_REFRESH_PER_MINUTE, window_seconds=60))]
)
async def refresh_tokens(
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db)
):
    service = AuthService(db)
    client_ip = get_client_ip(request)
    request_id = getattr(request.state, "request_id", "")
    user_agent = request.headers.get("User-Agent", "")

    raw_refresh = request.cookies.get(settings.REFRESH_COOKIE_NAME, "")
    user, _ = await service.rotate_refresh_token(
        raw_refresh_token=raw_refresh,
        response=response,
        ip_address=client_ip,
        user_agent=user_agent,
        request_id=request_id,
    )
    return UserResponse.model_validate(user)

@router.post("/logout", response_model=MessageResponse)
async def logout(
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db)
):
    service = AuthService(db)
    client_ip = get_client_ip(request)
    request_id = getattr(request.state, "request_id", "")
    user_agent = request.headers.get("User-Agent", "")

    session_id = None
    try:
        _, session = await get_current_user_and_session(request, db)
        session_id = session.id
    except Exception:
        pass

    await service.logout(
        session_id=session_id,
        response=response,
        ip_address=client_ip,
        user_agent=user_agent,
        request_id=request_id,
    )
    return MessageResponse(message="Logged out successfully.")

@router.post("/logout-all", response_model=MessageResponse)
async def logout_all(
    request: Request,
    response: Response,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    service = AuthService(db)
    client_ip = get_client_ip(request)
    request_id = getattr(request.state, "request_id", "")
    user_agent = request.headers.get("User-Agent", "")

    await service.logout_all(
        user_id=user.id,
        response=response,
        ip_address=client_ip,
        user_agent=user_agent,
        request_id=request_id,
    )
    return MessageResponse(message="Logged out from all active devices.")

@router.get("/me", response_model=UserResponse)
async def get_me(user: User = Depends(get_current_user)):
    return UserResponse.model_validate(user)

@router.post(
    "/forgot-password",
    response_model=MessageResponse,
    dependencies=[Depends(RateLimiter("forgot_pw", limit=settings.RATE_LIMIT_FORGOT_PW_PER_HOUR, window_seconds=3600))]
)
async def forgot_password(
    req: ForgotPasswordRequest,
    request: Request,
    db: AsyncSession = Depends(get_db)
):
    service = AuthService(db)
    client_ip = get_client_ip(request)
    request_id = getattr(request.state, "request_id", "")
    user_agent = request.headers.get("User-Agent", "")

    await service.forgot_password(
        email=req.email,
        ip_address=client_ip,
        user_agent=user_agent,
        request_id=request_id,
    )
    return MessageResponse(message="If that email is registered, a password reset code has been sent.")

@router.post("/verify-reset-otp")
async def verify_reset_otp(
    req: VerifyResetOtpRequest,
    request: Request,
    db: AsyncSession = Depends(get_db)
):
    service = AuthService(db)
    client_ip = get_client_ip(request)
    request_id = getattr(request.state, "request_id", "")
    user_agent = request.headers.get("User-Agent", "")

    reset_token = await service.verify_reset_otp(
        email=req.email,
        otp=req.otp,
        ip_address=client_ip,
        user_agent=user_agent,
        request_id=request_id,
    )
    return {"message": "Code verified.", "reset_token": reset_token}

@router.post("/reset-password", response_model=MessageResponse)
async def reset_password(
    req: ResetPasswordRequest,
    request: Request,
    db: AsyncSession = Depends(get_db)
):
    service = AuthService(db)
    client_ip = get_client_ip(request)
    request_id = getattr(request.state, "request_id", "")
    user_agent = request.headers.get("User-Agent", "")

    await service.reset_password(
        reset_token=req.reset_token,
        new_password=req.new_password,
        ip_address=client_ip,
        user_agent=user_agent,
        request_id=request_id,
    )
    return MessageResponse(message="Password reset successfully. Please log in with your new password.")

@router.post("/change-password", response_model=MessageResponse)
async def change_password(
    req: ChangePasswordRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    service = AuthService(db)
    client_ip = get_client_ip(request)
    request_id = getattr(request.state, "request_id", "")
    user_agent = request.headers.get("User-Agent", "")

    await service.change_password(
        user_id=user.id,
        current_password=req.current_password,
        new_password=req.new_password,
        ip_address=client_ip,
        user_agent=user_agent,
        request_id=request_id,
    )
    return MessageResponse(message="Password changed successfully. All other sessions have been logged out.")
