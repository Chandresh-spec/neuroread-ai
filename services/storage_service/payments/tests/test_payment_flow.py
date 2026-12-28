import hashlib
import hmac
import json
import uuid
from unittest.mock import patch

import pytest
from django.test import override_settings
from rest_framework.test import APIClient

from payments.models import (
    AICreditTransaction,
    Order,
    Payment,
    StorageTransaction,
    Subscription,
    SubscriptionCycle,
    SubscriptionPlan,
    UserEntitlement,
    WebhookEvent,
)
from payments.services.seed_plans import ensure_default_subscription_plans
from storage.auth.jwt_auth import AuthenticatedUser
from storage.models import StorageAccount

TEST_KEY_ID = "rzp_test_key123"
TEST_KEY_SECRET = "rzp_test_secret_xyz"
TEST_WEBHOOK_SECRET = "whsec_test_abc"
TEST_INTERNAL_TOKEN = "internal_svc_tok_123"


def _make_client(uid: str) -> APIClient:
    user = AuthenticatedUser(user_uuid=uuid.UUID(uid), role="user")
    client = APIClient()
    client.force_authenticate(user=user)
    return client


def _sign_payment(order_id: str, payment_id: str, secret: str = TEST_KEY_SECRET) -> str:
    msg = f"{order_id}|{payment_id}".encode("utf-8")
    return hmac.new(secret.encode("utf-8"), msg, hashlib.sha256).hexdigest()


def _sign_webhook(raw_body: bytes, secret: str = TEST_WEBHOOK_SECRET) -> str:
    return hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()


