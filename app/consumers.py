import asyncio
from urllib.parse import parse_qs

from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer
from rest_framework_simplejwt.authentication import JWTAuthentication
from rest_framework_simplejwt.exceptions import InvalidToken, TokenError
from rest_framework.exceptions import AuthenticationFailed

from app.seat_feed import seat_feed
from app.seat_state import changes_since
from app.models import Event


def parse_seq(value):
    try:
        seq = int(value)
    except (TypeError, ValueError):
        return None
    return seq if seq >= 0 else None


def authenticate_token(token):
    if not token:
        return None
    try:
        validated = JWTAuthentication().get_validated_token(token)
        return JWTAuthentication().get_user(validated)
    except (InvalidToken, TokenError, AuthenticationFailed):
        return None


def get_event(event_id):
    return (
        Event.objects.select_related("organizer")
        .filter(id=event_id)
        .first()
    )


class SeatConsumer(AsyncJsonWebsocketConsumer):
    event_id = None

    async def connect(self):
        event_id = self.scope["url_route"]["kwargs"]["event_id"]
        query = parse_qs(self.scope["query_string"].decode())
        token = query.get("token", [None])[0]
        user = await database_sync_to_async(authenticate_token)(token)
        if user is None:
            await self.close(code=4401)
            return

        event = await database_sync_to_async(get_event)(event_id)
        if event is None:
            await self.close(code=4404)
            return
        if user.role == "organizer" and not event.organizer.user_id == user.id:
            await self.close(code=4403)
            return
        if user.role not in ("customer", "organizer"):
            await self.close(code=4403)
            return

        self.loop = asyncio.get_running_loop()
        await self.accept()

        self.event_id = event_id
        seat_feed.subscribe(event_id, self.on_feed)
        await self.catch_up(parse_seq(query.get("since", [None])[0]))

    async def disconnect(self, code):
        if self.event_id is not None:
            seat_feed.unsubscribe(self.event_id, self.on_feed)

    async def receive_json(self, content, **kwargs):
        if isinstance(content, dict) and content.get("type") == "sync":
            await self.catch_up(parse_seq(content.get("since")))

    async def catch_up(self, since):
        message = await database_sync_to_async(changes_since)(self.event_id, since)
        if message is None:
            await self.close(code=4404)
            return
        await self.send_json(message)

    def on_feed(self, message):
        if not self.loop.is_closed():
            asyncio.run_coroutine_threadsafe(self.send_json(message), self.loop)
