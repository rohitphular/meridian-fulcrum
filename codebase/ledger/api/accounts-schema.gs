// =============================================================================
// LEDGER — Accounts: table shapes, fixed values, and the guide that says which
// term fields the form shows for each subtype.
// =============================================================================

const ACCOUNT_COLUMNS = ['name', 'institution', 'subtype_key', 'currency_code', 'ownership_percent',
  'opened_on', 'closed_on', 'tracking_from', 'opening_balance', 'is_active', 'notes'];
// A tab named `accounts` without these belongs to the old app (see getOrCreateSheet).
const ACCOUNT_KEY_COLUMNS = ['subtype_key', 'tracking_from', 'opening_balance'];

const TERMS_COLUMNS = ['account_id', 'interest_rate', 'rate_type', 'credit_limit', 'statement_day',
  'original_principal', 'term_months', 'end_on', 'linked_account_id'];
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

// Which terms are worth filling per subtype. A guide for the form, not
// validation: any term may be stored on any account.
function termGuide_() {
  return {
    'credit-card':   ['interest_rate', 'credit_limit', 'statement_day'],
    'bnpl':          ['interest_rate', 'credit_limit', 'statement_day'],
    'personal-loan': ['interest_rate', 'original_principal', 'term_months', 'end_on'],
    'mortgage':      ['interest_rate', 'rate_type', 'original_principal', 'term_months', 'end_on', 'linked_account_id'],
    'savings':       ['interest_rate', 'rate_type'],
    'fixed-deposit': ['interest_rate', 'original_principal', 'term_months', 'end_on'],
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
  icons[CASH_BANK_TYPE] = 'wallet';
  icons[INVESTMENT_TYPE] = 'pie';
  icons[LIABILITY_TYPE] = 'down';
  return Object.prototype.hasOwnProperty.call(icons, typeKey) ? icons[typeKey] : 'wallet';
}

function accountActions_() {
  return [
    { key: 'edit',      label: 'Edit',          icon: 'pencil', types: [CASH_BANK_TYPE, INVESTMENT_TYPE, LIABILITY_TYPE] },
    { key: 'valuation', label: 'Add valuation', icon: 'chart',  types: [INVESTMENT_TYPE] },
    // Opens the Reconcile screen for the row's account (reconcile-core.gs). An
    // investment is known by its valuations, so it does not carry this.
    { key: 'reconcile', label: RECONCILE_TITLE, icon: 'check',  types: [CASH_BANK_TYPE, LIABILITY_TYPE], section: 'reconcile' },
  ];
}
