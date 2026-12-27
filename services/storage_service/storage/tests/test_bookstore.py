import uuid
from unittest.mock import patch
import pytest
from rest_framework.test import APIClient

from storage.auth.jwt_auth import AuthenticatedUser
from storage.models import Book


@pytest.fixture
def admin_client():
    admin = AuthenticatedUser(
        user_uuid=uuid.UUID("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"),
        role="admin",
    )
    c = APIClient()
    c.force_authenticate(user=admin)
    return c


@pytest.fixture
def mock_book_s3():
    with patch("storage.views.book_views.s3_service") as mock_s3, \
         patch("storage.services.cloudfront_signer.s3_service") as mock_cf_s3, \
         patch("storage.serializers.book.s3_service") as mock_ser_s3:
        mock_s3.create_presigned_post.return_value = {
            "url": "https://mock-bucket.s3.ap-southeast-2.amazonaws.com/",
            "fields": {"key": "bookstore/books/test/pdf/book.pdf"},
        }
        mock_s3.head_object.return_value = {"ContentLength": 2048, "ContentType": "application/pdf"}
        mock_s3.create_presigned_download_url.return_value = "https://mock-bucket.s3.ap-southeast-2.amazonaws.com/read"
        mock_cf_s3.create_presigned_download_url.return_value = "https://mock-bucket.s3.ap-southeast-2.amazonaws.com/read"
        mock_ser_s3.create_presigned_download_url.return_value = "https://mock-bucket.s3.ap-southeast-2.amazonaws.com/cover"
        yield mock_s3


@pytest.mark.django_db
def test_admin_only_permissions(client_a):
    assert client_a.get("/api/admin/books/").status_code == 403
    assert client_a.get("/api/admin/books/stats/").status_code == 403


@pytest.mark.django_db
def test_full_admin_to_public_bookstore_workflow(admin_client, client_a, mock_book_s3):
    # 1. Admin creates draft book
    create = admin_client.post(
        "/api/admin/books/",
        {
            "title": "Focus Architecture",
            "author": "Jane Reader",
            "description": "Deep guide to calm reading.",
            "category_name": "Productivity",
            "is_free": True,
            "is_featured": True,
            "status": "DRAFT",
        },
        format="json",
    )
    assert create.status_code == 201
    book_id = create.data["id"]
    slug = create.data["slug"]

    # Draft must NOT appear in public bookstore
    assert client_a.get("/api/store/books/").data == []

    # 2. Admin generates S3 upload URL & confirms PDF
    up_url = admin_client.post(
        f"/api/admin/books/{book_id}/upload-url/",
        {"kind": "pdf", "filename": "focus.pdf", "mime_type": "application/pdf", "file_size_bytes": 2048},
        format="json",
    )
    assert up_url.status_code == 200
    object_key = up_url.data["object_key"]
    assert object_key.startswith(f"bookstore/books/{book_id}/pdf/")

    conf = admin_client.post(
        f"/api/admin/books/{book_id}/confirm-upload/",
        {"kind": "pdf", "object_key": object_key, "filename": "focus.pdf"},
        format="json",
    )
    assert conf.status_code == 200
    assert conf.data["has_pdf"] is True

    # 3. Submit for review, then Approve & Publish
    rev = admin_client.post(f"/api/admin/books/{book_id}/review/", {"status": "PENDING_REVIEW"}, format="json")
    assert rev.status_code == 200
    pub = admin_client.post(f"/api/admin/books/{book_id}/publish/", {}, format="json")
    assert pub.status_code == 200
    assert pub.data["status"] == Book.Status.PUBLISHED

    # 4. Published book automatically appears in public bookstore & featured
    store_list = client_a.get("/api/store/books/")
    assert len(store_list.data) == 1
    assert store_list.data[0]["slug"] == slug
    assert len(client_a.get("/api/store/books/featured/").data) == 1

    # 5. User can access free book & get short-lived signed read URL
    acc = client_a.post(f"/api/store/books/{slug}/access/", {}, format="json")
    assert acc.status_code == 200
    assert "url" in acc.data

    # 6. Admin unpublishes -> disappears from public bookstore
    admin_client.post(f"/api/admin/books/{book_id}/unpublish/", {}, format="json")
    assert client_a.get("/api/store/books/").data == []

    # 7. Admin stats reflect counts
    stats = admin_client.get("/api/admin/books/stats/").data
    assert stats["counts"]["total"] == 1
    assert stats["counts"]["published"] == 0
    assert len(stats["recent_activity"]) >= 3
