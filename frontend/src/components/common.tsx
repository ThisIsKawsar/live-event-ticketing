import { useEffect, useRef, useState, type ReactNode } from "react";
import { ApiError, errorMessage } from "../lib/api";
import { serverNow } from "../lib/clock";
import { taka, takaExact } from "../lib/format";
import { linkTo } from "../lib/router";
import type { Price } from "../lib/types";

export function PageTitle({ children, sub }: { children: string; sub?: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.title = `${children} · Live event tickets`;
    heading.current?.focus({ preventScroll: true });
  }, [children]);
  return (
    <div className="page-title">
      <h1 ref={heading} tabIndex={-1}>
        {children}
      </h1>
      {sub && <p>{sub}</p>}
    </div>
  );
}

export function Notice({
  tone = "info",
  title,
  children,
  actions,
}: {
  tone?: "info" | "warning" | "error" | "success";
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  const icon = { info: "i", warning: "!", error: "×", success: "✓" }[tone];
  return (
    <div className={`notice notice-${tone}`}>
      <span className="notice-icon" aria-hidden="true">
        {icon}
      </span>
      <div className="notice-body">
        <strong>{title}</strong>
        {children && <div>{children}</div>}
        {actions && <div className="actions">{actions}</div>}
      </div>
    </div>
  );
}

export function Loading({ label, lines = 4 }: { label: string; lines?: number }) {
  return (
    <div role="status" className="skeleton">
      <span className="visually-hidden">{label}</span>
      {Array.from({ length: lines }, (_, index) => (
        <span key={index} className="skeleton-line" />
      ))}
    </div>
  );
}

export function LoadFailed({
  error,
  what,
  retry,
}: {
  error: unknown;
  what: string;
  retry: () => unknown;
}) {
  const missing = error instanceof ApiError && error.status === 404;
  const forbidden = error instanceof ApiError && error.status === 403;
  return (
    <div role="alert">
      <Notice
        tone="error"
        title={missing ? `We could not find ${what}` : `We could not load ${what}`}
        actions={
          <>
            {!missing && !forbidden && (
              <button className="button" onClick={() => void retry()}>
                Try again
              </button>
            )}
            <a className="button button-quiet" {...linkTo("/")}>
              See all events
            </a>
          </>
        }
      >
        {missing ? "Check the address, or start again from the event list." : errorMessage(error)}
      </Notice>
    </div>
  );
}

export function useCountdown(expiresAt: string | null, onEnd: () => void) {
  const [, redraw] = useState(0);
  const end = useRef(onEnd);
  end.current = onEnd;

  useEffect(() => {
    if (!expiresAt) return;
    let timer = 0;
    const tick = () => {
      const remaining = Date.parse(expiresAt) - serverNow();
      redraw((count) => count + 1);
      if (remaining <= 0) end.current();
      timer = window.setTimeout(tick, remaining <= 0 ? 1000 : 250);
    };
    tick();
    return () => clearTimeout(timer);
  }, [expiresAt]);

  return expiresAt ? Math.max(0, Math.ceil((Date.parse(expiresAt) - serverNow()) / 1000)) : 0;
}

export function Countdown({ seconds }: { seconds: number }) {
  const text = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  const urgent = seconds <= 120;
  let spoken = "";
  if (seconds <= 30) spoken = "30 seconds left on your seats";
  else if (urgent) spoken = "2 minutes left on your seats";
  return (
    <span className={urgent ? "countdown countdown-urgent" : "countdown"}>
      <span role="timer" className="countdown-time">
        {text}
      </span>
      <span>left</span>
      <span className="visually-hidden" role="status">
        {spoken}
      </span>
    </span>
  );
}

export function PriceTable({ price }: { price: Price }) {
  const beforeRounding =
    price.gross_poisha -
    price.early_bird_discount_poisha -
    price.booking_discount_poisha +
    price.service_fee_poisha +
    price.vat_poisha;
  const rounding = price.payable_poisha - beforeRounding;
  const discountName =
    { P2: "Discount (group of 4 or more)", P3: "Discount (STAGE15)" }[
      price.discount_code ?? ""
    ] ?? "Discount";
  const minus = (value: number) => (value ? `−${takaExact(value)}` : takaExact(0));
  return (
    <table className="price-table">
      <caption className="visually-hidden">Price breakdown</caption>
      <tbody>
        <tr>
          <th scope="row">Gross</th>
          <td>{takaExact(price.gross_poisha)}</td>
        </tr>
        <tr>
          <th scope="row">Early bird</th>
          <td>{minus(price.early_bird_discount_poisha)}</td>
        </tr>
        <tr>
          <th scope="row">{discountName}</th>
          <td>{minus(price.booking_discount_poisha)}</td>
        </tr>
        <tr>
          <th scope="row">Service fee</th>
          <td>{takaExact(price.service_fee_poisha)}</td>
        </tr>
        <tr>
          <th scope="row">VAT (5%)</th>
          <td>{takaExact(price.vat_poisha)}</td>
        </tr>
        {rounding !== 0 && (
          <tr>
            <th scope="row">Rounding to whole taka</th>
            <td>{rounding < 0 ? minus(-rounding) : takaExact(rounding)}</td>
          </tr>
        )}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">Payable</th>
          <td>{taka(price.payable_poisha)}</td>
        </tr>
      </tfoot>
    </table>
  );
}
