import uuid
from django.db import models
from django.db.models import Q
from django.utils.text import slugify


class BookCategory(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=100, unique=True)
    slug = models.SlugField(max_length=120, unique=True)
    description = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "bookstore_categories"
        ordering = ["name"]

    def save(self, *args, **kwargs):
        if not self.slug:
            self.slug = slugify(self.name)
        super().save(*args, **kwargs)

    def __str__(self):
        return self.name


class Book(models.Model):
    class Status(models.TextChoices):
        DRAFT = "DRAFT", "Draft"
        PENDING_REVIEW = "PENDING_REVIEW", "Pending Review"
        CHANGES_REQUESTED = "CHANGES_REQUESTED", "Changes Requested"
        PUBLISHED = "PUBLISHED", "Published"
        UNPUBLISHED = "UNPUBLISHED", "Unpublished"
        REJECTED = "REJECTED", "Rejected"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    title = models.CharField(max_length=255)
    subtitle = models.CharField(max_length=255, blank=True, default="")
    slug = models.SlugField(max_length=280, unique=True)
    author = models.CharField(max_length=200, db_index=True)
    description = models.TextField()
    category = models.ForeignKey(
        BookCategory,
        on_delete=models.PROTECT,
        related_name="books",
    )
    isbn = models.CharField(max_length=32, blank=True, default="")
    language = models.CharField(max_length=64, default="English")
    publication_date = models.DateField(null=True, blank=True)
    page_count = models.PositiveIntegerField(default=1)
    tags = models.JSONField(default=list, blank=True)

    # Private S3 object keys (separate prefix from user personal documents)
    cover_object_key = models.CharField(max_length=512, blank=True, default="")
    cover_mime_type = models.CharField(max_length=64, blank=True, default="")
    cover_size_bytes = models.BigIntegerField(default=0)

    pdf_object_key = models.CharField(max_length=512, blank=True, default="")
    pdf_filename = models.CharField(max_length=255, blank=True, default="")
    pdf_size_bytes = models.BigIntegerField(default=0)

    # Pricing
    is_free = models.BooleanField(default=True, db_index=True)
    price = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    rent_price = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    original_price = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    discount_percentage = models.PositiveSmallIntegerField(default=0)

    # Merchandising & workflow
    badge = models.CharField(max_length=40, blank=True, default="", db_index=True)
    section = models.CharField(max_length=40, blank=True, default="trending", db_index=True)
    is_featured = models.BooleanField(default=False, db_index=True)
    rating = models.DecimalField(max_digits=3, decimal_places=2, default=0)
    ratings_count = models.PositiveIntegerField(default=0)
    popularity_score = models.PositiveIntegerField(default=0, db_index=True)

    status = models.CharField(
        max_length=24,
        choices=Status.choices,
        default=Status.DRAFT,
        db_index=True,
    )
    rejection_reason = models.TextField(blank=True, default="")
    review_notes = models.TextField(blank=True, default="")
    uploaded_by_uuid = models.UUIDField(db_index=True)
    reviewed_by_uuid = models.UUIDField(null=True, blank=True)
    published_at = models.DateTimeField(null=True, blank=True, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "bookstore_books"
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["status", "-published_at"]),
            models.Index(fields=["status", "category"]),
            models.Index(fields=["status", "is_featured"]),
            models.Index(fields=["status", "is_free"]),
        ]
        constraints = [
            models.CheckConstraint(condition=Q(price__gte=0), name="book_price_non_negative"),
            models.CheckConstraint(condition=Q(pdf_size_bytes__gte=0), name="book_pdf_size_non_negative"),
            models.CheckConstraint(condition=Q(cover_size_bytes__gte=0), name="book_cover_size_non_negative"),
            models.CheckConstraint(condition=Q(discount_percentage__lte=100), name="book_discount_lte_100"),
        ]

    def save(self, *args, **kwargs):
        if not self.slug:
            base = slugify(self.title)[:240] or "book"
            candidate = base
            idx = 1
            while Book.objects.filter(slug=candidate).exclude(pk=self.pk).exists():
                candidate = f"{base}-{idx}"
                idx += 1
            self.slug = candidate
        if self.is_free:
            self.price = 0
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.title} ({self.status})"


class BookActivityLog(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    book = models.ForeignKey(Book, on_delete=models.CASCADE, related_name="activity_logs")
    actor_uuid = models.UUIDField()
    action = models.CharField(max_length=64, db_index=True)
    note = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        db_table = "bookstore_activity_logs"
        ordering = ["-created_at"]


class BookAccess(models.Model):
    """Tracks user ownership/access to free or purchased bookstore books."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user_uuid = models.UUIDField(db_index=True)
    book = models.ForeignKey(Book, on_delete=models.CASCADE, related_name="access_records")
    access_type = models.CharField(max_length=20, default="FREE")  # FREE or PURCHASED
    granted_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "bookstore_book_access"
        constraints = [
            models.UniqueConstraint(fields=["user_uuid", "book"], name="unique_book_access_per_user"),
        ]


class BookComment(models.Model):
    """Reader comments/reviews on published bookstore books.

    - Free books: any authenticated user can post.
    - Paid books: only users with a BookAccess record (verified purchase) can post.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    book = models.ForeignKey(Book, on_delete=models.CASCADE, related_name="comments")
    user_uuid = models.UUIDField(db_index=True)
    author_name = models.CharField(max_length=120)
    rating = models.PositiveSmallIntegerField(null=True, blank=True)
    body = models.TextField(max_length=2000)
    is_verified_purchase = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        db_table = "bookstore_book_comments"
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["book", "-created_at"]),
        ]

    def __str__(self):
        return f"Comment by {self.author_name} on {self.book_id}"
