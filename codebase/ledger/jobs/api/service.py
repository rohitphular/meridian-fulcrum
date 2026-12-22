"""What the local API answers: the sync card's figures, one sync at a time, and the months in PostgreSQL.

No HTTP here. Each method returns the body to send: {"ok": True, "data": ...} or
{"ok": False, "error": code, "message": sentence}. The words the app shows are written here; the app
draws them as they are.
"""

from __future__ import annotations

import threading
from collections.abc import Callable
from datetime import datetime
from decimal import Decimal
from typing import Any

from py_logging import get_logger

import database.store as store
from database.tables import TABLES, TRANSACTIONS
from sheets.client import read_tables
from sync.pull import count_text, waiting
from sync.run import DONE, Sources, run_sync, summary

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


class SyncService:
    """`connect` opens a PostgreSQL connection, `sheet` the Google Sheet; `balances(token)` asks the
    sheet's server for its balances with the session the app sent."""

    def __init__(self, connect: Callable[[], Any], sheet: Callable[[], Any], balances: Callable[[str], dict[str, Decimal]]) -> None:
        self._connect, self._sheet, self._balances = connect, sheet, balances
        self._lock = threading.Lock()
        self._steps: list[dict[str, str]] = []
        self._message = ""

    def _run_state(self, running: bool) -> Body:
        return {"running": running, "steps": [dict(step) for step in self._steps], "message": "" if running else self._message}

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
            finally:
                conn.rollback()
                conn.close()
        except Exception as error:
            logger.error(f"status: error={type(error).__name__} source=postgres")
            return fail("database_unavailable", "Postgres could not be reached. Start it, check its settings, then try again.")
        try:
            pending = waiting(read_tables(self._sheet()), cursors)
        except Exception as error:
            logger.error(f"status: error={type(error).__name__} source=sheet")
            return fail("sheet_unavailable", "The sheet could not be read with the service account. Check its key and that the sheet is shared with it, then try again.")
        runs = [entry["last_run_at"] for entry in state.values() if entry["last_run_at"] is not None]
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
            {"label": "Last synced", "text": moment_text(max(runs) if runs else None)},
        ]
        logger.info(f"status: tables={len(tables)} waiting={sum(pending.values())}")
        return {"ok": True, "data": {"rows": rows, "tables": tables, "sync": self._run_state(False)}}

    def sync(self, token: str) -> Body:
        """Run the steps. A second call while one runs is answered `sync_running` at once."""
        if not self._lock.acquire(blocking=False):
            return fail("sync_running", "A sync is already running. Wait for it to finish.")
        try:
            self._message = ""

            def progress(steps: list[dict[str, str]]) -> None:
                self._steps = steps

            steps = run_sync(Sources(connect=self._connect, sheet=self._sheet, balances=lambda: self._balances(token)), progress)
            self._steps, self._message = steps, summary(steps)
            return {"ok": True, "data": {"passed": all(step["status"] == DONE for step in steps), "steps": steps, "message": self._message}}
        finally:
            self._lock.release()

    def months(self) -> Body:
        """The months that have transactions in PostgreSQL, newest first."""
        try:
            conn = self._connect()
            try:
                with conn.cursor() as cursor:
                    found = store.months(cursor)
            finally:
                conn.rollback()
                conn.close()
        except Exception as error:
            logger.error(f"months: error={type(error).__name__}")
            return fail("database_unavailable", "Postgres could not be reached. Start it, check its settings, then try again.")
        return {"ok": True, "data": {"months": found}}
