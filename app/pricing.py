from datetime import datetime, timezone
from zoneinfo import ZoneInfo


DHAKA = ZoneInfo("Asia/Dhaka")
EARLY_BIRD_CUTOFF = datetime(2027, 1, 1, 0, 0, tzinfo=DHAKA)
COUPON_CUTOFF = datetime(2027, 1, 10, 0, 0, tzinfo=DHAKA)


def half_up(numerator: int, denominator: int) -> int:
    if denominator <= 0:
        raise ValueError("denominator must be positive")
    if numerator < 0:
        raise ValueError("half_up only supports non-negative values")
    quotient, remainder = divmod(numerator, denominator)
    return quotient + (1 if remainder * 2 >= denominator else 0)


def _dhaka_time(value: datetime) -> datetime:
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(DHAKA)


def _seat_value(seat, key, default=None):
    if isinstance(seat, dict):
        return seat.get(key, default)
    return getattr(seat, key, default)


def _seat_section(seat):
    section = _seat_value(seat, "section")
    if section is not None:
        section_name = (
            section
            if isinstance(section, str)
            else _seat_value(section, "name", "")
        )
    else:
        section_name = _seat_value(seat, "section_name", "")
    return str(section_name).upper()


def _seat_price(seat):
    price = _seat_value(seat, "price_poisha")
    if price is None:
        price = _seat_value(seat, "price")
    if price is None:
        raise ValueError("Each seat must provide price_poisha")
    return int(price)


def _seat_identity(seat):
    row = _seat_value(seat, "row_label")
    if row is None:
        row = _seat_value(seat, "row", "")
    number = _seat_value(seat, "seat_number")
    if number is None:
        number = _seat_value(seat, "number", 0)
    seat_id = _seat_value(seat, "id")
    if seat_id is None:
        seat_id = _seat_value(seat, "seat_id")
    return str(row), int(number or 0), seat_id


def _coupon_code(coupon):
    if coupon is None:
        return None
    if isinstance(coupon, str):
        return coupon.upper()
    code = _seat_value(coupon, "code")
    return str(code).upper() if code else None


def price_booking(seats, promotions, coupon, at):
    if not isinstance(seats, (list, tuple)):
        seats = list(seats)
    if not seats:
        raise ValueError("At least one seat is required")
    if len(seats) > 6:
        raise ValueError("A booking cannot contain more than six seats")

    at_dhaka = _dhaka_time(at)
    gross = sum(_seat_price(seat) for seat in seats)

    early_bird = 0
    post_early_prices = []
    for seat in seats:
        price = _seat_price(seat)
        section = _seat_section(seat)
        seat_discount = 0
        if at_dhaka < EARLY_BIRD_CUTOFF and section in ("GOLD", "SILVER"):
            seat_discount = half_up(price * 12, 100)
        early_bird += seat_discount
        post_early_prices.append(price - seat_discount)

    subtotal = gross - early_bird

    if isinstance(promotions, (list, tuple, set)):
        promotion_names = {str(item).upper() for item in promotions}
        p3_enabled = not promotion_names or "P3" in promotion_names
    elif isinstance(promotions, dict):
        promotion_names = {
            str(key).upper()
            for key, enabled in promotions.items()
            if enabled
        }
        p3_enabled = promotions.get("P3", True)
    else:
        promotion_names = set()
        p3_enabled = True

    group_discount = half_up(subtotal * 8, 100) if len(seats) >= 4 else 0

    coupon_discount = 0
    coupon_code = _coupon_code(coupon)
    if (
        coupon_code == "STAGE15"
        and p3_enabled
        and subtotal >= 5000 * 100
        and at_dhaka < COUPON_CUTOFF
    ):
        coupon_discount = min(
            half_up(subtotal * 15, 100),
            600 * 100,
        )

    if coupon_discount > group_discount:
        discount = coupon_discount
        discount_code = "P3"
        discount_name = "STAGE15"
    elif group_discount > 0:
        discount = group_discount
        discount_code = "P2"
        discount_name = "P2"
    else:
        discount = 0
        discount_code = None
        discount_name = None

    net_base = subtotal - discount
    service_fee = half_up(net_base * 25, 1000)
    service_fee = max(40 * 100, min(150 * 100, service_fee))

    vat_base = net_base + service_fee
    vat = half_up(vat_base * 5, 100)
    total = net_base + service_fee + vat
    payable_bdt = half_up(total, 100)
    payable_poisha = payable_bdt * 100

    denominator = sum(post_early_prices)
    net_prices = []
    remainders = []
    allocated = 0
    if denominator:
        for index, price in enumerate(post_early_prices):
            share_numerator = discount * price
            share, remainder = divmod(share_numerator, denominator)
            net_prices.append(price - share)
            remainders.append(remainder)
            allocated += share

        leftover = discount - allocated
        order = sorted(
            range(len(seats)),
            key=lambda index: (
                -remainders[index],
                _seat_identity(seats[index])[0],
                _seat_identity(seats[index])[1],
                index,
            ),
        )
        for index in order[:leftover]:
            net_prices[index] -= 1
    else:
        net_prices = [0] * len(seats)

    seat_details = []
    for index, seat in enumerate(seats):
        row, number, seat_id = _seat_identity(seat)
        seat_details.append({
            "seat_id": seat_id,
            "row": row,
            "number": number,
            "gross_poisha": _seat_price(seat),
            "early_bird_poisha": (
                half_up(_seat_price(seat) * 12, 100)
                if at_dhaka < EARLY_BIRD_CUTOFF
                and _seat_section(seat) in ("GOLD", "SILVER")
                else 0
            ),
            "net_poisha": net_prices[index],
        })

    return {
        "gross": gross,
        "gross_poisha": gross,
        "early_bird_discount": early_bird,
        "early_bird_discount_poisha": early_bird,
        "subtotal": subtotal,
        "subtotal_poisha": subtotal,
        "booking_discount": discount,
        "booking_discount_poisha": discount,
        "discount_code": discount_code,
        "discount_name": discount_name,
        "service_fee": service_fee,
        "service_fee_poisha": service_fee,
        "vat": vat,
        "vat_poisha": vat,
        "payable": payable_bdt,
        "payable_bdt": payable_bdt,
        "payable_poisha": payable_poisha,
        "payable_unrounded_poisha": total,
        "net_price": sum(net_prices),
        "net_prices": net_prices,
        "seat_details": seat_details,
    }


def refund_amount_for_seat(net_poisha: int, event_starts_at: datetime, at: datetime) -> int:
    event_starts_at = _dhaka_time(event_starts_at)
    at = _dhaka_time(at)
    seconds = (event_starts_at - at).total_seconds()
    if seconds >= 72 * 60 * 60:
        percentage = 90
    elif seconds >= 24 * 60 * 60:
        percentage = 50
    else:
        percentage = 0
    return half_up(net_poisha * percentage, 100)
