// =============================================================================
// LEDGER — Restore: writes the sheet's tabs again from the copy in Postgres,
// for a sheet that was lost or damaged. The local job reads Postgres and sends
// the rows (`make restore` in jobs/); this file checks them and writes them.
//
// restore_data is switched off unless the owner has just switched it on:
//   1. the request carries a session (the router), the local job's secret, and
//      runs under the lock;
//   2. its `confirm` field is exactly RESTORE_CONFIRM_TEXT;
//   3. the Script Property RESTORE_ALLOWED_PROPERTY is exactly `yes`.
// It can never overwrite anything: every tab it would write must be empty
// under its header row, or already hold exactly the rows it would write (a
// tab an earlier run of the same restore finished). One tab that holds
// anything else refuses the whole request, with nothing written.
// A run that succeeds removes the property, so the next request is refused.
// The app has no button for it.
// =============================================================================

// The tabs a restore writes, in the order it writes them: a tab comes after
// every tab its rows point at. Built inside a function: GAS does not
// guarantee file load order.
function restoreTabs_() {
  const lookup = function(name) { return function() { return lookupSheet_(name); }; };
  return [
    { name: ACCOUNT_TYPE_GROUPS_SHEET,       sheet: lookup('account_type_groups') },
    { name: SCOPES_SHEET,                    sheet: lookup('scopes') },
    { name: CATEGORY_KINDS_SHEET,            sheet: lookup('category_kinds') },
    { name: CATEGORY_GROUPS_SHEET,           sheet: lookup('category_groups') },
    { name: ACCOUNT_TYPES_SHEET,             sheet: lookup('account_types') },
    { name: ACCOUNT_SCOPES_SHEET,            sheet: lookup('account_scopes') },
    { name: CATEGORIES_SHEET,                sheet: lookup('categories') },
    { name: CURRENCIES_SHEET,                sheet: lookup('currencies') },
    { name: BENEFICIARIES_SHEET,             sheet: lookup('beneficiaries') },
    { name: EXCHANGE_RATES_SHEET,            sheet: ratesSheet_ },
    { name: SETTINGS_SHEET,                  sheet: settingsSheet_ },
    { name: PROJECTS_SHEET,                  sheet: projectsSheet_ },
    { name: ACCOUNTS_SHEET,                  sheet: accountsSheet_ },
    { name: ACCOUNT_TERMS_SHEET,             sheet: termsSheet_ },
    { name: ACCOUNT_VALUATIONS_SHEET,        sheet: valuationsSheet_ },
    { name: ACCOUNT_CHECKPOINTS_SHEET,       sheet: checkpointsSheet_ },
    { name: RECONCILIATIONS_SHEET,           sheet: reconciliationsSheet_ },
    { name: GOALS_SHEET,                     sheet: goalsSheet_ },
    { name: PAYEES_SHEET,                    sheet: payeesSheet_ },
    { name: RECURRING_SHEET,                 sheet: recurringSheet_ },
    { name: RECURRING_SKIPS_SHEET,           sheet: recurringSkipsSheet_ },
    { name: BUDGETS_SHEET,                   sheet: budgetsSheet_ },
    { name: TRANSACTIONS_SHEET,              sheet: transactionsSheet_ },
    { name: TRANSACTION_BENEFICIARIES_SHEET, sheet: splitsSheet_ },
    { name: RECURRING_EXCLUSIONS_SHEET,      sheet: recurringExclusionsSheet_ },
    { name: OWED_SHEET,                      sheet: owedSheet_ },
    { name: OWED_REPAYMENTS_SHEET,           sheet: owedRepaymentsSheet_ },
  ];
}

// The rows of a tab under its header that hold anything, as arrays of cells.
function filledRows_(sheet) {
  return sheet.getDataRange().getValues().slice(1).filter(function(cells) {
    return cells.some(function(cell) { return cell !== '' && cell !== null && cell !== undefined; });
  });
}

