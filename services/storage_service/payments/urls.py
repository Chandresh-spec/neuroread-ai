from django.urls import path

from payments.views import (
    BookOrderCreateView,
    BookPaymentVerifyView,
    CreditConsumeView,
    CreditWalletView,
    EntitlementMeView,
    InternalConsumeCreditsView,
    InternalEntitlementView,
    OrderCreateView,
    OrderDetailView,
    PaymentHistoryView,
    PaymentVerifyView,
    PlanListView,
    SubscriptionCancelView,
    SubscriptionCreateView,
    SubscriptionCurrentView,
    SubscriptionHistoryView,
)
from payments.webhooks.razorpay_webhook import RazorpayWebhookView
from storage.views.storage_views import StorageQuotaView

urlpatterns = [
    # Plans & Entitlements
    path("plans/", PlanListView.as_view(), name="payments-plans"),
    path("entitlements/me/", EntitlementMeView.as_view(), name="payments-entitlements-me"),
    path("storage/quota/", StorageQuotaView.as_view(), name="payments-storage-quota"),
    path("credits/wallet/", CreditWalletView.as_view(), name="payments-credits-wallet"),
    path("credits/consume/", CreditConsumeView.as_view(), name="payments-credits-consume"),
    # Orders & Payments
    path("orders/", OrderCreateView.as_view(), name="payments-order-create"),
    path("orders/<uuid:order_id>/", OrderDetailView.as_view(), name="payments-order-detail"),
    path("books/orders/", BookOrderCreateView.as_view(), name="payments-book-order-create"),
    path("books/verify/", BookPaymentVerifyView.as_view(), name="payments-book-verify"),
    path("payments/verify/", PaymentVerifyView.as_view(), name="payments-verify"),
    path("payments/history/", PaymentHistoryView.as_view(), name="payments-history"),
    # Subscriptions
    path("subscriptions/current/", SubscriptionCurrentView.as_view(), name="payments-subscription-current"),
    path("subscriptions/history/", SubscriptionHistoryView.as_view(), name="payments-subscription-history"),
    path("subscriptions/create/", SubscriptionCreateView.as_view(), name="payments-subscription-create"),
    path("subscriptions/cancel/", SubscriptionCancelView.as_view(), name="payments-subscription-cancel"),
    # Webhooks
    path("webhooks/razorpay/", RazorpayWebhookView.as_view(), name="payments-webhook-razorpay"),
    # Internal service-to-service (FastAPI AI Service)
    path("internal/entitlements/<uuid:user_uuid>/", InternalEntitlementView.as_view(), name="payments-internal-entitlement"),
    path("internal/credits/consume/", InternalConsumeCreditsView.as_view(), name="payments-internal-consume-credits"),
]
