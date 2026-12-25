"""recurring_transactions.not_matched and recorded_on (0.43), so both survive a restore. Empty on every
row saved before them.

not_matched: the ids (separated by ", ") of the transactions the user said are not this recurring
transaction ("Not this one", unlinkRecurring_ in api/recurring-occurrences.gs).

recorded_on: the latest day of a transaction that stood for one of its occurrences without Confirm and
has since left the sheet (keepRecordedLocks_, written by the sheet's server during a prune): the amount
of that recurring transaction stays fixed afterwards, as it was while the transaction was in the sheet.
"""

from typing import Any

_STATEMENTS = [
    "ALTER TABLE recurring_transactions ADD COLUMN IF NOT EXISTS not_matched TEXT NULL",
    "ALTER TABLE recurring_transactions ADD COLUMN IF NOT EXISTS recorded_on DATE NULL",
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
