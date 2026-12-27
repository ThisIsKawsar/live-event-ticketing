from datetime import timedelta
import hashlib
import json

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework import status

from app.models import (
    Event,
    Hold,
    IdempotencyRecord,
    Seat,
    SeatReservation,
)
from app.seat_state import mark_seats_changed


HOLD_DURATION = timedelta(minutes=8)


class SeatConflict(Exception):
    def __init__(self, taken_seats):
        self.taken_seats = taken_seats


class LonelySeatViolation(Exception):
    def __init__(self, violations):
        self.violations = violations


def row_seats(seats):
    rows = {}
    for seat in seats:
        rows.setdefault(seat.row_label, []).append(seat)
    for row in rows:
        rows[row].sort(key=lambda seat: seat.seat_number)
    return rows


def is_lonely(row, unavailable_ids, index):
    neighbours = row[max(index - 1, 0):index] + row[index + 1:index + 2]
    return all(seat.id in unavailable_ids for seat in neighbours)


def newly_lonely_seats(rows, before, selected_ids):
    after = before | set(selected_ids)
    return [
        seat
        for row in rows.values()
        for index, seat in enumerate(row)
        if seat.id not in after
        and is_lonely(row, after, index)
        and not is_lonely(row, before, index)
    ]


def can_book_one_seat(rows, before):
    return any(
        seat.id not in before and not newly_lonely_seats({label: row}, before, [seat.id])
        for label, row in rows.items()
        for seat in row
    )


def unavailable_seat_ids(db, event_id, now):
    sold_ids = set(
        SeatReservation.objects.filter(event_id=event_id, status="sold")
        .values_list("seat_id", flat=True)
    )
    held_ids = set(
        SeatReservation.objects.filter(
            event_id=event_id,
            status="hold",
            expires_at__gt=now,
        ).values_list("seat_id", flat=True)
    )
    return sold_ids | held_ids


def validate_lonely_seats(event_id, selected_ids, now):
    all_seats = list(Seat.objects.filter(event_id=event_id).order_by("row_label", "seat_number"))
    rows = row_seats(all_seats)
    before = unavailable_seat_ids(None, event_id, now)
    lonely = newly_lonely_seats(rows, before, selected_ids)
    if not lonely:
        return
    if len(selected_ids) == 1 and not can_book_one_seat(rows, before):
        return
    raise LonelySeatViolation([
        {
            "rule": "LONELY-SEAT",
            "affected_seats": [seat.seat_label],
            "message": (
                f"{seat.seat_label} would be left as a single empty seat "
                "between unavailable seats."
            ),
        }
        for seat in lonely
    ])


@transaction.atomic
def create_hold(user, event_id, seat_ids, idempotency_key, at=None):
    payload = json.dumps(
        {"event_id": event_id, "seat_ids": sorted(seat_ids)},
        separators=(",", ":"),
    )
    request_hash = hashlib.sha256(payload.encode()).hexdigest()

    if len(seat_ids) > 6:
        raise ValidationError({"detail": "Maximum of six seats per hold"})
    if len(set(seat_ids)) != len(seat_ids):
        raise ValidationError({"detail": "Duplicate seat identifiers are not allowed"})

    event = Event.objects.select_for_update().filter(id=event_id).first()
    if event is None:
        raise ValidationError({"detail": "Event not found"}, code="not_found")

    if idempotency_key:
        existing = IdempotencyRecord.objects.select_for_update().filter(
            user=user,
            idempotency_key=idempotency_key,
        ).first()
        if existing:
            if existing.request_hash != request_hash:
                raise ValidationError({
                    "detail": "Idempotency-Key was already used with a different request"
                })
            return status.HTTP_200_OK, json.loads(existing.response_body)

    now = at or timezone.now()
    seats = list(
        Seat.objects.select_for_update()
        .filter(event_id=event_id)
        .order_by("row_label", "seat_number")
    )
    seats_by_id = {seat.id: seat for seat in seats}
    if any(seat_id not in seats_by_id for seat_id in seat_ids):
        raise ValidationError({
            "detail": "Invalid seat identifier or seat does not belong to this event"
        })
    selected_seats = [seats_by_id[seat_id] for seat_id in seat_ids]

    expired = list(
        SeatReservation.objects.select_for_update().filter(
            event_id=event_id,
            status="hold",
            expires_at__lte=now,
        )
    )
    expired_hold_ids = {item.hold_id for item in expired if item.hold_id}
    SeatReservation.objects.filter(
        seat_id__in=[item.seat_id for item in expired]
    ).delete()
    Hold.objects.filter(id__in=expired_hold_ids).update(status="expired")

    taken_reservations = list(
        SeatReservation.objects.select_for_update().filter(
            event_id=event_id,
            seat_id__in=seat_ids,
        )
    )
    taken_ids = {
        item.seat_id
        for item in taken_reservations
        if item.status == "sold"
        or (item.status == "hold" and item.expires_at is not None and item.expires_at > now)
    }
    if taken_ids:
        labels = sorted(
            seat.seat_label for seat in selected_seats if seat.id in taken_ids
        )
        raise SeatConflict(labels)

    validate_lonely_seats(event_id, seat_ids, now)

    expires_at = now + HOLD_DURATION
    hold = Hold.objects.create(
        event_id=event_id,
        user=user,
        created_at=now,
        expires_at=expires_at,
        status="active",
        seat_ids=[seat.id for seat in selected_seats],
    )
    SeatReservation.objects.bulk_create([
        SeatReservation(
            seat_id=seat.id,
            event_id=event_id,
            user=user,
            hold=hold,
            status="hold",
            expires_at=expires_at,
        )
        for seat in selected_seats
    ])
    mark_seats_changed(
        event_id,
        {item.seat_id for item in expired} | set(seat_ids),
    )

    response = {
        "hold_id": hold.id,
        "event_id": event_id,
        "expires_at": expires_at.isoformat(),
        "server_time": now.isoformat(),
        "seats": [
            {
                "id": seat.id,
                "label": seat.seat_label,
                "row": seat.row_label,
                "number": seat.seat_number,
            }
            for seat in selected_seats
        ],
    }
    if idempotency_key:
        IdempotencyRecord.objects.create(
            user=user,
            idempotency_key=idempotency_key,
            request_hash=request_hash,
            response_status=200,
            response_body=json.dumps(response),
        )
    return status.HTTP_200_OK, response
