from fastapi import APIRouter
from fastapi.responses import JSONResponse
from app.core.security import key_manager

router = APIRouter()

@router.get("/.well-known/jwks.json")
async def get_jwks():
    """
    Standard JWKS Endpoint.
    Publishes active and transition RSA public keys so independent microservices
    can verify access tokens without contacting the Auth Service database.
    """
    jwks = key_manager.get_jwks()
    return JSONResponse(content=jwks, headers={"Cache-Control": "public, max-age=300"})
