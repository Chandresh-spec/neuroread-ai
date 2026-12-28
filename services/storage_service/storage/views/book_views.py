import logging
import re
from django.conf import settings
from django.db import transaction
from django.db.models import Count, F, Q
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from storage.auth.permissions import IsAdminRole
from storage.exceptions import InvalidStateError, StorageError
from storage.models import Book, BookAccess, BookActivityLog, BookCategory, BookComment, OutboxEvent
from storage.serializers.book import (
    AdminBookSerializer,
    AdminBookWriteSerializer,
    BookActivityLogSerializer,
    BookCategorySerializer,
    BookCommentCreateSerializer,
    BookCommentSerializer,
    BookConfirmUploadSerializer,
    BookUploadUrlSerializer,
    PublicBookSerializer,
)
from storage.services.cache_service import (
    get_trending_books_cache,
    invalidate_trending_books_cache,
    set_trending_books_cache,
)
from storage.services.cloudfront_signer import get_signed_pdf_url
from storage.services.s3_service import build_book_object_key, s3_service, sanitize_filename

logger = logging.getLogger(__name__)

COVER_ALLOWED_MIMES = {"image/jpeg", "image/png", "image/webp"}
MAX_COVER_BYTES = 10 * 1024 * 1024
MAX_BOOK_PDF_BYTES = 200 * 1024 * 1024

DEFAULT_CATEGORIES = [
    "Fiction",
    "Non-Fiction",
    "Biography & Memoir",
    "Self-Help & Personal Development",
    "Business & Finance",
    "Education & Textbooks",
    "Science & Mathematics",
    "Technology & Computers",
    "History & Archaeology",
    "Philosophy & Psychology",
    "Health, Fitness & Medicine",
    "Religion & Spirituality",
    "Poetry & Literary Collections",
    "Arts, Music & Photography",
    "Politics, Law & Social Sciences",
    "Children & Young Readers",
    "Young Adult (YA)",
    "Comics, Manga & Graphic Novels",
    "Travel, Nature & Geography",
    "Lifestyle, Hobbies & Reference",
]


def _ensure_default_categories():
    existing = set(BookCategory.objects.filter(name__in=DEFAULT_CATEGORIES).values_list("name", flat=True))
    missing = [BookCategory(name=name) for name in DEFAULT_CATEGORIES if name not in existing]
    if missing:
        BookCategory.objects.bulk_create(missing, ignore_conflicts=True)


def _get_initials(text: str) -> str:
    return "".join(word[0].lower() for word in re.findall(r"[A-Za-z0-9]+", text or ""))


def _book_matches_search(book: Book, search: str) -> bool:
    query = (search or "").strip().lower()
    if not query:
        return True

    searchable_parts = [
        book.title or "",
        book.subtitle or "",
        book.author or "",
        book.description or "",
        book.category.name if book.category_id and book.category else "",
        book.isbn or "",
        book.language or "",
        " ".join(str(t) for t in (book.tags or [])),
    ]
    haystack = " ".join(searchable_parts).lower()

    tokens = [t for t in re.split(r"\s+", query) if t]
    if tokens and all(token in haystack for token in tokens):
        return True

    compact_query = re.sub(r"[^a-z0-9]", "", query)
    if compact_query:
        title_initials = _get_initials(book.title)
        author_initials = _get_initials(book.author)
        if title_initials.startswith(compact_query) or compact_query in title_initials:
            return True
        if author_initials.startswith(compact_query):
            return True

    return False


def _apply_book_search(qs, search: str):
    """Filter books strictly in SQL (eliminates full-table Python scan)."""
    query = (search or "").strip()[:120]
    if not query:
        return qs
    tokens = [t for t in re.split(r"\s+", query) if t][:6]
    for token in tokens:
        qs = qs.filter(
            Q(title__icontains=token)
            | Q(subtitle__icontains=token)
            | Q(author__icontains=token)
            | Q(description__icontains=token)
            | Q(category__name__icontains=token)
            | Q(isbn__icontains=token)
        )
    return qs


