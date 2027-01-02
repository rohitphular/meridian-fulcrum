"""What a row may hold: one list of rules for the sheet and for PostgreSQL.

The same list, word for word, is sheetRules_() in api/sheet-rules.gs, which the app's own check of the
sheet reads; a test holds the two together. Another test holds this list against what PostgreSQL itself
refuses (its NOT NULLs, checks, unique rules and references), so a row that passes here is one it takes.

Per table:

    needs    columns that are never empty. Every table also needs created_at
    checks   [name, kind, column, ...]; the constraint in PostgreSQL is ck_<table>_<name>. An empty cell passes
             every kind but `together`, `some` and `only_for`, as it does in SQL
    refs     {column: [table, column]}: what it names has to exist
    same     {column: [reference, table, column]}: its value is the one of the row that `reference` names, by
             its id or by the column named fourth
    unique   [name, columns, among]: no two rows with the same values. `among` is "all" (deleted rows count
             too), "live", or "open" (live, and closed_on is empty). A row with one of the columns empty is left out
    overlap  [name, column, from, to]: the periods of one column's live rows do not run into each other.
             With "up to" as a fifth the last day is not part of the period

Needs and checks hold for deleted rows too: they are copied like any other.

Left out on purpose: transactions.request_id (Confirm all and an import write several with one id), and
transactions.import_ref (a Ref somebody types is theirs to use again once the transaction that had it has
left the sheet, where the import would look for it).
"""

from __future__ import annotations

from typing import Any

Rules = dict[str, Any]

_TYPES = ["merchant", "employer", "landlord", "tenant", "lender", "utility", "government", "person", "other"]

