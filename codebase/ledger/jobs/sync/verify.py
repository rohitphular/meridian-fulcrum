"""Step 2, Verify: PostgreSQL holds what the sheet holds. The first difference stops the run."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Any

from py_logging import get_logger

import database.store as store
from database.tables import ACCOUNTS, CHECKPOINTS, RATES, SPLITS, TABLES, TRANSACTIONS
from sheets.rows import Row, live
from sync.pull import count_text

logger = get_logger(__name__)

_MISSING = "missing"


class VerifyFailure(Exception):
    """One difference between the sheet and PostgreSQL: the table, the id, what differs and both values."""

    def __init__(self, table: str, row_id: str, what: str, sheet_value: Any, postgres_value: Any, name: str = "") -> None:
        self.table, self.row_id, self.what = table, row_id, what
        self.sheet_value, self.postgres_value = sheet_value, postgres_value
        subject = table if row_id == "" else f"{table} {row_id}"
        if name:
            subject = f"{name} ({subject})"
        self.name = name
        super().__init__(f"{subject}: {what} is {sheet_value} in the sheet and {postgres_value} in Postgres")


def _stamp(value: Any) -> str:
    return _MISSING if value is None else value.isoformat(timespec="milliseconds")


def sheet_cutoff(checkpoints: list[Row]) -> date | None:
    """The current cut-off: the date the sheet's checkpoints carry. None until a sync has written some."""
    days = [row["checkpoint_on"] for row in live(checkpoints) if row["checkpoint_on"] is not None]
    return max(days) if days else None


def window_rows(tables: dict[str, list[Row]], cutoff: date | None) -> dict[str, int]:
    """The sheet's side of store.window_counts: rows that are not deleted, per table (of the splits, those of
    a transaction that is not), with the pruned tabs counted from the cut-off on."""
    counts = {table: len(live(rows)) for table, rows in tables.items() if table != CHECKPOINTS}
    kept = {row["id"] for row in live(tables[TRANSACTIONS])}
    splits = [row["transaction_id"] for row in live(tables[SPLITS]) if row["transaction_id"] in kept]
    counts[SPLITS] = len(splits)
    if cutoff is None:
        return counts
    inside = {row["id"] for row in tables[TRANSACTIONS] if row["occurred_at"] is not None and row["occurred_at"].date() >= cutoff}
    counts[TRANSACTIONS] = sum(1 for row in live(tables[TRANSACTIONS]) if row["id"] in inside)
    counts[SPLITS] = sum(1 for transaction in splits if transaction in inside)
    counts[RATES] = sum(1 for row in live(tables[RATES]) if row["rate_on"] is not None and row["rate_on"] >= cutoff)
    return counts


def compare_balances(sheet_balances: dict[str, Decimal], balances: dict[str, Decimal], names: dict[str, str] | None = None) -> None:
    """Raise VerifyFailure for the first account whose two balances differ, or that only one side has.
    `names` lets the failure say which account by its name as well as its id."""
    for account in sorted(set(sheet_balances) | set(balances)):
        in_sheet, in_postgres = sheet_balances.get(account), balances.get(account)
        if in_sheet is None or in_postgres is None or in_sheet != in_postgres:
            raise VerifyFailure(
                ACCOUNTS, account, "the balance", _MISSING if in_sheet is None else f"{in_sheet:.2f}", _MISSING if in_postgres is None else f"{in_postgres:.2f}", (names or {}).get(account, "")
            )


def verify(conn: Any, tables: dict[str, list[Row]], sheet_balances: dict[str, Decimal]) -> str:
    """Raise VerifyFailure at the first difference; otherwise return the sentence for the step.

    1. Every row in the sheet, of every table, is in PostgreSQL with the same updated_at.
    2. Per table, the rows that are not deleted number the same. Once older history has been pruned
       the sheet holds less than PostgreSQL, so transactions, their beneficiary rows and rates are
       counted from the cut-off on, on both sides.
    3. Per account, the balance PostgreSQL computes from the whole history equals the one the sheet
       computes (from its checkpoint, once it has one).
    """
    cutoff = sheet_cutoff(tables[CHECKPOINTS])
    # Transactions first: they are what the step is named for, and what a prune relies on.
    order = [TRANSACTIONS] + [table for table in TABLES if table != TRANSACTIONS]
    try:
        with conn.cursor() as cursor:
            stamps = {table: store.row_stamps(cursor, table, [row["id"] for row in tables[table]]) for table in order}
            counts = store.window_counts(cursor, cutoff)
            balances = store.balances(cursor)
            names = store.account_names(cursor)
    finally:
        conn.rollback()

    try:
        for table in order:
            for row in tables[table]:
                if stamps[table].get(row["id"]) != row["updated_at"]:
                    raise VerifyFailure(table, row["id"], "updated_at", _stamp(row["updated_at"]), _stamp(stamps[table].get(row["id"])))
        in_sheet = window_rows(tables, cutoff)
        for table in TABLES:
            if table != CHECKPOINTS and counts[table] != in_sheet[table]:
                raise VerifyFailure(table, "", "the number of rows", in_sheet[table], counts[table])
        compare_balances(sheet_balances, balances, names)
    except VerifyFailure as failure:
        # The table, the id and what differs; never the two values, which may be amounts.
        logger.error(f"verify: passed=false table={failure.table} id={failure.row_id or '-'} differs={failure.what.replace(' ', '_')}")
        raise
    logger.info(f"verify: passed=true transactions={len(tables[TRANSACTIONS])} accounts={len(balances)} cutoff={cutoff.isoformat() if cutoff else '-'}")
    present = count_text(len(tables[TRANSACTIONS]), "sheet transaction", "sheet transactions")
    return f"{present} all present in Postgres; row counts and {count_text(len(balances), 'account balance', 'account balances')} agree"
