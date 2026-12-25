import uuid
from django.db import models
from django.db.models import Q


class Document(models.Model):
    class Status(models.TextChoices):
        PENDING = "PENDING", "Pending Upload"
        UPLOADED = "UPLOADED", "Uploaded"
        SCANNING = "SCANNING", "Scanning"
        AVAILABLE = "AVAILABLE", "Available"
        FAILED = "FAILED", "Failed"
        DELETING = "DELETING", "Deleting"
        DELETED = "DELETED", "Deleted"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    storage_account = models.ForeignKey(
        "storage.StorageAccount",
        on_delete=models.CASCADE,
        related_name="documents",
    )
    original_filename = models.CharField(max_length=255)
    display_name = models.CharField(max_length=255)
    object_key = models.CharField(max_length=512, unique=True)
    size_bytes = models.BigIntegerField(default=0)
    mime_type = models.CharField(max_length=128)
    file_extension = models.CharField(max_length=16, db_index=True)
    checksum = models.CharField(max_length=128, blank=True, default="")
    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.PENDING,
        db_index=True,
    )
    is_bookmarked = models.BooleanField(default=False, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    updated_at = models.DateTimeField(auto_now=True)
    deleted_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "storage_documents"
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["storage_account", "status", "-created_at"]),
            models.Index(fields=["storage_account", "file_extension"]),
            models.Index(fields=["storage_account", "display_name"]),
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(size_bytes__gte=0),
                name="document_size_non_negative",
            ),
        ]

    def __str__(self):
        return f"{self.display_name} ({self.status})"


class ReadingProgress(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    document = models.OneToOneField(
        Document,
        on_delete=models.CASCADE,
        related_name="reading_progress",
    )
    current_page = models.PositiveIntegerField(default=1)
    total_pages = models.PositiveIntegerField(default=1)
    progress_percentage = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    last_read_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "storage_reading_progress"
        constraints = [
            models.CheckConstraint(
                condition=Q(current_page__gte=1),
                name="reading_progress_current_page_positive",
            ),
            models.CheckConstraint(
                condition=Q(total_pages__gte=1),
                name="reading_progress_total_pages_positive",
            ),
            models.CheckConstraint(
                condition=Q(progress_percentage__gte=0) & Q(progress_percentage__lte=100),
                name="reading_progress_percentage_bounds",
            ),
        ]

    def __str__(self):
        return f"{self.document_id}: {self.current_page}/{self.total_pages}"


class Bookmark(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    document = models.ForeignKey(
        Document,
        on_delete=models.CASCADE,
        related_name="bookmarks",
    )
    page_number = models.PositiveIntegerField()
    title = models.CharField(max_length=255, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "storage_bookmarks"
        ordering = ["page_number", "created_at"]
        indexes = [
            models.Index(fields=["document", "page_number"]),
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(page_number__gte=1),
                name="bookmark_page_number_positive",
            ),
        ]

    def __str__(self):
        return f"{self.document_id} p.{self.page_number}"
