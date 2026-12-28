import base64
import hashlib
import hmac
import json
import logging
import urllib.error
import urllib.request
from typing import Any, Dict, Optional

from django.conf import settings

from storage.exceptions import StorageError

logger = logging.getLogger(__name__)

RAZORPAY_API_BASE = "https://api.razorpay.com/v1"


class RazorpayClient:
    """Thin, zero-extra-dependency Razorpay REST + HMAC-SHA256 verification client."""

    def __init__(self) -> None:
        pass

    @property
    def key_id(self) -> Optional[str]:
        return getattr(settings, "RAZORPAY_KEY_ID", None) or None

    @property
    def key_secret(self) -> Optional[str]:
        return getattr(settings, "RAZORPAY_KEY_SECRET", None) or None

    @property
    def webhook_secret(self) -> Optional[str]:
        return getattr(settings, "RAZORPAY_WEBHOOK_SECRET", None) or None

    def is_configured(self) -> bool:
        return bool(self.key_id and self.key_secret)

    def _auth_header(self) -> str:
        if not self.is_configured():
            raise StorageError(
                "Razorpay credentials are not configured on the server.",
                code="RAZORPAY_NOT_CONFIGURED",
                status_code=503,
            )
        token = f"{self.key_id}:{self.key_secret}".encode("utf-8")
        return "Basic " + base64.b64encode(token).decode("ascii")

    def _request(self, method: str, path: str, payload: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        url = f"{RAZORPAY_API_BASE}{path}"
        headers = {
            "Authorization": self._auth_header(),
            "Content-Type": "application/json",
            "User-Agent": "NeuroReader-Payments/1.0",
        }
        data = json.dumps(payload).encode("utf-8") if payload is not None else None
        req = urllib.request.Request(url, data=data, headers=headers, method=method.upper())
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                raw = resp.read().decode("utf-8")
                return json.loads(raw) if raw else {}
        except urllib.error.HTTPError as exc:
            err_body = exc.read().decode("utf-8", errors="ignore")
            logger.error("Razorpay API error %s on %s", exc.code, path)
            raise StorageError(
                f"Payment gateway request failed (HTTP {exc.code}).",
                code="RAZORPAY_API_ERROR",
                status_code=502,
            )
        except Exception as exc:
            logger.error("Razorpay connectivity error: %s", type(exc).__name__)
            raise StorageError(
                "Unable to reach payment gateway.",
                code="RAZORPAY_UNREACHABLE",
                status_code=502,
            )

    def create_order(
        self,
        amount_paise: int,
        currency: str,
        receipt: str,
        notes: Optional[Dict[str, str]] = None,
    ) -> Dict[str, Any]:
        return self._request(
            "POST",
            "/orders",
            {
                "amount": int(amount_paise),
                "currency": currency.upper(),
                "receipt": receipt[:40],
                "notes": notes or {},
            },
        )

    def fetch_payment(self, payment_id: str) -> Dict[str, Any]:
        return self._request("GET", f"/payments/{payment_id}")

    def create_subscription(
        self,
        razorpay_plan_id: str,
        total_count: int = 12,
        notes: Optional[Dict[str, str]] = None,
    ) -> Dict[str, Any]:
        return self._request(
            "POST",
            "/subscriptions",
            {
                "plan_id": razorpay_plan_id,
                "total_count": total_count,
                "customer_notify": 1,
                "notes": notes or {},
            },
        )

    def cancel_subscription(self, subscription_id: str, cancel_at_cycle_end: bool = True) -> Dict[str, Any]:
        return self._request(
            "POST",
            f"/subscriptions/{subscription_id}/cancel",
            {"cancel_at_cycle_end": 1 if cancel_at_cycle_end else 0},
        )

    def verify_payment_signature(
        self,
        razorpay_order_id: str,
        razorpay_payment_id: str,
        razorpay_signature: str,
    ) -> bool:
        """Constant-time HMAC-SHA256 verification of Razorpay Checkout callback."""
        if not self.key_secret or not razorpay_order_id or not razorpay_payment_id or not razorpay_signature:
            return False
        message = f"{razorpay_order_id}|{razorpay_payment_id}".encode("utf-8")
        expected = hmac.new(
            self.key_secret.encode("utf-8"),
            message,
            hashlib.sha256,
        ).hexdigest()
        return hmac.compare_digest(expected, str(razorpay_signature).strip())

    def verify_webhook_signature(self, raw_body: bytes, signature_header: str) -> bool:
        """Constant-time HMAC-SHA256 verification of raw webhook request body."""
        if not self.webhook_secret or not raw_body or not signature_header:
            return False
        expected = hmac.new(
            self.webhook_secret.encode("utf-8"),
            raw_body,
            hashlib.sha256,
        ).hexdigest()
        return hmac.compare_digest(expected, str(signature_header).strip())


razorpay_client = RazorpayClient()
