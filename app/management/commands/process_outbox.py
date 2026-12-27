import time

from django.core.management.base import BaseCommand
from django.db import transaction
from django.utils import timezone

from app.models import OutboxEvent, Ticket


class Command(BaseCommand):
    help = "Process durable outbox ticket creation jobs"

    def add_arguments(self, parser):
        parser.add_argument(
            "--watch",
            action="store_true",
            help="Keep running and look for new jobs every second",
        )

    def handle(self, *args, **options):
        self.process_pending()
        while options["watch"]:
            time.sleep(1)
            self.process_pending()

    def process_pending(self):
        processed = 0
        while True:
            with transaction.atomic():
                event = (
                    OutboxEvent.objects.select_for_update()
                    .select_related("booking")
                    .filter(status="pending", available_at__lte=timezone.now())
                    .first()
                )
                if event is None:
                    break

                event.status = "processing"
                event.attempts += 1
                event.save(update_fields=["status", "attempts"])
                try:
                    for booking_seat in event.booking.booking_seats.select_related("seat"):
                        Ticket.objects.get_or_create(
                            booking=event.booking,
                            booking_seat=booking_seat,
                            defaults={
                                "ticket_code": (
                                    f"T-{event.booking.id}-{booking_seat.seat_id}"
                                )
                            },
                        )
                    event.status = "processed"
                    event.processed_at = timezone.now()
                    event.last_error = ""
                    event.save(update_fields=["status", "processed_at", "last_error"])
                    processed += 1
                except Exception as exc:
                    event.status = "pending"
                    event.last_error = str(exc)
                    event.save(update_fields=["status", "last_error"])
