"""Copies of the database on this machine, each a dated folder:

    ledger.dump     the whole database: tables, their rules, the migration history and every row (dump.py)
    manifest.json   how many rows each table has and every account's balance, to compare a restore with
    <table>.csv     every table once more, to read with anything

Three things write one: a factory reset before it empties the database (factory_reset.py), the nightly
run after its sync (nightly.py), and `make backup`. Only the nightly ones are ever removed, the oldest
first. database_restore.py makes a database from one again.
"""

from __future__ import annotations

import json
import os
import re
import shutil
from datetime import datetime
from pathlib import Path
from typing import Any

from psycopg2 import sql

import database.store as store
from sync.dump import PostgresTools
from sync.reset import EMPTIED, row_counts

# In .gitignore: it holds real figures.
BACKUPS = Path(__file__).resolve().parents[1] / "backups"
NIGHTLY_KEPT = 30
DUMP, MANIFEST = "ledger.dump", "manifest.json"
_NIGHTLY = re.compile(r"^nightly-\d{8}-\d{6}$")


def figures(cursor: Any) -> dict[str, dict[str, Any]]:
    """What two copies of the database must agree on: the rows of each table, and every balance."""
    return {"rows": row_counts(cursor), "balances": {account: str(amount) for account, amount in sorted(store.balances(cursor).items())}}


def write_tables(cursor: Any, folder: Path, name: str, tools: PostgresTools | None = None) -> Path | None:
    """Write the database under `folder`/`name`. None when there is nothing to keep. The folder gets its
    name only once every file is whole, and no earlier copy is ever replaced.

    Without `tools` only the CSV files and the manifest are written: for tests, where nothing is kept."""
    found = figures(cursor)
    if not any(found["rows"].values()):
        return None
    made = folder / name
    part = made.with_name(made.name + ".part")
    shutil.rmtree(part, ignore_errors=True)
    part.mkdir(parents=True, mode=0o700)
    if tools is not None:
        # The dump is made by another program over a connection of its own: it is told to read the
        # database as it is at this moment, here.
        cursor.execute("SELECT pg_export_snapshot(), current_database()")
        snapshot, database = cursor.fetchone()
        tools.dump(database, snapshot, part / DUMP)
    for table in EMPTIED:
        with (part / f"{table}.csv").open("w", encoding="utf-8", newline="") as file:
            cursor.copy_expert(sql.SQL("COPY {} TO STDOUT WITH (FORMAT csv, HEADER)").format(sql.Identifier(table)), file)
            file.flush()
            os.fsync(file.fileno())
    with (part / MANIFEST).open("w", encoding="utf-8") as file:
        json.dump(found, file, indent=1)
        file.flush()
        os.fsync(file.fileno())
    part.rename(made)
    return made


def back_up(conn: Any, folder: Path, name: str, tools: PostgresTools | None = None) -> Path | None:
    """One copy of the whole database as it stands at one moment."""
    try:
        with conn.cursor() as cursor:
            cursor.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
            return write_tables(cursor, folder, name, tools)
    finally:
        conn.rollback()


def back_up_nightly(conn: Any, folder: Path, now: datetime, tools: PostgresTools | None = None) -> Path | None:
    """One copy, then the oldest nightly copies go until NIGHTLY_KEPT are left. A copy made by a factory
    reset or by hand is never touched."""
    made = back_up(conn, folder, f"nightly-{now:%Y%m%d-%H%M%S}", tools)
    if made is not None:
        kept = sorted(path for path in folder.iterdir() if path.is_dir() and _NIGHTLY.match(path.name))
        for path in kept[:-NIGHTLY_KEPT]:
            shutil.rmtree(path)
    return made
