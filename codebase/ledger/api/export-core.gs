// =============================================================================
// LEDGER — Export: the transactions the list is showing, as a CSV file.
//   export_transactions  a GET that takes what view_transactions takes, plus
//                        `scope`, and answers { filename, text, count, message }.
//                        Writes nothing.
// The rows are the ones the Transactions list counts (matchingTransactions_ in
// transactions-view.gs): deleted rows are never among them. The browser turns
// `text` into a download and shows `message`; it decides nothing.
// Nothing of a row (no payee, no description, no amount) is ever logged:
// counts only.
// =============================================================================

// The most rows one file takes. More is refused with a sentence.
const EXPORT_MAX_ROWS = 5000;

// What can be exported: what the list is showing (the month, with the filter
// and the search), or every month the sheet still holds, unfiltered.
const EXPORT_SCOPE_LIST = 'list';
const EXPORT_SCOPE_ALL  = 'all';

// The columns, in this order: the ones of a transactions file as it is imported
// (importColumns_ in import-types.gs), so that the file of a month that is
// exported takes the place of the one that was filled in, under the same name
// (1.18). A Ref comes back with its row; one recorded in the app has none. The
// file of everything ends with five more. One row per transaction, oldest first. `Amount` is
// what the transaction did to `Account`: money out is negative, money in is
// positive. A transaction with two accounts (a transfer, a debt repayment) is
// one row: `Account` is the one the money left, and the three `Other` columns
// say where it arrived and how much arrived there, in that account's currency.
const EXPORT_COLUMNS = ['Ref', 'Date', 'Account', 'Type', 'Category group', 'Category', 'Payee', 'Description', 'Amount', 'For', 'Other account', 'Other amount', 'Project'];
const EXPORT_MORE_COLUMNS = ['Currency', 'Amount in display currency', 'Display currency', 'Other currency', 'Id'];

// What the file is called: 0-2027-01-transactions.csv for a whole month, as the
// one that was imported. A list that is narrowed has a name of its own, so that
// it never takes the place of the whole month.
function exportFilename_(scope, span, month, filtered) {
  return '0-' + (scope === EXPORT_SCOPE_ALL ? 'all' : span ? 'all-months' : month) + '-transactions' + (filtered ? '-filtered' : '') + '.csv';
}

// The Ref a person gave the row, or ''. It is kept in small letters, and read whatever its letters are.
function exportRef_(row) {
  const ref = textOf_(row.import_ref);
  return ref.indexOf(IMPORT_TYPED_REF_PREFIX) === 0 ? ref.slice(IMPORT_TYPED_REF_PREFIX.length).toUpperCase() : '';
}

// The byte order mark Excel needs to read the file as UTF-8, and the line end
// RFC 4180 asks for.
const EXPORT_BOM  = '\ufeff';
const EXPORT_CRLF = '\r\n';

// The button on Transactions, and what it offers. Each choice's `scope` is
// sent back as it is.
function exportAction_() {
  return {
    key: 'export', label: 'Export', icon: 'download',
    export: {
      title: 'Export to CSV',
      hint: 'A CSV file opens in Excel, Numbers and Google Sheets. Deleted transactions are left out.',
      choices: [
        { scope: EXPORT_SCOPE_LIST, label: 'What this list shows' },
        { scope: EXPORT_SCOPE_ALL,  label: 'Everything in the sheet' },
      ],
      cancel_label: 'Cancel',
    },
  };
}

