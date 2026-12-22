"""PostgreSQL: upsert by id, the sync cursors, and the queries the steps and the local API ask.

Every function takes an open cursor and never commits: the caller owns the transaction, so a pull is
all or nothing. Table and column names come only from database.tables, never from a request.
"""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any

from psycopg2 import sql
from psycopg2.extras import execute_values

from database.tables import ACCOUNTS, PAYEE_REFERENCES, SPLITS, TABLES, TRANSACTIONS, columns

Row = dict[str, Any]


def _insert(cursor: Any, table: str, rows: list[Row]) -> None:
    names = list(columns(table))
    statement = sql.SQL("INSERT INTO {table} ({names}) VALUES %s ON CONFLICT (id) DO UPDATE SET {updates}").format(
        table=sql.Identifier(table),
        names=sql.SQL(", ").join(map(sql.Identifier, names)),
        updates=sql.SQL(", ").join(sql.SQL("{0} = EXCLUDED.{0}").format(sql.Identifier(name)) for name in names if name != "id"),
    )
    execute_values(cursor, statement, [tuple(row[name] for name in names) for row in rows])


def upsert(cursor: Any, table: str, rows: list[Row]) -> None:
    """Insert or update by id. A row with deleted_at is written too; nothing is deleted.

    Deleted rows go first: a row that replaces a removed one may carry the same key, and the unique
    indexes cover only rows that are not deleted.
    """
    for batch in ([row for row in rows if row["deleted_at"] is not None], [row for row in rows if row["deleted_at"] is None]):
        if batch:
            _insert(cursor, table, batch)


def replace_splits(cursor: Any, transaction_ids: list[str], rows: list[Row]) -> None:
    """The beneficiary rows of the given transactions, replaced as a set by the sheet's."""
    if not transaction_ids:
        return
    cursor.execute(sql.SQL("DELETE FROM {} WHERE transaction_id = ANY(%s::uuid[])").format(sql.Identifier(SPLITS)), (transaction_ids,))
    upsert(cursor, SPLITS, rows)


def repoint_payees(cursor: Any, merges: dict[str, str]) -> int:
    """Every row that still names a merged payee names the payee it was merged into. Returns rows changed."""
    moved = 0
    for table in PAYEE_REFERENCES:
        for merged, kept in merges.items():
            cursor.execute(sql.SQL("UPDATE {} SET payee_id = %s::uuid WHERE payee_id = %s::uuid").format(sql.Identifier(table)), (kept, merged))
            moved += cursor.rowcount
    return moved


def cursors(cursor: Any) -> dict[str, datetime | None]:
    """last_pulled_at per table; None for a table that has never been pulled."""
    cursor.execute("SELECT table_name, last_pulled_at FROM sync_state")
    known = dict(cursor.fetchall())
    return {table: known.get(table) for table in TABLES}


def record_pull(cursor: Any, table: str, last_pulled_at: datetime | None, rows_moved: int) -> None:
    cursor.execute(
        """INSERT INTO sync_state (table_name, last_pulled_at, last_run_at, rows_moved) VALUES (%s, %s, now(), %s)
           ON CONFLICT (table_name) DO UPDATE SET last_pulled_at = EXCLUDED.last_pulled_at, last_run_at = EXCLUDED.last_run_at, rows_moved = EXCLUDED.rows_moved""",
        (table, last_pulled_at, rows_moved),
    )


def sync_state(cursor: Any) -> dict[str, dict[str, Any]]:
    cursor.execute("SELECT table_name, last_pulled_at, last_run_at, rows_moved FROM sync_state")
    return {name: {"last_pulled_at": pulled, "last_run_at": ran, "rows_moved": moved} for name, pulled, ran, moved in cursor.fetchall()}


def row_counts(cursor: Any, live_only: bool = False) -> dict[str, int]:
    counts = {}
    for table in TABLES:
        cursor.execute(sql.SQL("SELECT count(*) FROM {}" + (" WHERE deleted_at IS NULL" if live_only else "")).format(sql.Identifier(table)))
        counts[table] = cursor.fetchone()[0]
    return counts


def transaction_stamps(cursor: Any, ids: list[str]) -> dict[str, datetime]:
    """updated_at of each of the given transactions that PostgreSQL has."""
    if not ids:
        return {}
    cursor.execute(sql.SQL("SELECT id::text, updated_at FROM {} WHERE id = ANY(%s::uuid[])").format(sql.Identifier(TRANSACTIONS)), (ids,))
    return dict(cursor.fetchall())


def balances(cursor: Any) -> dict[str, Decimal]:
    """opening_balance + received − sent over transactions that are not deleted, for every account that is not deleted."""
    cursor.execute(
        sql.SQL(
            """SELECT a.id::text,
                      COALESCE(a.opening_balance, 0)
                      + COALESCE((SELECT sum(t.to_amount) FROM {transactions} t WHERE t.to_account_id = a.id AND t.deleted_at IS NULL), 0)
                      - COALESCE((SELECT sum(t.from_amount) FROM {transactions} t WHERE t.from_account_id = a.id AND t.deleted_at IS NULL), 0)
               FROM {accounts} a WHERE a.deleted_at IS NULL"""
        ).format(transactions=sql.Identifier(TRANSACTIONS), accounts=sql.Identifier(ACCOUNTS))
    )
    return dict(cursor.fetchall())


def months(cursor: Any) -> list[str]:
    """The months (yyyy-MM, newest first) that have a transaction that is not deleted."""
    cursor.execute(sql.SQL("SELECT DISTINCT to_char(occurred_at, 'YYYY-MM') FROM {} WHERE deleted_at IS NULL AND occurred_at IS NOT NULL ORDER BY 1 DESC").format(sql.Identifier(TRANSACTIONS)))
    return [month for (month,) in cursor.fetchall()]
