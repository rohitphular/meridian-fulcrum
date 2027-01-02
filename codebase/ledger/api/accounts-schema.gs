// =============================================================================
// LEDGER — Accounts: table shapes, fixed values, and the guide that says which
// term fields the form shows for each subtype.
// =============================================================================

const ACCOUNT_COLUMNS = ['name', 'institution', 'subtype_key', 'currency_code', 'ownership_percent',
  'opening_balance', 'tracking_from', 'opened_on', 'closed_on', 'project_id', 'notes', 'is_active'];
// A tab named `accounts` without these belongs to the old app (see getOrCreateSheet).
const ACCOUNT_KEY_COLUMNS = ['subtype_key', 'tracking_from', 'opening_balance', 'currency_code'];

const TERMS_COLUMNS = ['account_id', 'valid_from', 'valid_until', 'rate_type', 'interest_rate', 'credit_limit',
  'statement_day', 'original_principal', 'term_months', 'end_on', 'linked_account_id'];
const TERMS_KEY_COLUMNS = ['account_id', 'interest_rate'];

const VALUATION_COLUMNS = ['account_id', 'valued_on', 'value', 'note'];
const VALUATION_KEY_COLUMNS = ['account_id', 'valued_on', 'value'];

// The three account types. The type is read from the subtype, never stored.
const CASH_BANK_TYPE  = 'cash-bank';
const INVESTMENT_TYPE = 'investment';
const LIABILITY_TYPE  = 'liability';

// What a mortgage can be secured on.
const PROPERTY_SUBTYPE = 'property';

const RATE_TYPE_VALUES = ['fixed', 'variable'];

// Every term, in form order. `input` tells the form which control to draw:
//   decimal | integer | date | choice (options sent with it) | account
function termFieldDefs_() {
  return [
    { key: 'interest_rate',      label: 'Interest rate (% a year)', input: 'decimal' },
    { key: 'rate_type',          label: 'Rate type',                input: 'choice'  },
    { key: 'credit_limit',       label: 'Credit limit',             input: 'decimal' },
    { key: 'statement_day',      label: 'Statement day (1\u201331)', input: 'integer' },
    { key: 'original_principal', label: 'Original amount',          input: 'decimal' },
    { key: 'term_months',        label: 'Term (months)',            input: 'integer' },
    { key: 'end_on',             label: 'Ends on',                  input: 'date'    },
    { key: 'linked_account_id',  label: 'Secured on',               input: 'account' },
  ];
}

// The columns of a set of terms the owner fills in; the others say whose and when.
function termKeys_() {
  return termFieldDefs_().map(function(field) { return field.key; });
}

// Which terms are worth filling per subtype. A guide for the form, not
// validation: any term may be stored on any account.
function termGuide_() {
  return {
    'credit-card':   ['interest_rate', 'credit_limit', 'statement_day'],
    'bnpl':          ['interest_rate', 'credit_limit', 'statement_day'],
    'personal-loan': ['interest_rate', 'original_principal', 'term_months', 'end_on'],
    'family-loan':   ['interest_rate', 'original_principal', 'end_on'],
    'mortgage':      ['interest_rate', 'rate_type', 'original_principal', 'term_months', 'end_on', 'linked_account_id'],
    'savings':       ['interest_rate', 'rate_type'],
    'fixed-deposit': ['interest_rate', 'original_principal', 'term_months', 'end_on'],
  };
}

// The line under the form's Terms heading, by subtype. A loan (a debt with a
// term in months: a personal loan, a mortgage) is repaid by a payment that
// comes round, and that is set on Recurring, not here; the sentence about it
// is for loans only. `fields` are the subtype's terms (termGuide_).
function termsHint_(typeKey, fields) {
  return typeKey === LIABILITY_TYPE && fields.indexOf('term_months') !== -1
    ? 'Optional. The monthly payment is not here: it is set on Recurring.'
    : 'Optional.';
}

// The types of account a bank sends statements for: they can be reconciled
// against one, and a statement file can be imported into them. An investment
// (a property, a pension, shares) is known by its valuations instead.
function statementTypes_() {
  return [CASH_BANK_TYPE, LIABILITY_TYPE];
}

// Every word of the Accounts screen's own form and of its closed accounts.
function accountWords_() {
  return {
    new_title:      'New account',
    add_label:      'Add account',
    edit_title:     'Edit {name}',
    // The same form opened from Debts (0.77).
    new_debt_title: 'New debt',
    add_debt_label: 'Add debt',
    save_label:     'Save changes',
    cancel_label:   'Cancel',
    added_text:     'Account added.',
    saved_text:     'Changes saved.',
    valued_text:    'Valuation saved.',
    close_label:    'Close account',
    close_ask:      'Close this account? Its history stays, and it can be reopened.',
    close_yes:      'Yes, close',
    close_no:       'Keep',
    empty_text:     'No accounts yet. Add the first one to see what you own and what you owe.',
    none_open_text: 'No open accounts. Add one, or reopen a closed one below.',
    closed_title:   'Closed accounts',
    closed_hint:    'Closed accounts are left out of net worth and are not offered on any form. Their history stays.',
    reopen_label:   'Reopen',
  };
}

// The hint under Opening balance, by account type.
function openingHint_(typeKey) {
  return typeKey === LIABILITY_TYPE
    ? 'What you owed that day, as a negative number: \u22121510.'
    : 'What it held that day. Zero or more.';
}

// What can be done from an Accounts row. `types` says which rows carry it;
// `section` names the screen it opens, when it opens one.
// The icon of each of the three types (0.41): on its group's card and beside
// its total. A type the lists have since gained gets the wallet.
function accountTypeIcon_(typeKey) {
  const icons = {};
  icons[CASH_BANK_TYPE] = 'bank';
  icons[INVESTMENT_TYPE] = 'pie';
  icons[LIABILITY_TYPE] = 'down';
  return Object.prototype.hasOwnProperty.call(icons, typeKey) ? icons[typeKey] : 'wallet';
}

// The owner's own words for the way from a row to its transactions (0.74).
const SHOW_TRANSACTIONS_LABEL = 'Transactions';

function accountActions_() {
  return [
    { key: 'edit',      label: 'Edit',          icon: 'pencil', types: [CASH_BANK_TYPE, INVESTMENT_TYPE, LIABILITY_TYPE] },
    { key: 'valuation', label: 'Value', icon: 'plus',   types: [INVESTMENT_TYPE] },
    // Opens the Reconcile screen for the row's account (reconcile-core.gs). An
    // investment is known by its valuations, so it does not carry this.
    { key: 'reconcile', label: RECONCILE_TITLE, icon: 'scales', types: statementTypes_(), section: 'reconcile' },
    // Opens Transactions on the month in the header, narrowed to the row's account (0.74). A closed account offers it too.
    { key: 'transactions', label: SHOW_TRANSACTIONS_LABEL, icon: 'list', types: [CASH_BANK_TYPE, INVESTMENT_TYPE, LIABILITY_TYPE], section: 'transactions:group:' + TRANSACTION_GROUP_ACCOUNT },
  ];
}
