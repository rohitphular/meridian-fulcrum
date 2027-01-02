"""One fact per row (backlog 67 and 68).

- The days a recurring transaction was skipped on, and the transactions said not to be it, were lists
  inside a cell. Each is a row of its own now: recurring_skips and recurring_exclusions.
- Money paid back was a row of `owed` that pointed at another and left half its columns empty. It is a
  row of owed_repayments now, in the currency of what it repays; and what is owed keeps a real link to
  the payment it came from.

What the old columns and rows held is moved here, and then they go.
"""

from typing import Any

_SYNCED = """
        id          UUID         NOT NULL,
        created_at  TIMESTAMPTZ  NOT NULL,
        updated_at  TIMESTAMPTZ  NOT NULL,
        deleted_at  TIMESTAMPTZ  NULL"""


def _once(table: str, name: str, columns: str) -> str:
    same = ", ".join(f"{column} WITH =" for column in columns.split())
    return f"CONSTRAINT ex_{table}_{name} EXCLUDE USING btree ({same}) WHERE (deleted_at IS NULL) DEFERRABLE INITIALLY DEFERRED"


def _names(table: str, name: str, column: str, target: str) -> str:
    return f"CONSTRAINT fk_{table}_{name} FOREIGN KEY ({column}) REFERENCES {target} (id) DEFERRABLE INITIALLY DEFERRED"


_TABLES = [
    f"""CREATE TABLE IF NOT EXISTS recurring_skips (
        recurring_id UUID NOT NULL,
        skipped_on   DATE NOT NULL,{_SYNCED},
        CONSTRAINT pk_recurring_skips PRIMARY KEY (id),
        {_names("recurring_skips", "recurring", "recurring_id", "recurring_transactions")},
        {_once("recurring_skips", "recurring_day", "recurring_id skipped_on")}
    )""",
    f"""CREATE TABLE IF NOT EXISTS recurring_exclusions (
        recurring_id   UUID NOT NULL,
        transaction_id UUID NOT NULL,{_SYNCED},
        CONSTRAINT pk_recurring_exclusions PRIMARY KEY (id),
        {_names("recurring_exclusions", "recurring", "recurring_id", "recurring_transactions")},
        {_names("recurring_exclusions", "transaction", "transaction_id", "transactions")},
        {_once("recurring_exclusions", "recurring_transaction", "recurring_id transaction_id")}
    )""",
    f"""CREATE TABLE IF NOT EXISTS owed_repayments (
        owed_id    UUID           NOT NULL,
        amount     NUMERIC(18, 2) NOT NULL,
        repaid_on  DATE           NOT NULL,
        request_id UUID           NULL,{_SYNCED},
        CONSTRAINT pk_owed_repayments PRIMARY KEY (id),
        CONSTRAINT ck_owed_repayments_amount_above_zero CHECK (amount > 0),
        {_names("owed_repayments", "owed", "owed_id", "owed")},
        {_once("owed_repayments", "request_id", "request_id")}
    )""",
    "CREATE INDEX IF NOT EXISTS idx_owed_repayments_owed ON owed_repayments (owed_id)",
]

_MOVE_LISTS = [
    """INSERT INTO recurring_skips (recurring_id, skipped_on, id, created_at, updated_at, deleted_at)
       SELECT r.id, part::date, gen_random_uuid(), r.updated_at, r.updated_at, NULL
       FROM (SELECT DISTINCT r.id, r.updated_at, part FROM recurring_transactions r, regexp_split_to_table(r.skipped_on, '[\\s,]+') part WHERE part <> '') r""",
    """INSERT INTO recurring_exclusions (recurring_id, transaction_id, id, created_at, updated_at, deleted_at)
       SELECT r.id, part::uuid, gen_random_uuid(), r.updated_at, r.updated_at, NULL
       FROM (SELECT DISTINCT r.id, r.updated_at, lower(part) AS part FROM recurring_transactions r, regexp_split_to_table(r.not_matched, '[\\s,]+') part WHERE part <> '') r""",
    "ALTER TABLE recurring_transactions DROP COLUMN skipped_on, DROP COLUMN not_matched",
]

_MOVE_REPAYMENTS = [
    """INSERT INTO owed_repayments (owed_id, amount, repaid_on, request_id, id, created_at, updated_at, deleted_at)
       SELECT repays_id, amount, owed_on, request_id, id, created_at, updated_at, deleted_at FROM owed WHERE repays_id IS NOT NULL""",
    "DELETE FROM owed WHERE repays_id IS NOT NULL",
    "ALTER TABLE owed DROP CONSTRAINT IF EXISTS fk_owed_repays, DROP COLUMN repays_id",
]

_OWED = [
    """ALTER TABLE owed ALTER COLUMN person SET NOT NULL, ALTER COLUMN amount SET NOT NULL, ALTER COLUMN currency_code SET NOT NULL, ALTER COLUMN owed_on SET NOT NULL""",
    "ALTER TABLE owed DROP CONSTRAINT IF EXISTS ck_owed_amount_above_zero, ADD CONSTRAINT ck_owed_amount_above_zero CHECK (amount > 0)",
    "ALTER TABLE owed DROP CONSTRAINT IF EXISTS fk_owed_transaction",
    f"ALTER TABLE owed ADD {_names('owed', 'transaction', 'transaction_id', 'transactions')}",
    "ALTER TABLE owed DROP CONSTRAINT IF EXISTS ex_owed_request_id",
    f"ALTER TABLE owed ADD {_once('owed', 'request_id', 'request_id')}",
]


def _has(cursor: Any, table: str, column: str) -> bool:
    cursor.execute("SELECT count(*) FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = %s AND column_name = %s", (table, column))
    return cursor.fetchone()[0] == 1


def upgrade(client: Any) -> None:
    try:
        with client.cursor() as cursor:
            statements = list(_TABLES)
            if _has(cursor, "recurring_transactions", "skipped_on"):
                statements += _MOVE_LISTS
            if _has(cursor, "owed", "repays_id"):
                statements += _MOVE_REPAYMENTS
            # A table cannot be altered while a moved row still waits for its references to be looked at.
            cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")
            for statement in statements + _OWED:
                cursor.execute(statement)
        client.commit()
    except Exception:
        client.rollback()
        raise
