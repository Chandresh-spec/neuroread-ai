from django.conf import settings
from rest_framework import status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from payments.models import AICreditTransaction, Order, Payment, Subscription, SubscriptionPlan
from payments.permissions import HasInternalServiceToken
from payments.serializers import (
    AICreditTransactionSerializer,
    CancelSubscriptionRequestSerializer,
    ConsumeCreditsRequestSerializer,
    CreateOrderRequestSerializer,
    CreateSubscriptionRequestSerializer,
    OrderSerializer,
    PaymentSerializer,
    SubscriptionPlanSerializer,
    SubscriptionSerializer,
    UserEntitlementSerializer,
    VerifyPaymentRequestSerializer,
)
from payments.services.book_order_service import create_order_for_book, verify_and_grant_book_purchase
from payments.services.cache_service import (
    get_cached_entitlement,
    get_free_daily_ai_count,
    set_cached_entitlement,
)
from payments.services.entitlement_service import (
    FREE_DAILY_AI_REQUEST_LIMIT,
    consume_ai_credits,
    get_or_create_entitlement,
)
from payments.services.order_service import create_order_for_plan
from payments.services.payment_verification import verify_and_activate_payment
from payments.services.seed_plans import ensure_default_subscription_plans
from payments.services.subscription_service import (
    cancel_user_subscription,
    create_recurring_subscription,
    get_current_subscription,
)
from storage.exceptions import StorageError


class PlanListView(APIView):
    """GET /api/v1/plans/ — Public list of active subscription plans."""

    permission_classes = [AllowAny]

    def get(self, request):
        plans = list(
            SubscriptionPlan.objects.filter(is_active=True)
            .prefetch_related("features")
            .order_by("sort_order", "price_paise")
        )
        if not plans:
            ensure_default_subscription_plans()
            plans = list(
                SubscriptionPlan.objects.filter(is_active=True)
                .prefetch_related("features")
                .order_by("sort_order", "price_paise")
            )
        return Response(SubscriptionPlanSerializer(plans, many=True).data)


class OrderCreateView(APIView):
    """POST /api/v1/orders/ — Server-side order creation with DB-authoritative pricing."""

    permission_classes = [IsAuthenticated]

    def post(self, request):
        ser = CreateOrderRequestSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        order = create_order_for_plan(
            user_uuid=request.user.user_uuid,
            plan_id_or_slug=ser.validated_data["plan_id"],
            idempotency_key=ser.validated_data.get("idempotency_key") or request.headers.get("Idempotency-Key"),
            request_id=request.headers.get("X-Request-ID", ""),
        )
        return Response(
            {
                "order": OrderSerializer(order).data,
                "razorpay": {
                    "key_id": settings.RAZORPAY_KEY_ID,
                    "order_id": order.razorpay_order_id,
                    "amount": order.total_paise,
                    "currency": order.currency,
                },
            },
            status=status.HTTP_201_CREATED,
        )


class OrderDetailView(APIView):
    """GET /api/v1/orders/<uuid:order_id>/ — Owner-scoped order detail."""

    permission_classes = [IsAuthenticated]

    def get(self, request, order_id):
        order = (
            Order.objects.prefetch_related("items")
            .filter(id=order_id, user_uuid=request.user.user_uuid)
            .first()
        )
        if not order:
            raise StorageError("Order not found.", code="ORDER_NOT_FOUND", status_code=404)
        return Response(OrderSerializer(order).data)


