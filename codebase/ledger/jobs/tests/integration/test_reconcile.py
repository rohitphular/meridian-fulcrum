"""A reconciliation recorded in the app (0.32), the whole way round: the real Apps Script files record it
in the stand-in sheet, the job copies it to a real PostgreSQL (migration 0008) and checks it, a restore
puts it back cell for cell, and a reset clears it on both sides. Nothing here reaches the real sheet,
backend or database.
"""

from __future__ import annotations

import importlib.util
from datetime import date
from decimal import Decimal
from pathlib import Path

from database.rules import needs
from database.tables import ACCOUNTS, TABLES, columns
from sync.reset import CONFIRM_TEXT as RESET_WORDS
from sync.reset import EMPTIED, reset
from sync.restore import CONFIRM_TEXT as RESTORE_WORDS
from sync.restore import restore
from sync.run import run_sync
from tests.support import FakeRates

TABLE = "reconciliations"
ALL_DONE = ["done"] * 6
_SET = {"GBP": Decimal("69.12345678"), "INR": Decimal("8001.5")}
REQUEST = "5b0e6c1a-2f4d-4c8e-9a71-0c2d3e4f5a6b"
STATEMENT_DATE = "2026-09-30"
MIGRATION = Path(__file__).resolve().parents[2] / "migrations" / "0008_create_reconciliations.py"


def _sync(live, connect):
    rates = FakeRates({date(2026, 6, 2): _SET, date(2026, 7, 3): _SET, date(2026, 10, 20): _SET})
    return [step["status"] for step in run_sync(live.sources(connect, rates))]


def _ledger_balance(live, on: str = STATEMENT_DATE) -> str:
    """What Ledger holds for the bank account at the end of a day, as the server works it out."""
    answer = live.post(action="preview_reconcile", account_id=live.ids["bank"], statement_date=on, statement_balance="0")
    assert answer["ok"] is True, answer
    return answer["data"]["ledger_balance"]


def _save(live, balance: str, **more):
    return live.post(action="save_reconciliation", account_id=live.ids["bank"], statement_date=STATEMENT_DATE, statement_balance=balance, **more)


def _row_says(live) -> dict | None:
    groups = live.get(action="view_accounts")["data"]["groups"]
    return next(row for group in groups for row in group["accounts"] if row["id"] == live.ids["bank"])["reconcile"]


def test_the_job_knows_the_tab_its_columns_and_where_it_comes_in_a_pull():
    assert TABLES[TABLE] == {"account_id": "uuid", "statement_date": "date", "statement_balance": "money", "currency_code": "text", "request_id": "uuid"}
    assert list(columns(TABLE)) == ["account_id", "statement_date", "statement_balance", "currency_code", "request_id", "id", "created_at", "updated_at", "deleted_at"]
    # A row names an account and a currency: both are pulled before it.
    order = list(TABLES)
    assert order.index(ACCOUNTS) < order.index(TABLE) and order.index("currencies") < order.index(TABLE)
    assert TABLE in EMPTIED


def test_migration_0008_makes_the_table_with_its_keys_and_can_be_run_again(connect, query):
    found = dict(query("SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = %s", (TABLE,)))
    assert found == {
        "account_id": "uuid",
        "statement_date": "date",
        "statement_balance": "numeric",
        "currency_code": "text",
        "request_id": "uuid",
        "id": "uuid",
        "created_at": "timestamp with time zone",
        "updated_at": "timestamp with time zone",
        "deleted_at": "timestamp with time zone",
    }
    assert query("SELECT numeric_precision, numeric_scale FROM information_schema.columns WHERE table_name = %s AND column_name = 'statement_balance'", (TABLE,)) == [(18, 2)]
    nullable = dict(query("SELECT column_name, is_nullable FROM information_schema.columns WHERE table_name = %s", (TABLE,)))
    assert {name for name, value in nullable.items() if value == "NO"} == {"id", "updated_at", *needs(TABLE)}
    keys = query("SELECT conname, contype::text, condeferrable, condeferred FROM pg_constraint WHERE conrelid = %s::regclass AND contype IN ('p', 'f') ORDER BY conname", (TABLE,))
    assert keys == [("fk_reconciliations_account", "f", True, True), ("fk_reconciliations_currency", "f", True, True), ("pk_reconciliations", "p", False, False)]
    assert query("SELECT indexdef FROM pg_indexes WHERE indexname = 'idx_reconciliations_account_date'")[0][0].endswith("(account_id, statement_date)")

    # Run again over a table that holds a row: nothing is lost and nothing is refused.
    spec = importlib.util.spec_from_file_location("ledger_jobs_migration_0008_again", MIGRATION)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    query(
        """SET session_replication_role = replica;
           INSERT INTO reconciliations (id, created_at, updated_at, account_id, statement_date, statement_balance, currency_code)
           VALUES ('00000000-0000-4000-8000-000000000001', now(), now(), '00000000-0000-4000-8000-0000000000aa', '2026-09-30', 12.34, 'GBP')"""
    )
    connection = connect(admin=True)
    try:
        module.upgrade(connection)
        module.upgrade(connection)
    finally:
        connection.close()
    assert query("SELECT statement_date::text, statement_balance FROM reconciliations") == [("2026-09-30", Decimal("12.34"))]


