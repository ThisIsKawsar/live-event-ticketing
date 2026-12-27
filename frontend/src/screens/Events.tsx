import { Loading, LoadFailed, Notice, PageTitle } from "../components/common";
import { when } from "../lib/format";
import { linkTo } from "../lib/router";
import type { EventSummary } from "../lib/types";
import { useLoad } from "../lib/useLoad";

export function EventsScreen() {
  const { data, error, reload } = useLoad<{ events: EventSummary[] }>("/events/");
  return (
    <>
      <PageTitle>Events</PageTitle>
      {!data && !error && <Loading label="Loading events" />}
      {!data && error !== null && <LoadFailed error={error} what="the events" retry={reload} />}
      {data?.events.length === 0 && (
        <Notice title="No events on sale yet">New events appear here when sales open.</Notice>
      )}
      <ul className="cards">
        {data?.events.map((event) => (
          <li key={event.id}>
            <a className="card" {...linkTo(`/events/${event.id}`)}>
              <strong>{event.name}</strong>
              <span>{when(event.starts_at)}</span>
              <span>{event.venue}</span>
              <span className="card-action">Choose seats</span>
            </a>
          </li>
        ))}
      </ul>
    </>
  );
}
