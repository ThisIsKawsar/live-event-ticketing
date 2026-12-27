from datetime import datetime
import json

from django.core.management.base import BaseCommand
from django.db import transaction

from app.booking_service import create_booking
from app.hold_service import create_hold
from app.models import Event, Organizer, Seat, Section, User, Venue
from app.payment_service import process_webhook_event
from app.pricing import DHAKA


EVENT_NAME = "Dhaka Winter Concert"
EVENT_STARTS_AT = datetime(2027, 1, 15, 19, 0, tzinfo=DHAKA)

# Section, rows, seats per row, price in BDT
LAYOUT = (
    ("VIP", "AB", 10, 3500),
    ("GOLD", "CDEF", 12, 2250),
    ("SILVER", "GHJKLM", 15, 1275),
)

# Booking, hold and payment time, seats, coupon
BOOKINGS = (
    ("B1", "2026-12-30T17:45:00Z", "A-1 A-2", None),
    ("B2", "2026-12-30T18:15:00Z", "C-1 C-2 C-3 C-4", "STAGE15"),
    ("B3", "2026-12-31T17:59:59Z", "G-1 G-2 G-3", "STAGE15"),
    ("B4", "2026-12-31T18:00:00Z", "G-4 G-5 G-6", "STAGE15"),
    ("B5", "2027-01-09T18:00:00Z", "D-5 D-6 D-7 H-8", "STAGE15"),
    ("B6", "2027-01-10T06:30:00Z", "A-3 A-4 A-5 A-6 A-7 A-8", None),
)


class Command(BaseCommand):
    help = "Seed the demo users, the Dhaka Winter Concert and bookings B1 to B6"

    @transaction.atomic
    def handle(self, *args, **options):
        customer = self.seed_user("customer", "customer", "customer123")
        self.seed_user("customer2", "customer", "customer123")
        organizer_user = self.seed_user("organizer", "organizer", "organizer123")
        organizer, _ = Organizer.objects.get_or_create(
            user=organizer_user,
            defaults={"name": "Test Organizer"},
        )
        venue, _ = Venue.objects.get_or_create(name="Meghna Hall, Dhaka")
        event, created = Event.objects.get_or_create(
            venue=venue,
            organizer=organizer,
            name=EVENT_NAME,
            defaults={"starts_at": EVENT_STARTS_AT},
        )
        if created:
            self.seed_seats(event)
            for booking in BOOKINGS:
                self.seed_booking(event, customer, *booking)
        self.stdout.write(self.style.SUCCESS("Ticketing data seeded"))

    def seed_user(self, username, role, password):
        user, _ = User.objects.get_or_create(username=username)
        user.email = f"{username}@example.com"
        user.role = role
        user.is_staff = role == "organizer"
        user.set_password(password)
        user.save()
        return user

    def seed_seats(self, event):
        for name, rows, seats_per_row, price_bdt in LAYOUT:
            section, _ = Section.objects.get_or_create(venue=event.venue, name=name)
            Seat.objects.bulk_create([
                Seat(
                    event=event,
                    section=section,
                    row_label=row,
                    seat_number=number,
                    seat_label=f"{row}-{number}",
                    price_poisha=price_bdt * 100,
                )
                for row in rows
                for number in range(1, seats_per_row + 1)
            ])

    def seed_booking(self, event, customer, name, time, labels, coupon):
        at = datetime.fromisoformat(time)
        seat_ids = dict(
            Seat.objects.filter(event=event).values_list("seat_label", "id")
        )
        _, hold = create_hold(
            customer,
            event.id,
            [seat_ids[label] for label in labels.split()],
            None,
            at=at,
        )
        booking, _ = create_booking(hold["hold_id"], coupon, at=at)
        body = json.dumps({
            "event_id": f"evt_seed_{event.id}_{name}",
            "event_type": "payment.succeeded",
            "booking_id": booking.id,
            "amount_poisha": booking.payable_poisha,
        }).encode()
        _, result = process_webhook_event(
            body,
            "",
            signature_valid=True,
            stale=False,
            at=at,
        )
        if result["code"] != "paid":
            raise RuntimeError(f"{name} was not paid: {result['code']}")
        self.stdout.write(f"{name}: {booking.payable_poisha // 100:,} BDT")
