import { syncClock } from "./clock";
import type { SeatStatus } from "./types";
import { getSession } from "./session";

export type FeedStatus = "connecting" | "live" | "reconnecting";

type FeedMessage =
  | {
      type: "seats";
      from: number;
      to: number;
      reset: boolean;
      seats: [number, SeatStatus][];
      server_time: string;
    }
  | { type: "beat"; seq: number; server_time: string };

interface Handlers {
  onSeats: (seats: [number, SeatStatus][]) => void;
  onStatus: (status: FeedStatus) => void;
}

const SILENCE_LIMIT = 12_000;
const MAX_DELAY = 8_000;

export function openSeatFeed(eventId: number, startSeq: number, handlers: Handlers) {
  let seq = startSeq;
  let socket: WebSocket | null = null;
  let attempts = 0;
  let retryTimer = 0;
  let silenceTimer = 0;

  function drop() {
    clearTimeout(silenceTimer);
    clearTimeout(retryTimer);
    const old = socket;
    socket = null;
    old?.close();
  }

  function retry() {
    drop();
    handlers.onStatus("reconnecting");
    const delay = Math.min(MAX_DELAY, 500 * 2 ** attempts);
    attempts += 1;
    retryTimer = window.setTimeout(connect, delay * (0.7 + Math.random() * 0.3));
  }

  function expectMessage() {
    clearTimeout(silenceTimer);
    silenceTimer = window.setTimeout(retry, SILENCE_LIMIT);
  }

  function requestSync() {
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: "sync", since: seq }));
    }
  }

  function connect() {
    drop();
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    const token = getSession()?.token;
    const auth = token ? `&token=${encodeURIComponent(token)}` : "";
    const opened = new WebSocket(
      `${scheme}://${location.host}/ws/events/${eventId}/seats/?since=${seq}${auth}`,
    );
    socket = opened;
    expectMessage();
    opened.onmessage = (event) => {
      if (socket === opened) receive(JSON.parse(event.data));
    };
    opened.onclose = () => {
      if (socket === opened) retry();
    };
  }

  function receive(message: FeedMessage) {
    expectMessage();
    syncClock(message.server_time);
    if (message.type === "beat") {
      if (message.seq > seq) requestSync();
      return;
    }
    if (!message.reset && message.from > seq) {
      requestSync();
      return;
    }
    attempts = 0;
    if (message.reset || message.to >= seq) {
      seq = message.to;
      if (message.seats.length) handlers.onSeats(message.seats);
    }
    handlers.onStatus("live");
  }

  function reconnectNow() {
    attempts = 0;
    connect();
  }

  function wake() {
    if (document.visibilityState !== "visible") return;
    if (socket?.readyState === WebSocket.OPEN) requestSync();
    else reconnectNow();
  }

  window.addEventListener("offline", retry);
  window.addEventListener("online", reconnectNow);
  document.addEventListener("visibilitychange", wake);
  handlers.onStatus("connecting");
  connect();

  return () => {
    window.removeEventListener("offline", retry);
    window.removeEventListener("online", reconnectNow);
    document.removeEventListener("visibilitychange", wake);
    drop();
  };
}