class PaymentVerifyView(APIView):
    """POST /api/v1/payments/verify/ — Verify Razorpay signature + capture status and activate entitlements."""

    permission_classes = [IsAuthenticated]

    def post(self, request):
        ser = VerifyPaymentRequestSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        payment, entitlement, subscription = verify_and_activate_payment(
            user_uuid=request.user.user_uuid,
            razorpay_order_id=ser.validated_data["razorpay_order_id"],
            razorpay_payment_id=ser.validated_data["razorpay_payment_id"],
            razorpay_signature=ser.validated_data["razorpay_signature"],
            request_id=request.headers.get("X-Request-ID", ""),
        )
        user_email = getattr(request.user, "email", "") or ""
        if user_email and subscription and subscription.plan:
            import threading
            from storage.services.email_service import email_service

            plan_name = subscription.plan.name
            quota_bytes = entitlement.storage_quota_bytes
            interval = subscription.billing_interval

            def _send_welcome_bg():
                try:
                    email_service.send_subscription_welcome_email(
                        recipient=user_email,
                        plan_name=plan_name,
                        storage_quota_bytes=quota_bytes,
                        billing_interval=interval,
                    )
                except Exception:
                    pass

            threading.Thread(target=_send_welcome_bg, daemon=True).start()
        return Response(
            {
                "status": "activated",
                "payment": PaymentSerializer(payment).data,
                "subscription": SubscriptionSerializer(subscription).data,
                "entitlements": UserEntitlementSerializer(entitlement).data,
            }
        )


class PaymentHistoryView(APIView):
    """GET /api/v1/payments/history/"""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        payments = Payment.objects.select_related("order").filter(user_uuid=request.user.user_uuid)[:50]
        return Response(PaymentSerializer(payments, many=True).data)


class SubscriptionCurrentView(APIView):
    """GET /api/v1/subscriptions/current/"""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        sub = get_current_subscription(request.user.user_uuid)
        if not sub:
            return Response({"subscription": None})
        return Response(SubscriptionSerializer(sub).data)


class SubscriptionHistoryView(APIView):
    """GET /api/v1/subscriptions/history/"""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        subs = (
            Subscription.objects.select_related("plan")
            .prefetch_related("cycles")
            .filter(user_uuid=request.user.user_uuid)[:50]
        )
        return Response(SubscriptionSerializer(subs, many=True).data)


class SubscriptionCreateView(APIView):
    """POST /api/v1/subscriptions/create/"""

    permission_classes = [IsAuthenticated]

    def post(self, request):
        ser = CreateSubscriptionRequestSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        sub = create_recurring_subscription(
            user_uuid=request.user.user_uuid,
            plan_id_or_slug=ser.validated_data["plan_id"],
            request_id=request.headers.get("X-Request-ID", ""),
        )
        return Response(
            {
                "subscription": SubscriptionSerializer(sub).data,
                "razorpay": {
                    "key_id": settings.RAZORPAY_KEY_ID,
                    "subscription_id": sub.razorpay_subscription_id,
                },
            },
            status=status.HTTP_201_CREATED,
        )


class SubscriptionCancelView(APIView):
    """POST /api/v1/subscriptions/cancel/"""

    permission_classes = [IsAuthenticated]

    def post(self, request):
        ser = CancelSubscriptionRequestSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        sub = cancel_user_subscription(
            user_uuid=request.user.user_uuid,
            subscription_id=str(ser.validated_data["subscription_id"]) if ser.validated_data.get("subscription_id") else None,
            reason=ser.validated_data.get("reason", ""),
            cancel_at_period_end=ser.validated_data.get("cancel_at_period_end", True),
            request_id=request.headers.get("X-Request-ID", ""),
        )
        return Response(SubscriptionSerializer(sub).data)


class EntitlementMeView(APIView):
    """GET /api/v1/entitlements/me/ — Redis-cached active entitlements for the authenticated user."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        user_uuid = request.user.user_uuid
        cached = get_cached_entitlement(user_uuid)
        if cached is not None:
            resp = Response(cached)
            resp["X-Cache"] = "HIT"
            return resp
        ent = get_or_create_entitlement(user_uuid)
        data = UserEntitlementSerializer(ent).data
        set_cached_entitlement(user_uuid, data)
        resp = Response(data)
        resp["X-Cache"] = "MISS"
        return resp


class CreditWalletView(APIView):
    """GET /api/v1/credits/wallet/ — AI credit balance and recent ledger transactions."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        from django.utils import timezone

        ent = get_or_create_entitlement(request.user.user_uuid)
        txs = AICreditTransaction.objects.filter(user_uuid=request.user.user_uuid)[:30]
        is_free = ent.active_plan.slug == "free"
        daily_used = (
            get_free_daily_ai_count(request.user.user_uuid, timezone.now().date().isoformat())
            if is_free
            else 0
        )
        return Response(
            {
                "balance": ent.ai_credits_balance,
                "limit": ent.active_plan.ai_credits_per_cycle,
                "plan_slug": ent.active_plan.slug,
                "plan_name": ent.active_plan.name,
                "daily_requests_used": daily_used,
                "daily_requests_limit": FREE_DAILY_AI_REQUEST_LIMIT if is_free else None,
                "transactions": AICreditTransactionSerializer(txs, many=True).data,
            }
        )


