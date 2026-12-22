"""PostgreSQL: upsert by id, the sync cursors, and the queries the steps and the local API ask.

Every function takes an open cursor and never commits: the caller owns the transaction, so a pull is
all or nothing. Table and column names come only from database.tables, never from a request.
"""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Any

from psycopg2 import sql
from psycopg2.extras import Json, execute_values

from database.tables import ACCOUNTS, CHECKPOINTS, PAYEE_REFERENCES, RATES, SPLITS, TABLES, TRANSACTIONS, columns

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
    """The beneficiary rows of the given transactions, replaced as a set by the sheet's.

    Only a transaction the sheet has beneficiary rows for is replaced. The sheet never removes a
    beneficiary row while its transaction stays (a split that changes is marked deleted, not removed),
    so a transaction with none there has none to replace, and what PostgreSQL holds for it is kept.
    """
    transaction_ids = sorted({row["transaction_id"] for row in rows} & set(transaction_ids))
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


def row_stamps(cursor: Any, table: str, ids: list[str]) -> dict[str, datetime]:
    """updated_at of each of the given rows of a table that PostgreSQL has."""
    if not ids:
        return {}
    cursor.execute(sql.SQL("SELECT id::text, updated_at FROM {} WHERE id = ANY(%s::uuid[])").format(sql.Identifier(table)), (ids,))
    return dict(cursor.fetchall())


def rows_by_id(cursor: Any, table: str, ids: list[str]) -> dict[str, Row]:
    """The given rows of a table as PostgreSQL holds them, every column, by id."""
    if not ids:
        return {}
    names = list(columns(table))
    cursor.execute(
        sql.SQL("SELECT id::text, {names} FROM {table} WHERE id = ANY(%s::uuid[])").format(
            names=sql.SQL(", ").join(sql.SQL("{}::text").format(sql.Identifier(name)) if columns(table)[name] == "uuid" else sql.Identifier(name) for name in names), table=sql.Identifier(table)
        ),
        (ids,),
    )
    return {found[0]: dict(zip(names, found[1:], strict=True)) for found in cursor.fetchall()}


def transaction_stamps(cursor: Any, ids: list[str]) -> dict[str, datetime]:
    """updated_at of each of the given transactions that PostgreSQL has."""
    return row_stamps(cursor, TRANSACTIONS, ids)


def window_counts(cursor: Any, cutoff: date | None) -> dict[str, int]:
    """Rows that are not deleted, per table, counting only what the sheet still holds of the pruned tables:
    transactions on or after the cut-off, the beneficiary rows of those, and rates on or after it.
    With no cut-off nothing has left the sheet and every row counts. Checkpoints are not counted: the
    sheet keeps one per account and PostgreSQL keeps them all."""
    counts = row_counts(cursor, live_only=True)
    del counts[CHECKPOINTS]
    if cutoff is None:
        return counts
    cursor.execute(sql.SQL("SELECT count(*) FROM {} WHERE deleted_at IS NULL AND occurred_at >= %s").format(sql.Identifier(TRANSACTIONS)), (cutoff,))
    counts[TRANSACTIONS] = cursor.fetchone()[0]
    cursor.execute(
        sql.SQL("SELECT count(*) FROM {splits} s JOIN {transactions} t ON t.id = s.transaction_id WHERE s.deleted_at IS NULL AND t.occurred_at >= %s").format(
            splits=sql.Identifier(SPLITS), transactions=sql.Identifier(TRANSACTIONS)
        ),
        (cutoff,),
    )
    counts[SPLITS] = cursor.fetchone()[0]
    cursor.execute(sql.SQL("SELECT count(*) FROM {} WHERE deleted_at IS NULL AND rate_on >= %s").format(sql.Identifier(RATES)), (cutoff,))
    counts[RATES] = cursor.fetchone()[0]
    return counts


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


