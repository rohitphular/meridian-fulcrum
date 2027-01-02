"""PostgreSQL: upsert by id, the sync cursors, and the queries the steps and the local API ask.

Every function takes an open cursor and never commits: the caller owns the transaction, so a pull is
all or nothing. Table and column names come only from database.tables, never from a request.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import date, datetime
from decimal import Decimal
from typing import Any

from psycopg2 import sql
from psycopg2.extras import Json, execute_values

from core.window import rate_keep_from
from database.tables import ACCOUNTS, CHECKPOINTS, LIVE_SPLITS, PAYEE_REFERENCES, RATES, SPLITS, TABLES, TRANSACTIONS, columns

Row = dict[str, Any]


def _insert(cursor: Any, table: str, rows: list[Row]) -> None:
    names = list(columns(table))
    statement = sql.SQL("INSERT INTO {table} ({names}) VALUES %s ON CONFLICT (id) DO UPDATE SET {updates}").format(
        table=sql.Identifier(table),
        names=sql.SQL(", ").join(map(sql.Identifier, names)),
        updates=sql.SQL(", ").join(sql.SQL("{0} = EXCLUDED.{0}").format(sql.Identifier(name)) for name in names if name != "id"),
    )
    execute_values(cursor, statement, [tuple(row[name] for name in names) for row in rows])


@contextmanager
def logged(cursor: Any, table: str, where: str, values: tuple[Any, ...]) -> Iterator[None]:
    """What the block does to the rows of `table` that match `where` is written to change_log: each one as it
    was and as it is. A row that is new, or that only got a later updated_at, has no line."""
    cursor.execute("CREATE TEMPORARY TABLE IF NOT EXISTS rows_before (row_id uuid, held jsonb) ON COMMIT DROP")
    cursor.execute("TRUNCATE rows_before")
    target = sql.Identifier(table)
    cursor.execute(sql.SQL("INSERT INTO rows_before SELECT t.id, to_jsonb(t) FROM {} t WHERE " + where).format(target), values)
    yield
    cursor.execute(
        sql.SQL(
            """INSERT INTO change_log (table_name, row_id, action, before, after)
               SELECT {name}, b.row_id, CASE WHEN t.id IS NULL THEN 'delete' ELSE 'update' END, b.held, CASE WHEN t.id IS NULL THEN NULL ELSE to_jsonb(t) END
               FROM rows_before b LEFT JOIN {table} t ON t.id = b.row_id
               WHERE t.id IS NULL OR b.held - 'updated_at' <> to_jsonb(t) - 'updated_at'
               ORDER BY b.row_id"""
        ).format(name=sql.Literal(table), table=target)
    )


def upsert(cursor: Any, table: str, rows: list[Row]) -> None:
    """Insert or update by id. A row with deleted_at is written too; nothing is deleted.

    Deleted rows go first: a row that replaces a removed one may carry the same key, and the unique
    indexes cover only rows that are not deleted.
    """
    if not rows:
        return
    with logged(cursor, table, "t.id = ANY(%s::uuid[])", ([row["id"] for row in rows],)):
        _write(cursor, table, rows)


def _write(cursor: Any, table: str, rows: list[Row]) -> None:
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
    with logged(cursor, SPLITS, "t.transaction_id = ANY(%s::uuid[])", (transaction_ids,)):
        cursor.execute(sql.SQL("DELETE FROM {} WHERE transaction_id = ANY(%s::uuid[])").format(sql.Identifier(SPLITS)), (transaction_ids,))
        _write(cursor, SPLITS, rows)


def repoint_payees(cursor: Any, merges: dict[str, str]) -> int:
    """Every row that still names a merged payee names the payee it was merged into. Returns rows changed."""
    moved = 0
    if not merges:
        return moved
    for table in PAYEE_REFERENCES:
        with logged(cursor, table, "t.payee_id = ANY(%s::uuid[]) AND t.deleted_at IS NULL", (list(merges),)):
            moved += _repoint(cursor, table, merges)
    return moved


def _repoint(cursor: Any, table: str, merges: dict[str, str]) -> int:
    moved = 0
    for merged, kept in merges.items():
        # Only rows that are not deleted, as the sheet's merge does (repointPayee_ in
        # api/payees-core.gs): a deleted row keeps the payee it had on both sides, or a prune's
        # proof would find the two copies differ.
        cursor.execute(sql.SQL("UPDATE {} SET payee_id = %s::uuid WHERE payee_id = %s::uuid AND deleted_at IS NULL").format(sql.Identifier(table)), (kept, merged))
        moved += cursor.rowcount
    return moved


def record_positions(cursor: Any, table: str, ids: list[str]) -> None:
    """Keep where each row of a tab sits, top to bottom, replacing what was kept for the tab. `ids` are
    the tab's rows in the order the sheet holds them."""
    cursor.execute("DELETE FROM sheet_positions WHERE table_name = %s", (table,))
    # An id that is in the tab twice (a row copied by hand) keeps its first place: what to make of
    # such a tab is for Pull and Verify to say, not for this note of the order.
    first = {row_id: position for position, row_id in reversed(list(enumerate(ids)))}
    if first:
        execute_values(cursor, "INSERT INTO sheet_positions (table_name, row_id, position) VALUES %s", [(table, row_id, position) for row_id, position in first.items()], template="(%s, %s::uuid, %s)")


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
    """Rows per table. `live_only`: those not deleted, and of the splits those of a transaction that is not."""
    counts = {}
    for table in TABLES:
        cursor.execute(sql.SQL("SELECT count(*) FROM {}" + (" WHERE deleted_at IS NULL" if live_only else "")).format(sql.Identifier(LIVE_SPLITS if live_only and table == SPLITS else table)))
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


