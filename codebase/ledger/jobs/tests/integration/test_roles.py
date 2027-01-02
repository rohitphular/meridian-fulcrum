"""What the job may do in the database: rows, and nothing else. Every other integration test works with these rights too."""

from __future__ import annotations

import psycopg2
import pytest

from database.roles import as_app
from database.tables import TABLES
from sync.reset import EMPTIED


def _refused(connection, statement):
    with pytest.raises(psycopg2.errors.InsufficientPrivilege), connection.cursor() as cursor:
        cursor.execute(statement)
    connection.rollback()


def test_the_job_writes_rows_and_cannot_change_the_database_its_log_or_its_migrations(connect, query):
    connection = connect()
    with connection.cursor() as cursor:
        cursor.execute("SELECT current_user, (SELECT rolsuper OR rolcanlogin OR rolcreatedb OR rolcreaterole FROM pg_roles WHERE rolname = current_user)")
        assert cursor.fetchone() == ("ledger_app", False)
    # The role is not lost with a transaction that is.
    connection.rollback()
    for statement in (
        "DROP TABLE payees",
        "ALTER TABLE payees DROP COLUMN notes",
        "ALTER TABLE transactions DISABLE TRIGGER ALL",
        "CREATE TABLE another (id int)",
        "UPDATE change_log SET action = 'update'",
        "DELETE FROM change_log",
        "SELECT give_ledger_rights()",
        "SELECT pg_read_file('postgresql.conf')",
        "SET session_replication_role = replica",
    ):
        _refused(connection, statement)


def test_every_table_and_view_has_one_owner_and_the_reader_only_reads(connect, query):
    kept = [name for (name,) in query("SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'v')")]
    assert set(kept) == set(EMPTIED) | {"live_transaction_beneficiaries"} and set(TABLES) < set(kept)
    assert query("SELECT DISTINCT pg_get_userbyid(relowner)::text FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'v')") == [("ledger_owner",)]
    for table in kept:
        rights = {right for right in ("SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE") if query("SELECT has_table_privilege('ledger_reader', %s, %s)", (table, right))[0][0]}
        assert rights == {"SELECT"}, table
    # No one else of the server comes in.
    assert query("SELECT has_database_privilege('ledger_reader', current_database(), 'CONNECT')") == [(True,)]
    assert query("SELECT count(*) FROM pg_database, aclexplode(datacl) WHERE datname = current_database() AND grantee = 0") == [(0,)]


def test_a_table_made_later_is_the_jobs_to_write_and_a_database_from_before_the_roles_is_used_as_it_is(connect, query):
    query("CREATE TABLE later (id int)")
    with connect().cursor() as cursor:
        cursor.execute("INSERT INTO later VALUES (1)")
    query("DROP FUNCTION give_ledger_rights()")
    with as_app(connect(admin=True)).cursor() as cursor:
        cursor.execute("SELECT current_user::text <> 'ledger_app'")
        assert cursor.fetchone() == (True,)
