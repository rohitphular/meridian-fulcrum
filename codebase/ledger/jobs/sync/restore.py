"""Restore: write the sheet's tabs again from PostgreSQL, for a sheet that was lost or damaged.

Not a step of a sync, and never run by one. It runs only from the terminal, as `make restore`, and
only when both of these were given on that command line:

    LEDGER_RESTORE=yes               the switch, in the environment
    CONFIRM='RESTORE LEDGER SHEET'   the confirmation, typed out

The sheet's server has a switch of its own (the Script Property LEDGER_RESTORE_ALLOWED, which it
removes after a run), and it fills only tabs that are empty under their header row, so a restore can
never write over anything.

What goes back is what the sheet holds between syncs, not the whole history:

    transactions, their beneficiary rows   from the cut-off on
    exchange_rates                         from each currency's latest rate on or before the cut-off
    account_checkpoints                    the rows at the cut-off
    every other tab                        every row
    reports                                as the last sync made them
    older_transactions                     every transaction before the cut-off, for the search over all months

Each row keeps its id, created_at, updated_at and deleted_at, so the sync that follows finds nothing
to copy and Verify passes. PostgreSQL is only read: the connection is read-only and nothing is
committed. Anything entered in the sheet after the last sync was never in PostgreSQL and does not
come back. audit_access, the sheet's own sign-in log, is not copied and starts again.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import date
from decimal import Decimal
from typing import Any

from py_logging import get_logger

import database.store as store
from database.tables import TABLES, columns
from reports.archive import ARCHIVE
from reports.build import older_transactions
from sheets.backend import BackendError, stamp_text
from sync.verify import compare_balances

logger = get_logger(__name__)

SWITCH = "LEDGER_RESTORE"
SWITCH_ON = "yes"
# The same words the sheet's server asks for (RESTORE_CONFIRM_TEXT in api/app-config.gs).
CONFIRM_TEXT = "RESTORE LEDGER SHEET"

Cell = str | int | float | bool


class RestoreRefused(RuntimeError):
    """The restore was not asked for in full, or there is nothing to restore from. The message is safe
    to show; nothing was written."""


def refusal(switch: str | None, confirm: str | None) -> str | None:
    """Why the restore may not run, or None when both the switch and the confirmation were given."""
    if switch != SWITCH_ON:
        return f"Nothing was written. Set {SWITCH}={SWITCH_ON} on the command line to allow it."
    if confirm != CONFIRM_TEXT:
        return f"Nothing was written. Give the confirmation exactly: CONFIRM='{CONFIRM_TEXT}'."
    return None


def cell(value: Any, kind: str) -> Cell:
    """A value from PostgreSQL as the cell the sheet's server wrote for it: nothing is "", an amount, a
    rate or a count is a number, a day is yyyy-MM-dd, a local date-time yyyy-MM-ddTHH:mm:ss, an
    instant is UTC with milliseconds, and text is as it is."""
    if value is None:
        return ""
    if kind == "boolean":
        return bool(value)
    if kind in ("money", "rate", "number", "whole"):
        number = Decimal(value)
        return int(number) if number == number.to_integral_value() else float(number)
    if kind == "date":
        return value.isoformat()
    if kind == "wall":
        return value.strftime("%Y-%m-%dT%H:%M:%S")
    if kind == "utc":
        return stamp_text(value)
    return str(value)


def tab(table: str, rows: list[dict[str, Any]]) -> dict[str, Any]:
    """A table's rows as the server takes a tab: its column names, then one list of cells per row."""
    kinds = columns(table)
    return {"columns": list(kinds), "rows": [[cell(row[name], kind) for name, kind in kinds.items()] for row in rows]}


def read(conn: Any) -> tuple[date | None, dict[str, dict[str, Any]], list[tuple[str, str, Any, dict[str, Any]]]]:
    """The cut-off, every tab's rows and the reports, as PostgreSQL holds them now. Only reads."""
    try:
        with conn.cursor() as cursor:
            cutoff = store.checkpoint_cutoff(cursor)
            tabs = {table: tab(table, store.window_rows(cursor, table, cutoff)) for table in TABLES}
            reports = store.reports(cursor)
            return cutoff, tabs, reports
    finally:
        conn.rollback()


def restore(connect: Callable[[], Any], backend: Callable[[], Any], switch: str | None, confirm: str | None) -> dict[str, Any]:
    """Fill the sheet's tabs from PostgreSQL. Returns {"written": rows per tab, "skipped": tabs that
    already held their rows, "cutoff": the cut-off or None}.

    Raises RestoreRefused before anything is opened when the switch or the confirmation is missing,
    and when PostgreSQL holds no rows at all; BackendError when the sheet's server refuses or cannot
    be reached; VerifyFailure when the sheet's balances, after the write, are not PostgreSQL's."""
    reason = refusal(switch, confirm)
    if reason is not None:
        logger.warning("restore: refused=true")
        raise RestoreRefused(reason)
    conn = connect()
    try:
        # PostgreSQL is the only copy there is at this point: nothing here may change it.
        conn.set_session(readonly=True)
        cutoff, tabs, reports = read(conn)
        if not any(found["rows"] for found in tabs.values()):
            logger.warning("restore: refused=true reason=postgres_empty")
            raise RestoreRefused("Nothing was written. Postgres holds no rows to restore from.")
        result = backend().restore_data(confirm, cutoff, tabs, reports)
        with conn.cursor() as cursor:
            expected, names = store.balances(cursor), store.account_names(cursor)
        conn.rollback()
        compare_balances(backend().check_balances(), expected, names)
        made = next((payload for key, _, _, payload in reports if key == ARCHIVE), None)
        if made is not None:
            # Everything the app counts is back by now. This tab only serves the search over all months
            # and the next sync writes it anyway, so a restore does not fail for it.
            try:
                backend().write_archive(older_transactions(conn, date.today(), made["display_currency"]))
            except BackendError as error:
                logger.warning(f"restore: older_transactions=false error={error}")
    finally:
        conn.rollback()
        conn.close()
    written, skipped = result["written"], result["skipped"]
    logger.info(f"restore: complete=true cutoff={cutoff.isoformat() if cutoff else '-'} tabs={len(written)} rows={sum(written.values())} skipped={len(skipped)} accounts={len(expected)}")
    return {"written": written, "skipped": skipped, "cutoff": cutoff}
