import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Countdown,
  Loading,
  LoadFailed,
  Notice,
  PageTitle,
  PriceTable,
  useCountdown,
} from "../components/common";
import { api, ApiError, errorMessage, NetworkError } from "../lib/api";
import { list, taka, when } from "../lib/format";
import { linkTo, navigate } from "../lib/router";
import { saveSelection } from "../lib/seats";
import type { Hold } from "../lib/types";
import { useLoad } from "../lib/useLoad";

type Outcome = "succeed" | "fail" | "delayed_success";

const OUTCOMES: [Outcome, string][] = [
  ["succeed", "Payment goes through"],
  ["fail", "Payment is declined"],
  ["delayed_success", "Payment arrives after the hold ended"],
];

export function CheckoutScreen({ holdId }: { holdId: number }) {
  const [coupon, setCoupon] = useState(
    () => sessionStorage.getItem(`coupon-${holdId}`) ?? "",
  );
  const [typed, setTyped] = useState(coupon);
  const [outcome, setOutcome] = useState<Outcome>("succeed");
  const [paying, setPaying] = useState(false);
  const [unsure, setUnsure] = useState(false);
  const [problem, setProblem] = useState("");
  const [applying, setApplying] = useState(false);
  const [ending, setEnding] = useState(false);
  const checking = useRef(false);
  const [hold, setHold] = useState<Hold | null>(null);
  const { data, error, reload } = useLoad<Hold>(
    `/holds/${holdId}/?coupon=${encodeURIComponent(coupon)}`,
  );

  useEffect(() => {
    if (!data) return;
    setHold(data);
    setApplying(false);
    if (data.status === "booked" && data.booking) {
      navigate(`/bookings/${data.booking.id}`, true);
    }
  }, [data]);

  useEffect(() => {
    if (error) setApplying(false);
  }, [error]);

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") void reload();
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [reload]);

  const seconds = useCountdown(hold?.status === "active" ? hold.expires_at : null, () => {
    setEnding(true);
    if (checking.current || paying) return;
    checking.current = true;
    void reload().finally(() => {
      checking.current = false;
    });
  });

  if (!hold) {
    if (error) return <LoadFailed error={error} what="this checkout" retry={reload} />;
    return <Loading label="Loading your checkout" lines={7} />;
  }
  if (hold.status === "booked") return <Loading label="Opening your booking" />;
  if (hold.status !== "active") return <EndedHold hold={hold} />;

  const locked = hold.booking !== null;
  const declined = hold.booking?.payment_status === "failed";
  const labels = hold.seats.map((seat) => seat.label);

  function applyCoupon(event: FormEvent) {
    event.preventDefault();
    const code = typed.trim().toUpperCase();
    setTyped(code);
    sessionStorage.setItem(`coupon-${holdId}`, code);
    if (code === coupon) {
      void reload();
      return;
    }
    setApplying(true);
    setCoupon(code);
  }

  async function pay() {
    setPaying(true);
    setProblem("");
    try {
      const booking = await api<{ booking_id: number }>("/bookings/", {
        method: "POST",
        body: { hold_id: holdId, coupon: coupon || null },
      });
      await api(`/payments/${booking.booking_id}/${outcome}/`, { method: "POST" });
      await reload();
    } catch (failure) {
      if (failure instanceof NetworkError) setUnsure(true);
      else if (failure instanceof ApiError && failure.body?.code === "hold_expired") await reload();
      else setProblem(errorMessage(failure));
    }
    setPaying(false);
  }

  async function checkPayment() {
    setPaying(true);
    const fresh = await reload();
    if (fresh) {
      setUnsure(false);
      if (fresh.status === "active") {
        setProblem("The payment did not go through. You can pay now.");
      }
    }
    setPaying(false);
  }

  return (
    <>
      <PageTitle sub={`${hold.event.name}, ${when(hold.event.starts_at)}`}>Checkout</PageTitle>
      <div className="hold-bar">
        <span>
          <strong>{list(labels)}</strong> on hold for you
        </span>
        {ending && seconds === 0 ? <span>Checking your hold…</span> : <Countdown seconds={seconds} />}
      </div>

      <div className="checkout-layout">
        <section className="panel" aria-labelledby="price-heading">
          <h2 id="price-heading">Your price</h2>
          <ul className="seat-list">
            {hold.seats.map((seat) => (
              <li key={seat.id}>
                <span>
                  <strong>{seat.label}</strong> {seat.section}
                </span>
                <span>{taka(seat.price_poisha)}</span>
              </li>
            ))}
          </ul>
          {locked ? (
            <p className="hint">The price is fixed, because you already started to pay.</p>
          ) : (
            <form className="coupon" onSubmit={applyCoupon}>
              <label htmlFor="coupon">Discount code</label>
              <div className="finder-row">
                <input
                  id="coupon"
                  value={typed}
                  autoCapitalize="characters"
                  autoComplete="off"
                  aria-describedby="coupon-result"
                  onChange={(event) => setTyped(event.target.value)}
                />
                <button className="button" disabled={applying || paying}>
                  {applying ? "Applying…" : "Apply"}
                </button>
              </div>
              <p id="coupon-result" role="status">
                {!applying && error !== null && errorMessage(error)}
                {!applying && !error && hold.coupon && (
                  <>
                    <span aria-hidden="true">{hold.coupon.applied ? "✓ " : "! "}</span>
                    {hold.coupon.message}
                  </>
                )}
              </p>
            </form>
          )}
          {hold.price && <PriceTable price={hold.price} />}
        </section>

        <section className="panel" aria-labelledby="pay-heading">
          <h2 id="pay-heading">Pay</h2>
          <fieldset className="outcomes">
            <legend>Test gateway: choose what happens. No real money moves.</legend>
            {OUTCOMES.map(([value, text]) => (
              <label key={value}>
                <input
                  type="radio"
                  name="outcome"
                  checked={outcome === value}
                  onChange={() => setOutcome(value)}
                />
                {text}
              </label>
            ))}
          </fieldset>
          <div role="alert">
            {unsure ? (
              <Notice
                tone="warning"
                title="The connection dropped while you were paying"
                actions={
                  <button className="button" onClick={checkPayment} disabled={paying}>
                    {paying ? "Checking…" : "Check payment"}
                  </button>
                }
              >
                We do not know yet if the payment went through. Check first, so you do not pay twice.
              </Notice>
            ) : problem ? (
              <Notice tone="error" title={problem} />
            ) : (
              declined &&
              !paying && (
                <Notice tone="error" title="Your payment was declined">
                  Nothing was charged and your seats are still on hold. Try again before the time
                  runs out.
                </Notice>
              )
            )}
          </div>
          {!unsure && (
            <button
              className="button button-primary button-wide"
              onClick={pay}
              disabled={paying || applying || seconds === 0}
            >
              {paying
                ? "Paying…"
                : `${declined ? "Try again: pay" : "Pay"} ${hold.price ? taka(hold.price.payable_poisha) : ""}`}
            </button>
          )}
          <a className="button button-quiet button-wide" {...linkTo(`/events/${hold.event.id}`)}>
            Back to the seat map
          </a>
        </section>
      </div>
    </>
  );
}

