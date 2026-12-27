import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Countdown,
  Loading,
  LoadFailed,
  Notice,
  PageTitle,
  useCountdown,
} from "../components/common";
import { Legend, SeatGrid, type SeatLook } from "../components/SeatGrid";
import { api, ApiError, errorMessage, NetworkError } from "../lib/api";
import { syncClock } from "../lib/clock";
import { list, plural, taka, when } from "../lib/format";
import { linkTo, navigate } from "../lib/router";
import { openSeatFeed, type FeedStatus } from "../lib/seatFeed";
import {
  bestGroups,
  groupRows,
  loadSelection,
  MAX_SEATS,
  saveSelection,
  strandedSeats,
} from "../lib/seats";
import { useSession } from "../lib/session";
import type { Hold, Seat, SeatMapData, SeatStatus } from "../lib/types";
import { useLoad } from "../lib/useLoad";
import { SignIn } from "./SignIn";

interface Message {
  tone: "info" | "warning" | "error";
  title: string;
  text?: string;
}

export function SeatMapScreen({ eventId }: { eventId: number }) {
  const { data, error, reload } = useLoad<SeatMapData>(`/events/${eventId}/`);
  if (data) return <SeatMap initial={data} />;
  if (error) return <LoadFailed error={error} what="this event" retry={reload} />;
  return <Loading label="Loading the seat map" lines={9} />;
}

function ConnectionState({ status }: { status: FeedStatus }) {
  const text = {
    connecting: "Connecting to live seats…",
    live: "Seats update live",
    reconnecting: "Reconnecting. Seats may be out of date.",
  }[status];
  return (
    <p className={`connection connection-${status}`} role="status">
      <span aria-hidden="true">{status === "live" ? "●" : status === "connecting" ? "○" : "!"}</span>
      {text}
    </p>
  );
}

