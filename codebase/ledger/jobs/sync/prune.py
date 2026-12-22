"""Step 5, Prune: remove from the sheet the transactions, their beneficiary rows and the rates dated
before the cut-off. This is the only step that removes anything, and it removes only from the sheet.

It runs whenever the sheet still holds rows before its cut-off: straight after step 4 moved it, or on a
later run if an earlier prune did not finish. Before asking, it reads the three tabs again and finds
each row it expects to go in PostgreSQL with the same updated_at; one row that is not there stops the
step with nothing removed. The sheet's server checks the same proof against the rows it has at that
moment, and that no balance would change (prune_before in api/window-core.gs). Afterwards every
account's sheet balance, now from its checkpoint, is compared with PostgreSQL's from the whole history.
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Any

from py_logging import get_logger

import database.store as store
from core.window import day_text
from database.tables import PRUNED, RATES, SPLITS, TRANSACTIONS
from sheets.rows import Row, live, parse_tab
from sync.pull import count_text
from sync.verify import VerifyFailure, _stamp, compare_balances

logger = get_logger(__name__)


def candidates(tables: dict[str, list[Row]], cutoff: date) -> dict[str, list[Row]]:
    """The rows a prune to `cutoff` removes, deleted ones included: the same rule as pruneCandidates_ on
    the server. For each currency the latest rate on or before the cut-off stays, so the first days of
    the window still find a rate."""
    old = [row for row in tables[TRANSACTIONS] if row["occurred_at"] is not None and row["occurred_at"].date() < cutoff]
    gone = {row["id"] for row in old}
    keep_from: dict[str, date] = {}
    for row in live(tables[RATES]):
        day, code = row["rate_on"], (row["currency_code"] or "").strip()
        if day is None or day > cutoff or row["rate"] is None or row["rate"] <= 0:
            continue
        if code not in keep_from or day > keep_from[code]:
            keep_from[code] = day
    rates = [row for row in tables[RATES] if row["rate_on"] is not None and (row["currency_code"] or "").strip() in keep_from and row["rate_on"] < keep_from[(row["currency_code"] or "").strip()]]
    return {SPLITS: [row for row in tables[SPLITS] if row["transaction_id"] in gone], TRANSACTIONS: old, RATES: rates}


def prune(conn: Any, sheet: Any, backend: Any, cutoff: date | None) -> str:
    """Returns the sentence for the step. `cutoff` is the sheet's cut-off after step 4."""
    if cutoff is None:
        return "Nothing to remove"
    grids = sheet.read_tabs(list(PRUNED))
    leaving = candidates({table: parse_tab(table, grids.get(table, []), sheet.timezone) for table in PRUNED}, cutoff)
    if not any(leaving.values()):
        logger.info(f"prune: removed=0 cutoff={cutoff.isoformat()}")
        return "Nothing to remove"

    proven: dict[str, dict[str, datetime]] = {}
    try:
        with conn.cursor() as cursor:
            held = {table: store.row_stamps(cursor, table, [row["id"] for row in rows]) for table, rows in leaving.items()}
    finally:
        conn.rollback()
    for table, rows in leaving.items():
        for row in rows:
            if held[table].get(row["id"]) != row["updated_at"]:
                logger.error(f"prune: passed=false table={table} id={row['id']} differs=updated_at removed=0")
                raise VerifyFailure(table, row["id"], "updated_at", _stamp(row["updated_at"]), _stamp(held[table].get(row["id"])))
        proven[table] = {row["id"]: row["updated_at"] for row in rows}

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
