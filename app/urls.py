from django.urls import path
from app.views import (
    BookingCancelView,
    BookingDetailView,
    BookingListView,
    CurrentHoldView,
    DashboardView,
    EventListView,
    HoldDetailView,
    HoldView,
    PaymentActionView,
    PaymentWebhookView,
    SeatMapView,
    SessionView,
)


urlpatterns = [
    path("holds/", HoldView.as_view(), name="holds"),
    path("holds/<int:hold_id>/", HoldDetailView.as_view(), name="hold-detail"),
    path("session/", SessionView.as_view(), name="session"),
    path("events/", EventListView.as_view(), name="events"),
    path("events/<int:event_id>/", SeatMapView.as_view(), name="seat-map"),
    path("events/<int:event_id>/hold/", CurrentHoldView.as_view(), name="current-hold"),
    path("organizer/events/", DashboardView.as_view(), name="organizer-events"),
    path(
        "organizer/events/<int:event_id>/",
        DashboardView.as_view(),
        name="organizer-dashboard",
    ),
    path("bookings/", BookingListView.as_view(), name="booking-from-hold"),
    path("bookings/<int:booking_id>/", BookingDetailView.as_view(), name="booking-detail"),
    path(
        "bookings/<int:booking_id>/cancel/",
        BookingCancelView.as_view(),
        name="booking-cancel",
    ),
    path(
        "payments/<int:booking_id>/<str:action>/",
        PaymentActionView.as_view(),
        name="payment-action",
    ),
    path(
        "webhooks/payment/",
        PaymentWebhookView.as_view(),
        name="payment-webhook",
    ),
]