// What the job sent for one tab, checked: { columns, rows, at } or null. Every
// row has a cell per column; a cell is text, a number or a boolean; every row
// has its own id and a time in updated_at; and the four sync columns are sent,
// so each row comes back with the id and the times it had.
function checkedRestoreTab_(sent) {
  if (!isPlainObject_(sent) || !Array.isArray(sent.columns) || !Array.isArray(sent.rows)) return null;
  const columns = sent.columns;
  if (columns.some(function(column) { return typeof column !== 'string' || column === ''; })) return null;
  if (columns.some(function(column, i) { return columns.indexOf(column) !== i; })) return null;
  if (SYNC_COLUMNS.some(function(column) { return columns.indexOf(column) === -1; })) return null;
  const at = {};
  columns.forEach(function(column, i) { at[column] = i; });
  const seen = {};
  for (let r = 0; r < sent.rows.length; r++) {
    const cells = sent.rows[r];
    if (!Array.isArray(cells) || cells.length !== columns.length) return null;
    if (cells.some(function(cell) { return typeof cell !== 'string' && typeof cell !== 'boolean' && !(typeof cell === 'number' && Number.isFinite(cell)); })) return null;
    const id = cells[at.id];
    if (typeof id !== 'string' || id === '' || Object.prototype.hasOwnProperty.call(seen, id)) return null;
    if (typeof cells[at.updated_at] !== 'string' || !Number.isFinite(Date.parse(cells[at.updated_at]))) return null;
    seen[id] = true;
  }
  return { columns: columns, rows: sent.rows, at: at };
}

// Whether a tab already holds exactly the rows that would be written: the
// same ids with the same updated_at, in the same order.
function alreadyRestored_(sheet, filled, tab) {
  if (filled.length !== tab.rows.length) return false;
  const headers = sheetHeaders_(sheet);
  const idAt = headers.indexOf('id'), stampAt = headers.indexOf('updated_at');
  if (idAt === -1 || stampAt === -1) return false;
  return filled.every(function(cells, i) {
    return textOf_(cells[idAt]) === tab.rows[i][tab.at.id] && Date.parse(isoText_(cells[stampAt])) === Date.parse(tab.rows[i][tab.at.updated_at]);
  });
}

