from payments.models import PlanFeature, SubscriptionPlan

GB = 1024 * 1024 * 1024
MB = 1024 * 1024

# Every paid plan/service price is set to ₹1 (100 paise) for testing!
# Update prices in Django Admin anytime for production.
DEFAULT_SUBSCRIPTION_PLANS = [
    {
        "name": "Free",
        "slug": "free",
        "description": "Get started with inclusive reading and personal PDF storage.",
        "price_paise": 0,
        "currency": "INR",
        "billing_interval": SubscriptionPlan.BillingInterval.FOREVER,
        "storage_quota_bytes": 500 * MB,
        "ai_credits_per_cycle": 3500,
        "is_default": True,
        "sort_order": 0,
        "features": [
            ("pdf_reader", "Standard PDF reader", True, None),
            ("premium_pdf_reader", "Premium PDF reader", False, None),
            ("advanced_ai_tools", "Advanced AI tools", False, None),
            ("voice_reader", "Read-aloud voice reader", True, None),
            ("priority_support", "Priority support", False, None),
        ],
    },
    {
        "name": "Basic Monthly",
        "slug": "basic-monthly",
        "description": "Expanded storage and AI credits for regular readers (₹1 test price).",
        "price_paise": 100,
        "currency": "INR",
        "billing_interval": SubscriptionPlan.BillingInterval.MONTHLY,
        "storage_quota_bytes": 2 * GB,
        "ai_credits_per_cycle": 100,
        "is_default": False,
        "sort_order": 1,
        "features": [
            ("pdf_reader", "Standard PDF reader", True, None),
            ("premium_pdf_reader", "Premium PDF reader", True, None),
            ("advanced_ai_tools", "Advanced AI tools", False, None),
            ("voice_reader", "Read-aloud voice reader", True, None),
            ("priority_support", "Priority support", False, None),
        ],
    },
    {
        "name": "Basic Yearly",
        "slug": "basic-yearly",
        "description": "Annual Basic plan (₹1 test price).",
        "price_paise": 100,
        "currency": "INR",
        "billing_interval": SubscriptionPlan.BillingInterval.YEARLY,
        "storage_quota_bytes": 2 * GB,
        "ai_credits_per_cycle": 1200,
        "is_default": False,
        "sort_order": 2,
        "features": [
            ("pdf_reader", "Standard PDF reader", True, None),
            ("premium_pdf_reader", "Premium PDF reader", True, None),
            ("advanced_ai_tools", "Advanced AI tools", False, None),
            ("voice_reader", "Read-aloud voice reader", True, None),
            ("priority_support", "Priority support", False, None),
        ],
    },
    {
        "name": "Pro Monthly",
        "slug": "pro-monthly",
        "description": "10 GB storage, 500 AI credits, and full Neurochat AI tools (₹1 test price).",
        "price_paise": 100,
        "currency": "INR",
        "billing_interval": SubscriptionPlan.BillingInterval.MONTHLY,
        "storage_quota_bytes": 10 * GB,
        "ai_credits_per_cycle": 500,
        "is_default": False,
        "sort_order": 3,
        "features": [
            ("pdf_reader", "Standard PDF reader", True, None),
            ("premium_pdf_reader", "Premium PDF reader", True, None),
            ("advanced_ai_tools", "Advanced AI tools", True, None),
            ("voice_reader", "Read-aloud voice reader", True, None),
            ("priority_support", "Priority support", True, None),
        ],
    },
    {
        "name": "Pro Yearly",
        "slug": "pro-yearly",
        "description": "Annual Pro plan with 10 GB storage and 6,000 AI credits (₹1 test price).",
        "price_paise": 100,
        "currency": "INR",
        "billing_interval": SubscriptionPlan.BillingInterval.YEARLY,
        "storage_quota_bytes": 10 * GB,
        "ai_credits_per_cycle": 6000,
        "is_default": False,
        "sort_order": 4,
        "features": [
            ("pdf_reader", "Standard PDF reader", True, None),
            ("premium_pdf_reader", "Premium PDF reader", True, None),
            ("advanced_ai_tools", "Advanced AI tools", True, None),
            ("voice_reader", "Read-aloud voice reader", True, None),
            ("priority_support", "Priority support", True, None),
        ],
    },
]


def ensure_default_subscription_plans() -> SubscriptionPlan:
    """Idempotently seed Free, Basic (Monthly/Yearly), and Pro (Monthly/Yearly) plans."""
    free_plan = None
    for spec in DEFAULT_SUBSCRIPTION_PLANS:
        features = spec["features"]
        defaults = {k: v for k, v in spec.items() if k not in ("slug", "features")}
        plan, _ = SubscriptionPlan.objects.get_or_create(slug=spec["slug"], defaults=defaults)
        if spec["slug"] == "free" and plan.ai_credits_per_cycle != 3500:
            plan.ai_credits_per_cycle = 3500
            plan.save(update_fields=["ai_credits_per_cycle", "updated_at"])
        for key, label, enabled, limit_value in features:
            PlanFeature.objects.get_or_create(
                plan=plan,
                feature_key=key,
                defaults={
                    "label": label,
                    "is_enabled": enabled,
                    "limit_value": limit_value,
                },
            )
        if spec["slug"] == "free":
            free_plan = plan
    return free_plan
