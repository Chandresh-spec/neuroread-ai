import uuid
from datetime import timedelta
import pytest
from django.utils import timezone

from storage.models import Document, OutboxEvent, StorageAccount, UploadSession
from storage.services.quota_service import get_or_create_storage_account, reconcile_account_usage
from storage.tasks.storage_tasks import (
    cleanup_expired_upload_sessions,
    validate_and_scan_document_task,
)


@pytest.mark.django_db
def test_initial_500mb_quota_and_plans(client_a):
    res = client_a.get("/api/storage/quota/")
    assert res.status_code == 200
    data = res.data
    assert data["total_bytes"] == 500 * 1024 * 1024
    assert data["used_bytes"] == 0
    assert data["reserved_bytes"] == 0
    assert data["available_bytes"] == 500 * 1024 * 1024
    assert data["plan"]["slug"] == "free"

    plans_res = client_a.get("/api/storage/plans/")
    assert plans_res.status_code == 200
    slugs = [p["slug"] for p in plans_res.data]
    assert slugs == ["free", "basic", "plus", "premium"]


@pytest.mark.django_db
def test_upload_initiate_complete_validate_and_download(client_a, mock_s3):
    # Initiate
    init_res = client_a.post(
        "/api/files/upload/initiate/",
        {"filename": "guide.pdf", "mime_type": "application/pdf", "file_size_bytes": 1024},
        format="json",
        HTTP_IDEMPOTENCY_KEY="idem-key-1",
    )
    assert init_res.status_code == 201
    session_id = init_res.data["upload_session_id"]
    file_id = init_res.data["file_id"]

    # Quota reserved
    quota = client_a.get("/api/storage/quota/").data
    assert quota["reserved_bytes"] == 1024
    assert quota["used_bytes"] == 0

    # Complete upload
    comp_res = client_a.post(
        "/api/files/upload/complete/",
        {"upload_session_id": session_id},
        format="json",
    )
    assert comp_res.status_code == 200
    assert comp_res.data["status"] == Document.Status.UPLOADED

    # Duplicate completion is idempotent (must not double-count used_bytes)
    comp_dup = client_a.post(
        "/api/files/upload/complete/",
        {"upload_session_id": session_id},
        format="json",
    )
    assert comp_dup.status_code == 200
    quota_after = client_a.get("/api/storage/quota/").data
    assert quota_after["reserved_bytes"] == 0
    assert quota_after["used_bytes"] == 1024

    # Download blocked before AVAILABLE
    dl_early = client_a.get(f"/api/files/{file_id}/download/")
    assert dl_early.status_code == 409

    # Run validation/scan task -> marks AVAILABLE & emits document.ready outbox event
    validate_and_scan_document_task(file_id, quota_after["id"])
    doc = Document.objects.get(id=file_id)
    assert doc.status == Document.Status.AVAILABLE
    assert OutboxEvent.objects.filter(event_type="document.ready").exists()

    # Download now succeeds
    dl_res = client_a.get(f"/api/files/{file_id}/download/")
    assert dl_res.status_code == 200
    assert "url" in dl_res.data


@pytest.mark.django_db
def test_idempotency_conflict_and_replay(client_a, mock_s3):
    r1 = client_a.post(
        "/api/files/upload/initiate/",
        {"filename": "notes.txt", "mime_type": "text/plain", "file_size_bytes": 512},
        format="json",
        HTTP_IDEMPOTENCY_KEY="same-key",
    )
    assert r1.status_code == 201

    # Same key + same payload -> same session, no double reservation
    r2 = client_a.post(
        "/api/files/upload/initiate/",
        {"filename": "notes.txt", "mime_type": "text/plain", "file_size_bytes": 512},
        format="json",
        HTTP_IDEMPOTENCY_KEY="same-key",
    )
    assert r2.status_code == 201
    assert r2.data["upload_session_id"] == r1.data["upload_session_id"]
    assert client_a.get("/api/storage/quota/").data["reserved_bytes"] == 512

    # Same key + different payload -> 409 Conflict
    r3 = client_a.post(
        "/api/files/upload/initiate/",
        {"filename": "other.txt", "mime_type": "text/plain", "file_size_bytes": 1024},
        format="json",
        HTTP_IDEMPOTENCY_KEY="same-key",
    )
    assert r3.status_code == 409


