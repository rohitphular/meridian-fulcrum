// =============================================================================
// LEDGER — Budgets: table shape and the fixed words of the Budget screen.
// A budget is a monthly target for one spending subcategory, in force from
// start_month to end_month (empty: still in force). For one subcategory the
// periods never overlap, so at most one target applies in any month.
// =============================================================================

// start_month and end_month hold the first day of a month (2026-10-01). notes
// (0.62) is what the person wrote about the target: why it is what it is.
const BUDGET_COLUMNS = ['subcategory_key', 'amount', 'currency_code', 'start_month', 'end_month', 'notes'];
const BUDGET_KEY_COLUMNS = ['subcategory_key', 'start_month'];

const BUDGET_DISCRETIONARY = 'discretionary';
const BUDGET_ESSENTIAL     = 'essential';

const BUDGET_EMPTY_ICON       = 'target';
const BUDGET_BENEFICIARY_ICON = 'user';
const BUDGET_COPY_ICON        = 'calendar';

// What a cell of the list says when there is nothing to say (0.46).
const BUDGET_DASH = '\u2014';
