"""The three-month window: account_checkpoints, and the last balance check.

account_checkpoints has the sheet's columns. The sheet holds one row per account, replaced whenever the
cut-off moves; every row ever written arrives here by its id and stays, so this table is the history of
every checkpoint. sync_checks keeps the outcome of the last comparison of sheet and PostgreSQL balances,
for the Sync card.
"""

from typing import Any

_STATEMENTS = [
    """
    CREATE TABLE IF NOT EXISTS account_checkpoints (
        account_id     UUID           NULL,
        checkpoint_on  DATE           NULL,
        balance        NUMERIC(18, 2) NULL,
        id             UUID           NOT NULL,
        created_at     TIMESTAMPTZ    NULL,
        updated_at     TIMESTAMPTZ    NOT NULL,
        deleted_at     TIMESTAMPTZ    NULL,
        CONSTRAINT pk_account_checkpoints PRIMARY KEY (id),
        CONSTRAINT fk_account_checkpoints_account FOREIGN KEY (account_id) REFERENCES accounts (id) DEFERRABLE INITIALLY DEFERRED
    )""",
    "CREATE INDEX IF NOT EXISTS idx_account_checkpoints_account_on ON account_checkpoints (account_id, checkpoint_on)",
    """
    CREATE TABLE IF NOT EXISTS sync_checks (
        check_key   TEXT        NOT NULL,
        passed      BOOLEAN     NOT NULL,
        detail      TEXT        NOT NULL DEFAULT '',
        checked_at  TIMESTAMPTZ NOT NULL,
        CONSTRAINT pk_sync_checks PRIMARY KEY (check_key)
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
