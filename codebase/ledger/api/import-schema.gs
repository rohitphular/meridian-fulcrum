// =============================================================================
// LEDGER — Import: the limits, the column names a bank statement is read by,
// and every word the import screen shows. Nothing here reads or writes.
// =============================================================================

// The name of the screen, and of the button on Transactions that opens it.
const IMPORT_TITLE = 'Import statement';

// The largest file taken, as characters of text, and the most rows of one
// import. Both are sent to the screen (view_import) and enforced here.
const IMPORT_MAX_CHARS = 1000000;
const IMPORT_MAX_ROWS  = 500;

// A file with more columns than this is not a statement.
const IMPORT_MAX_COLUMNS = 60;

// A date or an amount is never longer than this; a longer cell is not read as one.
const IMPORT_CELL_MAX = 40;

// The header row is looked for in this many rows at the top of the file: a
// bank may put its own lines (the account, the period) above it.
const IMPORT_HEADER_ROWS = 30;

// What an import_ref starts with. The rest is 32 hex digits; the letters in
// front keep Sheets from ever reading one as a number.
const IMPORT_REF_PREFIX = 'imp_';
// The same for a Ref the person wrote in the file (import-refs.gs), and how
// long one may be.
const IMPORT_TYPED_REF_PREFIX = 'ref_';
// The Ref the app gives a transaction that is added here (1.19, import-refs.gs). It is
// told apart from a typed one: a row of a file that turns out to be this
// transaction may still give it the Ref it has there.
const IMPORT_APP_REF_PREFIX = 'app_';
const IMPORT_TYPED_REF_MAX = 40;

// A payee is suggested for a row when its whole name is in the description,
// and the name has at least this many letters and digits.
const IMPORT_PAYEE_MATCH_MIN = 4;

// What a column of the file can be, in the order the form lists them.
const IMPORT_ROLES = ['date', 'description', 'amount', 'money_out', 'money_in', 'balance'];

// How a date written with numbers alone is read: 03/11/2026 is 3 November
// day first and 11 March month first. A date that starts with its year, or
// names its month, reads the same under all three.
const IMPORT_DATE_FORMATS = ['dmy', 'mdy', 'ymd'];

const IMPORT_MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// What a header is called for each role, tried in this order on the header
// with everything but its letters and digits taken out ("Paid out (£)" is
// `paidout`). The first column that fits the earliest pattern is the one. The
// two money columns and the balance are found before the single amount, so
// "Debit Amount" is never taken for it.
function importHeaderPatterns_() {
  const code = '([a-z]{3})?';
  return {
    date:        [/^(transaction|trans|tran|txn)?date$/, /^(posting|posted|post|value|booking|completed|started|settlement|processed)date$/, /^date/, /date$/, /^(when|datetime|timestamp)$/],
    money_out:   [new RegExp('^(debit|debits|dr|withdrawal|withdrawals|withdrawn|moneyout|paidout|out)(amount|amt)?' + code + '$')],
    money_in:    [new RegExp('^(credit|credits|cr|deposit|deposits|deposited|moneyin|paidin|in)(amount|amt)?' + code + '$')],
    balance:     [/balance/],
    amount:      [new RegExp('^(transaction|txn)?(amount|value)' + code + '$'), /amount/],
    description: [/description|narrati|particular|remark|detail/, /^(merchant|merchantname|counterparty|payee|payeename|name)$/, /^(memo|reference|transactionreference|notes)$/],
  };
}

// The order the roles are settled in (see importHeaderPatterns_).
const IMPORT_ROLE_ORDER = ['date', 'money_out', 'money_in', 'balance', 'amount', 'description'];

// The size limit in words: '1 MB'.
function importSizeText_() {
  return (IMPORT_MAX_CHARS / 1000000) + ' MB';
}

// The line under the title (0.48): facts about what the screen takes, not an instruction.
function importSummary_() {
  return screenFacts_(['CSV file', 'up to ' + importSizeText_(), IMPORT_MAX_ROWS + ' rows at most']);
}

// What the import does, behind the screen's disclosure: the sentence that used to stand under the title.
const IMPORT_ORDER_TEXT = 'Loading your data for the first time? Import in this order: projects, beneficiaries, accounts, payees, recurring transactions, then transactions. A budget can come at any time. A row that names a project or an account that is not there yet is refused, and none is made for it.';

function importHow_(intro) {
  return { label: 'About this', lines: [intro, 'Importing the same file twice is safe: what is already there is left out.', IMPORT_ORDER_TEXT] };
}

// Every word of the screen. `{name}` places are filled in by the server
// before a sentence is sent, except `commit_label`, whose {count} the screen
// fills with the number of rows ticked.
function importWords_() {
  return {
    title:        IMPORT_TITLE,
    intro:        'Bring a bank statement into one account. Download it from your bank as a CSV file. Nothing is saved until you have seen every row and pressed Import.',
    account_label: 'Account',
    account_empty_text: 'You have no open account to import into yet.',
    accounts_link: 'Add an account',
    file_label:   'Statement file (.csv)',
    file_hint:    '',   // the limits are under the title, and the rest is behind its "i" (1.1)
    file_chosen_text: 'Chosen: {name}',
    file_failed_text: 'That file could not be read on this device. Choose it again.',
    accept:       '.csv,text/csv,text/plain',
    preview_label: 'Preview',
    back_label:   'Back to Transactions',
    reset_label:  'Choose another file',
    again_label:  'Import another file',
    commit_label: 'Import {count} selected',
    select_label: 'Import this row',
    category_label: 'Category',
    category_placeholder: 'Choose a category',
    category_required_text: 'Choose a category to import this row.',
    transfer_hint: 'Money moved between your own accounts is a Transfer: choose that category and the other account. Import it from one of the two statements only; the other statement then shows it as already recorded.',
    other_placeholder: 'Choose an account',
    other_required_text: 'Choose the other account to import this row.',
    payee_label:  'Payee',
    payee_placeholder: 'No payee',
    payee_hint:   'A name that is not a payee yet is added with the import.',
    apply_all_label: 'Use this category for every row with this description',
    mapping_title: 'Columns and date format',
    mapping_hint: 'Change these only if the rows below look wrong. The preview is made again after each change.',
    mapping_needed_text: 'The columns of this file could not be recognised. Choose the date column, the description column, and either one amount column or the money out and money in columns.',
    column_none:  'Not in this file',
    date_format_label: 'Dates written as numbers',
    flip_label:   'Spending is shown as positive',
    flip_hint:    'Tick this for a card statement where what you spent has no minus sign.',
    roles: {
      date: 'Date', description: 'Description', amount: 'Amount (one column)', money_out: 'Money out', money_in: 'Money in', balance: 'Balance (not imported)',
    },
    date_formats: { dmy: 'Day first: 31/12/2026', mdy: 'Month first: 12/31/2026', ymd: 'Year first: 2026-12-31' },
    status: { duplicate: 'Duplicate', invalid: 'Cannot be imported' },
    reasons: {
      recorded:  'A transaction on this account with the same date and amount is already recorded.',
      imported:  'This row was imported before.',
      deleted:   'This row was imported before and deleted since. Tick it to bring it back.',
      date:      'The date could not be read.',
      amount_missing: 'This row has no amount.',
      amount_both: 'This row has both money out and money in.',
    },
  };
}
