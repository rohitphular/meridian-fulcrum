"""reconciliations: one row each time an account was found to agree with its bank statement on a date
(saveReconciliation_ in api/reconcile-core.gs). It has the sheet's columns. statement_balance is in the
account's own currency, kept beside it; request_id is the id the form gave the save, so the same save sent
twice is one row. The latest reconciliation of an account can be corrected in place, which arrives here as
a newer updated_at on the same id.
"""

from typing import Any

_STATEMENTS = [
    """
    CREATE TABLE IF NOT EXISTS reconciliations (
        account_id         UUID           NULL,
        statement_date     DATE           NULL,
        statement_balance  NUMERIC(18, 2) NULL,
        currency_code      TEXT           NULL,
        request_id         UUID           NULL,
        id                 UUID           NOT NULL,
        created_at         TIMESTAMPTZ    NULL,
        updated_at         TIMESTAMPTZ    NOT NULL,
        deleted_at         TIMESTAMPTZ    NULL,
        CONSTRAINT pk_reconciliations PRIMARY KEY (id),
        CONSTRAINT fk_reconciliations_account FOREIGN KEY (account_id) REFERENCES accounts (id) DEFERRABLE INITIALLY DEFERRED,
        CONSTRAINT fk_reconciliations_currency FOREIGN KEY (currency_code) REFERENCES currencies (currency_code) DEFERRABLE INITIALLY DEFERRED
    )""",
    "CREATE INDEX IF NOT EXISTS idx_reconciliations_account_date ON reconciliations (account_id, statement_date)",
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
