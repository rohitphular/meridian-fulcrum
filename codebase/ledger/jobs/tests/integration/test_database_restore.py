"""A backup put back: the whole database from one file, compared with what it was, and the ways it may fail.

pg_dump and pg_restore are this machine's own here, over the disposable server's socket; the job runs
the same commands inside the database's container."""

from __future__ import annotations

import json
import re
import shutil
import subprocess
from datetime import datetime
from uuid import uuid4

import pytest

from sync.backup import DUMP, MANIFEST, back_up, figures
from sync.database_restore import CONFIRM_TEXT, DatabaseRestoreRefused, check, newest, replace
from sync.dump import DumpFailure, PostgresTools, in_container
from sync.nightly import nightly
from sync.reset import EMPTIED
from sync.run import Sources, run_sync
from tests.integration.conftest import pg_sql, psycopg2
from tests.support import no_rates

NOW = datetime(2026, 11, 20, 2, 30)


@pytest.fixture
def server(postgres_cluster, connect):
    """What the restore works with: a way into any database of this server, the two programs, and the name of the test's own."""
    for name in ("pg_dump", "pg_restore"):
        if shutil.which(name) is None:
            pytest.skip(f"{name} is not installed")

    class Server:
        tools = PostgresTools((), (f"--host={postgres_cluster['host']}", f"--port={postgres_cluster['port']}", f"--username={postgres_cluster['user']}", "--no-password"))
        name = connect().info.dbname

        def connect_to(self, database):
            return psycopg2.connect(**postgres_cluster, dbname=database)

        def databases(self):
            conn = self.connect_to("postgres")
            try:
                with conn.cursor() as cursor:
                    cursor.execute("SELECT datname FROM pg_database WHERE datname LIKE 'ledger_check%%' OR datname LIKE 'ledger_new%%' OR datname LIKE %s", (self.name[:40] + "%",))
                    return sorted(name for (name,) in cursor.fetchall())
            finally:
                conn.close()

        def drop(self, name):
            conn = self.connect_to("postgres")
            conn.autocommit = True
            with conn.cursor() as cursor:
                cursor.execute(pg_sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(pg_sql.Identifier(name)))
            conn.close()

        def shape(self, database):
            """Every table, rule and index, as SQL."""
            made = subprocess.run(["pg_dump", *self.tools.options, "--schema-only", "--no-owner", database], check=True, capture_output=True, text=True).stdout
            return re.sub(r"(?m)^\\(un)?restrict .*$", "", made)

    return Server()


@pytest.fixture
def filled(live, connect, query, server, tmp_path):
    """A synced database with the history of its migrations, closed again, and one backup of it."""
    run_sync(Sources(connect=connect, sheet=live.sheet, backend=live.backend, rates=no_rates, now=lambda: live.now))
    query("CREATE TABLE schema_migrations_ledger (version text PRIMARY KEY)")
    query("INSERT INTO schema_migrations_ledger VALUES ('0001'), ('0002')")
    # The tool that runs the migrations makes this table before the first of them.
    query("SELECT give_ledger_rights()")
    conn = connect()
    with conn.cursor() as cursor:
        was = figures(cursor)
    conn.rollback()
    made = back_up(conn, tmp_path, "manual-1", server.tools)
    return made, was


def release(server):
    """End every session of the test's own database, as stopping the job does."""
    conn = server.connect_to("postgres")
    with conn.cursor() as cursor:
        cursor.execute("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = %s", (server.name,))
    conn.close()


def test_a_copy_brings_back_every_table_rule_row_balance_and_the_migration_history(filled, server):
    made, was = filled
    assert was["rows"]["transactions"] > 0 and any(amount != "0.00" for amount in was["balances"].values())
    shape = server.shape(server.name)
    release(server)
    said = replace(server.connect_to, server.tools, made, server.name, "yes", CONFIRM_TEXT, NOW)
    kept = f"{server.name[:40]}_before_20261120_023000"
    assert kept in said and server.databases() == sorted([server.name, kept])
    assert server.shape(server.name) == shape
    for database in (server.name, kept):
        conn = server.connect_to(database)
        with conn.cursor() as cursor:
            assert figures(cursor) == was
            cursor.execute("SELECT array_agg(version ORDER BY version) FROM schema_migrations_ledger")
            assert cursor.fetchone()[0] == ["0001", "0002"]
        conn.close()
    # Row for row, not only as many.
    for table in EMPTIED:
        rows = []
        for database in (server.name, kept):
            conn = server.connect_to(database)
            with conn.cursor() as cursor:
                cursor.execute(pg_sql.SQL("SELECT t::text FROM {} t ORDER BY 1").format(pg_sql.Identifier(table)))
                rows.append(cursor.fetchall())
            conn.close()
        assert rows[0] == rows[1], table
    server.drop(kept)