@pytest.mark.django_db
@override_settings(
    RAZORPAY_KEY_ID=TEST_KEY_ID,
    RAZORPAY_KEY_SECRET=TEST_KEY_SECRET,
    RAZORPAY_WEBHOOK_SECRET=TEST_WEBHOOK_SECRET,
    INTERNAL_SERVICE_TOKEN=TEST_INTERNAL_TOKEN,
)
def test_full_order_verify_webhook_idempotency_and_credits_flow():
    ensure_default_subscription_plans()
    client_a = _make_client("11111111-1111-1111-1111-111111111111")
    client_b = _make_client("22222222-2222-2222-2222-222222222222")

    # 1. Public plans endpoint lists Free, Starter, Gold, and Diamond plans (7 active)
    plans_res = APIClient().get("/api/v1/plans/")
    assert plans_res.status_code == 200
    assert len(plans_res.data) == 7
    starter_plan = next(p for p in plans_res.data if p["slug"] == "starter-monthly")
    assert starter_plan["price_paise"] == 4900
    assert starter_plan["price_rupees"] == 49.0
    gold_plan = next(p for p in plans_res.data if p["slug"] == "gold-monthly")
    assert gold_plan["price_paise"] == 24900
    assert gold_plan["price_rupees"] == 249.0

    # 2. Create server-side order (client price tampered -> ignored!)
    with patch("payments.services.order_service.razorpay_client.create_order") as mock_create:
        mock_create.return_value = {"id": "order_rzp_001", "amount": 24900, "currency": "INR"}
        order_res = client_a.post(
            "/api/v1/orders/",
            {"plan_id": "gold-monthly", "amount": 0, "price": 0},
            format="json",
        )
    assert order_res.status_code == 201
    assert order_res.data["razorpay"]["order_id"] == "order_rzp_001"
    assert order_res.data["razorpay"]["amount"] == 24900
    assert order_res.data["razorpay"]["key_id"] == TEST_KEY_ID
    order_id = order_res.data["order"]["id"]

    # 3. Order ownership enforced
    assert client_b.get(f"/api/v1/orders/{order_id}/").status_code == 404
    assert client_a.get(f"/api/v1/orders/{order_id}/").status_code == 200

    # 4. Tampered signature rejected
    bad_sig = client_a.post(
        "/api/v1/payments/verify/",
        {
            "razorpay_order_id": "order_rzp_001",
            "razorpay_payment_id": "pay_rzp_001",
            "razorpay_signature": "bad_signature",
        },
        format="json",
    )
    assert bad_sig.status_code == 400

    # 5. Valid signature + captured payment activates entitlements atomically
    valid_sig = _sign_payment("order_rzp_001", "pay_rzp_001")
    with patch("payments.services.payment_verification.razorpay_client.fetch_payment") as mock_fetch:
        mock_fetch.return_value = {
            "id": "pay_rzp_001",
            "order_id": "order_rzp_001",
            "amount": 24900,
            "currency": "INR",
            "status": "captured",
            "method": "upi",
        }
        verify_res = client_a.post(
            "/api/v1/payments/verify/",
            {
                "razorpay_order_id": "order_rzp_001",
                "razorpay_payment_id": "pay_rzp_001",
                "razorpay_signature": valid_sig,
            },
            format="json",
        )
    assert verify_res.status_code == 200
    assert verify_res.data["status"] == "activated"
    assert Order.objects.get(id=order_id).status == Order.Status.PAID
    assert Payment.objects.get(razorpay_payment_id="pay_rzp_001").status == Payment.Status.CAPTURED
    assert Subscription.objects.filter(status=Subscription.Status.ACTIVE).count() == 1
    assert SubscriptionCycle.objects.filter(entitlements_granted=True).count() == 1

    ent = UserEntitlement.objects.get(user_uuid=uuid.UUID("11111111-1111-1111-1111-111111111111"))
    # Initial Free (50,000) + Gold Monthly (2,500,000) = 2,550,000 AI tokens
    assert ent.ai_credits_balance == 2550000
    assert ent.has_feature("advanced_ai_tools") is True
    assert ent.storage_quota_bytes == 5 * 1024 * 1024 * 1024
    # Existing StorageAccount synced!
    sa = StorageAccount.objects.get(user_uuid=uuid.UUID("11111111-1111-1111-1111-111111111111"))
    assert sa.total_bytes == 5 * 1024 * 1024 * 1024

    # 6. Duplicate webhook for SAME payment MUST NOT double-grant credits
    webhook_payload = json.dumps(
        {
            "event": "payment.captured",
            "payload": {
                "payment": {
                    "entity": {
                        "id": "pay_rzp_001",
                        "order_id": "order_rzp_001",
                        "amount": 24900,
                        "currency": "INR",
                        "method": "upi",
                    }
                }
            },
        }
    ).encode("utf-8")
    anon = APIClient()
    # Invalid webhook signature rejected
    assert (
        anon.post(
            "/api/v1/webhooks/razorpay/",
            data=webhook_payload,
            content_type="application/json",
            HTTP_X_RAZORPAY_SIGNATURE="invalid",
            HTTP_X_RAZORPAY_EVENT_ID="evt_001",
        ).status_code
        == 400
    )
    # Valid webhook succeeds idempotently
    wh_res = anon.post(
        "/api/v1/webhooks/razorpay/",
        data=webhook_payload,
        content_type="application/json",
        HTTP_X_RAZORPAY_SIGNATURE=_sign_webhook(webhook_payload),
        HTTP_X_RAZORPAY_EVENT_ID="evt_001",
    )
    assert wh_res.status_code == 200
    # Replay same event_id -> already_processed
    wh_dup = anon.post(
        "/api/v1/webhooks/razorpay/",
        data=webhook_payload,
        content_type="application/json",
        HTTP_X_RAZORPAY_SIGNATURE=_sign_webhook(webhook_payload),
        HTTP_X_RAZORPAY_EVENT_ID="evt_001",
    )
    assert wh_dup.status_code == 200
    assert wh_dup.data["status"] == "already_processed"

    ent.refresh_from_db()
    assert ent.ai_credits_balance == 2550000  # STILL 2,550,000, never double-granted!
    assert AICreditTransaction.objects.filter(transaction_type="GRANT").count() == 2  # init free + 1 gold grant

    # 7. Internal credit consumption (idempotent)
    consume_res = anon.post(
        "/api/v1/internal/credits/consume/",
        {
            "user_uuid": "11111111-1111-1111-1111-111111111111",
            "amount": 500,
            "idempotency_key": "ai-chat-req-1",
            "note": "Gold chat message",
        },
        format="json",
        HTTP_X_INTERNAL_TOKEN=TEST_INTERNAL_TOKEN,
    )
    assert consume_res.status_code == 200
    assert consume_res.data["balance_after"] == 2549500

    # Replay same idempotency key -> does NOT deduct twice
    consume_dup = anon.post(
        "/api/v1/internal/credits/consume/",
        {
            "user_uuid": "11111111-1111-1111-1111-111111111111",
            "amount": 500,
            "idempotency_key": "ai-chat-req-1",
        },
        format="json",
        HTTP_X_INTERNAL_TOKEN=TEST_INTERNAL_TOKEN,
    )
    assert consume_dup.status_code == 200
    assert consume_dup.data["balance_after"] == 2549500
    ent.refresh_from_db()
    assert ent.ai_credits_balance == 2549500

    # 8. Internal endpoint rejects missing token
    assert (
        anon.get("/api/v1/internal/entitlements/11111111-1111-1111-1111-111111111111/").status_code
        == 403
    )
