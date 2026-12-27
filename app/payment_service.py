import hashlib
import hmac
import json
from datetime import datetime
from datetime import timedelta

from django.conf import settings
from django.db import IntegrityError, transaction
from django.utils import timezone

from app.models import (
    Booking,
    BookingSeat,
    Event,
    OutboxEvent,
    Payment,
    ProcessedWebhook,
    SeatReservation,
    Ticket,
    WebhookEvent,
)
from app.seat_state import mark_seats_changed


def verify_signature(raw_body: bytes, timestamp: str, signature: str) -> tuple[bool, bool]:
    try:
        timestamp_value = int(timestamp)
        signed_at = timezone.now().fromtimestamp(timestamp_value, tz=timezone.get_current_timezone())
    except (ValueError, TypeError, OverflowError):
        try:
            signed_at = datetime.fromisoformat(timestamp.replace("Z", "+00:00"))
            if timezone.is_naive(signed_at):
                signed_at = timezone.make_aware(signed_at)
        except (ValueError, TypeError):
            return False, False

    age = abs((timezone.now() - signed_at).total_seconds())
    stale = age > 300
    secret = settings.PAYMENT_WEBHOOK_SECRET.encode()
    canonical = timestamp.encode() + b"." + raw_body
    supplied = signature.removeprefix("sha256=").strip().lower()
    expected = hmac.new(secret, canonical, hashlib.sha256).hexdigest()
    valid = hmac.compare_digest(supplied, expected)
    return valid, stale


