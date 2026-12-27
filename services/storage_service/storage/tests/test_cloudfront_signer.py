import uuid
from unittest.mock import patch
from urllib.parse import parse_qs, urlparse

import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from django.test import override_settings
from rest_framework.test import APIClient

from storage.auth.jwt_auth import AuthenticatedUser
from storage.exceptions import StorageError
from storage.models import Book, BookAccess, BookCategory, Document
from storage.services.cloudfront_signer import cloudfront_signer, get_signed_pdf_url
from storage.services.quota_service import get_or_create_storage_account


@pytest.fixture
def ephemeral_pem_path(tmp_path):
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pem_bytes = private_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.TraditionalOpenSSL,
        encryption_algorithm=serialization.NoEncryption(),
    )
    key_file = tmp_path / "cloudfront-private-key.pem"
    key_file.write_bytes(pem_bytes)
    cloudfront_signer.clear_cached_key()
    yield str(key_file)
    cloudfront_signer.clear_cached_key()


def test_generate_signed_url_produces_valid_cloudfront_params(ephemeral_pem_path):
    with override_settings(
        CLOUDFRONT_DOMAIN="d5s8n85m56i8a.cloudfront.net",
        CLOUDFRONT_KEY_PAIR_ID="K3VCXE4SN1SVES",
        CLOUDFRONT_PRIVATE_KEY_PATH=ephemeral_pem_path,
        CLOUDFRONT_SIGNED_URL_TTL=300,
    ):
        url = cloudfront_signer.generate_signed_url(
            "bookstore/books/123/pdf/my book.pdf",
            expires_in=120,
        )
        parsed = urlparse(url)
        qs = parse_qs(parsed.query)

        assert parsed.scheme == "https"
        assert parsed.netloc == "d5s8n85m56i8a.cloudfront.net"
        assert parsed.path == "/bookstore/books/123/pdf/my%20book.pdf"
        assert qs["Key-Pair-Id"] == ["K3VCXE4SN1SVES"]
        assert "Expires" in qs and qs["Expires"][0].isdigit()
        assert "Signature" in qs and len(qs["Signature"][0]) > 40


def test_get_signed_pdf_url_falls_back_to_s3_when_unconfigured():
    with override_settings(
        CLOUDFRONT_DOMAIN=None,
        CLOUDFRONT_KEY_PAIR_ID=None,
        CLOUDFRONT_PRIVATE_KEY_PATH=None,
    ), patch("storage.services.cloudfront_signer.s3_service") as mock_s3:
        mock_s3.create_presigned_download_url.return_value = "https://s3.example.com/signed.pdf"
        url, provider = get_signed_pdf_url("users/u1/documents/d1/test.pdf", "test.pdf", inline=True)
        assert provider == "s3"
        assert url == "https://s3.example.com/signed.pdf"


def test_missing_private_key_raises_clean_storage_error(tmp_path):
    missing_path = str(tmp_path / "does-not-exist.pem")
    cloudfront_signer.clear_cached_key()
    with override_settings(
        CLOUDFRONT_DOMAIN="d5s8n85m56i8a.cloudfront.net",
        CLOUDFRONT_KEY_PAIR_ID="K3VCXE4SN1SVES",
        CLOUDFRONT_PRIVATE_KEY_PATH=missing_path,
    ):
        with pytest.raises(StorageError) as exc_info:
            cloudfront_signer.generate_signed_url("bookstore/books/123/pdf/test.pdf")
        assert exc_info.value.default_code == "CLOUDFRONT_KEY_MISSING"


