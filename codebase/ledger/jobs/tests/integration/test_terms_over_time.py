"""Migration 0021: a set of terms is in force over a period, and one account never has two at once."""

from __future__ import annotations

import importlib.util
from pathlib import Path

from tests.integration.conftest import psycopg2

MIGRATION = Path(__file__).resolve().parents[2] / "migrations" / "0021_terms_over_time.py"
ACCOUNT = "00000000-0000-4000-8000-000000000001"


def test_terms_from_before_start_with_their_account_and_periods_follow_each_other(connect, query):
    query(
        """ALTER TABLE account_terms DROP COLUMN valid_from CASCADE, DROP COLUMN valid_until CASCADE;
           INSERT INTO account_type_groups (id, created_at, updated_at, type_key, type_value) VALUES (gen_random_uuid(), now(), now(), 'liability', 'Liabilities');
           INSERT INTO account_types (id, created_at, updated_at, type_key, subtype_key, subtype_value, is_active) VALUES (gen_random_uuid(), now(), now(), 'liability', 'mortgage', 'Mortgage', TRUE);
           INSERT INTO currencies (id, created_at, updated_at, currency_code, currency_value, is_active) VALUES (gen_random_uuid(), now(), now(), 'GBP', 'Pound', TRUE);
           INSERT INTO accounts (id, created_at, updated_at, name, subtype_key, currency_code, ownership_percent, tracking_from, opening_balance, is_active)
               VALUES (%s, now(), now(), 'Home loan', 'mortgage', 'GBP', 100, '2026-03-01', -1000, TRUE);
           INSERT INTO account_terms (id, created_at, updated_at, account_id, interest_rate) VALUES (gen_random_uuid(), now(), now(), %s, 4.5)""",
        (ACCOUNT, ACCOUNT),
    )
    spec = importlib.util.spec_from_file_location("ledger_jobs_migration_0021_again", MIGRATION)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    connection = connect(admin=True)

    def refused(statement):
        try:
            with connection.cursor() as cursor:
                cursor.execute(statement)
                cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")
            return None
        except psycopg2.Error as error:
            return error.diag.constraint_name
        finally:
            connection.rollback()

    new = f"INSERT INTO account_terms (id, created_at, updated_at, account_id, interest_rate, valid_from) VALUES (gen_random_uuid(), now(), now(), '{ACCOUNT}', 5.5, '2026-09-01')"
    try:
        module.upgrade(connection)
        module.upgrade(connection)
        assert query("SELECT valid_from::text, valid_until, interest_rate::text FROM account_terms") == [("2026-03-01", None, "4.5")]
        assert refused(new) == "ex_account_terms_one_at_a_time"
        # The old set ends on the day the next begins; the order of the two does not matter.
        assert refused(f"{new}; UPDATE account_terms SET valid_until = '2026-09-01' WHERE interest_rate = 4.5") is None
        assert refused(f"{new}; UPDATE account_terms SET valid_until = '2026-09-02' WHERE interest_rate = 4.5") == "ex_account_terms_one_at_a_time"
        assert refused("UPDATE account_terms SET valid_until = valid_from") == "ck_account_terms_ends_after_start"
    finally:
        connection.close()
