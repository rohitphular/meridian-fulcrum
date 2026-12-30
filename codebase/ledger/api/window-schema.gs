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
// Transactions go first: if a prune stops part-way, what is left in the sheet
// is beneficiary rows whose transaction has gone (harmless, and removed by the
// next prune), never a transaction that has lost its beneficiary rows.
const PRUNED_SHEETS = ['transactions', 'transaction_beneficiaries', 'exchange_rates'];

// How each column of those tabs is compared with the copy in Postgres before
// its row may be removed (proofText_ in window-core.gs). The local job sends
// the same columns, read the same way (jobs/sync/prune.py); a column only one
// side knows refuses the prune.
function prunedColumnKinds_() {
  return {
    transactions: {
      occurred_at: 'wall', timezone: 'text', subcategory_key: 'text', from_account_id: 'uuid', from_amount: 'money',
      to_account_id: 'uuid', to_amount: 'money', payee_id: 'uuid', description: 'text', area: 'text', city: 'text',
      country: 'text', recurring_id: 'uuid', request_id: 'uuid', import_ref: 'text', project_id: 'uuid',
    },
    transaction_beneficiaries: { transaction_id: 'uuid', beneficiary_key: 'text', share_percent: 'number' },
    exchange_rates: { rate_on: 'date', currency_code: 'text', rate: 'rate', source: 'text' },
  };
}

// A plain number (a share) is compared to this many places.
const PROOF_NUMBER_DECIMALS = 6;
