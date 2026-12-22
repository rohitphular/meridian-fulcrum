"""Sheet cells to typed values. No network and no database: everything here is a pure function.

Cells arrive as the Sheets API sends them unformatted: text, a boolean, or a number (read as Decimal,
never as a float). An empty cell is None. A cell that does not fit its column raises SheetRowError, which
names the tab, the row and the column but never the value.
"""

from __future__ import annotations

import re
from datetime import UTC, date, datetime, timedelta
from decimal import ROUND_HALF_EVEN, Decimal, InvalidOperation
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from database.tables import columns

Row = dict[str, Any]

# Day 0 of a Sheets date serial number.
_SERIAL_EPOCH = datetime(1899, 12, 30)
_PLACES = {"money": Decimal("0.01"), "rate": Decimal("0.00000001")}
# A sheet number is a binary float: 68.42 may arrive as 68.420000000000002. A float carries 15
# significant digits it can be trusted for, so a cell is read to that many before its places are counted.
_FLOAT_DIGITS = 15
_NUMBER_TEXT = re.compile(r"-?\d+(\.\d+)?")
# What a column of each kind must hold, for the message when a cell does not.
_EXPECTED = {
    "uuid": "an id",
    "text": "text",
    "money": "an amount with at most 2 decimal places",
    "rate": "a rate with at most 8 decimal places",
    "number": "a number",
    "date": "a day (yyyy-MM-dd)",
    "utc": "a date-time with its UTC offset",
    "wall": "a local date-time (yyyy-MM-ddTHH:mm:ss)",
    "boolean": "TRUE or FALSE",
}


class SheetRowError(ValueError):
    """A cell that cannot be read as its column's type."""


def is_blank(value: Any) -> bool:
    return value is None or (isinstance(value, str) and value.strip() == "")


def parse_decimal(value: Any) -> Decimal | None:
    """A number cell, or typed text such as "1,234.50" or "−12", as a Decimal. Empty is None."""
    if is_blank(value):
        return None
    if isinstance(value, bool):
        raise ValueError("not_a_number")
    if isinstance(value, Decimal):
        return value
    if isinstance(value, int):
        return Decimal(value)
    if isinstance(value, float):
        # The shortest text that reads back as the same float: 1234.5 becomes Decimal('1234.5').
        return Decimal(repr(value))
    text = str(value).strip().replace("\u2212", "-").replace(",", "")
    if _NUMBER_TEXT.fullmatch(text) is None:
        raise ValueError("not_a_number")
    try:
        return Decimal(text)
    except InvalidOperation as error:
        raise ValueError("not_a_number") from error


def _without_float_noise(number: Decimal) -> Decimal:
    """A number with more digits than a float can hold, rounded to the digits it can: 68.420000000000002
    is 68.42, and 0.30000000000000004 is 0.3. A number with fewer digits is returned as it is."""
    digits = number.as_tuple().digits
    if len(digits) <= _FLOAT_DIGITS or not number.is_finite():
        return number
    return number.quantize(Decimal(1).scaleb(number.adjusted() - _FLOAT_DIGITS + 1), rounding=ROUND_HALF_EVEN)


def parse_fixed(value: Any, kind: str) -> Decimal | None:
    """Money to 2 places, a rate to 8. A value that really has more places than that is refused, not
    rounded; the noise in the last digits of a binary float is not more places."""
    number = parse_decimal(value)
    if number is None:
        return None
    if not isinstance(value, str):
        # A number cell. Typed text is exact and is taken as it is.
        number = _without_float_noise(number)
    fixed = number.quantize(_PLACES[kind])
    if fixed != number:
        raise ValueError("too_many_decimal_places")
    return fixed


def parse_boolean(value: Any) -> bool | None:
    if is_blank(value):
        return None
    if isinstance(value, bool):
        return value
    text = str(value).strip().lower()
    if text == "true":
        return True
    if text == "false":
        return False
    raise ValueError("not_a_boolean")


