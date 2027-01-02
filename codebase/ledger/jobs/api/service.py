"""What the local API answers: the sync card's figures, one sync at a time, the months in PostgreSQL, and
Home and Transactions for a month the sheet no longer holds.

No HTTP here. Each method returns the body to send: {"ok": True, "data": ...} or
{"ok": False, "error": code, "message": sentence}. The words the app shows are written here; the app
draws them as they are.
"""

from __future__ import annotations

import re
import threading
from collections.abc import Callable
from datetime import datetime
from pathlib import Path
from typing import Any

from py_logging import get_logger

import database.store as store
from core.window import today_in
from database.tables import TABLES, TRANSACTIONS
from sheets.client import read_tables
from sync.backup import BACKUPS
from sync.dump import PostgresTools
from sync.nightly import read_status
from sync.pull import count_text, waiting
from sync.rates import RateSource
from sync.run import BALANCE_CHECK, DONE, RUN_COMPLETED, RUN_FAILED, RUN_STARTED, Sources, run_sync, summary
from views.figures import MONTH_NAMES, load
from views.screens import home_view, transactions_view

logger = get_logger(__name__)

Body = dict[str, Any]


def fail(error: str, message: str) -> Body:
    return {"ok": False, "error": error, "message": message}


def waiting_text(counts: dict[str, int]) -> str:
    transactions = counts[TRANSACTIONS]
    others = sum(counts.values()) - transactions
    if transactions + others == 0:
        return "Nothing"
    parts = ([count_text(transactions, "transaction", "transactions")] if transactions > 0 else []) + (
        [count_text(others, "other row" if transactions > 0 else "row", "other rows" if transactions > 0 else "rows")] if others > 0 else []
    )
    return " and ".join(parts)


def moment_text(moment: datetime | None) -> str:
    """A time on this machine's clock: 'Tue 22 Dec 2026, 10:04'."""
    return "Never" if moment is None else f"{moment.astimezone():%a} {moment.astimezone().day} {moment.astimezone():%b %Y, %H:%M}"


def last_attempt_text(started: dict[str, Any] | None, completed: dict[str, Any] | None, failed: dict[str, Any] | None) -> str:
    """What to say about the last run when it did not finish: where it stopped and when, or that it was
    cut short (the job was closed, or the machine slept). "" when the last run finished, or none began."""
    if started is None or (completed is not None and completed["checked_at"] >= started["checked_at"]):
        return ""
    if failed is not None and failed["checked_at"] >= started["checked_at"]:
        return f"{failed['detail']}, {moment_text(failed['checked_at'])}. Nothing after that step was run."
    return f"Started {moment_text(started['checked_at'])} and did not finish. Sync again."


_MONTH = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")
_NO_DATABASE = ("database_unavailable", "Postgres could not be reached. Start it, check its settings, then try again.")


def older_option(month: str) -> dict[str, str]:
    """A month the sheet no longer holds, as the month picker shows it."""
    name = MONTH_NAMES[int(month[5:7]) - 1]
    return {"month": month, "label": f"{name} {month[:4]} (Postgres)", "short_label": f"{name[:3]} {month[:4]} \u00b7 PG"}


