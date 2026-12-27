import uuid

from django.db import transaction
from django.utils import timezone

from app.models import Booking, BookingSeat, Event, Hold, Payment, SeatReservation
from app.pricing import price_booking


class HoldEnded(Exception):
    pass


@transaction.atomic
def create_booking(hold_id, coupon, at=None):
    event_id = Hold.objects.values_list("event_id", flat=True).get(id=hold_id)
    Event.objects.select_for_update().get(id=event_id)
    hold = Hold.objects.select_for_update().get(id=hold_id)

    existing = Booking.objects.select_related("payment").filter(hold=hold).first()
    if existing:
        return existing, False

    now = at or timezone.now()
    reservations = (
        SeatReservation.objects.filter(
            hold=hold,
            status="hold",
            expires_at__gt=now,
        )
        .select_related("seat__section")
        .order_by("seat__row_label", "seat__seat_number")
    )
    seats = [reservation.seat for reservation in reservations]
    if not seats:
        raise HoldEnded

    price = price_booking(seats, [], coupon, hold.created_at)
    booking = Booking.objects.create(
        event_id=event_id,
        user_id=hold.user_id,
        hold=hold,
        status="pending",
        gross_poisha=price["gross_poisha"],
        subtotal_poisha=price["subtotal_poisha"],
        early_bird_discount_poisha=price["early_bird_discount_poisha"],
        booking_discount_poisha=price["booking_discount_poisha"],
        discount_code=price["discount_code"],
        service_fee_poisha=price["service_fee_poisha"],
        vat_poisha=price["vat_poisha"],
        payable_poisha=price["payable_poisha"],
        price_snapshot=price,
        created_at=now,
    )
    BookingSeat.objects.bulk_create([
        BookingSeat(
            booking=booking,
            seat_id=detail["seat_id"],
            net_poisha=detail["net_poisha"],
        )
        for detail in price["seat_details"]
    ])
    Payment.objects.create(
        booking=booking,
        provider_reference=f"pay_{uuid.uuid4().hex}",
        status="pending",
        payable_poisha=booking.payable_poisha,
        created_at=now,
    )
    return booking, True
