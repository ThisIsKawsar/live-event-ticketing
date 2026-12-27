import { useEffect, useRef, useState } from "react";
import { Loading, LoadFailed, Notice, PageTitle, PriceTable } from "../components/common";
import { api, errorMessage } from "../lib/api";
import { list, plural, taka, when } from "../lib/format";
import { linkTo } from "../lib/router";
import type { Booking, BookingStatus } from "../lib/types";
import { useLoad } from "../lib/useLoad";

const STATUS: Record<BookingStatus, [string, string]> = {
  paid: ["✓", "Paid"],
  pending: ["…", "Waiting for payment"],
  unpaid: ["–", "Not paid, seats released"],
  late_refund: ["!", "Paid too late, full refund due"],
  cancelled: ["×", "Cancelled"],
};

export function StatusTag({ status }: { status: BookingStatus }) {
  const [icon, text] = STATUS[status];
  return (
    <span className={`tag tag-${status}`}>
      <span aria-hidden="true">{icon}</span> {text}
    </span>
  );
}

export function BookingsScreen() {
  const { data, error, reload } = useLoad<{ bookings: Booking[] }>("/bookings/");
  return (
    <>
      <PageTitle>My bookings</PageTitle>
      {!data && !error && <Loading label="Loading your bookings" />}
      {!data && error !== null && (
        <LoadFailed error={error} what="your bookings" retry={reload} />
      )}
      {data?.bookings.length === 0 && (
        <Notice
          title="No bookings yet"
          actions={
            <a className="button button-primary" {...linkTo("/")}>
              Find an event
            </a>
          }
        >
          Your tickets appear here after you pay.
        </Notice>
      )}
      <ul className="cards">
        {data?.bookings.map((booking) => (
          <li key={booking.id}>
            <a className="card" {...linkTo(`/bookings/${booking.id}`)}>
              <strong>{booking.event.name}</strong>
              <span>{when(booking.event.starts_at)}</span>
              <span>Seats {list(booking.seats.map((seat) => seat.label))}</span>
              <StatusTag status={booking.status} />
            </a>
          </li>
        ))}
      </ul>
    </>
  );
}

