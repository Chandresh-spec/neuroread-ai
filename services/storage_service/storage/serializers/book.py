from rest_framework import serializers
from storage.models import Book, BookActivityLog, BookCategory
from storage.services.s3_service import s3_service


def _signed_cover_url(obj: Book) -> str | None:
    if not obj.cover_object_key:
        return None
    try:
        return s3_service.create_cover_url(
            object_key=obj.cover_object_key,
            download_filename=f"{obj.slug}-cover",
            expires_in=1800,
        )
    except Exception:
        return None


class BookCategorySerializer(serializers.ModelSerializer):
    book_count = serializers.IntegerField(read_only=True, required=False)

    class Meta:
        model = BookCategory
        fields = ["id", "name", "slug", "description", "book_count"]


class BookActivityLogSerializer(serializers.ModelSerializer):
    book_title = serializers.CharField(source="book.title", read_only=True)

    class Meta:
        model = BookActivityLog
        fields = ["id", "book", "book_title", "actor_uuid", "action", "note", "created_at"]


class AdminBookSerializer(serializers.ModelSerializer):
    category_name = serializers.CharField(source="category.name", read_only=True)
    category_slug = serializers.CharField(source="category.slug", read_only=True)
    cover_url = serializers.SerializerMethodField()
    has_pdf = serializers.SerializerMethodField()

    class Meta:
        model = Book
        fields = [
            "id",
            "title",
            "subtitle",
            "slug",
            "author",
            "description",
            "category",
            "category_name",
            "category_slug",
            "isbn",
            "language",
            "publication_date",
            "page_count",
            "tags",
            "cover_url",
            "cover_size_bytes",
            "has_pdf",
            "pdf_filename",
            "pdf_size_bytes",
            "is_free",
            "price",
            "rent_price",
            "original_price",
            "discount_percentage",
            "badge",
            "section",
            "is_featured",
            "rating",
            "ratings_count",
            "popularity_score",
            "status",
            "rejection_reason",
            "review_notes",
            "uploaded_by_uuid",
            "reviewed_by_uuid",
            "published_at",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            "slug",
            "cover_size_bytes",
            "pdf_filename",
            "pdf_size_bytes",
            "uploaded_by_uuid",
            "reviewed_by_uuid",
            "published_at",
            "created_at",
            "updated_at",
        ]

    def get_cover_url(self, obj: Book):
        return _signed_cover_url(obj)

    def get_has_pdf(self, obj: Book) -> bool:
        return bool(obj.pdf_object_key)


class AdminBookWriteSerializer(serializers.ModelSerializer):
    category_name = serializers.CharField(write_only=True, required=False)

    class Meta:
        model = Book
        fields = [
            "title",
            "subtitle",
            "author",
            "description",
            "category",
            "category_name",
            "isbn",
            "language",
            "publication_date",
            "page_count",
            "tags",
            "is_free",
            "price",
            "rent_price",
            "original_price",
            "discount_percentage",
            "badge",
            "section",
            "is_featured",
            "status",
        ]
        extra_kwargs = {
            "category": {"required": False},
            "status": {"required": False},
        }

    def validate_status(self, value):
        allowed_initial = {Book.Status.DRAFT, Book.Status.PENDING_REVIEW}
        if self.instance is None and value not in allowed_initial:
            raise serializers.ValidationError("New books must start as DRAFT or PENDING_REVIEW.")
        return value

    def validate(self, attrs):
        if not attrs.get("category") and attrs.get("category_name"):
            name = attrs.pop("category_name").strip()
            cat, _ = BookCategory.objects.get_or_create(name=name)
            attrs["category"] = cat
        elif attrs.get("category_name"):
            attrs.pop("category_name", None)
        if self.instance is None and not attrs.get("category"):
            default_cat, _ = BookCategory.objects.get_or_create(name="General")
            attrs["category"] = default_cat
        if attrs.get("is_free"):
            attrs["price"] = 0
        return attrs


class PublicBookSerializer(serializers.ModelSerializer):
    category_name = serializers.CharField(source="category.name", read_only=True)
    category_slug = serializers.CharField(source="category.slug", read_only=True)
    cover_url = serializers.SerializerMethodField()
    has_pdf = serializers.SerializerMethodField()

    class Meta:
        model = Book
        fields = [
            "id",
            "title",
            "subtitle",
            "slug",
            "author",
            "description",
            "category_name",
            "category_slug",
            "isbn",
            "language",
            "publication_date",
            "page_count",
            "tags",
            "cover_url",
            "has_pdf",
            "is_free",
            "price",
            "rent_price",
            "original_price",
            "discount_percentage",
            "badge",
            "section",
            "is_featured",
            "rating",
            "ratings_count",
            "published_at",
        ]

    def get_cover_url(self, obj: Book):
        return _signed_cover_url(obj)

    def get_has_pdf(self, obj: Book) -> bool:
        return bool(obj.pdf_object_key)


class BookUploadUrlSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=["cover", "pdf"])
    filename = serializers.CharField(max_length=255)
    mime_type = serializers.CharField(max_length=128)
    file_size_bytes = serializers.IntegerField(min_value=1)


class BookConfirmUploadSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=["cover", "pdf"])
    object_key = serializers.CharField(max_length=512)
    filename = serializers.CharField(max_length=255, required=False, default="")


class BookCommentSerializer(serializers.Serializer):
    id = serializers.UUIDField(read_only=True)
    user_uuid = serializers.UUIDField(read_only=True)
    author_name = serializers.CharField(read_only=True)
    rating = serializers.IntegerField(read_only=True, allow_null=True)
    body = serializers.CharField(read_only=True)
    is_verified_purchase = serializers.BooleanField(read_only=True)
    created_at = serializers.DateTimeField(read_only=True)
    is_owner = serializers.SerializerMethodField()

    def get_is_owner(self, obj) -> bool:
        request = self.context.get("request")
        user = getattr(request, "user", None)
        if not user or not getattr(user, "is_authenticated", False):
            return False
        return str(getattr(user, "user_uuid", "")) == str(obj.user_uuid)


class BookCommentCreateSerializer(serializers.Serializer):
    body = serializers.CharField(min_length=2, max_length=2000, trim_whitespace=True)
    rating = serializers.IntegerField(min_value=1, max_value=5, required=False, allow_null=True)
    author_name = serializers.CharField(max_length=120, required=False, allow_blank=True, default="")
