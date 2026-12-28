import logging
from typing import Tuple

from django.db import transaction

from payments.models import Order, Payment, PaymentAuditLog, Subscription, SubscriptionPlan, UserEntitlement
from payments.services.entitlement_service import activate_entitlements_for_payment
from payments.services.razorpay_client import razorpay_client
from storage.exceptions import StorageError

logger = logging.getLogger(__name__)


def verify_and_activate_payment(
    *,
    user_uuid,
    razorpay_order_id: str,
    razorpay_payment_id: str,
    razorpay_signature: str,
    request_id: str = "",
) -> Tuple[Payment, UserEntitlement, Subscription]:
    """
    Server-side verification flow (never trusts frontend payment status or amount):
      1. Confirms order exists & belongs to authenticated user
      2. Verifies HMAC-SHA256 signature using constant-time compare
      3. Fetches actual payment from Razorpay to verify status == 'captured', amount, and currency
      4. Persists Payment as CAPTURED and atomically activates entitlements (idempotent)
    """
    order = (
        Order.objects.prefetch_related("items__plan")
        .filter(razorpay_order_id=razorpay_order_id, user_uuid=user_uuid)
        .first()
    )
    if not order:
        raise StorageError("Order not found.", code="ORDER_NOT_FOUND", status_code=404)

    if not razorpay_client.verify_payment_signature(
        razorpay_order_id=razorpay_order_id,
        razorpay_payment_id=razorpay_payment_id,
        razorpay_signature=razorpay_signature,
    ):
        PaymentAuditLog.objects.create(
            user_uuid=user_uuid,
            actor_uuid=user_uuid,
            action="PAYMENT_SIGNATURE_FAILED",
            entity_type="Order",
            entity_id=str(order.id),
            request_id=request_id,
            metadata={"razorpay_order_id": razorpay_order_id},
        )
        raise StorageError("Invalid payment signature.", code="INVALID_SIGNATURE", status_code=400)

    # Confirm actual payment status, amount & currency directly with Razorpay API
    rzp_payment = razorpay_client.fetch_payment(razorpay_payment_id)
    if rzp_payment.get("order_id") != razorpay_order_id:
        raise StorageError("Payment does not match the requested order.", code="ORDER_MISMATCH", status_code=400)
    if int(rzp_payment.get("amount", -1)) != int(order.total_paise):
        raise StorageError("Payment amount mismatch.", code="AMOUNT_MISMATCH", status_code=400)
    if str(rzp_payment.get("currency", "")).upper() != order.currency.upper():
        raise StorageError("Payment currency mismatch.", code="CURRENCY_MISMATCH", status_code=400)
    if rzp_payment.get("status") != "captured":
        raise StorageError(
            f"Payment is not captured yet (status: {rzp_payment.get('status')}).",
            code="PAYMENT_NOT_CAPTURED",
            status_code=409,
        )

    with transaction.atomic():
        payment, _ = Payment.objects.update_or_create(
            razorpay_payment_id=razorpay_payment_id,
            defaults={
                "user_uuid": user_uuid,
                "order": order,
                "razorpay_order_id": razorpay_order_id,
                "razorpay_signature_verified": True,
                "method": str(rzp_payment.get("method") or ""),
                "amount_paise": int(rzp_payment["amount"]),
                "currency": str(rzp_payment["currency"]).upper(),
                "status": Payment.Status.CAPTURED,
                "metadata": {
                    "email": rzp_payment.get("email") or "",
                    "bank": rzp_payment.get("bank") or "",
                    "wallet": rzp_payment.get("wallet") or "",
                },
            },
        )

    first_item = order.items.select_related("plan").first()
    plan = first_item.plan if first_item and first_item.plan else None
    if not plan:
        plan_slug = order.metadata.get("plan_slug")
        plan = SubscriptionPlan.objects.filter(slug=plan_slug).first()
    if not plan:
        raise StorageError("Associated plan could not be found.", code="PLAN_NOT_FOUND", status_code=400)

    entitlement, subscription = activate_entitlements_for_payment(
        payment=payment,
        plan=plan,
        source="verify_callback",
        request_id=request_id,
    )
    return payment, entitlement, subscription
