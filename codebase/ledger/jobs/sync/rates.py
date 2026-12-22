"""Step 3, Rates: fetch the days that have no rate set and write them to the sheet and to PostgreSQL.

A day is all or nothing and is written once. A day the source has nothing for (a weekend, a holiday)
is skipped; the "latest rate on or before" rule covers it. Such a day stays without a set for good, so
it is not asked for again on every run: the source is asked only for the days after the latest day
that has a set, and for a gap too long to be days the markets were closed. The sheet's server stamps
the new rows (source `local`), and PostgreSQL then takes them from the sheet like any other row, so
the two sides hold the very same rows. Safe to repeat: a second run finds nothing missing, or adds
nothing.

When the source cannot be read, the step fails only if a day it wanted is inside the sheet's window
(from the cut-off on): the screens and the reports of the current months need those. A gap in older
history that could not be filled this time is said in the step's text, and the run goes on.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from py_logging import get_logger

import database.store as store
from core.window import cutoff_for
from database.tables import RATES
from rates.source import RatesSourceError
from sync.pull import count_text, pull_table

logger = get_logger(__name__)

RateSource = Callable[[date, date, list[str]], dict[date, dict[str, Decimal]]]

# The longest run of days in a row the markets can be closed for: a weekend with a holiday on each
# side of it (Good Friday to Easter Monday). A longer run without a set is a gap worth asking for.
MAX_CLOSED_DAYS = 4
# The most days sent to the sheet's server in one request.
WRITE_DAYS = 200


def missing_days(first: date | None, today: date, have: set[date]) -> list[date]:
    """Every day from the first day anything is dated to today that has no rate set."""
    start = today if first is None or first > today else first
    return [day for day in (start + timedelta(days=offset) for offset in range((today - start).days + 1)) if day not in have]


def wanted_spans(first: date | None, today: date, have: set[date]) -> list[tuple[date, date]]:
    """The spans of days to ask the source for, oldest first, each (first day, last day).

    Days without a set are taken in runs of neighbours. A run is asked for when it reaches today (the
    days after the latest set: nobody has asked for them yet) or when it is longer than the markets
    are ever closed. A shorter run inside the history is a weekend or a holiday: the source has
    nothing for it, and asking again on every run would fetch the whole history each time.
    """
    spans: list[tuple[date, date]] = []
    run: list[date] = []
    for day in missing_days(first, today, have):
        if run and day != run[-1] + timedelta(days=1):
            spans.append((run[0], run[-1]))
            run = []
        run.append(day)
    if run:
        spans.append((run[0], run[-1]))
    return [(start, end) for start, end in spans if end == today or (end - start).days + 1 > MAX_CLOSED_DAYS]


def whole_sets(fetched: dict[date, dict[str, Decimal]], wanted: list[date], codes: list[str]) -> dict[date, dict[str, Decimal]]:
    """The fetched sets for the wanted days that cover exactly the currencies asked for, each above zero."""
    days = set(wanted)
    return {day: {code: rates[code] for code in codes} for day, rates in fetched.items() if day in days and all(isinstance(rates.get(code), Decimal) and rates[code] > 0 for code in codes)}


def backfill_rates(conn: Any, sheet: Any, backend: Any, source: RateSource, today: date) -> str:
    """Returns the sentence for the step."""
    try:
        with conn.cursor() as cursor:
            codes = store.rate_currencies(cursor)
            have = store.rate_days(cursor)
            spans = wanted_spans(store.first_day_needing_rates(cursor), today, have)
    finally:
        conn.rollback()
    if not codes or not spans:
        logger.info(f"backfill_rates: spans=0 currencies={len(codes)}")
        return "Nothing missing"

    window_from = cutoff_for(today)
    fetched: dict[date, dict[str, Decimal]] = {}
    wanted: list[date] = []
    unread = 0
    for start, end in spans:
        days = [start + timedelta(days=offset) for offset in range((end - start).days + 1)]
        try:
            fetched.update(source(start, end, codes))
        except RatesSourceError:
            if end >= window_from:
                # A day the current months need: the run stops here, as it always has.
                raise
            unread += len(days)
            logger.warning(f"backfill_rates: source_unread=true days={len(days)} before_window=true")
            continue
        wanted.extend(days)
    warning = "" if unread == 0 else f" The rates source could not be read for {count_text(unread, 'older day', 'older days')}; the next sync will try again."

    sets = whole_sets(fetched, wanted, codes)
    if not sets:
        logger.info(f"backfill_rates: spans={len(spans)} asked_days={len(wanted)} fetched_days=0 unread_days={unread}")
        # The days still without a set are ones the source has nothing for: weekends and holidays.
        return "Nothing missing." + warning if warning else "Nothing missing"
    # A first sync of a long history can have thousands of days to write: they go a stretch at a time,
    # oldest first, so that no one request is too large for the sheet's server. A day is written once,
    # so a run cut short between two stretches is finished by the next one.
    days = sorted(sets)
    added: list[date] = []
    for start in range(0, len(days), WRITE_DAYS):
        added.extend(backend.write_rates({day: sets[day] for day in days[start : start + WRITE_DAYS]}))
    # PostgreSQL takes the rows the sheet now has, stamped by the sheet.
    pull_table(conn, sheet, RATES)
    logger.info(f"backfill_rates: spans={len(spans)} asked_days={len(wanted)} fetched_days={len(sets)} added_days={len(added)} unread_days={unread}")
    if not added:
        return "Nothing missing." + warning if warning else "Nothing missing"
    return f"{count_text(len(added), 'missing day', 'missing days')} fetched and written to both sides" + ("." + warning if warning else "")
