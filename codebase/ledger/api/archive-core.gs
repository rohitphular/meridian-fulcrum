// =============================================================================
// LEDGER — Archive: the transactions that have left the sheet, kept in a tab of
// their own so that a search can look through every month (0.82).
//   write_archive          the local job only: replaces the tab whole
//   view_all_transactions  the Transactions list over every month
// The sheet proper holds the current month and the three before it. Each sync
// writes every older transaction here from Postgres, just before the reports,
// and says in one of them (REPORT_ARCHIVE) how many rows that was and up to
// which cut-off. No other screen reads this tab and no figure is made from it:
// they have the reports. A row here can be read and never changed.
// =============================================================================

// One row per transaction. `split` is "beneficiary_key:share" for each person
// it was for, with commas between. `from_display` and `to_display` are its
// amounts in `display_currency` at its own day's rate, because the rates of
// those days have left the sheet too; empty when that day had none.
const ARCHIVE_COLUMNS = ['id', 'occurred_at', 'subcategory_key', 'from_account_id', 'from_amount', 'to_account_id', 'to_amount',
  'payee_id', 'project_id', 'description', 'split', 'from_display', 'to_display', 'display_currency', 'created_at'];
const REPORT_ARCHIVE = 'older-transactions';
const ARCHIVE_ROWS_MAX = 100000;

function archiveSheet_() {
  return getOrCreateSheet(ARCHIVE_SHEET, ARCHIVE_COLUMNS, { sync: false });
}

// The tab as a read finds it, or null: by its old name until the first change after 1.16 has renamed it.
function archiveTab_() {
  const sheet = existingSheet_(ARCHIVE_SHEET);
  return sheet !== null ? sheet : existingSheet_(ARCHIVE_SHEET_WAS);
}

// { rows, missing }: the older transactions in the shape of a transactions row,
// each marked `_older`; `missing` is the day before which nothing can be said
// because no sync has written the tab since the cut-off moved ('' when whole).
function readArchive_() {
  const cutoff = currentCutoff_();
  if (cutoff === '') return { rows: [], missing: '' };
  const sheet = archiveTab_();
  const rows = (sheet === null ? [] : sheetToObjects(sheet)).filter(function(row) { return textOf_(row.id) !== ''; });
  const report = reportOf_(REPORT_ARCHIVE, REPORT_PERIOD_ALL);
  const whole = report !== null && textOf_(report.payload.cutoff) === cutoff && Number(report.payload.count) === rows.length;
  const held = {};
  readTransactions_().forEach(function(row) { held[textOf_(row.id).toLowerCase()] = true; });
  return {
    // One the sheet still has is read there: a prune that has not finished shows nothing twice.
    rows: rows.filter(function(row) { return held[textOf_(row.id).toLowerCase()] !== true; }).map(function(row) {
      row._older = true;
      row.deleted_at = '';
      return row;
    }),
    missing: whole ? '' : cutoff,
  };
}

// Who an older transaction was for, as splitOf_ says it for one in the sheet.
function archiveSplit_(row) {
  return textOf_(row.split).split(',').map(function(part) {
    const at = part.lastIndexOf(':');
    return { beneficiary_key: part.slice(0, at).trim(), share_percent: Number(part.slice(at + 1)) };
  }).filter(function(part) { return part.beneficiary_key !== '' && Number.isFinite(part.share_percent); });
}

// Why an older row has neither Edit nor Delete.
function archiveLocked_() {
  return 'Before ' + cutoffLabel_(currentCutoff_()) + ': it can be read here, not changed.';
}

// The Transactions list over every month: what is in the sheet and what has left it.
function viewAllTransactions_(params) {
  return transactionsView_(params, readArchive_());
}

// ── write_archive (the local job only) ────────────────────────────────────────

const ARCHIVE_MONEY = /^-?\d+(\.\d{1,2})?$/;

// The rows as they will be stored, or null when any of them is not right.
// `rows` is a list of lists in the order of ARCHIVE_COLUMNS, every value text.
function checkedArchive_(rows) {
  if (!Array.isArray(rows) || rows.length > ARCHIVE_ROWS_MAX) return null;
  const seen = {}, checked = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!Array.isArray(row) || row.length !== ARCHIVE_COLUMNS.length || !row.every(function(value) { return typeof value === 'string'; })) return null;
    const entry = {};
    ARCHIVE_COLUMNS.forEach(function(column, at) { entry[column] = row[at]; });
    if (!REQUEST_ID_PATTERN.test(entry.id) || seen[entry.id] === true) return null;
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(entry.occurred_at) || entry.subcategory_key === '' || entry.display_currency === '') return null;
    const amounts = ['from_amount', 'to_amount', 'from_display', 'to_display'];
    if (amounts.some(function(column) { return entry[column] !== '' && !ARCHIVE_MONEY.test(entry[column]); })) return null;
    amounts.forEach(function(column) { if (entry[column] !== '') entry[column] = Number(entry[column]); });
    seen[entry.id] = true;
    checked.push(entry);
  }
  return checked;
}

// The tab becomes exactly these rows, in one write: blanks go over any old rows left.
function writeArchive_(body) {
  const refused = jobRefusal_(body) || resetRefusal_();
  if (refused !== null) return refused;
  const checked = checkedArchive_(body.rows);
  if (checked === null) return { ok: false, error: 'archive_invalid' };
  const sheet = archiveSheet_();
  const headers = sheetHeaders_(sheet);
  const rows = checked.map(function(entry) { return rowValues_(headers, entry); });
  const blank = headers.map(function() { return ''; });
  for (let n = rows.length; n < sheet.getLastRow() - 1; n++) rows.push(blank);
  if (rows.length > 0) {
    const short = rows.length + 1 - sheet.getMaxRows();
    if (short > 0) sheet.insertRowsAfter(sheet.getMaxRows(), short);
    sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
  }
  console.log('writeArchive_: rows=' + checked.length);
  return { ok: true, data: { written: checked.length } };
}
