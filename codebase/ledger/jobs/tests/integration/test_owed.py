"""Owed to you (0.85), the whole way round: what someone owes and a payback are recorded by the real Apps
Script files in the stand-in sheet, copied to a real PostgreSQL (migrations 0015 and 0019) and checked, come back from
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
MIGRATION = Path(__file__).resolve().parents[2] / "migrations" / "0019_split_packed_lists.py"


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


def test_what_an_older_database_packed_together_is_moved_row_by_row(connect, query):
    """Migration 0019 over what 0018 left: lists in a cell and paybacks among what is owed."""
    item, other, paid, owed, back = (f"00000000-0000-4000-8000-00000000000{n}" for n in range(1, 6))
    query(
        """SET session_replication_role = replica;
           DROP TABLE recurring_skips, recurring_exclusions, owed_repayments;
           ALTER TABLE recurring_transactions ADD COLUMN skipped_on TEXT, ADD COLUMN not_matched TEXT;
           ALTER TABLE owed DROP CONSTRAINT fk_owed_transaction, DROP CONSTRAINT ex_owed_request_id, DROP CONSTRAINT ck_owed_amount_above_zero,
               ALTER COLUMN person DROP NOT NULL, ADD COLUMN repays_id UUID CONSTRAINT fk_owed_repays REFERENCES owed (id) DEFERRABLE INITIALLY DEFERRED;
           INSERT INTO account_types (id, created_at, updated_at, type_key, type_value, subtype_key, subtype_value, is_active)
               VALUES (gen_random_uuid(), now(), now(), 'asset', 'Asset', 'current', 'Current', TRUE);
           INSERT INTO currencies (id, created_at, updated_at, currency_code, currency_value, is_active) VALUES (gen_random_uuid(), now(), now(), 'GBP', 'Pound', TRUE);
           INSERT INTO accounts (id, created_at, updated_at, name, subtype_key, currency_code, ownership_percent, tracking_from, opening_balance, is_active)
               VALUES (%(other)s, now(), now(), 'Bank', 'current', 'GBP', 100, '2026-01-01', 0, TRUE);
           INSERT INTO recurring_transactions (id, created_at, updated_at, name, subcategory_key, amount, frequency, day_of_month, start_on, is_active, from_account_id, skipped_on, not_matched)
               VALUES (%(item)s, now(), now(), 'Rent', 'rent', 900, 'monthly', 1, '2026-06-01', TRUE, %(other)s, '2026-10-01, 2026-11-01', upper(%(paid)s)),
                      (gen_random_uuid(), now(), now(), 'Gym', 'gym', 30, 'monthly', 1, '2026-06-01', TRUE, %(other)s, NULL, '');
           INSERT INTO transactions (id, created_at, updated_at, occurred_at, timezone, subcategory_key, from_account_id, from_amount)
               VALUES (%(paid)s, now(), now(), '2026-10-02T10:00', 'Europe/London', 'rent', %(other)s, 900);
           INSERT INTO owed (id, created_at, updated_at, person, amount, currency_code, owed_on, transaction_id, repays_id)
               VALUES (%(owed)s, now(), now(), 'Mina', 84.50, 'GBP', '2026-10-01', %(paid)s, NULL), (%(back)s, now(), now(), NULL, 40, 'GBP', '2026-10-05', NULL, %(owed)s)""",
        dict(item=item, other=other, paid=paid, owed=owed, back=back),
    )
    spec = importlib.util.spec_from_file_location("ledger_jobs_migration_0019_again", MIGRATION)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    connection = connect()
    try:
        module.upgrade(connection)
        module.upgrade(connection)
    finally:
        connection.close()
    assert query("SELECT recurring_id::text, skipped_on::text FROM recurring_skips ORDER BY 2") == [(item, "2026-10-01"), (item, "2026-11-01")]
    assert query("SELECT recurring_id::text, transaction_id::text FROM recurring_exclusions") == [(item, paid)]
    assert query("SELECT id::text, person, amount FROM owed") == [(owed, "Mina", Decimal("84.50"))]
    assert query("SELECT id::text, owed_id::text, amount, repaid_on::text FROM owed_repayments") == [(back, owed, Decimal("40.00"), "2026-10-05")]
    for table, gone in (("recurring_transactions", ("skipped_on", "not_matched")), ("owed", ("repays_id",))):
        assert not set(gone) & {name for (name,) in query("SELECT column_name FROM information_schema.columns WHERE table_name = %s", (table,))}


def test_what_is_owed_reaches_postgres_comes_back_from_a_restore_and_goes_with_a_reset(live, connect, query):
    first = _owe(live)
    paid = live.post(action="repay_owed", id=first, amount="40", paid_on="2026-10-05")
    assert paid["ok"] is True, paid
    gone = _owe(live, person="Arun", amount="10")
    stamp = next(row["updated_at"] for row in live.tabs()[TABLE] if row["id"] == gone)
    assert live.post(action="delete_owed", id=gone, expected_updated_at=stamp)["ok"] is True
    assert _sync(live, connect) == ALL_DONE
    assert query("SELECT person, amount, owed_on::text, deleted_at IS NULL FROM owed ORDER BY amount") == [
        ("Arun", Decimal("10.00"), "2026-10-01", False),
        ("Mina", Decimal("84.50"), "2026-10-01", True),
    ]
    assert query("SELECT owed_id::text, amount, repaid_on::text, deleted_at IS NULL FROM owed_repayments") == [(first, Decimal("40.00"), "2026-10-05", True)]
    assert _sync(live, connect) == ALL_DONE

    tabs, screen = live.tabs(), live.get(action="view_owed")["data"]
    live.wipe()
    live.property("LEDGER_RESTORE_ALLOWED", "yes")
    restore(connect, live.backend, "yes", RESTORE_WORDS)
    for table in (TABLE, "owed_repayments"):
        assert {row["id"]: row for row in live.tabs()[table]} == {row["id"]: row for row in tabs[table]}
    assert live.get(action="view_owed")["data"]["people"] == screen["people"]
    assert _sync(live, connect) == ALL_DONE

    live.property("LEDGER_RESET_ALLOWED", "yes")
    removed = reset(connect, live.backend, "yes", RESET_WORDS)
    assert (removed["postgres"][TABLE], removed["postgres"]["owed_repayments"]) == (2, 1) and query("SELECT count(*) FROM owed")[0][0] == 0
    assert live.tabs().get(TABLE, []) == []
