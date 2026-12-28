from rest_framework import serializers

from payments.models import (
    AICreditTransaction,
    Order,
    OrderItem,
    Payment,
    PlanFeature,
    Subscription,
    SubscriptionCycle,
    SubscriptionPlan,
    UserEntitlement,
)


class PlanFeatureSerializer(serializers.ModelSerializer):
    class Meta:
        model = PlanFeature
        fields = ["feature_key", "label", "description", "is_enabled", "limit_value"]


class SubscriptionPlanSerializer(serializers.ModelSerializer):
    features = PlanFeatureSerializer(many=True, read_only=True)
    price_rupees = serializers.FloatField(read_only=True)

    class Meta:
        model = SubscriptionPlan
        fields = [
            "id",
            "name",
            "slug",
            "description",
            "price_paise",
            "price_rupees",
            "currency",
            "billing_interval",
            "storage_quota_bytes",
            "ai_credits_per_cycle",
            "is_active",
            "is_default",
            "sort_order",
            "features",
        ]


class OrderItemSerializer(serializers.ModelSerializer):
    class Meta:
        model = OrderItem
        fields = ["id", "item_type", "item_ref_id", "description", "quantity", "unit_price_paise", "total_price_paise"]


class OrderSerializer(serializers.ModelSerializer):
    items = OrderItemSerializer(many=True, read_only=True)

    class Meta:
        model = Order
        fields = [
            "id",
            "order_number",
            "order_type",
            "status",
            "subtotal_paise",
            "discount_paise",
            "total_paise",
            "currency",
            "razorpay_order_id",
            "metadata",
            "paid_at",
            "created_at",
            "items",
        ]


class CreateOrderRequestSerializer(serializers.Serializer):
    plan_id = serializers.CharField(max_length=128)
    idempotency_key = serializers.CharField(max_length=128, required=False, allow_blank=True, default="")


class VerifyPaymentRequestSerializer(serializers.Serializer):
    razorpay_order_id = serializers.CharField(max_length=128)
    razorpay_payment_id = serializers.CharField(max_length=128)
    razorpay_signature = serializers.CharField(max_length=256)


class PaymentSerializer(serializers.ModelSerializer):
    order_number = serializers.CharField(source="order.order_number", read_only=True)

    class Meta:
        model = Payment
        fields = [
            "id",
            "order",
            "order_number",
            "razorpay_order_id",
            "razorpay_payment_id",
            "razorpay_signature_verified",
            "method",
            "status",
            "amount_paise",
            "currency",
            "captured_at",
            "failure_code",
            "failure_reason",
            "created_at",
        ]


class SubscriptionCycleSerializer(serializers.ModelSerializer):
    class Meta:
        model = SubscriptionCycle
        fields = [
            "id",
            "cycle_number",
            "status",
            "amount_paise",
            "currency",
            "period_start",
            "period_end",
            "entitlements_granted",
            "created_at",
        ]


class SubscriptionSerializer(serializers.ModelSerializer):
    plan = SubscriptionPlanSerializer(read_only=True)
    cycles = SubscriptionCycleSerializer(many=True, read_only=True)

    class Meta:
        model = Subscription
        fields = [
            "id",
            "plan",
            "razorpay_subscription_id",
            "status",
            "billing_interval",
            "started_at",
            "current_period_start",
            "current_period_end",
            "grace_period_end",
            "cancel_at_period_end",
            "cancelled_at",
            "cancellation_reason",
            "created_at",
            "cycles",
        ]


class CreateSubscriptionRequestSerializer(serializers.Serializer):
    plan_id = serializers.CharField(max_length=128)


class CancelSubscriptionRequestSerializer(serializers.Serializer):
    subscription_id = serializers.UUIDField(required=False)
    reason = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")
    cancel_at_period_end = serializers.BooleanField(required=False, default=True)


class UserEntitlementSerializer(serializers.ModelSerializer):
    active_plan = SubscriptionPlanSerializer(read_only=True)

    class Meta:
        model = UserEntitlement
        fields = [
            "user_uuid",
            "active_plan",
            "active_subscription",
            "storage_quota_bytes",
            "ai_credits_balance",
            "features",
            "status",
            "effective_from",
            "effective_until",
            "updated_at",
        ]


class AICreditTransactionSerializer(serializers.ModelSerializer):
    class Meta:
        model = AICreditTransaction
        fields = [
            "id",
            "transaction_type",
            "amount",
            "balance_after",
            "reference_type",
            "reference_id",
            "note",
            "created_at",
        ]


class ConsumeCreditsRequestSerializer(serializers.Serializer):
    user_uuid = serializers.UUIDField(required=False)
    amount = serializers.IntegerField(min_value=1, max_value=10000)
    reference_type = serializers.CharField(max_length=64, required=False, default="ai_action")
    reference_id = serializers.CharField(max_length=128, required=False, allow_blank=True, default="")
    idempotency_key = serializers.CharField(max_length=160)
    note = serializers.CharField(max_length=255, required=False, allow_blank=True, default="")
