from typing import Optional
from storage.models import StorageAccount, StoragePlan, Subscription
from storage.services.quota_service import ensure_default_plans


def list_active_plans():
    ensure_default_plans()
    return StoragePlan.objects.filter(is_active=True).order_by("quota_bytes")


def get_active_subscription(account: StorageAccount) -> Optional[Subscription]:
    return (
        Subscription.objects.select_related("plan")
        .filter(storage_account=account, status=Subscription.Status.ACTIVE)
        .order_by("-created_at")
        .first()
    )
