# Code review - Appendix D

The most serious problems come first in each list.

## `create_hold`

1. **Two customers can hold the same seat.** Both requests can see it as free. Lock the event and its seats in one transaction, and add a unique constraint on the seat.
2. **Anyone can act as another user.** `user_id` comes from the request. Require login and use `request.user`.
3. **Sold seats are not checked.** A sold seat can be held again after its hold expires. Check sold seats too.
4. **A failed request can leave seats held.** If the third seat is taken, the first two stay held. Check all seats first, then save all or none.
5. **Rules are missing.** There is no check for the 6-seat limit, lonely seats, or seats that are unknown or from another event.
6. **The price is wrong.** It uses floats and ignores discounts, the service fee and whole-BDT rounding. Use the shared pricing function.
7. **"Seat taken" returns 200.** Return 409 with the taken seats.
8. **A double click is not handled.** Use an `Idempotency-Key`.
9. **The seat update is sent too early.** Broadcast after the commit.
10. **Smaller points:** `datetime.now()` has no time zone, and each seat runs extra queries.

## `payment_webhook`

1. **Real payments are rejected.** The signature is checked on rewritten JSON, not on the original body. Use `request.body`.
2. **A bad signature returns 200.** The gateway does not retry, so the payment is lost. Return 400.
3. **A paid booking can become `FAILED`.** A late `payment.failed` or an unknown event type does this. Lock the booking and allow only valid changes.
4. **Late payments are not handled.** The seats may already belong to someone else, and they are never marked as sold. Update the booking and seats together, or mark the payment for refund.
5. **The amount is not checked.** Compare it with the payable.
6. **Repeated events are processed again.** Save each `event_id` once.
7. **Old requests can be sent again.** Sign the timestamp too, and reject requests older than 5 minutes.
8. **The ticket email is sent for failed payments, and a crash can lose it.** Save a ticket job in the same transaction, only when the booking is paid.
9. **Smaller points:** use `hmac.compare_digest` instead of `==`, and return a 4xx for bad input instead of a 500.

## `sales_report`

1. **SQL injection.** `date` goes straight into the SQL. Use the ORM or query parameters.
2. **No permission check.** Anyone can see customer emails and sales. Allow only the event's organizer.
3. **Sales can be on the wrong day.** The date uses the database time zone, not Dhaka. Filter by the start and end of the Dhaka day.
4. **The totals are wrong.** Unpaid and failed bookings are included, and refunds are ignored.
5. **It is slow.** Each booking runs extra queries, and all bookings are returned at once. Use `select_related`, `prefetch_related`, pages and an index on event and time.
6. **A missing or invalid date causes a 500.** Return 400.
