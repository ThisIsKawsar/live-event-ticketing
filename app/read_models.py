from django.db.models import Sum
from django.utils import timezone

from app.models import Booking, BookingSeat, Seat
from app.pricing import price_booking, refund_amount_for_seat
from app.seat_state import seat_statuses


def event_summary(event):
    return {
        "id": event.id,
        "name": event.name,
        "venue": event.venue.name,
        "starts_at": event.starts_at.isoformat(),
    }


def seat_data(seat):
    return {
        "id": seat.id,
        "label": seat.seat_label,
        "row": seat.row_label,
        "number": seat.seat_number,
        "section": seat.section.name,
        "price_poisha": seat.price_poisha,
    }


def seat_map_data(event):
    seats = list(
        Seat.objects.filter(event=event)
        .select_related("section")
        .order_by("row_label", "seat_number")
    )
    statuses = seat_statuses(event.id, [seat.id for seat in seats])
    return {
        "event": event_summary(event),
        "seq": event.seat_seq,
        "server_time": timezone.now().isoformat(),
        "seats": [{**seat_data(seat), "status": statuses[seat.id]} for seat in seats],
    }


PRICE_FIELDS = (
    "gross_poisha",
    "early_bird_discount_poisha",
    "booking_discount_poisha",
    "discount_code",
    "service_fee_poisha",
    "vat_poisha",
    "payable_poisha",
)


def coupon_result(coupon, price):
    if not coupon:
        return None
    if price["discount_code"] == "P3":
        return {"code": coupon, "applied": True, "message": f"{coupon} applied."}
    if coupon.upper() != "STAGE15":
        message = f"{coupon} is not a valid code."
    elif price["discount_code"] == "P2":
        message = "Your group discount is used, because it saves you at least as much."
    elif price["subtotal_poisha"] < 5000 * 100:
        message = "STAGE15 needs a subtotal of at least ৳5,000."
    else:
        message = "STAGE15 has ended."
    return {"code": coupon, "applied": False, "message": message}


def hold_data(hold, coupon=None):
    coupon = (coupon or "").strip()
    seats = list(
        Seat.objects.filter(id__in=hold.seat_ids)
        .select_related("section")
        .order_by("row_label", "seat_number")
    )
    statuses = seat_statuses(hold.event_id, hold.seat_ids)
    booking = Booking.objects.select_related("payment").filter(hold=hold).first()
    now = timezone.now()

    if booking and booking.status != "pending":
        status = "booked"
    elif hold.status == "released":
        status = "released"
    elif hold.status == "expired" or hold.expires_at <= now:
        status = "expired"
    else:
        status = "active"

    if booking:
        price = booking.price_snapshot
    elif seats:
        price = price_booking(seats, [], coupon or None, hold.created_at)
    else:
        price = None

    return {
        "id": hold.id,
        "status": status,
        "event": event_summary(hold.event),
        "expires_at": hold.expires_at.isoformat(),
        "server_time": now.isoformat(),
        "seats": [{**seat_data(seat), "status": statuses[seat.id]} for seat in seats],
        "price": {field: price[field] for field in PRICE_FIELDS} if price else None,
        "coupon": None if booking or not price else coupon_result(coupon, price),
        "booking": {
            "id": booking.id,
            "status": booking.status,
            "payment_status": booking.payment.status,
        } if booking else None,
    }


def booking_data(booking):
    now = timezone.now()
    status = booking.status
    if status == "pending" and (
        booking.hold is None
        or booking.hold.status != "active"
        or booking.hold.expires_at <= now
    ):
        status = "unpaid"

    tickets = {ticket.booking_seat_id: ticket.ticket_code for ticket in booking.tickets.all()}
    booking_seats = sorted(
        booking.booking_seats.all(),
        key=lambda item: (item.seat.row_label, item.seat.seat_number),
    )
    return {
        "id": booking.id,
        "status": status,
        "event": event_summary(booking.event),
        "hold_id": booking.hold_id,
        "created_at": booking.created_at.isoformat(),
        "price": {field: getattr(booking, field) for field in PRICE_FIELDS},
        "refund_percent": refund_amount_for_seat(100, booking.event.starts_at, now),
        "seats": [
            {
                **seat_data(item.seat),
                "net_poisha": item.net_poisha,
                "ticket_code": tickets.get(item.id),
                "cancelled": item.cancelled_at is not None,
                "refund_poisha": (
                    item.refund_poisha
                    if item.cancelled_at
                    else refund_amount_for_seat(item.net_poisha, booking.event.starts_at, now)
                ),
            }
            for item in booking_seats
        ],
    }


def dashboard_data(event):
    seat_map = seat_map_data(event)
    sections = {}
    for seat in seat_map["seats"]:
        section = sections.setdefault(
            seat["section"],
            {"name": seat["section"], "sold": 0, "held": 0, "available": 0},
        )
        section[seat["status"]] += 1

    bookings = Booking.objects.filter(event=event)
    collected = bookings.filter(payment__status="succeeded").aggregate(
        total=Sum("payable_poisha"),
    )["total"] or 0
    refunded = BookingSeat.objects.filter(
        booking__event=event,
        cancelled_at__isnull=False,
    ).aggregate(total=Sum("refund_poisha"))["total"] or 0

    listed = (
        bookings.exclude(status="pending", organizer_issue="")
        .select_related("user")
        .prefetch_related("booking_seats__seat")
        .order_by("-id")
    )

    def row(booking):
        return {
            "id": booking.id,
            "customer": booking.user.username,
            "status": booking.status,
            "seats": [
                {"label": item.seat.seat_label, "cancelled": item.cancelled_at is not None}
                for item in booking.booking_seats.all()
            ],
            "payable_poisha": booking.payable_poisha,
            "created_at": booking.created_at.isoformat(),
            "issue": booking.organizer_issue,
        }

    return {
        "event": seat_map["event"],
        "seq": seat_map["seq"],
        "server_time": seat_map["server_time"],
        "sections": list(sections.values()),
        "collected_poisha": collected,
        "refunded_poisha": refunded,
        "issues": [row(item) for item in listed.exclude(organizer_issue="")],
        "bookings": [row(item) for item in listed[:50]],
    }
