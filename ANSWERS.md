# Answers

Amounts are in BDT. Times are in Asia/Dhaka unless marked UTC.

## Q1. Payable

| B1 | B2 | B3 | B4 | B5 | B6 | Total |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 7,508 | 7,808 | 3,623 | 4,117 | 7,910 | 20,444 | **51,410** |

## Q2. Revenue per business day

| Day | Bookings | Revenue |
| --- | --- | ---: |
| 30 Dec 2026 | B1 | 7,508 |
| 31 Dec 2026 | B2, B3 | 11,431 |
| 1 Jan 2027 | B4 | 4,117 |
| 10 Jan 2027 | B5, B6 | 28,354 |

This is revenue before the refund in Q4. Grouping by UTC date would put **B2, B4 and B5** one day too early.

## Q3. Working for B5

| Step | Calculation | Result |
| --- | --- | ---: |
| Seats | 3 x 2,250 + 1,275 | 8,025.00 |
| Early bird | ended on 1 Jan | 0.00 |
| Group discount | 8% of 8,025.00 | 642.00 |
| After discount | 8,025.00 - 642.00 | 7,383.00 |
| Service fee | 2.5% = 184.575, rounded to 184.58, maximum 150 | 150.00 |
| VAT | 5% of 7,533.00 | 376.65 |
| Payable | 7,909.65, rounded to whole BDT | **7,910** |

**Why no STAGE15:** it ended at 10 Jan 00:00:00, exactly when B5 was booked. It would also lose to the group discount: its maximum is 600, and the group discount is 642.

## Q4. Refund for C-3 and C-4

**1,821.60, at the 50% tier.** The cancellation is at 12 Jan 19:00:01, one second less than 72 hours before the event, so the 90% tier is missed.

Each seat has a net price of 1,821.60 and refunds 910.80. Two seats: 2 x 910.80 = 1,821.60.

## Q5. Occupancy after Q4

| Section | Sold | Occupancy |
| --- | ---: | ---: |
| VIP | 8 of 20 | **40.00%** |
| GOLD | 5 of 48 | **10.42%** |
| SILVER | 7 of 90 | **7.78%** |

## Q6. Fewest seats sold before row C is blocked

**4 seats**, for example C-3, C-6, C-9 and C-12 (`X` sold, `.` free):

```
. . X . . X . . X . . X
```

A single seat cannot be booked only when every free group is exactly 2 seats. A group of 1 is already lonely, and a group of 3 or more can be booked from its end.

With `s` seats sold there are at most `s + 1` free groups, so a blocked row has at most `2(s + 1)` free seats. It has `12 - s` free seats, so `12 - s <= 2(s + 1)`, which gives `s >= 10/3`. So at least 4 seats must be sold.

## Q7. Signature

```
122db64ebf4ce33508c07469890222bfa31bc97269f8592d17cc77e9f5589b88
```
