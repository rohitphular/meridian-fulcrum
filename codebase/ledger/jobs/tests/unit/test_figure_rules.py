"""The rules the job shares with the sheet's server, each against the cases the review found: one
day's rates for both currencies, which rates stay when history leaves, the home timezone, what a
valued account is worth, how a number in a text cell reads, and what the Sync card says of a run."""

from __future__ import annotations

import math
import random
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

import pytest

from api.service import last_attempt_text
from core.window import home_zone, rate_keep_from, today_in
from sheets.rows import js_number_text, parse_fixed, parse_text
from sync.rates import WRITE_DAYS, backfill_rates
from views.figures import Book, NoRate


def _book(rates: dict[str, list[tuple[str, float]]], **fields) -> Book:
    return Book(display="GBP", today=date(2026, 12, 21), rates={code: [(date.fromisoformat(day), rate) for day, rate in rows] for code, rows in rates.items()}, **fields)


def test_an_amount_is_converted_with_both_rates_from_one_day_the_latest_that_has_both():
    # Friday has both; Monday's fetch wrote only the rupee.
    book = _book({"GBP": [("2026-12-04", 68.0), ("2026-12-09", 70.0)], "INR": [("2026-12-04", 7800.0), ("2026-12-07", 8500.0), ("2026-12-09", 8600.0)]})
    day = date.fromisoformat
    assert book.convert(100, "GBP", "INR", day("2026-12-04")) == 100 * 7800 / 68
    assert book.convert(100, "GBP", "INR", day("2026-12-08")) == 100 * 7800 / 68
    assert book.convert(100, "INR", "GBP", day("2026-12-08")) == 100 * 68 / 7800
    assert book.convert(100, "GBP", "INR", day("2026-12-09")) == 100 * 8600 / 70
    assert book.convert(100, "GBP", "INR", day("2027-03-01")) == 100 * 8600 / 70
    assert book.convert(100, "GBP", "GBP", day("2020-01-01")) == 100
    # Gold is always 1: the other currency's own latest rate.
    assert book.convert(2, "XAU", "INR", day("2026-12-08")) == 2 * 8500
    assert book.convert(8500, "INR", "XAU", day("2026-12-08")) == 1
    for source, target, on in (("GBP", "INR", "2026-12-03"), ("GBP", "USD", "2026-12-09"), ("USD", "GBP", "2026-12-09")):
        with pytest.raises(NoRate):
            book.convert(100, source, target, day(on))


def test_each_currency_keeps_the_day_it_shares_with_every_other_when_older_rates_leave():
    day = date.fromisoformat
    days = {"GBP": {day("2026-08-20"), day("2026-08-28"), day("2026-09-03")}, "INR": {day("2026-08-20"), day("2026-08-28"), day("2026-08-31"), day("2026-09-03")}}
    assert rate_keep_from(days, day("2026-09-01")) == {"GBP": day("2026-08-28"), "INR": day("2026-08-28")}
    # A rate on the cut-off day itself is the one to keep.
    assert rate_keep_from(days, day("2026-09-03")) == {"GBP": day("2026-09-03"), "INR": day("2026-09-03")}
    # Alone, or sharing no day, a currency keeps its own latest; one with nothing by then keeps nothing.
    assert rate_keep_from({"GBP": {day("2026-08-01"), day("2026-08-10")}}, day("2026-09-01")) == {"GBP": day("2026-08-10")}
    assert rate_keep_from({"GBP": {day("2026-08-10")}, "INR": {day("2026-08-11")}, "USD": {day("2026-09-02")}}, day("2026-09-01")) == {"GBP": day("2026-08-10"), "INR": day("2026-08-11")}
    assert rate_keep_from({}, day("2026-09-01")) == {}


def test_keeping_those_rates_leaves_every_conversion_in_the_window_as_it_was():
    """The property the rule exists for, over random rate days: drop every rate before its currency's
    keep-from day, and each pair of currencies converts on each day of the window exactly as before."""
    rnd = random.Random(11)
    start, cutoff = date(2026, 6, 1), date(2026, 9, 1)
    for _ in range(200):
        rates = {code: sorted((start + timedelta(days=offset), 1.0 + rnd.random() * 100) for offset in rnd.sample(range(140), rnd.randrange(0, 30))) for code in ("GBP", "INR", "USD")}
        keep = rate_keep_from({code: {day for day, _ in rows} for code, rows in rates.items()}, cutoff)
        full = Book(display="GBP", today=date(2026, 12, 21), rates=rates)
        kept = Book(display="GBP", today=date(2026, 12, 21), rates={code: [(day, rate) for day, rate in rows if code in keep and day >= keep[code] or day >= cutoff] for code, rows in rates.items()})
        for offset in range(0, 60, 3):
            day = cutoff + timedelta(days=offset)
            for source, target in (("GBP", "INR"), ("INR", "USD"), ("USD", "GBP"), ("XAU", "INR"), ("GBP", "XAU")):
                try:
                    expected = full.convert(100, source, target, day)
                except NoRate:
                    with pytest.raises(NoRate):
                        kept.convert(100, source, target, day)
                    continue
                assert kept.convert(100, source, target, day) == expected


