import uuid
from typing import Optional

from django.db import transaction

from payments.models import Order, OrderItem, PaymentAuditLog, SubscriptionPlan
from payments.services.razorpay_client import razorpay_client
from payments.services.seed_plans import ensure_default_subscription_plans
from storage.exceptions import StorageError


def _generate_order_number() -> str:
    return f"NR-{uuid.uuid4().hex[:12].upper()}"


def create_order_for_plan(
    *,
    user_uuid: uuid.UUID,
    plan_id_or_slug: str,
    idempotency_key: Optional[str] = None,
    request_id: str = "",
) -> Order:
    """Create a pending server-side Order using authoritative DB pricing + Razorpay Order API."""
    ensure_default_subscription_plans()

    if idempotency_key:
        existing = Order.objects.prefetch_related("items").filter(
            idempotency_key=idempotency_key,
            user_uuid=user_uuid,
        ).first()
        if existing:
            return existing

    plan = None
    try:
        parsed_uuid = uuid.UUID(str(plan_id_or_slug))
        plan = SubscriptionPlan.objects.filter(id=parsed_uuid, is_active=True).first()
    except (ValueError, TypeError):
        plan = SubscriptionPlan.objects.filter(slug=str(plan_id_or_slug), is_active=True).first()

    if not plan:
        raise StorageError("Selected subscription plan not found.", code="PLAN_NOT_FOUND", status_code=404)
    if plan.price_paise <= 0:
        raise StorageError(
            "Free plan does not require a paid order.",
            code="FREE_PLAN_NO_ORDER",
            status_code=400,
        )

    order_number = _generate_order_number()
    # Create Razorpay order using server-side authoritative price from PostgreSQL
    rzp_order = razorpay_client.create_order(
        amount_paise=plan.price_paise,
        currency=plan.currency,
        receipt=order_number,
        notes={
            "order_number": order_number,
            "user_uuid": str(user_uuid),
            "plan_slug": plan.slug,
        },
    )
    rzp_order_id = rzp_order.get("id")
    if not rzp_order_id:
        raise StorageError("Payment gateway did not return an order ID.", code="RAZORPAY_INVALID_RESPONSE", status_code=502)

    with transaction.atomic():
        order = Order.objects.create(
            user_uuid=user_uuid,
            order_number=order_number,
            order_type=Order.OrderType.SUBSCRIPTION,
            status=Order.Status.PENDING,
            subtotal_paise=plan.price_paise,
            discount_paise=0,
            total_paise=plan.price_paise,
            currency=plan.currency,
            razorpay_order_id=rzp_order_id,
            idempotency_key=idempotency_key or None,
            metadata={"plan_id": str(plan.id), "plan_slug": plan.slug},
        )
        OrderItem.objects.create(
            order=order,
            plan=plan,
            item_type="PLAN",
            item_ref_id=str(plan.id),
            description=plan.name,
            quantity=1,
            unit_price_paise=plan.price_paise,
            total_price_paise=plan.price_paise,
        )
        PaymentAuditLog.objects.create(
            user_uuid=user_uuid,
            actor_uuid=user_uuid,
            action="ORDER_CREATED",
            entity_type="Order",
            entity_id=str(order.id),
            request_id=request_id,
            metadata={
                "order_number": order.order_number,
                "razorpay_order_id": rzp_order_id,
                "plan_slug": plan.slug,
                "amount_paise": order.total_paise,
            },
        )
        return order
