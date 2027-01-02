"""What each table and each column with an unclear name holds, said in the database itself (backlog 76).

Any tool that opens the database shows these, and they go along when it moves. A table says what one row is.
A column has a line when its name does not carry its unit, its sign, or what an empty value means.
"""

from typing import Any

TABLES = {
    "account_type_groups": "One row is one group of account types, such as cash or loans, with its name.",
    "account_types": "One row is one type of account, such as a credit card. Accounts name it by subtype_key.",
    "scopes": "One row is one named set of account types that a category lets money come from or go to.",
    "account_scopes": "One row is one account type in one scope.",
    "category_kinds": "One row is one of the four kinds of transaction (income, spending, transfer, adjustment), with its name.",
    "category_groups": "One row is one category: its name, its icon and its kind.",
    "categories": "One row is one subcategory, which is what a transaction, a budget or a recurring transaction names.",
    "currencies": "One row is one currency the app can use.",
    "beneficiaries": "One row is one person, or group of people, that money is spent on.",
    "exchange_rates": "One row is the price of one gram of gold in one currency on one day. Two currencies are converted through gold.",
    "settings": "One row is one setting of the app.",
    "projects": "One row is one thing money belongs to besides its category: a home, a trip, a piece of work.",
    "accounts": "One row is one account: something owned or something owed.",
    "account_terms": "One row is what was agreed on one account (interest, limit, length) for one period.",
    "account_valuations": "One row is what one account was worth on one day, in its own currency.",
    "account_checkpoints": "One row is the balance of one account at the start of one day. The sheet counts from its latest; every one is kept here.",
    "reconciliations": "One row is one time an account was found to agree with its statement.",
    "goals": "One row is one goal, to save up or to pay a debt off, on one account.",
    "payees": "One row is one person, shop or organisation that money goes to or comes from.",
    "recurring_transactions": "One row is one transaction that is expected again and again.",
    "recurring_skips": "One row is one day on which one recurring transaction was skipped.",
    "recurring_exclusions": "One row is one transaction the user said is not one of a recurring transaction, though it looks like it.",
    "budgets": "One row is the amount set for one subcategory for each month of one run of months.",
    "transactions": "One row is one movement of money: in, out, or between two accounts.",
    "transaction_beneficiaries": "One row is the share of one transaction that was for one beneficiary. To count or add up, read live_transaction_beneficiaries.",
    "owed": "One row is one amount that somebody has to pay back.",
    "owed_repayments": "One row is one amount that came back against one row of owed.",
    "sync_state": "One row is how far one table has been copied from the sheet.",
    "sync_checks": "One row is the last outcome of one check or one stage of the sync.",
    "sheet_positions": "One row is the place of one row in its tab of the sheet, as the last copy found it.",
    "reports": "One row is one report for one period, made by the last sync from everything here.",
    "change_log": "One row is one synced row as it was before it changed or went, and as it was after.",
}

VIEWS = {"live_transaction_beneficiaries": "One row is the share of one transaction that was for one beneficiary, without deleted rows and without those of a deleted transaction."}

COLUMNS = {
    "account_scopes.subtype_key": "The account type, as in account_types.",
    "categories.from_scope_key": "The accounts money may come from. Empty: money comes from no account.",
    "categories.to_scope_key": "The accounts money may go to. Empty: money goes to no account.",
    "categories.necessity": "essential or discretionary. Only on spending.",
    "currencies.decimals": "How many decimals the currency is written with.",
    "exchange_rates.rate": "The price of one gram of gold, in this currency.",
    "accounts.ownership_percent": "The user's share of the account, above 0, up to 100 for all of it.",
    "accounts.tracking_from": "The day the opening balance was true. Transactions count from here.",
    "accounts.opening_balance": "At tracking_from, in the account's currency. Money owed is negative.",
    "account_terms.interest_rate": "Percent a year.",
    "account_terms.credit_limit": "In the account's currency.",
    "account_terms.statement_day": "The day of the month the statement is made.",
    "account_terms.original_principal": "What was borrowed at first, in the account's currency.",
    "account_terms.linked_account_id": "The account the loan is secured on, such as a home.",
    "account_terms.valid_from": "The first day these terms were in force.",
    "account_terms.valid_until": "The day the next terms began, so not itself part of the period. Empty: still in force.",
    "account_valuations.value": "In the account's currency.",
    "account_checkpoints.balance": "Of everything before checkpoint_on, in the account's currency. Money owed is negative.",
    "reconciliations.statement_balance": "As the app counts it: money owed is negative.",
    "goals.target_amount": "To save: how much. To pay off: what may still be owed at the end, 0 for nothing.",
    "goals.start_amount": "To save: only what the account holds above this counts. To pay off: what was owed when the goal was made.",
    "goals.outcome": "Once closed: achieved, or closed without that. Empty while the goal is open.",
    "payees.linked_account_id": "The user's own account that paying this payee pays off or into.",
    "payees.merged_into_id": "The payee this one was merged into. Empty: not merged.",
    "recurring_transactions.amount": "Each time, in the currency of the account it leaves, or of the one it reaches when it leaves none. Always above 0.",
    "recurring_transactions.day_of_week": "1 for Monday to 7 for Sunday. Only when it is weekly.",
    "recurring_transactions.recorded_on": "The latest day on which a transaction stood for this one and has since left the sheet.",
    "recurring_transactions.request_id": "The id of the form it was saved from, so that the same form sent twice is one row.",
    "budgets.amount": "For each month of the run.",
    "budgets.start_month": "The first day of the first month.",
    "budgets.end_month": "The first day of the last month, which is part of the run. Empty: it goes on.",
    "transactions.occurred_at": "The local date and time where it happened. Its time zone is in timezone.",
    "transactions.from_account_id": "Where the money came from. Empty: from outside, as income.",
    "transactions.from_amount": "What left from_account_id, in that account's currency. Always above 0.",
    "transactions.to_account_id": "Where the money went. Empty: to outside, as spending.",
    "transactions.to_amount": "What reached to_account_id, in that account's currency. Always above 0.",
    "transactions.recurring_id": "The recurring transaction this one was recorded for.",
    "transactions.request_id": "The id of the form, the Confirm all or the import it was saved by. Several rows can share one.",
    "transactions.import_ref": "Marks the line of the bank statement it came from, so that no line is imported twice. Empty: not imported.",
    "transaction_beneficiaries.share_percent": "Percent of the transaction. The shares of a spending transaction come to 100.",
    "owed_repayments.amount": "In the currency of the row of owed it pays back.",
    "owed.transaction_id": "The transaction the money went out with. Empty: not one in the app.",
    "sync_state.last_pulled_at": "The latest updated_at copied so far. Only later rows are copied next.",
    "sync_state.rows_moved": "Rows copied by the last run.",
    "reports.period": "A month (yyyy-MM), or all; all-2, all-3 and so on are the next pages of a long one.",
    "change_log.before": "The whole row as it was.",
    "change_log.after": "The whole row as it became. Empty: it was deleted.",
}


def upgrade(client: Any) -> None:
    try:
        with client.cursor() as cursor:
            for kind, said in (("TABLE", TABLES), ("VIEW", VIEWS), ("COLUMN", COLUMNS)):
                for name, text in said.items():
                    # The names are the ones above; only the text is a value.
                    cursor.execute(f"COMMENT ON {kind} {name} IS %s", (text,))
        client.commit()
    except Exception:
        client.rollback()
        raise
