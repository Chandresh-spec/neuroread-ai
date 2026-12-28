from typing import Optional
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from payments.models import PaymentAuditLog, Subscription, SubscriptionPlan
from payments.services.cache_service import invalidate_entitlement_cache
from payments.services.razorpay_client import razorpay_client
from payments.services.seed_plans import ensure_default_subscription_plans
from storage.exceptions import StorageError


def get_current_subscription(user_uuid) -> Optional[Subscription]:
    return (
        Subscription.objects.select_related("plan")
        .filter(
            user_uuid=user_uuid,
            status__in=[
                Subscription.Status.ACTIVE,
                Subscription.Status.GRACE_PERIOD,
                Subscription.Status.PAST_DUE,
            ],
        )
        .order_by("-created_at")
        .first()
    )


def create_recurring_subscription(*, user_uuid, plan_id_or_slug: str, request_id: str = "") -> Subscription:
    ensure_default_subscription_plans()
    plan = SubscriptionPlan.objects.filter(slug=str(plan_id_or_slug), is_active=True).first()
    if not plan:
        import uuid
        try:
            plan = SubscriptionPlan.objects.filter(id=uuid.UUID(str(plan_id_or_slug)), is_active=True).first()
        except (ValueError, TypeError):
            plan = None
    if not plan:
        raise StorageError("Subscription plan not found.", code="PLAN_NOT_FOUND", status_code=404)
    if not plan.razorpay_plan_id:
        raise StorageError(
            "This plan does not have a Razorpay recurring plan ID configured yet. Use one-time checkout order (/api/v1/orders/) for testing.",
            code="RAZORPAY_PLAN_MISSING",
            status_code=400,
        )

    rzp_sub = razorpay_client.create_subscription(
        razorpay_plan_id=plan.razorpay_plan_id,
        total_count=12 if plan.billing_interval == SubscriptionPlan.BillingInterval.MONTHLY else 5,
        notes={"user_uuid": str(user_uuid), "plan_slug": plan.slug},
    )
    rzp_sub_id = rzp_sub.get("id")
    if not rzp_sub_id:
        raise StorageError("Gateway did not return a subscription ID.", code="RAZORPAY_INVALID_RESPONSE", status_code=502)

    sub = Subscription.objects.create(
        user_uuid=user_uuid,
        plan=plan,
        razorpay_subscription_id=rzp_sub_id,
        status=Subscription.Status.PENDING,
        billing_interval=plan.billing_interval,
    )
    PaymentAuditLog.objects.create(
        user_uuid=user_uuid,
        actor_uuid=user_uuid,
        action="SUBSCRIPTION_CREATED",
        entity_type="Subscription",
        entity_id=str(sub.id),
        request_id=request_id,
        metadata={"razorpay_subscription_id": rzp_sub_id, "plan_slug": plan.slug},
    )
    return sub


def cancel_user_subscription(
    *,
    user_uuid,
    subscription_id: Optional[str] = None,
    reason: str = "",
    cancel_at_period_end: bool = True,
    request_id: str = "",
) -> Subscription:
    with transaction.atomic():
        qs = Subscription.objects.select_for_update().filter(user_uuid=user_uuid)
        sub = qs.filter(id=subscription_id).first() if subscription_id else qs.filter(
            status__in=[Subscription.Status.ACTIVE, Subscription.Status.GRACE_PERIOD, Subscription.Status.PAST_DUE]
        ).order_by("-created_at").first()

        if not sub:
            raise StorageError("Active subscription not found.", code="SUBSCRIPTION_NOT_FOUND", status_code=404)

        if sub.razorpay_subscription_id:
            razorpay_client.cancel_subscription(
                sub.razorpay_subscription_id,
                cancel_at_cycle_end=cancel_at_period_end,
            )

        now = timezone.now()
        sub.cancel_at_period_end = cancel_at_period_end
        sub.cancelled_at = now
        sub.cancellation_reason = (reason or "")[:500]
        if not cancel_at_period_end:
            sub.status = Subscription.Status.CANCELLED
        sub.save(update_fields=["cancel_at_period_end", "cancelled_at", "cancellation_reason", "status", "updated_at"])

        PaymentAuditLog.objects.create(
            user_uuid=user_uuid,
            actor_uuid=user_uuid,
            action="SUBSCRIPTION_CANCELLED",
            entity_type="Subscription",
            entity_id=str(sub.id),
            request_id=request_id,
            metadata={"cancel_at_period_end": cancel_at_period_end},
        )
        transaction.on_commit(lambda: invalidate_entitlement_cache(user_uuid))
        return sub


def mark_subscription_grace_period(sub: Subscription) -> None:
    grace_days = int(getattr(settings, "PAYMENTS_GRACE_PERIOD_DAYS", 3))
    now = timezone.now()
    sub.status = Subscription.Status.GRACE_PERIOD
    sub.grace_period_end = now + timedelta(days=grace_days)
    sub.save(update_fields=["status", "grace_period_end", "updated_at"])
    invalidate_entitlement_cache(sub.user_uuid)
