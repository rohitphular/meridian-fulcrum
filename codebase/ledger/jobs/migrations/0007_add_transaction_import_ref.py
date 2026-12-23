"""transactions.import_ref: what marks the line of a bank statement a row was imported from, so that
importing the same statement again adds nothing (commitImport_ in api/import-core.gs). Empty on every
row that was not imported.
"""

from typing import Any

_STATEMENTS = [
    "ALTER TABLE transactions ADD COLUMN IF NOT EXISTS import_ref TEXT NULL",
]


def upgrade(client: Any) -> None:
    try:
        with client.cursor() as cursor:
            for statement in _STATEMENTS:
                cursor.execute(statement)
        client.commit()
    except Exception:
        client.rollback()
        raise
