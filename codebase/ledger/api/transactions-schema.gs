// =============================================================================
// LEDGER — Transactions: table shape and the fixed values of the add form.
// One row per event. The kind is read from the subcategory, never stored.
// =============================================================================

// payee_id names a row of the payees tab. recurring_id names the recurring
// transaction an entry confirms; empty on every other.
const TRANSACTION_COLUMNS = ['occurred_at', 'timezone', 'subcategory_key', 'from_account_id', 'from_amount',
  'to_account_id', 'to_amount', 'payee_id', 'description', 'area', 'city', 'country', 'recurring_id'];
// A tab named `transactions` without these belongs to the old app (see getOrCreateSheet).
const TRANSACTION_KEY_COLUMNS = ['subcategory_key', 'from_account_id', 'to_account_id'];

const INCOME_KIND   = 'income';
const SPENDING_KIND = 'spending';
const TRANSFER_KIND = 'transfer';
const ADJUSTMENT_KIND = 'adjustment';

// The kinds the add form offers, in form order.
const ADD_FORM_KINDS = [SPENDING_KIND, INCOME_KIND, TRANSFER_KIND, ADJUSTMENT_KIND];
const ADD_FORM_DEFAULT_KIND = SPENDING_KIND;

// How many recently used subcategories lead each kind's list in the form.
const RECENT_SUBCATEGORIES = 5;

// The Transactions list sends at most this many rows of a month, newest first.
const TRANSACTION_LIST_CAP = 250;

// A transaction may be dated up to this far ahead of now, no further.
const FUTURE_ALLOWANCE_MS = 86400000;

// Kinds have fixed icons; categories carry their own in the lookups.
function kindIcons_() {
  return { income: 'in', spending: 'out', transfer: 'swap', adjustment: 'adjust' };
}

// The label over each account field, by kind. An adjustment has one account,
// named by what happens to it.
function sideLabels_(kindKey) {
  if (kindKey === INCOME_KIND || kindKey === SPENDING_KIND) return { from: 'Paid from', to: 'Paid into' };
  if (kindKey === ADJUSTMENT_KIND) return { from: 'Account to decrease', to: 'Account to increase' };
  return { from: 'From', to: 'To' };
}

// The line under the add form for the kinds that count as neither income nor
// spending. Income and spending need no such line.
function kindRules_() {
  return {
    transfer:   'A transfer counts as neither income nor spending.',
    adjustment: 'An adjustment counts as neither income nor spending. It only corrects a balance.',
  };
}

// Saved, but worth a second look.
function transactionWarnings_() {
  return {
    liability_above_zero: 'This debt is now above zero, which usually means interest was never recorded.',
    over_credit_limit:    'This takes the account past its credit limit.',
  };
}
