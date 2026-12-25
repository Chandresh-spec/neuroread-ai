import uuid
from django.db import models
from django.db.models import Q


class UploadSession(models.Model):
    class Status(models.TextChoices):
        PENDING = "PENDING", "Pending"
        COMPLETED = "COMPLETED", "Completed"
        ABORTED = "ABORTED", "Aborted"
        EXPIRED = "EXPIRED", "Expired"
        FAILED = "FAILED", "Failed"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    storage_account = models.ForeignKey(
        "storage.StorageAccount",
        on_delete=models.CASCADE,
        related_name="upload_sessions",
    )
    document = models.ForeignKey(
        "storage.Document",
        on_delete=models.CASCADE,
        related_name="upload_sessions",
    )
    expected_file_size = models.BigIntegerField()
    reserved_bytes = models.BigIntegerField()
    idempotency_key = models.CharField(max_length=128, null=True, blank=True)
    request_hash = models.CharField(max_length=64, blank=True, default="")
    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.PENDING,
        db_index=True,
    )
    expires_at = models.DateTimeField(db_index=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "storage_upload_sessions"
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["status", "expires_at"]),
            models.Index(fields=["storage_account", "status"]),
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(expected_file_size__gt=0),
                name="upload_session_expected_size_positive",
            ),
            models.CheckConstraint(
                condition=Q(reserved_bytes__gte=0),
                name="upload_session_reserved_non_negative",
            ),
            models.UniqueConstraint(
                fields=["storage_account", "idempotency_key"],
                condition=Q(idempotency_key__isnull=False),
                name="unique_upload_idempotency_per_account",
            ),
        ]

    def __str__(self):
        return f"UploadSession({self.id}: {self.status})"
