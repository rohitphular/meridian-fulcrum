"""Owed to you (0.85), the whole way round: what someone owes and a payback are recorded by the real Apps
Script files in the stand-in sheet, copied to a real PostgreSQL (migration 0015) and checked, come back from
a restore cell for cell, and go with a reset. Nothing here reaches the real sheet, backend or database.
"""

from __future__ import annotations

import importlib.util
from datetime import date
from decimal import Decimal
from pathlib import Path

from database.tables import TABLES, TRANSACTIONS, columns
from sync.reset import CONFIRM_TEXT as RESET_WORDS
from sync.reset import EMPTIED, reset
from sync.restore import CONFIRM_TEXT as RESTORE_WORDS
from sync.restore import restore
from sync.run import run_sync
from tests.support import FakeRates

TABLE = "owed"
ALL_DONE = ["done"] * 6
_SET = {"GBP": Decimal("69.12345678"), "INR": Decimal("8001.5")}
MIGRATION = Path(__file__).resolve().parents[2] / "migrations" / "0015_create_owed.py"


def _sync(live, connect):
    rates = FakeRates({date(2026, 6, 2): _SET, date(2026, 7, 3): _SET, date(2026, 10, 20): _SET})
    return [step["status"] for step in run_sync(live.sources(connect, rates))]


def _owe(live, **more):
    answer = live.post(**{"action": "create_owed", "person": "Mina", "reason": "Dinner", "amount": "84.50", "currency_code": "GBP", "owed_on": "2026-10-01", **more})
    assert answer["ok"] is True, answer
    return answer["data"]["id"]


def test_the_job_knows_the_tab_and_pulls_it_after_the_transactions(live):
    _owe(live)
    (row,) = live.tabs()[TABLE]
    assert list(row) == list(columns(TABLE))
    assert list(TABLES).index(TRANSACTIONS) < list(TABLES).index(TABLE) and TABLE in EMPTIED


def test_migration_0015_keeps_what_the_table_holds_when_it_is_run_again(connect, query):
    keys = query("SELECT conname, condeferrable, condeferred FROM pg_constraint WHERE conrelid = 'owed'::regclass ORDER BY conname")
    assert keys == [("fk_owed_currency", True, True), ("fk_owed_repays", True, True), ("pk_owed", False, False)]
    query("INSERT INTO owed (id, created_at, updated_at, person, amount) VALUES ('00000000-0000-4000-8000-000000000001', now(), now(), 'Kept', 12.34)")
    spec = importlib.util.spec_from_file_location("ledger_jobs_migration_0015_again", MIGRATION)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    connection = connect()
    try:
        module.upgrade(connection)
    finally:
        connection.close()
    assert query("SELECT person, amount FROM owed") == [("Kept", Decimal("12.34"))]


def test_what_is_owed_reaches_postgres_comes_back_from_a_restore_and_goes_with_a_reset(live, connect, query):
    first = _owe(live)
    paid = live.post(action="repay_owed", id=first, amount="40", paid_on="2026-10-05")
    assert paid["ok"] is True, paid
    gone = _owe(live, person="Arun", amount="10")
    stamp = next(row["updated_at"] for row in live.tabs()[TABLE] if row["id"] == gone)
    assert live.post(action="delete_owed", id=gone, expected_updated_at=stamp)["ok"] is True
    assert _sync(live, connect) == ALL_DONE
    assert query("SELECT person, amount, owed_on::text, repays_id::text, deleted_at IS NULL FROM owed ORDER BY amount") == [
        ("Arun", Decimal("10.00"), "2026-10-01", None, False),
        (None, Decimal("40.00"), "2026-10-05", first, True),
        ("Mina", Decimal("84.50"), "2026-10-01", None, True),
    ]
    assert _sync(live, connect) == ALL_DONE

    tabs, screen = live.tabs(), live.get(action="view_owed")["data"]
    live.wipe()
    live.property("LEDGER_RESTORE_ALLOWED", "yes")
    restore(connect, live.backend, "yes", RESTORE_WORDS)
    kept = {row["id"]: row for row in tabs[TABLE]}
    assert {row["id"]: row for row in live.tabs()[TABLE]} == kept
    assert live.get(action="view_owed")["data"]["people"] == screen["people"]
    assert _sync(live, connect) == ALL_DONE

    live.property("LEDGER_RESET_ALLOWED", "yes")
    removed = reset(connect, live.backend, "yes", RESET_WORDS)
    assert removed["postgres"][TABLE] == 3 and query("SELECT count(*) FROM owed")[0][0] == 0
    assert live.tabs().get(TABLE, []) == []
