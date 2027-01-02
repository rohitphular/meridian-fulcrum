"""The synced tables: one per sheet tab, same name, same columns.

`TABLES` is in pull order (a table comes after every table it refers to). A column's kind says how its
sheet cell is read and what it is in PostgreSQL:

    uuid     uuid
    text     text
    money    numeric(18,2)
    rate     numeric(20,8)
    number   numeric                      a percentage, a sort order
    whole    smallint or integer          a count, a day of the month, a year (the rules refuse a fraction first)
    date     date                         a calendar day
    utc      timestamptz                  an instant, written by the server in UTC
    wall     timestamp without time zone  a local date-time that travels with its own timezone column
    boolean  boolean

Every table also carries the four sync columns. A row that has left the sheet (pruned, or a checkpoint
that was replaced) stays in PostgreSQL: nothing is ever deleted here. The migration spells the same columns out as SQL; a test
compares the two, and another compares this file with the headers the Apps Script backend writes.
"""

from __future__ import annotations

SYNC_COLUMNS: dict[str, str] = {"id": "uuid", "created_at": "utc", "updated_at": "utc", "deleted_at": "utc"}

TABLES: dict[str, dict[str, str]] = {
    # What the next three lists belong to: each name in one row (1.12, migration 0020).
    "account_type_groups": {"type_key": "text", "type_value": "text"},
    "scopes": {"scope_key": "text", "scope_value": "text"},
    "category_kinds": {"kind_key": "text", "kind_value": "text"},
    "category_groups": {"category_key": "text", "category_value": "text", "kind_key": "text", "icon": "text"},
    "account_types": {"type_key": "text", "subtype_key": "text", "subtype_value": "text", "sort_order": "number", "is_active": "boolean", "icon": "text"},
    "account_scopes": {"scope_key": "text", "subtype_key": "text"},
    "categories": {
        "kind_key": "text",
        "category_key": "text",
        "subcategory_key": "text",
        "subcategory_value": "text",
        "from_scope_key": "text",
        "to_scope_key": "text",
        "necessity": "text",
        "description": "text",
        "sort_order": "number",
        "is_active": "boolean",
    },
    "currencies": {"currency_code": "text", "currency_value": "text", "symbol": "text", "decimals": "whole", "is_active": "boolean"},
    "beneficiaries": {
        "beneficiary_key": "text",
        "beneficiary_value": "text",
        "relationship_key": "text",
        "is_dependent": "boolean",
        "is_household": "boolean",
        "birth_year": "whole",
        "sort_order": "number",
        "is_active": "boolean",
        "notes": "text",
    },
    "exchange_rates": {"rate_on": "date", "currency_code": "text", "rate": "rate", "source": "text"},
    "settings": {"key": "text", "value": "text"},
    # What money can belong to besides its category: a home, a trip, a piece of work (0.61, migration 0012).
    "projects": {
        "name": "text",
        "type_key": "text",
        "starts_on": "date",
        "ends_on": "date",
        "notes": "text",
        "closed_on": "date",
        "request_id": "uuid",
    },
    "accounts": {
        "name": "text",
        "institution": "text",
        "subtype_key": "text",
        "currency_code": "text",
        "ownership_percent": "number",
        "opened_on": "date",
        "closed_on": "date",
        "tracking_from": "date",
        "opening_balance": "money",
        "is_active": "boolean",
        "notes": "text",
        # The project it belongs to, on these four tables (migration 0012).
        "project_id": "uuid",
    },
    "account_terms": {
        "account_id": "uuid",
        "interest_rate": "number",
        "rate_type": "text",
        "credit_limit": "money",
        "statement_day": "whole",
        "original_principal": "money",
        "term_months": "whole",
        "end_on": "date",
        "linked_account_id": "uuid",
        "valid_from": "date",
        "valid_until": "date",
    },
    "account_valuations": {"account_id": "uuid", "valued_on": "date", "value": "money", "note": "text"},
    # The sheet holds one row per account, replaced at each new cut-off; here every row ever written is kept.
    "account_checkpoints": {"account_id": "uuid", "checkpoint_on": "date", "balance": "money"},
    # One row each time an account was found to agree with its statement (save_reconciliation, 0.32).
    "reconciliations": {
        "account_id": "uuid",
        "statement_date": "date",
        "statement_balance": "money",
        "currency_code": "text",
        "request_id": "uuid",
    },
    # One row per goal: something to save up, or a debt to pay off, linked to one account (0.33).
    "goals": {
        "name": "text",
        "kind": "text",
        "account_id": "uuid",
        "target_amount": "money",
        "start_amount": "money",
        "target_on": "date",
        "currency_code": "text",
        "closed_on": "date",
        "outcome": "text",
        "request_id": "uuid",
    },
    "payees": {
        "name": "text",
        "payee_type_key": "text",
        "channel": "text",
        "area": "text",
        "city": "text",
        "country": "text",
        "linked_account_id": "uuid",
        "beneficiary_key": "text",
        "is_active": "boolean",
        "merged_into_id": "uuid",
        "notes": "text",
        "project_id": "uuid",
    },
    "recurring_transactions": {
        "name": "text",
        "subcategory_key": "text",
        "from_account_id": "uuid",
        "to_account_id": "uuid",
        "amount": "money",
        "frequency": "text",
        "day_of_month": "whole",
        "day_of_week": "whole",
        "month_of_year": "whole",
        "start_on": "date",
        "end_on": "date",
        "payee_id": "uuid",
        "is_active": "boolean",
        "notes": "text",
        # The id the Recurring form gave the draft a row was saved from (migration 0006).
        "request_id": "uuid",
        # The latest day of a transaction that stood for an occurrence without Confirm and has left the sheet (migration 0011).
        "recorded_on": "date",
        "project_id": "uuid",
    },
    # The days a recurring transaction was skipped on: 1.11, migration 0019.
    "recurring_skips": {"recurring_id": "uuid", "skipped_on": "date"},
    "budgets": {"subcategory_key": "text", "amount": "money", "currency_code": "text", "start_month": "date", "end_month": "date", "notes": "text"},
    "transactions": {
        "occurred_at": "wall",
        "timezone": "text",
        "subcategory_key": "text",
        "from_account_id": "uuid",
        "from_amount": "money",
        "to_account_id": "uuid",
        "to_amount": "money",
        "payee_id": "uuid",
        "description": "text",
        "area": "text",
        "city": "text",
        "country": "text",
        "recurring_id": "uuid",
        # The id the Add form gave the draft a row was saved from (migration 0004). On a row brought in
        # from a bank statement, the id of that import.
        "request_id": "uuid",
        # What marks the statement line an imported row came from, so the same line is never imported
        # twice (migration 0007). Empty on every row that was not imported.
        "import_ref": "text",
        "project_id": "uuid",
    },
    "transaction_beneficiaries": {"transaction_id": "uuid", "beneficiary_key": "text", "share_percent": "number"},
    # The transactions the user said are not a recurring one ("Unlink"): 1.11, migration 0019.
    "recurring_exclusions": {"recurring_id": "uuid", "transaction_id": "uuid"},
    # What other people have to pay back (0.85, migration 0015), and what came back against it (1.11, migration 0019).
    "owed": {
        "person": "text",
        "reason": "text",
        "amount": "money",
        "currency_code": "text",
        "owed_on": "date",
        "transaction_id": "uuid",
        "request_id": "uuid",
    },
    "owed_repayments": {"owed_id": "uuid", "amount": "money", "repaid_on": "date", "request_id": "uuid"},
}

TRANSACTIONS = "transactions"
SPLITS = "transaction_beneficiaries"
# The splits that count: not deleted, and of a transaction that is not (a view, migration 0022).
LIVE_SPLITS = "live_transaction_beneficiaries"
PAYEES = "payees"
ACCOUNTS = "accounts"
RATES = "exchange_rates"
CHECKPOINTS = "account_checkpoints"
RECURRING = "recurring_transactions"
# The tabs the sheet keeps only a window of: Prune removes their rows before the cut-off, in this order.
PRUNED = (TRANSACTIONS, SPLITS, RATES)
# The tables whose rows name a payee: a merged payee is repointed in each.
PAYEE_REFERENCES = ("transactions", "recurring_transactions")


def columns(table: str) -> dict[str, str]:
    """Every column of a table with its kind: its own, then the sync columns."""
    return {**TABLES[table], **SYNC_COLUMNS}
