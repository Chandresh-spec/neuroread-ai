from urllib.parse import urlparse
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import Response, JSONResponse
from app.core.config import settings
from app.core.security import verify_csrf_token

class CSRFMiddleware(BaseHTTPMiddleware):
    """
    Enforces double-submit signed CSRF token validation and Origin verification
    on all state-changing HTTP requests.
    """
    SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}
    EXEMPT_PATHS = {
        "/api/auth/v1/google/callback",  # OAuth redirect from external provider
        "/health/live",
        "/health/ready",
        "/.well-known/jwks.json",
    }

    async def dispatch(self, request: Request, call_next) -> Response:
        if request.method in self.SAFE_METHODS or request.url.path in self.EXEMPT_PATHS:
            return await call_next(request)

        # 1. Validate Origin / Referer if present
        origin = request.headers.get("Origin") or request.headers.get("Referer")
        if origin:
            parsed = urlparse(origin)
            origin_base = f"{parsed.scheme}://{parsed.netloc}"
            if origin_base not in settings.ALLOWED_ORIGINS and not settings.DEBUG:
                return JSONResponse(
                    status_code=403,
                    content={"error": {"code": "CSRF_ORIGIN_INVALID", "message": "Cross-origin request blocked."}}
                )

        # 2. Extract CSRF token from header or cookie
        header_csrf = request.headers.get(settings.CSRF_HEADER_NAME)
        cookie_csrf = request.cookies.get(settings.CSRF_COOKIE_NAME)

        token_to_verify = header_csrf or cookie_csrf
        if not token_to_verify or not verify_csrf_token(token_to_verify):
            return JSONResponse(
                status_code=403,
                content={"error": {"code": "CSRF_FAILED", "message": "CSRF token missing or invalid."}}
            )

        return await call_next(request)
