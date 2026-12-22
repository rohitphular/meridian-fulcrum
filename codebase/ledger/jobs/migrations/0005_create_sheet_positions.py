"""sheet_positions: where each row sits in its tab of the sheet, as the last pull found it.

PostgreSQL has no other record of the order of a tab's rows, and for some tabs the order is what the
app shows: the account groups of the Add form follow the rows of account_scopes, and Settings lists the
rates as the tab holds them. A restore puts every row back where it was (sync/restore.py).
"""

from typing import Any

_STATEMENTS = [
    """
    CREATE TABLE IF NOT EXISTS sheet_positions (
        table_name  TEXT     NOT NULL,
        row_id      UUID     NOT NULL,
        position    INTEGER  NOT NULL,
        CONSTRAINT pk_sheet_positions PRIMARY KEY (table_name, row_id)
    )""",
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
