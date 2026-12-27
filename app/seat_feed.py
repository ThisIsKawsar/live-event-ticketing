import logging
import threading
import time

from django.db import connection
from django.utils import timezone

from app.models import Event, SeatReservation
from app.seat_state import changes_since, release_expired_holds


logger = logging.getLogger(__name__)

TICK_SECONDS = 0.25
BEAT_SECONDS = 5


class SeatFeed:
    def __init__(self):
        self._lock = threading.Lock()
        self._subscribers = {}
        self._sent_seq = {}
        self._running = False

    def subscribe(self, event_id, callback):
        with self._lock:
            self._subscribers.setdefault(event_id, set()).add(callback)
            if not self._running:
                self._running = True
                threading.Thread(target=self._run, name="seat-feed", daemon=True).start()

    def unsubscribe(self, event_id, callback):
        with self._lock:
            callbacks = self._subscribers.get(event_id, set())
            callbacks.discard(callback)
            if not callbacks:
                self._subscribers.pop(event_id, None)
                self._sent_seq.pop(event_id, None)

    def _run(self):
        next_beat = time.monotonic() + BEAT_SECONDS
        while True:
            with self._lock:
                event_ids = list(self._subscribers)
                if not event_ids:
                    self._running = False
                    break
            try:
                beat = time.monotonic() >= next_beat
                if beat:
                    next_beat = time.monotonic() + BEAT_SECONDS
                self._tick(event_ids, beat)
            except Exception:
                logger.exception("Seat feed tick failed")
                connection.close()
            time.sleep(TICK_SECONDS)
        connection.close()

    def _tick(self, event_ids, beat):
        expired = (
            SeatReservation.objects.filter(
                event_id__in=event_ids,
                status="hold",
                expires_at__lte=timezone.now(),
            )
            .values_list("event_id", flat=True)
            .distinct()
        )
        for event_id in list(expired):
            release_expired_holds(event_id)

        current = Event.objects.filter(id__in=event_ids).values_list("id", "seat_seq")
        for event_id, seq in list(current):
            sent = self._sent_seq.setdefault(event_id, seq)
            if seq != sent:
                message = changes_since(event_id, sent)
                sent = self._sent_seq[event_id] = message["to"]
                self._publish(event_id, message)
            if beat:
                self._publish(event_id, {
                    "type": "beat",
                    "seq": sent,
                    "server_time": timezone.now().isoformat(),
                })

    def _publish(self, event_id, message):
        with self._lock:
            callbacks = list(self._subscribers.get(event_id, ()))
        for callback in callbacks:
            callback(message)


seat_feed = SeatFeed()
