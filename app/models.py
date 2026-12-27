from django.conf import settings
from django.contrib.auth.models import AbstractUser
from django.db import models
from django.utils import timezone


class User(AbstractUser):
    role = models.CharField(
        max_length=20,
        choices=(("customer", "Customer"), ("organizer", "Organizer")),
        default="customer",
    )


class Organizer(models.Model):
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    name = models.CharField(max_length=255)


class Venue(models.Model):
    name = models.CharField(max_length=255)


class Event(models.Model):
    venue = models.ForeignKey(Venue, on_delete=models.CASCADE)
    organizer = models.ForeignKey(Organizer, on_delete=models.CASCADE)
    name = models.CharField(max_length=255)
    starts_at = models.DateTimeField(default=timezone.now)
    seat_seq = models.PositiveBigIntegerField(default=0)


class Section(models.Model):
    venue = models.ForeignKey(Venue, on_delete=models.CASCADE)
    name = models.CharField(max_length=100)

    class Meta:
        unique_together = ("venue", "name")


class Seat(models.Model):
    event = models.ForeignKey(Event, on_delete=models.CASCADE)
    section = models.ForeignKey(Section, on_delete=models.CASCADE)
    row_label = models.CharField(max_length=20)
    seat_number = models.PositiveIntegerField()
    seat_label = models.CharField(max_length=40)
    price_poisha = models.PositiveIntegerField()
    changed_seq = models.PositiveBigIntegerField(default=0)

    class Meta:
        indexes = [
            models.Index(fields=["event", "row_label", "seat_number"]),
            models.Index(fields=["event", "changed_seq"]),
        ]
        unique_together = (
            ("event", "row_label", "seat_number"),
            ("event", "seat_label"),
        )


class Hold(models.Model):
    event = models.ForeignKey(Event, on_delete=models.CASCADE)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    created_at = models.DateTimeField(default=timezone.now)
    expires_at = models.DateTimeField()
    status = models.CharField(max_length=20, default="active")
    seat_ids = models.JSONField(default=list)


class SeatReservation(models.Model):
    seat = models.OneToOneField(Seat, on_delete=models.CASCADE, primary_key=True)
    event = models.ForeignKey(Event, on_delete=models.CASCADE)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    hold = models.ForeignKey(Hold, null=True, blank=True, on_delete=models.CASCADE)
    booking_id = models.PositiveIntegerField(null=True, blank=True)
    status = models.CharField(max_length=20)
    expires_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=models.Q(status__in=("hold", "sold")),
                name="reservation_status",
            )
        ]
        indexes = [
            models.Index(fields=["event", "status"]),
        ]


class IdempotencyRecord(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    idempotency_key = models.CharField(max_length=255)
    request_hash = models.CharField(max_length=64)
    response_status = models.PositiveIntegerField()
    response_body = models.TextField()

    class Meta:
        unique_together = ("user", "idempotency_key")


class Booking(models.Model):
    event = models.ForeignKey(Event, on_delete=models.CASCADE)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    hold = models.ForeignKey(Hold, null=True, blank=True, on_delete=models.SET_NULL)
    status = models.CharField(
        max_length=20,
        choices=(
            ("pending", "Pending"),
            ("paid", "Paid"),
            ("late_refund", "Late payment awaiting refund"),
            ("cancelled", "Cancelled"),
        ),
        default="pending",
    )
    gross_poisha = models.PositiveIntegerField(default=0)
    subtotal_poisha = models.PositiveIntegerField(default=0)
    early_bird_discount_poisha = models.PositiveIntegerField(default=0)
    booking_discount_poisha = models.PositiveIntegerField(default=0)
    discount_code = models.CharField(max_length=20, null=True, blank=True)
    service_fee_poisha = models.PositiveIntegerField(default=0)
    vat_poisha = models.PositiveIntegerField(default=0)
    payable_poisha = models.PositiveIntegerField(default=0)
    price_snapshot = models.JSONField(default=dict)
    created_at = models.DateTimeField(default=timezone.now)
    paid_at = models.DateTimeField(null=True, blank=True)
    organizer_issue = models.TextField(blank=True, default="")


class BookingSeat(models.Model):
    booking = models.ForeignKey(
        Booking,
        on_delete=models.CASCADE,
        related_name="booking_seats",
    )
    seat = models.ForeignKey(Seat, on_delete=models.PROTECT)
    net_poisha = models.PositiveIntegerField()
    refund_poisha = models.PositiveIntegerField(default=0)
    cancelled_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("booking", "seat"),
                name="one_row_per_seat_in_booking",
            )
        ]


class Payment(models.Model):
    booking = models.OneToOneField(
        Booking,
        on_delete=models.CASCADE,
        related_name="payment",
    )
    provider_reference = models.CharField(max_length=100, unique=True)
    status = models.CharField(
        max_length=20,
        choices=(
            ("pending", "Pending"),
            ("succeeded", "Succeeded"),
            ("failed", "Failed"),
            ("late_refund", "Late payment awaiting refund"),
        ),
        default="pending",
    )
    payable_poisha = models.PositiveIntegerField()
    last_reason = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)


class WebhookEvent(models.Model):
    event_id = models.CharField(max_length=100)
    event_type = models.CharField(max_length=50)
    booking = models.ForeignKey(
        Booking,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
    )
    raw_body = models.TextField()
    timestamp = models.CharField(max_length=50, blank=True, default="")
    signature_valid = models.BooleanField(default=False)
    stale_or_future = models.BooleanField(default=False)
    amount_poisha = models.PositiveIntegerField(null=True, blank=True)
    processing_result = models.CharField(max_length=100, blank=True, default="")
    received_at = models.DateTimeField(default=timezone.now)

    class Meta:
        indexes = [
            models.Index(fields=["event_id"]),
            models.Index(fields=["received_at"]),
        ]


class ProcessedWebhook(models.Model):
    event_id = models.CharField(max_length=100, primary_key=True)
    processed_at = models.DateTimeField(default=timezone.now)


class Ticket(models.Model):
    booking = models.ForeignKey(
        Booking,
        on_delete=models.CASCADE,
        related_name="tickets",
    )
    booking_seat = models.OneToOneField(
        BookingSeat,
        on_delete=models.CASCADE,
        related_name="ticket",
    )
    ticket_code = models.CharField(max_length=100, unique=True)
    created_at = models.DateTimeField(default=timezone.now)


class OutboxEvent(models.Model):
    event_type = models.CharField(max_length=100)
    booking = models.ForeignKey(
        Booking,
        on_delete=models.CASCADE,
        related_name="outbox_events",
    )
    payload = models.JSONField(default=dict)
    status = models.CharField(max_length=20, default="pending")
    attempts = models.PositiveIntegerField(default=0)
    available_at = models.DateTimeField(default=timezone.now)
    last_error = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(default=timezone.now)
    processed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("event_type", "booking"),
                name="one_outbox_ticket_event_per_booking",
            )
        ]
