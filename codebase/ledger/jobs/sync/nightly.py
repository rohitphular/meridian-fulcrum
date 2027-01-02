"""The nightly run: one sync, then one copy of the database (`make ledger-nightly-on` schedules it).

How a run ended is kept in one small file, beside the copies, so it is there to read even when
PostgreSQL is not: the Sync card shows it, and cicd/nightly.py, which starts the run, reads it to
decide whether to run at all. A sign-in that was refused holds the nightly run back until the owner
starts it again: three refusals lock the address, and asking again at the next hour would spend them.
"""

from __future__ import annotations

import json
import os
from collections.abc import Callable
from datetime import datetime
from pathlib import Path
from typing import Any

from py_logging import get_logger

from sheets.backend import BackendError
from sync.backup import NIGHTLY_KEPT, back_up_nightly
from sync.run import DONE, Sources, run_sync, summary

logger = get_logger(__name__)

STATUS_FILE = "nightly.json"
HELD = " The nightly run waits until you start it again with make ledger-nightly-on."


def write_status(folder: Path, now: datetime, ok: bool, text: str, held: bool = False) -> None:
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    part = folder / (STATUS_FILE + ".part")
    part.write_text(json.dumps({"at": now.astimezone().isoformat(timespec="seconds"), "ok": ok, "held": held, "text": text}), encoding="utf-8")
    os.replace(part, folder / STATUS_FILE)


def read_status(folder: Path) -> dict[str, Any] | None:
    """How the last nightly run ended, or None when there was none or the file cannot be read."""
    try:
        status = json.loads((folder / STATUS_FILE).read_text(encoding="utf-8"))
        return {"at": datetime.fromisoformat(status["at"]), "ok": status["ok"] is True, "held": status["held"] is True, "text": str(status["text"])}
    except (OSError, ValueError, KeyError, TypeError):
        return None


def nightly(sources: Sources, session: Callable[[], str], now: datetime, folder: Path) -> bool:
    """Sign in, sync, copy. True when both the sync and the copy were made. A sync that failed is still
    followed by a copy: what is in PostgreSQL is worth keeping whatever the sheet said."""
    held = False
    try:
        session()
        steps = run_sync(sources)
        synced, text = all(step["status"] == DONE for step in steps), summary(steps)
    except BackendError as error:
        # Written to be shown, and the only one raised here is the sign-in's.
        synced, text, held = False, str(error) + (HELD if error.refused else ""), error.refused
    conn = sources.connect()
    try:
        made = back_up_nightly(conn, folder, now, sources.tools)
        copied, copy_text = True, "Nothing to back up yet." if made is None else f"Backed up; the last {NIGHTLY_KEPT} are kept."
    except Exception as error:
        logger.error(f"nightly: error={type(error).__name__} step=backup")
        copied, copy_text = False, "The backup could not be written."
    finally:
        conn.close()
    write_status(folder, now, synced and copied, f"{text} {copy_text}", held)
    logger.info(f"nightly: synced={synced} copied={copied} held={held}")
    return synced and copied