@transaction.atomic
def process_webhook_event(
    raw_body: bytes,
    timestamp: str,
    signature_valid: bool,
    stale: bool,
    at: datetime | None = None,
):
    try:
        payload = json.loads(raw_body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        payload = {}

    event_id = str(payload.get("event_id", "") or "")
    event_type = str(payload.get("event_type") or payload.get("type") or "")
    booking_id = payload.get("booking_id")
    amount = payload.get("amount_poisha")
    if amount is not None:
        try:
            amount = int(amount)
        except (TypeError, ValueError):
            amount = None

    booking = None
    if booking_id is not None:
        booking = Booking.objects.select_for_update().filter(id=int(booking_id)).first()

    event = WebhookEvent.objects.create(
        event_id=event_id,
        event_type=event_type,
        booking=booking,
        raw_body=raw_body.decode("utf-8", errors="replace"),
        timestamp=timestamp,
        signature_valid=signature_valid,
        stale_or_future=stale,
        amount_poisha=amount,
        received_at=at or timezone.now(),
    )

    if not signature_valid:
        event.processing_result = "rejected_invalid_signature"
        event.save(update_fields=["processing_result"])
        return 400, {"code": "invalid_signature", "received": True}
    if stale:
        event.processing_result = "rejected_stale_or_future_timestamp"
        event.save(update_fields=["processing_result"])
        return 400, {"code": "invalid_timestamp", "received": True}
    if not event_id:
        event.processing_result = "rejected_missing_event_id"
        event.save(update_fields=["processing_result"])
        return 400, {"code": "invalid_event", "received": True}

    try:
        with transaction.atomic():
            ProcessedWebhook.objects.create(event_id=event_id)
    except IntegrityError:
        event.processing_result = "duplicate_event_ignored"
        event.save(update_fields=["processing_result"])
        return 200, {"code": "duplicate", "received": True}

    if booking is None:
        event.processing_result = "booking_not_found"
        event.save(update_fields=["processing_result"])
        return 404, {"code": "booking_not_found", "received": True}

    payment = Payment.objects.select_for_update().filter(booking=booking).first()
    if payment is None:
        event.processing_result = "payment_not_found"
        event.save(update_fields=["processing_result"])
        return 404, {"code": "payment_not_found", "received": True}

    if event_type == "payment.failed":
        if booking.status == "pending":
            payment.status = "failed"
            payment.last_reason = str(payload.get("reason") or "Payment failed")
            payment.save(update_fields=["status", "last_reason", "updated_at"])
        event.processing_result = "failure_processed"
        event.save(update_fields=["processing_result"])
        return 200, {"code": "failure_processed", "received": True}

    if event_type != "payment.succeeded":
        event.processing_result = "unsupported_event"
        event.save(update_fields=["processing_result"])
        return 400, {"code": "unsupported_event", "received": True}

    if booking.status == "cancelled":
        event.processing_result = "already_cancelled"
        event.save(update_fields=["processing_result"])
        return 200, {"code": "already_cancelled", "received": True}

    if amount != payment.payable_poisha:
        reason = (
            f"Webhook amount {amount} poisha did not match "
            f"payable {payment.payable_poisha} poisha."
        )
        payment.last_reason = reason
        payment.save(update_fields=["last_reason", "updated_at"])
        booking.organizer_issue = reason
        booking.save(update_fields=["organizer_issue"])
        event.processing_result = "amount_mismatch"
        event.save(update_fields=["processing_result"])
        return 400, {"code": "amount_mismatch", "received": True}

    if booking.status == "paid":
        event.processing_result = "already_paid"
        event.save(update_fields=["processing_result"])
        return 200, {"code": "already_paid", "received": True}
    if booking.status == "late_refund":
        event.processing_result = "already_late_refund"
        event.save(update_fields=["processing_result"])
        return 200, {"code": "already_late_refund", "received": True}

    Event.objects.select_for_update().get(id=booking.event_id)
    now = at or timezone.now()
    booking_seats = list(
        BookingSeat.objects.select_for_update()
        .select_related("seat")
        .filter(booking=booking)
    )
    conflict_seats = []
    released_ids = []
    for booking_seat in booking_seats:
        reservation = (
            SeatReservation.objects.select_for_update()
            .select_related("seat")
            .filter(seat_id=booking_seat.seat_id)
            .first()
        )
        if (
            reservation
            and reservation.status == "sold"
            and reservation.booking_id not in (None, str(booking.id), booking.id)
        ):
            conflict_seats.append(booking_seat.seat.seat_label)
        elif (
            reservation
            and reservation.status == "hold"
            and reservation.user_id != booking.user_id
            and reservation.expires_at > now
        ):
            conflict_seats.append(booking_seat.seat.seat_label)
        elif (
            reservation
            and reservation.status == "hold"
            and reservation.expires_at
            and reservation.expires_at <= now
        ):
            reservation.delete()
            released_ids.append(booking_seat.seat_id)

    if conflict_seats:
        mark_seats_changed(booking.event_id, released_ids)
        payment.status = "late_refund"
        payment.last_reason = (
            "Payment succeeded after the hold expired and seats were taken "
            "by another customer: " + ", ".join(sorted(conflict_seats))
        )
        payment.save(update_fields=["status", "last_reason", "updated_at"])
        booking.status = "late_refund"
        booking.organizer_issue = payment.last_reason
        booking.save(update_fields=["status", "organizer_issue"])
        event.processing_result = "late_success_seats_sold"
        event.save(update_fields=["processing_result"])
        return 200, {"code": "late_refund", "received": True}

    for booking_seat in booking_seats:
        SeatReservation.objects.update_or_create(
            seat_id=booking_seat.seat_id,
            defaults={
                "event_id": booking.event_id,
                "user_id": booking.user_id,
                "hold_id": booking.hold_id,
                "booking_id": booking.id,
                "status": "sold",
                "expires_at": None,
            },
        )

    mark_seats_changed(booking.event_id, [item.seat_id for item in booking_seats])

    payment.status = "succeeded"
    payment.last_reason = ""
    payment.save(update_fields=["status", "last_reason", "updated_at"])
    booking.status = "paid"
    booking.paid_at = now
    booking.organizer_issue = ""
    booking.save(update_fields=["status", "paid_at", "organizer_issue"])
    OutboxEvent.objects.update_or_create(
        event_type="ticket.create",
        booking=booking,
        defaults={
            "payload": {"booking_id": booking.id},
            "status": "pending",
            "available_at": timezone.now(),
            "last_error": "",
        },
    )
    event.processing_result = "payment_succeeded"
    event.save(update_fields=["processing_result"])
    return 200, {"code": "paid", "received": True}
