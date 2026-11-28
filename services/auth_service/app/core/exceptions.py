from typing import Any, Optional, Dict
from fastapi import HTTPException, Request, status
from fastapi.responses import JSONResponse
from app.core.logging import logger

class AuthException(HTTPException):
    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        details: Optional[Any] = None,
        headers: Optional[Dict[str, str]] = None
    ):
        super().__init__(status_code=status_code, detail=message, headers=headers)
        self.code = code
        self.message = message
        self.details = details

class InvalidCredentialsException(AuthException):
    def __init__(self, message: str = "Invalid email or password."):
        super().__init__(
            status_code=status.HTTP_401_UNAUTHORIZED,
            code="INVALID_CREDENTIALS",
            message=message
        )

class UnverifiedAccountException(AuthException):
    def __init__(self, message: str = "Please verify your email address before logging in."):
        super().__init__(
            status_code=status.HTTP_403_FORBIDDEN,
            code="ACCOUNT_UNVERIFIED",
            message=message
        )

class AccountDisabledException(AuthException):
    def __init__(self, message: str = "This account has been disabled. Please contact support."):
        super().__init__(
            status_code=status.HTTP_403_FORBIDDEN,
            code="ACCOUNT_DISABLED",
            message=message
        )

class TokenExpiredException(AuthException):
    def __init__(self, message: str = "Authentication token has expired."):
        super().__init__(
            status_code=status.HTTP_401_UNAUTHORIZED,
            code="TOKEN_EXPIRED",
            message=message
        )

class InvalidTokenException(AuthException):
    def __init__(self, message: str = "Invalid or corrupted authentication token."):
        super().__init__(
            status_code=status.HTTP_401_UNAUTHORIZED,
            code="INVALID_TOKEN",
            message=message
        )

class TokenReuseDetectedException(AuthException):
    def __init__(self, message: str = "Suspicious token replay detected. All sessions revoked for security."):
        super().__init__(
            status_code=status.HTTP_401_UNAUTHORIZED,
            code="TOKEN_REUSE_DETECTED",
            message=message
        )

class RateLimitExceededException(AuthException):
    def __init__(self, retry_after: int, message: str = "Too many requests. Please try again later."):
        super().__init__(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            code="RATE_LIMIT_EXCEEDED",
            message=message,
            details={"retry_after_seconds": retry_after},
            headers={"Retry-After": str(retry_after)}
        )

class CSRFValidationException(AuthException):
    def __init__(self, message: str = "CSRF verification failed."):
        super().__init__(
            status_code=status.HTTP_403_FORBIDDEN,
            code="CSRF_FAILED",
            message=message
        )

async def auth_exception_handler(request: Request, exc: AuthException) -> JSONResponse:
    request_id = getattr(request.state, "request_id", None)
    logger.warning(
        "auth_error",
        code=exc.code,
        message=exc.message,
        status_code=exc.status_code,
        path=request.url.path,
        request_id=request_id
    )
    content = {
        "error": {
            "code": exc.code,
            "message": exc.message,
            "details": exc.details,
            "request_id": request_id
        }
    }
    return JSONResponse(status_code=exc.status_code, content=content, headers=exc.headers)

async def generic_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    request_id = getattr(request.state, "request_id", None)
    logger.error("internal_server_error", error=str(exc), path=request.url.path, request_id=request_id)
    content = {
        "error": {
            "code": "INTERNAL_SERVER_ERROR",
            "message": "An unexpected error occurred. Please try again.",
            "request_id": request_id
        }
    }
    return JSONResponse(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, content=content)
