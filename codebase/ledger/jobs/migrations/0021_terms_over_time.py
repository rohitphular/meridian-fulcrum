"""Terms keep their history (backlog 70).

A new interest rate used to overwrite the old one. A set of terms is now in force from a day up to, not
including, another (empty: still in force), and two sets of one account are never in force at once. What is
there is in force from the day its account is counted from, as dateTerms_ in api/app-upgrade.gs says in the
sheet.
"""

from typing import Any

STATEMENTS = [
    "ALTER TABLE account_terms ADD COLUMN IF NOT EXISTS valid_from DATE, ADD COLUMN IF NOT EXISTS valid_until DATE",
    "UPDATE account_terms t SET valid_from = a.tracking_from FROM accounts a WHERE a.id = t.account_id AND t.valid_from IS NULL",
    "ALTER TABLE account_terms ALTER COLUMN valid_from SET NOT NULL",
    "ALTER TABLE account_terms DROP CONSTRAINT IF EXISTS ck_account_terms_ends_after_start, ADD CONSTRAINT ck_account_terms_ends_after_start CHECK (valid_until > valid_from)",
    "ALTER TABLE account_terms DROP CONSTRAINT IF EXISTS ex_account_terms_one_at_a_time",
    "ALTER TABLE account_terms ADD CONSTRAINT ex_account_terms_one_at_a_time EXCLUDE USING gist "
    "(account_id WITH =, daterange(valid_from, valid_until, '[)') WITH &&) WHERE (deleted_at IS NULL) DEFERRABLE INITIALLY DEFERRED",
]


def upgrade(client: Any) -> None:
    try:
        with client.cursor() as cursor:
            cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")
            for statement in STATEMENTS:
                cursor.execute(statement)
        client.commit()
    except Exception:
        client.rollback()
        raise
