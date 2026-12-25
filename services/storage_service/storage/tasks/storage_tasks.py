import logging
from celery import shared_task
from django.db import transaction
from django.utils import timezone

from storage.models import Document, OutboxEvent, StorageAccount, UploadSession
from storage.services.quota_service import reconcile_account_usage, release_reservation
from storage.services.s3_service import s3_service

logger = logging.getLogger(__name__)


@shared_task(bind=True, max_retries=5, default_retry_backoff=15, retry_backoff_max=300)
def delete_s3_object_task(self, object_key: str, document_id: str | None = None):
    try:
        s3_service.delete_object(object_key)
        if document_id:
            Document.objects.filter(id=document_id, status=Document.Status.DELETING).update(
                status=Document.Status.DELETED
            )
    except Exception as exc:
        logger.warning("S3 deletion retry for doc=%s: %s", document_id, type(exc).__name__)
        raise self.retry(exc=exc)


@shared_task(bind=True, max_retries=3, default_retry_backoff=10, retry_backoff_max=120)
def validate_and_scan_document_task(self, document_id: str, account_id: str):
    """
    Validates uploaded object content (magic bytes / zip-bomb guard) and marks AVAILABLE.
    Emits a 'document.ready' OutboxEvent for future FastAPI AI service consumption.
    """
    with transaction.atomic():
        doc = Document.objects.select_for_update().filter(id=document_id).first()
        if not doc or doc.status not in (Document.Status.UPLOADED, Document.Status.SCANNING):
            return
        doc.status = Document.Status.SCANNING
        doc.save(update_fields=["status", "updated_at"])

    try:
        is_safe = s3_service.validate_object_content(doc.object_key, doc.file_extension)
    except Exception as exc:
        logger.warning("Document validation error doc=%s: %s", document_id, type(exc).__name__)
        raise self.retry(exc=exc)

    with transaction.atomic():
        doc = Document.objects.select_for_update().get(id=document_id)
        if is_safe:
            doc.status = Document.Status.AVAILABLE
            doc.save(update_fields=["status", "updated_at"])
            OutboxEvent.objects.create(
                event_type="document.ready",
                payload={
                    "document_id": str(doc.id),
                    "storage_account_id": str(doc.storage_account_id),
                    "file_extension": doc.file_extension,
                    "size_bytes": doc.size_bytes,
                },
            )
        else:
            doc.status = Document.Status.FAILED
            doc.save(update_fields=["status", "updated_at"])
            OutboxEvent.objects.create(
                event_type="s3.delete_object",
                payload={"object_key": doc.object_key, "document_id": str(doc.id)},
            )


@shared_task
def cleanup_expired_upload_sessions():
    now = timezone.now()
    expired_ids = list(
        UploadSession.objects.filter(
            status=UploadSession.Status.PENDING,
            expires_at__lte=now,
        ).values_list("id", flat=True)[:200]
    )
    for session_id in expired_ids:
        with transaction.atomic():
            session = UploadSession.objects.select_for_update().filter(id=session_id).first()
            if not session or session.status != UploadSession.Status.PENDING:
                continue
            session.status = UploadSession.Status.EXPIRED
            session.save(update_fields=["status"])
            doc = Document.objects.select_for_update().get(id=session.document_id)
            doc.status = Document.Status.FAILED
            doc.save(update_fields=["status", "updated_at"])
            release_reservation(session.storage_account_id, session.reserved_bytes)
            OutboxEvent.objects.create(
                event_type="s3.delete_object",
                payload={"object_key": doc.object_key, "document_id": str(doc.id)},
            )
    return len(expired_ids)


@shared_task
def retry_deleting_documents():
    docs = list(Document.objects.filter(status=Document.Status.DELETING).values("id", "object_key")[:200])
    for doc in docs:
        delete_s3_object_task.delay(doc["object_key"], str(doc["id"]))
    return len(docs)


@shared_task
def dispatch_outbox_events():
    events = list(
        OutboxEvent.objects.filter(status=OutboxEvent.Status.PENDING)
        .order_by("created_at")[:100]
    )
    dispatched = 0
    for event in events:
        try:
            if event.event_type == "s3.delete_object":
                delete_s3_object_task.delay(
                    event.payload["object_key"],
                    event.payload.get("document_id"),
                )
            elif event.event_type == "document.validate_and_scan":
                validate_and_scan_document_task.delay(
                    event.payload["document_id"],
                    event.payload["account_id"],
                )
            elif event.event_type == "document.ready":
                # Placeholder hook for future FastAPI AI service event bus
                logger.info("Document ready event emitted for doc=%s", event.payload.get("document_id"))

            event.status = OutboxEvent.Status.DISPATCHED
            event.processed_at = timezone.now()
            event.save(update_fields=["status", "processed_at"])
            dispatched += 1
        except Exception as exc:
            event.attempts += 1
            event.last_error = str(exc)[:500]
            if event.attempts >= 5:
                event.status = OutboxEvent.Status.FAILED
            event.save(update_fields=["attempts", "last_error", "status"])
    return dispatched


@shared_task
def reconcile_storage_usage():
    count = 0
    for account_id in StorageAccount.objects.values_list("id", flat=True).iterator():
        reconcile_account_usage(account_id)
        count += 1
    return count
