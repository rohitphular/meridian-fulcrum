"""recurring_transactions.skipped_on: the days (yyyy-MM-dd, separated by ", ") one occurrence was skipped
on, so a skip survives a restore (skipRecurring_ in api/recurring-core.gs, 0.42). Empty on every row
saved before it.
"""

from typing import Any

_STATEMENTS = [
    "ALTER TABLE recurring_transactions ADD COLUMN IF NOT EXISTS skipped_on TEXT NULL",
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
