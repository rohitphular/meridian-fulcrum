"""Reset: clear the data on both sides so that real use starts from empty (task 18).

Not a step of a sync, and never run by one. It runs only from the terminal, as `make reset`, and only
when both of these were given on that command line:

    LEDGER_RESET=yes               the switch, in the environment
    CONFIRM='CLEAR ALL LEDGER DATA'   the confirmation, typed out

The sheet's server has a switch of its own (the Script Property LEDGER_RESET_ALLOWED, which it removes
after a run), so the owner has to mean it in two places.

PostgreSQL: every synced table, sync_state, sync_checks and reports are emptied in one transaction; the
schema and the migration history stay. The sheet: its server empties the data tabs, puts the five lists
back to the seed and keeps exchange_rates, settings and audit_access. PostgreSQL is committed only once
the sheet's server has done its part, so a refusal there leaves both sides exactly as they were. The
next sync copies the lists, the rates and the settings back from the sheet.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from psycopg2 import sql
from py_logging import get_logger

from database.tables import TABLES

logger = get_logger(__name__)

SWITCH = "LEDGER_RESET"
SWITCH_ON = "yes"
# The same words the sheet's server asks for (RESET_CONFIRM_TEXT in api/app-config.gs).
CONFIRM_TEXT = "CLEAR ALL LEDGER DATA"
# Everything the job keeps in PostgreSQL apart from the schema itself and the migration history.
EMPTIED: tuple[str, ...] = (*TABLES, "sync_state", "sync_checks", "reports")


class ResetRefused(RuntimeError):
    """The reset was not asked for in full. The message is safe to show; nothing was changed."""


def refusal(switch: str | None, confirm: str | None) -> str | None:
    """Why the reset may not run, or None when both the switch and the confirmation were given."""
    if switch != SWITCH_ON:
        return f"Nothing was cleared. Set {SWITCH}={SWITCH_ON} on the command line to allow it."
    if confirm != CONFIRM_TEXT:
        return f"Nothing was cleared. Give the confirmation exactly: CONFIRM='{CONFIRM_TEXT}'."
    return None


def row_counts(cursor: Any) -> dict[str, int]:
    counts = {}
    for table in EMPTIED:
        cursor.execute(sql.SQL("SELECT count(*) FROM {}").format(sql.Identifier(table)))
        counts[table] = cursor.fetchone()[0]
    return counts


def reset(connect: Callable[[], Any], backend: Callable[[], Any], switch: str | None, confirm: str | None) -> dict[str, dict[str, int]]:
    """Clear both sides. Returns the rows removed per PostgreSQL table and per sheet tab.

    Raises ResetRefused before anything is opened when the switch or the confirmation is missing, and
    BackendError, with PostgreSQL rolled back, when the sheet's server refuses or cannot be reached."""
    reason = refusal(switch, confirm)
    if reason is not None:
        logger.warning("reset: refused=true")
        raise ResetRefused(reason)
    conn = connect()
    try:
        with conn.cursor() as cursor:
            removed = row_counts(cursor)
            cursor.execute(sql.SQL("TRUNCATE TABLE {}").format(sql.SQL(", ").join(map(sql.Identifier, EMPTIED))))
        sheet = backend().reset_data(confirm)
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
    logger.info(f"reset: complete=true postgres_tables={len(removed)} postgres_rows={sum(removed.values())} sheet_tabs={len(sheet)} sheet_rows={sum(sheet.values())}")
    return {"postgres": removed, "sheet": sheet}
