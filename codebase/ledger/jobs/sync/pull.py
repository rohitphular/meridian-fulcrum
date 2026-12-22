"""Step 1, Pull: copy the rows that changed in the sheet into PostgreSQL, all tables in one transaction."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from py_logging import get_logger

import database.store as store
from database.tables import PAYEES, SPLITS, TABLES, TRANSACTIONS
from sheets.rows import Row, changed_since, parse_tab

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


def waiting(tables: dict[str, list[Row]], cursors: dict[str, datetime | None]) -> dict[str, int]:
    """Per table, the rows changed in the sheet since its last pull."""
    return {table: len(changed_since(tables[table], cursors[table])) for table in TABLES}


def pull(conn: Any, tables: dict[str, list[Row]]) -> dict[str, int]:
    """Upsert every changed row by id, in dependency order. Returns rows moved per table.

    One database transaction: any failure rolls everything back and leaves the cursors where they
    were, so the next run starts from the same place.
    """
    moved: dict[str, int] = {}
    try:
        with conn.cursor() as cursor:
            cursors = store.cursors(cursor)
            changed_transactions: list[str] = []
            for table in TABLES:
                changed = changed_since(tables[table], cursors[table])
                if table == SPLITS:
                    # A changed transaction's split is replaced as a set, whichever of its rows changed
                    # (replace_splits leaves alone a transaction the sheet has no beneficiary rows for).
                    ids = set(changed_transactions)
                    store.replace_splits(cursor, changed_transactions, [row for row in tables[table] if row["transaction_id"] in ids])
                    store.upsert(cursor, table, [row for row in changed if row["transaction_id"] not in ids])
                else:
                    store.upsert(cursor, table, changed)
                if table == TRANSACTIONS:
                    changed_transactions = [row["id"] for row in changed]
                moved[table] = len(changed)
            # Older transactions that only PostgreSQL holds still name a merged payee.
            repointed = store.repoint_payees(cursor, payee_merges(tables[PAYEES]))
            for table in TABLES:
                store.record_pull(cursor, table, latest(tables[table], cursors[table]), moved[table])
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
    try:
        with conn.cursor() as cursor:
            cursor_at = store.cursors(cursor)[table]
            changed = changed_since(rows, cursor_at)
            store.upsert(cursor, table, changed)
            store.record_pull(cursor, table, latest(rows, cursor_at), len(changed))
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    logger.info(f"pull_table: table={table} rows_moved={len(changed)}")
    return rows


def pull_text(moved: dict[str, int]) -> str:
    total = sum(moved.values())
    if total == 0:
        return "Nothing new to copy"
    return f"{count_text(total, 'changed row', 'changed rows')} copied to Postgres ({count_text(moved[TRANSACTIONS], 'transaction', 'transactions')})"
