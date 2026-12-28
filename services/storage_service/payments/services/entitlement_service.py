import logging
from datetime import timedelta
from typing import Dict, Tuple

from django.db import transaction
from django.db.models import F
from django.utils import timezone

from payments.models import (
    AICreditTransaction,
    Order,
    Payment,
    PaymentAuditLog,
    StorageTransaction,
    Subscription,
    SubscriptionCycle,
    SubscriptionPlan,
    UserEntitlement,
)
from payments.services.cache_service import (
    get_free_daily_ai_count,
    increment_free_daily_ai_count,
    invalidate_entitlement_cache,
)

FREE_DAILY_AI_REQUEST_LIMIT = 3
from payments.services.seed_plans import ensure_default_subscription_plans
from storage.exceptions import StorageError
from storage.services.quota_service import get_or_create_storage_account

logger = logging.getLogger(__name__)


def _build_features_map(plan: SubscriptionPlan) -> Dict[str, dict]:
    return {
        feat.feature_key: {
            "enabled": bool(feat.is_enabled),
            "label": feat.label,
            "limit": feat.limit_value,
        }
        for feat in plan.features.all()
    }


def _period_end_for_plan(plan: SubscriptionPlan, start):
    if plan.billing_interval == SubscriptionPlan.BillingInterval.YEARLY:
        return start + timedelta(days=365)
    if plan.billing_interval == SubscriptionPlan.BillingInterval.MONTHLY:
        return start + timedelta(days=30)
    return None


def get_or_create_entitlement(user_uuid) -> UserEntitlement:
    existing = (
        UserEntitlement.objects.select_related("active_plan", "active_subscription")
        .filter(user_uuid=user_uuid)
        .first()
    )
    if existing:
        return existing

    with transaction.atomic():
        free_plan = ensure_default_subscription_plans()
        ent, created = UserEntitlement.objects.get_or_create(
            user_uuid=user_uuid,
            defaults={
                "active_plan": free_plan,
                "storage_quota_bytes": free_plan.storage_quota_bytes,
                "ai_credits_balance": free_plan.ai_credits_per_cycle,
                "features": _build_features_map(free_plan),
                "status": UserEntitlement.Status.ACTIVE,
                "effective_from": timezone.now(),
                "effective_until": None,
            },
        )
        if created and free_plan.ai_credits_per_cycle > 0:
            AICreditTransaction.objects.create(
                user_uuid=user_uuid,
                entitlement=ent,
                transaction_type=AICreditTransaction.TransactionType.GRANT,
                amount=free_plan.ai_credits_per_cycle,
                balance_after=free_plan.ai_credits_per_cycle,
                reference_type="free_plan_init",
                reference_id=str(free_plan.id),
                idempotency_key=f"init-free-credits:{user_uuid}",
                note="Initial free plan AI credits",
            )
        return ent