function EndedHold({ hold }: { hold: Hold }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const free = hold.seats.filter((seat) => seat.status === "available");
  const gone = hold.seats.filter((seat) => seat.status !== "available");
  const [allFree, setAllFree] = useState(gone.length === 0);

  function chooseSeats() {
    saveSelection(hold.event.id, free.map((seat) => seat.id));
    navigate(`/events/${hold.event.id}`);
  }

  async function holdAgain() {
    setBusy(true);
    setProblem("");
    try {
      const created = await api<{ hold_id: number }>("/holds/", {
        method: "POST",
        body: { event_id: hold.event.id, seat_ids: hold.seats.map((seat) => seat.id) },
        headers: { "Idempotency-Key": crypto.randomUUID() },
      });
      navigate(`/checkout/${created.hold_id}`, true);
    } catch (failure) {
      const body = failure instanceof ApiError ? failure.body : null;
      if (body?.code === "seats_taken") {
        setAllFree(false);
        setProblem(`${list(body.taken_seats)} was taken in the meantime.`);
      } else if (body?.code === "lonely_seat") {
        setAllFree(false);
        setProblem("The seats around yours changed, so these cannot be held as they are.");
      } else {
        setProblem(errorMessage(failure));
      }
      setBusy(false);
    }
  }

  const names = list(hold.seats.map((seat) => seat.label));
  return (
    <div className="narrow">
      <PageTitle sub={`${hold.event.name}, ${when(hold.event.starts_at)}`}>
        {hold.status === "released" ? "You released these seats" : "Your 8 minutes ended"}
      </PageTitle>
      <div className="panel">
        <p>
          {names} went back on sale. {hold.booking ? "This booking was not paid." : "Nothing was charged."}
        </p>
        <p role="status">
          {problem ||
            (gone.length
              ? `${list(gone.map((seat) => seat.label))} ${gone.length === 1 ? "is" : "are"} no longer free.${free.length ? ` ${list(free.map((seat) => seat.label))} ${free.length === 1 ? "is" : "are"} still free.` : ""}`
              : `${hold.seats.length === 1 ? "It is" : "They are"} still free. Hold again to get a new 8 minutes.`)}
        </p>
        <div className="actions">
          {allFree && (
            <button className="button button-primary" onClick={holdAgain} disabled={busy}>
              {busy ? "Holding…" : `Hold ${names} again`}
            </button>
          )}
          <button
            className={allFree ? "button button-quiet" : "button button-primary"}
            onClick={chooseSeats}
          >
            Choose other seats
          </button>
        </div>
      </div>
    </div>
  );
}
