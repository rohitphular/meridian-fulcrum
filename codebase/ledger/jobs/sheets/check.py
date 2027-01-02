"""Every row of the sheet held against the rules (database/rules.py), before anything is written.

A problem names the tab, the row, the column and what is wrong; never what the cell holds. Two kinds:
one that `stops` is a row PostgreSQL would refuse, and nothing is copied until it is put right; any
other is said and the sync goes on, because the row can be kept but is counted wrongly or twice.
"""

from __future__ import annotations

import unicodedata
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Any

from py_logging import get_logger

from database.rules import RULES, needs
from database.tables import SPLITS, TABLES, TRANSACTIONS
from sheets.rows import Row, SheetRowError, Tables, live

logger = get_logger(__name__)

SPENDING = "spending"
# A Ref the app gave (api/import-schema.gs, IMPORT_APP_REF_PREFIX): the transaction was typed in the app, not imported.
APP_REF = "app_"
# How many problems a message names; the log names them all.
SHOWN = 5


@dataclass(frozen=True)
class Problem:
    table: str
    row: int
    column: str
    what: str
    stops: bool

    def __str__(self) -> str:
        return f"{self.table} row {self.row}: {self.what}"


def problems_text(problems: list[Any]) -> str:
    """The first few, and how many more."""
    more = len(problems) - SHOWN
    return ". ".join(str(problem) for problem in problems[:SHOWN]) + (f". And {more} more, all named in the job's log" if more > 0 else "")


def _number(value: int | Decimal) -> str:
    return f"{value}"


def breaks(rule: list[Any], row: Row) -> str | None:
    """What is wrong with a row under one check, or None. api/sheet-rules.gs says it in the same words."""
    kind, column = rule[1], rule[2]
    value = row[column]
    if kind == "together":
        return f"{column} and {rule[3]} are not both filled" if (value is None) != (row[rule[3]] is None) else None
    if kind == "some":
        return f"{column} and {rule[3]} are both empty" if value is None and row[rule[3]] is None else None
    if kind == "only_for":
        if row[rule[3]] is None:
            return None
        wanted = row[rule[3]] in rule[4]
        return None if wanted == (value is not None) else f"{column} is empty, which {rule[3]} does not allow" if wanted else f"{column} is filled, which {rule[3]} does not allow"
    if value is None:
        return None
    if kind == "above" and not value > rule[3]:
        return f"{column} is not above {_number(rule[3])}"
    if kind == "above_for" and row[rule[4]] == rule[5] and not value > rule[3]:
        return f"{column} is not above {_number(rule[3])}"
    if kind == "at_least" and value < rule[3]:
        return f"{column} is below {_number(rule[3])}"
    if kind == "at_most" and value > rule[3]:
        return f"{column} is above {_number(rule[3])}"
    if kind == "whole" and value != value.to_integral_value():
        return f"{column} is not a whole number"
    if kind == "places" and value != round(value, rule[3]):
        return f"{column} has more than {rule[3]} decimal places"
    if kind == "word" and value not in rule[3]:
        return f"{column} is not one of {', '.join(rule[3])}"
    if kind == "first_day" and value.day != 1:
        return f"{column} is not the first day of a month"
    if kind == "not_before" and row[rule[3]] is not None and value < row[rule[3]]:
        return f"{column} is before {rule[3]}"
    if kind == "after" and row[rule[3]] is not None and not value > row[rule[3]]:
        return f"{column} is not after {rule[3]}"
    if kind == "differ" and value == row[rule[3]]:
        return f"{column} and {rule[3]} are the same"
    return None


def among(rows: Iterable[tuple[int, Row]], which: str) -> list[tuple[int, Row]]:
    return [(at, row) for at, row in rows if which == "all" or (row["deleted_at"] is None and (which == "live" or row["closed_on"] is None))]


def plain_name(name: str) -> str:
    """A name as the app compares it (normalise_ in api/payees-schema.gs): letters and figures only, without accents or capitals."""
    folded = unicodedata.normalize("NFKD", unicodedata.normalize("NFKD", name).upper().lower())
    return "".join(letter for letter in folded if unicodedata.category(letter)[0] in "LN")


def check_rows(table: str, rows: list[tuple[int, Row]]) -> list[Problem]:
    """What is wrong with the rows of one tab, each looked at alone."""
    found = []
    for at, row in rows:
        found += [Problem(table, at, column, f"{column} is empty", True) for column in needs(table) if row[column] is None]
        for rule in RULES[table].get("checks", []):
            what = breaks(rule, row)
            if what is not None:
                found.append(Problem(table, at, rule[2], what, True))
    return found


def stop_if_refused(problems: list[Problem]) -> None:
    """Name every problem in the log, and stop when PostgreSQL would refuse any of them."""
    for problem in problems:
        logger.warning(f"check: table={problem.table} row={problem.row} column={problem.column} stops={str(problem.stops).lower()} problem={problem.what}")
    stopping = [problem for problem in problems if problem.stops]
    if stopping:
        raise SheetRowError(f"{problems_text(stopping)}. Nothing was copied. Correct {'it' if len(stopping) == 1 else 'them'} in the sheet, then sync again")


