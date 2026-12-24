"""goals: one row per goal (createGoal_ in api/goals-core.gs). It has the sheet's columns. A goal is
something to save up, or a debt to pay off, and is linked to one account; target_amount and start_amount
are in that account's own currency, kept beside them. request_id is the id the form gave the save, so the
same save sent twice is one row. A goal is never deleted in the app: closing one fills closed_on and
outcome, which arrives here as a newer updated_at on the same id.
"""

from typing import Any

_STATEMENTS = [
    """
    CREATE TABLE IF NOT EXISTS goals (
        name           TEXT           NULL,
        kind           TEXT           NULL,
        account_id     UUID           NULL,
        target_amount  NUMERIC(18, 2) NULL,
        start_amount   NUMERIC(18, 2) NULL,
        target_on      DATE           NULL,
        currency_code  TEXT           NULL,
        closed_on      DATE           NULL,
        outcome        TEXT           NULL,
        request_id     UUID           NULL,
        id             UUID           NOT NULL,
        created_at     TIMESTAMPTZ    NULL,
        updated_at     TIMESTAMPTZ    NOT NULL,
        deleted_at     TIMESTAMPTZ    NULL,
        CONSTRAINT pk_goals PRIMARY KEY (id),
        CONSTRAINT fk_goals_account FOREIGN KEY (account_id) REFERENCES accounts (id) DEFERRABLE INITIALLY DEFERRED,
        CONSTRAINT fk_goals_currency FOREIGN KEY (currency_code) REFERENCES currencies (currency_code) DEFERRABLE INITIALLY DEFERRED
    )""",
    "CREATE INDEX IF NOT EXISTS idx_goals_account ON goals (account_id)",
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
