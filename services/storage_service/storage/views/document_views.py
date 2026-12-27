from django.conf import settings
from rest_framework import status
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from storage.models import Bookmark, ReadingProgress
from storage.selectors.document_selectors import list_user_documents
from storage.serializers.document import (
    BookmarkCreateSerializer,
    BookmarkSerializer,
    DocumentSerializer,
    DocumentUpdateSerializer,
    ReadingProgressSerializer,
    ReadingProgressUpdateSerializer,
)
from storage.services.file_service import (
    create_bookmark,
    delete_bookmark,
    delete_document,
    generate_download_link,
    generate_read_link,
    get_owned_document,
    rename_document,
    upsert_reading_progress,
)
from storage.services.quota_service import get_or_create_storage_account
from storage.throttling.redis_throttle import StorageRedisThrottle
from storage.views.upload_views import _request_meta


class DocumentPagination(PageNumberPagination):
    page_size = 12
    page_size_query_param = "page_size"
    max_page_size = 100


class DocumentListView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_classes = [StorageRedisThrottle]
    throttle_scope = "file_list"

    def get(self, request):
        account = get_or_create_storage_account(request.user.user_uuid)
        qs = list_user_documents(
            account=account,
            search=request.query_params.get("search", "").strip(),
            file_type=request.query_params.get("type", "").strip(),
            sort_by=request.query_params.get("sort", "recent").strip(),
            bookmarked_only=request.query_params.get("bookmarked", "").lower() == "true",
        )
        paginator = DocumentPagination()
        page = paginator.paginate_queryset(qs, request)
        serializer = DocumentSerializer(page, many=True)
        return paginator.get_paginated_response(serializer.data)


class DocumentDetailView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_classes = [StorageRedisThrottle]
    throttle_scope = "file_list"

    def get(self, request, file_id):
        account = get_or_create_storage_account(request.user.user_uuid)
        doc = get_owned_document(account, file_id, allow_non_available=True)
        return Response(DocumentSerializer(doc).data)

    def patch(self, request, file_id):
        serializer = DocumentUpdateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        account = get_or_create_storage_account(request.user.user_uuid)
        meta = _request_meta(request)
        doc = rename_document(
            account=account,
            file_id=file_id,
            display_name=serializer.validated_data.get("display_name"),
            is_bookmarked=serializer.validated_data.get("is_bookmarked"),
            **meta,
        )
        return Response(DocumentSerializer(doc).data)

    def delete(self, request, file_id):
        self.throttle_scope = "file_delete"
        account = get_or_create_storage_account(request.user.user_uuid)
        meta = _request_meta(request)
        delete_document(account=account, file_id=file_id, **meta)
        return Response(status=status.HTTP_204_NO_CONTENT)


class DocumentDownloadView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_classes = [StorageRedisThrottle]
    throttle_scope = "download_url"

    def get(self, request, file_id):
        account = get_or_create_storage_account(request.user.user_uuid)
        meta = _request_meta(request)
        url = generate_download_link(account, file_id, inline=False, **meta)
        return Response({"url": url, "expires_in": settings.S3_PRESIGNED_DOWNLOAD_TTL})


class DocumentReadView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_classes = [StorageRedisThrottle]
    throttle_scope = "download_url"

    def get(self, request, file_id):
        account = get_or_create_storage_account(request.user.user_uuid)
        meta = _request_meta(request)
        url, provider = generate_read_link(account, file_id, **meta)
        ttl = settings.CLOUDFRONT_SIGNED_URL_TTL if provider == "cloudfront" else settings.S3_PRESIGNED_DOWNLOAD_TTL
        return Response({"url": url, "expires_in": ttl, "provider": provider})


class DocumentReadRefreshView(APIView):
    """Refresh an expired signed read URL after re-verifying user auth & document ownership."""
    permission_classes = [IsAuthenticated]
    throttle_classes = [StorageRedisThrottle]
    throttle_scope = "download_url"

    def post(self, request, file_id):
        account = get_or_create_storage_account(request.user.user_uuid)
        meta = _request_meta(request)
        url, provider = generate_read_link(account, file_id, is_refresh=True, **meta)
        ttl = settings.CLOUDFRONT_SIGNED_URL_TTL if provider == "cloudfront" else settings.S3_PRESIGNED_DOWNLOAD_TTL
        return Response({"url": url, "expires_in": ttl, "provider": provider})


class DocumentProgressView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, file_id):
        account = get_or_create_storage_account(request.user.user_uuid)
        doc = get_owned_document(account, file_id, allow_non_available=True)
        progress = ReadingProgress.objects.filter(document=doc).first()
        if not progress:
            return Response({"current_page": 1, "total_pages": 1, "progress_percentage": "0.00"})
        return Response(ReadingProgressSerializer(progress).data)

    def patch(self, request, file_id):
        serializer = ReadingProgressUpdateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        account = get_or_create_storage_account(request.user.user_uuid)
        progress = upsert_reading_progress(
            account=account,
            file_id=file_id,
            current_page=serializer.validated_data["current_page"],
            total_pages=serializer.validated_data["total_pages"],
        )
        return Response(ReadingProgressSerializer(progress).data)


class DocumentBookmarksView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, file_id):
        account = get_or_create_storage_account(request.user.user_uuid)
        doc = get_owned_document(account, file_id, allow_non_available=True)
        bookmarks = Bookmark.objects.filter(document=doc)
        return Response(BookmarkSerializer(bookmarks, many=True).data)

    def post(self, request, file_id):
        serializer = BookmarkCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        account = get_or_create_storage_account(request.user.user_uuid)
        bm = create_bookmark(
            account=account,
            file_id=file_id,
            page_number=serializer.validated_data["page_number"],
            title=serializer.validated_data.get("title", ""),
        )
        return Response(BookmarkSerializer(bm).data, status=status.HTTP_201_CREATED)


class DocumentBookmarkDeleteView(APIView):
    permission_classes = [IsAuthenticated]

    def delete(self, request, file_id, bookmark_id):
        account = get_or_create_storage_account(request.user.user_uuid)
        delete_bookmark(account=account, file_id=file_id, bookmark_id=bookmark_id)
        return Response(status=status.HTTP_204_NO_CONTENT)