// A text cell. One that a spreadsheet would read as a formula (it starts with
// = + - @, a tab or a carriage return) gets an apostrophe in front, so it is
// opened as the text it is. Then RFC 4180: a cell with a quote, a comma, a
// line break, or a space at either end is quoted, and a quote inside is doubled.
function exportText_(value) {
  const text = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? "'" + text : text;
  return /[",\r\n]/.test(safe) || /^\s|\s$/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
}

// A money cell: a plain number with a full stop and two places, the minus an
// ordinary hyphen, never quoted and never given an apostrophe, so a
// spreadsheet reads it as the number it is. Empty for no amount.
function exportAmount_(amount) {
  return amount === null ? '' : amountText_(amount);
}

// export_transactions. `scope` is one of exportAction_'s; anything else is the
// list. For the list, `month`, `kind`, `subcategory_key`, `beneficiary`, `group` and `q`
// are read exactly as view_transactions reads them.
function exportTransactions_(params) {
  const scope = textOf_(params.scope) === EXPORT_SCOPE_ALL ? EXPORT_SCOPE_ALL : EXPORT_SCOPE_LIST;
  const context = transactionListContext_();
  const everything = scope === EXPORT_SCOPE_ALL;
  // The list over every month (0.82): the file has what the list shows, older months too.
  const span = !everything && textOf_(params.span) === TRANSACTION_SPAN_ALL;
  const month = isMonth_(params.month) ? textOf_(params.month) : currentMonth_();
  const filter = everything ? transactionFilter_({}, context) : transactionFilter_(params, context);
  const entries = matchingTransactions_(context, filter, everything || span ? '' : month, span ? readArchive_().rows : []);
  const monthLabel = span ? 'any month' : monthOption_(month).label;

  if (entries.length === 0) {
    console.log('exportTransactions_: scope=' + scope + ' rows=0');
    const gone = currentCutoff_();
    return {
      ok: false, error: 'export_nothing',
      message: everything ? 'There are no transactions in the sheet yet, so there is nothing to export.'
        // A month a sync has moved out is not empty: it is somewhere else.
        : !span && gone !== '' && month < gone.slice(0, 7) ? monthLabel + ' has left the sheet and is kept in Postgres, so it cannot be exported from here.'
        : filter.filtered ? 'Nothing in ' + monthLabel + ' matches, so there is nothing to export.'
        : 'Nothing is recorded in ' + monthLabel + ', so there is nothing to export.',
    };
  }
  if (entries.length > EXPORT_MAX_ROWS) {
    console.warn('exportTransactions_: error=export_too_many scope=' + scope + ' rows=' + entries.length);
    return {
      ok: false, error: 'export_too_many',
      message: 'That is ' + entries.length + ' transactions, and one file takes at most ' + EXPORT_MAX_ROWS + '. '
        + (everything ? 'Export one month at a time instead.' : 'Narrow the list, then export again.'),
    };
  }

  const display = context.display;
  const self = selfKey_(readLookup_('beneficiaries'));
  let unrated = 0;
  const lines = [EXPORT_COLUMNS.concat(everything ? EXPORT_MORE_COLUMNS : []).map(exportText_).join(',')];
  entries.slice().reverse().forEach(function(entry) {
    const row = entry.row, category = entry.category;
    const day = entry.at.slice(0, 10);
    const hasFrom = textOf_(row.from_account_id) !== '', hasTo = textOf_(row.to_account_id) !== '';
    const from = hasFrom ? context.accountFor(row.from_account_id) : null;
    const to = hasTo ? context.accountFor(row.to_account_id) : null;
    // The account the row is about: the one the money left, else the one it arrived in.
    const account = hasFrom ? from : to;
    const amount = hasFrom ? -(Number(row.from_amount) || 0) : (Number(row.to_amount) || 0);
    const currency = account === null ? '' : textOf_(account.currency_code);
    const side = everything ? sideInDisplay_(context, entry, hasFrom ? 'from' : 'to') : 0;
    if (side === null) unrated++;
    const inDisplay = side === null ? null : hasFrom ? -side : side;
    const two = hasFrom && hasTo;
    lines.push([
      exportText_(exportRef_(row)),
      exportText_(day),
      exportText_(account === null ? '' : textOf_(account.name)),
      exportText_(category === null ? '' : textOf_(category.kind_value)),
      exportText_(category === null ? '' : textOf_(category.category_value)),
      exportText_(category === null ? textOf_(row.subcategory_key) : textOf_(category.subcategory_value)),
      exportText_(context.payeeOf(row)),
      exportText_(textOf_(row.description)),
      exportAmount_(amount),
      exportText_(everything ? splitText_(entry.split, context.beneficiaryNames) : whoForText_(entry.split, context.beneficiaryNames, self)),
      exportText_(two && to !== null ? textOf_(to.name) : ''),
      exportAmount_(two ? (Number(row.to_amount) || 0) : null),
      exportText_(context.projectOf(row)),
    ].concat(everything ? [
      exportText_(currency),
      exportAmount_(inDisplay),
      exportText_(display),
      exportText_(two && to !== null ? textOf_(to.currency_code) : ''),
      exportText_(textOf_(row.id)),
    ] : []).join(','));
  });

  const count = entries.length;
  const counted = countText_(count, 'transaction', 'transactions');
  const cutoff = currentCutoff_();
  let message;
  if (everything) {
    const first = monthOption_(entries[entries.length - 1].at.slice(0, 7)).label, last = monthOption_(entries[0].at.slice(0, 7)).label;
    message = 'Exported ' + counted + ': everything in the sheet, ' + (first === last ? first : first + ' to ' + last) + '.'
      // Said plainly: the file is not the whole history once a sync has moved some out.
      + (cutoff === '' ? '' : ' History before ' + cutoffLabel_(cutoff) + ' has left the sheet and is kept in Postgres: it is not in this file.');
  } else {
    message = 'Exported ' + counted + ' from ' + (span ? 'all months' : monthLabel) + (filter.filtered ? ', as the list is narrowed.' : '.');
  }
  if (unrated > 0) {
    message += ' ' + (unrated === count ? (count === 1 ? 'It has' : 'They have') : unrated + ' of them ' + (unrated === 1 ? 'has' : 'have'))
      + ' no exchange rate on that date, so the amount in ' + display + ' is left empty there.';
  }
  console.log('exportTransactions_: scope=' + scope + ' rows=' + count + ' filtered=' + filter.filtered + ' unrated=' + unrated);
  return {
    ok: true,
    data: {
      filename: exportFilename_(scope, span, month, filter.filtered),
      mime: 'text/csv;charset=utf-8',
      text: EXPORT_BOM + lines.join(EXPORT_CRLF) + EXPORT_CRLF,
      count: count,
      message: message,
    },
  };
}
