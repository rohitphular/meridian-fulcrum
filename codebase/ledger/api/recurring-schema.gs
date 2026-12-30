// =============================================================================
// LEDGER — Recurring transactions: table shape and the fixed values of the
// Recurring screen. A recurring transaction is a template: it never moves
// money, it only says what is expected and when.
// =============================================================================

const RECURRING_COLUMNS = ['name', 'subcategory_key', 'from_account_id', 'to_account_id', 'amount', 'frequency',
  'day_of_month', 'day_of_week', 'month_of_year', 'start_on', 'end_on', 'payee_id', 'is_active', 'notes', 'request_id', 'skipped_on',
  'not_matched', 'recorded_on', 'project_id'];
// request_id is the id the form gave the draft an item was created from, so a
// save whose answer was lost is not made twice (as on transactions).
// skipped_on holds the days (yyyy-MM-dd, separated by ", ") this one was
// skipped on: an occurrence the user said will not happen (skip_recurring).
// not_matched (0.43) holds the ids (separated by ", ") of the transactions the
// user said are not this one ("Not this one", unlink_recurring): such a
// transaction never stands for an occurrence of this row by matching alone.
// recorded_on (0.43) is the latest day of a transaction that stood for one of
// its occurrences without Confirm and has since left the sheet with its month
// (keepRecordedLocks_): the amount stays fixed after that, as it was before.
// project_id (0.61): the project its transactions belong to.
// All five were added after the tab was first made, each as the last column: a
// tab made before one gets it added at the end, no cell moved.
// A tab named `recurring_transactions` without these belongs to the old app (see getOrCreateSheet).
const RECURRING_KEY_COLUMNS = ['subcategory_key', 'frequency', 'start_on'];

const RECURRING_WEEKLY    = 'weekly';
const RECURRING_MONTHLY   = 'monthly';
const RECURRING_QUARTERLY = 'quarterly';
const RECURRING_YEARLY    = 'yearly';

const RECURRING_ICON = 'repeat';

// The transfer that counts as a commitment, beside all spending.
const RECURRING_DEBT_REPAYMENT = 'debt-repayment';

// The time of day a confirmed item is given when its day is not today.
const RECURRING_CONFIRM_TIME = 'T09:00';

// A transaction recorded without Confirm (typed in, or imported) stands for an
// expected occurrence when it is in the same subcategory, on the same
// account(s), for exactly the expected amount, and dated at most this many
// days before or after the day it was due (occurrenceBook_).
const RECURRING_MATCH_DAYS = 3;

const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

// A fixed list in the specification, not a lookup tab, in form order.
// `fields` are the schedule fields each one needs; the form shows only those.
// `month_hint` is the line under the month field.
function recurringFrequencies_() {
  return [
    { value: RECURRING_MONTHLY,   label: 'Every month',        fields: ['day_of_month'], month_hint: '' },
    { value: RECURRING_WEEKLY,    label: 'Every week',         fields: ['day_of_week'], month_hint: '' },
    { value: RECURRING_QUARTERLY, label: 'Every three months', fields: ['day_of_month', 'month_of_year'], month_hint: 'It falls in this month and every third month from it.' },
    { value: RECURRING_YEARLY,    label: 'Every year',         fields: ['day_of_month', 'month_of_year'], month_hint: '' },
  ];
}

// What can be done from a Recurring row.
function recurringActions_() {
  return [
    { key: 'edit', label: 'Edit', icon: 'pencil' },
  ];
}

// What can be done with one expected occurrence, beside Confirm: leave it out
// this once, and take that back; and, for one a transaction stands for by
// matching alone (recorded), say that the transaction is not this one (0.43).
function occurrenceActions_() {
  return {
    skip:   { key: 'skip', label: 'Skip', icon: 'skip' },
    unskip: { key: 'unskip', label: 'Expect again', icon: 'undo' },
    unlink: { key: 'unlink', label: 'Not this one', icon: 'x' },
  };
}
