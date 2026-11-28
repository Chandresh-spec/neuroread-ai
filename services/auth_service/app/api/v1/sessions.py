import uuid
from typing import List
from fastapi import APIRouter, Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.database.session import get_db
from app.repositories.auth_repo import AuthRepository
from app.api.dependencies import get_current_user, get_current_session, get_client_ip
from app.schemas.auth import SessionResponse, MessageResponse
from app.models.user import User
from app.models.session import UserSession

router = APIRouter()

@router.get("", response_model=List[SessionResponse])
async def list_sessions(
    user: User = Depends(get_current_user),
    current_session: UserSession = Depends(get_current_session),
    db: AsyncSession = Depends(get_db)
):
    repo = AuthRepository(db)
    sessions = await repo.get_user_sessions(user.id)
    results = []
    for s in sessions:
        item = SessionResponse.model_validate(s)
        item.is_current = (s.id == current_session.id)
        results.append(item)
    return results

@router.delete("/{session_id}", response_model=MessageResponse)
async def revoke_session(
    session_id: uuid.UUID,
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    repo = AuthRepository(db)
    target = await repo.get_session(session_id)
    if target and target.user_id == user.id:
        client_ip = get_client_ip(request)
        request_id = getattr(request.state, "request_id", "")
        await repo.revoke_session(session_id, reason="revoked_by_user")
        await repo.create_audit_log(
            event_type="session_revoked",
            user_id=user.id,
            ip_address=client_ip,
            request_id=request_id,
            metadata={"session_id": str(session_id)}
        )
        await db.commit()
    return MessageResponse(message="Session revoked successfully.")
