import uuid

import pytest
from django.db import IntegrityError

from payments.models import (
    AICreditTransaction,
    Order,
    OrderItem,
    Payment,
    PaymentAuditLog,
    PlanFeature,
    Refund,
    StorageTransaction,
    Subscription,
    SubscriptionCycle,
    SubscriptionPlan,
    UserEntitlement,
    WebhookEvent,
)
from payments.services.seed_plans import ensure_default_subscription_plans
from django.utils import timezone


@pytest.mark.django_db
def test_seed_default_plans_profitable_pricing():
    free = ensure_default_subscription_plans()
    assert free.slug == "free"
    assert free.price_paise == 0
    assert free.ai_credits_per_cycle == 50000
    assert SubscriptionPlan.objects.filter(is_active=True).count() == 7

    expected_prices = {
        "starter-monthly": 4900,
        "starter-yearly": 49000,
        "gold-monthly": 24900,
        "gold-yearly": 249000,
        "diamond-monthly": 69900,
        "diamond-yearly": 699000,
    }
    paid = SubscriptionPlan.objects.filter(is_active=True).exclude(slug="free")
    assert paid.count() == 6
    for plan in paid:
        assert plan.price_paise == expected_prices[plan.slug]
        assert plan.currency == "INR"
        assert plan.features.count() == 6

    # Idempotent re-run
    ensure_default_subscription_plans()
    assert SubscriptionPlan.objects.filter(is_active=True).count() == 7


@pytest.mark.django_db
def test_unique_constraints_prevent_duplicates():
    ensure_default_subscription_plans()
    pro = SubscriptionPlan.objects.get(slug="gold-monthly")
    user_uuid = uuid.uuid4()

    order = Order.objects.create(
        user_uuid=user_uuid,
        order_number="NR-TEST-0001",
        total_paise=pro.price_paise,
        subtotal_paise=pro.price_paise,
        razorpay_order_id="order_test_123",
    )
    OrderItem.objects.create(
        order=order,
        plan=pro,
        description=pro.name,
        unit_price_paise=pro.price_paise,
        total_price_paise=pro.price_paise,
    )
    Payment.objects.create(
        user_uuid=user_uuid,
        order=order,
        razorpay_order_id="order_test_123",
        razorpay_payment_id="pay_test_123",
        amount_paise=pro.price_paise,
    )
    sub = Subscription.objects.create(
        user_uuid=user_uuid,
        plan=pro,
        status=Subscription.Status.ACTIVE,
        billing_interval=pro.billing_interval,
    )
    SubscriptionCycle.objects.create(
        subscription=sub,
        cycle_number=1,
        period_start=timezone.now(),
        amount_paise=pro.price_paise,
    )
    ent = UserEntitlement.objects.create(
        user_uuid=user_uuid,
        active_plan=pro,
        active_subscription=sub,
        storage_quota_bytes=pro.storage_quota_bytes,
        ai_credits_balance=pro.ai_credits_per_cycle,
        features={"advanced_ai_tools": True},
        effective_from=timezone.now(),
    )
    assert ent.has_feature("advanced_ai_tools") is True
    assert ent.has_feature("unknown_flag") is False

    AICreditTransaction.objects.create(
        user_uuid=user_uuid,
        entitlement=ent,
        transaction_type=AICreditTransaction.TransactionType.GRANT,
        amount=500,
        balance_after=500,
        idempotency_key="grant-cycle-1",
    )
    StorageTransaction.objects.create(
        user_uuid=user_uuid,
        entitlement=ent,
        transaction_type=StorageTransaction.TransactionType.QUOTA_GRANT,
        quota_bytes_delta=pro.storage_quota_bytes,
        quota_bytes_after=pro.storage_quota_bytes,
        idempotency_key="storage-cycle-1",
    )
    WebhookEvent.objects.create(
        event_id="evt_test_001",
        event_type="payment.captured",
        signature_verified=True,
    )
    PaymentAuditLog.objects.create(
        user_uuid=user_uuid,
        action="TEST_LOG",
        entity_type="Order",
        entity_id=str(order.id),
    )

    with pytest.raises(IntegrityError):
        WebhookEvent.objects.create(
            event_id="evt_test_001",
            event_type="payment.captured",
            signature_verified=True,
        )
