import uuid
from django.db import models
from django.db.models import Q


class SubscriptionPlan(models.Model):
    """Configurable subscription plans stored in PostgreSQL (never trust frontend pricing)."""

    class BillingInterval(models.TextChoices):
        MONTHLY = "MONTHLY", "Monthly"
        YEARLY = "YEARLY", "Yearly"
        FOREVER = "FOREVER", "Forever"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=100)
    slug = models.SlugField(max_length=100, unique=True)
    description = models.TextField(blank=True, default="")
    price_paise = models.PositiveIntegerField(default=0)
    currency = models.CharField(max_length=3, default="INR")
    billing_interval = models.CharField(
        max_length=20,
        choices=BillingInterval.choices,
        default=BillingInterval.MONTHLY,
    )
    storage_quota_bytes = models.BigIntegerField()
    ai_credits_per_cycle = models.PositiveIntegerField(default=0)
    razorpay_plan_id = models.CharField(max_length=128, blank=True, null=True, unique=True)
    is_active = models.BooleanField(default=True, db_index=True)
    is_default = models.BooleanField(default=False)
    sort_order = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "payments_subscription_plans"
        ordering = ["sort_order", "price_paise"]
        constraints = [
            models.CheckConstraint(
                condition=Q(storage_quota_bytes__gt=0),
                name="payments_plan_quota_positive",
            ),
            models.CheckConstraint(
                condition=Q(price_paise__gte=0),
                name="payments_plan_price_non_negative",
            ),
        ]

    @property
    def price_rupees(self) -> float:
        return round(self.price_paise / 100.0, 2)

    def __str__(self) -> str:
        return f"{self.name} ({self.billing_interval}) — {self.currency} {self.price_rupees:.2f}"


