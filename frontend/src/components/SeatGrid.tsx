import { Fragment, useMemo, useState, type KeyboardEvent } from "react";
import { plural, taka } from "../lib/format";
import type { Row } from "../lib/seats";
import type { Seat } from "../lib/types";

export type SeatLook = "available" | "selected" | "mine" | "held" | "sold";

const SPOKEN: Record<SeatLook, string> = {
  available: "available",
  selected: "selected",
  mine: "held for you",
  held: "held by another customer",
  sold: "sold",
};

export function SeatMark({ look, number }: { look: SeatLook; number?: number }) {
  if (look === "available") return <>{number}</>;
  const paths = {
    selected: <path d="m3.5 8.5 3 3 6-7" />,
    mine: <path d="m3.5 8.5 3 3 6-7" />,
    held: (
      <>
        <circle cx="8" cy="8" r="5.5" />
        <path d="M8 5v3.2l2 1.3" />
      </>
    ),
    sold: <path d="m4 4 8 8m0-8-8 8" />,
  };
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      {paths[look]}
    </svg>
  );
}

export function Legend() {
  const items: [SeatLook, string][] = [
    ["available", "Free"],
    ["selected", "Your pick"],
    ["held", "On hold"],
    ["sold", "Sold"],
  ];
  return (
    <ul className="legend" aria-label="Seat symbols">
      {items.map(([look, text]) => (
        <li key={look}>
          <span className={`seat seat-${look}`} aria-hidden="true">
            <SeatMark look={look} number={7} />
          </span>
          {text}
        </li>
      ))}
    </ul>
  );
}

export function SeatGrid({
  rows,
  lookOf,
  onToggle,
}: {
  rows: Row[];
  lookOf: (seat: Seat) => SeatLook;
  onToggle: (seat: Seat) => void;
}) {
  const firstFree = useMemo(
    () => rows.flatMap((row) => row.seats).find((seat) => seat.status === "available"),
    [rows],
  );
  const [focusId, setFocusId] = useState<number | null>(null);
  const tabStop = focusId ?? firstFree?.id ?? rows[0]?.seats[0]?.id;
  const widest = Math.max(...rows.map((row) => row.seats.length));

  function move(event: KeyboardEvent, rowIndex: number, seatIndex: number) {
    let row = rowIndex;
    let column = seatIndex;
    if (event.key === "ArrowLeft") column -= 1;
    else if (event.key === "ArrowRight") column += 1;
    else if (event.key === "ArrowUp") row -= 1;
    else if (event.key === "ArrowDown") row += 1;
    else if (event.key === "Home") column = 0;
    else if (event.key === "End") column = rows[row].seats.length - 1;
    else return;
    event.preventDefault();
    const target = rows[row]?.seats[Math.min(column, (rows[row]?.seats.length ?? 0) - 1)];
    if (!target) return;
    setFocusId(target.id);
    document.getElementById(`seat-${target.id}`)?.focus();
  }

  return (
    <div className="hall">
      <div className="stage">Stage</div>
      <div
        role="grid"
        aria-label="Seats, front row first"
        aria-describedby="grid-help"
        className="grid"
        style={{ "--columns": widest } as React.CSSProperties}
      >
        {rows.map((row, rowIndex) => {
          const startsSection = rowIndex === 0 || rows[rowIndex - 1].section !== row.section;
          const inSection = rows.filter((other) => other.section === row.section);
          const free = inSection
            .flatMap((other) => other.seats)
            .filter((seat) => seat.status === "available").length;
          return (
            <Fragment key={row.label}>
              {startsSection && (
                <div role="row" className="section-row">
                  <div role="columnheader" aria-colspan={widest + 1}>
                    <strong>{row.section}</strong> {taka(row.seats[0].price_poisha)}
                    <span>{free ? `${plural(free, "seat")} free` : "None free"}</span>
                  </div>
                </div>
              )}
              <div role="row" className="seat-row">
                <div role="rowheader" className="row-label">
                  <span className="visually-hidden">Row </span>
                  {row.label}
                </div>
                {row.seats.map((seat, seatIndex) => {
                  const look = lookOf(seat);
                  const chosen = look === "selected" || look === "mine";
                  return (
                    <div role="gridcell" key={seat.id} aria-selected={chosen}>
                      <button
                        id={`seat-${seat.id}`}
                        type="button"
                        className={`seat seat-${look}`}
                        tabIndex={seat.id === tabStop ? 0 : -1}
                        aria-disabled={look === "held" || look === "sold"}
                        aria-label={`Row ${seat.row}, seat ${seat.number}, ${seat.section}, ${taka(seat.price_poisha)}, ${SPOKEN[look]}`}
                        onFocus={() => setFocusId(seat.id)}
                        onKeyDown={(event) => move(event, rowIndex, seatIndex)}
                        onClick={() => onToggle(seat)}
                      >
                        <SeatMark look={look} number={seat.number} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </Fragment>
          );
        })}
      </div>
      <p id="grid-help" className="hint keyboard-hint">
        Keyboard: arrow keys move between seats, Enter or Space picks one.
      </p>
    </div>
  );
}
