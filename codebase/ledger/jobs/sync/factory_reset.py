"""The database's half of a factory reset (the button in Settings, Data; api/reset-factory.gs).

The button clears the sheet at once and leaves a mark. A sync asks for it before it reads anything: with
the mark there, nothing may be pulled, verified, pruned or written back until the database is empty too,
or old months would come back from it, or an empty sheet would be taken for a damaged one.

The order, each step safe to run again after a cut at any point:

    1 every table is written to a folder of its own, and counted
    2 every table is emptied, and the reset's id is noted, in one transaction
    3 the sheet's server is told, and takes the mark away

A second run after a cut between 2 and 3 finds the id noted and goes straight to 3, so what a later
sync copied is never emptied, and a good backup is never followed by an empty one.
"""

from __future__ import annotations

import os
import shutil
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from psycopg2 import sql
from py_logging import get_logger

import database.store as store
from sheets.backend import BackendError
from sync.reset import EMPTIED, row_counts

logger = get_logger(__name__)

# In .gitignore: it holds real figures.
BACKUPS = Path(__file__).resolve().parents[1] / "backups"
APPLIED = "factory_reset"
CLEARING, CLEARED = "clearing", "cleared"
UNFINISHED = "A factory reset of the sheet did not finish. Open Settings, Data and press Factory reset again, then sync. Nothing was changed here."


def back_up(cursor: Any, folder: Path, reset_id: str, now: datetime) -> Path | None:
    """Write every table as CSV with its headings, under `folder`. None when there is nothing to keep.
    The folder gets its name only once every file is whole, and no earlier backup is ever replaced."""
    if not any(row_counts(cursor).values()):
        return None
    made = folder / f"factory-reset-{now:%Y%m%d-%H%M%S}-{reset_id[:8]}"
    part = made.with_name(made.name + ".part")
    shutil.rmtree(part, ignore_errors=True)
    part.mkdir(parents=True, mode=0o700)
    for table in EMPTIED:
        with (part / f"{table}.csv").open("w", encoding="utf-8", newline="") as file:
            cursor.copy_expert(sql.SQL("COPY {} TO STDOUT WITH (FORMAT csv, HEADER)").format(sql.Identifier(table)), file)
            file.flush()
            os.fsync(file.fileno())
    part.rename(made)
    return made


def finish_factory_reset(conn: Any, backend: Any, folder: Path = BACKUPS) -> bool:
    """Empty the database when the sheet was cleared by the button. True when it was."""
    reset_id, state = backend.check_reset()
    if state == "":
        return False
    if state != CLEARED:
        raise BackendError(UNFINISHED, refused=True)
    try:
        with conn.cursor() as cursor:
            applied = store.last_check(cursor, APPLIED)
            if applied is None or applied["detail"] != reset_id:
                # Nothing is written between the backup and the emptying.
                cursor.execute(sql.SQL("LOCK TABLE {} IN SHARE ROW EXCLUSIVE MODE").format(sql.SQL(", ").join(map(sql.Identifier, EMPTIED))))
                kept = back_up(cursor, folder, reset_id, datetime.now(UTC))
                cursor.execute(sql.SQL("TRUNCATE TABLE {}").format(sql.SQL(", ").join(map(sql.Identifier, EMPTIED))))
                store.record_check(cursor, APPLIED, True, reset_id)
                logger.info(f"finish_factory_reset: emptied=true tables={len(EMPTIED)} backup={kept is not None}")
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    backend.finish_reset(reset_id)
    return True
