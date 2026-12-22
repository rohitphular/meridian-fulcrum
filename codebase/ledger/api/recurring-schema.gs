// =============================================================================
// LEDGER — Recurring transactions: table shape and the fixed values of the
// Recurring screen. A recurring transaction is a template: it never moves
// money, it only says what is expected and when.
// =============================================================================

const RECURRING_COLUMNS = ['name', 'subcategory_key', 'from_account_id', 'to_account_id', 'amount', 'frequency',
  'day_of_month', 'day_of_week', 'month_of_year', 'start_on', 'end_on', 'payee_id', 'is_active', 'notes', 'request_id'];
// request_id is the id the form gave the draft an item was created from, so a
// save whose answer was lost is not made twice (as on transactions). It is the
// last column: a tab made before it gets it added at the end, no cell moved.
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