class PlanFeature(models.Model):
    """Granular feature flags and numeric limits attached to a SubscriptionPlan."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    plan = models.ForeignKey(
        SubscriptionPlan,
        on_delete=models.CASCADE,
        related_name="features",
    )
    feature_key = models.CharField(max_length=100, db_index=True)
    label = models.CharField(max_length=160)
    description = models.TextField(blank=True, default="")
    is_enabled = models.BooleanField(default=True)
    limit_value = models.IntegerField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "payments_plan_features"
        ordering = ["feature_key"]
        constraints = [
            models.UniqueConstraint(
                fields=["plan", "feature_key"],
                name="payments_unique_plan_feature",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.plan.slug}:{self.feature_key} ({'on' if self.is_enabled else 'off'})"


class Order(models.Model):
    """Authoritative server-side order created before opening Razorpay Checkout."""

    class OrderType(models.TextChoices):
        SUBSCRIPTION = "SUBSCRIPTION", "Subscription"
        ONE_TIME = "ONE_TIME", "One-Time Purchase"
        CREDIT_TOPUP = "CREDIT_TOPUP", "AI Credit Top-Up"
        BOOK_PURCHASE = "BOOK_PURCHASE", "Book Purchase"

    class Status(models.TextChoices):
        PENDING = "PENDING", "Pending"
        PAID = "PAID", "Paid"
        FAILED = "FAILED", "Failed"
        CANCELLED = "CANCELLED", "Cancelled"
        REFUNDED = "REFUNDED", "Refunded"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user_uuid = models.UUIDField(db_index=True)
    order_number = models.CharField(max_length=64, unique=True)
    order_type = models.CharField(
        max_length=24,
        choices=OrderType.choices,
        default=OrderType.SUBSCRIPTION,
    )
    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.PENDING,
        db_index=True,
    )
    subtotal_paise = models.PositiveIntegerField(default=0)
    discount_paise = models.PositiveIntegerField(default=0)
    total_paise = models.PositiveIntegerField(default=0)
    currency = models.CharField(max_length=3, default="INR")
    razorpay_order_id = models.CharField(max_length=128, unique=True, null=True, blank=True, db_index=True)
    idempotency_key = models.CharField(max_length=128, unique=True, null=True, blank=True)
    metadata = models.JSONField(default=dict, blank=True)
    paid_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "payments_orders"
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["user_uuid", "status"]),
            models.Index(fields=["user_uuid", "-created_at"]),
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(total_paise__gte=0),
                name="payments_order_total_non_negative",
            ),
        ]

    def __str__(self) -> str:
        return f"Order({self.order_number} · {self.status} · {self.currency} {self.total_paise / 100:.2f})"


class OrderItem(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name="items")
    plan = models.ForeignKey(
        SubscriptionPlan,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="order_items",
    )
    item_type = models.CharField(max_length=32, default="PLAN")
    item_ref_id = models.CharField(max_length=128, blank=True, default="")
    description = models.CharField(max_length=255)
    quantity = models.PositiveIntegerField(default=1)
    unit_price_paise = models.PositiveIntegerField(default=0)
    total_price_paise = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "payments_order_items"
        ordering = ["created_at"]

    def __str__(self) -> str:
        return f"{self.description} x{self.quantity}"


class Payment(models.Model):
    """Represents a single Razorpay payment attempt linked to an Order."""

    class Status(models.TextChoices):
        CREATED = "CREATED", "Created"
        AUTHORIZED = "AUTHORIZED", "Authorized"
        CAPTURED = "CAPTURED", "Captured"
        FAILED = "FAILED", "Failed"
        REFUNDED = "REFUNDED", "Refunded"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user_uuid = models.UUIDField(db_index=True)
    order = models.ForeignKey(Order, on_delete=models.PROTECT, related_name="payments")
    razorpay_order_id = models.CharField(max_length=128, db_index=True)
    razorpay_payment_id = models.CharField(max_length=128, unique=True, null=True, blank=True, db_index=True)
    razorpay_signature_verified = models.BooleanField(default=False)
    method = models.CharField(max_length=64, blank=True, default="")
    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.CREATED,
        db_index=True,
    )
    amount_paise = models.PositiveIntegerField(default=0)
    currency = models.CharField(max_length=3, default="INR")
    captured_at = models.DateTimeField(null=True, blank=True)
    failure_code = models.CharField(max_length=100, blank=True, default="")
    failure_reason = models.TextField(blank=True, default="")
    metadata = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "payments_payments"
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["user_uuid", "status"]),
            models.Index(fields=["order", "status"]),
        ]

    def __str__(self) -> str:
        return f"Payment({self.razorpay_payment_id or self.id} · {self.status})"


class Subscription(models.Model):
    """User subscription lifecycle record backed by Razorpay Subscriptions."""

    class Status(models.TextChoices):
        PENDING = "PENDING", "Pending"
        ACTIVE = "ACTIVE", "Active"
        PAST_DUE = "PAST_DUE", "Past Due"
        GRACE_PERIOD = "GRACE_PERIOD", "Grace Period"
        HALTED = "HALTED", "Halted"
        CANCELLED = "CANCELLED", "Cancelled"
        EXPIRED = "EXPIRED", "Expired"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user_uuid = models.UUIDField(db_index=True)
    plan = models.ForeignKey(
        SubscriptionPlan,
        on_delete=models.PROTECT,
        related_name="subscriptions",
    )
    razorpay_subscription_id = models.CharField(max_length=128, unique=True, null=True, blank=True, db_index=True)
    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.PENDING,
        db_index=True,
    )
    billing_interval = models.CharField(
        max_length=20,
        choices=SubscriptionPlan.BillingInterval.choices,
        default=SubscriptionPlan.BillingInterval.MONTHLY,
    )
    started_at = models.DateTimeField(null=True, blank=True)
    current_period_start = models.DateTimeField(null=True, blank=True)
    current_period_end = models.DateTimeField(null=True, blank=True)
    grace_period_end = models.DateTimeField(null=True, blank=True)
    cancel_at_period_end = models.BooleanField(default=False)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    cancellation_reason = models.TextField(blank=True, default="")
    metadata = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "payments_subscriptions"
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["user_uuid", "status"]),
            models.Index(fields=["status", "current_period_end"]),
        ]

    def __str__(self) -> str:
        return f"Subscription({self.user_uuid} -> {self.plan.slug} · {self.status})"


class SubscriptionCycle(models.Model):
    """Per-cycle billing record preventing duplicate entitlement grants on renewal."""

    class Status(models.TextChoices):
        PENDING = "PENDING", "Pending"
        PAID = "PAID", "Paid"
        FAILED = "FAILED", "Failed"
        REFUNDED = "REFUNDED", "Refunded"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    subscription = models.ForeignKey(
        Subscription,
        on_delete=models.CASCADE,
        related_name="cycles",
    )
    payment = models.ForeignKey(
        Payment,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="subscription_cycles",
    )
    cycle_number = models.PositiveIntegerField(default=1)
    razorpay_invoice_id = models.CharField(max_length=128, unique=True, null=True, blank=True)
    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.PENDING,
        db_index=True,
    )
    amount_paise = models.PositiveIntegerField(default=0)
    currency = models.CharField(max_length=3, default="INR")
    period_start = models.DateTimeField()
    period_end = models.DateTimeField(null=True, blank=True)
    entitlements_granted = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "payments_subscription_cycles"
        ordering = ["-cycle_number"]
        constraints = [
            models.UniqueConstraint(
                fields=["subscription", "cycle_number"],
                name="payments_unique_subscription_cycle",
            ),
        ]

    def __str__(self) -> str:
        return f"Cycle #{self.cycle_number} ({self.subscription_id} · {self.status})"


class UserEntitlement(models.Model):
    """Authoritative active feature access, storage quota, and AI credit wallet per user."""

    class Status(models.TextChoices):
        ACTIVE = "ACTIVE", "Active"
        GRACE_PERIOD = "GRACE_PERIOD", "Grace Period"
        EXPIRED = "EXPIRED", "Expired"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user_uuid = models.UUIDField(unique=True, db_index=True)
    active_plan = models.ForeignKey(
        SubscriptionPlan,
        on_delete=models.PROTECT,
        related_name="entitlements",
    )
    active_subscription = models.ForeignKey(
        Subscription,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="entitlements",
    )
    storage_quota_bytes = models.BigIntegerField()
    ai_credits_balance = models.IntegerField(default=0)
    features = models.JSONField(default=dict, blank=True)
    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.ACTIVE,
        db_index=True,
    )
    effective_from = models.DateTimeField()
    effective_until = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "payments_user_entitlements"
        constraints = [
            models.CheckConstraint(
                condition=Q(storage_quota_bytes__gt=0),
                name="payments_entitlement_quota_positive",
            ),
            models.CheckConstraint(
                condition=Q(ai_credits_balance__gte=0),
                name="payments_entitlement_credits_non_negative",
            ),
        ]

    def has_feature(self, feature_key: str) -> bool:
        val = self.features.get(feature_key)
        return bool(val) if not isinstance(val, dict) else bool(val.get("enabled", False))

    def __str__(self) -> str:
        return f"Entitlement({self.user_uuid} · {self.active_plan.slug} · credits={self.ai_credits_balance})"


class AICreditTransaction(models.Model):
    """Immutable ledger of AI credit grants, consumption, refunds, and expirations."""

    class TransactionType(models.TextChoices):
        GRANT = "GRANT", "Grant"
        CONSUME = "CONSUME", "Consume"
        REFUND = "REFUND", "Refund"
        EXPIRE = "EXPIRE", "Expire"
        ADJUSTMENT = "ADJUSTMENT", "Adjustment"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user_uuid = models.UUIDField(db_index=True)
    entitlement = models.ForeignKey(
        UserEntitlement,
        on_delete=models.CASCADE,
        related_name="credit_transactions",
    )
    transaction_type = models.CharField(max_length=20, choices=TransactionType.choices, db_index=True)
    amount = models.IntegerField()
    balance_after = models.IntegerField()
    reference_type = models.CharField(max_length=64, blank=True, default="")
    reference_id = models.CharField(max_length=128, blank=True, default="")
    idempotency_key = models.CharField(max_length=160, unique=True, null=True, blank=True)
    note = models.CharField(max_length=255, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "payments_ai_credit_transactions"
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["user_uuid", "-created_at"]),
        ]

    def __str__(self) -> str:
        return f"AICreditTx({self.user_uuid} {self.transaction_type} {self.amount:+d})"


class StorageTransaction(models.Model):
    """Immutable ledger of storage quota changes tied to subscriptions/entitlements."""

    class TransactionType(models.TextChoices):
        QUOTA_GRANT = "QUOTA_GRANT", "Quota Grant"
        QUOTA_UPGRADE = "QUOTA_UPGRADE", "Quota Upgrade"
        QUOTA_DOWNGRADE = "QUOTA_DOWNGRADE", "Quota Downgrade"
        QUOTA_EXPIRE = "QUOTA_EXPIRE", "Quota Expire"
        ADJUSTMENT = "ADJUSTMENT", "Adjustment"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user_uuid = models.UUIDField(db_index=True)
    entitlement = models.ForeignKey(
        UserEntitlement,
        on_delete=models.CASCADE,
        related_name="storage_transactions",
    )
    transaction_type = models.CharField(max_length=24, choices=TransactionType.choices, db_index=True)
    quota_bytes_delta = models.BigIntegerField()
    quota_bytes_after = models.BigIntegerField()
    reference_type = models.CharField(max_length=64, blank=True, default="")
    reference_id = models.CharField(max_length=128, blank=True, default="")
    idempotency_key = models.CharField(max_length=160, unique=True, null=True, blank=True)
    note = models.CharField(max_length=255, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "payments_storage_transactions"
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["user_uuid", "-created_at"]),
        ]

    def __str__(self) -> str:
        return f"StorageTx({self.user_uuid} {self.transaction_type} {self.quota_bytes_delta:+d}B)"


class WebhookEvent(models.Model):
    """Idempotent log of incoming Razorpay webhook events."""

    class Status(models.TextChoices):
        RECEIVED = "RECEIVED", "Received"
        PROCESSING = "PROCESSING", "Processing"
        PROCESSED = "PROCESSED", "Processed"
        FAILED = "FAILED", "Failed"
        IGNORED = "IGNORED", "Ignored"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    provider = models.CharField(max_length=32, default="razorpay")
    event_id = models.CharField(max_length=160, unique=True, db_index=True)
    event_type = models.CharField(max_length=128, db_index=True)
    signature_verified = models.BooleanField(default=False)
    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.RECEIVED,
        db_index=True,
    )
    payload = models.JSONField(default=dict, blank=True)
    error_message = models.TextField(blank=True, default="")
    attempts = models.PositiveIntegerField(default=0)
    processed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "payments_webhook_events"
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"WebhookEvent({self.event_type} · {self.event_id} · {self.status})"


class Refund(models.Model):
    class Status(models.TextChoices):
        PENDING = "PENDING", "Pending"
        PROCESSED = "PROCESSED", "Processed"
        FAILED = "FAILED", "Failed"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user_uuid = models.UUIDField(db_index=True)
    payment = models.ForeignKey(Payment, on_delete=models.PROTECT, related_name="refunds")
    order = models.ForeignKey(Order, on_delete=models.PROTECT, related_name="refunds")
    razorpay_refund_id = models.CharField(max_length=128, unique=True, null=True, blank=True, db_index=True)
    amount_paise = models.PositiveIntegerField()
    currency = models.CharField(max_length=3, default="INR")
    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.PENDING,
        db_index=True,
    )
    reason = models.TextField(blank=True, default="")
    initiated_by_uuid = models.UUIDField(null=True, blank=True)
    processed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "payments_refunds"
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"Refund({self.razorpay_refund_id or self.id} · {self.status} · {self.amount_paise})"


class PaymentAuditLog(models.Model):
    """Security & financial audit trail (never stores secrets or raw signatures)."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user_uuid = models.UUIDField(null=True, blank=True, db_index=True)
    actor_uuid = models.UUIDField(null=True, blank=True)
    action = models.CharField(max_length=100, db_index=True)
    entity_type = models.CharField(max_length=64, blank=True, default="")
    entity_id = models.CharField(max_length=128, blank=True, default="")
    request_id = models.CharField(max_length=128, blank=True, default="")
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    metadata = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "payments_audit_logs"
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["user_uuid", "-created_at"]),
            models.Index(fields=["action", "-created_at"]),
        ]

    def __str__(self) -> str:
        return f"PaymentAudit({self.action} · {self.entity_type}:{self.entity_id})"