def test_the_next_sync_finds_nothing_to_copy(filled, server, live):
    made, _ = filled
    release(server)
    replace(server.connect_to, server.tools, made, server.name, "yes", CONFIRM_TEXT, NOW)
    steps = run_sync(Sources(connect=lambda: server.connect_to(server.name), sheet=live.sheet, backend=live.backend, rates=no_rates, now=lambda: live.now))
    assert [step["status"] for step in steps] == ["done"] * 6 and steps[0]["text"] == "Nothing new to copy"
    server.drop(f"{server.name[:40]}_before_20261120_023000")


def test_a_check_proves_the_latest_copy_and_leaves_nothing_behind(filled, server, tmp_path):
    made, was = filled
    (tmp_path / "nightly-20200101-000000").mkdir()
    assert newest(tmp_path) == made
    assert f"{len(was['balances'])} balances came back the same" in check(server.connect_to, server.tools, made, NOW)
    assert server.databases() == [server.name]


@pytest.mark.parametrize("spoil", ["rows", "balances", "file", "no file", "no manifest"])
def test_a_copy_that_is_not_what_it_says_is_refused_and_nothing_in_use_changes(filled, server, spoil):
    made, _ = filled
    manifest = json.loads((made / MANIFEST).read_text())
    if spoil == "rows":
        manifest["rows"]["transactions"] += 1
    if spoil == "balances":
        manifest["balances"][next(iter(manifest["balances"]))] = "1234567.89"
    (made / MANIFEST).write_text(json.dumps(manifest))
    if spoil == "file":
        whole = (made / DUMP).read_bytes()
        (made / DUMP).write_bytes(whole[: len(whole) // 2])
    if spoil == "no file":
        (made / DUMP).unlink()
    if spoil == "no manifest":
        (made / MANIFEST).unlink()
    release(server)
    with pytest.raises((DatabaseRestoreRefused, DumpFailure)) as raised:
        replace(server.connect_to, server.tools, made, server.name, "yes", CONFIRM_TEXT, NOW)
    assert "1234567.89" not in str(raised.value)
    assert server.databases() == [server.name]


def test_a_database_in_use_is_not_replaced(filled, server, connect):
    made, _ = filled
    held = connect()
    with pytest.raises(DatabaseRestoreRefused, match="still connected"):
        replace(server.connect_to, server.tools, made, server.name, "yes", CONFIRM_TEXT, NOW)
    held.close()
    assert server.databases() == [server.name]


@pytest.mark.parametrize(("switch", "confirm"), [(None, CONFIRM_TEXT), ("yes", None), ("yes", "replace ledger database")])
def test_both_the_switch_and_the_words_are_needed(server, tmp_path, switch, confirm):
    with pytest.raises(DatabaseRestoreRefused, match="Nothing was replaced"):
        replace(server.connect_to, server.tools, tmp_path, server.name, switch, confirm, NOW)


def test_a_night_keeps_the_whole_database_and_says_when_it_could_not(live, connect, server, tmp_path):
    def sources(tools):
        return Sources(connect=connect, sheet=live.sheet, backend=live.backend, rates=no_rates, now=lambda: live.now, tools=tools)

    assert nightly(sources(server.tools), lambda: "token", NOW, tmp_path) is True
    assert "came back the same" in check(server.connect_to, server.tools, newest(tmp_path), NOW)
    # The container is not there: no copy is better than half of one that looks whole.
    gone = in_container(f"no-such-container-{uuid4().hex}", "nobody")
    assert nightly(sources(gone), lambda: "token", datetime(2026, 11, 21, 2, 30), tmp_path) is False
    assert sorted(path.name for path in tmp_path.iterdir() if path.is_dir() and not path.name.endswith(".part")) == ["nightly-20261120-023000"]
