from django.db.models import Q, QuerySet
from storage.models import Document, StorageAccount

ALLOWED_SORTS = {
    "recent": "-created_at",
    "oldest": "created_at",
    "name": "display_name",
    "name_desc": "-display_name",
    "size": "-size_bytes",
    "size_asc": "size_bytes",
}


def list_user_documents(
    account: StorageAccount,
    search: str = "",
    file_type: str = "",
    sort_by: str = "recent",
    bookmarked_only: bool = False,
) -> QuerySet[Document]:
    qs = (
        Document.objects.select_related("reading_progress")
        .filter(storage_account=account)
        .exclude(status__in=[Document.Status.DELETED, Document.Status.DELETING])
    )
    if search:
        qs = qs.filter(Q(display_name__icontains=search) | Q(original_filename__icontains=search))
    if file_type and file_type.lower() != "all":
        qs = qs.filter(file_extension=file_type.lower().lstrip("."))
    if bookmarked_only:
        qs = qs.filter(is_bookmarked=True)

    order_field = ALLOWED_SORTS.get(sort_by, "-created_at")
    return qs.order_by(order_field)
