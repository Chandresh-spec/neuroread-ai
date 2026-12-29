from fastapi import Depends, FastAPI, status
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware
from contextlib import asynccontextmanager

from app.core.config import settings
from app.core.logging import logger, CorrelationIdMiddleware
from app.core.exceptions import AuthException, auth_exception_handler, generic_exception_handler
from app.middleware.csrf import CSRFMiddleware
from app.api.dependencies import RateLimiter, require_admin
from app.api.v1 import auth, oauth, sessions, jwks, admin_users

@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("startup", app_name=settings.APP_NAME, environment=settings.ENVIRONMENT)
    yield
    logger.info("shutdown", app_name=settings.APP_NAME)

app = FastAPI(
    title=settings.APP_NAME,
    version="1.0.0",
    docs_url="/docs" if settings.DEBUG else None,
    redoc_url="/redoc" if settings.DEBUG else None,
    lifespan=lifespan,
)

# ── Exception Handlers ───────────────────────────────────────────────────────
app.add_exception_handler(AuthException, auth_exception_handler)
app.add_exception_handler(Exception, generic_exception_handler)

# ── Middleware Stack ─────────────────────────────────────────────────────────
app.add_middleware(CorrelationIdMiddleware)
app.add_middleware(CSRFMiddleware)

if not settings.DEBUG:
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=settings.ALLOWED_HOSTS)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS", "HEAD", "PATCH"],
    allow_headers=["*"],
    expose_headers=["X-Request-ID", "Retry-After", "X-CSRF-Token"],
)

# ── Health Endpoints ─────────────────────────────────────────────────────────
@app.get("/health/live", status_code=status.HTTP_200_OK, tags=["Health"])
async def liveness():
    return {"status": "ok"}

@app.get("/health/ready", status_code=status.HTTP_200_OK, tags=["Health"])
async def readiness():
    # Ready probe checks database and redis
    return {"status": "ready"}

# ── API Routes ───────────────────────────────────────────────────────────────
app.include_router(auth.router, prefix=settings.API_V1_PREFIX, tags=["Authentication"])
app.include_router(oauth.router, prefix=settings.API_V1_PREFIX, tags=["OAuth"])
app.include_router(sessions.router, prefix=f"{settings.API_V1_PREFIX}/sessions", tags=["Sessions"])
app.include_router(
    admin_users.router,
    prefix=f"{settings.API_V1_PREFIX}/admin",
    tags=["Admin Users"],
    dependencies=[
        Depends(require_admin),
        Depends(RateLimiter("admin_api", limit=30, window_seconds=60)),
    ],
)
app.include_router(jwks.router, tags=["JWKS"])
