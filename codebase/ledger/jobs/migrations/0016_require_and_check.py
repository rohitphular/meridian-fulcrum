"""What a row may hold, held by PostgreSQL itself (backlog 64, 65 and 66): what is never empty, what a value
may be, and what may be there only once. The sync looks for the same things in the sheet first
(database/rules.py, where each rule is explained), so a row refused here is one it did not foresee.

- Needs and checks hold for deleted rows too.
- Counts and days become whole numbers, and a share has two decimals: the sync refuses any other first,
  because PostgreSQL would round it without a word.
- What may be there only once is so among the rows not deleted, and looked at when the transaction ends:
  one sync can shorten a budget and start the next in any order. An index cannot wait like that, so these
  are exclusions. Two budgets of one category may not share a month, which also covers two that start in
  the same one: the index that said only that goes.
"""

from typing import Any

_REQUIRED = {
    "account_types": ["type_key", "type_value", "subtype_key", "subtype_value", "is_active"],
    "account_scopes": ["scope_key", "scope_value", "subtype_key"],
    "categories": ["kind_key", "kind_value", "category_key", "category_value", "subcategory_key", "subcategory_value", "is_active"],
    "currencies": ["currency_code", "currency_value", "is_active"],
    "beneficiaries": ["beneficiary_key", "beneficiary_value", "is_active"],
    "exchange_rates": ["rate_on", "currency_code", "rate"],
    "settings": ["key"],
    "projects": ["name", "type_key"],
    "accounts": ["name", "subtype_key", "currency_code", "ownership_percent", "tracking_from", "opening_balance", "is_active"],
    "account_terms": ["account_id"],
    "account_valuations": ["account_id", "valued_on", "value"],
    "account_checkpoints": ["account_id", "checkpoint_on", "balance"],
    "reconciliations": ["account_id", "statement_date", "statement_balance", "currency_code"],
    "goals": ["name", "kind", "account_id", "target_amount", "start_amount", "currency_code"],
    "payees": ["name", "is_active"],
    "recurring_transactions": ["name", "subcategory_key", "amount", "frequency", "start_on", "is_active"],
    "budgets": ["subcategory_key", "amount", "currency_code", "start_month"],
    "transactions": ["occurred_at", "timezone", "subcategory_key"],
    "transaction_beneficiaries": ["transaction_id", "beneficiary_key", "share_percent"],
    "owed": [],
}

_TYPES = {
    "currencies": {"decimals": "SMALLINT"},
    "beneficiaries": {"birth_year": "SMALLINT"},
    "account_terms": {"statement_day": "SMALLINT", "term_months": "INTEGER"},
    "recurring_transactions": {"day_of_month": "SMALLINT", "day_of_week": "SMALLINT", "month_of_year": "SMALLINT"},
    "transaction_beneficiaries": {"share_percent": "NUMERIC(5, 2)"},
}

