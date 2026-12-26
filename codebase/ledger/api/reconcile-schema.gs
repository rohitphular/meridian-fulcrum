// =============================================================================
// LEDGER — Reconcile: the tab's shape, the limit of the list, and every word
// the screen and the Accounts rows show. Nothing here reads or writes.
// =============================================================================

// One row each time an account was found to match its statement. A later
// statement is a new row; the latest one of an account can be corrected in
// place. statement_balance is in the account's own currency, kept beside it.
// request_id is the id the form gave the save, so the same save sent twice
// (its first answer was lost) is one row.
const RECONCILIATION_COLUMNS = ['account_id', 'statement_date', 'statement_balance', 'currency_code', 'request_id'];
const RECONCILIATION_KEY_COLUMNS = ['account_id', 'statement_date', 'statement_balance'];

// The name of the screen, and of the action on an Accounts row that opens it.
const RECONCILE_TITLE = 'Reconcile';

// The list to compare with the statement shows at most this many rows, the
// ones nearest the statement date. The balances are of all of them.
const RECONCILE_LIST_CAP = 400;

// Every word of the screen. `{name}` places are filled in by the server.
function reconcileWords_() {
  return {
    title:         RECONCILE_TITLE,
    about_label:   'About this',
    intro:         'Check that {account} in Ledger agrees with the statement from the bank on a date, and record that it did.',
    date_label:    'Statement closing date',
    balance_label: 'Closing balance ({currency})',
    balance_hint:  'The balance the statement ends on, in {currency}.',
    debt_hint:     'The balance the statement ends on, in {currency}. For a debt, enter what you owed as a negative number: \u22121510.',
    check_label:   'Compare',
    save_label:    'Record as reconciled',
    back_label:    'Back to Accounts',
    again_label:   'Reconcile another date',
    replace_label: 'Replace the reconciliation to {date}',
    matches_text:  'Ledger matches the statement: {balance} on {date}.',
    higher_text:   'Ledger is {difference} higher than the statement on {date}.',
    lower_text:    'Ledger is {difference} lower than the statement on {date}.',
    cause_hint:    'The usual causes are a transaction missing from Ledger, one entered twice, or a wrong amount. Compare the list below with the statement line by line, correct what differs, then compare again.',
    sign_hint:     'A debt is held as a negative number here. If the statement shows what you owe without a minus sign, enter it with one.',
    ledger_label:  'Ledger on {date}',
    statement_label: 'Statement',
    difference_label: 'Difference',
    list_title:    'Transactions to compare',
    list_empty:    'No transactions on this account in that period.',
    add_label:     NEW_TRANSACTION_TITLE,
    import_label:  IMPORT_TITLE,
    row_reconciled: 'Reconciled to {date}',
    row_broken:    'No longer matches its {date} statement: {difference} out',
  };
}
