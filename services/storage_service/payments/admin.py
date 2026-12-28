from django.contrib import admin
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


class PlanFeatureInline(admin.TabularInline):
    model = PlanFeature
    extra = 1


@admin.register(SubscriptionPlan)
class SubscriptionPlanAdmin(admin.ModelAdmin):
    list_display = ("name", "slug", "billing_interval", "price_paise", "currency", "ai_credits_per_cycle", "is_active", "is_default")
    list_filter = ("billing_interval", "is_active", "currency")
    search_fields = ("name", "slug", "razorpay_plan_id")
    inlines = [PlanFeatureInline]


@admin.register(Order)
class OrderAdmin(admin.ModelAdmin):
    list_display = ("order_number", "user_uuid", "order_type", "status", "total_paise", "currency", "razorpay_order_id", "created_at")
    list_filter = ("status", "order_type", "currency")
    search_fields = ("order_number", "razorpay_order_id", "user_uuid")


@admin.register(OrderItem)
class OrderItemAdmin(admin.ModelAdmin):
    list_display = ("order", "item_type", "description", "quantity", "total_price_paise")


@admin.register(Payment)
class PaymentAdmin(admin.ModelAdmin):
    list_display = ("razorpay_payment_id", "user_uuid", "order", "status", "amount_paise", "currency", "razorpay_signature_verified", "created_at")
    list_filter = ("status", "razorpay_signature_verified", "currency")
    search_fields = ("razorpay_payment_id", "razorpay_order_id", "user_uuid")


@admin.register(Subscription)
class SubscriptionAdmin(admin.ModelAdmin):
    list_display = ("user_uuid", "plan", "status", "billing_interval", "current_period_end", "cancel_at_period_end")
    list_filter = ("status", "billing_interval", "cancel_at_period_end")
    search_fields = ("user_uuid", "razorpay_subscription_id")


@admin.register(SubscriptionCycle)
class SubscriptionCycleAdmin(admin.ModelAdmin):
    list_display = ("subscription", "cycle_number", "status", "amount_paise", "entitlements_granted", "period_start", "period_end")
    list_filter = ("status", "entitlements_granted")


@admin.register(UserEntitlement)
class UserEntitlementAdmin(admin.ModelAdmin):
    list_display = ("user_uuid", "active_plan", "status", "storage_quota_bytes", "ai_credits_balance", "effective_until")
    list_filter = ("status", "active_plan")
    search_fields = ("user_uuid",)


@admin.register(AICreditTransaction)
class AICreditTransactionAdmin(admin.ModelAdmin):
    list_display = ("user_uuid", "transaction_type", "amount", "balance_after", "reference_type", "created_at")
    list_filter = ("transaction_type",)
    search_fields = ("user_uuid", "reference_id")


@admin.register(StorageTransaction)
class StorageTransactionAdmin(admin.ModelAdmin):
    list_display = ("user_uuid", "transaction_type", "quota_bytes_delta", "quota_bytes_after", "created_at")
    list_filter = ("transaction_type",)
    search_fields = ("user_uuid", "reference_id")


@admin.register(WebhookEvent)
class WebhookEventAdmin(admin.ModelAdmin):
    list_display = ("event_type", "event_id", "signature_verified", "status", "attempts", "processed_at")
    list_filter = ("status", "signature_verified", "event_type")
    search_fields = ("event_id", "event_type")


@admin.register(Refund)
class RefundAdmin(admin.ModelAdmin):
    list_display = ("razorpay_refund_id", "user_uuid", "payment", "amount_paise", "status", "created_at")
    list_filter = ("status",)
    search_fields = ("razorpay_refund_id", "user_uuid")


@admin.register(PaymentAuditLog)
class PaymentAuditLogAdmin(admin.ModelAdmin):
    list_display = ("action", "user_uuid", "entity_type", "entity_id", "created_at")
    list_filter = ("action", "entity_type")
    search_fields = ("user_uuid", "entity_id", "action")