RULES: dict[str, Rules] = {
    "account_type_groups": {"needs": ["type_key", "type_value"], "unique": [["type_key", ["type_key"], "all"]]},
    "scopes": {"needs": ["scope_key", "scope_value"], "unique": [["scope_key", ["scope_key"], "all"]]},
    "category_kinds": {
        "needs": ["kind_key", "kind_value"],
        "checks": [["kind_known", "word", "kind_key", ["income", "spending", "transfer", "adjustment"]]],
        "unique": [["kind_key", ["kind_key"], "all"]],
    },
    "category_groups": {
        "needs": ["category_key", "category_value", "kind_key"],
        "refs": {"kind_key": ["category_kinds", "kind_key"]},
        "unique": [["category_key", ["category_key"], "all"]],
    },
    "account_types": {
        "needs": ["type_key", "subtype_key", "subtype_value", "is_active"],
        "refs": {"type_key": ["account_type_groups", "type_key"]},
        "unique": [["subtype_key", ["subtype_key"], "all"]],
    },
    "account_scopes": {
        "needs": ["scope_key", "subtype_key"],
        "refs": {"scope_key": ["scopes", "scope_key"], "subtype_key": ["account_types", "subtype_key"]},
        "unique": [["scope_subtype", ["scope_key", "subtype_key"], "live"]],
    },
    "categories": {
        "needs": ["kind_key", "category_key", "subcategory_key", "subcategory_value", "is_active"],
        "checks": [
            ["kind_known", "word", "kind_key", ["income", "spending", "transfer", "adjustment"]],
            ["necessity_known", "word", "necessity", ["essential", "discretionary"]],
            ["necessity_for_spending", "only_for", "necessity", "kind_key", ["spending"]],
        ],
        "refs": {"category_key": ["category_groups", "category_key"], "from_scope_key": ["scopes", "scope_key"], "to_scope_key": ["scopes", "scope_key"]},
        "same": {"kind_key": ["category_key", "category_groups", "kind_key", "category_key"]},
        "unique": [["subcategory_key", ["subcategory_key"], "all"]],
    },
    "currencies": {
        "needs": ["currency_code", "currency_value", "is_active"],
        "checks": [["decimals_whole", "whole", "decimals"], ["decimals_not_negative", "at_least", "decimals", 0]],
        "unique": [["currency_code", ["currency_code"], "all"]],
    },
    "beneficiaries": {
        "needs": ["beneficiary_key", "beneficiary_value", "is_active"],
        "checks": [["birth_year_whole", "whole", "birth_year"]],
        "unique": [["beneficiary_key", ["beneficiary_key"], "all"]],
    },
    "exchange_rates": {
        "needs": ["rate_on", "currency_code", "rate"],
        "checks": [["rate_above_zero", "above", "rate", 0]],
        "refs": {"currency_code": ["currencies", "currency_code"]},
        "unique": [["day_currency", ["rate_on", "currency_code"], "live"]],
    },
    "settings": {"needs": ["key"], "unique": [["key", ["key"], "live"]]},
    "projects": {
        "needs": ["name", "type_key"],
        "checks": [["type_known", "word", "type_key", ["property", "trip", "project", "event", "vehicle"]], ["ends_after_start", "not_before", "ends_on", "starts_on"]],
        "unique": [["request_id", ["request_id"], "live"]],
    },
    "accounts": {
        "needs": ["name", "subtype_key", "currency_code", "ownership_percent", "tracking_from", "opening_balance", "is_active"],
        "checks": [["ownership_above_zero", "above", "ownership_percent", 0], ["ownership_at_most_100", "at_most", "ownership_percent", 100]],
        "refs": {"subtype_key": ["account_types", "subtype_key"], "currency_code": ["currencies", "currency_code"], "project_id": ["projects", "id"]},
    },
    "account_terms": {
        "needs": ["account_id", "valid_from"],
        "checks": [
            ["interest_rate_not_negative", "at_least", "interest_rate", 0],
            ["rate_type_known", "word", "rate_type", ["fixed", "variable"]],
            ["credit_limit_not_negative", "at_least", "credit_limit", 0],
            ["original_principal_not_negative", "at_least", "original_principal", 0],
            ["statement_day_whole", "whole", "statement_day"],
            ["statement_day_from_1", "at_least", "statement_day", 1],
            ["statement_day_to_31", "at_most", "statement_day", 31],
            ["term_months_whole", "whole", "term_months"],
            ["term_months_from_1", "at_least", "term_months", 1],
            ["ends_after_start", "after", "valid_until", "valid_from"],
        ],
        "refs": {"account_id": ["accounts", "id"], "linked_account_id": ["accounts", "id"]},
        "overlap": ["one_at_a_time", "account_id", "valid_from", "valid_until", "up to"],
    },
    "account_valuations": {
        "needs": ["account_id", "valued_on", "value"],
        "checks": [["value_not_negative", "at_least", "value", 0]],
        "refs": {"account_id": ["accounts", "id"]},
        "unique": [["account_day", ["account_id", "valued_on"], "live"]],
    },
    "account_checkpoints": {"needs": ["account_id", "checkpoint_on", "balance"], "refs": {"account_id": ["accounts", "id"]}},
    "reconciliations": {
        "needs": ["account_id", "statement_date", "statement_balance", "currency_code"],
        "refs": {"account_id": ["accounts", "id"], "currency_code": ["currencies", "currency_code"]},
        "same": {"currency_code": ["account_id", "accounts", "currency_code"]},
        "unique": [["account_day", ["account_id", "statement_date"], "live"], ["request_id", ["request_id"], "live"]],
    },
    "goals": {
        "needs": ["name", "kind", "account_id", "target_amount", "start_amount", "currency_code"],
        "checks": [
            ["kind_known", "word", "kind", ["save", "pay-off"]],
            ["target_not_negative", "at_least", "target_amount", 0],
            ["target_to_save_above_zero", "above_for", "target_amount", 0, "kind", "save"],
            ["start_not_negative", "at_least", "start_amount", 0],
        ],
        "refs": {"account_id": ["accounts", "id"], "currency_code": ["currencies", "currency_code"]},
        "same": {"currency_code": ["account_id", "accounts", "currency_code"]},
        "unique": [["account_open", ["account_id"], "open"], ["request_id", ["request_id"], "live"]],
    },
    "payees": {
        "needs": ["name", "is_active"],
        "checks": [["type_known", "word", "payee_type_key", _TYPES], ["channel_known", "word", "channel", ["in-person", "online"]]],
        "refs": {
            "linked_account_id": ["accounts", "id"],
            "beneficiary_key": ["beneficiaries", "beneficiary_key"],
            "merged_into_id": ["payees", "id"],
            "project_id": ["projects", "id"],
        },
    },
    "recurring_transactions": {
        "needs": ["name", "subcategory_key", "amount", "frequency", "start_on", "is_active"],
        "checks": [
            ["amount_above_zero", "above", "amount", 0],
            ["frequency_known", "word", "frequency", ["weekly", "monthly", "quarterly", "yearly"]],
            ["day_of_month_whole", "whole", "day_of_month"],
            ["day_of_month_from_1", "at_least", "day_of_month", 1],
            ["day_of_month_to_31", "at_most", "day_of_month", 31],
            ["day_of_month_for_frequency", "only_for", "day_of_month", "frequency", ["monthly", "quarterly", "yearly"]],
            ["day_of_week_whole", "whole", "day_of_week"],
            ["day_of_week_from_1", "at_least", "day_of_week", 1],
            ["day_of_week_to_7", "at_most", "day_of_week", 7],
            ["day_of_week_for_frequency", "only_for", "day_of_week", "frequency", ["weekly"]],
            ["month_of_year_whole", "whole", "month_of_year"],
            ["month_of_year_from_1", "at_least", "month_of_year", 1],
            ["month_of_year_to_12", "at_most", "month_of_year", 12],
            ["month_of_year_for_frequency", "only_for", "month_of_year", "frequency", ["quarterly", "yearly"]],
            ["has_side", "some", "from_account_id", "to_account_id"],
            ["sides_differ", "differ", "from_account_id", "to_account_id"],
            ["ends_after_start", "not_before", "end_on", "start_on"],
        ],
        "refs": {
            "subcategory_key": ["categories", "subcategory_key"],
            "from_account_id": ["accounts", "id"],
            "to_account_id": ["accounts", "id"],
            "payee_id": ["payees", "id"],
            "project_id": ["projects", "id"],
        },
        "unique": [["request_id", ["request_id"], "live"]],
    },
    "recurring_skips": {
        "needs": ["recurring_id", "skipped_on"],
        "refs": {"recurring_id": ["recurring_transactions", "id"]},
        "unique": [["recurring_day", ["recurring_id", "skipped_on"], "live"]],
    },
    "budgets": {
        "needs": ["subcategory_key", "amount", "currency_code", "start_month"],
        "checks": [
            ["amount_not_negative", "at_least", "amount", 0],
            ["start_month_first_day", "first_day", "start_month"],
            ["end_month_first_day", "first_day", "end_month"],
            ["ends_after_start", "not_before", "end_month", "start_month"],
        ],
        "refs": {"subcategory_key": ["categories", "subcategory_key"], "currency_code": ["currencies", "currency_code"]},
        "unique": [["subcategory_start", ["subcategory_key", "start_month"], "live"]],
        "overlap": ["one_at_a_time", "subcategory_key", "start_month", "end_month"],
    },
    "transactions": {
        "needs": ["occurred_at", "timezone", "subcategory_key"],
        "checks": [
            ["from_amount_above_zero", "above", "from_amount", 0],
            ["to_amount_above_zero", "above", "to_amount", 0],
            ["from_pair", "together", "from_amount", "from_account_id"],
            ["to_pair", "together", "to_amount", "to_account_id"],
            ["has_side", "some", "from_account_id", "to_account_id"],
            ["sides_differ", "differ", "from_account_id", "to_account_id"],
        ],
        "refs": {
            "subcategory_key": ["categories", "subcategory_key"],
            "from_account_id": ["accounts", "id"],
            "to_account_id": ["accounts", "id"],
            "payee_id": ["payees", "id"],
            "recurring_id": ["recurring_transactions", "id"],
            "project_id": ["projects", "id"],
        },
    },
    "transaction_beneficiaries": {
        "needs": ["transaction_id", "beneficiary_key", "share_percent"],
        "checks": [["share_above_zero", "above", "share_percent", 0], ["share_at_most_100", "at_most", "share_percent", 100], ["share_two_places", "places", "share_percent", 2]],
        "refs": {"transaction_id": ["transactions", "id"], "beneficiary_key": ["beneficiaries", "beneficiary_key"]},
        "unique": [["live", ["transaction_id", "beneficiary_key"], "live"]],
    },
    "recurring_exclusions": {
        "needs": ["recurring_id", "transaction_id"],
        "refs": {"recurring_id": ["recurring_transactions", "id"], "transaction_id": ["transactions", "id"]},
        "unique": [["recurring_transaction", ["recurring_id", "transaction_id"], "live"]],
    },
    "owed": {
        "needs": ["person", "amount", "currency_code", "owed_on"],
        "checks": [["amount_above_zero", "above", "amount", 0]],
        "refs": {"currency_code": ["currencies", "currency_code"], "transaction_id": ["transactions", "id"]},
        "unique": [["request_id", ["request_id"], "live"]],
    },
    "owed_repayments": {
        "needs": ["owed_id", "amount", "repaid_on"],
        "checks": [["amount_above_zero", "above", "amount", 0]],
        "refs": {"owed_id": ["owed", "id"]},
        "unique": [["request_id", ["request_id"], "live"]],
    },
}


def needs(table: str) -> list[str]:
    return [*RULES[table].get("needs", []), "created_at"]
