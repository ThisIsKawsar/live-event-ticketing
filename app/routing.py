from django.urls import path

from app.consumers import SeatConsumer


websocket_urlpatterns = [
    path("ws/events/<int:event_id>/seats/", SeatConsumer.as_asgi()),
]
