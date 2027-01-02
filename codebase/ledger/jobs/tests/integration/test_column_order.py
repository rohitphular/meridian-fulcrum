"""Migration 0025: each table is made again with its columns in order, and nothing else about it changes."""

from __future__ import annotations

import pytest

from database import store
from database.tables import TABLES, columns
from sheets.client import read_tables
from tests.integration.conftest import apply_migrations, database, psycopg2

CATALOGUE = {
    "rules": """SELECT conrelid::regclass::text, conname, contype, condeferrable, condeferred, convalidated, pg_get_constraintdef(oid)
                FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1, 2""",
    "indexes": "SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1, 2",
    "columns": """SELECT table_name, column_name, data_type, numeric_precision, numeric_scale, is_nullable, column_default
                  FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1, 2""",
    "descriptions": """SELECT c.relname, a.attname, d.description FROM pg_description d JOIN pg_class c ON c.oid = d.objoid AND d.classoid = 'pg_class'::regclass
                       LEFT JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = d.objsubid AND d.objsubid > 0 WHERE c.relnamespace = 'public'::regnamespace ORDER BY 1, 2""",
    "rights": "SELECT relname, pg_get_userbyid(relowner), relacl::text, reloptions::text FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'v') ORDER BY 1",
    "view": "SELECT pg_get_viewdef('live_transaction_beneficiaries'::regclass)",
}


def _ask(connection, statement):
    with connection.cursor() as cursor:
        cursor.execute(statement)
        return cursor.fetchall()


def _everything(connection):
    """What the database is, and every row of every table whatever the order of its columns."""
    return {name: _ask(connection, statement) for name, statement in CATALOGUE.items()} | {table: _ask(connection, f"SELECT to_jsonb(t) FROM {table} t ORDER BY id") for table in TABLES}


@pytest.fixture
def old(postgres_cluster, ledger):
    """A database as migration 0024 left it, with the rows of the test sheet."""
    with database(postgres_cluster, "template0") as open_connection:
        connection = open_connection(admin=True)
        apply_migrations(connection, last=24)
        with connection.cursor() as cursor:
            for table, rows in read_tables(ledger.sheet("merged")).items():
                store.upsert(cursor, table, rows)
        connection.commit()
        yield connection


def _order(connection, table):
    return [name for (name,) in _ask(connection, f"SELECT attname FROM pg_attribute WHERE attrelid = '{table}'::regclass AND attnum > 0 AND NOT attisdropped ORDER BY attnum")]


def test_every_table_comes_out_in_order_with_its_rows_rules_indexes_rights_and_descriptions(old):
    assert [table for table in TABLES if _order(old, table) != list(columns(table))] == list(TABLES)
    before = _everything(old)
    assert sum(len(before[table]) for table in TABLES) > 200
    old.rollback()
    apply_migrations(old, first=25, last=25)
    for table in TABLES:
        assert _order(old, table) == list(columns(table)), table
    after = _everything(old)
    for name, was in before.items():
        assert after[name] == was, name
    assert _ask(old, "SELECT relname FROM pg_class WHERE relname LIKE '%\\_before'") == []


def test_a_row_that_breaks_a_rule_is_still_refused_and_the_job_still_works_with_only_its_own_rights(old):
    old.rollback()
    apply_migrations(old, first=25)
    with old.cursor() as cursor:
        cursor.execute("SET ROLE ledger_app")
        with pytest.raises(psycopg2.errors.ForeignKeyViolation):
            cursor.execute("UPDATE transactions SET subcategory_key = 'no-such-category'; SET CONSTRAINTS ALL IMMEDIATE")
        old.rollback()
        cursor.execute("SET ROLE ledger_app")
        cursor.execute("UPDATE budgets SET amount = 251")
        with pytest.raises(psycopg2.errors.InsufficientPrivilege):
            cursor.execute("DROP TABLE budgets")
        old.rollback()


@pytest.mark.parametrize(
    ("change", "said"),
    (
        ("ALTER TABLE goals ADD COLUMN extra text", "goals does not have the columns"),
        ("CREATE FUNCTION f() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'; CREATE TRIGGER t BEFORE INSERT ON goals FOR EACH ROW EXECUTE FUNCTION f()", "goals has a trigger"),
    ),
)
def test_a_table_it_does_not_know_stops_it_with_nothing_changed(old, change, said):
    with old.cursor() as cursor:
        cursor.execute(change)
    old.commit()
    before = _everything(old)
    old.rollback()
    with pytest.raises(RuntimeError, match=said):
        apply_migrations(old, first=25)
    assert _everything(old) == before
    assert _order(old, "payees") != list(columns("payees"))