// Writes the tabs the job sends. `tabs` is { tab: { columns: [name],
// rows: [[cell]] } } for every tab of restoreTabs_ and no other; `cutoff` is
// the cut-off the checkpoints carry ('' when there are none); `reports` and
// `reports_generated_at` are as write_reports takes them.
// Everything is checked before anything is written:
//   - the rows are only what the sheet holds between syncs: every checkpoint
//     carries the cut-off, no transaction is dated before it, and every
//     beneficiary row belongs to a transaction that is sent;
//   - every column sent is a column of its tab;
//   - every tab is empty under its header, or already holds exactly its rows.
// Each tab is then written in one write, with the ids and the times sent, so
// the next sync finds nothing to copy. If a write fails part-way the tabs
// already written are complete, the property stays, and the same request can
// be sent again: it skips those tabs and writes the rest.
function restoreData_(body) {
  const refused = jobRefusal_(body) || resetRefusal_();
  if (refused !== null) return refused;
  if (typeof body.confirm !== 'string' || body.confirm !== RESTORE_CONFIRM_TEXT) {
    console.warn('restoreData_: error=restore_not_confirmed');
    return { ok: false, error: 'restore_not_confirmed' };
  }
  const properties = PropertiesService.getScriptProperties();
  if (properties.getProperty(RESTORE_ALLOWED_PROPERTY) !== RESTORE_ALLOWED_VALUE) {
    console.warn('restoreData_: error=restore_not_allowed');
    return { ok: false, error: 'restore_not_allowed' };
  }

  const bad = { ok: false, error: 'restore_invalid' };
  const targets = restoreTabs_();
  if (!isPlainObject_(body.tabs) || Object.keys(body.tabs).length !== targets.length) return bad;
  const sent = {};
  for (let t = 0; t < targets.length; t++) {
    const name = targets[t].name;
    const tab = Object.prototype.hasOwnProperty.call(body.tabs, name) ? checkedRestoreTab_(body.tabs[name]) : null;
    if (tab === null) { console.warn('restoreData_: error=restore_invalid tab=' + name); return bad; }
    sent[name] = tab;
  }
  const cutoff = body.cutoff === '' ? '' : cleanDay_(body.cutoff);
  if (typeof body.cutoff !== 'string' || (body.cutoff !== '' && (cutoff === '' || cutoff.slice(8) !== '01'))) return bad;
  const cell = function(tab, cells, column) { return Object.prototype.hasOwnProperty.call(tab.at, column) ? cells[tab.at[column]] : ''; };
  const checkpoints = sent[ACCOUNT_CHECKPOINTS_SHEET], transactions = sent[TRANSACTIONS_SHEET], splits = sent[TRANSACTION_BENEFICIARIES_SHEET];
  if ((cutoff === '') !== (checkpoints.rows.length === 0)) return bad;
  if (checkpoints.rows.some(function(cells) { return dayText_(cell(checkpoints, cells, 'checkpoint_on')) !== cutoff; })) return bad;
  const present = {};
  for (let r = 0; r < transactions.rows.length; r++) {
    const day = wallTimeText_(cell(transactions, transactions.rows[r], 'occurred_at')).slice(0, 10);
    if (cutoff !== '' && day !== '' && day < cutoff) { console.warn('restoreData_: error=restore_invalid reason=before_cutoff'); return bad; }
    present[transactions.rows[r][transactions.at.id]] = true;
  }
  if (splits.rows.some(function(cells) { return !Object.prototype.hasOwnProperty.call(present, textOf_(cell(splits, cells, 'transaction_id'))); })) return bad;
  const reports = checkedReports_(Array.isArray(body.reports) && body.reports.length === 0 ? [] : body.reports,
    Array.isArray(body.reports) && body.reports.length === 0 ? '1970-01-01T00:00:00Z' : body.reports_generated_at);
  if (reports === null) return bad;

  // Every tab is reached before anything is written: a tab whose header row
  // has been damaged stops the request here (sheet_header_damaged).
  const plan = [];
  const inTheWay = [];
  for (let t = 0; t < targets.length; t++) {
    const name = targets[t].name, tab = sent[name];
    const sheet = targets[t].sheet();
    const headers = sheetHeaders_(sheet);
    if (tab.columns.some(function(column) { return headers.indexOf(column) === -1; })) { console.warn('restoreData_: error=restore_invalid tab=' + name + ' reason=unknown_column'); return bad; }
    const filled = filledRows_(sheet);
    const done = filled.length > 0 && alreadyRestored_(sheet, filled, tab);
    if (filled.length > 0 && !done) inTheWay.push(name);
    plan.push({ name: name, sheet: sheet, headers: headers, tab: tab, done: done });
  }
  const reportSheet = reportsSheet_();
  const reportRows = filledRows_(reportSheet);
  const reportHeaders = sheetHeaders_(reportSheet);
  const reportsDone = reportRows.length > 0 && reportRows.length === reports.entries.length && reportRows.every(function(cells, i) {
    const entry = reports.entries[i];
    return textOf_(cells[reportHeaders.indexOf('report_key')]) === entry.report_key && reportPeriod_(cells[reportHeaders.indexOf('period')]) === entry.period
      && Date.parse(isoText_(cells[reportHeaders.indexOf('generated_at')])) === Date.parse(entry.generated_at);
  });
  if (reportRows.length > 0 && !reportsDone) inTheWay.push(REPORTS_SHEET);
  if (inTheWay.length > 0) {
    console.warn('restoreData_: error=restore_not_empty tabs=' + inTheWay.join(','));
    return {
      ok: false, error: 'restore_not_empty',
      message: 'Nothing was written. A restore only fills empty tabs, and these hold rows: ' + inTheWay.join(', ')
        + '. Delete every row under the header in each of them (or delete the tabs), then run the restore again.',
    };
  }

  // Rows are about to appear. The data version moves first, so that a run
  // cut short cannot leave a cached screen without them. The router bumps it
  // again at the end.
  bumpDataVersion_();
  const written = {}, skipped = [];
  let rows = 0;
  plan.forEach(function(entry) {
    if (entry.done) { skipped.push(entry.name); return; }
    written[entry.name] = entry.tab.rows.length;
    rows += entry.tab.rows.length;
    // A restored sheet has every tab, the empty ones too.
    if (typeof entry.sheet.make === 'function') entry.sheet.make();
    if (entry.tab.rows.length === 0) return;
    // By header name, through cellValue_, exactly as every other write: what a
    // person typed goes back as text, and everything else as the app made it.
    const values = entry.tab.rows.map(function(cells) {
      return entry.headers.map(function(header) {
        return Object.prototype.hasOwnProperty.call(entry.tab.at, header) ? cellValue_(cells[entry.tab.at[header]], header) : '';
      });
    });
    entry.sheet.getRange(2, 1, values.length, entry.headers.length).setValues(values);
  });
  if (reportsDone) skipped.push(REPORTS_SHEET);
  else { storeReports_(reports.entries); written[REPORTS_SHEET] = reports.entries.length; rows += reports.entries.length; }
  Object.keys(ACCOUNT_MEMO_).forEach(function(key) { delete ACCOUNT_MEMO_[key]; });
  RATE_INDEX_ = null;
  forgetSettings_();

  properties.deleteProperty(RESTORE_ALLOWED_PROPERTY);
  console.log('restoreData_: tabs=' + Object.keys(written).length + ' rows=' + rows + ' skipped=' + skipped.length + ' cutoff=' + (cutoff === '' ? '-' : cutoff));
  return { ok: true, data: { written: written, skipped: skipped, cutoff: cutoff } };
}
