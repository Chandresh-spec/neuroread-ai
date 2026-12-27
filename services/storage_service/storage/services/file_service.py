import uuid
from decimal import Decimal
from typing import Optional

from django.db import transaction
from django.utils import timezone

from storage.exceptions import InvalidStateError, StorageError
from storage.models import Bookmark, Document, FileAuditLog, OutboxEvent, ReadingProgress, StorageAccount
from storage.services.cloudfront_signer import get_signed_pdf_url
from storage.services.quota_service import decrement_used_bytes
from storage.services.s3_service import s3_service, sanitize_filename


def get_owned_document(account: StorageAccount, file_id: uuid.UUID, allow_non_available: bool = False) -> Document:
    doc = (
        Document.objects.select_related("reading_progress")
        .filter(id=file_id, storage_account=account)
        .exclude(status=Document.Status.DELETED)
        .first()
    )
    if not doc:
        raise StorageError("Document not found.", code="NOT_FOUND", status_code=404)
    if not allow_non_available and doc.status != Document.Status.AVAILABLE:
        raise InvalidStateError(detail=f"Document is not available yet (status: {doc.status}).")
    return doc


def rename_document(
    account: StorageAccount,
    file_id: uuid.UUID,
    display_name: Optional[str] = None,
    is_bookmarked: Optional[bool] = None,
    request_id: str = "",
    ip_address: Optional[str] = None,
    user_agent: str = "",
) -> Document:
    doc = get_owned_document(account, file_id, allow_non_available=True)
    update_fields = ["updated_at"]
    if display_name is not None:
        cleaned = sanitize_filename(display_name)
        doc.display_name = cleaned
        update_fields.append("display_name")
    if is_bookmarked is not None:
        doc.is_bookmarked = is_bookmarked
        update_fields.append("is_bookmarked")
    doc.save(update_fields=update_fields)

    FileAuditLog.objects.create(
        storage_account=account,
        document=doc,
        action="document_updated",
        request_id=request_id,
        ip_address=ip_address,
        user_agent=user_agent[:512],
        metadata={"updated_fields": update_fields},
    )
    return doc


def delete_document(
    account: StorageAccount,
    file_id: uuid.UUID,
    request_id: str = "",
    ip_address: Optional[str] = None,
    user_agent: str = "",
) -> None:
    """Concurrency-safe soft delete + quota decrement + outbox S3 deletion."""
    with transaction.atomic():
        doc = (
            Document.objects.select_for_update()
            .filter(id=file_id, storage_account=account)
            .first()
        )
        if not doc:
            raise StorageError("Document not found.", code="NOT_FOUND", status_code=404)

        if doc.status in (Document.Status.DELETING, Document.Status.DELETED):
            return

        size_to_free = doc.size_bytes if doc.status in (
            Document.Status.UPLOADED,
            Document.Status.SCANNING,
            Document.Status.AVAILABLE,
        ) else 0

        doc.status = Document.Status.DELETING
        doc.deleted_at = timezone.now()
        doc.save(update_fields=["status", "deleted_at", "updated_at"])

        if size_to_free > 0:
            decrement_used_bytes(account.id, size_to_free)

        OutboxEvent.objects.create(
            event_type="s3.delete_object",
            payload={"object_key": doc.object_key, "document_id": str(doc.id)},
        )

        FileAuditLog.objects.create(
            storage_account=account,
            document=doc,
            action="document_deleted",
            request_id=request_id,
            ip_address=ip_address,
            user_agent=user_agent[:512],
            metadata={"freed_bytes": size_to_free},
        )


def generate_read_link(
    account: StorageAccount,
    file_id: uuid.UUID,
    request_id: str = "",
    ip_address: Optional[str] = None,
    user_agent: str = "",
    is_refresh: bool = False,
) -> tuple[str, str]:
    """Verify ownership and generate a temporary signed URL (CloudFront when configured, else S3) for PDF.js."""
    doc = get_owned_document(account, file_id, allow_non_available=False)
    url, provider = get_signed_pdf_url(
        object_key=doc.object_key,
        download_filename=doc.display_name,
        inline=True,
    )
    FileAuditLog.objects.create(
        storage_account=account,
        document=doc,
        action="document_read_url_refresh" if is_refresh else "document_read_url",
        request_id=request_id,
        ip_address=ip_address,
        user_agent=user_agent[:512],
        metadata={"provider": provider},  # Never log signed URLs
    )
    return url, provider


def generate_download_link(
    account: StorageAccount,
    file_id: uuid.UUID,
    inline: bool = False,
    request_id: str = "",
    ip_address: Optional[str] = None,
    user_agent: str = "",
) -> str:
    if inline:
        url, _ = generate_read_link(
            account=account,
            file_id=file_id,
            request_id=request_id,
            ip_address=ip_address,
            user_agent=user_agent,
        )
        return url

    doc = get_owned_document(account, file_id, allow_non_available=False)
    url = s3_service.create_presigned_download_url(
        object_key=doc.object_key,
        download_filename=doc.display_name,
        inline=False,
    )
    FileAuditLog.objects.create(
        storage_account=account,
        document=doc,
        action="document_download_url",
        request_id=request_id,
        ip_address=ip_address,
        user_agent=user_agent[:512],
        metadata={"provider": "s3"},  # Never log presigned URLs
    )
    return url


def upsert_reading_progress(
    account: StorageAccount,
    file_id: uuid.UUID,
    current_page: int,
    total_pages: int,
) -> ReadingProgress:
    doc = get_owned_document(account, file_id, allow_non_available=True)
    safe_total = max(1, total_pages)
    safe_current = max(1, min(current_page, safe_total))
    pct = (Decimal(safe_current) / Decimal(safe_total) * Decimal(100)).quantize(Decimal("0.01"))
    progress, _ = ReadingProgress.objects.update_or_create(
        document=doc,
        defaults={
            "current_page": safe_current,
            "total_pages": safe_total,
            "progress_percentage": pct,
        },
    )
    return progress


def create_bookmark(account: StorageAccount, file_id: uuid.UUID, page_number: int, title: str = "") -> Bookmark:
    doc = get_owned_document(account, file_id, allow_non_available=True)
    return Bookmark.objects.create(
        document=doc,
        page_number=max(1, page_number),
        title=(title or "").strip()[:255],
    )


def delete_bookmark(account: StorageAccount, file_id: uuid.UUID, bookmark_id: uuid.UUID) -> None:
    doc = get_owned_document(account, file_id, allow_non_available=True)
    deleted, _ = Bookmark.objects.filter(id=bookmark_id, document=doc).delete()
    if not deleted:
        raise StorageError("Bookmark not found.", code="NOT_FOUND", status_code=404)
