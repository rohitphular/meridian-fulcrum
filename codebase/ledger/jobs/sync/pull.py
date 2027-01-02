"""Step 1, Pull: copy the rows that changed in the sheet into PostgreSQL, all tables in one transaction."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from py_logging import get_logger

import database.store as store
from database.tables import PAYEES, SPLITS, TABLES, TRANSACTIONS
from sheets.check import check_rows, stop_if_refused
from sheets.rows import Row, Tables, parse_tab

logger = get_logger(__name__)


def count_text(count: int, one: str, many: str) -> str:
    return f"{count:,} {one if count == 1 else many}"


def payee_merges(payees: list[Row]) -> dict[str, str]:
    """{merged payee: the payee it ends up as}, following a chain of merges to its end."""
    direct = {row["id"]: row["merged_into_id"] for row in payees if row["merged_into_id"] is not None}
    merges = {}
    for merged in direct:
        kept, seen = direct[merged], {merged}
        while kept in direct and kept not in seen:
            seen.add(kept)
            kept = direct[kept]
        if kept not in seen:
            merges[merged] = kept
    return merges


def latest(rows: list[Row], cursor: datetime | None) -> datetime | None:
    """The latest updated_at seen in a tab, never earlier than the cursor it had."""
    stamps = [row["updated_at"] for row in rows] + ([] if cursor is None else [cursor])
    return max(stamps) if stamps else None


def changed(cursor: Any, table: str, rows: list[Row]) -> list[Row]:
    """The rows of a tab that PostgreSQL does not hold as they are now: the ones it has never seen and
    the ones whose updated_at is not the one it has.

    The newest updated_at seen is not trusted to say what is new. One stamp typed by hand ahead of the
    clock (a local time written as UTC, say) would put every later write behind it, and none of them
    would ever be copied."""
    stamps = store.row_stamps(cursor, table, [row["id"] for row in rows])
    return [row for row in rows if stamps.get(row["id"]) != row["updated_at"]]


def waiting(cursor: Any, tables: dict[str, list[Row]]) -> dict[str, int]:
    """Per table, the rows in the sheet that the next pull will copy."""
    return {table: len(changed(cursor, table, tables[table])) for table in TABLES}


def pull(conn: Any, tables: dict[str, list[Row]]) -> dict[str, int]:
    """Upsert by id every row PostgreSQL does not hold as the sheet has it, in dependency order.
    Returns rows moved per table.

    One database transaction: any failure rolls everything back and leaves the cursors where they
    were, so the next run starts from the same place.
    """
    moved: dict[str, int] = {}
    try:
        with conn.cursor() as cursor:
            cursors = store.cursors(cursor)
            changed_transactions: list[str] = []
            for table in TABLES:
                differing = changed(cursor, table, tables[table])
                if table == SPLITS:
                    # A changed transaction's split is replaced as a set, whichever of its rows changed
                    # (replace_splits leaves alone a transaction the sheet has no beneficiary rows for).
                    ids = set(changed_transactions)
                    store.replace_splits(cursor, changed_transactions, [row for row in tables[table] if row["transaction_id"] in ids])
                    store.upsert(cursor, table, [row for row in differing if row["transaction_id"] not in ids])
                else:
                    store.upsert(cursor, table, differing)
                if table == TRANSACTIONS:
                    changed_transactions = [row["id"] for row in differing]
                moved[table] = len(differing)
            # Older transactions that only PostgreSQL holds still name a merged payee.
            repointed = store.repoint_payees(cursor, payee_merges(tables[PAYEES]))
            for table in TABLES:
                store.record_pull(cursor, table, latest(tables[table], cursors[table]), moved[table])
                store.record_positions(cursor, table, [row["id"] for row in tables[table]])
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    logger.info(f"pull: rows_moved={sum(moved.values())} transactions={moved[TRANSACTIONS]} tables_changed={sum(1 for count in moved.values() if count > 0)} payee_rows_repointed={repointed}")
    return moved


def pull_table(conn: Any, sheet: Any, table: str) -> list[Row]:
    """Read one tab again and copy what changed in it since its last pull, as its own transaction.

    For the tabs this job has just asked the sheet's server to write (rates, checkpoints): the rows are
    stamped by the sheet, so PostgreSQL takes them from there like any other row. Returns the tab's rows.
    """
    rows = parse_tab(table, sheet.read_tabs([table]).get(table, []), sheet.timezone)
    stop_if_refused(check_rows(table, list(Tables({table: rows}).numbered(table))))
    try:
        with conn.cursor() as cursor:
            cursor_at = store.cursors(cursor)[table]
            differing = changed(cursor, table, rows)
            store.upsert(cursor, table, differing)
            store.record_pull(cursor, table, latest(rows, cursor_at), len(differing))
            store.record_positions(cursor, table, [row["id"] for row in rows])
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    logger.info(f"pull_table: table={table} rows_moved={len(differing)}")
    return rows


def pull_text(moved: dict[str, int]) -> str:
    total = sum(moved.values())
    if total == 0:
        return "Nothing new to copy"
    return f"{count_text(total, 'changed row', 'changed rows')} copied to Postgres ({count_text(moved[TRANSACTIONS], 'transaction', 'transactions')})"
