"""transactions.request_id: the id the Add form gives a draft, so that saving the same draft twice makes
one transaction (createTransaction_ in api/transactions-core.gs). Empty on every row saved before it.
"""

from typing import Any

_STATEMENTS = [
    "ALTER TABLE transactions ADD COLUMN IF NOT EXISTS request_id UUID NULL",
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
