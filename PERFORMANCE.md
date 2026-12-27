# Performance

These points come from the code. Response times have not been measured yet.

## What keeps it fast

- **Few queries:** the dashboard and booking list load customers, seats and tickets together. The number of queries stays the same for 10 or 100 bookings.
- **Short lists:** the dashboard shows only the latest 50 bookings.
- **Totals in the database:** PostgreSQL adds up sales and refunds, not Python.
- **Indexes:** seats are indexed by event and row, and reservations by event and status.
- **Small live updates:** the map receives only the seats that changed, not the whole hall.
- **Shared checks:** each server process checks for seat changes every 0.25 seconds, once for all its connected browsers.
- **Tickets in the background:** the customer does not wait for tickets to be created.

## Known limits

- Holds for one event run one at a time, because each one locks the event.
- The dashboard adds up all bookings of an event on every load, so it gets slower as bookings grow.
- The booking list has no pages.
