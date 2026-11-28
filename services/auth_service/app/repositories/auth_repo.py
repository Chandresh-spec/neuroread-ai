import uuid
from datetime import datetime, timezone, timedelta
from typing import Optional, List, Tuple
from sqlalchemy import select, update, func
from sqlalchemy.ext.asyncio import AsyncSession
from app.models.user import User, OAuthAccount
from app.models.session import UserSession, RefreshToken
from app.models.audit import AuthAuditLog
from app.core.config import settings

class AuthRepository:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def get_user_by_email(self, email: str) -> Optional[User]:
        clean_email = email.strip().lower()
        stmt = select(User).where(func.lower(User.email) == clean_email)
        res = await self.db.execute(stmt)
        return res.scalar_one_or_none()

    async def get_user_by_id(self, user_id: uuid.UUID) -> Optional[User]:
        stmt = select(User).where(User.id == user_id)
        res = await self.db.execute(stmt)
        return res.scalar_one_or_none()

    async def create_user(
        self,
        email: str,
        password_hash: Optional[str] = None,
        first_name: str = "",
        last_name: str = "",
        role: str = "user",
        email_verified: bool = False
    ) -> User:
        user = User(
            email=email.strip().lower(),
            password_hash=password_hash,
            first_name=first_name.strip(),
            last_name=last_name.strip(),
            role=role,
            is_active=True,
            email_verified_at=datetime.now(timezone.utc) if email_verified else None,
        )
        self.db.add(user)
        await self.db.flush()
        return user

    async def verify_user_email(self, user: User) -> None:
        user.email_verified_at = datetime.now(timezone.utc)
        await self.db.flush()

    async def update_password(self, user: User, new_password_hash: str) -> None:
        user.password_hash = new_password_hash
        await self.db.flush()

    # ── OAuth ───────────────────────────────────────────────────────────────
    async def get_oauth_account(self, provider: str, provider_subject: str) -> Optional[OAuthAccount]:
        stmt = select(OAuthAccount).where(
            OAuthAccount.provider == provider,
            OAuthAccount.provider_subject == provider_subject
        )
        res = await self.db.execute(stmt)
        return res.scalar_one_or_none()

    async def create_oauth_account(
        self,
        user_id: uuid.UUID,
        provider: str,
        provider_subject: str,
        provider_email: Optional[str]
    ) -> OAuthAccount:
        account = OAuthAccount(
            user_id=user_id,
            provider=provider,
            provider_subject=provider_subject,
            provider_email=provider_email,
        )
        self.db.add(account)
        await self.db.flush()
        return account

    # ── Sessions ─────────────────────────────────────────────────────────────
    async def create_session(
        self,
        user_id: uuid.UUID,
        device_name: str = "Unknown Device",
        user_agent: str = "",
        ip_address: str = "",
        expires_days: int = 30
    ) -> UserSession:
        now = datetime.now(timezone.utc)
        expires_at = now + timedelta(days=expires_days)
        session = UserSession(
            user_id=user_id,
            device_name=device_name[:255] if device_name else "Unknown Device",
            user_agent=user_agent[:1000] if user_agent else "",
            ip_address=ip_address[:45] if ip_address else "",
            created_at=now,
            last_used_at=now,
            expires_at=expires_at,
        )
        self.db.add(session)
        await self.db.flush()
        return session

    async def get_session(self, session_id: uuid.UUID) -> Optional[UserSession]:
        stmt = select(UserSession).where(UserSession.id == session_id)
        res = await self.db.execute(stmt)
        return res.scalar_one_or_none()

    async def get_user_sessions(self, user_id: uuid.UUID) -> List[UserSession]:
        now = datetime.now(timezone.utc)
        stmt = select(UserSession).where(
            UserSession.user_id == user_id,
            UserSession.revoked_at.is_(None),
            UserSession.expires_at > now
        ).order_by(UserSession.last_used_at.desc())
        res = await self.db.execute(stmt)
        return list(res.scalars().all())

    async def revoke_session(self, session_id: uuid.UUID, reason: str = "user_logout") -> None:
        now = datetime.now(timezone.utc)
        stmt = (
            update(UserSession)
            .where(UserSession.id == session_id, UserSession.revoked_at.is_(None))
            .values(revoked_at=now, revoke_reason=reason)
        )
        await self.db.execute(stmt)
        # Also revoke all refresh tokens in session
        token_stmt = (
            update(RefreshToken)
            .where(RefreshToken.session_id == session_id, RefreshToken.revoked_at.is_(None))
            .values(revoked_at=now)
        )
        await self.db.execute(token_stmt)
        await self.db.flush()

    async def revoke_all_user_sessions(self, user_id: uuid.UUID, reason: str = "logout_all") -> None:
        now = datetime.now(timezone.utc)
        stmt = (
            update(UserSession)
            .where(UserSession.user_id == user_id, UserSession.revoked_at.is_(None))
            .values(revoked_at=now, revoke_reason=reason)
        )
        await self.db.execute(stmt)

        # Revoke all tokens for user's sessions
        subq = select(UserSession.id).where(UserSession.user_id == user_id)
        token_stmt = (
            update(RefreshToken)
            .where(RefreshToken.session_id.in_(subq), RefreshToken.revoked_at.is_(None))
            .values(revoked_at=now)
        )
        await self.db.execute(token_stmt)
        await self.db.flush()

    # ── Refresh Tokens & Concurrency-Safe Rotation ───────────────────────────
    async def create_refresh_token(
        self,
        session_id: uuid.UUID,
        token_hash: str,
        parent_token_id: Optional[uuid.UUID] = None,
        expires_days: int = 30
    ) -> RefreshToken:
        now = datetime.now(timezone.utc)
        expires_at = now + timedelta(days=expires_days)
        token = RefreshToken(
            session_id=session_id,
            token_hash=token_hash,
            parent_token_id=parent_token_id,
            issued_at=now,
            expires_at=expires_at,
        )
        self.db.add(token)
        await self.db.flush()
        return token

    async def get_token_for_rotation(self, token_hash: str) -> Optional[RefreshToken]:
        """Row-level lock on the refresh token using FOR UPDATE"""
        stmt = (
            select(RefreshToken)
            .where(RefreshToken.token_hash == token_hash)
            .with_for_update()
        )
        res = await self.db.execute(stmt)
        return res.scalar_one_or_none()

    async def consume_and_rotate_token(
        self,
        current_token: RefreshToken,
        new_token_hash: str,
        session: UserSession
    ) -> RefreshToken:
        now = datetime.now(timezone.utc)
        current_token.consumed_at = now

        # Update session last used
        session.last_used_at = now

        # Create new child token
        new_token = RefreshToken(
            session_id=session.id,
            token_hash=new_token_hash,
            parent_token_id=current_token.id,
            issued_at=now,
            expires_at=session.expires_at,
        )
        self.db.add(new_token)
        await self.db.flush()

        current_token.replaced_by_token_id = new_token.id
        await self.db.flush()
        return new_token

    async def revoke_token_family(self, session_id: uuid.UUID, reason: str = "token_reuse_detected") -> None:
        """Revokes the entire session and all associated tokens upon reuse detection"""
        await self.revoke_session(session_id, reason=reason)

    # ── Audit Logging ────────────────────────────────────────────────────────
    async def create_audit_log(
        self,
        event_type: str,
        user_id: Optional[uuid.UUID] = None,
        ip_address: str = "",
        user_agent: str = "",
        request_id: str = "",
        metadata: Optional[dict] = None
    ) -> AuthAuditLog:
        log_entry = AuthAuditLog(
            user_id=user_id,
            event_type=event_type,
            ip_address=ip_address[:45],
            user_agent=user_agent[:500],
            request_id=request_id[:100],
            metadata_=metadata or {},
        )
        self.db.add(log_entry)
        await self.db.flush()
        return log_entry