class CreditConsumeView(APIView):
    """POST /api/v1/credits/consume/ — Atomically deduct AI tokens for the authenticated user."""

    permission_classes = [IsAuthenticated]

    def post(self, request):
        ser = ConsumeCreditsRequestSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        tx = consume_ai_credits(
            user_uuid=request.user.user_uuid,
            amount=ser.validated_data["amount"],
            reference_type=ser.validated_data.get("reference_type", "ai_chat"),
            reference_id=ser.validated_data.get("reference_id", ""),
            idempotency_key=ser.validated_data["idempotency_key"],
            note=ser.validated_data.get("note", ""),
        )
        return Response(
            {
                "balance": tx.balance_after,
                "transaction": AICreditTransactionSerializer(tx).data,
            }
        )


class InternalEntitlementView(APIView):
    """GET /api/v1/internal/entitlements/<uuid:user_uuid>/ — Internal read-only check for FastAPI AI Service."""

    permission_classes = [HasInternalServiceToken]
    authentication_classes = []

    def get(self, request, user_uuid):
        ent = get_or_create_entitlement(user_uuid)
        return Response(UserEntitlementSerializer(ent).data)


class InternalConsumeCreditsView(APIView):
    """POST /api/v1/internal/credits/consume/ — Atomic idempotent credit deduction called by FastAPI AI Service."""

    permission_classes = [HasInternalServiceToken]
    authentication_classes = []

    def post(self, request):
        ser = ConsumeCreditsRequestSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        tx = consume_ai_credits(**ser.validated_data)
        return Response(AICreditTransactionSerializer(tx).data)


class BookOrderCreateView(APIView):
    """POST /api/v1/books/orders/ — Server-side Razorpay order for buying/renting a paid book."""

    permission_classes = [IsAuthenticated]

    def post(self, request):
        slug = str(request.data.get("slug") or "").strip()
        mode = str(request.data.get("mode") or "buy").strip().lower()
        if not slug:
            raise StorageError("Book slug is required.", code="SLUG_REQUIRED", status_code=400)
        order, book = create_order_for_book(
            user_uuid=request.user.user_uuid,
            slug=slug,
            mode=mode,
            request_id=request.headers.get("X-Request-ID", ""),
        )
        return Response(
            {
                "order": OrderSerializer(order).data,
                "book": {"slug": book.slug, "title": book.title},
                "razorpay": {
                    "key_id": settings.RAZORPAY_KEY_ID,
                    "order_id": order.razorpay_order_id,
                    "amount": order.total_paise,
                    "currency": order.currency,
                },
            },
            status=status.HTTP_201_CREATED,
        )


class BookPaymentVerifyView(APIView):
    """POST /api/v1/books/verify/ — Verify Razorpay payment & grant BookAccess ONLY after capture."""

    permission_classes = [IsAuthenticated]

    def post(self, request):
        ser = VerifyPaymentRequestSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        payment, access = verify_and_grant_book_purchase(
            user_uuid=request.user.user_uuid,
            razorpay_order_id=ser.validated_data["razorpay_order_id"],
            razorpay_payment_id=ser.validated_data["razorpay_payment_id"],
            razorpay_signature=ser.validated_data["razorpay_signature"],
            request_id=request.headers.get("X-Request-ID", ""),
        )
        return Response(
            {
                "status": "unlocked",
                "access_type": access.access_type,
                "payment": PaymentSerializer(payment).data,
            }
        )
