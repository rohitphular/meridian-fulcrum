"""Who may do what (backlog 74).

The job signed in as the server's administrator and worked as one. Three roles, with no password and no way
to sign in of their own: `ledger_owner` has the tables, `ledger_app` reads and writes rows, `ledger_reader`
reads. The job takes on `ledger_app` as it connects (database/roles.py), so a mistake in it cannot drop a
table, change a rule or reach another database of the server. It may not change a line of the change log, nor
the list of migrations.

The rights are given by a function kept in the database, because a copy of the database carries no rights: a
restore calls it again. A later migration that makes a table or a view calls it at its end.
"""

from typing import Any

GIVE = """CREATE OR REPLACE FUNCTION give_ledger_rights() RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, public AS $body$
DECLARE
    name text;
BEGIN
    FOREACH name IN ARRAY ARRAY['ledger_owner', 'ledger_app', 'ledger_reader'] LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = name) THEN
            EXECUTE format('CREATE ROLE %I NOLOGIN', name);
        END IF;
    END LOOP;
    -- Tables and views; the numbering of a table goes with it.
    FOR name IN SELECT c.relname FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v') LOOP
        EXECUTE format('ALTER TABLE public.%I OWNER TO ledger_owner', name);
    END LOOP;
    EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
    EXECUTE format('GRANT CONNECT ON DATABASE %I TO ledger_owner, ledger_app, ledger_reader', current_database());
    EXECUTE format('GRANT TEMPORARY ON DATABASE %I TO ledger_owner, ledger_app', current_database());
    GRANT USAGE ON SCHEMA public TO ledger_owner, ledger_app, ledger_reader;
    GRANT CREATE ON SCHEMA public TO ledger_owner;
    GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON ALL TABLES IN SCHEMA public TO ledger_app;
    GRANT SELECT ON ALL TABLES IN SCHEMA public TO ledger_reader;
    REVOKE UPDATE, DELETE ON change_log FROM ledger_app;
    REVOKE ALL ON FUNCTION give_ledger_rights() FROM PUBLIC;
    IF to_regclass('public.schema_migrations_ledger') IS NOT NULL THEN
        REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON schema_migrations_ledger FROM ledger_app;
    END IF;
    -- What whoever runs a migration makes next.
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON TABLES TO ledger_app;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO ledger_reader;
END
$body$"""


def upgrade(client: Any) -> None:
    try:
        with client.cursor() as cursor:
            cursor.execute(GIVE)
            cursor.execute("SELECT give_ledger_rights()")
        client.commit()
    except Exception:
        client.rollback()
        raise
