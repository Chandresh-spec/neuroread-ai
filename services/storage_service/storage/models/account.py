import uuid
from django.db import models
from django.db.models import F, Q


class StorageAccount(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user_uuid = models.UUIDField(unique=True, db_index=True)
    storage_plan = models.ForeignKey(
        "storage.StoragePlan",
        on_delete=models.PROTECT,
        related_name="accounts",
    )
    total_bytes = models.BigIntegerField()
    used_bytes = models.BigIntegerField(default=0)
    reserved_bytes = models.BigIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "storage_accounts"
        constraints = [
            models.CheckConstraint(
                condition=Q(total_bytes__gte=0),
                name="storage_account_total_non_negative",
            ),
            models.CheckConstraint(
                condition=Q(used_bytes__gte=0),
                name="storage_account_used_non_negative",
            ),
            models.CheckConstraint(
                condition=Q(reserved_bytes__gte=0),
                name="storage_account_reserved_non_negative",
            ),
        ]

    @property
    def available_bytes(self) -> int:
        return max(0, self.total_bytes - self.used_bytes - self.reserved_bytes)

    def __str__(self):
        return f"StorageAccount({self.user_uuid}: {self.used_bytes}/{self.total_bytes})"
