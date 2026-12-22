"""Step 4, Checkpoint: when a new month has moved the cut-off, give each account its balance at the new
cut-off, worked out from the full history in PostgreSQL, and replace the sheet's checkpoint rows.

The sheet's server writes the rows only if no balance changes (write_checkpoints in
api/window-core.gs). This step then reads them back, takes them into PostgreSQL's history, and checks
every balance again. Nothing is pruned here: that is step 5, and only after this has passed.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Any

from py_logging import get_logger

import database.store as store
from core.window import cutoff_for, day_text
from database.tables import CHECKPOINTS
from sheets.rows import Row, live
from sync.pull import count_text, pull_table
from sync.verify import compare_balances, sheet_cutoff

logger = get_logger(__name__)


class StepFailure(Exception):
    """A step that stopped itself. The message was written to be shown."""


def checkpoint(conn: Any, sheet: Any, backend: Any, checkpoints: list[Row], today: date) -> tuple[str, date | None]:
    """Returns the sentence for the step and the cut-off the sheet now has (None when it has none).

    `checkpoints` are the sheet's checkpoint rows as Pull read them.
    """
    current = sheet_cutoff(checkpoints)
    target = cutoff_for(today)
    if current is not None and target <= current:
        logger.info(f"checkpoint: moved=false cutoff={current.isoformat()}")
        return f"Cut-off unchanged ({day_text(current)})", current

    keep = sorted({row["account_id"] for row in live(checkpoints) if row["account_id"] is not None})
    try:
        with conn.cursor() as cursor:
            balances: dict[str, Decimal] = store.checkpoint_balances(cursor, target, keep)
    finally:
        conn.rollback()
    if not balances:
        logger.info(f"checkpoint: moved=false target={target.isoformat()} accounts=0")
        return f"No account has history before {day_text(target)}: nothing to move out of the sheet", current

    backend.write_checkpoints(target, balances)

    # Written and verified: the sheet must now hold exactly these rows, and every balance must still
    # agree with PostgreSQL, before anything may be pruned.
    stored = live(pull_table(conn, sheet, CHECKPOINTS))
    if {row["account_id"]: (row["checkpoint_on"], row["balance"]) for row in stored} != {account: (target, balance) for account, balance in balances.items()} or len(stored) != len(balances):
        logger.error("checkpoint: passed=false reason=sheet_rows_differ")
        raise StepFailure("The checkpoints in the sheet are not the ones that were sent. Nothing was pruned; sync again.")
    try:
        with conn.cursor() as cursor:
            expected, names = store.balances(cursor), store.account_names(cursor)
    finally:
        conn.rollback()
    compare_balances(backend.check_balances(), expected, names)
    logger.info(f"checkpoint: moved=true cutoff={target.isoformat()} accounts={len(balances)}")
    return f"{count_text(len(balances), 'account balance', 'account balances')} written at {day_text(target)}", target
