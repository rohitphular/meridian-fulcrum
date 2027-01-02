"""One place that says which splits count (backlog 75).

A transaction that is deleted keeps its splits as they were, so that undoing brings them back. A query that
forgets to look at the transaction counts them all the same. This view does not hold them: everything that
counts or adds up splits reads it, and only what copies rows reads the table. It is read with the rights of
whoever asks. A later migration that changes a column it names makes it again.
"""

from typing import Any

VIEW = """CREATE OR REPLACE VIEW live_transaction_beneficiaries WITH (security_invoker = true) AS
    SELECT s.id, s.transaction_id, s.beneficiary_key, s.share_percent, s.created_at, s.updated_at, s.deleted_at, t.occurred_at
    FROM transaction_beneficiaries s JOIN transactions t ON t.id = s.transaction_id
    WHERE s.deleted_at IS NULL AND t.deleted_at IS NULL"""


def upgrade(client: Any) -> None:
    try:
        with client.cursor() as cursor:
            cursor.execute(VIEW)
        client.commit()
    except Exception:
        client.rollback()
        raise
