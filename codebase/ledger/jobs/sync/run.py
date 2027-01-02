"""Sync now: the steps in order. A failed step stops the run; the steps after it are not run.

    1 Pull        copy what changed in the sheet to PostgreSQL (after a factory reset, empty PostgreSQL first)
    2 Verify      PostgreSQL holds what the sheet holds
    3 Rates       fetch every day that has no rate set, into both sides
    4 Checkpoint  when a new month has moved the cut-off, write each account's balance at it
    5 Prune       remove from the sheet what is before the cut-off
    6 Reports     work the reports out from the full history and replace them in the sheet

Prune is the only step that removes anything. It can run only after Pull and Verify have passed in the
same run and after the checkpoints are written and verified: the order below is the guard, and a step
that raises ends the run. Reports come last for the same reason: they are made only when every earlier
step passed, so always after the rates backfill.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from py_logging import get_logger

import database.store as store
from core.window import today_in
from database.tables import CHECKPOINTS
from rates.source import RatesSourceError
from sheets.backend import BackendError
from sheets.check import check, problems_text, stop_if_refused
from sheets.client import read_tables
from sheets.rows import SheetRowError, Tables
from sync.backup import BACKUPS
from sync.checkpoint import StepFailure, checkpoint
from sync.dump import DumpFailure, PostgresTools
from sync.factory_reset import finish_factory_reset
from sync.prune import prune
from sync.pull import count_text, pull, pull_text
from sync.rates import RateSource, backfill_rates
from sync.reports import reports
from sync.verify import VerifyFailure, verify

logger = get_logger(__name__)

# key, the name shown.
STEPS = (("pull", "Pull"), ("verify", "Verify"), ("rates", "Rates"), ("checkpoint", "Checkpoint"), ("prune", "Prune"), ("reports", "Reports"))

WAITING, RUNNING, DONE, FAILED, NOT_RUN = "waiting", "running", "done", "failed", "not_run"
_STATUS_TEXT = {WAITING: "Waiting", RUNNING: "Running\u2026", NOT_RUN: "Not run"}
# Failures whose message was written to be shown. Anything else is reported without its detail.
_SHOWN = (SheetRowError, VerifyFailure, BackendError, RatesSourceError, StepFailure, DumpFailure)
BALANCE_CHECK = "balances"
# When the last run began, when one last finished every step, and where one last stopped: kept in
# sync_checks for the Sync card, which says "Last synced" only of a run that finished.
RUN_STARTED, RUN_COMPLETED, RUN_FAILED = "run_started", "run_completed", "run_failed"
DATABASE_CLEARED = "The database was backed up and cleared after the factory reset. "
BALANCES_AGREE = "Sheet and Postgres agree on every account"


@dataclass(frozen=True)
class Sources:
    """What a run works with. Each is a function so a run opens what it needs and nothing sooner.

    `backend` is the sheet's own server (sheets.backend.SheetBackend); `rates` fetches whole rate sets
    for a span of days; `now` is the clock, for tests.
    """

    connect: Callable[[], Any]
    sheet: Callable[[], Any]
    backend: Callable[[], Any]
    rates: RateSource
    now: Callable[[], datetime] | None = None
    # Where the database is written before a factory reset empties it.
    backups: Path = BACKUPS
    # What writes the whole database to one file. None only in tests: then a copy is its CSV files.
    tools: PostgresTools | None = None


def blank_steps() -> list[dict[str, str]]:
    return [{"key": key, "name": name, "status": WAITING, "text": _STATUS_TEXT[WAITING]} for key, name in STEPS]


def summary(steps: list[dict[str, str]]) -> str:
    failed = next((step for step in steps if step["status"] == FAILED), None)
    return "Sync finished. Every step succeeded." if failed is None else f"Sync stopped at {failed['name']}. Nothing after it was run."


def _failure_text(error: Exception) -> str:
    """What the screen says about a failed step. Only messages written to be shown are passed on."""
    if isinstance(error, _SHOWN):
        return str(error)
    diag = getattr(error, "diag", None)
    if diag is not None and getattr(diag, "constraint_name", None):
        return f"Postgres refused a row in {diag.table_name}: it breaks the rule {diag.constraint_name}. Nothing was copied."
    if diag is not None and getattr(diag, "column_name", None):
        return f"Postgres refused a row in {diag.table_name}: {diag.column_name} is empty. Nothing was copied."
    return "It could not be completed, and nothing was changed. The job's log has the reason."


def _failure_log(error: Exception) -> str:
    """The error's type, and for a database refusal its code, table and rule. Never a row's values."""
    diag = getattr(error, "diag", None)
    detail = "" if diag is None else f" pgcode={getattr(error, 'pgcode', None)} table={getattr(diag, 'table_name', None)} constraint={getattr(diag, 'constraint_name', None)}"
    return f"error={type(error).__name__}{detail}"


def _record_balance_check(conn: Any, passed: bool, detail: str) -> None:
    """Keep the outcome for the Sync card. Never fails a run: the check itself already has its answer."""
    try:
        with conn.cursor() as cursor:
            store.record_check(cursor, BALANCE_CHECK, passed, detail)
        conn.commit()
    except Exception as error:
        conn.rollback()
        logger.warning(f"_record_balance_check: error={type(error).__name__}")


def _record_run(conn: Any, key: str, passed: bool, detail: str = "") -> None:
    """Keep where a run has got to, for the Sync card. Never fails a run."""
    try:
        with conn.cursor() as cursor:
            store.record_check(cursor, key, passed, detail)
        conn.commit()
    except Exception as error:
        conn.rollback()
        logger.warning(f"_record_run: error={type(error).__name__} key={key}")


class SyncRunning(StepFailure):
    """Another sync holds the lock: this one did nothing."""


def _only_one(conn: Any) -> None:
    """One sync at a time, whoever started it: the button, the terminal or the nightly run. The lock
    belongs to the connection, so it goes with it however the run ends."""
    with conn.cursor() as cursor:
        cursor.execute("SELECT pg_try_advisory_lock(hashtext('ledger-sync'))")
        held = cursor.fetchone()[0]
    # A lock of this kind outlives the transaction it was taken in.
    conn.rollback()
    if held is not True:
        raise SyncRunning("Another sync is running. Wait for it to finish, then try again.")


def _let_go(conn: Any) -> None:
    """Give the lock back before the connection closes: PostgreSQL may take a moment to notice that one
    has gone, and the next sync, asked for at once, would be told that this one is still running."""
    try:
        conn.rollback()
        with conn.cursor() as cursor:
            cursor.execute("SELECT pg_advisory_unlock_all()")
        conn.rollback()
    except Exception as error:
        logger.warning(f"_let_go: error={type(error).__name__}")


def check_sheet(conn: Any, tables: Tables) -> str:
    """Every row of the sheet against the rules, before one is copied. Raises when PostgreSQL would refuse any; returns what to
    say about the rest, which are copied as they stand."""
    try:
        with conn.cursor() as cursor:
            problems = check(tables, lambda table, columns, among: store.kept_values(cursor, table, columns, among))
    finally:
        conn.rollback()
    stop_if_refused(problems)
    return "" if not problems else f". {count_text(len(problems), 'row needs', 'rows need')} a look in the sheet: {problems_text(problems)}"


def run_sync(sources: Sources, on_progress: Callable[[list[dict[str, str]]], None] | None = None) -> list[dict[str, str]]:
    """Run every step; return each step's key, name, status and result text."""
    steps = blank_steps()

    def tell() -> None:
        if on_progress is not None:
            on_progress([dict(step) for step in steps])

    def mark(index: int, status: str, text: str | None = None) -> None:
        steps[index]["status"] = status
        steps[index]["text"] = _STATUS_TEXT[status] if text is None else text
        tell()

    logger.info("run_sync: start=true")
    conn = None
    index = 0
    try:
        mark(0, RUNNING)
        conn = sources.connect()
        _only_one(conn)
        _record_run(conn, RUN_STARTED, True)
        backend = sources.backend()
        # Before the sheet is read: after a factory reset the database is emptied first (factory_reset.py).
        cleared = finish_factory_reset(conn, backend, sources.backups, sources.tools)
        if cleared:
            _record_run(conn, RUN_STARTED, True)
        sheet = sources.sheet()
        tables = read_tables(sheet)
        doubtful = check_sheet(conn, tables)
        mark(0, DONE, (DATABASE_CLEARED if cleared else "") + pull_text(pull(conn, tables)) + doubtful)

        index = 1
        mark(1, RUNNING)
        mark(1, DONE, verify(conn, tables, backend.check_balances()))
        _record_balance_check(conn, True, BALANCES_AGREE)

        index = 2
        mark(2, RUNNING)
        # One clock reading for the run: today in the home timezone, and the instant every report carries.
        now = datetime.now(UTC) if sources.now is None else sources.now()
        now = now.replace(microsecond=now.microsecond // 1000 * 1000)
        try:
            with conn.cursor() as cursor:
                today = today_in(store.setting(cursor, "home_timezone"), now)
        finally:
            conn.rollback()
        mark(2, DONE, backfill_rates(conn, sheet, backend, sources.rates, today))

        index = 3
        mark(3, RUNNING)
        text, cutoff = checkpoint(conn, sheet, backend, tables[CHECKPOINTS], today)
        mark(3, DONE, text)

        index = 4
        mark(4, RUNNING)
        mark(4, DONE, prune(conn, sheet, backend, cutoff))

        index = 5
        mark(5, RUNNING)
        mark(5, DONE, reports(conn, backend, today, now))
        _record_run(conn, RUN_COMPLETED, True)
    except Exception as error:
        logger.error(f"run_sync: step={steps[index]['key']} passed=false {_failure_log(error)}")
        if conn is not None:
            conn.rollback()
            if isinstance(error, VerifyFailure) and error.what == "the balance":
                _record_balance_check(conn, False, str(error))
            # Nothing about the run that is going is overwritten by one that could not start.
            if not isinstance(error, SyncRunning):
                _record_run(conn, RUN_FAILED, False, f"Stopped at {steps[index]['name']}")
        mark(index, FAILED, _failure_text(error))
        for later in range(index + 1, len(steps)):
            mark(later, NOT_RUN)
    finally:
        if conn is not None:
            _let_go(conn)
            conn.close()
    logger.info(f"run_sync: complete=true passed={all(step['status'] == DONE for step in steps)}")
    return steps
