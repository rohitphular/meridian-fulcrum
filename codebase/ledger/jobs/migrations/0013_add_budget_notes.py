"""budgets.notes (0.62): what the person wrote about a target. Empty on every row saved before it."""

from typing import Any


def upgrade(client: Any) -> None:
    try:
        with client.cursor() as cursor:
            cursor.execute("ALTER TABLE budgets ADD COLUMN IF NOT EXISTS notes TEXT NULL")
        client.commit()
    except Exception:
        client.rollback()
        raise