@pytest.mark.django_db
def test_bookstore_read_and_refresh_enforce_access_control(client_a, ephemeral_pem_path):
    category = BookCategory.objects.create(name="Fiction")
    paid_book = Book.objects.create(
        title="Paid Book",
        author="Author",
        category=category,
        status=Book.Status.PUBLISHED,
        is_free=False,
        pdf_object_key="bookstore/books/paid/pdf/paid.pdf",
        pdf_filename="paid.pdf",
        uploaded_by_uuid=uuid.UUID("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"),
    )
    free_book = Book.objects.create(
        title="Free Book",
        author="Author",
        category=category,
        status=Book.Status.PUBLISHED,
        is_free=True,
        pdf_object_key="bookstore/books/free/pdf/free.pdf",
        pdf_filename="free.pdf",
        uploaded_by_uuid=uuid.UUID("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"),
    )

    with override_settings(
        CLOUDFRONT_DOMAIN="d5s8n85m56i8a.cloudfront.net",
        CLOUDFRONT_KEY_PAIR_ID="K3VCXE4SN1SVES",
        CLOUDFRONT_PRIVATE_KEY_PATH=ephemeral_pem_path,
        CLOUDFRONT_SIGNED_URL_TTL=300,
    ):
        # Unauthenticated rejected
        anon = APIClient()
        assert anon.get(f"/api/store/books/{free_book.slug}/read/").status_code == 401
        assert anon.post(f"/api/store/books/{free_book.slug}/read/refresh/").status_code == 401

        # Paid book without purchase -> 403 on both read & refresh
        assert client_a.get(f"/api/store/books/{paid_book.slug}/read/").status_code == 403
        assert client_a.post(f"/api/store/books/{paid_book.slug}/read/refresh/").status_code == 403

        # Free book -> CloudFront signed URL on both read & refresh
        res = client_a.get(f"/api/store/books/{free_book.slug}/read/")
        assert res.status_code == 200
        assert res.data["provider"] == "cloudfront"
        assert "d5s8n85m56i8a.cloudfront.net" in res.data["url"]
        assert "Key-Pair-Id=K3VCXE4SN1SVES" in res.data["url"]

        ref = client_a.post(f"/api/store/books/{free_book.slug}/read/refresh/")
        assert ref.status_code == 200
        assert ref.data["provider"] == "cloudfront"
        assert "Signature=" in ref.data["url"]

        # Purchased paid book -> allowed
        BookAccess.objects.create(
            user_uuid=uuid.UUID("11111111-1111-1111-1111-111111111111"),
            book=paid_book,
            access_type="PURCHASED",
        )
        paid_ref = client_a.post(f"/api/store/books/{paid_book.slug}/read/refresh/")
        assert paid_ref.status_code == 200
        assert paid_ref.data["provider"] == "cloudfront"


@pytest.mark.django_db
def test_personal_document_read_and_refresh_enforce_ownership(client_a, client_b, ephemeral_pem_path):
    user_a_uuid = uuid.UUID("11111111-1111-1111-1111-111111111111")
    account_a = get_or_create_storage_account(user_a_uuid)
    doc = Document.objects.create(
        storage_account=account_a,
        display_name="private.pdf",
        original_filename="private.pdf",
        file_extension="pdf",
        mime_type="application/pdf",
        size_bytes=1024,
        object_key=f"users/{user_a_uuid}/documents/{uuid.uuid4()}/private.pdf",
        status=Document.Status.AVAILABLE,
    )

    with override_settings(
        CLOUDFRONT_DOMAIN="d5s8n85m56i8a.cloudfront.net",
        CLOUDFRONT_KEY_PAIR_ID="K3VCXE4SN1SVES",
        CLOUDFRONT_PRIVATE_KEY_PATH=ephemeral_pem_path,
        CLOUDFRONT_SIGNED_URL_TTL=300,
    ):
        # Owner gets CloudFront signed URL on read & refresh
        read_res = client_a.get(f"/api/files/{doc.id}/read/")
        assert read_res.status_code == 200
        assert read_res.data["provider"] == "cloudfront"
        assert "d5s8n85m56i8a.cloudfront.net" in read_res.data["url"]

        refresh_res = client_a.post(f"/api/files/{doc.id}/read/refresh/")
        assert refresh_res.status_code == 200
        assert refresh_res.data["provider"] == "cloudfront"
        assert "Key-Pair-Id=K3VCXE4SN1SVES" in refresh_res.data["url"]

        # Another user cannot read or refresh
        assert client_b.get(f"/api/files/{doc.id}/read/").status_code == 404
        assert client_b.post(f"/api/files/{doc.id}/read/refresh/").status_code == 404
