import uuid
from django.db import models


class StoragePlan(models.Model):
    class BillingInterval(models.TextChoices):
        MONTHLY = "MONTHLY", "Monthly"
        YEARLY = "YEARLY", "Yearly"
        FOREVER = "FOREVER", "Forever"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=100, unique=True)
    slug = models.SlugField(max_length=100, unique=True)
    quota_bytes = models.BigIntegerField()
    price = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    billing_interval = models.CharField(
        max_length=20,
        choices=BillingInterval.choices,
        default=BillingInterval.MONTHLY,
    )
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "storage_plans"
        ordering = ["quota_bytes"]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(quota_bytes__gt=0),
                name="storage_plan_quota_positive",
            ),
            models.CheckConstraint(
                condition=models.Q(price__gte=0),
                name="storage_plan_price_non_negative",
            ),
        ]

    def __str__(self):
        return f"{self.name} ({self.quota_bytes} bytes)"


class Subscription(models.Model):
    class Status(models.TextChoices):
        ACTIVE = "ACTIVE", "Active"
        CANCELED = "CANCELED", "Canceled"
        EXPIRED = "EXPIRED", "Expired"
        PAST_DUE = "PAST_DUE", "Past Due"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    storage_account = models.ForeignKey(
        "storage.StorageAccount",
        on_delete=models.CASCADE,
        related_name="subscriptions",
    )
    plan = models.ForeignKey(
        StoragePlan,
        on_delete=models.PROTECT,
        related_name="subscriptions",
    )
    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.ACTIVE,
        db_index=True,
    )
    start_date = models.DateTimeField()
    end_date = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "storage_subscriptions"
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["storage_account", "status"]),
        ]

    def __str__(self):
        return f"{self.storage_account.user_uuid} -> {self.plan.slug} ({self.status})"
