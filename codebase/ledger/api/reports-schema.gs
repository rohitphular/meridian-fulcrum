// =============================================================================
// LEDGER — Reports: the reports tab's shape and fixed values. A report is a
// set of finished figures the local job works out from the full history in
// Postgres and writes here on every sync; the sheet only reads them.
// =============================================================================

// One row per report and period. `period` is a month (yyyy-MM), `all`, or a
// further page of `all` (`all-2`…);
// `generated_at` is the same instant on every row of one sync; `payload` is
// the figures as JSON text, amounts as decimal text with their currency code.
const REPORT_COLUMNS = ['report_key', 'period', 'generated_at', 'payload'];
const REPORT_KEY_COLUMNS = ['report_key', 'period', 'generated_at', 'payload'];

// The reports the screens read. The job may send others: a new report is a
// new key, never a new column.
const REPORT_MONTHLY = 'monthly-summary';
const REPORT_PAYEES  = 'payee-totals';
const REPORT_DEBTS   = 'debt-cost';
const REPORT_NET_WORTH     = 'net-worth';
const REPORT_BENEFICIARIES = 'beneficiary-totals';
const REPORT_RECURRING     = 'recurring-use';
// Per valued account: what moved between its latest valuation before the
// cut-off and the cut-off (valuedAt_ in accounts-core.gs). No screen shows it.
const REPORT_VALUATION_CARRY = 'valuation-carry';

const REPORT_PERIOD_ALL = 'all';
// A report too long for one cell continues on further rows: `all-2`, `all-3`…
// The first row says how many there are (`pages`).
const REPORT_PAGE_PATTERN = /^all-([2-9]|[1-9][0-9]{1,2})$/;

// A sheet cell holds 50,000 characters; a payload stays well inside that.
const REPORT_PAYLOAD_MAX_CHARS = 45000;
// Far more rows than a lifetime of months needs; a guard, not a target.
const REPORT_ROWS_MAX = 5000;

// A report older than this many days is marked as old.
const REPORT_OLD_AFTER_DAYS = 7;
