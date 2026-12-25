import logging
from rest_framework import status
from rest_framework.exceptions import APIException
from rest_framework.response import Response
from rest_framework.views import exception_handler

logger = logging.getLogger(__name__)


class StorageError(APIException):
    status_code = status.HTTP_400_BAD_REQUEST
    default_code = "STORAGE_ERROR"
    default_detail = "Storage operation failed."

    def __init__(self, detail=None, code=None, status_code=None, extra_headers=None):
        if status_code is not None:
            self.status_code = status_code
        if code is not None:
            self.default_code = code
        self.extra_headers = extra_headers or {}
        super().__init__(detail=detail or self.default_detail, code=self.default_code)


class QuotaExceededError(StorageError):
    status_code = status.HTTP_413_REQUEST_ENTITY_TOO_LARGE
    default_code = "QUOTA_EXCEEDED"
    default_detail = "Insufficient storage quota for this upload."


class IdempotencyConflictError(StorageError):
    status_code = status.HTTP_409_CONFLICT
    default_code = "IDEMPOTENCY_CONFLICT"
    default_detail = "Idempotency-Key was already used with a different request payload."


class InvalidStateError(StorageError):
    status_code = status.HTTP_409_CONFLICT
    default_code = "INVALID_STATE"
    default_detail = "Operation is not valid for the current resource state."


class RateLimitExceededError(StorageError):
    status_code = status.HTTP_429_TOO_MANY_REQUESTS
    default_code = "RATE_LIMIT_EXCEEDED"
    default_detail = "Too many requests. Please try again later."

    def __init__(self, retry_after: int, detail=None):
        super().__init__(
            detail=detail or self.default_detail,
            code=self.default_code,
            status_code=self.status_code,
            extra_headers={"Retry-After": str(max(1, int(retry_after)))},
        )


def storage_exception_handler(exc, context):
    response = exception_handler(exc, context)
    if response is None:
        logger.exception("Unhandled storage service exception")
        return Response(
            {
                "error": {
                    "code": "INTERNAL_SERVER_ERROR",
                    "message": "An unexpected error occurred.",
                }
            },
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )

    code = getattr(exc, "default_code", "ERROR")
    if isinstance(exc, APIException) and hasattr(exc, "get_codes"):
        codes = exc.get_codes()
        if isinstance(codes, str):
            code = codes.upper()

    message = response.data
    if isinstance(message, dict) and "detail" in message:
        message = message["detail"]

    response.data = {
        "error": {
            "code": code,
            "message": message,
        }
    }

    extra_headers = getattr(exc, "extra_headers", None)
    if extra_headers:
        for k, v in extra_headers.items():
            response[k] = v

    return response