export function BookingScreen({ bookingId }: { bookingId: number }) {
  const { data: booking, error, reload } = useLoad<Booking>(`/bookings/${bookingId}/`);
  const waitingForTickets =
    booking?.status === "paid" &&
    booking.seats.some((seat) => !seat.cancelled && !seat.ticket_code);

  useEffect(() => {
    if (!waitingForTickets) return;
    const timer = setInterval(() => void reload(), 3000);
    return () => clearInterval(timer);
  }, [waitingForTickets, reload]);

  if (!booking) {
    if (error) return <LoadFailed error={error} what="this booking" retry={reload} />;
    return <Loading label="Loading your booking" lines={7} />;
  }

  const active = booking.seats.filter((seat) => !seat.cancelled);
  const cancelled = booking.seats.filter((seat) => seat.cancelled);
  const refunded = cancelled.reduce((sum, seat) => sum + seat.refund_poisha, 0);

  return (
    <>
      <PageTitle sub={`${when(booking.event.starts_at)}, ${booking.event.venue}`}>
        {booking.event.name}
      </PageTitle>
      <p>
        Booking {booking.id} <StatusTag status={booking.status} />
      </p>

      {booking.status === "late_refund" && (
        <Notice tone="warning" title="Your payment arrived after the seats were taken">
          You do not have tickets for this booking. The full {taka(booking.price.payable_poisha)} is
          due back to you, and the organizer has been told.
        </Notice>
      )}
      {booking.status === "unpaid" && (
        <Notice
          title="This booking was not paid in time"
          actions={
            <a className="button button-primary" {...linkTo(`/events/${booking.event.id}`)}>
              Choose seats again
            </a>
          }
        >
          {list(booking.seats.map((seat) => seat.label))} went back on sale.
        </Notice>
      )}
      {booking.status === "pending" && (
        <Notice
          tone="warning"
          title="Your seats are on hold, but not paid"
          actions={
            <a className="button button-primary" {...linkTo(`/checkout/${booking.hold_id}`)}>
              Go to checkout
            </a>
          }
        />
      )}

      <div className="checkout-layout">
        <div>
          {booking.status === "paid" && (
            <section aria-labelledby="tickets-heading">
              <h2 id="tickets-heading">Tickets</h2>
              {waitingForTickets && (
                <p role="status">Payment received. Your ticket codes are on the way.</p>
              )}
              <ul className="tickets">
                {active.map((seat) => (
                  <li key={seat.id} className="ticket">
                    <div>
                      <span>Row</span>
                      <strong>{seat.row}</strong>
                    </div>
                    <div>
                      <span>Seat</span>
                      <strong>{seat.number}</strong>
                    </div>
                    <div className="ticket-stub">
                      <span>{seat.section}</span>
                      <code>{seat.ticket_code ?? "Preparing…"}</code>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {cancelled.length > 0 && (
            <section aria-labelledby="cancelled-heading">
              <h2 id="cancelled-heading">Cancelled seats</h2>
              <ul className="seat-list panel">
                {cancelled.map((seat) => (
                  <li key={seat.id}>
                    <span>
                      <strong>{seat.label}</strong> {seat.section}
                    </span>
                    <span>{taka(seat.refund_poisha)} refund</span>
                  </li>
                ))}
                <li>
                  <strong>Total refund</strong>
                  <strong>{taka(refunded)}</strong>
                </li>
              </ul>
            </section>
          )}
          {booking.status === "paid" && <CancelSeats booking={booking} reload={reload} />}
        </div>
        <section className="panel" aria-labelledby="price-heading">
          <h2 id="price-heading">{booking.status === "paid" ? "What you paid" : "Price"}</h2>
          <PriceTable price={booking.price} />
        </section>
      </div>
    </>
  );
}

function CancelSeats({ booking, reload }: { booking: Booking; reload: () => Promise<unknown> }) {
  const [picked, setPicked] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [done, setDone] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const active = booking.seats.filter((seat) => !seat.cancelled);
  const chosen = active.filter((seat) => picked.includes(seat.id));
  const refund = chosen.reduce((sum, seat) => sum + seat.refund_poisha, 0);
  const names = list(chosen.map((seat) => seat.label));

  async function cancel() {
    setBusy(true);
    setProblem("");
    try {
      const result = await api<{ refund_total_poisha: number }>(
        `/bookings/${booking.id}/cancel/`,
        { method: "POST", body: { seat_ids: chosen.map((seat) => seat.id) } },
      );
      setDone(`${names} cancelled. Refund: ${taka(result.refund_total_poisha)}.`);
      setPicked([]);
    } catch (failure) {
      setProblem(errorMessage(failure));
    }
    await reload();
    dialog.current?.close();
    setBusy(false);
  }

  return (
    <section className="panel" aria-labelledby="cancel-heading">
      <h2 id="cancel-heading">Cancel seats</h2>
      <p>
        {booking.refund_percent > 0
          ? `Today you get back ${booking.refund_percent}% of the seat price. `
          : "It is less than 24 hours to the event, so there is no refund. "}
        The service fee and VAT are not refunded.
      </p>
      <ul className="rules">
        <li>72 hours or more before the event: 90%</li>
        <li>24 to 72 hours before: 50%</li>
        <li>Less than 24 hours before: 0%</li>
      </ul>
      <fieldset className="outcomes">
        <legend>Which seats?</legend>
        {active.map((seat) => (
          <label key={seat.id}>
            <input
              type="checkbox"
              checked={picked.includes(seat.id)}
              onChange={(event) =>
                setPicked(
                  event.target.checked
                    ? [...picked, seat.id]
                    : picked.filter((id) => id !== seat.id),
                )
              }
            />
            <span>
              <strong>{seat.label}</strong>, refund {taka(seat.refund_poisha)}
            </span>
          </label>
        ))}
      </fieldset>
      <div role="status">
        {done && <Notice tone="success" title={done} />}
        {problem && (
          <Notice tone="error" title="We could not confirm the cancellation">
            {problem} The seats listed above show the current state.
          </Notice>
        )}
      </div>
      <button
        className="button button-danger"
        disabled={!chosen.length || busy}
        onClick={() => {
          setDone("");
          dialog.current?.showModal();
        }}
      >
        {chosen.length
          ? `Cancel ${plural(chosen.length, "seat")}, refund ${taka(refund)}`
          : "Select seats to cancel"}
      </button>
      <dialog ref={dialog} aria-labelledby="confirm-heading">
        <h2 id="confirm-heading">Cancel {names}?</h2>
        <p>
          You get {taka(refund)} back. The {chosen.length === 1 ? "seat goes" : "seats go"} on sale
          again right away, and this cannot be undone.
        </p>
        <div className="actions">
          <button className="button button-danger" onClick={cancel} disabled={busy}>
            {busy ? "Cancelling…" : `Cancel ${plural(chosen.length, "seat")}`}
          </button>
          <button
            className="button button-quiet"
            onClick={() => dialog.current?.close()}
            disabled={busy}
          >
            Keep {chosen.length === 1 ? "seat" : "seats"}
          </button>
        </div>
      </dialog>
    </section>
  );
}