def _paginate_books(request, qs, default_size: int = 20, max_size: int = 50):
    """Safely paginate book querysets (never returns unbounded rows)."""
    raw_page = request.query_params.get("page")
    raw_size = request.query_params.get("page_size")
    try:
        page_size = int(raw_size) if raw_size else default_size
    except (TypeError, ValueError):
        page_size = default_size
    page_size = max(1, min(page_size, max_size))

    if raw_page is None:
        # Backward-compatible capped slice for callers expecting a flat array
        return None, qs[:page_size]

    try:
        page = max(1, int(raw_page))
    except (TypeError, ValueError):
        page = 1

    total = qs.count()
    total_pages = max(1, (total + page_size - 1) // page_size)
    page = min(page, total_pages)
    offset = (page - 1) * page_size
    return {
        "count": total,
        "page": page,
        "page_size": page_size,
        "total_pages": total_pages,
        "has_next": page < total_pages,
        "has_prev": page > 1,
    }, qs[offset : offset + page_size]


# ── Admin Book Management Views ──────────────────────────────────────────────

class AdminBookStatsView(APIView):
    permission_classes = [IsAuthenticated, IsAdminRole]

    def get(self, request):
        counts = Book.objects.aggregate(
            total=Count("id"),
            published=Count("id", filter=Q(status=Book.Status.PUBLISHED)),
            pending_review=Count("id", filter=Q(status=Book.Status.PENDING_REVIEW)),
            draft=Count("id", filter=Q(status=Book.Status.DRAFT)),
            rejected=Count("id", filter=Q(status=Book.Status.REJECTED)),
            unpublished=Count("id", filter=Q(status=Book.Status.UNPUBLISHED)),
        )
        recent_activity = BookActivityLog.objects.select_related("book")[:15]
        return Response(
            {
                "counts": counts,
                "recent_activity": BookActivityLogSerializer(recent_activity, many=True).data,
            }
        )


class AdminBookListCreateView(APIView):
    permission_classes = [IsAuthenticated, IsAdminRole]

    def get(self, request):
        qs = Book.objects.select_related("category").all()
        search = request.query_params.get("search", "").strip()
        status_filter = request.query_params.get("status", "").strip().upper()
        category = request.query_params.get("category", "").strip()
        sort = request.query_params.get("sort", "newest").strip().lower()

        if search:
            qs = _apply_book_search(qs, search)
        if status_filter and status_filter != "ALL":
            qs = qs.filter(status=status_filter)
        if category and category != "all":
            qs = qs.filter(category__slug=category)

        order_map = {
            "newest": "-created_at",
            "oldest": "created_at",
            "title": "title",
        }
        qs = qs.order_by(order_map.get(sort, "-created_at"))
        meta, page_qs = _paginate_books(request, qs, default_size=20, max_size=50)
        data = AdminBookSerializer(page_qs, many=True).data
        if meta is not None:
            return Response({**meta, "results": data})
        return Response(data)

    def post(self, request):
        serializer = AdminBookWriteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        book = serializer.save(uploaded_by_uuid=request.user.user_uuid)
        BookActivityLog.objects.create(
            book=book,
            actor_uuid=request.user.user_uuid,
            action="BOOK_CREATED",
            note=f"Created with status {book.status}",
        )
        return Response(AdminBookSerializer(book).data, status=status.HTTP_201_CREATED)


class AdminBookDetailView(APIView):
    permission_classes = [IsAuthenticated, IsAdminRole]

    def _get_book(self, book_id):
        book = Book.objects.select_related("category").filter(id=book_id).first()
        if not book:
            raise StorageError("Book not found.", code="NOT_FOUND", status_code=404)
        return book

    def get(self, request, book_id):
        book = self._get_book(book_id)
        data = AdminBookSerializer(book).data
        if book.pdf_object_key:
            try:
                data["pdf_preview_url"] = s3_service.create_presigned_download_url(
                    object_key=book.pdf_object_key,
                    download_filename=book.pdf_filename or f"{book.slug}.pdf",
                    inline=True,
                )
            except Exception:
                data["pdf_preview_url"] = None
        return Response(data)

    def patch(self, request, book_id):
        book = self._get_book(book_id)
        serializer = AdminBookWriteSerializer(book, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        updated = serializer.save()
        BookActivityLog.objects.create(
            book=updated,
            actor_uuid=request.user.user_uuid,
            action="BOOK_UPDATED",
            note="Updated book metadata",
        )
        transaction.on_commit(invalidate_trending_books_cache)
        return Response(AdminBookSerializer(updated).data)

    def delete(self, request, book_id):
        with transaction.atomic():
            book = Book.objects.select_for_update().filter(id=book_id).first()
            if not book:
                raise StorageError("Book not found.", code="NOT_FOUND", status_code=404)
            if book.cover_object_key:
                OutboxEvent.objects.create(
                    event_type="s3.delete_object",
                    payload={"object_key": book.cover_object_key},
                )
            if book.pdf_object_key:
                OutboxEvent.objects.create(
                    event_type="s3.delete_object",
                    payload={"object_key": book.pdf_object_key},
                )
            book.delete()
            transaction.on_commit(invalidate_trending_books_cache)
        return Response(status=status.HTTP_204_NO_CONTENT)


class AdminBookUploadUrlView(APIView):
    permission_classes = [IsAuthenticated, IsAdminRole]

    def post(self, request, book_id):
        book = Book.objects.filter(id=book_id).first()
        if not book:
            raise StorageError("Book not found.", code="NOT_FOUND", status_code=404)

        ser = BookUploadUrlSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        kind = ser.validated_data["kind"]
        filename = ser.validated_data["filename"]
        mime_type = ser.validated_data["mime_type"].split(";")[0].strip().lower()
        size_bytes = ser.validated_data["file_size_bytes"]

        if kind == "cover":
            if mime_type not in COVER_ALLOWED_MIMES:
                raise StorageError("Cover must be JPEG, PNG, or WebP.", code="INVALID_MIME_TYPE")
            if size_bytes > MAX_COVER_BYTES:
                raise StorageError("Cover image exceeds 10 MB limit.", code="FILE_TOO_LARGE", status_code=413)
        else:
            if mime_type != "application/pdf" or not filename.lower().endswith(".pdf"):
                raise StorageError("Book file must be a PDF.", code="INVALID_MIME_TYPE")
            if size_bytes > MAX_BOOK_PDF_BYTES:
                raise StorageError("Book PDF exceeds 200 MB limit.", code="FILE_TOO_LARGE", status_code=413)

        object_key = build_book_object_key(str(book.id), kind, filename)
        presigned = s3_service.create_presigned_post(
            object_key=object_key,
            mime_type=mime_type,
            max_bytes=size_bytes,
        )
        return Response({"object_key": object_key, "upload": presigned, "kind": kind})


class AdminBookConfirmUploadView(APIView):
    permission_classes = [IsAuthenticated, IsAdminRole]

    def post(self, request, book_id):
        book = Book.objects.filter(id=book_id).first()
        if not book:
            raise StorageError("Book not found.", code="NOT_FOUND", status_code=404)

        ser = BookConfirmUploadSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        kind = ser.validated_data["kind"]
        object_key = ser.validated_data["object_key"]

        expected_prefix = f"bookstore/books/{book.id}/{kind}/"
        if not object_key.startswith(expected_prefix):
            raise StorageError("Invalid object key for this book.", code="INVALID_OBJECT_KEY")

        try:
            head = s3_service.head_object(object_key)
        except Exception:
            raise StorageError("Uploaded asset not found in S3.", code="OBJECT_NOT_FOUND", status_code=400)

        actual_size = int(head.get("ContentLength", 0))
        content_type = str(head.get("ContentType", ""))

        old_key = book.cover_object_key if kind == "cover" else book.pdf_object_key
        if kind == "cover":
            book.cover_object_key = object_key
            book.cover_mime_type = content_type
            book.cover_size_bytes = actual_size
            book.save(update_fields=["cover_object_key", "cover_mime_type", "cover_size_bytes", "updated_at"])
        else:
            book.pdf_object_key = object_key
            book.pdf_filename = sanitize_filename(ser.validated_data.get("filename") or f"{book.slug}.pdf")
            book.pdf_size_bytes = actual_size
            book.save(update_fields=["pdf_object_key", "pdf_filename", "pdf_size_bytes", "updated_at"])

        if old_key and old_key != object_key:
            OutboxEvent.objects.create(event_type="s3.delete_object", payload={"object_key": old_key})

        BookActivityLog.objects.create(
            book=book,
            actor_uuid=request.user.user_uuid,
            action=f"{kind.upper()}_UPLOADED",
            note=f"Uploaded {kind} ({actual_size} bytes)",
        )
        transaction.on_commit(invalidate_trending_books_cache)
        return Response(AdminBookSerializer(book).data)


class AdminBookWorkflowView(APIView):
    permission_classes = [IsAuthenticated, IsAdminRole]
    action_type = ""

    def post(self, request, book_id):
        with transaction.atomic():
            book = Book.objects.select_for_update().filter(id=book_id).first()
            if not book:
                raise StorageError("Book not found.", code="NOT_FOUND", status_code=404)

            note = str(request.data.get("reason") or request.data.get("notes") or "").strip()

            if self.action_type == "review":
                next_status = str(request.data.get("status") or Book.Status.PENDING_REVIEW).upper()
                if next_status not in (
                    Book.Status.DRAFT,
                    Book.Status.PENDING_REVIEW,
                    Book.Status.CHANGES_REQUESTED,
                ):
                    raise InvalidStateError("Invalid review status transition.")
                book.status = next_status
                if note:
                    book.review_notes = note
                book.reviewed_by_uuid = request.user.user_uuid
            elif self.action_type == "publish":
                if not book.pdf_object_key:
                    raise StorageError("Cannot publish a book without an uploaded PDF.", code="MISSING_PDF")
                book.status = Book.Status.PUBLISHED
                book.published_at = book.published_at or timezone.now()
                book.rejection_reason = ""
                book.reviewed_by_uuid = request.user.user_uuid
            elif self.action_type == "unpublish":
                book.status = Book.Status.UNPUBLISHED
                book.reviewed_by_uuid = request.user.user_uuid
            elif self.action_type == "reject":
                if not note:
                    raise StorageError("Please provide a rejection reason.", code="REASON_REQUIRED")
                book.status = Book.Status.REJECTED
                book.rejection_reason = note
                book.reviewed_by_uuid = request.user.user_uuid

            book.save()
            BookActivityLog.objects.create(
                book=book,
                actor_uuid=request.user.user_uuid,
                action=f"BOOK_{self.action_type.upper()}",
                note=note or f"Status changed to {book.status}",
            )
            transaction.on_commit(invalidate_trending_books_cache)

        return Response(AdminBookSerializer(book).data)


# ── Public Bookstore Views ───────────────────────────────────────────────────

class StoreBookListView(APIView):
    permission_classes = [AllowAny]

    def get(self, request):
        qs = Book.objects.select_related("category").filter(status=Book.Status.PUBLISHED)
        search = request.query_params.get("search", "").strip()
        category = request.query_params.get("category", "").strip()
        pricing = request.query_params.get("pricing", "").strip().lower()
        sort = request.query_params.get("sort", "newest").strip().lower()

        if search:
            qs = _apply_book_search(qs, search)
        if category and category != "all":
            qs = qs.filter(category__slug=category)
        if pricing == "free":
            qs = qs.filter(is_free=True)
        elif pricing == "paid":
            qs = qs.filter(is_free=False)

        order_map = {
            "newest": "-published_at",
            "popular": "-popularity_score",
            "title": "title",
        }
        qs = qs.order_by(order_map.get(sort, "-published_at"))
        meta, page_qs = _paginate_books(request, qs, default_size=20, max_size=50)
        data = PublicBookSerializer(page_qs, many=True).data
        if meta is not None:
            return Response({**meta, "results": data})
        return Response(data)


class StoreTrendingBooksView(APIView):
    """Cached trending books endpoint backed by Redis (trending_books:v1, TTL 600s)."""
    permission_classes = [AllowAny]

    def get(self, request):
        cached = get_trending_books_cache()
        if cached is not None:
            response = Response(cached)
            response["X-Cache"] = "HIT"
            response["Cache-Control"] = "no-cache"
            return response

        qs = (
            Book.objects.select_related("category")
            .filter(status=Book.Status.PUBLISHED)
            .filter(Q(section="trending") | Q(section="") | Q(is_featured=True) | ~Q(badge=""))
            .order_by("-published_at")
        )
        data = PublicBookSerializer(qs, many=True).data
        set_trending_books_cache(data)

        response = Response(data)
        response["X-Cache"] = "MISS"
        response["Cache-Control"] = "no-cache"
        return response


class StoreFeaturedBooksView(APIView):
    permission_classes = [AllowAny]

    def get(self, request):
        qs = (
            Book.objects.select_related("category")
            .filter(status=Book.Status.PUBLISHED, is_featured=True)
            .order_by("-published_at")[:8]
        )
        return Response(PublicBookSerializer(qs, many=True).data)


class StoreCategoriesView(APIView):
    permission_classes = [AllowAny]

    def get(self, request):
        _ensure_default_categories()
        qs = BookCategory.objects.annotate(
            book_count=Count("books", filter=Q(books__status=Book.Status.PUBLISHED))
        ).order_by("name")
        return Response(BookCategorySerializer(qs, many=True).data)


class StoreBookDetailView(APIView):
    permission_classes = [AllowAny]

    def get(self, request, slug):
        book = (
            Book.objects.select_related("category")
            .filter(slug=slug, status=Book.Status.PUBLISHED)
            .first()
        )
        if not book:
            raise StorageError("Book not found.", code="NOT_FOUND", status_code=404)
        data = PublicBookSerializer(book).data
        has_access = book.is_free
        if request.user and getattr(request.user, "is_authenticated", False) and not has_access:
            has_access = BookAccess.objects.filter(user_uuid=request.user.user_uuid, book=book).exists()
        data["has_access"] = has_access
        return Response(data)


class StoreBookAccessView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, slug):
        book = Book.objects.filter(slug=slug, status=Book.Status.PUBLISHED).first()
        if not book:
            raise StorageError("Book not found.", code="NOT_FOUND", status_code=404)
        if not book.pdf_object_key:
            raise StorageError("Book PDF is not yet available.", code="MISSING_PDF", status_code=404)

        if not book.is_free:
            existing = BookAccess.objects.filter(user_uuid=request.user.user_uuid, book=book).first()
            if not existing:
                raise StorageError(
                    "Payment required to unlock this book.",
                    code="PAYMENT_REQUIRED",
                    status_code=402,
                )
            access_type = existing.access_type
        else:
            access_type = "FREE"
            BookAccess.objects.get_or_create(
                user_uuid=request.user.user_uuid,
                book=book,
                defaults={"access_type": access_type},
            )
            Book.objects.filter(id=book.id).update(popularity_score=F("popularity_score") + 1)

        url, provider = get_signed_pdf_url(
            object_key=book.pdf_object_key,
            download_filename=book.pdf_filename or f"{book.slug}.pdf",
            inline=True,
            expires_in=settings.CLOUDFRONT_SIGNED_URL_TTL,
        )
        ttl = settings.CLOUDFRONT_SIGNED_URL_TTL if provider == "cloudfront" else settings.S3_PRESIGNED_DOWNLOAD_TTL
        return Response({"url": url, "access_type": access_type, "expires_in": ttl, "provider": provider})


class StoreBookReadView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, slug):
        book = Book.objects.filter(slug=slug, status=Book.Status.PUBLISHED).first()
        if not book:
            raise StorageError("Book not found.", code="NOT_FOUND", status_code=404)
        if not book.is_free:
            if not BookAccess.objects.filter(user_uuid=request.user.user_uuid, book=book).exists():
                raise StorageError("Purchase required to read this book.", code="ACCESS_DENIED", status_code=403)
        if not book.pdf_object_key:
            raise StorageError("Book PDF is not yet available.", code="MISSING_PDF", status_code=404)

        url, provider = get_signed_pdf_url(
            object_key=book.pdf_object_key,
            download_filename=book.pdf_filename or f"{book.slug}.pdf",
            inline=True,
            expires_in=settings.CLOUDFRONT_SIGNED_URL_TTL,
        )
        ttl = settings.CLOUDFRONT_SIGNED_URL_TTL if provider == "cloudfront" else settings.S3_PRESIGNED_DOWNLOAD_TTL
        return Response({"url": url, "expires_in": ttl, "provider": provider})


