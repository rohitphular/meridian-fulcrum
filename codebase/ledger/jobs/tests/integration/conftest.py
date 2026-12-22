"""A disposable PostgreSQL for the integration tests; never a configured database.

A cluster is made in a temporary folder with the local server binaries (initdb, pg_ctl), listens on a
Unix socket only, and is stopped and removed at the end. Each test gets its own database, made from a
template that has this module's migrations applied. Tests are skipped when the binaries are missing.
"""

from __future__ import annotations

import importlib.util
import os
import shutil
import subprocess
import tempfile
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest

psycopg2 = pytest.importorskip("psycopg2", reason="Database integration checks require the postgres dependency extra")
pg_sql = pytest.importorskip("psycopg2.sql")

MODULE_ROOT = Path(__file__).resolve().parents[2]
PORT = 55436


def apply_migrations(client: Any) -> None:
    for path in sorted((MODULE_ROOT / "migrations").glob("[0-9][0-9][0-9][0-9]_*.py")):
        spec = importlib.util.spec_from_file_location(f"ledger_jobs_migration_{path.stem}", path)
        assert spec is not None and spec.loader is not None
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        module.upgrade(client)


@pytest.fixture(scope="session")
def postgres_cluster() -> Iterator[dict[str, Any]]:
    initdb, pg_ctl = shutil.which("initdb"), shutil.which("pg_ctl")
    if initdb is None or pg_ctl is None:
        pytest.skip("PostgreSQL server binaries (initdb, pg_ctl) are not installed")
    if os.geteuid() == 0:
        pytest.skip("initdb requires a non-root user")
    with tempfile.TemporaryDirectory(prefix="ledger-pg-", dir="/tmp") as directory, pytest.MonkeyPatch.context() as environment:
        for name in tuple(os.environ):
            if name.startswith("PG"):
                environment.delenv(name)
        root = Path(directory)
        socket_dir = root / "socket"
        socket_dir.mkdir(mode=0o700)
        command_env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "LC_ALL": "C"}
        subprocess.run([initdb, "-D", str(root / "data"), "-U", "ledger_test", "--auth=trust", "--encoding=UTF8", "--no-locale"], check=True, capture_output=True, text=True, env=command_env)
        options = f"-c listen_addresses='' -k {socket_dir} -p {PORT} -c fsync=off"
        connection = dict(host=str(socket_dir), port=PORT, user="ledger_test", password="", sslmode="disable", connect_timeout=5)
        started = False
        try:
            subprocess.run([pg_ctl, "-D", str(root / "data"), "-l", str(root / "postgres.log"), "-o", options, "-w", "start"], check=True, capture_output=True, text=True, env=command_env)
            started = True
            admin = psycopg2.connect(**connection, dbname="postgres")
            try:
                admin.autocommit = True
                with admin.cursor() as cursor:
                    cursor.execute("CREATE DATABASE ledger_template")
            finally:
                admin.close()
            template = psycopg2.connect(**connection, dbname="ledger_template")
            try:
                apply_migrations(template)
                # A second run changes nothing and does not fail.
                apply_migrations(template)
            finally:
                template.close()
            yield connection
        finally:
            if started:
                subprocess.run([pg_ctl, "-D", str(root / "data"), "-m", "immediate", "-w", "stop"], check=True, capture_output=True, text=True, env=command_env)


@pytest.fixture
def connect(postgres_cluster: dict[str, Any]) -> Iterator[Callable[[], Any]]:
    """Opens a new connection to this test's own, empty, migrated database."""
    name = f"ledger_test_{uuid4().hex}"
    admin = psycopg2.connect(**postgres_cluster, dbname="postgres")
    admin.autocommit = True
    opened: list[Any] = []

    def open_connection() -> Any:
        connection = psycopg2.connect(**postgres_cluster, dbname=name)
        opened.append(connection)
        return connection

    try:
        with admin.cursor() as cursor:
            cursor.execute(pg_sql.SQL("CREATE DATABASE {} TEMPLATE ledger_template").format(pg_sql.Identifier(name)))
        yield open_connection
    finally:
        for connection in opened:
            connection.close()
        with admin.cursor() as cursor:
            cursor.execute(pg_sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(pg_sql.Identifier(name)))
        admin.close()


@pytest.fixture
def query(connect: Callable[[], Any]) -> Callable[..., list[tuple]]:
    """Run one statement in its own transaction and return its rows."""
    connection = connect()

    def run(statement: str, parameters: tuple = ()) -> list[tuple]:
        with connection.cursor() as cursor:
            cursor.execute(statement, parameters or None)
            rows = cursor.fetchall() if cursor.description is not None else []
        connection.commit()
        return rows

    return run