def test_a_reconciliation_reaches_postgres_is_verified_comes_back_from_a_restore_and_is_cleared_by_a_reset(live, connect, query):
    assert TABLE not in live.tabs()
    balance = _ledger_balance(live)
    saved = _save(live, balance, request_id=REQUEST)
    assert saved["ok"] is True, saved
    (row,) = live.tabs()[TABLE]
    assert (row["id"], row["account_id"], row["statement_date"], row["currency_code"], row["request_id"]) == (saved["data"]["id"], live.ids["bank"], STATEMENT_DATE, "GBP", REQUEST)
    assert Decimal(str(row["statement_balance"])) == Decimal(balance)
    assert _row_says(live) == {"tone": "", "text": "Reconciled to 30 Sep 2026"}

    # Pull copies it and Verify, which compares every table, passes; a second sync finds nothing to move.
    assert _sync(live, connect) == ALL_DONE
    held = query("SELECT id::text, account_id::text, statement_date::text, statement_balance, currency_code, request_id::text, deleted_at FROM reconciliations")
    assert held == [(row["id"], live.ids["bank"], STATEMENT_DATE, Decimal(balance), "GBP", REQUEST, None)]
    assert _sync(live, connect) == ALL_DONE
    assert query("SELECT count(*) FROM reconciliations")[0][0] == 1

    # The statement is corrected: a transaction is added and the same date recorded again. Same row, newer.
    added = live.post(action="create_transaction", subcategory_key="groceries", from_account_id=live.ids["bank"], from_amount="4.25", occurred_at="2026-09-29T12:00")
    assert added["ok"] is True, added
    assert _row_says(live) == {"tone": "warn", "text": "No longer matches its 30 Sep statement: \u00a34.25 out"}
    corrected = _ledger_balance(live)
    assert Decimal(corrected) == Decimal(balance) - Decimal("4.25")
    again = _save(live, corrected)
    assert again["ok"] is True and again["data"]["id"] == row["id"], again
    assert _sync(live, connect) == ALL_DONE
    assert query("SELECT id::text, statement_balance, updated_at > created_at FROM reconciliations") == [(row["id"], Decimal(corrected), True)]

    # The sheet is lost and restored from PostgreSQL: the tab is back cell for cell.
    tabs, balances = live.tabs(), live.balances()
    live.wipe()
    assert live.tabs().get(TABLE, []) == []
    live.property("LEDGER_RESTORE_ALLOWED", "yes")
    restore(connect, live.backend, "yes", RESTORE_WORDS)
    after = live.tabs()
    assert after[TABLE] == tabs[TABLE]
    assert live.balances() == balances
    assert _row_says(live) == {"tone": "", "text": "Reconciled to 30 Sep 2026"}
    # And the sheet and PostgreSQL still agree.
    assert _sync(live, connect) == ALL_DONE
    assert query("SELECT count(*) FROM reconciliations")[0][0] == 1

    # Going live: a reset clears it on both sides.
    live.property("LEDGER_RESET_ALLOWED", "yes")
    removed = reset(connect, live.backend, "yes", RESET_WORDS)
    assert removed["postgres"][TABLE] == 1 and removed["sheet"][TABLE] == 1
    assert query("SELECT count(*) FROM reconciliations")[0][0] == 0
    assert live.tabs().get(TABLE, []) == []
    assert _sync(live, connect) == ALL_DONE


def test_the_request_id_survives_the_round_trip_so_the_same_save_is_still_one_row(live, connect, query):
    balance = _ledger_balance(live)
    first = _save(live, balance, request_id=REQUEST)
    assert first["ok"] is True, first
    assert _sync(live, connect) == ALL_DONE
    live.wipe()
    live.property("LEDGER_RESTORE_ALLOWED", "yes")
    restore(connect, live.backend, "yes", RESTORE_WORDS)
    # The same save, sent again after the sheet was rebuilt, is answered with the row it already made.
    again = _save(live, balance, request_id=REQUEST)
    assert again["ok"] is True and again["data"]["already_saved"] is True and again["data"]["id"] == first["data"]["id"], again
    assert len(live.tabs()[TABLE]) == 1
    assert _sync(live, connect) == ALL_DONE
    assert query("SELECT count(*) FROM reconciliations")[0][0] == 1
