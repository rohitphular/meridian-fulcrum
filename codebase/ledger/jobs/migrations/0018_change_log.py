"""What a row was before it changed (backlog 71): one line per row the sync overwrote or took away.

A row that arrives for the first time has no line: it is itself the record of what it was. The log is
only ever added to. A reset empties it with everything else, and a backup holds it.
"""

from typing import Any

_STATEMENTS = [
    """CREATE TABLE IF NOT EXISTS change_log (
        id          BIGINT       GENERATED ALWAYS AS IDENTITY,
        changed_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
        changed_by  TEXT         NOT NULL DEFAULT current_user,
        table_name  TEXT         NOT NULL,
        row_id      UUID         NOT NULL,
        action      TEXT         NOT NULL,
        before      JSONB        NOT NULL,
        after       JSONB        NULL,
        CONSTRAINT pk_change_log PRIMARY KEY (id),
        CONSTRAINT ck_change_log_action CHECK (action IN ('update', 'delete')),
        CONSTRAINT ck_change_log_after CHECK ((after IS NOT NULL) = (action = 'update'))
    )""",
    "CREATE INDEX IF NOT EXISTS idx_change_log_row ON change_log (table_name, row_id, id)",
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
