// =============================================================================
// LEDGER — Import: a file of named columns (since 0.40): projects and
// beneficiaries (0.61), accounts, payees, recurring transactions, transactions
// of several accounts, or a budget (0.60).
//   preview_import_file  reads the file and says what each row is: OK, an
//                        update (a transaction's Ref, import-refs.gs; a person
//                        already there, import-people.gs), already
//                        there, or refused and why. Writes nothing.
//   commit_import_file   reads the same file again, checks every row again,
//                        and writes the rows that are OK in one go.
// Each row passes the very checks the form for that thing passes, and is
// stored by the function that form's save uses (import-table-rows.gs), so a
// rule can never differ between the form and a file. Rows that are already
// there and rows that are refused are left out and counted, as the statement
// import leaves out its duplicates and unreadable rows.
// The browser sends the file as text and never reads it itself. Nothing of
// the file (no name, no amount) is ever logged: counts only.
// =============================================================================

// ── Reading the file ──────────────────────────────────────────────────────────

// What two names are compared by, in a file: capitals and spaces do not
// matter, everything else does.
function importNameKey_(value) {
  return textOf_(value).toLowerCase().replace(/\s+/g, '');
}

// What a column's name is compared by: its letters and digits.
function importHeaderKey_(value) {
  return textOf_(value).toLowerCase().replace(/[^a-z0-9]/g, '');
}

// A value from the file as a refusal names it.
function importQuoted_(value) {
  const text = textOf_(value);
  return '\u201c' + (text.length > IMPORT_QUOTED_MAX ? text.slice(0, IMPORT_QUOTED_MAX) + '\u2026' : text) + '\u201d';
}

// The kind of file, the file and its rows, checked: { ok: true, type, text,
// columns (the kind's), index ({ column key: its place in the file }), unused
// (the file's column names that are no column of this kind), rows
// ([{ line (as a spreadsheet numbers it), cells }], blank lines left out) } or
// the refusal.
function importTableInput_(body) {
  const type = importTypeDef_(body.type);
  if (type === undefined || type.key === IMPORT_TYPE_STATEMENT) return { ok: false, error: 'import_type_invalid' };
  if (typeof body.text !== 'string') return { ok: false, error: 'import_table_empty' };
  if (body.text.length > IMPORT_MAX_CHARS + 1) return { ok: false, error: 'import_too_large' };
  const text = (body.text.charCodeAt(0) === 0xfeff ? body.text.slice(1) : body.text).replace(/\r\n?/g, '\n');
  if (!importIsText_(text)) return { ok: false, error: 'import_not_text' };
  if (text.length > IMPORT_MAX_CHARS) return { ok: false, error: 'import_too_large' };
  if (text.trim() === '') return { ok: false, error: 'import_table_empty' };
  const grid = importGrid_(text);
  if (grid === null) return { ok: false, error: 'import_table_unreadable' };
  const filled = function(cells) { return cells.some(function(cell) { return cell !== ''; }); };
  const at = grid.findIndex(filled);
  if (at === -1) return { ok: false, error: 'import_table_empty' };
  const header = grid[at];
  const rows = [];
  grid.forEach(function(cells, i) { if (i > at && filled(cells)) rows.push({ line: i + 1, cells: cells }); });
  const width = Math.max(header.length, rows.reduce(function(most, row) { return Math.max(most, row.cells.length); }, 0));
  if (width > IMPORT_MAX_COLUMNS) return { ok: false, error: 'import_table_unreadable' };

  // Which column of the file is which: by its name, or a name it is also known by.
  const columns = importColumns_(type.key, importLists_());
  const index = {}, unused = [];
  header.forEach(function(name, i) {
    const key = importHeaderKey_(name);
    if (key === '') return;
    const column = columns.find(function(entry) {
      return !Object.prototype.hasOwnProperty.call(index, entry.key)
        && [entry.name].concat(entry.aliases === undefined ? [] : entry.aliases).some(function(known) { return importHeaderKey_(known) === key; });
    });
    if (column === undefined) unused.push(textOf_(name)); else index[column.key] = i;
  });
  const has = function(key) { return Object.prototype.hasOwnProperty.call(index, key); };
  const missing = columns.filter(function(column) { return column.required === true && !has(column.key); }).map(function(column) { return column.name; });
  // A transactions file has one signed amount, or money out and money in.
  if (type.key === 'transactions' && !has('amount') && !(has('money_out') && has('money_in'))) missing.push('Amount');
  if (missing.length > 0) {
    return { ok: false, error: 'import_columns_missing',
      message: 'This file has no column named ' + missing.join(', ') + '. Its first row must hold the column names of ' + type.many
        + '; download the template to see them, and check that this is the kind of file chosen above.' };
  }
  if (rows.length === 0) return { ok: false, error: 'import_table_empty' };
  if (rows.length > IMPORT_MAX_ROWS) return { ok: false, error: 'import_too_many_rows' };
  return { ok: true, type: type, text: text, columns: columns, index: index, unused: unused, rows: rows };
}

