"""Sync now: the steps in order. A failed step stops the run; the steps after it are not run."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

from py_logging import get_logger

from sheets.backend import BackendError
from sheets.client import read_tables
from sheets.rows import SheetRowError
from sync.pull import pull, pull_text
from sync.verify import VerifyFailure, verify

logger = get_logger(__name__)

# key, the name shown. Tasks 16 and 17 add Rates, Checkpoint, Prune and Reports after these.
STEPS = (("pull", "Pull"), ("verify", "Verify"))

WAITING, RUNNING, DONE, FAILED, NOT_RUN = "waiting", "running", "done", "failed", "not_run"
_STATUS_TEXT = {WAITING: "Waiting", RUNNING: "Running\u2026", NOT_RUN: "Not run"}
# Failures whose message was written to be shown. Anything else is reported without its detail.
_SHOWN = (SheetRowError, VerifyFailure, BackendError)


@dataclass(frozen=True)
class Sources:
    """Where a run reads from. Each is a function so a run opens what it needs and nothing sooner."""

    connect: Callable[[], Any]
    sheet: Callable[[], Any]
    balances: Callable[[], dict[str, Decimal]]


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
    return "It could not be completed, and nothing was changed. The job's log has the reason."


def _failure_log(error: Exception) -> str:
    """The error's type, and for a database refusal its code, table and rule. Never a row's values."""
    diag = getattr(error, "diag", None)
    detail = "" if diag is None else f" pgcode={getattr(error, 'pgcode', None)} table={getattr(diag, 'table_name', None)} constraint={getattr(diag, 'constraint_name', None)}"
    return f"error={type(error).__name__}{detail}"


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
        tables = read_tables(sources.sheet())
        mark(0, DONE, pull_text(pull(conn, tables)))
        index = 1
        mark(1, RUNNING)
        mark(1, DONE, verify(conn, tables, sources.balances()))
    except Exception as error:
        logger.error(f"run_sync: step={steps[index]['key']} passed=false {_failure_log(error)}")
        mark(index, FAILED, _failure_text(error))
        for later in range(index + 1, len(steps)):
            mark(later, NOT_RUN)
    finally:
        if conn is not None:
            conn.close()
    logger.info(f"run_sync: complete=true passed={all(step['status'] == DONE for step in steps)}")
    return steps
