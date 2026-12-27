from types import SimpleNamespace

from django.core.management.base import BaseCommand

from app.hold_service import newly_lonely_seats


ROW_LENGTH = 12


class Command(BaseCommand):
    help = "Print the answers for ANSWERS.md that come from running the code"

    def handle(self, *args, **options):
        row = [SimpleNamespace(id=number) for number in range(1, ROW_LENGTH + 1)]
        rows = {"C": row}
        reached = {frozenset()}
        sold_count = 0
        while True:
            blocked = []
            following = set()
            for sold in reached:
                allowed = [
                    seat.id
                    for seat in row
                    if seat.id not in sold
                    and not newly_lonely_seats(rows, sold, [seat.id])
                ]
                if not allowed:
                    blocked.append(sorted(sold))
                following.update(sold | {number} for number in allowed)
            self.stdout.write(
                f"Q6: {sold_count} sold: {len(reached)} reachable arrangements, "
                f"{len(blocked)} with no bookable seat"
            )
            if blocked:
                break
            reached = following
            sold_count += 1

        for sold in sorted(blocked):
            picture = " ".join("X" if seat.id in sold else "." for seat in row)
            self.stdout.write(f"Q6: sold {sold}: {picture}")
