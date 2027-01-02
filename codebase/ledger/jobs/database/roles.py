"""The roles of the database (migration 0023): the job works as `ledger_app`, which reads and writes rows and
can change nothing else. Migrations, and a database made from a backup, stay with the login itself."""

from __future__ import annotations

from typing import Any

from py_logging import get_logger

logger = get_logger(__name__)

APP = "ledger_app"
_GIVES = "SELECT to_regprocedure('public.give_ledger_rights()') IS NOT NULL"


def as_app(conn: Any) -> Any:
    """The same connection, with the rights of `ledger_app` until it closes. A database from before the roles
    (a backup is made before the migrations run) is used as it is, and the log says so."""
    with conn.cursor() as cursor:
        cursor.execute(_GIVES)
        known = cursor.fetchone()[0]
        if known:
            cursor.execute(f"SET ROLE {APP}")
    # Kept from here on: a role taken in a transaction that is rolled back goes with it.
    conn.commit()
    if not known:
        logger.warning("roles: applied=false reason=not_migrated")
    return conn


def give_rights(conn: Any) -> None:
    """Give the roles their rights in a database just made from a backup, which carries none."""
    with conn.cursor() as cursor:
        cursor.execute(_GIVES)
        if cursor.fetchone()[0]:
            cursor.execute("SELECT give_ledger_rights()")
    conn.commit()
