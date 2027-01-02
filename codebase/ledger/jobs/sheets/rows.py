"""Sheet cells to typed values. No network and no database: everything here is a pure function.

Cells arrive as the Sheets API sends them unformatted: text, a boolean, or a number (read as Decimal,
never as a float). An empty cell is None. A cell that does not fit its column raises SheetRowError, which
names the tab, the row and the column but never the value.
"""

from __future__ import annotations

import re
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal, InvalidOperation
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from database.tables import columns

Row = dict[str, Any]

# Day 0 of a Sheets date serial number.
_SERIAL_EPOCH = datetime(1899, 12, 30)
_PLACES = {"money": Decimal("0.01"), "rate": Decimal("0.00000001")}
# Four steps of a binary float, as a share of the number: what a sum or a formula in the sheet can be out by.
_FLOAT_NOISE = Decimal(2) ** -50
_NUMBER_TEXT = re.compile(r"-?\d+(\.\d+)?")
# What a column of each kind must hold, for the message when a cell does not.
_EXPECTED = {
    "uuid": "an id",
    "text": "text",
    "money": "an amount with at most 2 decimal places",
    "rate": "a rate with at most 8 decimal places",
    "number": "a number",
    "whole": "a number",
    "date": "a day (yyyy-MM-dd)",
    "utc": "a date-time with its UTC offset",
    "wall": "a local date-time (yyyy-MM-ddTHH:mm:ss)",
    "boolean": "TRUE or FALSE",
}


class SheetRowError(ValueError):
    """Rows that cannot be copied as they stand. The message names tabs, rows and columns, never a value."""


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


def parse_fixed(value: Any, kind: str) -> Decimal | None:
    """Money to 2 places, a rate to 8. A value that really has more places than that is refused, never
    rounded.

    A sheet number is a binary float: the cell that shows 68.42 may arrive as 68.420000000000002, and
    0.1 + 0.2 as 0.30000000000000004. That noise, a few steps of the float either side of the
    amount, is not more places, and the amount is read. A number so large that the noise is as big as
    half its last place (money from about five million million) has no last place to trust: it is taken
    only when it is exact, and is never altered to fit. Typed text is exact and is taken as it is."""
    number = parse_decimal(value)
    if number is None:
        return None
    try:
        fixed = number.quantize(_PLACES[kind])
    except InvalidOperation as error:
        raise ValueError("not_a_number") from error
    if fixed == number:
        return fixed
    noise = abs(fixed) * _FLOAT_NOISE
    if not isinstance(value, str) and number.is_finite() and noise < _PLACES[kind] / 2 and abs(number - fixed) <= noise:
        return fixed
    raise ValueError("too_many_decimal_places")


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


def js_number_text(value: Any) -> str:
    """A number as JavaScript's String() writes it, which is how the sheet's server reads a number cell
    in a text column: 100000 (never 1E+5), 7 (never 7.0), 0 for -0, 1e+21, 1.5e-7."""
    number = float(value)
    if number == 0:
        return "0"
    if number != number or number in (float("inf"), float("-inf")):
        return "NaN" if number != number else "Infinity" if number > 0 else "-Infinity"
    sign, digits, exponent = Decimal(repr(number)).as_tuple()
    text = "".join(map(str, digits)).rstrip("0") or "0"
    exponent = int(exponent) + len(digits) - len(text)
    # The value is 0.<text> x 10^point.
    count, point = len(text), len(text) + exponent
    if count <= point <= 21:
        body = text + "0" * (point - count)
    elif 0 < point <= 21:
        body = text[:point] + "." + text[point:]
    elif -6 < point <= 0:
        body = "0." + "0" * -point + text
    else:
        power = point - 1
        body = text[0] + ("." + text[1:] if count > 1 else "") + "e" + ("+" if power >= 0 else "-") + str(abs(power))
    return ("-" if sign else "") + body


def parse_text(value: Any) -> str | None:
    """Text as stored. Sheets hands back a typed number or TRUE as a number or a boolean; each is kept
    as the text the sheet's server makes of it (String(value) in JavaScript), so the two copies of a
    row compare equal."""
    if is_blank(value):
        return None
    if isinstance(value, bool):
        return "true" if value else "false"
    if _is_number(value):
        return js_number_text(value)
    return str(value)


def parse_cell(value: Any, kind: str, timezone: str) -> Any:
    if kind == "text":
        return parse_text(value)
    if kind == "uuid":
        return parse_uuid(value)
    if kind in _PLACES:
        return parse_fixed(value, kind)
    if kind in ("number", "whole"):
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


class Tables(dict[str, list[Row]]):
    """Every tab as typed rows, by name, and for each row the number it has in its tab."""

    def __init__(self, rows: dict[str, list[Row]], numbers: dict[str, list[int]] | None = None) -> None:
        super().__init__(rows)
        self._numbers = numbers or {}

    def numbered(self, table: str) -> list[tuple[int, Row]]:
        rows = self[table]
        return list(zip(self._numbers.get(table, range(2, len(rows) + 2)), rows, strict=True))


def read_tab(table: str, values: list[list[Any]], timezone: str) -> tuple[list[Row], list[int], list[str]]:
    """A tab (header row first) as typed rows by header name, each row's number, and every cell that
    cannot be read. Fully empty rows are skipped; a row with such a cell is left out.

    A column the table does not know is ignored; one the tab lacks is None. Every row must have an id
    and an updated_at: sync matches rows by the first and finds changes by the second.
    """
    if not values:
        return [], [], []
    headers = [str(header).strip() for header in values[0]]
    kinds = columns(table)
    rows: list[Row] = []
    numbers: list[int] = []
    problems: list[str] = []
    seen: set[str] = set()
    for number, raw in enumerate(values[1:], start=2):
        if all(is_blank(cell) for cell in raw):
            continue
        cells = dict(zip(headers, raw))
        row: Row = {}
        before = len(problems)
        for column, kind in kinds.items():
            try:
                row[column] = parse_cell(cells.get(column), kind, timezone)
            except (ValueError, TypeError, OverflowError):
                problems.append(f"{table} row {number}: {column} is not {_EXPECTED[kind]}")
        if len(problems) == before:
            problems += [f"{table} row {number}: {required} is empty" for required in ("id", "updated_at") if row[required] is None]
        if len(problems) == before and row["id"] in seen:
            problems.append(f"{table} row {number}: id is used by an earlier row")
        if len(problems) > before:
            continue
        seen.add(row["id"])
        rows.append(row)
        numbers.append(number)
    return rows, numbers, problems


def parse_tab(table: str, values: list[list[Any]], timezone: str) -> list[Row]:
    """A tab as typed rows. The first cell that cannot be read is refused."""
    rows, _, problems = read_tab(table, values, timezone)
    if problems:
        raise SheetRowError(problems[0])
    return rows


def live(rows: list[Row]) -> list[Row]:
    return [row for row in rows if row["deleted_at"] is None]
