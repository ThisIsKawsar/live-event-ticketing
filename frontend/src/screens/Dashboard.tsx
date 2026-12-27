import { useEffect, useState } from "react";
import { Loading, LoadFailed, Notice, PageTitle } from "../components/common";
import { list, taka, when } from "../lib/format";
import { openSeatFeed, type FeedStatus } from "../lib/seatFeed";
import type { DashboardBooking, DashboardData, EventSummary } from "../lib/types";
import { useLoad } from "../lib/useLoad";
import { StatusTag } from "./Bookings";

export function DashboardScreen() {
  const { data, error, reload } = useLoad<{ events: EventSummary[] }>("/organizer/events/");
  const [picked, setPicked] = useState<number | null>(null);
  const eventId = picked ?? data?.events[0]?.id;

  return (
    <>
      <PageTitle>Dashboard</PageTitle>
      {!data && !error && <Loading label="Loading your events" lines={7} />}
      {!data && error !== null && <LoadFailed error={error} what="your events" retry={reload} />}
      {data?.events.length === 0 && (
        <Notice title="You have no events yet">Sales figures appear here for your events.</Notice>
      )}
      {data && eventId && (
        <>
          <label className="event-picker">
            Event
            <select value={eventId} onChange={(event) => setPicked(Number(event.target.value))}>
              {data.events.map((event) => (
                <option key={event.id} value={event.id}>
                  {event.name}
                </option>
              ))}
            </select>
          </label>
          <EventDashboard key={eventId} eventId={eventId} />
        </>
      )}
    </>
  );
}

function EventDashboard({ eventId }: { eventId: number }) {
  const { data, error, reload } = useLoad<DashboardData>(`/organizer/events/${eventId}/`);
  const [feed, setFeed] = useState<FeedStatus>("connecting");
  const startSeq = data ? data.seq : null;
  const ready = startSeq !== null;

  useEffect(() => {
    if (startSeq === null) return;
    let timer = 0;
    const close = openSeatFeed(eventId, startSeq, {
      onStatus: setFeed,
      onSeats: () => {
        clearTimeout(timer);
        timer = window.setTimeout(() => void reload(), 300);
      },
    });
    return () => {
      clearTimeout(timer);
      close();
    };
  }, [eventId, ready, reload]);

  if (!data) {
    if (error) return <LoadFailed error={error} what="the sales figures" retry={reload} />;
    return <Loading label="Loading sales figures" lines={7} />;
  }

  const total = (key: "sold" | "held" | "available") =>
    data.sections.reduce((sum, section) => sum + section[key], 0);
  const seats = total("sold") + total("held") + total("available");

  return (
    <>
      <p className={`connection connection-${feed}`} role="status">
        <span aria-hidden="true">{feed === "live" ? "●" : feed === "connecting" ? "○" : "!"}</span>
        {feed === "reconnecting" || error
          ? "Reconnecting. Figures may be out of date."
          : feed === "live"
            ? "Figures update live"
            : "Connecting…"}
      </p>

      {data.issues.length > 0 && (
        <section aria-labelledby="issues-heading">
          <h2 id="issues-heading">Needs your attention</h2>
          {data.issues.map((booking) => (
            <Notice
              key={booking.id}
              tone="warning"
              title={`Booking ${booking.id}, ${booking.customer}, ${taka(booking.payable_poisha)}`}
            >
              {booking.issue}
            </Notice>
          ))}
        </section>
      )}

      <dl className="figures">
        <div>
          <dt>Seats sold</dt>
          <dd>
            {total("sold")} <small>of {seats}</small>
          </dd>
        </div>
        <div>
          <dt>On hold now</dt>
          <dd>{total("held")}</dd>
        </div>
        <div>
          <dt>Payments received</dt>
          <dd>{taka(data.collected_poisha)}</dd>
        </div>
        <div>
          <dt>Refunds</dt>
          <dd>{taka(data.refunded_poisha)}</dd>
        </div>
      </dl>

      <section className="panel" aria-labelledby="sections-heading">
        <h2 id="sections-heading">Seats by section</h2>
        {data.sections.length === 0 ? (
          <p>This event has no seats yet.</p>
        ) : (
          <ul className="section-bars">
            {data.sections.map((section) => {
              const size = section.sold + section.held + section.available;
              return (
                <li key={section.name}>
                  <strong>{section.name}</strong>
                  <div className="bar" aria-hidden="true">
                    <span className="bar-sold" style={{ flexGrow: section.sold }} />
                    <span className="bar-held" style={{ flexGrow: section.held }} />
                    <span className="bar-free" style={{ flexGrow: section.available }} />
                  </div>
                  <span>
                    {section.sold} of {size} sold, {section.held} on hold, {section.available} free
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="bookings-heading">
        <h2 id="bookings-heading">Latest bookings</h2>
        {data.bookings.length === 0 ? (
          <Notice title="No bookings yet">The first sale appears here on its own.</Notice>
        ) : (
          <BookingTable bookings={data.bookings} />
        )}
      </section>
    </>
  );
}

function BookingTable({ bookings }: { bookings: DashboardBooking[] }) {
  return (
    <table className="booking-table">
      <thead>
        <tr>
          <th scope="col">Booking</th>
          <th scope="col">Customer</th>
          <th scope="col">Seats</th>
          <th scope="col">Status</th>
          <th scope="col">Paid</th>
          <th scope="col">Time</th>
        </tr>
      </thead>
      <tbody>
        {bookings.map((booking) => (
          <tr key={booking.id}>
            <th scope="row">{booking.id}</th>
            <td>{booking.customer}</td>
            <td>
              {list(
                booking.seats.map((seat) =>
                  seat.cancelled ? `${seat.label} (cancelled)` : seat.label,
                ),
              )}
            </td>
            <td>
              <StatusTag status={booking.status} />
            </td>
            <td className="number">{taka(booking.payable_poisha)}</td>
            <td>{when(booking.created_at)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
