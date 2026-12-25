import hashlib
import json
import os
import uuid
import logging
from datetime import timedelta
from typing import Any, Dict, Optional

from botocore.exceptions import ClientError
from django.conf import settings
from django.db import transaction
from django.utils import timezone

from storage.exceptions import IdempotencyConflictError, InvalidStateError, StorageError
from storage.models import Document, FileAuditLog, OutboxEvent, StorageAccount, UploadSession
from storage.services.quota_service import commit_reservation, release_reservation, reserve_quota
from storage.services.s3_service import build_object_key, s3_service, sanitize_filename

logger = logging.getLogger(__name__)


def _compute_request_hash(payload: Dict[str, Any]) -> str:
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _validate_upload_request(filename: str, mime_type: str, file_size_bytes: int) -> tuple[str, str]:
    if not filename or ".." in filename or "/" in filename or "\\" in filename:
        raise StorageError("Invalid filename.", code="INVALID_FILENAME")

    ext = os.path.splitext(filename)[1].lower().lstrip(".")
    allowed_mimes = settings.ALLOWED_DOCUMENT_EXTENSIONS.get(ext)
    if not allowed_mimes:
        supported = ", ".join(sorted(settings.ALLOWED_DOCUMENT_EXTENSIONS.keys()))
        raise StorageError(
            f"Unsupported file type '.{ext}'. Allowed types: {supported}.",
            code="UNSUPPORTED_FILE_TYPE",
        )

    normalized_mime = (mime_type or "").split(";")[0].strip().lower()
    if normalized_mime not in allowed_mimes:
        raise StorageError(
            f"MIME type '{normalized_mime}' is not allowed for '.{ext}' files.",
            code="INVALID_MIME_TYPE",
        )

    if file_size_bytes <= 0:
        raise StorageError("File size must be greater than zero.", code="INVALID_FILE_SIZE")

    if file_size_bytes > settings.MAX_UPLOAD_FILE_BYTES:
        raise StorageError(
            f"File exceeds maximum allowed size of {settings.MAX_UPLOAD_FILE_BYTES} bytes.",
            code="FILE_TOO_LARGE",
            status_code=413,
        )

    return ext, normalized_mime


def initiate_upload(
    account: StorageAccount,
    filename: str,
    mime_type: str,
    file_size_bytes: int,
    idempotency_key: Optional[str] = None,
    request_id: str = "",
    ip_address: Optional[str] = None,
    user_agent: str = "",
) -> Dict[str, Any]:
    ext, normalized_mime = _validate_upload_request(filename, mime_type, file_size_bytes)
    req_hash = _compute_request_hash(
        {
            "filename": filename.strip(),
            "mime_type": normalized_mime,
            "file_size_bytes": file_size_bytes,
        }
    )

    with transaction.atomic():
        if idempotency_key:
            existing = (
                UploadSession.objects.select_related("document")
                .filter(storage_account=account, idempotency_key=idempotency_key)
                .first()
            )
            if existing:
                if existing.request_hash != req_hash:
                    raise IdempotencyConflictError()
                if existing.status != UploadSession.Status.PENDING:
                    raise InvalidStateError(
                        detail=f"Upload session for this Idempotency-Key is already {existing.status}."
                    )
                presigned = s3_service.create_presigned_post(
                    object_key=existing.document.object_key,
                    mime_type=existing.document.mime_type,
                    max_bytes=existing.expected_file_size,
                )
                return {
                    "upload_session_id": str(existing.id),
                    "file_id": str(existing.document.id),
                    "upload": presigned,
                    "expires_at": existing.expires_at,
                    "reserved_bytes": existing.reserved_bytes,
                }

        reserve_quota(account.id, file_size_bytes)

        file_id = uuid.uuid4()
        safe_name = sanitize_filename(filename)
        object_key = build_object_key(str(account.user_uuid), str(file_id), safe_name)

        document = Document.objects.create(
            id=file_id,
            storage_account=account,
            original_filename=safe_name,
            display_name=safe_name,
            object_key=object_key,
            size_bytes=0,
            mime_type=normalized_mime,
            file_extension=ext,
            status=Document.Status.PENDING,
        )

        expires_at = timezone.now() + timedelta(seconds=settings.UPLOAD_SESSION_TTL_SECONDS)
        session = UploadSession.objects.create(
            storage_account=account,
            document=document,
            expected_file_size=file_size_bytes,
            reserved_bytes=file_size_bytes,
            idempotency_key=idempotency_key,
            request_hash=req_hash,
            status=UploadSession.Status.PENDING,
            expires_at=expires_at,
        )

        FileAuditLog.objects.create(
            storage_account=account,
            document=document,
            action="upload_initiated",
            request_id=request_id,
            ip_address=ip_address,
            user_agent=user_agent[:512],
            metadata={"session_id": str(session.id), "reserved_bytes": file_size_bytes, "extension": ext},
        )

    # Generate presigned POST outside DB transaction / lock
    presigned = s3_service.create_presigned_post(
        object_key=object_key,
        mime_type=normalized_mime,
        max_bytes=file_size_bytes,
    )

    return {
        "upload_session_id": str(session.id),
        "file_id": str(document.id),
        "upload": presigned,
        "expires_at": expires_at,
        "reserved_bytes": file_size_bytes,
    }


