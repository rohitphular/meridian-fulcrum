"""A disposable PostgreSQL for the integration tests; never a configured database.

A cluster is made in a temporary folder with the local server binaries (initdb, pg_ctl), listens on a
Unix socket only, and is stopped and removed at the end. Each test gets its own database, made from a
template that has this module's migrations applied. Tests are skipped when the binaries are missing.
"""

from __future__ import annotations

import contextlib
import importlib.util
import json
import os
import shutil
import subprocess
import tempfile
import urllib.error
import urllib.request
from collections.abc import Callable, Iterator
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest

from database.roles import as_app

psycopg2 = pytest.importorskip("psycopg2", reason="Database integration checks require the postgres dependency extra")
pg_sql = pytest.importorskip("psycopg2.sql")

MODULE_ROOT = Path(__file__).resolve().parents[2]
PORT = 55436


def apply_migrations(client: Any, first: int = 1, last: int = 9999) -> None:
    for path in sorted((MODULE_ROOT / "migrations").glob("[0-9][0-9][0-9][0-9]_*.py")):
        if not first <= int(path.stem[:4]) <= last:
            continue
        spec = importlib.util.spec_from_file_location(f"ledger_jobs_migration_{path.stem}", path)
        assert spec is not None and spec.loader is not None
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        # Each is run twice where it stands: a second run changes nothing and does not fail.
        for _ in range(2):
            module.upgrade(client)


@pytest.fixture(autouse=True)
def no_nightly_record(monkeypatch, tmp_path):
    """Whether this computer has had a nightly run is no part of any test."""
    monkeypatch.setattr("api.service.BACKUPS", tmp_path)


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
            finally:
                template.close()
            yield connection
        finally:
            if started:
                subprocess.run([pg_ctl, "-D", str(root / "data"), "-m", "immediate", "-w", "stop"], check=True, capture_output=True, text=True, env=command_env)


@contextlib.contextmanager
def database(postgres_cluster: dict[str, Any], template: str = "ledger_template") -> Iterator[Callable[[], Any]]:
    """An empty, migrated database of its own, dropped afterwards (not migrated when made from another `template`). Gives what opens a connection to it: with the
    rights the job has, or the server's own (`admin`)."""
    name = f"ledger_test_{uuid4().hex}"
    admin = psycopg2.connect(**postgres_cluster, dbname="postgres")
    admin.autocommit = True
    opened: list[Any] = []

    def open_connection(admin: bool = False) -> Any:
        connection = psycopg2.connect(**postgres_cluster, dbname=name)
        if not admin:
            as_app(connection)
        opened.append(connection)
        return connection

    try:
        with admin.cursor() as cursor:
            cursor.execute(pg_sql.SQL("CREATE DATABASE {} TEMPLATE {}").format(pg_sql.Identifier(name), pg_sql.Identifier(template)))
        yield open_connection
    finally:
        for connection in opened:
            connection.close()
        with admin.cursor() as cursor:
            cursor.execute(pg_sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(pg_sql.Identifier(name)))
        admin.close()


@pytest.fixture
def connect(postgres_cluster: dict[str, Any]) -> Iterator[Callable[[], Any]]:
    """Opens a new connection to this test's own, empty, migrated database."""
    with database(postgres_cluster) as open_connection:
        yield open_connection


@pytest.fixture
def query(connect: Callable[[], Any]) -> Callable[..., list[tuple]]:
    """Run one statement in its own transaction, as the server's administrator, and return its rows."""
    connection = connect(admin=True)

    def run(statement: str, parameters: tuple = ()) -> list[tuple]:
        with connection.cursor() as cursor:
            cursor.execute(statement, parameters or None)
            rows = cursor.fetchall() if cursor.description is not None else []
        connection.commit()
        return rows

    return run


SHEET_SERVER = MODULE_ROOT / "tests" / "fixtures" / "sheet-server.cjs"


class _LiveSheet:
    """Stands in for sheets.client.LedgerSheet, reading the stand-in sheet as it is at that moment."""

    def __init__(self, url: str) -> None:
        self._url = url
        self.timezone = "UTC"
        self.reads = 0

    def read_tabs(self, names: list[str]) -> dict[str, list[list[Any]]]:
        with urllib.request.urlopen(f"{self._url}/tabs", timeout=30) as response:
            body = json.loads(response.read().decode("utf-8"), parse_float=Decimal)
        self.timezone = body["timezone"]
        self.reads += 1
        return {name: body["tabs"].get(name, []) for name in names}


