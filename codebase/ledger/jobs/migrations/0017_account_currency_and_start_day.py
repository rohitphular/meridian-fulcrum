"""Two corrections to accounts (backlog 72 and 73).

- A goal and a reconciliation keep their account's currency beside their amounts. Both are now looked up
  together, so the two cannot come to differ.
- The day an account is counted from is a day. It was a date-time, always at 00:00; a row with any other
  time stops this migration, because dropping the time could change which transactions count.
"""

from typing import Any

_KEY = "uq_accounts_id_currency"


def upgrade(client: Any) -> None:
    try:
        with client.cursor() as cursor:
            cursor.execute("SELECT count(*) FROM accounts WHERE tracking_from::timestamp <> date_trunc('day', tracking_from::timestamp)")
            timed = cursor.fetchone()[0]
            if timed:
                raise RuntimeError(f"{timed} account(s) are counted from a time within a day. Nothing was changed.")
            cursor.execute("ALTER TABLE accounts ALTER COLUMN tracking_from TYPE DATE")
            for table in ("goals", "reconciliations"):
                cursor.execute(f"ALTER TABLE {table} DROP CONSTRAINT IF EXISTS fk_{table}_account")
            cursor.execute(f"ALTER TABLE accounts DROP CONSTRAINT IF EXISTS {_KEY}")
            cursor.execute(f"ALTER TABLE accounts ADD CONSTRAINT {_KEY} UNIQUE (id, currency_code)")
            for table in ("goals", "reconciliations"):
                cursor.execute(f"ALTER TABLE {table} ADD CONSTRAINT fk_{table}_account FOREIGN KEY (account_id, currency_code) REFERENCES accounts (id, currency_code) DEFERRABLE INITIALLY DEFERRED")
        client.commit()
    except Exception:
        client.rollback()
        raise
