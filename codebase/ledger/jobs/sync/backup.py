"""Copies of the database on this machine: every table as a CSV file with its headings, in a dated folder.

Two things write one: a factory reset before it empties the database (factory_reset.py), and the
nightly run after its sync (nightly.py). Only the nightly ones are ever removed, the oldest first.
"""

from __future__ import annotations

import os
import re
import shutil
from datetime import datetime
from pathlib import Path
from typing import Any

from psycopg2 import sql

from sync.reset import EMPTIED, row_counts

# In .gitignore: it holds real figures.
BACKUPS = Path(__file__).resolve().parents[1] / "backups"
NIGHTLY_KEPT = 30
_NIGHTLY = re.compile(r"^nightly-\d{8}-\d{6}$")


def write_tables(cursor: Any, folder: Path, name: str) -> Path | None:
    """Write every table under `folder`/`name`. None when there is nothing to keep. The folder gets its
    name only once every file is whole, and no earlier copy is ever replaced."""
    if not any(row_counts(cursor).values()):
        return None
    made = folder / name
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


def back_up_nightly(conn: Any, folder: Path, now: datetime) -> Path | None:
    """One copy of the whole database as it stands at one moment, then the oldest nightly copies go
    until NIGHTLY_KEPT are left. A copy a factory reset made is never touched."""
    try:
        with conn.cursor() as cursor:
            cursor.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
            made = write_tables(cursor, folder, f"nightly-{now:%Y%m%d-%H%M%S}")
    finally:
        conn.rollback()
    if made is not None:
        kept = sorted(path for path in folder.iterdir() if path.is_dir() and _NIGHTLY.match(path.name))
        for path in kept[:-NIGHTLY_KEPT]:
            shutil.rmtree(path)
    return made