def checkpoint_balances(cursor: Any, cutoff: date, keep: list[str]) -> dict[str, Decimal]:
    """Each account's balance at the start of `cutoff`, from the full history: opening_balance + received
    − sent over transactions before that day that are not deleted.

    Only accounts with history before the cut-off get one: tracked from before it (or from an unknown
    day), or named by a transaction before it. An account opened later keeps using its opening balance.
    `keep` are accounts that already have a checkpoint in the sheet: they always get the next one.
    """
    cursor.execute(
        sql.SQL(
            """SELECT a.id::text,
                      COALESCE(a.opening_balance, 0)
                      + COALESCE((SELECT sum(t.to_amount) FROM {transactions} t WHERE t.to_account_id = a.id AND t.deleted_at IS NULL AND t.occurred_at < %(cutoff)s), 0)
                      - COALESCE((SELECT sum(t.from_amount) FROM {transactions} t WHERE t.from_account_id = a.id AND t.deleted_at IS NULL AND t.occurred_at < %(cutoff)s), 0)
               FROM {accounts} a
               WHERE a.deleted_at IS NULL
                 AND (a.tracking_from IS NULL OR a.tracking_from < %(cutoff)s OR a.id = ANY(%(keep)s::uuid[])
                      OR EXISTS (SELECT 1 FROM {transactions} t WHERE t.deleted_at IS NULL AND t.occurred_at < %(cutoff)s AND (t.to_account_id = a.id OR t.from_account_id = a.id)))
               ORDER BY a.created_at, a.id"""
        ).format(transactions=sql.Identifier(TRANSACTIONS), accounts=sql.Identifier(ACCOUNTS)),
        {"cutoff": cutoff, "keep": keep},
    )
    return dict(cursor.fetchall())


def checkpoint_cutoff(cursor: Any) -> date | None:
    """The latest cut-off any checkpoint PostgreSQL holds was written at: where the sheet's window starts."""
    cursor.execute(sql.SQL("SELECT max(checkpoint_on) FROM {} WHERE deleted_at IS NULL").format(sql.Identifier(CHECKPOINTS)))
    return cursor.fetchone()[0]


def rate_days(cursor: Any) -> set[date]:
    """Every day that has a rate row, deleted or not: a day is written once."""
    cursor.execute(sql.SQL("SELECT DISTINCT rate_on FROM {} WHERE rate_on IS NOT NULL").format(sql.Identifier(RATES)))
    return {day for (day,) in cursor.fetchall()}


def first_day_needing_rates(cursor: Any) -> date | None:
    """The earliest day anything is dated: the first rate, transaction or account start. None when there is nothing."""
    cursor.execute(
        sql.SQL(
            """SELECT min(day) FROM (
                   SELECT min(rate_on) AS day FROM {rates} WHERE deleted_at IS NULL
                   UNION ALL SELECT min(occurred_at)::date FROM {transactions} WHERE deleted_at IS NULL
                   UNION ALL SELECT min(tracking_from)::date FROM {accounts} WHERE deleted_at IS NULL
               ) days"""
        ).format(rates=sql.Identifier(RATES), transactions=sql.Identifier(TRANSACTIONS), accounts=sql.Identifier(ACCOUNTS))
    )
    return cursor.fetchone()[0]


def rate_currencies(cursor: Any) -> list[str]:
    """The currencies a day's rate set must cover: every active one except gold, which is the base."""
    cursor.execute("SELECT currency_code FROM currencies WHERE deleted_at IS NULL AND is_active IS TRUE AND currency_code IS NOT NULL AND currency_code <> 'XAU' ORDER BY created_at, currency_code")
    return [code for (code,) in cursor.fetchall()]


def setting(cursor: Any, key: str) -> str | None:
    cursor.execute("SELECT value FROM settings WHERE key = %s AND deleted_at IS NULL", (key,))
    found = cursor.fetchone()
    return None if found is None or found[0] is None or found[0].strip() == "" else found[0].strip()


def record_check(cursor: Any, key: str, passed: bool, detail: str) -> None:
    """The outcome of a check, replacing the one before it."""
    cursor.execute(
        """INSERT INTO sync_checks (check_key, passed, detail, checked_at) VALUES (%s, %s, %s, now())
           ON CONFLICT (check_key) DO UPDATE SET passed = EXCLUDED.passed, detail = EXCLUDED.detail, checked_at = EXCLUDED.checked_at""",
        (key, passed, detail),
    )


def last_check(cursor: Any, key: str) -> dict[str, Any] | None:
    cursor.execute("SELECT passed, detail, checked_at FROM sync_checks WHERE check_key = %s", (key,))
    found = cursor.fetchone()
    return None if found is None else {"passed": found[0], "detail": found[1], "checked_at": found[2]}


def account_names(cursor: Any) -> dict[str, str]:
    cursor.execute(sql.SQL("SELECT id::text, name FROM {} WHERE name IS NOT NULL").format(sql.Identifier(ACCOUNTS)))
    return dict(cursor.fetchall())


def replace_reports(cursor: Any, generated_at: datetime, rows: list[tuple[str, str, dict[str, Any]]]) -> None:
    """The reports table becomes exactly `rows` (report_key, period, payload), all stamped `generated_at`:
    a row for a period that is no longer reported is removed, the rest are replaced."""
    cursor.execute("DELETE FROM reports")
    if rows:
        execute_values(cursor, "INSERT INTO reports (report_key, period, generated_at, payload) VALUES %s", [(key, period, generated_at, Json(payload)) for key, period, payload in rows])


