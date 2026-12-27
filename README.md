# Live Event Ticketing

Customers pick seats on a live map, hold them for 8 minutes, pay, and can cancel. Organizers see sales on a dashboard.

Built with Django, PostgreSQL and React.

## Setup

You need Docker.

```
docker compose up --build
```

Open `http://localhost:8000` and choose "Dhaka Winter Concert".

| Role | Username | Password |
| --- | --- | --- |
| Customer | `customer` or `customer2` | `customer123` |
| Organizer | `organizer` | `organizer123` |

The seed creates this event with the six paid bookings B1 to B6. They belong to `customer`.

If you ran an older version, its events stay in the database. To start clean, run `docker compose down -v` first. This deletes all local data.

### Environment variables

Docker Compose sets what it needs. To run without Docker, set these yourself. The names are in `.env.example`, but the app does not load a `.env` file.

| Name | Required | Meaning |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection URL. The app does not start without it |
| `DJANGO_SECRET_KEY` | In production | Signs logins. The default is for local use only |
| `PAYMENT_WEBHOOK_SECRET` | In production | Checks webhook signatures. The default is for local use only |
| `DJANGO_DEBUG` | No | `true` or `false`. Set it to `false` in production |
| `HOLD_CREATE_RATE_LIMIT` | No | Maximum hold creations per account in the rate window. Default: `20` |
| `HOLD_CREATE_RATE_WINDOW_SECONDS` | No | Hold creation rate-window length in seconds. Default: `60` |

### Authentication and browser storage

The app uses JWT access tokens instead of browser cookies. We chose JWT because it works with the REST API and the WebSocket without adding CSRF/session middleware. The access token is stored in `sessionStorage` under `session` as part of the signed-in user's JSON. It is removed on sign-out and is cleared when the API returns `401`. `sessionStorage` is tab-scoped and lasts until the tab is closed or the user signs out; it is not used for the payment webhook.

REST endpoints enforce the `customer` or `organizer` role and object ownership on the server. WebSocket connections require a valid JWT and, for organizers, an event owned by that organizer.

## Architecture

```mermaid
flowchart LR
    Browser[React app] -->|REST| API[Django API]
    API -->|live seats by WebSocket| Browser
    API <--> DB[(PostgreSQL)]
    Worker[Ticket worker] <--> DB
```

The API handles holds, bookings and the fake payment. After a payment, the worker creates the tickets.

## Database schema

```mermaid
erDiagram
    VENUE ||--o{ EVENT : hosts
    VENUE ||--o{ SECTION : has
    ORGANIZER ||--o{ EVENT : runs
    EVENT ||--o{ SEAT : has
    SECTION ||--o{ SEAT : groups
    USER ||--o{ HOLD : makes
    USER ||--o{ BOOKING : owns
    SEAT ||--o| SEAT_RESERVATION : "held or sold"
    HOLD |o--o{ SEAT_RESERVATION : reserves
    HOLD |o--o{ BOOKING : becomes
    BOOKING ||--o{ BOOKING_SEAT : contains
    SEAT ||--o{ BOOKING_SEAT : "booked as"
    BOOKING ||--o| PAYMENT : has
    BOOKING_SEAT ||--o| TICKET : gets
    BOOKING ||--o{ OUTBOX_EVENT : "ticket job"
```

The diagram shows the main tables. `IdempotencyRecord`, `WebhookEvent` and `ProcessedWebhook` prevent and record repeated requests.

**Main constraints**

| Table | Unique | Result |
| --- | --- | --- |
| `SeatReservation` | seat | A seat cannot be sold twice |
| `Seat` | event, row, number; and event, label | No duplicate seats |
| `Section` | venue, name | No duplicate sections |
| `BookingSeat` | booking, seat | A seat appears once in a booking |
| `Payment` | booking; and provider reference | One payment per booking |
| `Ticket` | booking seat; and code | One ticket per seat |
| `OutboxEvent` | type, booking | One ticket job per booking |
| `IdempotencyRecord` | user, key | A double click makes one hold |
| `ProcessedWebhook` | event id | Each payment event is handled once |

`SeatReservation` also has a check: its status must be `hold` or `sold`.

**Added indexes**

- `Seat`: (event, row, number) and (event, changed number)
- `SeatReservation`: (event, status)
- `WebhookEvent`: (event id) and (received time)

## Trade-offs

- **One lock per event:** safe and simple, but holds for one event run one at a time.
- **Live map checks the database every 0.25 seconds:** no Redis is needed, but there are more small queries.
- **Ticket jobs are stored in PostgreSQL:** no job is lost, but a ticket can take about a second.

## Hours spent

**TODO: add the actual hours.**

## Documents

- [DECISIONS.md](DECISIONS.md): design decisions
- [ANSWERS.md](ANSWERS.md): answers to Q1 to Q7
- [REVIEW.md](REVIEW.md): code review