_CHECKS = {
    "categories": {
        "kind_known": "kind_key IN ('income', 'spending', 'transfer', 'adjustment')",
        "necessity_known": "necessity IN ('essential', 'discretionary')",
        "necessity_for_spending": "(necessity IS NOT NULL) = (kind_key IN ('spending'))",
    },
    "currencies": {
        "decimals_not_negative": "decimals >= 0",
    },
    "exchange_rates": {
        "rate_above_zero": "rate > 0",
    },
    "projects": {
        "type_known": "type_key IN ('property', 'trip', 'project', 'event', 'vehicle')",
        "ends_after_start": "ends_on >= starts_on",
    },
    "accounts": {
        "ownership_above_zero": "ownership_percent > 0",
        "ownership_at_most_100": "ownership_percent <= 100",
    },
    "account_terms": {
        "interest_rate_not_negative": "interest_rate >= 0",
        "rate_type_known": "rate_type IN ('fixed', 'variable')",
        "credit_limit_not_negative": "credit_limit >= 0",
        "original_principal_not_negative": "original_principal >= 0",
        "statement_day_from_1": "statement_day >= 1",
        "statement_day_to_31": "statement_day <= 31",
        "term_months_from_1": "term_months >= 1",
    },
    "account_valuations": {
        "value_not_negative": "value >= 0",
    },
    "goals": {
        "kind_known": "kind IN ('save', 'pay-off')",
        "target_not_negative": "target_amount >= 0",
        "target_to_save_above_zero": "kind <> 'save' OR target_amount > 0",
        "start_not_negative": "start_amount >= 0",
    },
    "payees": {
        "type_known": "payee_type_key IN ('merchant', 'employer', 'landlord', 'tenant', 'lender', 'utility', 'government', 'person', 'other')",
        "channel_known": "channel IN ('in-person', 'online')",
    },
    "recurring_transactions": {
        "amount_above_zero": "amount > 0",
        "frequency_known": "frequency IN ('weekly', 'monthly', 'quarterly', 'yearly')",
        "day_of_month_from_1": "day_of_month >= 1",
        "day_of_month_to_31": "day_of_month <= 31",
        "day_of_month_for_frequency": "(day_of_month IS NOT NULL) = (frequency IN ('monthly', 'quarterly', 'yearly'))",
        "day_of_week_from_1": "day_of_week >= 1",
        "day_of_week_to_7": "day_of_week <= 7",
        "day_of_week_for_frequency": "(day_of_week IS NOT NULL) = (frequency IN ('weekly'))",
        "month_of_year_from_1": "month_of_year >= 1",
        "month_of_year_to_12": "month_of_year <= 12",
        "month_of_year_for_frequency": "(month_of_year IS NOT NULL) = (frequency IN ('quarterly', 'yearly'))",
        "has_side": "num_nonnulls(from_account_id, to_account_id) > 0",
        "sides_differ": "from_account_id <> to_account_id",
        "ends_after_start": "end_on >= start_on",
    },
    "budgets": {
        "amount_not_negative": "amount >= 0",
        "start_month_first_day": "EXTRACT(DAY FROM start_month) = 1",
        "end_month_first_day": "EXTRACT(DAY FROM end_month) = 1",
        "ends_after_start": "end_month >= start_month",
    },
    "transactions": {
        "from_amount_above_zero": "from_amount > 0",
        "to_amount_above_zero": "to_amount > 0",
        "from_pair": "(from_amount IS NULL) = (from_account_id IS NULL)",
        "to_pair": "(to_amount IS NULL) = (to_account_id IS NULL)",
        "has_side": "num_nonnulls(from_account_id, to_account_id) > 0",
        "sides_differ": "from_account_id <> to_account_id",
    },
    "transaction_beneficiaries": {
        "share_above_zero": "share_percent > 0",
        "share_at_most_100": "share_percent <= 100",
    },
}

_ONCE = [
    ("account_scopes", "scope_subtype", ["scope_key", "subtype_key"], "deleted_at IS NULL"),
    ("projects", "request_id", ["request_id"], "deleted_at IS NULL"),
    ("account_valuations", "account_day", ["account_id", "valued_on"], "deleted_at IS NULL"),
    ("reconciliations", "account_day", ["account_id", "statement_date"], "deleted_at IS NULL"),
    ("reconciliations", "request_id", ["request_id"], "deleted_at IS NULL"),
    ("goals", "account_open", ["account_id"], "deleted_at IS NULL AND closed_on IS NULL"),
    ("goals", "request_id", ["request_id"], "deleted_at IS NULL"),
    ("recurring_transactions", "request_id", ["request_id"], "deleted_at IS NULL"),
]


def _statements() -> list[str]:
    made = ["CREATE EXTENSION IF NOT EXISTS btree_gist"]
    for table, columns in _REQUIRED.items():
        made.append(f"ALTER TABLE {table} " + ", ".join(f"ALTER COLUMN {column} SET NOT NULL" for column in [*columns, "created_at"]))
    for table, types in _TYPES.items():
        made.append(f"ALTER TABLE {table} " + ", ".join(f"ALTER COLUMN {column} TYPE {kind}" for column, kind in types.items()))
    for table, checks in _CHECKS.items():
        for name, condition in checks.items():
            made.append(f"ALTER TABLE {table} DROP CONSTRAINT IF EXISTS ck_{table}_{name}, ADD CONSTRAINT ck_{table}_{name} CHECK ({condition})")
    for table, name, columns, among in _ONCE:
        same = ", ".join(f"{column} WITH =" for column in columns)
        made.append(f"ALTER TABLE {table} DROP CONSTRAINT IF EXISTS ex_{table}_{name}")
        made.append(f"ALTER TABLE {table} ADD CONSTRAINT ex_{table}_{name} EXCLUDE USING btree ({same}) WHERE ({among}) DEFERRABLE INITIALLY DEFERRED")
    made += [
        "ALTER TABLE budgets DROP CONSTRAINT IF EXISTS ex_budgets_one_at_a_time",
        "ALTER TABLE budgets ADD CONSTRAINT ex_budgets_one_at_a_time EXCLUDE USING gist "
        "(subcategory_key WITH =, daterange(start_month, end_month, '[]') WITH &&) WHERE (deleted_at IS NULL) DEFERRABLE INITIALLY DEFERRED",
        "DROP INDEX IF EXISTS uq_budgets_subcategory_start",
    ]
    return made


def upgrade(client: Any) -> None:
    try:
        with client.cursor() as cursor:
            for statement in _statements():
                cursor.execute(statement)
        client.commit()
    except Exception:
        client.rollback()
        raise
