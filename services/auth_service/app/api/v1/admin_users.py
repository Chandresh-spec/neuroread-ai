import uuid
from typing import Optional, List, Literal
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, Query, Request, status
from pydantic import BaseModel
from sqlalchemy import select, func, or_, desc, asc
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.exceptions import AuthException
from app.database.session import get_db
from app.api.dependencies import require_admin, get_client_ip
from app.models.base import utc_now
from app.models.user import User, OAuthAccount
from app.models.session import UserSession
from app.models.audit import AuthAuditLog
from app.repositories.auth_repo import AuthRepository

router = APIRouter()


class AdminUserUpdateRequest(BaseModel):
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    role: Optional[Literal["user", "admin"]] = None
    is_active: Optional[bool] = None
    is_verified: Optional[bool] = None


def _serialize_session(s: UserSession) -> dict:
    return {
        "id": str(s.id),
        "device_name": s.device_name,
        "user_agent": s.user_agent,
        "ip_address": s.ip_address,
        "created_at": s.created_at.isoformat() if s.created_at else None,
        "last_used_at": s.last_used_at.isoformat() if s.last_used_at else None,
        "expires_at": s.expires_at.isoformat() if s.expires_at else None,
        "revoked_at": s.revoked_at.isoformat() if s.revoked_at else None,
        "revoke_reason": s.revoke_reason,
        "is_active": s.is_active,
    }


def _serialize_audit(log: AuthAuditLog, user_email: Optional[str] = None) -> dict:
    return {
        "id": str(log.id),
        "user_id": str(log.user_id) if log.user_id else None,
        "user_email": user_email,
        "event_type": log.event_type,
        "ip_address": log.ip_address,
        "user_agent": log.user_agent,
        "request_id": log.request_id,
        "metadata": log.metadata_,
        "created_at": log.created_at.isoformat() if log.created_at else None,
    }


