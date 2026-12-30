"""projects (0.61): one row per project (createProject_ in api/projects-core.gs), and the project each
account, payee, recurring transaction and transaction belongs to.

A project is something money belongs to besides its category: a home, a trip, a piece of work. It has the
sheet's columns; budget_amount is in currency_code. Closing one fills closed_on, which arrives here as a
newer updated_at on the same id. project_id is NULL on every row saved before this.
"""

from typing import Any

_STATEMENTS = [
    """
    CREATE TABLE IF NOT EXISTS projects (
        name           TEXT           NULL,
        type_key       TEXT           NULL,
        starts_on      DATE           NULL,
        ends_on        DATE           NULL,
        budget_amount  NUMERIC(18, 2) NULL,
        currency_code  TEXT           NULL,
        notes          TEXT           NULL,
        closed_on      DATE           NULL,
        request_id     UUID           NULL,
        id             UUID           NOT NULL,
        created_at     TIMESTAMPTZ    NULL,
        updated_at     TIMESTAMPTZ    NOT NULL,
        deleted_at     TIMESTAMPTZ    NULL,
        CONSTRAINT pk_projects PRIMARY KEY (id),
        CONSTRAINT fk_projects_currency FOREIGN KEY (currency_code) REFERENCES currencies (currency_code) DEFERRABLE INITIALLY DEFERRED
    )""",
    "ALTER TABLE accounts ADD COLUMN IF NOT EXISTS project_id UUID NULL",
    "ALTER TABLE payees ADD COLUMN IF NOT EXISTS project_id UUID NULL",
    "ALTER TABLE recurring_transactions ADD COLUMN IF NOT EXISTS project_id UUID NULL",
    "ALTER TABLE transactions ADD COLUMN IF NOT EXISTS project_id UUID NULL",
    # A constraint has no IF NOT EXISTS: dropped first, so the migration can be run again.
    "ALTER TABLE accounts DROP CONSTRAINT IF EXISTS fk_accounts_project",
    "ALTER TABLE accounts ADD CONSTRAINT fk_accounts_project FOREIGN KEY (project_id) REFERENCES projects (id) DEFERRABLE INITIALLY DEFERRED",
    "ALTER TABLE payees DROP CONSTRAINT IF EXISTS fk_payees_project",
    "ALTER TABLE payees ADD CONSTRAINT fk_payees_project FOREIGN KEY (project_id) REFERENCES projects (id) DEFERRABLE INITIALLY DEFERRED",
    "ALTER TABLE recurring_transactions DROP CONSTRAINT IF EXISTS fk_recurring_transactions_project",
    "ALTER TABLE recurring_transactions ADD CONSTRAINT fk_recurring_transactions_project FOREIGN KEY (project_id) REFERENCES projects (id) DEFERRABLE INITIALLY DEFERRED",
    "ALTER TABLE transactions DROP CONSTRAINT IF EXISTS fk_transactions_project",
    "ALTER TABLE transactions ADD CONSTRAINT fk_transactions_project FOREIGN KEY (project_id) REFERENCES projects (id) DEFERRABLE INITIALLY DEFERRED",
    "CREATE INDEX IF NOT EXISTS idx_transactions_project ON transactions (project_id)",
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
