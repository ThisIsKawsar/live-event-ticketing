from django.core.cache import cache
from django.db import transaction
from django.conf import settings
from django.http import Http404
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.permissions import AllowAny
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response
from rest_framework.views import APIView

from app.hold_service import (
    create_hold,
    LonelySeatViolation,
    SeatConflict,
)
from app.serializers import HoldRequestSerializer
from app.booking_service import HoldEnded, create_booking
from app.models import (
    Booking,
    BookingSeat,
    Event,
    Hold,
    SeatReservation,
)
from app.payment_service import process_webhook_event, verify_signature
from app.pricing import refund_amount_for_seat
from app.read_models import (
    booking_data,
    dashboard_data,
    event_summary,
    hold_data,
    seat_map_data,
)
from app.seat_state import mark_seats_changed, release_hold
import hashlib
import hmac
import json
import uuid


def parse_id(value):
    try:
        return int(value)
    except (TypeError, ValueError):
        raise Http404


def require_role(request, *roles):
    if getattr(request.user, "role", None) not in roles:
        raise PermissionDenied("This action is not available for your account role")


class EventListView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]

    def get(self, request):
        events = Event.objects.select_related("venue").order_by("starts_at", "id")
        return Response({"events": [event_summary(event) for event in events]})


class SeatMapView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]

    def get(self, request, event_id):
        event = get_object_or_404(Event.objects.select_related("venue"), id=event_id)
        return Response(seat_map_data(event))


class DashboardView(APIView):
    def get(self, request, event_id=None):
        if request.user.role != "organizer":
            raise PermissionDenied("Only organizers may open the dashboard")
        events = (
            Event.objects.select_related("venue")
            .filter(organizer__user=request.user)
            .order_by("starts_at", "id")
        )
        if event_id is None:
            return Response({"events": [event_summary(event) for event in events]})
        return Response(dashboard_data(get_object_or_404(events, id=event_id)))


class SessionView(APIView):
    def get(self, request):
        return Response({"username": request.user.username, "role": request.user.role})


class HoldView(APIView):
    def post(self, request):
        if not hasattr(request.user, "pk") or not request.user.is_authenticated:
            return Response({"detail": "Authentication required"}, status=401)
        require_role(request, "customer")

        key = f"hold-rate:{request.user.id}"
        attempts = cache.get(key, 0)
        limit = settings.HOLD_CREATE_RATE_LIMIT
        if attempts >= limit:
            return Response(
                {"detail": "Hold creation rate limit exceeded"},
                status=429,
            )
        cache.set(
            key,
            attempts + 1,
            timeout=settings.HOLD_CREATE_RATE_WINDOW_SECONDS,
        )

        serializer = HoldRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        idempotency_key = request.headers.get("Idempotency-Key")
        try:
            response_status, response = create_hold(
                user=request.user,
                event_id=serializer.validated_data["event_id"],
                seat_ids=serializer.validated_data["seat_ids"],
                idempotency_key=idempotency_key,
            )
            return Response(response, status=response_status)
        except SeatConflict as exc:
            return Response(
                {"code": "seats_taken", "taken_seats": exc.taken_seats},
                status=409,
            )
        except LonelySeatViolation as exc:
            return Response(
                {"code": "lonely_seat", "violations": exc.violations},
                status=422,
            )


class HoldDetailView(APIView):
    def get(self, request, hold_id):
        require_role(request, "customer")
        hold = get_object_or_404(
            Hold.objects.select_related("event__venue"),
            id=hold_id,
            user=request.user,
        )
        return Response(hold_data(hold, request.query_params.get("coupon")))

    def delete(self, request, hold_id):
        require_role(request, "customer")
        hold = get_object_or_404(Hold, id=hold_id, user=request.user)
        release_hold(hold)
        return Response(status=204)


class CurrentHoldView(APIView):
    def get(self, request, event_id):
        require_role(request, "customer")
        hold = (
            Hold.objects.select_related("event__venue")
            .filter(
                event_id=event_id,
                user=request.user,
                status="active",
                expires_at__gt=timezone.now(),
                seatreservation__status="hold",
            )
            .order_by("-id")
            .first()
        )
        return Response({"hold": hold_data(hold) if hold else None})


