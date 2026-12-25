from django.urls import path

from storage.views.document_views import (
    DocumentBookmarkDeleteView,
    DocumentBookmarksView,
    DocumentDetailView,
    DocumentDownloadView,
    DocumentListView,
    DocumentProgressView,
    DocumentReadView,
)
from storage.views.storage_views import (
    StoragePlansView,
    StorageQuotaView,
    StorageSubscriptionView,
)
from storage.views.upload_views import (
    UploadAbortView,
    UploadCompleteView,
    UploadInitiateView,
)

urlpatterns = [
    # Storage APIs
    path("storage/quota/", StorageQuotaView.as_view(), name="storage-quota"),
    path("storage/plans/", StoragePlansView.as_view(), name="storage-plans"),
    path("storage/subscription/", StorageSubscriptionView.as_view(), name="storage-subscription"),
    # Upload APIs
    path("files/upload/initiate/", UploadInitiateView.as_view(), name="upload-initiate"),
    path("files/upload/complete/", UploadCompleteView.as_view(), name="upload-complete"),
    path("files/upload/abort/", UploadAbortView.as_view(), name="upload-abort"),
    # File APIs
    path("files/", DocumentListView.as_view(), name="file-list"),
    path("files/<uuid:file_id>/", DocumentDetailView.as_view(), name="file-detail"),
    path("files/<uuid:file_id>/download/", DocumentDownloadView.as_view(), name="file-download"),
    path("files/<uuid:file_id>/read/", DocumentReadView.as_view(), name="file-read"),
    # Reading & Bookmark APIs
    path("files/<uuid:file_id>/progress/", DocumentProgressView.as_view(), name="file-progress"),
    path("files/<uuid:file_id>/bookmarks/", DocumentBookmarksView.as_view(), name="file-bookmarks"),
    path(
        "files/<uuid:file_id>/bookmarks/<uuid:bookmark_id>/",
        DocumentBookmarkDeleteView.as_view(),
        name="file-bookmark-delete",
    ),
]
