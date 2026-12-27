import type { Seat } from "./types";

export const MAX_SEATS = 6;

export interface Row {
  label: string;
  section: string;
  seats: Seat[];
}

export function groupRows(seats: Seat[]): Row[] {
  const rows = new Map<string, Row>();
  for (const seat of seats) {
    const row = rows.get(seat.row) ?? { label: seat.row, section: seat.section, seats: [] };
    row.seats.push(seat);
    rows.set(seat.row, row);
  }
  return [...rows.values()];
}

function isAlone(row: Seat[], index: number, taken: (seat: Seat) => boolean) {
  const neighbours = [row[index - 1], row[index + 1]].filter(Boolean);
  return neighbours.length > 0 && neighbours.every(taken);
}

function newlyLonely(rows: Row[], selected: Set<number>) {
  const takenBefore = (seat: Seat) => seat.status !== "available";
  const takenAfter = (seat: Seat) => takenBefore(seat) || selected.has(seat.id);
  return rows
    .filter((row) => row.seats.some((seat) => selected.has(seat.id)))
    .flatMap((row) =>
      row.seats.filter(
        (seat, index) =>
          !takenAfter(seat) &&
          isAlone(row.seats, index, takenAfter) &&
          !isAlone(row.seats, index, takenBefore),
      ),
    );
}

function canBookOneSeat(rows: Row[]) {
  return rows.some((row) =>
    row.seats.some(
      (seat) =>
        seat.status === "available" && newlyLonely([row], new Set([seat.id])).length === 0,
    ),
  );
}

export function strandedSeats(rows: Row[], selected: Set<number>) {
  const lonely = newlyLonely(rows, selected);
  if (lonely.length && selected.size === 1 && !canBookOneSeat(rows)) return [];
  return lonely;
}

export function bestGroups(rows: Row[], count: number, section: string) {
  const options: { seats: Seat[]; distance: number }[] = [];
  rows.forEach((row, rowIndex) => {
    if (section && row.section !== section) return;
    const centre = (row.seats.length - 1) / 2;
    for (let start = 0; start + count <= row.seats.length; start += 1) {
      const seats = row.seats.slice(start, start + count);
      const together = seats.every(
        (seat, index) =>
          seat.status === "available" && seat.number === seats[0].number + index,
      );
      if (!together) continue;
      if (strandedSeats(rows, new Set(seats.map((seat) => seat.id))).length) continue;
      const offCentre = Math.abs(start + (count - 1) / 2 - centre);
      options.push({ seats, distance: rowIndex + offCentre });
    }
  });
  options.sort((a, b) => a.distance - b.distance);

  const used = new Set<number>();
  const groups: Seat[][] = [];
  for (const { seats } of options) {
    if (seats.some((seat) => used.has(seat.id))) continue;
    seats.forEach((seat) => used.add(seat.id));
    groups.push(seats);
  }
  return groups;
}

const selectionKey = (eventId: number) => `selection-${eventId}`;

export function loadSelection(eventId: number): number[] {
  return JSON.parse(sessionStorage.getItem(selectionKey(eventId)) ?? "[]");
}

export function saveSelection(eventId: number, seatIds: number[]) {
  sessionStorage.setItem(selectionKey(eventId), JSON.stringify(seatIds));
}
