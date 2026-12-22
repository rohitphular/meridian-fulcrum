"""Step 2, Verify: PostgreSQL holds what the sheet holds. The first difference stops the run."""

from __future__ import annotations

from decimal import Decimal
from typing import Any

from py_logging import get_logger

import database.store as store
from database.tables import ACCOUNTS, TABLES, TRANSACTIONS
from sheets.rows import Row, live
from sync.pull import count_text

logger = get_logger(__name__)

_MISSING = "missing"


class VerifyFailure(Exception):
    """One difference between the sheet and PostgreSQL: the table, the id, what differs and both values."""

    def __init__(self, table: str, row_id: str, what: str, sheet_value: Any, postgres_value: Any) -> None:
        self.table, self.row_id, self.what = table, row_id, what
        self.sheet_value, self.postgres_value = sheet_value, postgres_value
        subject = table if row_id == "" else f"{table} {row_id}"
        super().__init__(f"{subject}: {what} is {sheet_value} in the sheet and {postgres_value} in Postgres")


def _stamp(value: Any) -> str:
    return _MISSING if value is None else value.isoformat(timespec="milliseconds")


def verify(conn: Any, tables: dict[str, list[Row]], sheet_balances: dict[str, Decimal]) -> str:
    """Raise VerifyFailure at the first difference; otherwise return the sentence for the step.

    1. Every transaction id in the sheet is in PostgreSQL with the same updated_at.
    2. Per table, the rows that are not deleted number the same.
    3. Per account, the balance PostgreSQL computes equals the one the sheet computes.
    """
    try:
        with conn.cursor() as cursor:
            stamps = store.transaction_stamps(cursor, [row["id"] for row in tables[TRANSACTIONS]])
            counts = store.row_counts(cursor, live_only=True)
            balances = store.balances(cursor)
    finally:
        conn.rollback()

    try:
        for row in tables[TRANSACTIONS]:
            if stamps.get(row["id"]) != row["updated_at"]:
                raise VerifyFailure(TRANSACTIONS, row["id"], "updated_at", _stamp(row["updated_at"]), _stamp(stamps.get(row["id"])))
        for table in TABLES:
            in_sheet = len(live(tables[table]))
            if counts[table] != in_sheet:
                raise VerifyFailure(table, "", "the number of rows", in_sheet, counts[table])
        for account in sorted(set(sheet_balances) | set(balances)):
            in_sheet, in_postgres = sheet_balances.get(account), balances.get(account)
            if in_sheet is None or in_postgres is None or in_sheet != in_postgres:
                raise VerifyFailure(ACCOUNTS, account, "the balance", _MISSING if in_sheet is None else f"{in_sheet:.2f}", _MISSING if in_postgres is None else f"{in_postgres:.2f}")
    except VerifyFailure as failure:
        # The table, the id and what differs; never the two values, which may be amounts.
        logger.error(f"verify: passed=false table={failure.table} id={failure.row_id or '-'} differs={failure.what.replace(' ', '_')}")
        raise
    logger.info(f"verify: passed=true transactions={len(tables[TRANSACTIONS])} accounts={len(balances)}")
    present = count_text(len(tables[TRANSACTIONS]), "sheet transaction", "sheet transactions")
    return f"{present} all present in Postgres; row counts and {count_text(len(balances), 'account balance', 'account balances')} agree"
