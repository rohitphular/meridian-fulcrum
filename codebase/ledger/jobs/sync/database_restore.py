"""A database made again from a backup (backup.py): to prove that a backup is good, or to go back to it.

    check    makes a database beside the real one, compares it with the backup's own figures, removes it
    replace  the same, and then gives it the real one's name. The real one is kept under another name

The copy is filled and compared before anything that is in use is touched, and the real database is
renamed, never emptied or dropped: a bad backup changes nothing, and a good one put back by mistake can
be undone. Replacing runs only from the terminal, with both of these given on that command line:

    LEDGER_DATABASE_RESTORE=yes         the switch, in the environment
    CONFIRM='REPLACE LEDGER DATABASE'   the confirmation, typed out

The sheet is not touched. The sync that follows copies into the database whatever the sheet has since.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from datetime import datetime
from pathlib import Path
from typing import Any

from psycopg2 import sql
from py_logging import get_logger

from database.roles import give_rights
from sync.backup import DUMP, MANIFEST, figures
from sync.dump import PostgresTools

logger = get_logger(__name__)

SWITCH = "LEDGER_DATABASE_RESTORE"
SWITCH_ON = "yes"
CONFIRM_TEXT = "REPLACE LEDGER DATABASE"
# A database every server has: one cannot be made or renamed from inside itself.
_ELSEWHERE = "postgres"
# PostgreSQL cuts a name at 63: what is added to one (_before_ and the time) has to fit.
_ROOM = 40


class DatabaseRestoreRefused(RuntimeError):
    """The message is safe to show. The database in use is as it was."""


def refusal(switch: str | None, confirm: str | None) -> str | None:
    """Why the database may not be replaced, or None when both the switch and the confirmation were given."""
    if switch != SWITCH_ON:
        return f"Nothing was replaced. Set {SWITCH}={SWITCH_ON} on the command line to allow it."
    if confirm != CONFIRM_TEXT:
        return f"Nothing was replaced. Give the confirmation exactly: CONFIRM='{CONFIRM_TEXT}'."
    return None


def newest(folder: Path) -> Path | None:
    """The latest backup that can be put back, whoever made it."""
    whole = [path for path in folder.iterdir() if path.is_dir() and not path.name.endswith(".part") and (path / DUMP).is_file()] if folder.is_dir() else []
    return max(whole, key=lambda path: (path / DUMP).stat().st_mtime, default=None)


def _administer(connect_to: Callable[[str], Any], *statements: sql.Composable) -> None:
    conn = connect_to(_ELSEWHERE)
    try:
        conn.autocommit = True
        with conn.cursor() as cursor:
            for statement in statements:
                cursor.execute(statement)
    finally:
        conn.close()


def _drop(connect_to: Callable[[str], Any], database: str) -> None:
    _administer(connect_to, sql.SQL("DROP DATABASE IF EXISTS {}").format(sql.Identifier(database)))


def build(connect_to: Callable[[str], Any], tools: PostgresTools, backup: Path, database: str) -> dict[str, Any]:
    """Make `database` from the backup and compare it with the figures kept beside it. Returns them.
    A database that is not the backup's equal is removed again."""
    if not (backup / DUMP).is_file():
        raise DatabaseRestoreRefused(f"{backup.name} has no {DUMP}, so it cannot be put back in one go: it holds only the rows, as CSV files.")
    try:
        expected = json.loads((backup / MANIFEST).read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise DatabaseRestoreRefused(f"{backup.name} has no readable {MANIFEST}, so what comes back could not be compared with anything.") from error
    _administer(connect_to, sql.SQL("CREATE DATABASE {} TEMPLATE template0").format(sql.Identifier(database)))
    try:
        tools.restore(backup / DUMP, database)
        conn = connect_to(database)
        try:
            give_rights(conn)
            with conn.cursor() as cursor:
                found = figures(cursor)
        finally:
            conn.close()
        # Names and counts only: a balance is never put in a message that is logged.
        wrong = [table for table in sorted({*expected["rows"], *found["rows"]}) if expected["rows"].get(table) != found["rows"].get(table)]
        if wrong:
            raise DatabaseRestoreRefused(f"The copy does not have the rows the backup had in {', '.join(wrong)}.")
        if found["balances"] != expected["balances"]:
            raise DatabaseRestoreRefused("The copy has every row, but not every account's balance is the backup's.")
    except Exception:
        _drop(connect_to, database)
        raise
    return found


def check(connect_to: Callable[[str], Any], tools: PostgresTools, backup: Path, now: datetime) -> str:
    """Prove that a backup can be put back. Nothing in use is read or changed."""
    database = f"ledger_check_{now:%Y%m%d_%H%M%S}"
    found = build(connect_to, tools, backup, database)
    _drop(connect_to, database)
    logger.info(f"check: passed=true tables={len(found['rows'])} accounts={len(found['balances'])}")
    return f"{backup.name} is good: {sum(found['rows'].values()):,} rows in {len(found['rows'])} tables and {len(found['balances'])} balances came back the same."


def replace(connect_to: Callable[[str], Any], tools: PostgresTools, backup: Path, database: str, switch: str | None, confirm: str | None, now: datetime) -> str:
    """Put the backup in the real database's place, and keep the real one under a dated name."""
    reason = refusal(switch, confirm)
    if reason is not None:
        logger.warning("replace: refused=true")
        raise DatabaseRestoreRefused(reason)
    fresh, kept = f"ledger_new_{now:%Y%m%d_%H%M%S}", f"{database[:_ROOM]}_before_{now:%Y%m%d_%H%M%S}"
    found = build(connect_to, tools, backup, fresh)
    rename = sql.SQL("ALTER DATABASE {} RENAME TO {}")
    try:
        # Refused by PostgreSQL itself while anything (a sync, the local API) is connected to it.
        _administer(connect_to, rename.format(sql.Identifier(database), sql.Identifier(kept)))
    except Exception as error:
        _drop(connect_to, fresh)
        raise DatabaseRestoreRefused("Nothing was replaced: something is still connected to the database. Stop the sync and the local API (make ledger-serve), then try again.") from error
    try:
        _administer(connect_to, rename.format(sql.Identifier(fresh), sql.Identifier(database)))
    except Exception:
        _administer(connect_to, rename.format(sql.Identifier(kept), sql.Identifier(database)))
        _drop(connect_to, fresh)
        raise
    logger.info(f"replace: complete=true tables={len(found['rows'])} accounts={len(found['balances'])}")
    return f"{backup.name} is in place: {sum(found['rows'].values()):,} rows, {len(found['balances'])} balances, all as they were. What was there before is kept as {kept}. Run a sync now."