def kept_values(cursor: Any, table: str, names: list[str], among: str) -> dict[tuple[Any, ...], str]:
    """The id of the row that holds each set of values of the given columns, ids as text. `among`: every row ("all"), the
    ones not deleted ("live"), or those of them not closed ("open"). A row with one of the columns empty is left out."""
    kinds = columns(table)
    picked = [sql.SQL("{}::text" if kinds[name] == "uuid" else "{}").format(sql.Identifier(name)) for name in names]
    where = [sql.SQL("{} IS NOT NULL").format(sql.Identifier(name)) for name in names]
    where += [sql.SQL(text) for text in {"all": [], "live": ["deleted_at IS NULL"], "open": ["deleted_at IS NULL", "closed_on IS NULL"]}[among]]
    cursor.execute(sql.SQL("SELECT id::text, {names} FROM {table} WHERE {where}").format(names=sql.SQL(", ").join(picked), table=sql.Identifier(table), where=sql.SQL(" AND ").join(where)))
    return {tuple(values): row_id for row_id, *values in cursor.fetchall()}


def transaction_stamps(cursor: Any, ids: list[str]) -> dict[str, datetime]:
    """updated_at of each of the given transactions that PostgreSQL has."""
    return row_stamps(cursor, TRANSACTIONS, ids)


def window_counts(cursor: Any, cutoff: date | None) -> dict[str, int]:
    """Rows that are not deleted, per table, counting only what the sheet still holds of the pruned tables:
    transactions on or after the cut-off, the splits of those that are live, and rates on or after it.
    With no cut-off nothing has left the sheet and every row counts. Checkpoints are not counted: the
    sheet keeps one per account and PostgreSQL keeps them all."""
    counts = row_counts(cursor, live_only=True)
    del counts[CHECKPOINTS]
    if cutoff is None:
        return counts
    cursor.execute(sql.SQL("SELECT count(*) FROM {} WHERE deleted_at IS NULL AND occurred_at >= %s").format(sql.Identifier(TRANSACTIONS)), (cutoff,))
    counts[TRANSACTIONS] = cursor.fetchone()[0]
    cursor.execute(sql.SQL("SELECT count(*) FROM {} WHERE occurred_at >= %s").format(sql.Identifier(LIVE_SPLITS)), (cutoff,))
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
                   UNION ALL SELECT min(tracking_from) FROM {accounts} WHERE deleted_at IS NULL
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
    """The order rows go back into a tab: where the last pull found them in the sheet
    (sheet_positions), since for some tabs the order is what the app shows. A row with no position on
    record (a database from before positions were kept) follows the others as it was made: rows made in
    the same instant by their sort_order when the table has one, then their first column. Checkpoints
    with no position go account by account in the order the accounts were made."""
    position = sql.SQL("(SELECT p.position FROM sheet_positions p WHERE p.table_name = {} AND p.row_id = t.id) NULLS LAST, ").format(sql.Literal(table))
    if table == CHECKPOINTS:
        return position + sql.SQL("t.created_at, (SELECT a.created_at FROM {} a WHERE a.id = t.account_id), t.account_id, t.id").format(sql.Identifier(ACCOUNTS))
    own = list(TABLES[table])
    keys = ["created_at", *(["sort_order"] if "sort_order" in own else []), own[0], "id"]
    return position + sql.SQL(", ").join(sql.SQL("t.{}").format(sql.Identifier(key)) for key in keys)


def window_rows(cursor: Any, table: str, cutoff: date | None) -> list[Row]:
    """The rows of a table that the sheet holds between syncs, every column, deleted rows included, in
    the order they go back (sync/restore.py). This is the other side of Prune:

        transactions               dated on or after the cut-off (or with no date)
        transaction_beneficiaries  the rows of those transactions
        exchange_rates             from the day each currency keeps its rates from (core.window.rate_keep_from)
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
    elif table == SPLITS:
        where = sql.SQL("EXISTS (SELECT 1 FROM {} x WHERE x.id = t.transaction_id)").format(sql.Identifier(TRANSACTIONS))
    cursor.execute(
        sql.SQL("SELECT {selected} FROM {table} t WHERE {where} ORDER BY {order}").format(selected=selected, table=sql.Identifier(table), where=where, order=_restore_order(table)), parameters
    )
    rows = [dict(zip(names, found, strict=True)) for found in cursor.fetchall()]
    if cutoff is not None and table == RATES:
        days: dict[str, set[date]] = {}
        for row in rows:
            if row["deleted_at"] is None and row["rate_on"] is not None and row["rate"] is not None and row["rate"] > 0:
                days.setdefault((row["currency_code"] or "").strip(), set()).add(row["rate_on"])
        keep_from = rate_keep_from(days, cutoff)
        rows = [row for row in rows if row["rate_on"] is None or (row["currency_code"] or "").strip() not in keep_from or row["rate_on"] >= keep_from[(row["currency_code"] or "").strip()]]
    return rows