def check(tables: Tables, elsewhere: Callable[[str, list[str], str], dict[tuple[Any, ...], str]] | None = None) -> list[Problem]:
    """Every problem in the sheet, in the order of the tabs.

    `elsewhere(table, columns, among)` gives the rows only PostgreSQL still has (history that has left the
    sheet), as {values of the columns: id}: they can be named, and they can already hold a value that must
    be there once. Without it only the sheet is looked at."""
    found: list[Problem] = []

    def note(table: str, row: int, column: str, what: str, stops: bool) -> None:
        found.append(Problem(table, row, column, what, stops))

    def kept(table: str, columns: list[str], which: str) -> dict[tuple[Any, ...], str]:
        here = {row["id"] for row in tables[table]}
        return {} if elsewhere is None else {key: row_id for key, row_id in elsewhere(table, columns, which).items() if row_id not in here}

    for table in TABLES:
        rules, rows = RULES[table], list(tables.numbered(table))
        found += check_rows(table, rows)
        for column, (target, key) in rules.get("refs", {}).items():
            named = [(at, row) for at, row in rows if row[column] is not None]
            known = {row[key] for row in tables[target]}
            if any(row[column] not in known for _, row in named):
                known |= {values[0] for values in kept(target, [key], "all")}
            for at, row in named:
                if row[column] not in known:
                    note(table, at, column, f"{column} is not in {target}", True)
        for column, (by, target, theirs, *key) in rules.get("same", {}).items():
            values = {row[key[0] if key else "id"]: row[theirs] for row in tables[target]}
            for at, row in rows:
                if row[column] is not None and row[by] in values and values[row[by]] != row[column]:
                    note(table, at, column, f"{column} is not that of the row in {target}", True)
        for _, columns, which in rules.get("unique", []):
            _repeats(note, table, columns, among(rows, which), kept(table, columns, which) if rows else {}, True)
        if "overlap" in rules:
            _overlaps(note, table, rules["overlap"], among(rows, "live"))
    _counted_twice(note, tables)
    _splits(note, tables)
    return found


Note = Callable[[str, int, str, str, bool], None]


def _repeats(note: Note, table: str, columns: list[str], rows: list[tuple[int, Row]], older: dict[tuple[Any, ...], str], stops: bool, key: Callable[[Row], tuple[Any, ...]] | None = None) -> None:
    first: dict[tuple[Any, ...], int] = {}
    for at, row in rows:
        values = tuple(row[column] for column in columns) if key is None else key(row)
        if any(value is None or value == "" for value in values):
            continue
        if values in first:
            note(table, at, columns[0], f"{' and '.join(columns)} {'is' if len(columns) == 1 else 'are'} the same as on row {first[values]}", stops)
        elif values in older:
            note(table, at, columns[0], f"{' and '.join(columns)} {'is' if len(columns) == 1 else 'are'} the same as on a row only Postgres still has", stops)
        else:
            first[values] = at


def _overlaps(note: Note, table: str, rule: list[str], rows: list[tuple[int, Row]]) -> None:
    _, column, start, end, *up_to = rule
    last: dict[Any, tuple[date, int]] = {}
    for at, row in sorted((entry for entry in rows if entry[1][column] is not None and entry[1][start] is not None), key=lambda entry: entry[1][start]):
        before = last.get(row[column])
        # A period that starts on the same day as another is already a repeat.
        if before is not None and (row[start] < before[0] or (not up_to and row[start] == before[0])):
            note(table, at, start, f"{start} is inside the period of row {before[1]}", True)
        ends = date.max if row[end] is None else row[end]
        if before is None or ends > before[0]:
            last[row[column]] = (ends, at)


def _counted_twice(note: Note, tables: Tables) -> None:
    """Repeats PostgreSQL has no rule for: names, which only the app compares as it does, and a transaction saved twice."""
    for table in ("payees", "projects"):
        rows = among(tables.numbered(table), "live")
        if table == "payees":
            rows = [(at, row) for at, row in rows if row["merged_into_id"] is None]
        _repeats(note, table, ["name"], rows, {}, False, lambda row: (plain_name(row["name"] or ""),))
    open_accounts = [(at, row) for at, row in among(tables.numbered("accounts"), "live") if row["is_active"] is True]
    _repeats(note, "accounts", ["name"], open_accounts, {}, False, lambda row: ((row["name"] or "").strip().lower(),))
    # Confirm all and an import write several transactions with one id, on purpose.
    typed = [(at, row) for at, row in among(tables.numbered(TRANSACTIONS), "live") if row["recurring_id"] is None and (row["import_ref"] is None or row["import_ref"].startswith(APP_REF))]
    _repeats(note, TRANSACTIONS, ["request_id"], typed, {}, False)


def _splits(note: Note, tables: Tables) -> None:
    """A spending transaction says who it was for, and the shares come to 100. Beneficiary rows whose transaction has gone are
    what a prune that stopped half-way leaves (api/window-schema.gs), and are no problem."""
    spending = {row["subcategory_key"] for row in tables["categories"] if row["kind_key"] == SPENDING}
    shares: dict[str, Decimal] = {}
    for row in live(tables[SPLITS]):
        if row["share_percent"] is not None:
            shares[row["transaction_id"]] = shares.get(row["transaction_id"], Decimal(0)) + row["share_percent"]
    for at, row in among(tables.numbered(TRANSACTIONS), "live"):
        if row["subcategory_key"] in spending and shares.get(row["id"]) != 100:
            note(TRANSACTIONS, at, "id", "it has no live row in transaction_beneficiaries" if row["id"] not in shares else "its shares in transaction_beneficiaries do not come to 100", False)
