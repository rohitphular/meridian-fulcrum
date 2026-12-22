"""The three-month window: the cut-off and today in the home timezone. Pure functions.

The sheet keeps the current month and the three before it. The same rule, with the same test cases, is
`cutoffFor_` in the Apps Script backend (api/window-core.gs).
"""

from __future__ import annotations

import re
from datetime import UTC, date, datetime
from functools import cache
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError, available_timezones

WINDOW_MONTHS = 3
HOME_TIMEZONE = "Europe/London"


def cutoff_for(today: date) -> date:
    """The first day of the month three months before `today`'s month: 2026-12-21 gives 2026-09-01."""
    months = today.year * 12 + (today.month - 1) - WINDOW_MONTHS
    return date(months // 12, months % 12 + 1, 1)


# The names the sheet's server takes as a timezone (isTimezone_ in api/settings-core.gs).
_ZONE_NAME = re.compile(r"[A-Za-z_]+(/[A-Za-z0-9_+\-]+)*")


@cache
def _zone_names() -> dict[str, str]:
    """Every timezone name this machine knows, by its lowercase: the sheet's server matches a name
    whatever its capitals."""
    return {name.lower(): name for name in available_timezones()}


def home_zone(timezone: str | None) -> ZoneInfo:
    """The home timezone as a zone. A name that is missing, or is not a timezone as the sheet's server
    reads one, is the default home on both sides."""
    name = (timezone or "").strip()
    known = _zone_names().get(name.lower()) if _ZONE_NAME.fullmatch(name) else None
    try:
        return ZoneInfo(known or HOME_TIMEZONE)
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo(HOME_TIMEZONE)


def today_in(timezone: str | None, now: datetime | None = None) -> date:
    """Today's date in the home timezone. An unknown or missing zone falls back to the default home."""
    moment = datetime.now(UTC) if now is None else now
    return moment.astimezone(home_zone(timezone)).date()


def rate_keep_from(days: dict[str, set[date]], cutoff: date) -> dict[str, date]:
    """For each currency, the first day its rates stay in the sheet when everything before `cutoff`
    leaves (rateKeepFrom_ in api/window-core.gs). `days` is, per currency, the days it has a usable rate.

    An amount is converted with both currencies' rates from one day: the latest day on or before its own
    on which both have a rate. So a currency keeps its rates from the earliest of its own latest rate on
    or before the cut-off and the latest day on or before the cut-off that it shares with each other
    currency."""
    before = {code: sorted(day for day in found if day <= cutoff) for code, found in days.items()}
    before = {code: found for code, found in before.items() if found}
    keep: dict[str, date] = {}
    for code, own in before.items():
        first = own[-1]
        for other, theirs in before.items():
            if other == code:
                continue
            shared = set(theirs)
            common = next((day for day in reversed(own) if day in shared), None)
            if common is not None and common < first:
                first = common
        keep[code] = first
    return keep


def day_text(day: date) -> str:
    """'1 Aug 2026', as the sheet's server writes a day."""
    return f"{day.day} {day:%b %Y}"