def reports(cursor: Any) -> list[tuple[str, str, datetime, dict[str, Any]]]:
    """Every report row: report_key, period, generated_at, payload."""
    cursor.execute("SELECT report_key, period, generated_at, payload FROM reports ORDER BY report_key, period")
    return list(cursor.fetchall())


def recurring_uses(cursor: Any) -> list[tuple[str, int]]:
    """Each recurring transaction that a transaction that is not deleted names, with how many do."""
    cursor.execute(sql.SQL("SELECT recurring_id::text, count(*) FROM {} WHERE deleted_at IS NULL AND recurring_id IS NOT NULL GROUP BY 1 ORDER BY 1").format(sql.Identifier(TRANSACTIONS)))
    return [(recurring, int(used)) for recurring, used in cursor.fetchall()]


def _restore_order(table: str) -> sql.Composable:
    """The order rows go back into a tab: as they were made. Rows made in the same instant (a seeded
    list, or the checkpoints of one sync, go down in one write) follow their sort_order when the table
    has one, then their first column: PostgreSQL has no record of where a row sat in the sheet.
    Checkpoints are written account by account in the order the accounts were made."""
    if table == CHECKPOINTS:
        return sql.SQL("t.created_at, (SELECT a.created_at FROM {} a WHERE a.id = t.account_id), t.account_id, t.id").format(sql.Identifier(ACCOUNTS))
    own = list(TABLES[table])
    keys = ["created_at", *(["sort_order"] if "sort_order" in own else []), own[0], "id"]
    return sql.SQL(", ").join(sql.SQL("t.{}").format(sql.Identifier(key)) for key in keys)


def window_rows(cursor: Any, table: str, cutoff: date | None) -> list[Row]:
    """The rows of a table that the sheet holds between syncs, every column, deleted rows included, in
    the order they go back (sync/restore.py). This is the other side of Prune:

        transactions               dated on or after the cut-off (or with no date)
        transaction_beneficiaries  the rows of those transactions
        exchange_rates             from each currency's latest usable rate on or before the cut-off on
        account_checkpoints        the newest row per account at the cut-off; none without a cut-off
        every other table          every row

    With no cut-off nothing has ever left the sheet and every row counts."""
    names = list(columns(table))
    kinds = columns(table)
    selected = sql.SQL(", ").join(sql.SQL("t.{}::text").format(sql.Identifier(name)) if kinds[name] == "uuid" else sql.SQL("t.{}").format(sql.Identifier(name)) for name in names)
    where, parameters = sql.SQL("TRUE"), {"cutoff": cutoff}
    if table == CHECKPOINTS:
        where = sql.SQL(
            "t.deleted_at IS NULL AND t.checkpoint_on = %(cutoff)s AND NOT EXISTS (SELECT 1 FROM {table} n WHERE n.deleted_at IS NULL AND n.account_id = t.account_id"
            " AND n.checkpoint_on = t.checkpoint_on AND (n.created_at, n.id) > (t.created_at, t.id))"
        ).format(table=sql.Identifier(CHECKPOINTS))
    elif cutoff is not None and table == TRANSACTIONS:
        where = sql.SQL("t.occurred_at IS NULL OR t.occurred_at >= %(cutoff)s")
    elif cutoff is not None and table == SPLITS:
        where = sql.SQL("EXISTS (SELECT 1 FROM {} x WHERE x.id = t.transaction_id AND (x.occurred_at IS NULL OR x.occurred_at >= %(cutoff)s))").format(sql.Identifier(TRANSACTIONS))
    elif cutoff is not None and table == RATES:
        where = sql.SQL(
            "t.rate_on IS NULL OR t.rate_on >= COALESCE((SELECT max(k.rate_on) FROM {} k WHERE k.deleted_at IS NULL AND k.currency_code = t.currency_code"
            " AND k.rate_on <= %(cutoff)s AND k.rate > 0), '-infinity'::date)"
        ).format(sql.Identifier(RATES))
    elif table == SPLITS:
        where = sql.SQL("EXISTS (SELECT 1 FROM {} x WHERE x.id = t.transaction_id)").format(sql.Identifier(TRANSACTIONS))
    cursor.execute(
        sql.SQL("SELECT {selected} FROM {table} t WHERE {where} ORDER BY {order}").format(selected=selected, table=sql.Identifier(table), where=where, order=_restore_order(table)), parameters
    )
    return [dict(zip(names, found, strict=True)) for found in cursor.fetchall()]