def complete_upload(
    account: StorageAccount,
    upload_session_id: uuid.UUID,
    request_id: str = "",
    ip_address: Optional[str] = None,
    user_agent: str = "",
) -> Document:
    # Step 1: Load session without holding lock across S3 HeadObject call
    session = (
        UploadSession.objects.select_related("document")
        .filter(id=upload_session_id, storage_account=account)
        .first()
    )
    if not session:
        raise StorageError("Upload session not found.", code="NOT_FOUND", status_code=404)

    if session.status == UploadSession.Status.COMPLETED:
        return session.document

    if session.status != UploadSession.Status.PENDING:
        raise InvalidStateError(detail=f"Upload session is {session.status} and cannot be completed.")

    if session.expires_at <= timezone.now():
        abort_upload(account, upload_session_id, reason="expired", request_id=request_id)
        raise InvalidStateError(detail="Upload session has expired.")

    object_key = session.document.object_key

    # Step 2: Verify S3 object OUTSIDE DB lock
    try:
        head = s3_service.head_object(object_key)
    except ClientError as exc:
        logger.warning("S3 HeadObject failed for session=%s: %s", upload_session_id, type(exc).__name__)
        raise StorageError("Uploaded file not found in object storage.", code="OBJECT_NOT_FOUND", status_code=400)

    actual_size = int(head.get("ContentLength", 0))
    etag = str(head.get("ETag", "")).strip('"')

    if actual_size <= 0 or actual_size > session.reserved_bytes:
        # Reject oversized upload and schedule cleanup
        with transaction.atomic():
            locked = UploadSession.objects.select_for_update().get(id=session.id)
            if locked.status == UploadSession.Status.PENDING:
                locked.status = UploadSession.Status.FAILED
                locked.save(update_fields=["status"])
                doc = Document.objects.select_for_update().get(id=locked.document_id)
                doc.status = Document.Status.FAILED
                doc.save(update_fields=["status", "updated_at"])
                release_reservation(account.id, locked.reserved_bytes)
                OutboxEvent.objects.create(
                    event_type="s3.delete_object",
                    payload={"object_key": object_key, "document_id": str(doc.id)},
                )
        raise StorageError(
            "Uploaded file size does not match reservation.",
            code="UPLOAD_SIZE_MISMATCH",
            status_code=400,
        )

    # Step 3: Atomically finalize storage accounting & mark UPLOADED/SCANNING
    with transaction.atomic():
        locked = UploadSession.objects.select_for_update().get(id=session.id)
        if locked.status == UploadSession.Status.COMPLETED:
            return Document.objects.get(id=locked.document_id)
        if locked.status != UploadSession.Status.PENDING:
            raise InvalidStateError(detail=f"Upload session is already {locked.status}.")

        doc = Document.objects.select_for_update().get(id=locked.document_id)
        commit_reservation(account.id, locked.reserved_bytes, actual_size)

        doc.size_bytes = actual_size
        doc.checksum = etag
        doc.status = Document.Status.UPLOADED
        doc.save(update_fields=["size_bytes", "checksum", "status", "updated_at"])

        locked.status = UploadSession.Status.COMPLETED
        locked.completed_at = timezone.now()
        locked.save(update_fields=["status", "completed_at"])

        FileAuditLog.objects.create(
            storage_account=account,
            document=doc,
            action="upload_completed",
            request_id=request_id,
            ip_address=ip_address,
            user_agent=user_agent[:512],
            metadata={"session_id": str(locked.id), "actual_size_bytes": actual_size},
        )

        # Transactional outbox for reliable async validation/scanning & AI document-ready event
        OutboxEvent.objects.create(
            event_type="document.validate_and_scan",
            payload={"document_id": str(doc.id), "account_id": str(account.id)},
        )

    return doc


def abort_upload(
    account: StorageAccount,
    upload_session_id: uuid.UUID,
    reason: str = "aborted",
    request_id: str = "",
    ip_address: Optional[str] = None,
    user_agent: str = "",
) -> UploadSession:
    with transaction.atomic():
        session = (
            UploadSession.objects.select_for_update()
            .filter(id=upload_session_id, storage_account=account)
            .first()
        )
        if not session:
            raise StorageError("Upload session not found.", code="NOT_FOUND", status_code=404)

        if session.status != UploadSession.Status.PENDING:
            return session

        new_status = UploadSession.Status.EXPIRED if reason == "expired" else UploadSession.Status.ABORTED
        session.status = new_status
        session.save(update_fields=["status"])

        doc = Document.objects.select_for_update().get(id=session.document_id)
        doc.status = Document.Status.FAILED
        doc.save(update_fields=["status", "updated_at"])

        release_reservation(account.id, session.reserved_bytes)

        OutboxEvent.objects.create(
            event_type="s3.delete_object",
            payload={"object_key": doc.object_key, "document_id": str(doc.id)},
        )

        FileAuditLog.objects.create(
            storage_account=account,
            document=doc,
            action=f"upload_{reason}",
            request_id=request_id,
            ip_address=ip_address,
            user_agent=user_agent[:512],
            metadata={"session_id": str(session.id), "released_bytes": session.reserved_bytes},
        )

    return session
