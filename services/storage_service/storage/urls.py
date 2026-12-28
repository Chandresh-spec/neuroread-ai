from django.urls import path

from storage.views.document_views import (
    DocumentBookmarkDeleteView,
    DocumentBookmarksView,
    DocumentDetailView,
    DocumentDownloadView,
    DocumentListView,
    DocumentProgressView,
    DocumentReadRefreshView,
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
from storage.views.book_views import (
    AdminBookConfirmUploadView,
    AdminBookDetailView,
    AdminBookListCreateView,
    AdminBookStatsView,
    AdminBookUploadUrlView,
    AdminBookWorkflowView,
    StoreBookAccessView,
    StoreBookCommentDeleteView,
    StoreBookCommentsView,
    StoreBookDetailView,
    StoreBookListView,
    StoreBookReadRefreshView,
    StoreBookReadView,
    StoreCategoriesView,
    StoreFeaturedBooksView,
    StoreTrendingBooksView,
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
    path("files/<uuid:file_id>/read/refresh/", DocumentReadRefreshView.as_view(), name="file-read-refresh"),
    # Reading & Bookmark APIs
    path("files/<uuid:file_id>/progress/", DocumentProgressView.as_view(), name="file-progress"),
    path("files/<uuid:file_id>/bookmarks/", DocumentBookmarksView.as_view(), name="file-bookmarks"),
    path(
        "files/<uuid:file_id>/bookmarks/<uuid:bookmark_id>/",
        DocumentBookmarkDeleteView.as_view(),
        name="file-bookmark-delete",
    ),
    # Admin Book Management APIs
    path("admin/books/stats/", AdminBookStatsView.as_view(), name="admin-book-stats"),
    path("admin/books/", AdminBookListCreateView.as_view(), name="admin-book-list-create"),
    path("admin/books/<uuid:book_id>/", AdminBookDetailView.as_view(), name="admin-book-detail"),
    path("admin/books/<uuid:book_id>/upload-url/", AdminBookUploadUrlView.as_view(), name="admin-book-upload-url"),
    path("admin/books/<uuid:book_id>/confirm-upload/", AdminBookConfirmUploadView.as_view(), name="admin-book-confirm-upload"),
    path("admin/books/<uuid:book_id>/review/", AdminBookWorkflowView.as_view(action_type="review"), name="admin-book-review"),
    path("admin/books/<uuid:book_id>/publish/", AdminBookWorkflowView.as_view(action_type="publish"), name="admin-book-publish"),
    path("admin/books/<uuid:book_id>/unpublish/", AdminBookWorkflowView.as_view(action_type="unpublish"), name="admin-book-unpublish"),
    path("admin/books/<uuid:book_id>/reject/", AdminBookWorkflowView.as_view(action_type="reject"), name="admin-book-reject"),
    # Public Bookstore APIs
    path("store/books/trending/", StoreTrendingBooksView.as_view(), name="store-books-trending"),
    path("store/books/featured/", StoreFeaturedBooksView.as_view(), name="store-books-featured"),
    path("store/books/categories/", StoreCategoriesView.as_view(), name="store-books-categories"),
    path("store/books/", StoreBookListView.as_view(), name="store-books-list"),
    path("store/books/<slug:slug>/access/", StoreBookAccessView.as_view(), name="store-book-access"),
    path("store/books/<slug:slug>/comments/", StoreBookCommentsView.as_view(), name="store-book-comments"),
    path(
        "store/books/<slug:slug>/comments/<uuid:comment_id>/",
        StoreBookCommentDeleteView.as_view(),
        name="store-book-comment-delete",
    ),
    path("store/books/<slug:slug>/read/", StoreBookReadView.as_view(), name="store-book-read"),
    path("store/books/<slug:slug>/read/refresh/", StoreBookReadRefreshView.as_view(), name="store-book-read-refresh"),
    path("store/books/<slug:slug>/", StoreBookDetailView.as_view(), name="store-book-detail"),
]