def _from_serial(value: Any) -> datetime:
    """A Sheets date serial number as the wall time it shows in the spreadsheet."""
    return _SERIAL_EPOCH + timedelta(days=float(value))


def _is_number(value: Any) -> bool:
    return isinstance(value, (int, float, Decimal)) and not isinstance(value, bool)


def parse_date(value: Any) -> date | None:
    """A day typed as yyyy-MM-dd, or a cell Sheets turned into a date."""
    if is_blank(value):
        return None
    if _is_number(value):
        return _from_serial(value).date()
    return date.fromisoformat(str(value).strip()[:10])


def parse_wall_time(value: Any) -> datetime | None:
    """A local date-time with no timezone of its own (occurred_at, tracking_from)."""
    if is_blank(value):
        return None
    if _is_number(value):
        return _from_serial(value).replace(microsecond=0)
    parsed = datetime.fromisoformat(str(value).strip())
    if parsed.tzinfo is not None:
        raise ValueError("wall_time_has_a_timezone")
    return parsed


def parse_utc(value: Any, timezone: str) -> datetime | None:
    """An instant, in UTC. Text must carry its offset; a date cell is read in the spreadsheet's timezone."""
    if is_blank(value):
        return None
    if _is_number(value):
        return _from_serial(value).replace(tzinfo=ZoneInfo(timezone)).astimezone(UTC)
    parsed = datetime.fromisoformat(str(value).strip())
    if parsed.tzinfo is None:
        raise ValueError("timestamp_has_no_timezone")
    return parsed.astimezone(UTC)


def parse_uuid(value: Any) -> str | None:
    return None if is_blank(value) else str(UUID(str(value).strip()))


def parse_text(value: Any) -> str | None:
    """Text as stored. Sheets hands back a typed number or TRUE as a number or a boolean."""
    if is_blank(value):
        return None
    if isinstance(value, bool):
        return "true" if value else "false"
    return str(value)


def parse_cell(value: Any, kind: str, timezone: str) -> Any:
    if kind == "text":
        return parse_text(value)
    if kind == "uuid":
        return parse_uuid(value)
    if kind in _PLACES:
        return parse_fixed(value, kind)
    if kind == "number":
        return parse_decimal(value)
    if kind == "boolean":
        return parse_boolean(value)
    if kind == "date":
        return parse_date(value)
    if kind == "wall":
        return parse_wall_time(value)
    if kind == "utc":
        return parse_utc(value, timezone)
    raise ValueError(f"unknown_kind:{kind}")


def parse_tab(table: str, values: list[list[Any]], timezone: str) -> list[Row]:
    """A tab (header row first) as typed rows, by header name. Fully empty rows are skipped.

    A column the table does not know is ignored; one the tab lacks is None. Every row must have an id
    and an updated_at: sync matches rows by the first and finds changes by the second.
    """
    if not values:
        return []
    headers = [str(header).strip() for header in values[0]]
    kinds = columns(table)
    rows: list[Row] = []
    seen: set[str] = set()
    for number, raw in enumerate(values[1:], start=2):
        if all(is_blank(cell) for cell in raw):
            continue
        cells = dict(zip(headers, raw))
        row: Row = {}
        for column, kind in kinds.items():
            try:
                row[column] = parse_cell(cells.get(column), kind, timezone)
            except (ValueError, TypeError, OverflowError) as error:
                raise SheetRowError(f"{table} row {number}: {column} is not {_EXPECTED[kind]}") from error
        for required in ("id", "updated_at"):
            if row[required] is None:
                raise SheetRowError(f"{table} row {number}: {required} is empty")
        if row["id"] in seen:
            raise SheetRowError(f"{table} row {number}: id is used by an earlier row")
        seen.add(row["id"])
        rows.append(row)
    return rows


def changed_since(rows: list[Row], cursor: datetime | None) -> list[Row]:
    """The rows written after the last successful pull; every row when there has been none."""
    return [row for row in rows if cursor is None or row["updated_at"] > cursor]


def live(rows: list[Row]) -> list[Row]:
    return [row for row in rows if row["deleted_at"] is None]
