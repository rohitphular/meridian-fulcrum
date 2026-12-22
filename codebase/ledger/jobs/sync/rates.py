"""Step 3, Rates: fetch every day that has no rate set and write it to the sheet and to PostgreSQL.

A day is all or nothing and is written once. A day the source has nothing for (a weekend, a holiday)
is skipped; the "latest rate on or before" rule covers it. The sheet's server stamps the new rows
(source `local`), and PostgreSQL then takes them from the sheet like any other row, so the two sides
hold the very same rows. Safe to repeat: a second run finds nothing missing, or adds nothing.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from py_logging import get_logger

import database.store as store
from database.tables import RATES
from sync.pull import count_text, pull_table

logger = get_logger(__name__)

RateSource = Callable[[date, date, list[str]], dict[date, dict[str, Decimal]]]


def missing_days(first: date | None, today: date, have: set[date]) -> list[date]:
    """Every day from the first day anything is dated to today that has no rate set."""
    start = today if first is None or first > today else first
    return [day for day in (start + timedelta(days=offset) for offset in range((today - start).days + 1)) if day not in have]


def whole_sets(fetched: dict[date, dict[str, Decimal]], wanted: list[date], codes: list[str]) -> dict[date, dict[str, Decimal]]:
    """The fetched sets for the wanted days that cover exactly the currencies asked for, each above zero."""
    days = set(wanted)
    return {day: {code: rates[code] for code in codes} for day, rates in fetched.items() if day in days and all(isinstance(rates.get(code), Decimal) and rates[code] > 0 for code in codes)}


def backfill_rates(conn: Any, sheet: Any, backend: Any, source: RateSource, today: date) -> str:
    """Returns the sentence for the step."""
    try:
        with conn.cursor() as cursor:
            codes = store.rate_currencies(cursor)
            wanted = missing_days(store.first_day_needing_rates(cursor), today, store.rate_days(cursor))
    finally:
        conn.rollback()
    if not codes or not wanted:
        logger.info(f"backfill_rates: missing_days=0 currencies={len(codes)}")
        return "Nothing missing"
    sets = whole_sets(source(wanted[0], wanted[-1], codes), wanted, codes)
    if not sets:
        logger.info(f"backfill_rates: missing_days={len(wanted)} fetched_days=0")
        # The days still without a set are ones the source has nothing for: weekends and holidays.
        return "Nothing missing"
    added = backend.write_rates(sets)
    # PostgreSQL takes the rows the sheet now has, stamped by the sheet.
    pull_table(conn, sheet, RATES)
    logger.info(f"backfill_rates: missing_days={len(wanted)} fetched_days={len(sets)} added_days={len(added)}")
    if not added:
        return "Nothing missing"
    return f"{count_text(len(added), 'missing day', 'missing days')} fetched and written to both sides"