class LiveLedger:
    """The real Apps Script files over an in-memory sheet (tests/fixtures/sheet-server.cjs), reached
    over loopback HTTP as the job reaches the real web app. `ids` name the rows the tests use."""

    def __init__(self, port: int, token: str, secret: str, ids: dict[str, Any]) -> None:
        self.url = f"http://127.0.0.1:{port}"
        self.token, self.secret, self.ids = token, secret, ids
        self.now = datetime(2026, 10, 20, 12, 0, tzinfo=UTC)

    def control(self, **op: Any) -> Any:
        request = urllib.request.Request(f"{self.url}/control", data=json.dumps(op).encode("utf-8"), method="POST")
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as error:
            raise AssertionError(f"{op.get('op')}: {error.read().decode('utf-8')}") from error

    def clock(self, moment: datetime) -> None:
        self.now = moment
        self.token = self.control(op="clock", now=moment.isoformat())["token"]

    def post(self, **body: Any) -> dict[str, Any]:
        """An action sent as the signed-in app sends it."""
        return self.control(op="post", body=body)

    def get(self, **params: Any) -> dict[str, Any]:
        return self.control(op="get", params=params)

    def fail(self, action: str, times: int = 1) -> None:
        """The next `times` calls of an action fail before they reach the server."""
        self.control(op="fail", action=action, times=times)

    def break_tab(self, tab: str, times: int = 1) -> None:
        """The next `times` removals of rows from a tab fail inside the server."""
        self.control(op="break", tab=tab, times=times)

    def wipe(self, tabs: list[str] | None = None, drop: bool = False) -> None:
        """Lose the sheet: every row under the header of the given tabs (every tab but audit_access when
        none are given), or the tabs themselves when `drop` is set."""
        self.control(op="wipe", tabs=tabs, drop=drop)

    def break_write(self, tab: str, times: int = 1) -> None:
        """The next `times` writes of rows to a tab fail inside the server."""
        self.control(op="breakwrite", tab=tab, times=times)

    def cell(self, tab: str, row_id: str, column: str, value: Any) -> None:
        """Change one cell by hand, as someone editing the sheet would."""
        self.control(op="cell", tab=tab, id=row_id, column=column, value=value)

    def property(self, key: str, *value: Any) -> Any:
        """A Script Property of the stand-in: read it, or set it when a value is given (None removes it)."""
        return self.control(op="property", key=key, **({"value": value[0]} if value else {}))["value"]

    def sheet(self) -> _LiveSheet:
        return _LiveSheet(self.url)

    def tabs(self) -> dict[str, list[dict[str, Any]]]:
        """Every tab as a list of rows by header name."""
        with urllib.request.urlopen(f"{self.url}/tabs", timeout=30) as response:
            grids = json.loads(response.read().decode("utf-8"), parse_float=Decimal)["tabs"]
        return {name: [dict(zip(grid[0], row, strict=False)) for row in grid[1:]] for name, grid in grids.items() if grid}

    def backend(self, secret: str | None = None) -> Any:
        from sheets.backend import SheetBackend

        return SheetBackend(f"{self.url}/exec", lambda: self.token, self.secret if secret is None else secret)

    def balances(self) -> dict[str, str]:
        return {entry["account_id"]: entry["balance"] for entry in self.get(action="check_balances")["data"]["balances"]}

    def sources(self, connect: Callable[[], Any], rates: Any) -> Any:
        from sync.run import Sources

        return Sources(connect=connect, sheet=self.sheet, backend=self.backend, rates=rates, now=lambda: self.now)


@contextlib.contextmanager
def stand_in() -> Iterator[LiveLedger]:
    """A fresh stand-in sheet and its server, stopped afterwards."""
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    process = subprocess.Popen([node, str(SHEET_SERVER)], cwd=MODULE_ROOT.parents[2], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    try:
        assert process.stdout is not None
        started = json.loads(process.stdout.readline())
        yield LiveLedger(started["port"], started["token"], started["secret"], started["ids"])
    finally:
        process.kill()
        process.wait(timeout=10)


@pytest.fixture
def live() -> Iterator[LiveLedger]:
    """A fresh stand-in sheet and server for one test. Skipped when node is not installed."""
    with stand_in() as ledger_sheet:
        yield ledger_sheet
