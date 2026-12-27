from django.db import transaction
from django.db.models import F
from django.utils import timezone

from app.models import Event, Hold, Seat, SeatReservation


def mark_seats_changed(event_id, seat_ids):
    seat_ids = list(seat_ids)
    if not seat_ids:
        return
    Event.objects.filter(id=event_id).update(seat_seq=F("seat_seq") + 1)
    seq = Event.objects.values_list("seat_seq", flat=True).get(id=event_id)
    Seat.objects.filter(id__in=seat_ids).update(changed_seq=seq)


def seat_statuses(event_id, seat_ids):
    now = timezone.now()
    statuses = {seat_id: "available" for seat_id in seat_ids}
    reservations = SeatReservation.objects.filter(
        event_id=event_id,
        seat_id__in=seat_ids,
    ).values_list("seat_id", "status", "expires_at")
    for seat_id, status, expires_at in reservations:
        if status == "sold":
            statuses[seat_id] = "sold"
        elif expires_at and expires_at > now:
            statuses[seat_id] = "held"
    return statuses


def changes_since(event_id, since):
    seq = Event.objects.values_list("seat_seq", flat=True).filter(id=event_id).first()
    if seq is None:
        return None
    reset = since is None or since > seq
    seats = Seat.objects.filter(event_id=event_id)
    if not reset:
        seats = seats.filter(changed_seq__gt=since)
    statuses = seat_statuses(event_id, list(seats.values_list("id", flat=True)))
    return {
        "type": "seats",
        "from": 0 if reset else since,
        "to": seq,
        "reset": reset,
        "seats": [[seat_id, status] for seat_id, status in statuses.items()],
        "server_time": timezone.now().isoformat(),
    }


@transaction.atomic
def release_expired_holds(event_id):
    Event.objects.select_for_update().get(id=event_id)
    expired = SeatReservation.objects.filter(
        event_id=event_id,
        status="hold",
        expires_at__lte=timezone.now(),
    )
    rows = list(expired.values_list("seat_id", "hold_id"))
    seat_ids = [seat_id for seat_id, _ in rows]
    SeatReservation.objects.filter(seat_id__in=seat_ids).delete()
    Hold.objects.filter(
        id__in={hold_id for _, hold_id in rows},
        status="active",
    ).update(status="expired")
    mark_seats_changed(event_id, seat_ids)


@transaction.atomic
def release_hold(hold):
    Event.objects.select_for_update().get(id=hold.event_id)
    reservations = SeatReservation.objects.filter(hold=hold, status="hold")
    seat_ids = list(reservations.values_list("seat_id", flat=True))
    reservations.delete()
    Hold.objects.filter(id=hold.id, status="active").update(status="released")
    mark_seats_changed(hold.event_id, seat_ids)
