// =============================================================================
// LEDGER — Window: the three-month window's table shape and fixed values.
// The sheet keeps the current month and the three before it; older history is
// held in Postgres by the local job, and a checkpoint per account stands in
// for it here.
// =============================================================================

// One row per account: its balance at the start of `checkpoint_on`, in its own
// currency. Every row carries the same date: the current cut-off.
const CHECKPOINT_COLUMNS = ['account_id', 'checkpoint_on', 'balance'];
const CHECKPOINT_KEY_COLUMNS = ['account_id', 'checkpoint_on', 'balance'];

// The cut-off is the first day of the month this many months before today's.
const WINDOW_MONTHS = 3;

// Script Property holding the secret only the local job knows. The three
// service actions (write_rates, write_checkpoints, prune_before) need it as
// well as a session; the app never has it, so it can never call them.
const JOB_SECRET_PROPERTY = 'LEDGER_JOB_SECRET';
const JOB_SECRET_MIN_LENGTH = 24;

// Rate rows written by the local job's backfill.
const RATE_SOURCE_LOCAL = 'local';

// The tabs prune_before removes rows from, in the order it does so.
const PRUNED_SHEETS = ['transaction_beneficiaries', 'transactions', 'exchange_rates'];