class BookingCancelView(APIView):
    @transaction.atomic
    def post(self, request, booking_id):
        require_role(request, "customer")
        booking = (
            Booking.objects.select_for_update()
            .filter(id=booking_id, user=request.user)
            .first()
        )
        if booking is None:
            raise Http404
        if booking.status != "paid":
            return Response(
                {"detail": "Only paid bookings may be cancelled"},
                status=409,
            )

        requested_ids = request.data.get("seat_ids")
        booking_seats = list(
            BookingSeat.objects.select_for_update()
            .filter(booking=booking, cancelled_at__isnull=True)
        )
        if requested_ids is None:
            requested_ids = [item.seat_id for item in booking_seats]
        if not isinstance(requested_ids, list):
            return Response({"detail": "seat_ids must be a list"}, status=400)
        if not all(isinstance(item, int) for item in requested_ids):
            return Response({"detail": "seat_ids must contain integers"}, status=400)
        if len(set(requested_ids)) != len(requested_ids):
            return Response({"detail": "Duplicate seat identifiers are not allowed"}, status=400)

        eligible = {item.seat_id: item for item in booking_seats}
        invalid = set(requested_ids) - set(eligible)
        if invalid:
            raise Http404

        Event.objects.select_for_update().get(id=booking.event_id)
        now = timezone.now()
        refunds = []
        for seat_id in requested_ids:
            booking_seat = eligible[seat_id]
            refund = refund_amount_for_seat(
                booking_seat.net_poisha,
                booking.event.starts_at,
                now,
            )
            booking_seat.refund_poisha = refund
            booking_seat.cancelled_at = now
            booking_seat.save(update_fields=["refund_poisha", "cancelled_at"])
            SeatReservation.objects.filter(seat_id=seat_id).delete()
            refunds.append({
                "seat_id": seat_id,
                "refund_poisha": refund,
            })

        mark_seats_changed(booking.event_id, requested_ids)

        remaining = BookingSeat.objects.filter(
            booking=booking,
            cancelled_at__isnull=True,
        ).exists()
        if not remaining:
            booking.status = "cancelled"
            booking.save(update_fields=["status"])

        return Response({
            "booking_id": booking.id,
            "status": booking.status,
            "refunds": refunds,
            "refund_total_poisha": sum(item["refund_poisha"] for item in refunds),
        })


class BookingListView(APIView):
    def get(self, request):
        require_role(request, "customer")
        bookings = (
            Booking.objects.filter(user=request.user)
            .select_related("event__venue", "hold", "payment")
            .prefetch_related("booking_seats__seat__section", "tickets")
            .order_by("-id")
        )
        return Response({"bookings": [booking_data(item) for item in bookings]})

    def post(self, request):
        require_role(request, "customer")
        hold = get_object_or_404(
            Hold,
            id=parse_id(request.data.get("hold_id")),
            user=request.user,
        )
        try:
            booking, created = create_booking(hold.id, request.data.get("coupon"))
        except HoldEnded:
            return Response(
                {"code": "hold_expired", "detail": "The hold on these seats has ended"},
                status=409,
            )
        return Response({
            "booking_id": booking.id,
            "status": booking.status,
            "payable_poisha": booking.payable_poisha,
            "provider_reference": booking.payment.provider_reference,
            "price_snapshot": booking.price_snapshot,
        }, status=201 if created else 200)


class BookingDetailView(APIView):
    def get(self, request, booking_id):
        require_role(request, "customer")
        booking = get_object_or_404(
            Booking.objects.select_related("event__venue", "hold", "payment"),
            id=booking_id,
            user=request.user,
        )
        return Response(booking_data(booking))


class PaymentWebhookView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]

    def post(self, request):
        raw_body = request.body
        timestamp = (
            request.headers.get("X-Webhook-Timestamp")
            or request.headers.get("X-Signature-Timestamp")
            or request.headers.get("X-Timestamp")
            or ""
        )
        signature = (
            request.headers.get("X-Webhook-Signature")
            or request.headers.get("X-Signature")
            or ""
        )
        signature_valid, stale = verify_signature(raw_body, timestamp, signature)
        status_code, body = process_webhook_event(
            raw_body,
            timestamp,
            signature_valid,
            stale,
        )
        return Response(body, status=status_code)


class PaymentActionView(APIView):
    @transaction.atomic
    def post(self, request, booking_id, action):
        require_role(request, "customer")
        booking = (
            Booking.objects.select_for_update()
            .filter(id=booking_id, user=request.user)
            .first()
        )
        if booking is None:
            raise Http404
        payment = getattr(booking, "payment", None)
        if payment is None:
            raise Http404

        if action not in ("succeed", "fail", "succeed_duplicate", "delayed_success"):
            return Response({"detail": "Unknown fake payment action"}, status=400)

        event_type = "payment.failed" if action == "fail" else "payment.succeeded"
        event_id = f"evt_{uuid.uuid4().hex}"
        if action == "succeed_duplicate":
            event_id = f"evt_duplicate_{booking.id}"

        payload = {
            "event_id": event_id,
            "event_type": event_type,
            "booking_id": booking.id,
            "amount_poisha": payment.payable_poisha,
        }
        raw_body = json.dumps(payload, separators=(",", ":")).encode()
        timestamp = str(int(timezone.now().timestamp()))
        canonical = timestamp.encode() + b"." + raw_body
        signature = hmac.new(
            settings.PAYMENT_WEBHOOK_SECRET.encode(),
            canonical,
            hashlib.sha256,
        ).hexdigest()

        if action == "delayed_success":
            release_hold(booking.hold)
            Hold.objects.filter(id=booking.hold_id, status="released").update(
                status="expired",
                expires_at=timezone.now(),
            )

        status_code, body = process_webhook_event(
            raw_body,
            timestamp,
            True,
            False,
        )
        body["action"] = action
        body["event_id"] = event_id
        return Response(body, status=status_code)
