"""Step 5, Prune: remove from the sheet the transactions, their beneficiary rows and the rates dated
before the cut-off. This is the only step that removes anything, and it removes only from the sheet.

It runs whenever the sheet still holds rows before its cut-off: straight after step 4 moved it, or on a
later run if an earlier prune did not finish. Before asking, it reads the three tabs again and finds
each row it expects to go in PostgreSQL with the same updated_at and the same values in every column;
one row that is not there, or differs, stops the step with nothing removed. The values matter because a
cell changed by hand in the sheet keeps its row's updated_at: Pull never sees it, so PostgreSQL would
keep the old value and the prune would destroy the new one. The sheet's server is sent what PostgreSQL
holds and checks it against the rows it has at that moment, and that no balance would change
(prune_before in api/window-core.gs). Afterwards every account's sheet balance, now from its checkpoint,
is compared with PostgreSQL's from the whole history.
"""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Any

from py_logging import get_logger

import database.store as store
from core.window import day_text
from database.tables import PRUNED, RATES, SPLITS, TABLES, TRANSACTIONS
from sheets.rows import Row, live, parse_tab
from sync.checkpoint import StepFailure
from sync.pull import count_text
from sync.verify import VerifyFailure, _stamp, compare_balances

logger = get_logger(__name__)


# A plain number (a share) is compared to this many places: PROOF_NUMBER_DECIMALS on the server.
_NUMBER_PLACES = Decimal("0.000001")


def proof_text(value: Any, kind: str) -> str:
    """A value as the text the sheet's server compares its own cell by (proofText_ in
    api/window-core.gs): nothing is "", money has two places, a rate eight, a day is yyyy-MM-dd, a
    local date-time yyyy-MM-ddTHH:mm:ss, an id is lowercase, text is as it is."""
    if value is None or (isinstance(value, str) and value.strip() == ""):
        return ""
    if kind == "money":
        return f"{value:.2f}"
    if kind == "rate":
        return f"{value:.8f}"
    if kind == "number":
        rounded = value.quantize(_NUMBER_PLACES)
        return "0" if rounded == 0 else format(rounded.normalize(), "f")
    if kind == "date":
        return value.isoformat()
    if kind == "wall":
        return value.strftime("%Y-%m-%dT%H:%M:%S")
    if kind == "uuid":
        return str(value).strip().lower()
    return str(value)


def proof_values(table: str, row: Row) -> dict[str, str]:
    """A row's own columns (not the sync columns) as the texts it is compared by."""
    return {column: proof_text(row[column], kind) for column, kind in TABLES[table].items()}


def candidates(tables: dict[str, list[Row]], cutoff: date) -> dict[str, list[Row]]:
    """The rows a prune to `cutoff` removes, deleted ones included: the same rule as pruneCandidates_ on
    the server. A beneficiary row whose transaction is not in the sheet at all goes too: an earlier
    prune removed the transaction and stopped before it. For each currency the latest rate on or before
    the cut-off stays, so the first days of the window still find a rate."""
    old = [row for row in tables[TRANSACTIONS] if row["occurred_at"] is not None and row["occurred_at"].date() < cutoff]
    gone = {row["id"] for row in old}
    present = {row["id"] for row in tables[TRANSACTIONS]}
    keep_from: dict[str, date] = {}
    for row in live(tables[RATES]):
        day, code = row["rate_on"], (row["currency_code"] or "").strip()
        if day is None or day > cutoff or row["rate"] is None or row["rate"] <= 0:
            continue
        if code not in keep_from or day > keep_from[code]:
            keep_from[code] = day
    rates = [row for row in tables[RATES] if row["rate_on"] is not None and (row["currency_code"] or "").strip() in keep_from and row["rate_on"] < keep_from[(row["currency_code"] or "").strip()]]
    return {TRANSACTIONS: old, SPLITS: [row for row in tables[SPLITS] if row["transaction_id"] in gone or row["transaction_id"] not in present], RATES: rates}


def prune(conn: Any, sheet: Any, backend: Any, cutoff: date | None) -> str:
    """Returns the sentence for the step. `cutoff` is the sheet's cut-off after step 4."""
    if cutoff is None:
        return "Nothing to remove"
    grids = sheet.read_tabs(list(PRUNED))
    leaving = candidates({table: parse_tab(table, grids.get(table, []), sheet.timezone) for table in PRUNED}, cutoff)
    if not any(leaving.values()):
        logger.info(f"prune: removed=0 cutoff={cutoff.isoformat()}")
        return "Nothing to remove"

    proven: dict[str, dict[str, tuple[datetime, dict[str, str]]]] = {}
    try:
        with conn.cursor() as cursor:
            held = {table: store.rows_by_id(cursor, table, [row["id"] for row in rows]) for table, rows in leaving.items()}
    finally:
        conn.rollback()
    for table, rows in leaving.items():
        proven[table] = {}
        for row in rows:
            kept = held[table].get(row["id"])
            if kept is None or kept["updated_at"] != row["updated_at"]:
                logger.error(f"prune: passed=false table={table} id={row['id']} differs=updated_at removed=0")
                raise VerifyFailure(table, row["id"], "updated_at", _stamp(row["updated_at"]), _stamp(None if kept is None else kept["updated_at"]))
            in_postgres, in_sheet = proof_values(table, kept), proof_values(table, row)
            differing = [column for column in in_sheet if in_sheet[column] != in_postgres[column]]
            if differing:
                # The table, the id and the columns; never what either side holds.
                logger.error(f"prune: passed=false table={table} id={row['id']} differs={','.join(differing)} removed=0")
                raise StepFailure(
                    f"The row {row['id']} of the {table} tab is not the same in the sheet and in Postgres ({', '.join(differing)}), so nothing was removed. "
                    "It was probably changed by hand in the sheet: set its updated_at to the time now, then sync again."
                )
            proven[table][row["id"]] = (kept["updated_at"], in_postgres)

    removed = backend.prune_before(cutoff, proven)

    try:
        with conn.cursor() as cursor:
            expected, names = store.balances(cursor), store.account_names(cursor)
    finally:
        conn.rollback()
    compare_balances(backend.check_balances(), expected, names)
    logger.info(f"prune: cutoff={cutoff.isoformat()} transactions={removed.get(TRANSACTIONS, 0)} beneficiary_rows={removed.get(SPLITS, 0)} rates={removed.get(RATES, 0)}")
    parts = [count_text(removed[key], one, many) for key, one, many in (("live_transactions", "transaction", "transactions"), (RATES, "rate", "rates")) if removed.get(key, 0) > 0]
    if not parts:
        return f"Deleted rows before {day_text(cutoff)} cleared from the sheet"
    return f"{' and '.join(parts)} before {day_text(cutoff)} removed from the sheet"
