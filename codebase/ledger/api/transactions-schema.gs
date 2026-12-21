// =============================================================================
// LEDGER — Transactions: table shape and the fixed values of the add form.
// One row per event. The kind is read from the subcategory, never stored.
// =============================================================================

// payee_id (task 09) and recurring_id (task 12) are created now and left empty.
const TRANSACTION_COLUMNS = ['occurred_at', 'timezone', 'subcategory_key', 'from_account_id', 'from_amount',
  'to_account_id', 'to_amount', 'payee_id', 'description', 'area', 'city', 'country', 'recurring_id'];
// A tab named `transactions` without these belongs to the old app (see getOrCreateSheet).
const TRANSACTION_KEY_COLUMNS = ['subcategory_key', 'from_account_id', 'to_account_id'];

const INCOME_KIND   = 'income';
const SPENDING_KIND = 'spending';
const TRANSFER_KIND = 'transfer';

// The kinds the add form offers, in form order. The server validates all four
// kinds whatever the form offers; task 07 adds the other two here.
const ADD_FORM_KINDS = [SPENDING_KIND, INCOME_KIND];
const ADD_FORM_DEFAULT_KIND = SPENDING_KIND;

// How many recently used subcategories lead each kind's list in the form.
const RECENT_SUBCATEGORIES = 5;

// A transaction may be dated up to this far ahead of now, no further.
const FUTURE_ALLOWANCE_MS = 86400000;

// Kinds have fixed icons; categories carry their own in the lookups.
function kindIcons_() {
  return { income: 'in', spending: 'out', transfer: 'swap', adjustment: 'adjust' };
}

// The label over each account field, by kind.
function sideLabels_(kindKey) {
  return kindKey === INCOME_KIND || kindKey === SPENDING_KIND
    ? { from: 'Paid from', to: 'Paid into' }
    : { from: 'From', to: 'To' };
}

// Saved, but worth a second look.
function transactionWarnings_() {
  return {
    liability_above_zero: 'This debt is now above zero, which usually means interest was never recorded.',
    over_credit_limit:    'This takes the account past its credit limit.',
  };
}
