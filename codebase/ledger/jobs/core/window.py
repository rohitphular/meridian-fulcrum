"""The three-month window: the cut-off and today in the home timezone. Pure functions.

The sheet keeps the current month and the three before it. The same rule, with the same test cases, is
`cutoffFor_` in the Apps Script backend (api/window-core.gs).
"""

from __future__ import annotations

from datetime import UTC, date, datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

WINDOW_MONTHS = 3
HOME_TIMEZONE = "Europe/London"


def cutoff_for(today: date) -> date:
    """The first day of the month three months before `today`'s month: 2026-12-21 gives 2026-09-01."""
    months = today.year * 12 + (today.month - 1) - WINDOW_MONTHS
    return date(months // 12, months % 12 + 1, 1)


def today_in(timezone: str | None, now: datetime | None = None) -> date:
    """Today's date in the home timezone. An unknown or missing zone falls back to the default home."""
    moment = datetime.now(UTC) if now is None else now
    try:
        zone = ZoneInfo(timezone or HOME_TIMEZONE)
    except (ZoneInfoNotFoundError, ValueError):
        zone = ZoneInfo(HOME_TIMEZONE)
    return moment.astimezone(zone).date()


def day_text(day: date) -> str:
    """'1 Aug 2026', as the sheet's server writes a day."""
    return f"{day.day} {day:%b %Y}"
