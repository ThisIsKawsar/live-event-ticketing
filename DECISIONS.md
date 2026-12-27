# Decisions

## Part A - Seat holds

### C1. Two valid holds that leave a lonely seat

Row E is empty. One customer holds E-1 and E-2 while another holds E-4 and E-5. If we lock only the requested seats, neither request sees the other. Both succeed, and E-3 is left alone.

So `create_hold` locks the event first, then all its seats, and only then checks the rule. The second request waits, sees the first hold, and gets a 422 that names E-3. The cost is that holds for one event run one at a time.

### D1. How a double sale is impossible

- **Constraint:** the seat is the primary key of `SeatReservation`, so the database cannot store two reservations for one seat.
- **Row locks:** the second customer waits and gets a clear 409 that lists the taken seats.

Expired holds do not need a worker. `create_hold` ignores and removes them.

**Rejected:** SERIALIZABLE isolation. It is also safe, but on a busy event many requests would fail and need a retry.

### D2. The last two seats

The rule should not block this customer. If every free seat would break it, blocking only loses a sale.

**Rule:** a customer may book one seat and leave a lonely seat only when no single seat in the whole event can be booked normally. Requests for two or more seats never get this exception.

The cost is one lonely seat, which can still be sold later.

## Part B - Pricing

### C2. Money and rounding

Floats cannot store most decimal amounts exactly. For example, `int(19.99 * 100)` gives `1998`. Python's `round` also sends an exact half to the even number, but we need half-up. So all money is stored as whole poisha, and `half_up` uses only integers.

TC-11 (H-1 to H-4, subtotal 4,488.00, group discount 359.04):

| Step | Exact | Rounded |
| --- | ---: | ---: |
| After discount | 4,128.96 | 4,128.96 |
| Service fee, 2.5% | 103.224 | 103.22 |
| VAT, 5% of 4,232.18 | 211.609 | 211.61 |
| Payable | 4,443.79 | **4,444** |

## Part C - Payments

### C3. A crash after the payment is committed

The payment, sold seats and ticket job (`OutboxEvent`) are saved in one transaction, so a payment is never saved without its ticket job.

- **Crash after the commit:** the worker finds the job after the restart and creates the tickets. If the gateway sends the event again, it is ignored as a duplicate.
- **Crash before the commit:** nothing is saved, and the repeated webhook is processed as new.
- **Worker crash:** the job stays pending and runs again. Each seat can have only one ticket.

### D3. Payment succeeds after the hold expired

- **Seats still free:** the booking becomes `paid` and the customer gets tickets.
- **Any seat sold to, or held by, someone else:** the booking becomes `late_refund`. The other customer keeps the seat, and no tickets are created. The customer sees that a full refund is due, and the organizer sees the booking under "Needs your attention".

The refund is not sent automatically, because there is no real payment provider.

### D4. Booking states

| From | To | Cause |
| --- | --- | --- |
| (new) | `pending` | Customer starts to pay |
| `pending` | `paid` | Payment succeeds and the seats are available |
| `pending` | `late_refund` | Payment succeeds but a seat is gone |
| `paid` | `cancelled` | Customer cancels the last seat |

`late_refund` and `cancelled` are final. A failed payment leaves the booking `pending`, so the customer can try again.

To stop illegal changes, the code locks the booking and checks its state before every change. Each webhook event id is processed only once. The database itself does not enforce the order of states.

## Part D - Live seat map

### D5. Seat map design

Most customers want good seats together, so the phone screen first asks "How many seats?" and then offers "Find best seats". Customers can also tap seats themselves.

On a 360 px screen, the 10-seat VIP rows fit. The 12-seat GOLD and 15-seat SILVER rows scroll sideways, and the row letter stays in view. Each seat is 24 px wide, which is small for a thumb, so the bottom bar names each chosen seat and can remove it. Every state has a sign as well as a colour.

**Tried and dropped:** 44 px seats. Only 6 of 10 seats fitted on the screen.

### D6. Twenty missed WebSocket messages

Every seat change increases a number on the event, and the browser remembers the last number it saw. It knows it missed something when the socket closes, nothing arrives for 12 seconds, or the numbers do not match.

It then sends its last number, and the server returns the current state of every seat changed since. The 20 messages are not replayed. Until then, the map warns that seats may be out of date. The server checks every hold again, so an old map cannot cause a double sale.
