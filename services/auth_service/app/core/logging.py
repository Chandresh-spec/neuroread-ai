import logging
import json
import time
from typing import Any, Dict
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import Response
import uuid

class StructuredLogger:
    def __init__(self, name: str = "auth_service"):
        self.logger = logging.getLogger(name)
        self.logger.setLevel(logging.INFO)
        if not self.logger.handlers:
            handler = logging.StreamHandler()
            handler.setFormatter(logging.Formatter('%(message)s'))
            self.logger.addHandler(handler)

    def _sanitize(self, data: Dict[str, Any]) -> Dict[str, Any]:
        """Never log passwords, raw tokens, private keys, or OTPs"""
        sensitive_keys = {
            "password", "password_hash", "confirm_password", "token", 
            "access_token", "refresh_token", "otp", "code", "private_key",
            "authorization", "cookie"
        }
        sanitized = {}
        for k, v in data.items():
            if any(s in k.lower() for s in sensitive_keys):
                sanitized[k] = "[REDACTED]"
            elif isinstance(v, dict):
                sanitized[k] = self._sanitize(v)
            else:
                sanitized[k] = v
        return sanitized

    def info(self, event: str, **kwargs: Any) -> None:
        payload = {"level": "INFO", "event": event, "timestamp": time.time(), **self._sanitize(kwargs)}
        self.logger.info(json.dumps(payload))

    def warning(self, event: str, **kwargs: Any) -> None:
        payload = {"level": "WARNING", "event": event, "timestamp": time.time(), **self._sanitize(kwargs)}
        self.logger.warning(json.dumps(payload))

    def error(self, event: str, **kwargs: Any) -> None:
        payload = {"level": "ERROR", "event": event, "timestamp": time.time(), **self._sanitize(kwargs)}
        self.logger.error(json.dumps(payload))

logger = StructuredLogger()

class CorrelationIdMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next: Any) -> Response:
        request_id = request.headers.get("X-Request-ID") or f"req-{uuid.uuid4().hex[:12]}"
        request.state.request_id = request_id
        
        start_time = time.time()
        response = await call_next(request)
        duration_ms = round((time.time() - start_time) * 1000, 2)
        
        response.headers["X-Request-ID"] = request_id
        
        logger.info(
            "http_request",
            request_id=request_id,
            method=request.method,
            path=request.url.path,
            status_code=response.status_code,
            duration_ms=duration_ms,
            client_ip=request.client.host if request.client else "unknown"
        )
        return response
