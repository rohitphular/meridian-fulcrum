// =============================================================================
// LEDGER — Transactions: table shape and the fixed values of the add form.
// One row per event. The kind is read from the subcategory, never stored.
// =============================================================================

// payee_id names a row of the payees tab. recurring_id names the recurring
// transaction an entry confirms; empty on every other. request_id is the id
// the Add form gave the draft this row was saved from: a second save of the
// same draft (the first answer was lost on the way back) finds the row by it
// and adds nothing. Empty on a row that was not saved from a form. A row
// brought in from a bank statement carries the id of that import there, and in
// import_ref what marks its line of the statement (import-core.gs): the same
// line imported again is found by it and adds nothing; or the Ref its row has
// in a file, or the one the app gave it when it was added here (import-refs.gs,
// 1.19). Empty on one added before 1.19.
const TRANSACTION_COLUMNS = ['occurred_at', 'timezone', 'subcategory_key', 'payee_id', 'description',
  'from_account_id', 'from_amount', 'to_account_id', 'to_amount', 'project_id', 'recurring_id', 'area', 'city',
  'country', 'import_ref', 'request_id'];
// project_id (0.61) names the project it belongs to (projects-core.gs), worked
// out when it is saved and kept: a change of the account or the payee later
// moves nothing that is already recorded.
// What a request_id looks like: a UUID, as crypto.randomUUID() makes one.
const REQUEST_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// A tab named `transactions` without these belongs to the old app (see getOrCreateSheet).
// Since 0.51 the three columns every figure is made from are among them: a
// header renamed by hand answers sheet_header_damaged, naming the column,
// where every transaction used to vanish from the screens without a word.
const TRANSACTION_KEY_COLUMNS = ['subcategory_key', 'from_account_id', 'to_account_id', 'occurred_at', 'from_amount', 'to_amount'];

const INCOME_KIND   = 'income';
const SPENDING_KIND = 'spending';
const TRANSFER_KIND = 'transfer';
const ADJUSTMENT_KIND = 'adjustment';

// The kinds the add form offers, in form order.
const ADD_FORM_KINDS = [SPENDING_KIND, INCOME_KIND, TRANSFER_KIND, ADJUSTMENT_KIND];
const ADD_FORM_DEFAULT_KIND = SPENDING_KIND;
// The subcategory a kind opens on in the add form, where it is not the first of
// its list (recently used first): a transfer opens on Move money (0.43).
const ADD_FORM_KIND_OPENS_ON = { transfer: 'move-money' };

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

// What each kind means, in a few words (0.55): under the kind's name in the
// form on a wide window, and behind "How this is worked out" on Categories.
function kindHints_() {
  return {
    spending:   'Money you paid out',
    income:     'Money that came in',
    transfer:   'Moved between your accounts',
    adjustment: 'Correct a balance',
  };
}
function kindHint_(kindKey) {
  const hints = kindHints_();
  return Object.prototype.hasOwnProperty.call(hints, kindKey) ? hints[kindKey] : '';
}

// What a row says about its kind beside its category's icon (0.41): the
// kind's name, for a screen reader and the pointer, and the kind's icon. A
// row whose category has gone has neither, and gets no marker.
function kindMark_(category) {
  const kind = category === null || category === undefined ? '' : textOf_(category.kind_key);
  const icons = kindIcons_();
  if (kind === '' || !Object.prototype.hasOwnProperty.call(icons, kind)) return { kind_value: '', kind_icon: '' };
  return { kind_value: textOf_(category.kind_value), kind_icon: icons[kind] };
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

// What the button that opens the form for a new transaction says, on
// Transactions and wherever else a screen offers it (0.39).
const NEW_TRANSACTION_TITLE = 'New transaction';