@pytest.mark.django_db
def test_invalid_file_type_and_quota_exceeded(client_a, user_a, mock_s3):
    bad = client_a.post(
        "/api/files/upload/initiate/",
        {"filename": "malware.exe", "mime_type": "application/octet-stream", "file_size_bytes": 100},
        format="json",
    )
    assert bad.status_code == 400

    # Reduce user's available space to 100 bytes
    acc = get_or_create_storage_account(user_a.user_uuid)
    acc.total_bytes = 100
    acc.save(update_fields=["total_bytes"])

    over = client_a.post(
        "/api/files/upload/initiate/",
        {"filename": "big.pdf", "mime_type": "application/pdf", "file_size_bytes": 200},
        format="json",
    )
    assert over.status_code == 413


@pytest.mark.django_db
def test_idor_protection_and_delete_idempotency(client_a, client_b, mock_s3):
    init = client_a.post(
        "/api/files/upload/initiate/",
        {"filename": "secret.pdf", "mime_type": "application/pdf", "file_size_bytes": 1024},
        format="json",
    )
    sid = init.data["upload_session_id"]
    fid = init.data["file_id"]
    client_a.post("/api/files/upload/complete/", {"upload_session_id": sid}, format="json")

    # User B cannot view, rename, or delete User A's document
    assert client_b.get(f"/api/files/{fid}/").status_code == 404
    assert client_b.patch(f"/api/files/{fid}/", {"display_name": "hacked.pdf"}, format="json").status_code == 404
    assert client_b.delete(f"/api/files/{fid}/").status_code == 404

    # Rename works for owner
    ren = client_a.patch(f"/api/files/{fid}/", {"display_name": "renamed.pdf"}, format="json")
    assert ren.status_code == 200
    assert ren.data["display_name"] == "renamed.pdf"

    # Double delete does not decrement below 0
    assert client_a.delete(f"/api/files/{fid}/").status_code == 204
    assert client_a.delete(f"/api/files/{fid}/").status_code == 204
    assert client_a.get("/api/storage/quota/").data["used_bytes"] == 0


@pytest.mark.django_db
def test_reading_progress_and_bookmarks(client_a, mock_s3):
    init = client_a.post(
        "/api/files/upload/initiate/",
        {"filename": "book.epub", "mime_type": "application/epub+zip", "file_size_bytes": 1024},
        format="json",
    )
    fid = init.data["file_id"]

    prog = client_a.patch(
        f"/api/files/{fid}/progress/",
        {"current_page": 25, "total_pages": 100},
        format="json",
    )
    assert prog.status_code == 200
    assert prog.data["progress_percentage"] == "25.00"

    bm = client_a.post(
        f"/api/files/{fid}/bookmarks/",
        {"page_number": 25, "title": "Key insight"},
        format="json",
    )
    assert bm.status_code == 201
    bm_id = bm.data["id"]

    bm_list = client_a.get(f"/api/files/{fid}/bookmarks/")
    assert len(bm_list.data) == 1

    assert client_a.delete(f"/api/files/{fid}/bookmarks/{bm_id}/").status_code == 204
    assert len(client_a.get(f"/api/files/{fid}/bookmarks/").data) == 0


@pytest.mark.django_db
def test_expired_session_cleanup_and_reconciliation(client_a, user_a, mock_s3):
    init = client_a.post(
        "/api/files/upload/initiate/",
        {"filename": "abandoned.pdf", "mime_type": "application/pdf", "file_size_bytes": 2048},
        format="json",
    )
    sid = init.data["upload_session_id"]

    # Force expiry
    UploadSession.objects.filter(id=sid).update(expires_at=timezone.now() - timedelta(minutes=1))
    cleaned = cleanup_expired_upload_sessions()
    assert cleaned == 1

    quota = client_a.get("/api/storage/quota/").data
    assert quota["reserved_bytes"] == 0

    # Simulate drift and reconcile
    acc = StorageAccount.objects.get(user_uuid=user_a.user_uuid)
    acc.used_bytes = 99999
    acc.save(update_fields=["used_bytes"])
    diff = reconcile_account_usage(acc.id)
    assert diff["old_used"] == 99999
    assert diff["new_used"] == 0
