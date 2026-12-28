import uuid
import secrets
from datetime import datetime, timezone
from typing import Tuple, Dict, Any, Optional, List
from sqlalchemy.ext.asyncio import AsyncSession
from fastapi import Response

from app.core.config import settings
from app.core.security import (
    hash_password,
    verify_password,
    create_access_token,
    generate_refresh_token,
    hash_token,
    generate_csrf_token,
    set_auth_cookies,
    clear_auth_cookies,
)
from app.core.exceptions import (
    InvalidCredentialsException,
    UnverifiedAccountException,
    AccountDisabledException,
    TokenExpiredException,
    InvalidTokenException,
    TokenReuseDetectedException,
    RateLimitExceededException,
    AuthException,
)
from app.models.user import User
from app.models.session import UserSession
from app.repositories.auth_repo import AuthRepository
from app.integrations.redis_client import redis_manager
from app.integrations.ses_client import email_service
from app.core.logging import logger

# Module-level constant dummy hash for timing attack mitigation
DUMMY_TIMING_HASH = hash_password("dummy_neuroread_timing_constant")


class AuthService:
    def __init__(self, db: AsyncSession):
        self.db = db
        self.repo = AuthRepository(db)

    async def register(
        self,
        email: str,
        password: str,
        first_name: str = "",
        last_name: str = "",
        ip_address: str = "",
        user_agent: str = "",
        request_id: str = ""
    ) -> User:
        clean_email = email.strip().lower()
        existing = await self.repo.get_user_by_email(clean_email)
        if existing:
            # Prevent user enumeration: log duplicate attempt and don't reveal to attacker
            await self.repo.create_audit_log(
                event_type="registration_duplicate_email",
                user_id=existing.id,
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id
            )
            # Re-send verification OTP if user is unverified
            if not existing.is_verified:
                await self.send_email_otp(clean_email, purpose="verification")
            return existing

        hashed_pw = hash_password(password)
        user = await self.repo.create_user(
            email=clean_email,
            password_hash=hashed_pw,
            first_name=first_name,
            last_name=last_name,
            role="user",
            email_verified=False
        )

        await self.repo.create_audit_log(
            event_type="registration_success",
            user_id=user.id,
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id
        )

        # Send 6-digit verification code
        await self.send_email_otp(clean_email, purpose="verification")
        await self.db.commit()
        return user

    async def send_email_otp(self, email: str, purpose: str = "verification") -> Tuple[bool, str, int]:
        raw_otp = f"{secrets.randbelow(900000) + 100000:06d}"
        ok, status_msg, wait_sec = await redis_manager.store_otp(email, purpose, raw_otp)
        if not ok:
            return False, status_msg, wait_sec

        try:
            sent = await email_service.send_otp_email(email, raw_otp, purpose=purpose)
        except Exception:
            await redis_manager.rollback_otp(email, purpose, raw_otp)
            return False, "EMAIL_DELIVERY_FAILED", 0

        if not sent:
            await redis_manager.rollback_otp(email, purpose, raw_otp)
            return False, "EMAIL_DELIVERY_FAILED", 0

        return True, "SENT", 0

    async def verify_email_otp(
        self,
        email: str,
        otp: str,
        response: Response | None = None,
        ip_address: str = "",
        user_agent: str = "",
        request_id: str = ""
    ) -> User:
        clean_email = email.strip().lower()
        verified, status_msg, remaining = await redis_manager.verify_otp(clean_email, "verification", otp)

        if not verified:
            await self.repo.create_audit_log(
                event_type="email_otp_failed",
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
                metadata={"reason": status_msg, "remaining_attempts": remaining}
            )
            if status_msg == "LOCKOUT_ACTIVE":
                raise RateLimitExceededException(
                    retry_after=remaining,
                    message=f"Too many failed verification attempts. Try again in {remaining} seconds."
                )
            elif status_msg == "MAX_ATTEMPTS_EXCEEDED":
                raise RateLimitExceededException(
                    retry_after=remaining,
                    message="Maximum verification attempts exceeded. OTP locked for 15 minutes."
                )
            elif status_msg == "EXPIRED_OR_NOT_FOUND":
                raise AuthException(status_code=400, code="OTP_EXPIRED", message="Verification code has expired or is invalid.")
            else:
                raise AuthException(status_code=400, code="INVALID_OTP", message=f"Incorrect code. {remaining} attempt(s) remaining.")

        user = await self.repo.get_user_by_email(clean_email)
        if not user:
            # Auto-register passwordless account on first verified OTP (BookMyShow-style unified login/signup)
            default_name = clean_email.split("@")[0].replace(".", " ").replace("_", " ").title()[:50]
            user = await self.repo.create_user(
                email=clean_email,
                password_hash=None,
                first_name=default_name,
                last_name="",
                role="user",
                email_verified=True,
            )
            await self.repo.create_audit_log(
                event_type="register_otp_auto",
                user_id=user.id,
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
            )
        else:
            await self.repo.verify_user_email(user)

        if response is not None:
            session = await self.repo.create_session(
                user_id=user.id,
                device_name="Web Browser",
                user_agent=user_agent,
                ip_address=ip_address,
                expires_days=settings.REFRESH_TOKEN_EXPIRE_DAYS
            )
            raw_refresh, token_hash = generate_refresh_token()
            await self.repo.create_refresh_token(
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
            set_auth_cookies(
                response=response,
                access_token=access_token,
                refresh_token=raw_refresh,
                csrf_token=csrf_token,
                refresh_max_age_days=settings.REFRESH_TOKEN_EXPIRE_DAYS
            )

        await self.repo.create_audit_log(
            event_type="email_verified",
            user_id=user.id,
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id
        )
        await self.db.commit()
        if response is not None:
            try:
                await email_service.send_login_alert_email(
                    recipient=user.email,
                    first_name=user.first_name or "",
                    ip_address=ip_address,
                    device_name="Web Browser",
                )
            except Exception as exc:
                logger.warning("login_alert_email_failed", error=str(exc))
        return user

    async def login(
        self,
        email: str,
        password: str,
        response: Response,
        device_name: str = "Web Browser",
        user_agent: str = "",
        ip_address: str = "",
        request_id: str = ""
    ) -> Tuple[User, UserSession]:
        clean_email = email.strip().lower()
        user = await self.repo.get_user_by_email(clean_email)

        # Consistent timing check against enumeration
        target_hash = user.password_hash if (user and user.password_hash) else DUMMY_TIMING_HASH
        pw_valid = verify_password(password, target_hash)

        if not user or not pw_valid:
            await self.repo.create_audit_log(
                event_type="login_failed",
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
                metadata={"email": clean_email}
            )
            raise InvalidCredentialsException()

        if not user.is_active:
            raise AccountDisabledException()

        if not user.is_verified:
            # Resend verification code automatically if unverified
            await self.send_email_otp(clean_email, purpose="verification")
            raise UnverifiedAccountException()

        # Create session and initial refresh token
        session = await self.repo.create_session(
            user_id=user.id,
            device_name=device_name,
            user_agent=user_agent,
            ip_address=ip_address,
            expires_days=settings.REFRESH_TOKEN_EXPIRE_DAYS
        )

        raw_refresh, token_hash = generate_refresh_token()
        await self.repo.create_refresh_token(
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
        set_auth_cookies(
            response=response,
            access_token=access_token,
            refresh_token=raw_refresh,
            csrf_token=csrf_token,
            refresh_max_age_days=settings.REFRESH_TOKEN_EXPIRE_DAYS
        )

        await self.repo.create_audit_log(
            event_type="login_success",
            user_id=user.id,
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
            metadata={"session_id": str(session.id)}
        )

        await self.db.commit()
        if response is not None:
            try:
                await email_service.send_login_alert_email(
                    recipient=user.email,
                    first_name=user.first_name or "",
                    ip_address=ip_address,
                    device_name="Web Browser",
                )
            except Exception as exc:
                logger.warning("login_alert_email_failed", error=str(exc))
        return user, session

    async def rotate_refresh_token(
        self,
        raw_refresh_token: str,
        response: Response,
        ip_address: str = "",
        user_agent: str = "",
        request_id: str = ""
    ) -> Tuple[User, UserSession]:
        """
        Concurrency-safe refresh token rotation with PostgreSQL FOR UPDATE row lock
        and automatic reuse detection.
        """
        if not raw_refresh_token:
            clear_auth_cookies(response)
            raise InvalidTokenException("Missing refresh token.")

        token_hash = hash_token(raw_refresh_token)

        # 1. Fetch token with row-level lock
        db_token = await self.repo.get_token_for_rotation(token_hash)
        if not db_token:
            clear_auth_cookies(response)
            raise InvalidTokenException("Invalid refresh token.")

        session = await self.repo.get_session(db_token.session_id)
        if not session or not session.is_active:
            clear_auth_cookies(response)
            raise InvalidTokenException("Session has expired or was revoked.")

        # 2. Check for token reuse / replay
        if db_token.consumed_at is not None:
            # Token replay detected! Revoke the entire session family immediately
            await self.repo.revoke_token_family(session.id, reason="refresh_token_reuse_detected")
            await self.repo.create_audit_log(
                event_type="refresh_token_reuse_detected",
                user_id=session.user_id,
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
                metadata={"session_id": str(session.id), "token_id": str(db_token.id)}
            )
            await self.db.commit()
            clear_auth_cookies(response)
            raise TokenReuseDetectedException()

        # 3. Check token expiry or revocation
        now = datetime.now(timezone.utc)
        token_exp = db_token.expires_at
        if token_exp.tzinfo is None:
            token_exp = token_exp.replace(tzinfo=timezone.utc)
        if db_token.revoked_at is not None or token_exp <= now:
            clear_auth_cookies(response)
            raise TokenExpiredException("Refresh token has expired.")

        user = await self.repo.get_user_by_id(session.user_id)
        if not user or not user.is_active:
            clear_auth_cookies(response)
            raise AccountDisabledException()

        # 4. Atomic rotation
        new_raw_refresh, new_token_hash = generate_refresh_token()
        await self.repo.consume_and_rotate_token(
            current_token=db_token,
            new_token_hash=new_token_hash,
            session=session
        )

        new_access_token = create_access_token(
            user_id=str(user.id),
            session_id=str(session.id),
            role=user.role,
        )

        csrf_token = generate_csrf_token(str(session.id))
        set_auth_cookies(
            response=response,
            access_token=new_access_token,
            refresh_token=new_raw_refresh,
            csrf_token=csrf_token,
            refresh_max_age_days=settings.REFRESH_TOKEN_EXPIRE_DAYS
        )

        await self.repo.create_audit_log(
            event_type="token_rotated",
            user_id=user.id,
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
            metadata={"session_id": str(session.id)}
        )

        await self.db.commit()
        return user, session

    async def logout(
        self,
        session_id: Optional[uuid.UUID],
        response: Response,
        ip_address: str = "",
        user_agent: str = "",
        request_id: str = ""
    ) -> None:
        if session_id:
            await self.repo.revoke_session(session_id, reason="user_logout")
            await self.repo.create_audit_log(
                event_type="logout",
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
                metadata={"session_id": str(session_id)}
            )
            await self.db.commit()
        clear_auth_cookies(response)

    async def logout_all(
        self,
        user_id: uuid.UUID,
        response: Response,
        ip_address: str = "",
        user_agent: str = "",
        request_id: str = ""
    ) -> None:
        await self.repo.revoke_all_user_sessions(user_id, reason="logout_all_devices")
        await self.repo.create_audit_log(
            event_type="logout_all_devices",
            user_id=user_id,
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id
        )
        await self.db.commit()
        clear_auth_cookies(response)

    async def forgot_password(
        self,
        email: str,
        ip_address: str = "",
        user_agent: str = "",
        request_id: str = ""
    ) -> None:
        clean_email = email.strip().lower()
        user = await self.repo.get_user_by_email(clean_email)
        # Always return generic success to prevent email enumeration
        if user and user.is_active:
            await self.send_email_otp(clean_email, purpose="password_reset")
            await self.repo.create_audit_log(
                event_type="forgot_password_requested",
                user_id=user.id,
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id
            )
            await self.db.commit()

    async def verify_reset_otp(
        self,
        email: str,
        otp: str,
        ip_address: str = "",
        user_agent: str = "",
        request_id: str = ""
    ) -> str:
        clean_email = email.strip().lower()
        verified, status_msg, remaining = await redis_manager.verify_otp(clean_email, "password_reset", otp)
        if not verified:
            if status_msg in ("LOCKOUT_ACTIVE", "MAX_ATTEMPTS_EXCEEDED"):
                raise RateLimitExceededException(
                    retry_after=remaining,
                    message="Too many failed reset attempts. Please try again later."
                )
            raise AuthException(status_code=400, code="INVALID_OTP", message="Invalid or expired reset code.")

        # Generate single-use reset authorization token (10 mins)
        reset_token = secrets.token_urlsafe(32)
        await redis_manager.store_reset_auth_token(clean_email, reset_token, expiry_seconds=600)

        await self.repo.create_audit_log(
            event_type="password_reset_otp_verified",
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
            metadata={"email": clean_email}
        )
        await self.db.commit()
        return reset_token

    async def reset_password(
        self,
        reset_token: str,
        new_password: str,
        ip_address: str = "",
        user_agent: str = "",
        request_id: str = ""
    ) -> None:
        email = await redis_manager.consume_reset_auth_token(reset_token)
        if not email:
            raise AuthException(status_code=400, code="INVALID_RESET_TOKEN", message="Password reset link is invalid or has expired.")

        user = await self.repo.get_user_by_email(email)
        if not user:
            raise AuthException(status_code=404, code="USER_NOT_FOUND", message="User not found.")

        new_hash = hash_password(new_password)
        await self.repo.update_password(user, new_hash)

        # Revoke all existing sessions for security
        await self.repo.revoke_all_user_sessions(user.id, reason="password_reset")
        await self.repo.create_audit_log(
            event_type="password_reset_success",
            user_id=user.id,
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id
        )
        await self.db.commit()

    async def change_password(
        self,
        user_id: uuid.UUID,
        current_password: str,
        new_password: str,
        ip_address: str = "",
        user_agent: str = "",
        request_id: str = ""
    ) -> None:
        user = await self.repo.get_user_by_id(user_id)
        if not user or not user.password_hash:
            raise InvalidCredentialsException()

        if not verify_password(current_password, user.password_hash):
            raise AuthException(status_code=400, code="INCORRECT_PASSWORD", message="Current password does not match.")

        new_hash = hash_password(new_password)
        await self.repo.update_password(user, new_hash)

        # Revoke all sessions on password change
        await self.repo.revoke_all_user_sessions(user.id, reason="password_changed")
        await self.repo.create_audit_log(
            event_type="password_changed",
            user_id=user.id,
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id
        )
        await self.db.commit()