// Returns cell(row, key): that column's cell, its spaces tidied; '' when the
// file has no such column. The apostrophe an export puts before = + - @
// (exportText_) is taken off again, so that an exported file says what the
// transaction says (1.18).
function importCellReader_(input) {
  return function(row, key) {
    if (!Object.prototype.hasOwnProperty.call(input.index, key)) return '';
    return textOf_(row.cells[input.index[key]]).replace(/\s+/g, ' ').trim().replace(/^'(?=[=+\-@])/, '');
  };
}

// Returns day(row, key): { ok: true, day ('' when the cell is empty) } or the
// refusal that names the column. How the file writes its dates is decided
// column by column, from the dates themselves (importDateFormat_).
function importDayReader_(input) {
  const cell = importCellReader_(input);
  const formats = {};
  return function(row, key) {
    const text = cell(row, key);
    if (text === '') return { ok: true, day: '' };
    if (!Object.prototype.hasOwnProperty.call(formats, key)) formats[key] = importDateFormat_(input.rows, String(input.index[key]));
    const day = importDay_(text, formats[key]);
    if (day !== '') return { ok: true, day: day };
    const column = input.columns.find(function(entry) { return entry.key === key; });
    return { ok: false, message: 'The date ' + importQuoted_(text) + ' in ' + column.name + ' could not be read. Write it as 2026-10-01 or 01/10/2026.' };
  };
}

// The one entry of a list a typed name means: { ok: true, entry } or the
// refusal, which names the value and its column. `entries` are
// [{ names: [what it is known by], ... }]; `what` is the thing in words ('open
// account'); `hint` is added to "no such thing".
function importPick_(entries, typed, column, what, hint) {
  const key = importNameKey_(typed);
  const found = entries.filter(function(entry) { return entry.names.some(function(name) { return importNameKey_(name) === key; }); });
  if (found.length === 1) return { ok: true, entry: found[0] };
  if (found.length === 0) return { ok: false, message: 'No ' + what + ' is named ' + importQuoted_(typed) + ' (column ' + column + ').' + (hint === undefined || hint === '' ? '' : ' ' + hint) };
  return { ok: false, message: 'More than one ' + what + ' is named ' + importQuoted_(typed) + ' (column ' + column + '), so it cannot be told which is meant.' };
}

// ── The plan: what each row is ────────────────────────────────────────────────

// The function that reads the rows of each kind of file (import-table-rows.gs).
function importPlanners_() {
  return { projects: importProjectsPlan_, beneficiaries: importBeneficiariesPlan_, accounts: importAccountsPlan_, payees: importPayeesPlan_, recurring: importRecurringPlan_, transactions: importTransactionsPlan_, budget: importBudgetPlan_ };
}

// Everything both actions work out from the request, or the refusal:
// { ok: true, input, rows, notes, write, counts, preview_id }. Each row is
// { n, line, status (ok | update | exists | refused), reason } and whatever its kind's
// `write` needs. `preview_id` says which file, and what each of its rows was:
// an import is only taken for the preview it was pressed on.
function importTablePlan_(body) {
  const input = importTableInput_(body);
  if (input.ok !== true) return input;
  const plan = importPlanners_()[input.type.key](input);
  const counts = { ok: 0, update: 0, exists: 0, refused: 0 };
  plan.rows.forEach(function(row) { counts[row.status]++; });
  const notes = plan.notes.slice();
  if (input.unused.length > 0) notes.push((input.unused.length === 1 ? 'A column of this file is not used: ' : 'Columns of this file that are not used: ') + input.unused.map(function(name) { return name.slice(0, IMPORT_QUOTED_MAX); }).join(', ') + '.');
  return { ok: true, input: input, rows: plan.rows, notes: notes, write: plan.write, counts: counts,
    preview_id: importHex_(JSON.stringify([input.type.key, input.text, plan.rows.map(function(row) {
      // For an update, also what it changes: the transaction edited meanwhile is another preview.
      return row.status === IMPORT_ROW_UPDATE ? [row.status, String(row.held.id), isoText_(row.held.updated_at), row.reason] : row.status;
    })])) };
}

// 'A, B and C'.
function importList_(parts) {
  return parts.length <= 1 ? parts.join('') : parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1];
}