class SyncService:
    """`connect` opens a PostgreSQL connection, `sheet` the Google Sheet; `backend(token)` is the
    sheet's own server, asked with the session the app sent; `rates` fetches missing rate sets."""

    def __init__(
        self,
        connect: Callable[[], Any],
        sheet: Callable[[], Any],
        backend: Callable[[str], Any],
        rates: RateSource,
        now: Callable[[], datetime] | None = None,
        backups: Path | None = None,
        tools: PostgresTools | None = None,
    ) -> None:
        self._tools = tools
        self._backups = BACKUPS if backups is None else backups
        self._connect, self._sheet, self._backend, self._rates, self._now = connect, sheet, backend, rates, now
        self._lock = threading.Lock()
        self._steps: list[dict[str, str]] = []
        self._message = ""
        # How many runs this job has started since it was started itself. The app compares it with the
        # number it saw before pressing Sync now, to tell the run it asked for from an earlier one when
        # the answer to its request is lost.
        self._runs = 0

    def _run_state(self, running: bool) -> Body:
        return {"running": running, "runs": self._runs, "steps": [dict(step) for step in self._steps], "message": "" if running else self._message}

    def status(self) -> Body:
        """Per table: rows in PostgreSQL, the last pull and the rows waiting; and the last run's steps.

        While a sync runs only its steps are sent, so asking often costs neither a sheet read nor a query.
        """
        if self._lock.locked():
            return {"ok": True, "data": {"rows": [], "tables": [], "sync": self._run_state(True)}}
        try:
            conn = self._connect()
            try:
                with conn.cursor() as cursor:
                    counts, live_counts, state, cursors = store.row_counts(cursor), store.row_counts(cursor, live_only=True), store.sync_state(cursor), store.cursors(cursor)
                    check = store.last_check(cursor, BALANCE_CHECK)
                    started, completed, failed = (store.last_check(cursor, key) for key in (RUN_STARTED, RUN_COMPLETED, RUN_FAILED))
            finally:
                conn.rollback()
                conn.close()
        except Exception as error:
            logger.error(f"status: error={type(error).__name__} source=postgres")
            return fail("database_unavailable", "Postgres could not be reached. Start it, check its settings, then try again.")
        try:
            sheet_tables = read_tables(self._sheet())
        except Exception as error:
            logger.error(f"status: error={type(error).__name__} source=sheet")
            return fail("sheet_unavailable", "The sheet could not be read with the service account. Check its key and that the sheet is shared with it, then try again.")
        try:
            conn = self._connect()
            try:
                with conn.cursor() as cursor:
                    pending = waiting(cursor, sheet_tables)
            finally:
                conn.rollback()
                conn.close()
        except Exception as error:
            logger.error(f"status: error={type(error).__name__} source=postgres")
            return fail("database_unavailable", "Postgres could not be reached. Start it, check its settings, then try again.")
        runs = [entry["last_run_at"] for entry in state.values() if entry["last_run_at"] is not None]
        # A run that began is not a sync: "Last synced" is the last run that finished every step. A
        # database from before runs were recorded has only the time of its last pull to go by.
        recorded = started is not None or completed is not None
        synced_at = completed["checked_at"] if completed is not None else None if recorded else max(runs) if runs else None
        tables = [
            {
                "table_name": table,
                "rows": counts[table],
                "last_pulled_at": None if cursors[table] is None else cursors[table].isoformat(),
                "waiting": pending[table],
            }
            for table in TABLES
        ]
        rows = [
            {"label": "In Postgres", "text": f"{live_counts[TRANSACTIONS]:,}"},
            {"label": "Waiting to sync", "text": waiting_text(pending)},
            {"label": "Last synced", "text": moment_text(synced_at)},
        ]
        attempt = last_attempt_text(started, completed, failed)
        if attempt != "":
            rows.append({"label": "Last attempt", "text": attempt, "tone": "neg"})
        if check is not None:
            # The last comparison of every account's balance in the sheet with PostgreSQL's.
            rows.append({"label": "Balance check", "text": check["detail"], "tone": "pos" if check["passed"] else "neg"})
        night = read_status(self._backups)
        if night is not None:
            # How the last nightly run ended (sync/nightly.py): its sync and its copy of the database.
            rows.append({"label": "Nightly run", "text": f"{moment_text(night['at'])}. {night['text']}", "tone": "pos" if night["ok"] else "neg"})
        logger.info(f"status: tables={len(tables)} waiting={sum(pending.values())}")
        return {"ok": True, "data": {"rows": rows, "tables": tables, "sync": self._run_state(False)}}

    def sync(self, token: str) -> Body:
        """Run the steps. A second call while one runs is answered `sync_running` at once."""
        if not self._lock.acquire(blocking=False):
            return fail("sync_running", "A sync is already running. Wait for it to finish.")
        try:
            self._message = ""
            self._runs += 1

            def progress(steps: list[dict[str, str]]) -> None:
                self._steps = steps

            steps = run_sync(Sources(connect=self._connect, sheet=self._sheet, backend=lambda: self._backend(token), rates=self._rates, now=self._now, tools=self._tools), progress)
            self._steps, self._message = steps, summary(steps)
            return {"ok": True, "data": {"passed": all(step["status"] == DONE for step in steps), "steps": steps, "message": self._message}}
        finally:
            self._lock.release()

    def _read(self, what: str, query: Callable[[Any], Any]) -> Body:
        """Run a read against PostgreSQL and wrap its answer."""
        try:
            conn = self._connect()
            try:
                with conn.cursor() as cursor:
                    data = query(cursor)
            finally:
                conn.rollback()
                conn.close()
        except Exception as error:
            logger.error(f"{what}: error={type(error).__name__}")
            return fail(*_NO_DATABASE)
        return {"ok": True, "data": data}

    def months(self) -> Body:
        """The months that have transactions in PostgreSQL, newest first; and `older`, the ones before the
        cut-off, which the sheet no longer holds, as options for the month picker."""

        def query(cursor: Any) -> dict[str, Any]:
            found, cutoff = store.months(cursor), store.checkpoint_cutoff(cursor)
            first = None if cutoff is None else f"{cutoff:%Y-%m}"
            return {"months": found, "cutoff": None if cutoff is None else cutoff.isoformat(), "older": [older_option(month) for month in found if first is not None and month < first]}

        return self._read("months", query)

    def _view(self, what: str, month: str, build: Callable[[Any], dict[str, Any]]) -> Body:
        if not isinstance(month, str) or _MONTH.match(month) is None:
            return fail("invalid_month", "Choose a month to see.")

        def query(cursor: Any) -> dict[str, Any]:
            return build(load(cursor, today_in(store.setting(cursor, "home_timezone"), None if self._now is None else self._now())))

        body = self._read(what, query)
        if body["ok"] is True:
            logger.info(f"{what}: month={month} count={body['data']['count']}")
        return body

    def view_home(self, month: str) -> Body:
        """A month's Home figures from PostgreSQL, in the shape of the sheet's view_home."""
        return self._view("view_home", month, lambda book: home_view(book, month))

    def view_transactions(self, params: dict[str, str]) -> Body:
        """A month's transactions from PostgreSQL, in the shape of the sheet's view_transactions."""
        month = params.get("month", "")
        return self._view("view_transactions", month, lambda book: transactions_view(book, month, params))
