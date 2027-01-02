"""Migration 0020: the names repeated on each row of a list go into a list of their own, once."""

from __future__ import annotations

import importlib.util
from hashlib import md5
from pathlib import Path
from uuid import UUID

from tests.integration.conftest import psycopg2

MIGRATION = Path(__file__).resolve().parents[2] / "migrations" / "0020_parent_lists.py"


def _upgrade(connection, times=1):
    spec = importlib.util.spec_from_file_location("ledger_jobs_migration_0020_again", MIGRATION)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    for _ in range(times):
        module.upgrade(connection)


def _before(query):
    """The lists as migration 0019 left them, with a few rows."""
    query(
        """ALTER TABLE categories DROP CONSTRAINT fk_categories_category, DROP CONSTRAINT fk_categories_from_scope, DROP CONSTRAINT fk_categories_to_scope,
               ADD COLUMN kind_value TEXT NOT NULL, ADD COLUMN category_value TEXT NOT NULL, ADD COLUMN icon TEXT;
           ALTER TABLE account_types DROP CONSTRAINT fk_account_types_type, ADD COLUMN type_value TEXT NOT NULL;
           ALTER TABLE account_scopes DROP CONSTRAINT fk_account_scopes_scope, ADD COLUMN scope_value TEXT NOT NULL;
           DROP TABLE category_groups, category_kinds, scopes, account_type_groups;
           INSERT INTO account_types (id, created_at, updated_at, type_key, type_value, subtype_key, subtype_value, is_active)
               VALUES (gen_random_uuid(), '2026-01-01Z', '2026-01-01Z', 'cash-bank', 'Cash & Bank', 'current', 'Current', TRUE),
                      (gen_random_uuid(), '2026-01-02Z', '2026-03-01Z', 'cash-bank', 'Cash & Bank', 'cash', 'Cash', TRUE);
           INSERT INTO account_scopes (id, created_at, updated_at, scope_key, scope_value, subtype_key)
               VALUES (gen_random_uuid(), '2026-01-01Z', '2026-01-01Z', 'bank', 'Bank & cash', 'current'), (gen_random_uuid(), '2026-01-01Z', '2026-01-01Z', 'bank', 'Bank & cash', 'cash');
           INSERT INTO categories (id, created_at, updated_at, deleted_at, kind_key, kind_value, category_key, category_value,
                                   subcategory_key, subcategory_value, from_scope_key, necessity, is_active, icon)
               VALUES (gen_random_uuid(), '2026-01-01Z', '2026-01-01Z', '2026-02-01Z', 'spending', 'Spending', 'food', 'Food, once', 'sweets', 'Sweets', 'bank', 'discretionary', TRUE, 'box'),
                      (gen_random_uuid(), '2026-01-02Z', '2026-04-01Z', NULL, 'spending', 'Spending', 'food', 'Food', 'groceries', 'Groceries', 'bank', 'essential', TRUE, 'basket'),
                      (gen_random_uuid(), '2026-01-03Z', '2026-01-03Z', NULL, 'spending', 'Spending', 'food', 'Food', 'eating-out', 'Eating out', NULL, 'discretionary', TRUE, 'basket')"""
    )


def test_each_name_moves_to_one_row_with_an_id_made_from_its_key(connect, query):
    _before(query)
    connection = connect(admin=True)
    try:
        _upgrade(connection, times=2)
    finally:
        connection.close()
    food = query("SELECT category_key, category_value, kind_key, icon, id::text, created_at::date::text, updated_at::date::text, deleted_at FROM category_groups")
    # A live row's words, not those of the deleted one that came first.
    assert food == [("food", "Food", "spending", "basket", str(UUID(md5(b"category_groups:food").hexdigest())), "2026-01-01", "2026-04-01", None)]
    assert query("SELECT kind_key, kind_value FROM category_kinds") == [("spending", "Spending")]
    assert query("SELECT type_key, type_value FROM account_type_groups") == [("cash-bank", "Cash & Bank")]
    assert query("SELECT scope_key, scope_value FROM scopes") == [("bank", "Bank & cash")]
    gone = "'categories.category_value', 'categories.kind_value', 'categories.icon', 'account_types.type_value', 'account_scopes.scope_value'"
    assert query(f"SELECT count(*) FROM information_schema.columns WHERE table_name || '.' || column_name IN ({gone})") == [(0,)]
    assert query("SELECT count(*) FROM categories") == [(3,)]


def test_postgres_refuses_a_subcategory_of_another_kind_than_its_category_and_a_group_that_is_not_there(connect, query):
    _before(query)
    connection = connect(admin=True)
    try:
        _upgrade(connection)
        query("INSERT INTO category_kinds (kind_key, kind_value, id, created_at, updated_at) VALUES ('income', 'Income', gen_random_uuid(), now(), now())")
        for change, broken in (
            ("kind_key = 'income', necessity = NULL", "fk_categories_category"),
            ("category_key = 'nowhere'", "fk_categories_category"),
            ("from_scope_key = 'wallet'", "fk_categories_from_scope"),
        ):
            with connection.cursor() as cursor:
                cursor.execute(f"UPDATE categories SET {change} WHERE subcategory_key = 'groceries'")
                try:
                    cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")
                    raise AssertionError(f"{change} was taken")
                except psycopg2.errors.ForeignKeyViolation as error:
                    assert error.diag.constraint_name == broken
            connection.rollback()
    finally:
        connection.close()