// What the button of a preview says: 'Import 3 transactions', 'Update 1
// transaction', 'Import 3 and update 1 transactions'.
function importCommitLabel_(counts, type) {
  if (counts.update === 0) return 'Import ' + countText_(counts.ok, type.one, type.many);
  if (counts.ok === 0) return 'Update ' + countText_(counts.update, type.one, type.many);
  return 'Import ' + counts.ok + ' and update ' + countText_(counts.update, type.one, type.many);
}

// ── preview_import_file ───────────────────────────────────────────────────────

// Reads the file and answers with what each row is. Writes nothing: no tab, no
// cache entry and no data version. The rows are sent refused first, then
// updates, then OK, then already there, each in the file's order; `filters` are the kinds of row
// the screen can narrow them to.
function previewImportFile_(body) {
  const plan = importTablePlan_(body);
  if (plan.ok !== true) return plan;
  const words = importTableWords_();
  const input = plan.input, type = input.type, counts = plan.counts;
  const shown = input.columns.filter(function(column) { return Object.prototype.hasOwnProperty.call(input.index, column.key); });
  const order = [IMPORT_ROW_REFUSED, IMPORT_ROW_UPDATE, IMPORT_ROW_OK, IMPORT_ROW_EXISTS];
  const tones = { ok: 'done', update: 'warning', exists: '', refused: 'neg' };
  const rows = plan.rows.slice().sort(function(a, b) { return order.indexOf(a.status) - order.indexOf(b.status) || a.n - b.n; }).map(function(row) {
    const cells = input.rows[row.n].cells;
    return {
      n: row.n,
      line_text: String(row.line),
      status: row.status, status_text: words.status[row.status], tone: tones[row.status],
      reason: row.reason,
      cells: shown.map(function(column) {
        const text = textOf_(cells[input.index[column.key]]).replace(/\s+/g, ' ');
        return text.length > IMPORT_PREVIEW_CELL ? text.slice(0, IMPORT_PREVIEW_CELL) + '\u2026' : text;
      }),
    };
  });
  const parts = order.filter(function(status) { return counts[status] > 0; }).map(function(status) { return counts[status] + ' ' + words.status[status].toLowerCase().replace(/^ok$/, 'OK'); });
  console.log('previewImportFile_: type=' + type.key + ' rows=' + plan.rows.length + ' ok=' + counts.ok + ' update=' + counts.update + ' exists=' + counts.exists + ' refused=' + counts.refused);
  return {
    ok: true,
    data: {
      type: type.key,
      preview_id: plan.preview_id,
      summary: countText_(plan.rows.length, 'row', 'rows') + ' in this file: ' + parts.join(', ') + '.',
      counts: counts,
      notes: plan.notes,
      filters: [{ key: '', label: words.all_label, count: plan.rows.length }].concat(order.filter(function(status) { return counts[status] > 0; })
        .map(function(status) { return { key: status, label: words.status[status], count: counts[status] }; })),
      none_text: words.none_text,
      row_label: words.row_label, status_label: words.status_label, reason_label: words.reason_label,
      columns: shown.map(function(column) { return { label: column.name, num: column.num === true }; }),
      rows: rows,
      can_commit: counts.ok + counts.update > 0,
      commit_label: importCommitLabel_(counts, type),
      commit_hint: words.commit_hint,
      reset_label: words.reset_label,
    },
  };
}

