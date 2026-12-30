"""projects.budget_amount and projects.currency_code go (0.65): a project has no budget of its own."""

from typing import Any


def upgrade(client: Any) -> None:
    try:
        with client.cursor() as cursor:
            cursor.execute("ALTER TABLE projects DROP COLUMN IF EXISTS budget_amount, DROP COLUMN IF EXISTS currency_code")
        client.commit()
    except Exception:
        client.rollback()
        raise