def test_a_home_timezone_that_is_not_one_is_london_on_both_sides():
    evening = datetime(2026, 12, 21, 19, 0, tzinfo=UTC)
    assert today_in("Asia/Kolkata", evening) == date(2026, 12, 22)
    assert today_in("asia/kolkata", evening) == date(2026, 12, 22), "a name is matched whatever its capitals, as the server matches it"
    for typed in (None, "", "  ", "Not/AZone", "GMT+5", "London", "12345", "Europe/London; x", "../etc/passwd"):
        assert home_zone(typed).key == "Europe/London", repr(typed)
        assert today_in(typed, evening) == date(2026, 12, 21), repr(typed)


def test_a_valued_account_is_its_valuation_plus_what_moved_on_the_days_after_it():
    at = datetime.fromisoformat
    moves = [
        {"occurred_at": at("2026-12-01T10:00"), "from_account_id": "bank", "from_amount": 5000, "to_account_id": "isa", "to_amount": 5000},
        {"occurred_at": at("2026-12-05T23:59"), "from_account_id": "bank", "from_amount": 100, "to_account_id": "isa", "to_amount": 100},  # the valuation day: already in it
        {"occurred_at": at("2026-12-06T00:00"), "from_account_id": "bank", "from_amount": 300, "to_account_id": "isa", "to_amount": 300},
        {"occurred_at": at("2026-12-12T10:00"), "from_account_id": "isa", "from_amount": 1000.1, "to_account_id": "bank", "to_amount": 1000.1},
        {"occurred_at": None, "from_account_id": "bank", "from_amount": 1, "to_account_id": "isa", "to_amount": 1},
    ]
    book = Book(display="GBP", today=date(2026, 12, 21), transactions=moves, valuations={"isa": [(date(2026, 11, 1), 4000.0), (date(2026, 12, 5), 5200.0)]})
    assert book.valued("isa", date(2026, 12, 21)) == 4499.9
    assert book.valued("isa", date(2026, 12, 8)) == 5500.0, "as of a past day, only what had moved by then"
    assert book.valued("isa", date(2026, 12, 5)) == 5200.0
    assert book.valued("isa", date(2026, 12, 4)) == 9000.0, "the earlier valuation plus the 5,000 paid in after it"
    assert book.valued("isa", date(2026, 10, 31)) is None
    assert book.valued("bank", date(2026, 12, 21)) is None
    assert book.moved("isa", date(2026, 12, 5), date(2026, 12, 11)) == 300


def test_a_number_in_a_text_cell_reads_as_the_sheets_server_reads_it():
    cases = {
        "100000": Decimal("1E+5"),
        "7": Decimal("7.0"),
        "0": Decimal("-0.0"),
        "7.5": 7.5,
        "-12.25": Decimal("-12.250"),
        "0.1": Decimal("0.1"),
        "0.000001": Decimal("0.000001"),
        "1e-7": Decimal("1E-7"),
        "1.5e-7": Decimal("0.00000015"),
        "123456789012345680000": Decimal("123456789012345678901"),
        "1e+21": Decimal("1E+21"),
        "1.2345e+25": Decimal("12345000000000000000000000"),
        "2026": 2026,
    }
    for text, cell in cases.items():
        assert js_number_text(cell) == text, repr(cell)
        assert parse_text(cell) == text, repr(cell)
    # Text stays the text it is, and no number is ever read as money this way.
    assert parse_text("007") == "007" and parse_text("1E+5") == "1E+5"
    # The same digits JavaScript prints for any float: the shortest that give the float back.
    rnd = random.Random(5)
    for _ in range(2000):
        number = rnd.choice([rnd.uniform(-1e6, 1e6), rnd.uniform(-1, 1) * 10 ** rnd.randrange(-12, 25), float(rnd.randrange(-(10**9), 10**9))])
        text = js_number_text(number)
        assert float(text) == number and "E" not in text and not text.endswith(".0"), text
        assert (abs(number) >= 1e21 or (number != 0 and abs(number) < 1e-6)) == ("e" in text), text
    assert math.isnan(float(js_number_text(float("nan"))))


def test_money_with_a_floats_noise_is_read_and_money_with_more_places_is_refused_over_many_amounts():
    rnd = random.Random(9)
    for _ in range(3000):
        pence = rnd.randrange(-(10**11), 10**11)
        exact = Decimal(pence) / 100
        # A float cell arrives with all its digits: 68.420000000000002 for 68.42.
        assert parse_fixed(Decimal(float(exact)), "money") == exact
        assert parse_fixed(Decimal(repr(float(exact))), "money") == exact
        # What a sum in the sheet leaves: a step or two of the float away.
        nudged = math.nextafter(math.nextafter(float(exact), math.inf), math.inf)
        assert parse_fixed(Decimal(nudged), "money") == exact
        # A tenth of a penny more is a different amount, never rounded away.
        with pytest.raises(ValueError, match="too_many_decimal_places"):
            parse_fixed(Decimal(pence * 10 + rnd.choice([1, 3, 5, 9])) / 1000, "money")