@router.get("/stats")
async def get_admin_user_stats(
    _admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    now = utc_now()
    total_users = (await db.execute(select(func.count(User.id)))).scalar_one()
    active_users = (
        await db.execute(select(func.count(User.id)).where(User.is_active.is_(True)))
    ).scalar_one()
    verified_users = (
        await db.execute(
            select(func.count(User.id)).where(User.email_verified_at.is_not(None))
        )
    ).scalar_one()
    admin_users = (
        await db.execute(select(func.count(User.id)).where(User.role == "admin"))
    ).scalar_one()
    active_sessions = (
        await db.execute(
            select(func.count(UserSession.id)).where(
                UserSession.revoked_at.is_(None),
                UserSession.expires_at > now,
            )
        )
    ).scalar_one()

    return {
        "total_users": total_users,
        "active_users": active_users,
        "disabled_users": max(0, total_users - active_users),
        "verified_users": verified_users,
        "unverified_users": max(0, total_users - verified_users),
        "admin_users": admin_users,
        "active_sessions": active_sessions,
    }


@router.get("/users")
async def list_admin_users(
    search: str = Query("", max_length=200),
    role: str = Query("", max_length=50),
    status_filter: str = Query("", alias="status", max_length=50),
    verified: str = Query("", max_length=20),
    sort: str = Query("newest", max_length=20),
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
    _admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(User).options(
        selectinload(User.oauth_accounts),
        selectinload(User.sessions),
    )

    term = search.strip()
    if term:
        pattern = f"%{term}%"
        stmt = stmt.where(
            or_(
                User.email.ilike(pattern),
                User.first_name.ilike(pattern),
                User.last_name.ilike(pattern),
            )
        )

    if role in ("user", "admin"):
        stmt = stmt.where(User.role == role)

    if status_filter == "active":
        stmt = stmt.where(User.is_active.is_(True))
    elif status_filter == "disabled":
        stmt = stmt.where(User.is_active.is_(False))

    if verified == "verified":
        stmt = stmt.where(User.email_verified_at.is_not(None))
    elif verified == "unverified":
        stmt = stmt.where(User.email_verified_at.is_(None))

    if sort == "oldest":
        stmt = stmt.order_by(asc(User.created_at))
    elif sort == "email":
        stmt = stmt.order_by(asc(func.lower(User.email)))
    else:
        stmt = stmt.order_by(desc(User.created_at))

    count_stmt = select(func.count()).select_from(stmt.subquery())
    total = (await db.execute(count_stmt)).scalar_one()

    stmt = stmt.offset((page - 1) * page_size).limit(page_size)
    users = list((await db.execute(stmt)).scalars().all())

    results = []
    for u in users:
        active_sessions = [s for s in u.sessions if s.is_active]
        last_used = max(
            (s.last_used_at for s in u.sessions if s.last_used_at is not None),
            default=None,
        )
        results.append(
            {
                "id": str(u.id),
                "email": u.email,
                "first_name": u.first_name,
                "last_name": u.last_name,
                "full_name": u.full_name,
                "role": u.role,
                "is_active": u.is_active,
                "is_verified": u.is_verified,
                "email_verified_at": u.email_verified_at.isoformat() if u.email_verified_at else None,
                "has_password": bool(u.password_hash),
                "oauth_providers": [oa.provider for oa in u.oauth_accounts],
                "active_sessions_count": len(active_sessions),
                "total_sessions_count": len(u.sessions),
                "last_active_at": last_used.isoformat() if last_used else None,
                "created_at": u.created_at.isoformat() if u.created_at else None,
                "updated_at": u.updated_at.isoformat() if u.updated_at else None,
            }
        )

    return {
        "results": results,
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.get("/users/{user_id}")
async def get_admin_user_detail(
    user_id: uuid.UUID,
    _admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    stmt = (
        select(User)
        .options(selectinload(User.oauth_accounts), selectinload(User.sessions))
        .where(User.id == user_id)
    )
    user = (await db.execute(stmt)).scalar_one_or_none()
    if not user:
        raise AuthException(status_code=404, code="USER_NOT_FOUND", message="User not found.")

    logs_stmt = (
        select(AuthAuditLog)
        .where(AuthAuditLog.user_id == user.id)
        .order_by(desc(AuthAuditLog.created_at))
        .limit(50)
    )
    logs = list((await db.execute(logs_stmt)).scalars().all())
    sorted_sessions = sorted(
        user.sessions,
        key=lambda s: s.last_used_at or s.created_at or datetime.min.replace(tzinfo=timezone.utc),
        reverse=True,
    )

    return {
        "user": {
            "id": str(user.id),
            "email": user.email,
            "first_name": user.first_name,
            "last_name": user.last_name,
            "full_name": user.full_name,
            "role": user.role,
            "is_active": user.is_active,
            "is_verified": user.is_verified,
            "email_verified_at": user.email_verified_at.isoformat() if user.email_verified_at else None,
            "has_password": bool(user.password_hash),
            "oauth_providers": [oa.provider for oa in user.oauth_accounts],
            "created_at": user.created_at.isoformat() if user.created_at else None,
            "updated_at": user.updated_at.isoformat() if user.updated_at else None,
        },
        "sessions": [_serialize_session(s) for s in sorted_sessions],
        "audit_logs": [_serialize_audit(log, user.email) for log in logs],
    }


@router.patch("/users/{user_id}")
async def update_admin_user(
    user_id: uuid.UUID,
    payload: AdminUserUpdateRequest,
    request: Request,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    repo = AuthRepository(db)
    user = await repo.get_user_by_id(user_id)
    if not user:
        raise AuthException(status_code=404, code="USER_NOT_FOUND", message="User not found.")

    if user.id == admin.id:
        if payload.is_active is False:
            raise AuthException(
                status_code=400,
                code="SELF_DISABLE_FORBIDDEN",
                message="You cannot disable your own administrator account.",
            )
        if payload.role is not None and payload.role != "admin":
            raise AuthException(
                status_code=400,
                code="SELF_DEMOTE_FORBIDDEN",
                message="You cannot remove administrator role from your own account.",
            )

    changes = {}
    if payload.first_name is not None and payload.first_name.strip() != user.first_name:
        changes["first_name"] = payload.first_name.strip()
        user.first_name = payload.first_name.strip()

    if payload.last_name is not None and payload.last_name.strip() != user.last_name:
        changes["last_name"] = payload.last_name.strip()
        user.last_name = payload.last_name.strip()

    if payload.role is not None and payload.role != user.role:
        changes["role"] = {"from": user.role, "to": payload.role}
        user.role = payload.role

    if payload.is_active is not None and payload.is_active != user.is_active:
        changes["is_active"] = {"from": user.is_active, "to": payload.is_active}
        user.is_active = payload.is_active
        if not payload.is_active:
            await repo.revoke_all_user_sessions(user.id, reason="disabled_by_admin")

    if payload.is_verified is not None:
        if payload.is_verified and not user.is_verified:
            user.email_verified_at = utc_now()
            changes["is_verified"] = True
        elif not payload.is_verified and user.is_verified:
            user.email_verified_at = None
            changes["is_verified"] = False

    if changes:
        await repo.create_audit_log(
            event_type="admin_user_updated",
            user_id=user.id,
            ip_address=get_client_ip(request),
            user_agent=request.headers.get("User-Agent", ""),
            request_id=getattr(request.state, "request_id", ""),
            metadata={"admin_id": str(admin.id), "admin_email": admin.email, "changes": changes},
        )
        await db.commit()
        await db.refresh(user)

    return {
        "id": str(user.id),
        "email": user.email,
        "first_name": user.first_name,
        "last_name": user.last_name,
        "full_name": user.full_name,
        "role": user.role,
        "is_active": user.is_active,
        "is_verified": user.is_verified,
        "email_verified_at": user.email_verified_at.isoformat() if user.email_verified_at else None,
        "updated_at": user.updated_at.isoformat() if user.updated_at else None,
    }


@router.post("/users/{user_id}/revoke-sessions")
async def revoke_all_user_sessions_admin(
    user_id: uuid.UUID,
    request: Request,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    repo = AuthRepository(db)
    user = await repo.get_user_by_id(user_id)
    if not user:
        raise AuthException(status_code=404, code="USER_NOT_FOUND", message="User not found.")

    await repo.revoke_all_user_sessions(user.id, reason="revoked_by_admin")
    await repo.create_audit_log(
        event_type="admin_sessions_revoked",
        user_id=user.id,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("User-Agent", ""),
        request_id=getattr(request.state, "request_id", ""),
        metadata={"admin_id": str(admin.id), "admin_email": admin.email},
    )
    await db.commit()
    return {"message": f"All active sessions revoked for {user.email}."}


@router.delete("/users/{user_id}/sessions/{session_id}")
async def revoke_single_session_admin(
    user_id: uuid.UUID,
    session_id: uuid.UUID,
    request: Request,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    repo = AuthRepository(db)
    target = await repo.get_session(session_id)
    if not target or target.user_id != user_id:
        raise AuthException(status_code=404, code="SESSION_NOT_FOUND", message="Session not found.")

    await repo.revoke_session(session_id, reason="revoked_by_admin")
    await repo.create_audit_log(
        event_type="admin_session_revoked",
        user_id=user_id,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("User-Agent", ""),
        request_id=getattr(request.state, "request_id", ""),
        metadata={"admin_id": str(admin.id), "admin_email": admin.email, "session_id": str(session_id)},
    )
    await db.commit()
    return {"message": "Session revoked."}


@router.delete("/users/{user_id}", status_code=status.HTTP_200_OK)
async def delete_admin_user(
    user_id: uuid.UUID,
    request: Request,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    repo = AuthRepository(db)
    user = await repo.get_user_by_id(user_id)
    if not user:
        raise AuthException(status_code=404, code="USER_NOT_FOUND", message="User not found.")

    if user.id == admin.id:
        raise AuthException(
            status_code=400,
            code="SELF_DELETE_FORBIDDEN",
            message="You cannot delete your own administrator account.",
        )

    deleted_email = user.email
    await repo.create_audit_log(
        event_type="admin_user_deleted",
        user_id=None,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("User-Agent", ""),
        request_id=getattr(request.state, "request_id", ""),
        metadata={
            "admin_id": str(admin.id),
            "admin_email": admin.email,
            "deleted_user_id": str(user.id),
            "deleted_email": deleted_email,
        },
    )
    await db.delete(user)
    await db.commit()
    return {"message": f"User {deleted_email} deleted."}


@router.get("/audit-logs")
async def list_admin_audit_logs(
    search: str = Query("", max_length=200),
    event_type: str = Query("", max_length=100),
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
    _admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    stmt = (
        select(AuthAuditLog, User.email)
        .outerjoin(User, AuthAuditLog.user_id == User.id)
    )

    term = search.strip()
    if term:
        pattern = f"%{term}%"
        stmt = stmt.where(
            or_(
                User.email.ilike(pattern),
                AuthAuditLog.event_type.ilike(pattern),
                AuthAuditLog.ip_address.ilike(pattern),
            )
        )

    if event_type.strip():
        stmt = stmt.where(AuthAuditLog.event_type == event_type.strip())

    count_stmt = select(func.count()).select_from(stmt.subquery())
    total = (await db.execute(count_stmt)).scalar_one()

    stmt = (
        stmt.order_by(desc(AuthAuditLog.created_at))
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    rows = (await db.execute(stmt)).all()

    return {
        "results": [_serialize_audit(log, email) for log, email in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
    }
