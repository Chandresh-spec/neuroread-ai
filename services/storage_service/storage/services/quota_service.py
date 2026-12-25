import uuid
import logging
from typing import Dict

from django.conf import settings
from django.db import transaction
from django.db.models import F, Sum
from django.utils import timezone

from storage.exceptions import QuotaExceededError
from storage.models import Document, StorageAccount, StoragePlan, Subscription

logger = logging.getLogger(__name__)


DEFAULT_PLANS = [
    ("Free", "free", 500 * 1024 * 1024, 0, StoragePlan.BillingInterval.FOREVER),
    ("Basic", "basic", 5 * 1024 * 1024 * 1024, 4.99, StoragePlan.BillingInterval.MONTHLY),
    ("Plus", "plus", 15 * 1024 * 1024 * 1024, 9.99, StoragePlan.BillingInterval.MONTHLY),
    ("Premium", "premium", 50 * 1024 * 1024 * 1024, 19.99, StoragePlan.BillingInterval.MONTHLY),
]


def ensure_default_plans() -> StoragePlan:
    free_plan = None
    for name, slug, quota_bytes, price, interval in DEFAULT_PLANS:
        plan, _ = StoragePlan.objects.get_or_create(
            slug=slug,
            defaults={
                "name": name,
                "quota_bytes": quota_bytes,
                "price": price,
                "billing_interval": interval,
                "is_active": True,
            },
        )
        if slug == "free":
            free_plan = plan
    return free_plan


def get_or_create_storage_account(user_uuid: uuid.UUID) -> StorageAccount:
    """Initializes a 500 MB Free storage account atomically on first access."""
    existing = StorageAccount.objects.select_related("storage_plan").filter(user_uuid=user_uuid).first()
    if existing:
        return existing

    with transaction.atomic():
        free_plan = ensure_default_plans()
        account, created = StorageAccount.objects.get_or_create(
            user_uuid=user_uuid,
            defaults={
                "storage_plan": free_plan,
                "total_bytes": free_plan.quota_bytes,
                "used_bytes": 0,
                "reserved_bytes": 0,
            },
        )
        if created:
            Subscription.objects.create(
                storage_account=account,
                plan=free_plan,
                status=Subscription.Status.ACTIVE,
                start_date=timezone.now(),
            )
        return account


def reserve_quota(account_id: uuid.UUID, bytes_to_reserve: int) -> StorageAccount:
    """
    Atomically reserves storage bytes using PostgreSQL row-level locking (SELECT ... FOR UPDATE).
    Must be called inside transaction.atomic().
    """
    account = StorageAccount.objects.select_for_update().get(id=account_id)
    available = account.total_bytes - account.used_bytes - account.reserved_bytes
    if bytes_to_reserve > available:
        raise QuotaExceededError(
            detail=f"Not enough storage space. Available: {max(0, available)} bytes, requested: {bytes_to_reserve} bytes."
        )
    account.reserved_bytes = F("reserved_bytes") + bytes_to_reserve
    account.save(update_fields=["reserved_bytes", "updated_at"])
    account.refresh_from_db(fields=["reserved_bytes", "used_bytes", "total_bytes"])
    return account


def commit_reservation(account_id: uuid.UUID, reserved_bytes: int, actual_bytes: int) -> StorageAccount:
    """Converts reserved bytes into used bytes atomically. Prevents negative counters."""
    account = StorageAccount.objects.select_for_update().get(id=account_id)
    new_reserved = max(0, account.reserved_bytes - reserved_bytes)
    account.reserved_bytes = new_reserved
    account.used_bytes = max(0, account.used_bytes + actual_bytes)
    account.save(update_fields=["reserved_bytes", "used_bytes", "updated_at"])
    return account


def release_reservation(account_id: uuid.UUID, reserved_bytes: int) -> StorageAccount:
    """Releases an abandoned or failed upload reservation safely without going negative."""
    account = StorageAccount.objects.select_for_update().get(id=account_id)
    account.reserved_bytes = max(0, account.reserved_bytes - reserved_bytes)
    account.save(update_fields=["reserved_bytes", "updated_at"])
    return account


def decrement_used_bytes(account_id: uuid.UUID, size_bytes: int) -> StorageAccount:
    """Decrements used_bytes safely on deletion without allowing negative counters."""
    account = StorageAccount.objects.select_for_update().get(id=account_id)
    account.used_bytes = max(0, account.used_bytes - size_bytes)
    account.save(update_fields=["used_bytes", "updated_at"])
    return account


def reconcile_account_usage(account_id: uuid.UUID) -> Dict[str, int]:
    """Recomputes authoritative used_bytes and reserved_bytes from documents & pending sessions."""
    with transaction.atomic():
        account = StorageAccount.objects.select_for_update().get(id=account_id)
        actual_used = (
            Document.objects.filter(
                storage_account_id=account_id,
                status__in=[
                    Document.Status.UPLOADED,
                    Document.Status.SCANNING,
                    Document.Status.AVAILABLE,
                ],
            ).aggregate(total=Sum("size_bytes"))["total"]
            or 0
        )
        actual_reserved = (
            account.upload_sessions.filter(status="PENDING").aggregate(total=Sum("reserved_bytes"))["total"]
            or 0
        )
        old_used, old_reserved = account.used_bytes, account.reserved_bytes
        if old_used != actual_used or old_reserved != actual_reserved:
            logger.warning(
                "Reconciled storage drift for account=%s: used %s->%s, reserved %s->%s",
                account_id,
                old_used,
                actual_used,
                old_reserved,
                actual_reserved,
            )
            account.used_bytes = actual_used
            account.reserved_bytes = actual_reserved
            account.save(update_fields=["used_bytes", "reserved_bytes", "updated_at"])
        return {
            "old_used": old_used,
            "new_used": actual_used,
            "old_reserved": old_reserved,
            "new_reserved": actual_reserved,
        }