def activate_entitlements_for_payment(
    *,
    payment: Payment,
    plan: SubscriptionPlan,
    source: str = "verify_callback",
    request_id: str = "",
) -> Tuple[UserEntitlement, Subscription]:
    """
    Atomically & idempotently activates a captured payment:
      1. Marks Order PAID & Payment CAPTURED (if not already)
      2. Activates Subscription & SubscriptionCycle (unique guard prevents double-grant!)
      3. Updates UserEntitlement (storage quota, AI credits, feature permissions)
      4. Syncs existing storage.StorageAccount.total_bytes
      5. Writes immutable AICreditTransaction, StorageTransaction & PaymentAuditLog
      6. Invalidates Redis cache on commit
    """
    now = timezone.now()
    with transaction.atomic():
        order = Order.objects.select_for_update().get(id=payment.order_id)
        locked_payment = Payment.objects.select_for_update().get(id=payment.id)
        user_uuid = order.user_uuid

        # Lock or create user entitlement
        ent = (
            UserEntitlement.objects.select_for_update()
            .filter(user_uuid=user_uuid)
            .first()
        )
        if not ent:
            get_or_create_entitlement(user_uuid)
            ent = UserEntitlement.objects.select_for_update().get(user_uuid=user_uuid)

        # Idempotency check: has this payment already granted a cycle?
        existing_cycle = SubscriptionCycle.objects.filter(
            payment=locked_payment,
            entitlements_granted=True,
        ).select_related("subscription").first()
        if existing_cycle:
            return ent, existing_cycle.subscription

        period_start = now
        period_end = _period_end_for_plan(plan, period_start)

        # Mark Order & Payment authoritative states
        if order.status != Order.Status.PAID:
            order.status = Order.Status.PAID
            order.paid_at = order.paid_at or now
            order.save(update_fields=["status", "paid_at", "updated_at"])

        if locked_payment.status != Payment.Status.CAPTURED:
            locked_payment.status = Payment.Status.CAPTURED
            locked_payment.captured_at = locked_payment.captured_at or now
            locked_payment.save(update_fields=["status", "captured_at", "updated_at"])

        # Cancel any prior active subscription for clean single-active-plan semantics
        Subscription.objects.filter(
            user_uuid=user_uuid,
            status=Subscription.Status.ACTIVE,
        ).exclude(
            razorpay_subscription_id=order.metadata.get("razorpay_subscription_id")
            if order.metadata.get("razorpay_subscription_id")
            else None
        ).update(status=Subscription.Status.EXPIRED, updated_at=now)

        sub = Subscription.objects.create(
            user_uuid=user_uuid,
            plan=plan,
            razorpay_subscription_id=order.metadata.get("razorpay_subscription_id") or None,
            status=Subscription.Status.ACTIVE,
            billing_interval=plan.billing_interval,
            started_at=period_start,
            current_period_start=period_start,
            current_period_end=period_end,
        )

        cycle = SubscriptionCycle.objects.create(
            subscription=sub,
            payment=locked_payment,
            cycle_number=1,
            status=SubscriptionCycle.Status.PAID,
            amount_paise=locked_payment.amount_paise,
            currency=locked_payment.currency,
            period_start=period_start,
            period_end=period_end,
            entitlements_granted=True,
        )

        # Compute storage delta & credit grant
        old_quota = ent.storage_quota_bytes
        new_quota = plan.storage_quota_bytes
        quota_delta = new_quota - old_quota

        credits_to_grant = int(plan.ai_credits_per_cycle)
        new_credits_balance = ent.ai_credits_balance + credits_to_grant

        ent.active_plan = plan
        ent.active_subscription = sub
        ent.storage_quota_bytes = new_quota
        ent.ai_credits_balance = new_credits_balance
        ent.features = _build_features_map(plan)
        ent.status = UserEntitlement.Status.ACTIVE
        ent.effective_from = period_start
        ent.effective_until = period_end
        ent.save()

        # Sync existing StorageAccount.total_bytes so upload quotas immediately reflect the paid plan
        storage_account = get_or_create_storage_account(user_uuid)
        storage_account.total_bytes = max(storage_account.used_bytes, new_quota)
        storage_account.save(update_fields=["total_bytes", "updated_at"])

        # Immutable AI credit ledger entry (idempotency-protected by payment ID)
        if credits_to_grant > 0:
            AICreditTransaction.objects.get_or_create(
                idempotency_key=f"grant:payment:{locked_payment.id}",
                defaults={
                    "user_uuid": user_uuid,
                    "entitlement": ent,
                    "transaction_type": AICreditTransaction.TransactionType.GRANT,
                    "amount": credits_to_grant,
                    "balance_after": new_credits_balance,
                    "reference_type": "payment",
                    "reference_id": str(locked_payment.id),
                    "note": f"Granted with {plan.name}",
                },
            )

        # Immutable storage ledger entry
        StorageTransaction.objects.get_or_create(
            idempotency_key=f"storage:payment:{locked_payment.id}",
            defaults={
                "user_uuid": user_uuid,
                "entitlement": ent,
                "transaction_type": (
                    StorageTransaction.TransactionType.QUOTA_UPGRADE
                    if quota_delta >= 0
                    else StorageTransaction.TransactionType.QUOTA_DOWNGRADE
                ),
                "quota_bytes_delta": quota_delta,
                "quota_bytes_after": new_quota,
                "reference_type": "payment",
                "reference_id": str(locked_payment.id),
                "note": f"Synced quota to {plan.name}",
            },
        )

        PaymentAuditLog.objects.create(
            user_uuid=user_uuid,
            action="ENTITLEMENTS_ACTIVATED",
            entity_type="SubscriptionCycle",
            entity_id=str(cycle.id),
            request_id=request_id,
            metadata={
                "plan_slug": plan.slug,
                "source": source,
                "payment_id": str(locked_payment.id),
                "credits_granted": credits_to_grant,
                "storage_quota_bytes": new_quota,
            },
        )

        transaction.on_commit(lambda: invalidate_entitlement_cache(user_uuid))
        return ent, sub


def consume_ai_credits(
    *,
    user_uuid,
    amount: int,
    reference_type: str = "ai_action",
    reference_id: str = "",
    idempotency_key: str,
    note: str = "",
) -> AICreditTransaction:
    """Atomically & idempotently deduct AI credits from a user's wallet."""
    if amount <= 0:
        raise StorageError("Credit amount must be positive.", code="INVALID_AMOUNT", status_code=400)

    with transaction.atomic():
        existing_tx = AICreditTransaction.objects.filter(idempotency_key=idempotency_key).first()
        if existing_tx:
            return existing_tx

        get_or_create_entitlement(user_uuid)
        ent = UserEntitlement.objects.select_for_update().select_related("active_plan").get(user_uuid=user_uuid)

        # Enforce 3 AI requests per day limit on Free plan (upgrades immediately unlock full quota)
        if ent.active_plan and ent.active_plan.slug == "free":
            today_iso = timezone.now().date().isoformat()
            used_today = get_free_daily_ai_count(user_uuid, today_iso)
            if used_today >= FREE_DAILY_AI_REQUEST_LIMIT:
                raise StorageError(
                    "You have used your 3 free AI requests for today. Upgrade your plan to continue.",
                    code="DAILY_AI_LIMIT_REACHED",
                    status_code=402,
                )

        if ent.ai_credits_balance < amount:
            raise StorageError(
                "Insufficient AI credits. Please upgrade your plan to continue.",
                code="INSUFFICIENT_CREDITS",
                status_code=402,
            )

        ent.ai_credits_balance = F("ai_credits_balance") - amount
        ent.save(update_fields=["ai_credits_balance", "updated_at"])
        ent.refresh_from_db(fields=["ai_credits_balance"])

        if ent.active_plan and ent.active_plan.slug == "free":
            today_iso = timezone.now().date().isoformat()
            transaction.on_commit(lambda: increment_free_daily_ai_count(user_uuid, today_iso))

        tx = AICreditTransaction.objects.create(
            user_uuid=user_uuid,
            entitlement=ent,
            transaction_type=AICreditTransaction.TransactionType.CONSUME,
            amount=-amount,
            balance_after=ent.ai_credits_balance,
            reference_type=reference_type,
            reference_id=reference_id,
            idempotency_key=idempotency_key,
            note=note[:255],
        )
        transaction.on_commit(lambda: invalidate_entitlement_cache(user_uuid))
        return tx
