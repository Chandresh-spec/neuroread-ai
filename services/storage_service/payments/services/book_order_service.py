import uuid
from decimal import Decimal
from typing import Tuple

from django.db import transaction
from django.utils import timezone

from payments.models import Order, OrderItem, Payment, PaymentAuditLog
from payments.services.razorpay_client import razorpay_client
from storage.exceptions import StorageError
from storage.models import Book, BookAccess


def _book_price_paise(book: Book, mode: str) -> int:
    raw_price = book.rent_price if mode == "rent" else book.price
    if raw_price is None or Decimal(str(raw_price)) <= 0:
        return 0
    return int((Decimal(str(raw_price)) * Decimal("100")).quantize(Decimal("1")))


def create_order_for_book(*, user_uuid: uuid.UUID, slug: str, mode: str = "buy", request_id: str = "") -> Tuple[Order, Book]:
    """Create a real Razorpay order for buying or renting a paid bookstore book."""
    safe_mode = "rent" if mode == "rent" else "buy"
    book = Book.objects.filter(slug=slug, status=Book.Status.PUBLISHED).first()
    if not book:
        raise StorageError("Book not found.", code="NOT_FOUND", status_code=404)
    if book.is_free:
        raise StorageError("This book is free and does not require payment.", code="FREE_BOOK", status_code=400)

    amount_paise = _book_price_paise(book, safe_mode)
    if amount_paise <= 0:
        raise StorageError("Book price is not configured.", code="PRICE_NOT_CONFIGURED", status_code=400)

    order_number = f"NRB-{uuid.uuid4().hex[:10].upper()}"
    rzp_order = razorpay_client.create_order(
        amount_paise=amount_paise,
        currency="INR",
        receipt=order_number,
        notes={
            "order_number": order_number,
            "user_uuid": str(user_uuid),
            "book_slug": book.slug,
            "mode": safe_mode,
        },
    )
    rzp_order_id = rzp_order.get("id")
    if not rzp_order_id:
        raise StorageError("Payment gateway did not return an order ID.", code="RAZORPAY_INVALID_RESPONSE", status_code=502)

    with transaction.atomic():
        order = Order.objects.create(
            user_uuid=user_uuid,
            order_number=order_number,
            order_type=Order.OrderType.BOOK_PURCHASE,
            status=Order.Status.PENDING,
            subtotal_paise=amount_paise,
            discount_paise=0,
            total_paise=amount_paise,
            currency="INR",
            razorpay_order_id=rzp_order_id,
            metadata={"book_id": str(book.id), "book_slug": book.slug, "mode": safe_mode},
        )
        OrderItem.objects.create(
            order=order,
            plan=None,
            item_type="BOOK_RENT" if safe_mode == "rent" else "BOOK_BUY",
            item_ref_id=str(book.id),
            description=f"{book.title} ({'14-day rental' if safe_mode == 'rent' else 'e-book purchase'})",
            quantity=1,
            unit_price_paise=amount_paise,
            total_price_paise=amount_paise,
        )
        PaymentAuditLog.objects.create(
            user_uuid=user_uuid,
            actor_uuid=user_uuid,
            action="BOOK_ORDER_CREATED",
            entity_type="Order",
            entity_id=str(order.id),
            request_id=request_id,
            metadata={"book_slug": book.slug, "mode": safe_mode, "amount_paise": amount_paise},
        )
    return order, book


def grant_book_access_for_order(order: Order, payment: Payment) -> BookAccess:
    """Idempotently mark Order PAID, Payment CAPTURED, and grant BookAccess."""
    book_slug = order.metadata.get("book_slug")
    mode = order.metadata.get("mode", "buy")
    book = Book.objects.filter(slug=book_slug).first()
    if not book:
        raise StorageError("Purchased book not found.", code="NOT_FOUND", status_code=404)

    access_type = "RENTED" if mode == "rent" else "PURCHASED"
    now = timezone.now()
    with transaction.atomic():
        if order.status != Order.Status.PAID:
            order.status = Order.Status.PAID
            order.paid_at = order.paid_at or now
            order.save(update_fields=["status", "paid_at", "updated_at"])
        if payment.status != Payment.Status.CAPTURED:
            payment.status = Payment.Status.CAPTURED
            payment.captured_at = payment.captured_at or now
            payment.save(update_fields=["status", "captured_at", "updated_at"])

        access, _ = BookAccess.objects.update_or_create(
            user_uuid=order.user_uuid,
            book=book,
            defaults={"access_type": access_type},
        )
        PaymentAuditLog.objects.create(
            user_uuid=order.user_uuid,
            action="BOOK_ACCESS_GRANTED",
            entity_type="Book",
            entity_id=str(book.id),
            metadata={"book_slug": book.slug, "access_type": access_type, "payment_id": str(payment.id)},
        )
        return access


def verify_and_grant_book_purchase(
    *,
    user_uuid: uuid.UUID,
    razorpay_order_id: str,
    razorpay_payment_id: str,
    razorpay_signature: str,
    request_id: str = "",
) -> Tuple[Payment, BookAccess]:
    order = Order.objects.filter(
        razorpay_order_id=razorpay_order_id,
        user_uuid=user_uuid,
        order_type=Order.OrderType.BOOK_PURCHASE,
    ).first()
    if not order:
        raise StorageError("Book order not found.", code="ORDER_NOT_FOUND", status_code=404)

    if not razorpay_client.verify_payment_signature(
        razorpay_order_id=razorpay_order_id,
        razorpay_payment_id=razorpay_payment_id,
        razorpay_signature=razorpay_signature,
    ):
        raise StorageError("Invalid payment signature.", code="INVALID_SIGNATURE", status_code=400)

    rzp_payment = razorpay_client.fetch_payment(razorpay_payment_id)
    if rzp_payment.get("order_id") != razorpay_order_id:
        raise StorageError("Payment does not match order.", code="ORDER_MISMATCH", status_code=400)
    if int(rzp_payment.get("amount", -1)) != int(order.total_paise):
        raise StorageError("Payment amount mismatch.", code="AMOUNT_MISMATCH", status_code=400)
    if str(rzp_payment.get("currency", "")).upper() != order.currency.upper():
        raise StorageError("Payment currency mismatch.", code="CURRENCY_MISMATCH", status_code=400)
    if rzp_payment.get("status") != "captured":
        raise StorageError(
            f"Payment is not captured yet (status: {rzp_payment.get('status')}).",
            code="PAYMENT_NOT_CAPTURED",
            status_code=409,
        )

    payment, _ = Payment.objects.update_or_create(
        razorpay_payment_id=razorpay_payment_id,
        defaults={
            "user_uuid": user_uuid,
            "order": order,
            "razorpay_order_id": razorpay_order_id,
            "razorpay_signature_verified": True,
            "method": str(rzp_payment.get("method") or ""),
            "amount_paise": int(rzp_payment["amount"]),
            "currency": str(rzp_payment["currency"]).upper(),
            "status": Payment.Status.CAPTURED,
        },
    )
    access = grant_book_access_for_order(order, payment)
    return payment, access