def test_what_the_sync_card_says_of_the_last_run():
    def at(minute: int, detail: str = "") -> dict:
        return {"passed": True, "detail": detail, "checked_at": datetime(2026, 12, 21, 10, minute, tzinfo=UTC)}

    assert last_attempt_text(None, None, None) == ""
    assert last_attempt_text(at(1), at(2), None) == "", "the last run finished"
    assert last_attempt_text(at(1), at(2), at(0, "Stopped at Verify")) == "", "an older failure is history"
    stopped = last_attempt_text(at(5), at(2), at(6, "Stopped at Verify"))
    assert stopped.startswith("Stopped at Verify, ") and stopped.endswith(". Nothing after that step was run.")
    cut = last_attempt_text(at(5), at(2), at(3, "Stopped at Verify"))
    assert cut.startswith("Started ") and cut.endswith(" and did not finish. Sync again.")
    assert last_attempt_text(at(5), None, None).endswith(" and did not finish. Sync again.")


class _Cursor:
    def __init__(self, days: set[date]) -> None:
        self._days, self._result = days, None

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False


def test_a_long_history_of_rates_is_written_a_stretch_at_a_time(monkeypatch):
    """The first sync of a book tracked from years back has thousands of days to write. One request
    that size could be more than the sheet's server finishes in its time limit."""
    import sync.rates as rates_step

    today = date(2026, 12, 21)
    first = today - timedelta(days=3 * 365)
    monkeypatch.setattr(rates_step.store, "rate_currencies", lambda cursor: ["GBP", "INR"])
    monkeypatch.setattr(rates_step.store, "rate_days", lambda cursor: set())
    monkeypatch.setattr(rates_step.store, "first_day_needing_rates", lambda cursor: first)
    monkeypatch.setattr(rates_step, "pull_table", lambda conn, sheet, table: None)

    class Conn:
        def cursor(self):
            return _Cursor(set())

        def rollback(self):
            pass

    asked: list[tuple[date, date]] = []
    written: list[list[date]] = []

    def source(start: date, end: date, codes: list[str]):
        asked.append((start, end))
        return {start + timedelta(days=n): {"GBP": Decimal("68.5"), "INR": Decimal("7800")} for n in range((end - start).days + 1) if (start + timedelta(days=n)).weekday() < 5}

    class Backend:
        def write_rates(self, sets):
            written.append(sorted(sets))
            return sorted(sets)

    text = backfill_rates(Conn(), None, Backend(), source, today)
    assert asked == [(first, today)], "the source is asked once for the whole span"
    days = [day for stretch in written for day in stretch]
    weekdays = sum(1 for n in range((today - first).days + 1) if (first + timedelta(days=n)).weekday() < 5)
    assert days == sorted(days) and len(days) == len(set(days)) == weekdays > 3 * WRITE_DAYS
    assert [len(stretch) for stretch in written] == [WRITE_DAYS, WRITE_DAYS, WRITE_DAYS, weekdays - 3 * WRITE_DAYS]
    assert text == f"{weekdays} missing days fetched and written to both sides"


def test_the_parts_of_a_split_are_never_less_than_nothing_and_add_up_as_the_sheets_server_adds_them():
    from reports.build import beneficiary_parts

    def parts(amount: float, shares: list[float]) -> list[int]:
        return beneficiary_parts(amount, [{"share_percent": share} for share in shares])

    assert parts(10, [34, 33, 33]) == [340, 330, 330]
    assert parts(10, [33.34, 33.33, 33.33]) == [334, 333, 333]
    assert parts(0.01, [34, 33, 33]) == [1, 0, 0]
    # Twopence between four used to be minus a penny for the first and a penny for each of the others.
    assert parts(0.02, [25, 25, 25, 25]) == [0, 0, 1, 1]
    assert parts(0.03, [50, 50]) == [1, 2]
    assert parts(5, []) == []
    rnd = random.Random(3)
    for _ in range(3000):
        people = rnd.randrange(1, 9)
        cuts = sorted(rnd.sample(range(1, 10000), people - 1)) + [10000]
        shares = [(cut - (cuts[index - 1] if index else 0)) / 100 for index, cut in enumerate(cuts)]
        pence = rnd.randrange(0, 12) if rnd.random() < 0.3 else rnd.randrange(0, 10_000_000)
        got = parts(pence / 100, shares)
        assert sum(got) == pence and all(0 <= part <= pence for part in got), (pence, shares, got)
