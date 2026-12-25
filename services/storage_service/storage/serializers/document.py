from rest_framework import serializers
from storage.models import Bookmark, Document, ReadingProgress


class ReadingProgressSerializer(serializers.ModelSerializer):
    class Meta:
        model = ReadingProgress
        fields = ["current_page", "total_pages", "progress_percentage", "last_read_at"]


class ReadingProgressUpdateSerializer(serializers.Serializer):
    current_page = serializers.IntegerField(min_value=1)
    total_pages = serializers.IntegerField(min_value=1)


class BookmarkSerializer(serializers.ModelSerializer):
    class Meta:
        model = Bookmark
        fields = ["id", "page_number", "title", "created_at"]
        read_only_fields = ["id", "created_at"]


class BookmarkCreateSerializer(serializers.Serializer):
    page_number = serializers.IntegerField(min_value=1)
    title = serializers.CharField(max_length=255, required=False, allow_blank=True, default="")


class DocumentSerializer(serializers.ModelSerializer):
    reading_progress = ReadingProgressSerializer(read_only=True)

    class Meta:
        model = Document
        fields = [
            "id",
            "original_filename",
            "display_name",
            "size_bytes",
            "mime_type",
            "file_extension",
            "checksum",
            "status",
            "is_bookmarked",
            "reading_progress",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            "original_filename",
            "size_bytes",
            "mime_type",
            "file_extension",
            "checksum",
            "status",
            "created_at",
            "updated_at",
        ]


class DocumentUpdateSerializer(serializers.Serializer):
    display_name = serializers.CharField(max_length=255, required=False)
    is_bookmarked = serializers.BooleanField(required=False)
