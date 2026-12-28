from payments.models import PlanFeature, SubscriptionPlan

GB = 1024 * 1024 * 1024
MB = 1024 * 1024

# Production student-friendly SaaS pricing (INR, GST-inclusive).
# AI credits represent monthly token allowances (reset monthly, including yearly subscribers).
DEFAULT_SUBSCRIPTION_PLANS = [
    {
        "name": "Free",
        "slug": "free",
        "description": "Get started with inclusive reading, 200 MB storage, and 50,000 monthly AI tokens (gpt-4o-mini).",
        "price_paise": 0,
        "currency": "INR",
        "billing_interval": SubscriptionPlan.BillingInterval.FOREVER,
        "storage_quota_bytes": 200 * MB,
        "ai_credits_per_cycle": 50000,
        "is_default": True,
        "is_active": True,
        "sort_order": 0,
        "features": [
            ("pdf_reader", "Standard PDF reader", True, None),
            ("premium_pdf_reader", "Premium PDF reader", False, None),
            ("advanced_ai_tools", "Advanced AI tools", False, None),
            ("voice_reader", "Read-aloud voice reader", True, None),
            ("daily_ai_token_cap", "Daily AI token cap", True, 10000),
            ("priority_support", "Priority support", False, None),
        ],
    },
    {
        "name": "Starter Monthly",
        "slug": "starter-monthly",
        "description": "Built for Indian students: 1 GB cloud vault and 500,000 monthly AI tokens (gpt-4o-mini).",
        "price_paise": 4900,
        "currency": "INR",
        "billing_interval": SubscriptionPlan.BillingInterval.MONTHLY,
        "storage_quota_bytes": 1 * GB,
        "ai_credits_per_cycle": 500000,
        "is_default": False,
        "is_active": True,
        "sort_order": 1,
        "features": [
            ("pdf_reader", "Standard PDF reader", True, None),
            ("premium_pdf_reader", "Premium PDF reader", True, None),
            ("advanced_ai_tools", "Advanced AI tools", False, None),
            ("voice_reader", "Read-aloud voice reader", True, None),
            ("daily_ai_token_cap", "Daily AI token cap", True, 30000),
            ("priority_support", "Priority support", False, None),
        ],
    },
    {
        "name": "Starter Yearly",
        "slug": "starter-yearly",
        "description": "2 months free — 1 GB cloud vault and 500,000 AI tokens reset every month.",
        "price_paise": 49000,
        "currency": "INR",
        "billing_interval": SubscriptionPlan.BillingInterval.YEARLY,
        "storage_quota_bytes": 1 * GB,
        "ai_credits_per_cycle": 500000,
        "is_default": False,
        "is_active": True,
        "sort_order": 2,
        "features": [
            ("pdf_reader", "Standard PDF reader", True, None),
            ("premium_pdf_reader", "Premium PDF reader", True, None),
            ("advanced_ai_tools", "Advanced AI tools", False, None),
            ("voice_reader", "Read-aloud voice reader", True, None),
            ("daily_ai_token_cap", "Daily AI token cap", True, 30000),
            ("priority_support", "Priority support", False, None),
        ],
    },
    {
        "name": "Gold Monthly",
        "slug": "gold-monthly",
        "description": "5 GB storage and 2.5M monthly AI tokens with gpt-4o-mini + capped gpt-4.1-mini.",
        "price_paise": 24900,
        "currency": "INR",
        "billing_interval": SubscriptionPlan.BillingInterval.MONTHLY,
        "storage_quota_bytes": 5 * GB,
        "ai_credits_per_cycle": 2500000,
        "is_default": False,
        "is_active": True,
        "sort_order": 3,
        "features": [
            ("pdf_reader", "Standard PDF reader", True, None),
            ("premium_pdf_reader", "Premium PDF reader", True, None),
            ("advanced_ai_tools", "Advanced AI tools", True, None),
            ("voice_reader", "Read-aloud voice reader", True, None),
            ("daily_ai_token_cap", "Daily AI token cap", True, 150000),
            ("priority_support", "Priority support", False, None),
        ],
    },
    {
        "name": "Gold Yearly",
        "slug": "gold-yearly",
        "description": "2 months free — 5 GB storage and 2.5M AI tokens reset every month.",
        "price_paise": 249000,
        "currency": "INR",
        "billing_interval": SubscriptionPlan.BillingInterval.YEARLY,
        "storage_quota_bytes": 5 * GB,
        "ai_credits_per_cycle": 2500000,
        "is_default": False,
        "is_active": True,
        "sort_order": 4,
        "features": [
            ("pdf_reader", "Standard PDF reader", True, None),
            ("premium_pdf_reader", "Premium PDF reader", True, None),
            ("advanced_ai_tools", "Advanced AI tools", True, None),
            ("voice_reader", "Read-aloud voice reader", True, None),
            ("daily_ai_token_cap", "Daily AI token cap", True, 150000),
            ("priority_support", "Priority support", False, None),
        ],
    },
    {
        "name": "Diamond Monthly",
        "slug": "diamond-monthly",
        "description": "20 GB storage, 8M monthly AI tokens, multi-model access, and priority support.",
        "price_paise": 69900,
        "currency": "INR",
        "billing_interval": SubscriptionPlan.BillingInterval.MONTHLY,
        "storage_quota_bytes": 20 * GB,
        "ai_credits_per_cycle": 8000000,
        "is_default": False,
        "is_active": True,
        "sort_order": 5,
        "features": [
            ("pdf_reader", "Standard PDF reader", True, None),
            ("premium_pdf_reader", "Premium PDF reader", True, None),
            ("advanced_ai_tools", "Advanced AI tools", True, None),
            ("voice_reader", "Read-aloud voice reader", True, None),
            ("daily_ai_token_cap", "Daily AI token cap", True, 450000),
            ("priority_support", "Priority support", True, None),
        ],
    },
    {
        "name": "Diamond Yearly",
        "slug": "diamond-yearly",
        "description": "2 months free — 20 GB storage, 8M AI tokens reset every month, and priority support.",
        "price_paise": 699000,
        "currency": "INR",
        "billing_interval": SubscriptionPlan.BillingInterval.YEARLY,
        "storage_quota_bytes": 20 * GB,
        "ai_credits_per_cycle": 8000000,
        "is_default": False,
        "is_active": True,
        "sort_order": 6,
        "features": [
            ("pdf_reader", "Standard PDF reader", True, None),
            ("premium_pdf_reader", "Premium PDF reader", True, None),
            ("advanced_ai_tools", "Advanced AI tools", True, None),
            ("voice_reader", "Read-aloud voice reader", True, None),
            ("daily_ai_token_cap", "Daily AI token cap", True, 450000),
            ("priority_support", "Priority support", True, None),
        ],
    },
]

LEGACY_PLAN_SLUGS = ("basic-monthly", "basic-yearly", "pro-monthly", "pro-yearly")


def ensure_default_subscription_plans() -> SubscriptionPlan:
    """Idempotently seed Free, Starter, Gold, and Diamond (Monthly/Yearly) plans."""
    SubscriptionPlan.objects.filter(slug__in=LEGACY_PLAN_SLUGS, is_active=True).update(is_active=False)

    free_plan = None
    for spec in DEFAULT_SUBSCRIPTION_PLANS:
        features = spec["features"]
        defaults = {k: v for k, v in spec.items() if k not in ("slug", "features")}
        plan, _ = SubscriptionPlan.objects.update_or_create(slug=spec["slug"], defaults=defaults)
        for key, label, enabled, limit_value in features:
            PlanFeature.objects.update_or_create(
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