class StoreBookReadRefreshView(APIView):
    """Refresh an expired signed bookstore PDF URL after verifying auth & free/purchase access."""
    permission_classes = [IsAuthenticated]

    def post(self, request, slug):
        book = Book.objects.filter(slug=slug, status=Book.Status.PUBLISHED).first()
        if not book:
            raise StorageError("Book not found.", code="NOT_FOUND", status_code=404)
        if not book.is_free:
            if not BookAccess.objects.filter(user_uuid=request.user.user_uuid, book=book).exists():
                raise StorageError("Purchase required to read this book.", code="ACCESS_DENIED", status_code=403)
        if not book.pdf_object_key:
            raise StorageError("Book PDF is not yet available.", code="MISSING_PDF", status_code=404)

        url, provider = get_signed_pdf_url(
            object_key=book.pdf_object_key,
            download_filename=book.pdf_filename or f"{book.slug}.pdf",
            inline=True,
            expires_in=settings.CLOUDFRONT_SIGNED_URL_TTL,
        )
        ttl = settings.CLOUDFRONT_SIGNED_URL_TTL if provider == "cloudfront" else settings.S3_PRESIGNED_DOWNLOAD_TTL
        return Response({"url": url, "expires_in": ttl, "provider": provider})


class StoreBookCommentsView(APIView):
    """List and create comments on published books.

    - GET (AllowAny): Returns comments + whether the current caller can comment.
    - POST (IsAuthenticated):
      * Free books: any authenticated user may comment.
      * Paid books: ONLY users with a BookAccess record (purchased) may comment.
    """

    def get_permissions(self):
        if self.request.method == "GET":
            return [AllowAny()]
        return [IsAuthenticated()]

    def _can_user_comment(self, request, book: Book):
        user = getattr(request, "user", None)
        if not user or not getattr(user, "is_authenticated", False):
            return False, "AUTH_REQUIRED"
        if book.is_free:
            return True, None
        has_access = BookAccess.objects.filter(user_uuid=user.user_uuid, book=book).exists()
        if has_access:
            return True, None
        return False, "PURCHASE_REQUIRED"

    def get(self, request, slug):
        book = Book.objects.filter(slug=slug, status=Book.Status.PUBLISHED).first()
        if not book:
            raise StorageError("Book not found.", code="NOT_FOUND", status_code=404)
        comments_qs = BookComment.objects.filter(book=book).order_by("-created_at")
        comments = list(comments_qs[:100])
        total_count = len(comments) if len(comments) < 100 else comments_qs.count()
        can_comment, reason = self._can_user_comment(request, book)
        serializer = BookCommentSerializer(comments, many=True, context={"request": request})
        return Response(
            {
                "comments": serializer.data,
                "total_count": total_count,
                "is_free": book.is_free,
                "can_comment": can_comment,
                "reason": reason,
            }
        )

    def post(self, request, slug):
        book = Book.objects.filter(slug=slug, status=Book.Status.PUBLISHED).first()
        if not book:
            raise StorageError("Book not found.", code="NOT_FOUND", status_code=404)

        has_access = book.is_free or BookAccess.objects.filter(
            user_uuid=request.user.user_uuid, book=book
        ).exists()
        if not has_access:
            raise StorageError(
                "Only readers who have purchased this book can post a comment.",
                code="PURCHASE_REQUIRED",
                status_code=403,
            )

        serializer = BookCommentCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        raw_name = (serializer.validated_data.get("author_name") or "").strip()
        if not raw_name:
            email = getattr(request.user, "email", "") or ""
            raw_name = email.split("@")[0].replace(".", " ").title() if email else "Reader"

        comment = BookComment.objects.create(
            book=book,
            user_uuid=request.user.user_uuid,
            author_name=raw_name[:120],
            rating=serializer.validated_data.get("rating"),
            body=serializer.validated_data["body"],
            is_verified_purchase=not book.is_free,
        )
        return Response(
            BookCommentSerializer(comment, context={"request": request}).data,
            status=status.HTTP_201_CREATED,
        )


class StoreBookCommentDeleteView(APIView):
    """Allow comment author (or admin) to delete a comment."""

    permission_classes = [IsAuthenticated]

    def delete(self, request, slug, comment_id):
        comment = BookComment.objects.filter(
            id=comment_id,
            book__slug=slug,
            book__status=Book.Status.PUBLISHED,
        ).first()
        if not comment:
            raise StorageError("Comment not found.", code="NOT_FOUND", status_code=404)
        user_role = str(getattr(request.user, "role", "")).lower()
        is_owner = str(comment.user_uuid) == str(request.user.user_uuid)
        if not is_owner and user_role != "admin":
            raise StorageError("You can only delete your own comments.", code="FORBIDDEN", status_code=403)
        comment.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