function SeatMap({ initial }: { initial: SeatMapData }) {
  const eventId = initial.event.id;
  const session = useSession();
  const [seats, setSeats] = useState(initial.seats);
  const [feedStatus, setFeedStatus] = useState<FeedStatus>("connecting");
  const [selected, setSelected] = useState(() => {
    const known = new Set(initial.seats.map((seat) => seat.id));
    return loadSelection(eventId).filter((id) => known.has(id));
  });
  const [hold, setHold] = useState<Hold | null>(null);
  const [holdChecked, setHoldChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const [askSignIn, setAskSignIn] = useState(false);
  const [count, setCount] = useState(2);
  const [section, setSection] = useState("");
  const [shownGroup, setShownGroup] = useState(-1);
  const attempt = useRef({ key: "", seats: "" });

  const mergeStatuses = useCallback((changes: [number, SeatStatus][]) => {
    const byId = new Map(changes);
    setSeats((before) =>
      before.map((seat) => {
        const status = byId.get(seat.id);
        return status && status !== seat.status ? { ...seat, status } : seat;
      }),
    );
  }, []);

  useEffect(
    () =>
      openSeatFeed(eventId, initial.seq, {
        onSeats: mergeStatuses,
        onStatus: setFeedStatus,
      }),
    [eventId, initial.seq, mergeStatuses],
  );

  const isCustomer = session?.role === "customer";
  const loadHold = useCallback(async () => {
    if (!isCustomer) return null;
    const body = await api<{ hold: Hold | null }>(`/events/${eventId}/hold/`);
    if (body.hold) syncClock(body.hold.server_time);
    setHold(body.hold);
    return body.hold;
  }, [eventId, isCustomer]);

  useEffect(() => {
    setHoldChecked(false);
    loadHold()
      .catch(() => null)
      .finally(() => setHoldChecked(true));
  }, [loadHold]);

  useEffect(() => saveSelection(eventId, selected), [eventId, selected]);

  const byId = useMemo(() => new Map(seats.map((seat) => [seat.id, seat])), [seats]);
  const rows = useMemo(() => groupRows(seats), [seats]);
  const sections = useMemo(() => [...new Set(seats.map((seat) => seat.section))], [seats]);
  const chosen = selected.map((id) => byId.get(id)!).filter(Boolean);
  const labels = (ids: number[]) => ids.map((id) => byId.get(id)?.label ?? "").filter(Boolean);
  const heldIds = useMemo(() => new Set(hold?.seats.map((seat) => seat.id)), [hold]);
  const stranded = strandedSeats(rows, new Set(selected));
  const total = chosen.reduce((sum, seat) => sum + seat.price_poisha, 0);

  const reportTaken = useCallback(
    (taken: string[], kept: string[]) => {
      setMessage({
        tone: "warning",
        title: `${list(taken)} ${taken.length === 1 ? "was" : "were"} just taken by another customer`,
        text: kept.length
          ? `We kept ${list(kept)} for you. Pick another seat, or go on with ${kept.length === 1 ? "this one" : "these"}.`
          : "Nothing else was selected. Pick other seats, or let us find the next best ones.",
      });
    },
    [],
  );

  useEffect(() => {
    if (busy || !holdChecked) return;
    const lost = selected.filter((id) => byId.get(id)?.status !== "available");
    if (!lost.length) return;
    let current = true;
    loadHold()
      .catch(() => null)
      .then((mine) => {
        if (!current) return;
        const mineIds = new Set(mine?.seats.map((seat) => seat.id));
        const taken = lost.filter((id) => !mineIds.has(id));
        const kept = selected.filter((id) => !lost.includes(id));
        setSelected(kept);
        if (taken.length) reportTaken(labels(taken), labels(kept));
      });
    return () => {
      current = false;
    };
  }, [busy, holdChecked, selected, byId, loadHold, reportTaken]);

  const holdSeconds = useCountdown(hold?.expires_at ?? null, () => {
    loadHold()
      .then((mine) => {
        if (mine || !hold) return;
        setMessage({
          tone: "warning",
          title: "Your 8 minutes ended",
          text: `${list(hold.seats.map((seat) => seat.label))} went back on sale. Nothing was charged. Pick your seats again if they are still free.`,
        });
      })
      .catch(() => null);
  });

  function lookOf(seat: Seat): SeatLook {
    if (heldIds.has(seat.id)) return "mine";
    if (seat.status !== "available") return seat.status;
    return selected.includes(seat.id) ? "selected" : "available";
  }

  function toggle(seat: Seat) {
    if (busy) return;
    if (hold) {
      setMessage({
        tone: "info",
        title: "You already have seats on hold",
        text: "Go to checkout, or release them to choose different seats.",
      });
      return;
    }
    if (selected.includes(seat.id)) {
      setSelected(selected.filter((id) => id !== seat.id));
      setMessage(null);
    } else if (seat.status !== "available") {
      setMessage({
        tone: "info",
        title: `${seat.label} is ${seat.status === "sold" ? "sold" : "on hold for another customer"}`,
        text:
          seat.status === "held"
            ? "It becomes free here if they do not pay in time."
            : "Pick a seat that shows its number.",
      });
    } else if (selected.length >= MAX_SEATS) {
      setMessage({
        tone: "info",
        title: `You can take up to ${MAX_SEATS} seats`,
        text: `Remove one first if you want ${seat.label}.`,
      });
    } else {
      setSelected([...selected, seat.id]);
      setMessage(null);
    }
  }

  function findSeats() {
    const groups = bestGroups(rows, count, section);
    if (!groups.length) {
      setMessage({
        tone: "warning",
        title: `No ${plural(count, "seat")} ${count > 1 ? "together " : ""}left${section ? ` in ${section}` : ""}`,
        text: section
          ? "Try any section, or fewer seats."
          : "Try fewer seats, or pick separate ones on the map.",
      });
      return;
    }
    const next = (shownGroup + 1) % groups.length;
    setShownGroup(next);
    setSelected(groups[next].map((seat) => seat.id));
    setMessage(null);
  }

  async function holdSeats() {
    if (!isCustomer) {
      setAskSignIn(true);
      return;
    }
    const fingerprint = [...selected].sort((a, b) => a - b).join();
    if (attempt.current.seats !== fingerprint) {
      attempt.current = { key: crypto.randomUUID(), seats: fingerprint };
    }
    setBusy(true);
    setMessage(null);
    try {
      const created = await api<{ hold_id: number }>("/holds/", {
        method: "POST",
        body: { event_id: eventId, seat_ids: selected },
        headers: { "Idempotency-Key": attempt.current.key },
      });
      saveSelection(eventId, []);
      navigate(`/checkout/${created.hold_id}`);
      return;
    } catch (failure) {
      if (!(failure instanceof NetworkError)) attempt.current = { key: "", seats: "" };
      const body = failure instanceof ApiError ? failure.body : null;
      if (body?.code === "seats_taken") {
        const taken = new Set<string>(body.taken_seats);
        const kept = chosen.filter((seat) => !taken.has(seat.label));
        setSelected(kept.map((seat) => seat.id));
        reportTaken([...taken], kept.map((seat) => seat.label));
      } else if (body?.code === "lonely_seat") {
        const alone = body.violations.flatMap((item: any) => item.affected_seats);
        setMessage({
          tone: "warning",
          title: `This would leave ${list(alone)} empty on its own`,
          text: "Add that seat, or move your seats by one.",
        });
      } else {
        setMessage({ tone: "error", title: "Your seats are not on hold yet", text: errorMessage(failure) });
      }
    }
    setBusy(false);
  }

  async function releaseHold() {
    if (!hold) return;
    setBusy(true);
    try {
      await api(`/holds/${hold.id}/`, { method: "DELETE" });
      setHold(null);
      setMessage({ tone: "info", title: "Seats released", text: "You can choose again." });
    } catch (failure) {
      setMessage({ tone: "error", title: "Seats not released", text: errorMessage(failure) });
    }
    setBusy(false);
  }

  if (askSignIn && !isCustomer) {
    return (
      <SignIn
        next={`/events/${eventId}`}
        reason={
          session
            ? "Only customer accounts can buy tickets. Sign in with one to continue."
            : `Sign in to hold ${list(chosen.map((seat) => seat.label))}. Your selection is kept.`
        }
      />
    );
  }

  const soldOut = seats.length > 0 && seats.every((seat) => seat.status === "sold");
  const freeCount = seats.filter((seat) => seat.status === "available").length;

  return (
    <>
      <PageTitle sub={`${when(initial.event.starts_at)}, ${initial.event.venue}`}>
        {initial.event.name}
      </PageTitle>
      {seats.length === 0 ? (
        <Notice title="Seats are not on sale yet">
          The organizer has not published a seat plan. <a {...linkTo("/")}>See other events</a>
        </Notice>
      ) : (
        <div className="map-layout">
          <section className="finder" aria-label="Find seats for me">
            <fieldset>
              <legend>How many seats?</legend>
              <div className="count-picker">
                {Array.from({ length: MAX_SEATS }, (_, index) => index + 1).map((value) => (
                  <label key={value}>
                    <input
                      type="radio"
                      name="count"
                      checked={count === value}
                      onChange={() => {
                        setCount(value);
                        setShownGroup(-1);
                      }}
                    />
                    <span>{value}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="finder-row">
              <select
                aria-label="Section"
                value={section}
                onChange={(event) => {
                  setSection(event.target.value);
                  setShownGroup(-1);
                }}
              >
                <option value="">Any section</option>
                {sections.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
              <button className="button" onClick={findSeats} disabled={busy || !!hold || soldOut}>
                {shownGroup < 0 ? "Find best seats" : "Next best"}
              </button>
            </div>
          </section>

          <section className="map-panel" aria-label="Seat map">
            <div className="map-head">
              <ConnectionState status={feedStatus} />
              <Legend />
            </div>
            {soldOut && (
              <Notice tone="warning" title="Sold out">
                Keep this page open. A seat shows up here as soon as someone cancels.
              </Notice>
            )}
            {!soldOut && freeCount === 0 && (
              <Notice title="Every seat is sold or on hold right now">
                Seats on hold become free here if they are not paid for within 8 minutes.
              </Notice>
            )}
            <SeatGrid rows={rows} lookOf={lookOf} onToggle={toggle} />
          </section>

          <section className="tray" aria-label="Your seats">
            <div role="status" className="tray-message">
              {message && (
                <Notice tone={message.tone} title={message.title}>
                  {message.text}
                </Notice>
              )}
            </div>
            {hold ? (
              <>
                <p className="tray-summary">
                  <strong>{list(hold.seats.map((seat) => seat.label))} on hold for you</strong>
                  <Countdown seconds={holdSeconds} />
                </p>
                <div className="actions">
                  <a className="button button-primary" {...linkTo(`/checkout/${hold.id}`)}>
                    Go to checkout
                  </a>
                  <button className="button button-quiet" onClick={releaseHold} disabled={busy}>
                    Release seats
                  </button>
                </div>
              </>
            ) : chosen.length ? (
              <>
                {stranded.length > 0 && !message && (
                  <Notice
                    tone="warning"
                    title={`${list(stranded.map((seat) => seat.label))} would be left empty on its own`}
                    actions={
                      selected.length + stranded.length <= MAX_SEATS && (
                        <button
                          className="button"
                          onClick={() =>
                            setSelected([...selected, ...stranded.map((seat) => seat.id)])
                          }
                        >
                          Add {list(stranded.map((seat) => seat.label))}
                        </button>
                      )
                    }
                  >
                    We cannot hold seats that leave a single gap. Add it, or move by one seat.
                  </Notice>
                )}
                <ul className="chips" aria-label="Selected seats">
                  {chosen.map((seat) => (
                    <li key={seat.id}>
                      <button
                        className="chip"
                        onClick={() => toggle(seat)}
                        aria-label={`Remove ${seat.label}, ${seat.section}`}
                      >
                        {seat.label}
                        <span aria-hidden="true">×</span>
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="tray-pay">
                  <p>
                    <strong>{taka(total)}</strong>
                    <span>before discounts, fee and VAT</span>
                  </p>
                  <button className="button button-primary" onClick={holdSeats} disabled={busy}>
                    {busy ? "Holding…" : `Hold ${plural(chosen.length, "seat")}`}
                  </button>
                </div>
              </>
            ) : (
              <p className="tray-empty">
                Tap a numbered seat, or let us find the best ones. You get 8 minutes to pay.
              </p>
            )}
          </section>
        </div>
      )}
    </>
  );
}