// ── commit_import_file ────────────────────────────────────────────────────────

// Writes the rows that are OK. The file is read again here and every row
// checked again: nothing about a row is taken from the browser. In this order,
// with nothing written until the last step:
//   1. the same request sent again (its answer was lost) is answered with
//      what the first one did;
//   2. the file, and every row of it, as the preview did;
//   3. the preview it was pressed on: when any row would now be something
//      else (the book changed meanwhile), nothing is written and the preview
//      is asked for again;
//   4. the rows that are OK, written together by their kind's own save.
function commitImportFile_(body) {
  const request = requestIdOf_(body);
  if (request.ok !== true) return request;
  const recalled = recalledRequest_('commit_import_file', request.id);
  if (recalled !== null) {
    recalled.data.message = 'Already imported, so nothing was added again. ' + textOf_(recalled.data.summary);
    return recalled;
  }
  const plan = importTablePlan_(body);
  if (plan.ok !== true) return plan;
  if (textOf_(body.preview_id) !== plan.preview_id) return { ok: false, error: 'import_table_stale' };
  const accepted = plan.rows.filter(function(row) { return row.status === IMPORT_ROW_OK || row.status === IMPORT_ROW_UPDATE; });
  if (accepted.length === 0) return { ok: false, error: 'import_nothing_new' };

  const type = plan.input.type;
  const written = plan.write(accepted, request.id);
  const left = [[plan.counts.exists, 'already there'], [plan.counts.refused, 'refused']].filter(function(part) { return part[0] > 0; })
    .map(function(part) { return part[0] + ' ' + part[1]; });
  const leftOut = plan.counts.exists + plan.counts.refused;
  const added = plan.counts.ok, updated = plan.counts.update;
  const summary = (added === 0 ? '' : 'Imported ' + countText_(added, type.one, type.many) + '.')
    + (updated === 0 ? '' : (added === 0 ? '' : ' ') + 'Updated ' + countText_(updated, type.one, type.many) + '.')
    + (left.length === 0 ? '' : ' ' + importList_(left) + (leftOut === 1 ? ' was' : ' were') + ' left out.')
    + (written.payeesAdded > 0 ? ' ' + countText_(written.payeesAdded, 'new payee', 'new payees') + ' added.' : '');
  console.log('commitImportFile_: type=' + type.key + ' imported=' + added + ' updated=' + updated + ' exists=' + plan.counts.exists + ' refused=' + plan.counts.refused + ' payees_added=' + written.payeesAdded);
  const data = { type: type.key, imported: added, updated: updated, left_out: { exists: plan.counts.exists, refused: plan.counts.refused }, payees_added: written.payeesAdded, message: summary, summary: summary };
  rememberRequest_('commit_import_file', request.id, data);
  // Dates before the first rate the sheet holds get theirs now (rates-backfill.gs).
  return { ok: true, data: withBackfilledRates_(data) };
}
