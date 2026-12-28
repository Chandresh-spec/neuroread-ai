import json
import logging

from django.db import IntegrityError, transaction
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from payments.models import (
    Order,
    Payment,
    PaymentAuditLog,
    Subscription,
    SubscriptionPlan,
    WebhookEvent,
)
from payments.services.cache_service import invalidate_entitlement_cache
from payments.services.entitlement_service import activate_entitlements_for_payment
from payments.services.razorpay_client import razorpay_client
from payments.services.subscription_service import mark_subscription_grace_period

logger = logging.getLogger(__name__)


class RazorpayWebhookView(APIView):
    """
    Idempotent Razorpay webhook receiver:
      POST /api/v1/webhooks/razorpay/
    Verifies raw-body HMAC-SHA256 signature and prevents duplicate event processing.
    """

    permission_classes = [AllowAny]
    authentication_classes = []

    def post(self, request):
        raw_body = request.body
        signature = request.headers.get("X-Razorpay-Signature", "")
        if not razorpay_client.verify_webhook_signature(raw_body, signature):
            logger.warning("Rejected Razorpay webhook with invalid signature.")
            return Response({"error": "Invalid webhook signature."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            payload = json.loads(raw_body.decode("utf-8"))
        except Exception:
            return Response({"error": "Invalid JSON payload."}, status=status.HTTP_400_BAD_REQUEST)

        event_type = str(payload.get("event") or "")
        event_id = (
            request.headers.get("X-Razorpay-Event-Id")
            or f"{event_type}:{payload.get('created_at', '')}:{hash(raw_body)}"
        )

        # Duplicate-event guard
        try:
            event_record, created = WebhookEvent.objects.get_or_create(
                event_id=event_id,
                defaults={
                    "provider": "razorpay",
                    "event_type": event_type,
                    "signature_verified": True,
                    "status": WebhookEvent.Status.PROCESSING,
                    "payload": payload,
                    "attempts": 1,
                },
            )
        except IntegrityError:
            return Response({"status": "duplicate_ignored"}, status=status.HTTP_200_OK)

        if not created and event_record.status == WebhookEvent.Status.PROCESSED:
            return Response({"status": "already_processed"}, status=status.HTTP_200_OK)

        try:
            self._dispatch(event_type, payload)
            event_record.status = WebhookEvent.Status.PROCESSED
            event_record.processed_at = timezone.now()
            event_record.error_message = ""
            event_record.save(update_fields=["status", "processed_at", "error_message", "updated_at"])
        except Exception as exc:
            logger.exception("Webhook processing failed for event=%s", event_type)
            event_record.status = WebhookEvent.Status.FAILED
            event_record.error_message = str(exc)[:1000]
            event_record.attempts += 1
            event_record.save(update_fields=["status", "error_message", "attempts", "updated_at"])
            return Response({"error": "Webhook processing error."}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

        return Response({"status": "ok", "event": event_type}, status=status.HTTP_200_OK)

    def _dispatch(self, event_type: str, payload: dict) -> None:
        entity_payment = (payload.get("payload") or {}).get("payment", {}).get("entity") or {}
        entity_sub = (payload.get("payload") or {}).get("subscription", {}).get("entity") or {}

        if event_type == "payment.captured":
            rzp_order_id = entity_payment.get("order_id")
            rzp_payment_id = entity_payment.get("id")
            if not rzp_order_id or not rzp_payment_id:
                return
            order = Order.objects.prefetch_related("items__plan").filter(razorpay_order_id=rzp_order_id).first()
            if not order:
                return
            with transaction.atomic():
                payment, _ = Payment.objects.update_or_create(
                    razorpay_payment_id=rzp_payment_id,
                    defaults={
                        "user_uuid": order.user_uuid,
                        "order": order,
                        "razorpay_order_id": rzp_order_id,
                        "razorpay_signature_verified": True,
                        "method": str(entity_payment.get("method") or ""),
                        "amount_paise": int(entity_payment.get("amount") or order.total_paise),
                        "currency": str(entity_payment.get("currency") or order.currency).upper(),
                        "status": Payment.Status.CAPTURED,
                    },
                )
            if order.order_type == Order.OrderType.BOOK_PURCHASE:
                from payments.services.book_order_service import grant_book_access_for_order
                grant_book_access_for_order(order, payment)
                return

            item = order.items.select_related("plan").first()
            plan = item.plan if item and item.plan else SubscriptionPlan.objects.filter(
                slug=order.metadata.get("plan_slug")
            ).first()
            if plan:
                activate_entitlements_for_payment(payment=payment, plan=plan, source="webhook")

        elif event_type == "payment.failed":
            rzp_order_id = entity_payment.get("order_id")
            rzp_payment_id = entity_payment.get("id")
            order = Order.objects.filter(razorpay_order_id=rzp_order_id).first() if rzp_order_id else None
            if order:
                Payment.objects.update_or_create(
                    razorpay_payment_id=rzp_payment_id or f"failed-{rzp_order_id}",
                    defaults={
                        "user_uuid": order.user_uuid,
                        "order": order,
                        "razorpay_order_id": rzp_order_id,
                        "status": Payment.Status.FAILED,
                        "amount_paise": int(entity_payment.get("amount") or order.total_paise),
                        "currency": str(entity_payment.get("currency") or order.currency).upper(),
                        "failure_code": str(entity_payment.get("error_code") or ""),
                        "failure_reason": str(entity_payment.get("error_description") or ""),
                    },
                )
                if order.status == Order.Status.PENDING:
                    order.status = Order.Status.FAILED
                    order.save(update_fields=["status", "updated_at"])

        elif event_type in ("subscription.activated", "subscription.charged"):
            rzp_sub_id = entity_sub.get("id")
            sub = Subscription.objects.select_related("plan").filter(razorpay_subscription_id=rzp_sub_id).first()
            if sub:
                sub.status = Subscription.Status.ACTIVE
                sub.started_at = sub.started_at or timezone.now()
                sub.save(update_fields=["status", "started_at", "updated_at"])
                invalidate_entitlement_cache(sub.user_uuid)
                PaymentAuditLog.objects.create(
                    user_uuid=sub.user_uuid,
                    action=f"WEBHOOK_{event_type.upper().replace('.', '_')}",
                    entity_type="Subscription",
                    entity_id=str(sub.id),
                )

        elif event_type == "subscription.cancelled":
            rzp_sub_id = entity_sub.get("id")
            sub = Subscription.objects.filter(razorpay_subscription_id=rzp_sub_id).first()
            if sub:
                sub.status = Subscription.Status.CANCELLED
                sub.cancelled_at = timezone.now()
                sub.save(update_fields=["status", "cancelled_at", "updated_at"])
                invalidate_entitlement_cache(sub.user_uuid)

        elif event_type == "subscription.halted":
            rzp_sub_id = entity_sub.get("id")
            sub = Subscription.objects.filter(razorpay_subscription_id=rzp_sub_id).first()
            if sub:
                mark_subscription_grace_period(sub)
