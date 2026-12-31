"""owed (0.85): what other people have to pay back (createOwed_ in api/owed-core.gs), and each payback.

It has the sheet's columns. A row with repays_id is money that came back against the row of that id.
transaction_id is the payment it came from; it is a pointer only, with no foreign key, because what is
owed stands on its own whatever becomes of that payment.
"""

from typing import Any

_STATEMENTS = [
    """
    CREATE TABLE IF NOT EXISTS owed (
        repays_id      UUID           NULL,
        person         TEXT           NULL,
        reason         TEXT           NULL,
        amount         NUMERIC(18, 2) NULL,
        currency_code  TEXT           NULL,
        owed_on        DATE           NULL,
        transaction_id UUID           NULL,
        request_id     UUID           NULL,
        id             UUID           NOT NULL,
        created_at     TIMESTAMPTZ    NULL,
        updated_at     TIMESTAMPTZ    NOT NULL,
        deleted_at     TIMESTAMPTZ    NULL,
        CONSTRAINT pk_owed PRIMARY KEY (id),
        CONSTRAINT fk_owed_repays FOREIGN KEY (repays_id) REFERENCES owed (id) DEFERRABLE INITIALLY DEFERRED,
        CONSTRAINT fk_owed_currency FOREIGN KEY (currency_code) REFERENCES currencies (currency_code) DEFERRABLE INITIALLY DEFERRED
    )""",
    "CREATE INDEX IF NOT EXISTS idx_owed_repays ON owed (repays_id)",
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
