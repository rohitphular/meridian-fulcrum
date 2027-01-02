// =============================================================================
// LEDGER — Sheets: the one way to reach a tab, and what it costs (0.47).
//
// A read (a GET, a preview, a developer read) never touches a tab twice and
// never writes: getOrCreateSheet hands back a copy of the tab's values, taken
// in one call or from the cache, that answers the same questions a tab does.
// A change gets the tab itself, behind a thin cover that notes which tabs were
// written to, so their versions move when the change ends (app-versions.gs).
// Whatever writes outside the router must say it is a change first
// (newExecution_('write'), as dailyRates does) and end with commitVersions_.
// =============================================================================

// The spreadsheet, opened once per execution.
function ss_() {
  if (EXECUTION_.ss === null) timed_('open', function() { EXECUTION_.ss = SpreadsheetApp.getActiveSpreadsheet(); });
  return EXECUTION_.ss;
}

// The spreadsheet's timezone, asked for once per execution. A date cell is a
// Date at midnight in it. A read that took its tabs from the cache has it
// from there (it is stored beside any tab that holds a date).
function sheetZone_() {
  if (EXECUTION_.zone === null) {
    const ss = ss_();
    timed_('zone', function() { EXECUTION_.zone = ss.getSpreadsheetTimeZone(); });
  }
  return EXECUTION_.zone;
}

// The one way to reach a tab. Creates it with its header row when missing, adds
// any expected column the tab does not have yet, and puts the columns in the
// declared order (1.14): a column is moved whole, as a person dragging it
// would, and no cell is rewritten (a log's columns stay where they are). All reads and writes go by header name.
// `options.sync === false` is for logs (audit_access): no sync columns.
// `options.keyColumns` names the columns a Ledger tab must have. A tab of this
// name that has a header row without them is one of two things:
//   - the old app's tab (it has no Ledger sync columns): it is renamed with
//     OLD_SHEET_PREFIX, untouched, and a new tab is created in its place;
//   - a Ledger tab whose header row was damaged by hand: it is never renamed
//     or written to. The request fails with `sheet_header_damaged` until the
//     column name is put back, because a fresh tab would hide every row.
// A read does none of the creating, renaming or adding (readSheet_): what is
// missing is read as empty, and the next change puts it right.
// Within one change a tab is checked once, however often it is asked for.
function getOrCreateSheet(name, columns, options) {
  const withSync = !(options !== undefined && options !== null && options.sync === false);
  const keyColumns = options !== undefined && options !== null && Array.isArray(options.keyColumns) ? options.keyColumns : [];
  const expected = withSync ? declaredColumns_(columns) : columns.slice();
  EXECUTION_.declared[name] = expected;
  if (EXECUTION_.mode === 'read') return readSheet_(name, expected, keyColumns);
  const kept = EXECUTION_.mode === 'write';
  if (kept && Object.prototype.hasOwnProperty.call(EXECUTION_.sheets, name)) return EXECUTION_.sheets[name];
  const ss = ss_();
  let sheet = null;
  let headers = [];
  timed_('tab:' + name, function() {
    sheet = ss.getSheetByName(name);
    if (sheet) headers = rawHeaders_(sheet);
  });
  if (sheet && keyColumns.length > 0 && headerProblem_(name, headers, keyColumns) === 'old') {
    let parked = OLD_SHEET_PREFIX + name;
    for (let n = 2; ss.getSheetByName(parked) !== null; n++) parked = OLD_SHEET_PREFIX + name + '_' + n;
    markDirty_(name);
    sheet.setName(parked);
    console.log('getOrCreateSheet: renamed=' + name + ' to=' + parked);
    sheet = null;
  }
  if (!sheet) {
    // Outside the router (the editor) the tab is made at once, as it always was.
    if (!kept) return createSheet_(ss, name, expected);
    // A change makes the tab when it first writes to it: one that is refused
    // after looking at it has written nothing at all.
    EXECUTION_.sheets[name] = trackedSheet_(null, name, function() { return createSheet_(ss, name, expected); }, expected);
    return EXECUTION_.sheets[name];
  }
  // Remembered with the versions when this change is saved (app-versions.gs).
  if (name === SETTINGS_SHEET) EXECUTION_.settingsTab = true;
  headers = dropRetired_(sheet, name, headers);
  const absent = expected.filter(function(col) { return headers.indexOf(col) === -1; });
  if (absent.length > 0) {
    markDirty_(name);
    // The grid may end at the last header: make room before writing past it.
    const room = sheet.getMaxColumns() - headers.length;
    if (room < absent.length) sheet.insertColumnsAfter(sheet.getMaxColumns(), absent.length - room);
    sheet.getRange(1, headers.length + 1, 1, absent.length).setValues([absent]);
    console.log('getOrCreateSheet: sheet=' + name + ' columns_added=' + absent.length);
  }
  // Outside the router (the editor) the tab is handed over as it is.
  if (!kept) return sheet;
  if (withSync) orderColumns_(sheet, name, headers.concat(absent), expected);
  EXECUTION_.sheets[name] = trackedSheet_(sheet, name);
  return EXECUTION_.sheets[name];
}

// A table's own columns with the sync columns around them.
function declaredColumns_(columns) {
  return ['id'].concat(columns.filter(function(col) { return SYNC_COLUMNS.indexOf(col) === -1; }), TIME_COLUMNS);
}

// Where each column should stand, as positions in `headers`: the declared ones
// in their order, then whatever else the tab has, as it stood.
function columnPlaces_(headers, expected) {
  const named = expected.map(function(col) { return headers.indexOf(col); }).filter(function(at) { return at !== -1; });
  return named.concat(headers.map(function(_, at) { return at; }).filter(function(at) { return named.indexOf(at) === -1; }));
}

function inOrder_(headers, expected) {
  return columnPlaces_(headers, expected).every(function(at, place) { return at === place; });
}

// Moves the columns that are out of place. Nothing reads by position, so a tab
// that cannot be put in order (a merged cell, a protected column) still works:
// it is logged, and the change goes on. checkColumns_ says which tab it is.
function orderColumns_(sheet, name, headers, expected) {
  if (inOrder_(headers, expected)) return;
  const places = columnPlaces_(headers, expected), now = headers.map(function(_, at) { return at; });
  let moved = 0;
  markDirty_(name);
  try {
    places.forEach(function(was, place) {
      const at = now.indexOf(was);
      if (at === place) return;
      sheet.moveColumns(sheet.getRange(1, at + 1), place + 1);
      now.splice(place, 0, now.splice(at, 1)[0]);
      moved++;
    });
    console.log('orderColumns_: sheet=' + name + ' moved=' + moved);
  } catch (_) {
    console.error('orderColumns_: error=columns_not_moved sheet=' + name + ' moved=' + moved);
  }
}

// Columns a tab once had and nothing reads any more, by tab.
const RETIRED_COLUMNS_ = {
  recurring_transactions: ['skipped_on', 'not_matched'],   // recurring_skips and recurring_exclusions, since 1.11
  owed: ['repays_id'],                                     // owed_repayments, since 1.11
};

// Takes such a column out of the tab, once, and only when every cell of it is
// empty. Returns the header row as it is then.
function dropRetired_(sheet, name, headers) {
  const old = Object.prototype.hasOwnProperty.call(RETIRED_COLUMNS_, name) ? RETIRED_COLUMNS_[name].filter(function(col) { return headers.indexOf(col) !== -1; }) : [];
  const kept = headers.slice(), rows = sheet.getLastRow() - 1;
  old.forEach(function(column) {
    const at = kept.indexOf(column);
    const filled = rows > 0 && sheet.getRange(2, at + 1, rows, 1).getValues().some(function(cells) { return textOf_(cells[0]) !== ''; });
    if (filled) {
      console.warn('dropRetired_: sheet=' + name + ' column=' + column + ' kept=true');
      return;
    }
    markDirty_(name);
    sheet.deleteColumn(at + 1);
    kept.splice(at, 1);
    console.log('dropRetired_: sheet=' + name + ' column=' + column);
  });
  return kept;
}

function createSheet_(ss, name, expected) {
  markDirty_(name);
  const sheet = ss.insertSheet(name);
  sheet.appendRow(expected);
  sheet.setFrozenRows(1);
  console.log('getOrCreateSheet: created=' + name + ' columns=' + expected.length);
  return sheet;
}

// 'old' for the old app's tab, null for a tab that is in order. Throws
// sheet_header_damaged for a Ledger tab that has lost a column it must have.
function headerProblem_(name, headers, keyColumns) {
  const found = headers.filter(function(h) { return String(h).trim() !== ''; });
  const missing = keyColumns.filter(function(col) { return found.indexOf(col) === -1; });
  if (found.length === 0 || missing.length === 0) return null;
  if (LEDGER_TAB_COLUMNS.every(function(col) { return found.indexOf(col) !== -1; })) {
    console.error('getOrCreateSheet: error=sheet_header_damaged sheet=' + name + ' missing=' + missing.join(','));
    throw knownFailure_('sheet_header_damaged', 'The header row of the ' + name + ' tab has been changed: the app cannot find the column '
      + missing.join(', ') + '. Nothing was read or written. Put the name back in row 1 of that tab, then try again.');
  }
  return 'old';
}

// A failure a handler cannot answer in the usual way because it is found deep
// inside a read (getOrCreateSheet). The router answers with this code and
// sentence instead of the general `request_failed`.
function knownFailure_(code, message) {
  const error = new Error(code);
  error.ledgerFailure = { ok: false, error: code, message: message };
  return error;
}

// A tab that a later task creates, or null while it does not exist. Never
// creates one: for code that must work before and after that task.
function existingSheet_(name) {
  if (EXECUTION_.mode === 'read') {
    const values = tabValues_(name);
    return values === null ? null : snapshotSheet_(name, values);
  }
  const ss = ss_();
  let sheet = null;
  timed_('tab:' + name, function() { sheet = ss.getSheetByName(name); });
  return sheet === null || EXECUTION_.mode !== 'write' ? sheet : trackedSheet_(sheet, name);
}

function rawHeaders_(sheet) {
  const lastCol = sheet.getLastColumn();
  return lastCol > 0 ? sheet.getRange(1, 1, 1, lastCol).getValues()[0] : [];
}

function sheetHeaders_(sheet) {
  return rawHeaders_(sheet);
}

// ── A change: the tab itself, with its writes noted ───────────────────────────

// Every method the app uses on a tab, passed on. One that writes says so
// first (markDirty_), so the tab's version moves when the change ends even if
// the write is the last thing that happens.
// A tab that does not exist yet is given as `make`, with its header row: until
// something is written it reads as that header row alone, and the first write
// makes it.
function trackedSheet_(sheet, name, make, header) {
  let real = sheet;
  const tab = function() { if (real === null) real = make(); return real; };
  const empty = function() { return snapshotSheet_(name, [header]); };
  const dirty = function() { markDirty_(name); };
  return {
    getName: function() { return name; },
    // Makes the tab now when it does not exist (a restore leaves no tab out).
    make: function() { tab(); },
    getLastRow: function() { return real === null ? 1 : real.getLastRow(); },
    getLastColumn: function() { return real === null ? header.length : real.getLastColumn(); },
    getMaxRows: function() { return tab().getMaxRows(); },
    getMaxColumns: function() { return tab().getMaxColumns(); },
    getDataRange: function() {
      if (real === null) return empty().getDataRange();
      const range = real.getDataRange();
      return { getValues: function() { return timed_('tab:' + name, function() { return range.getValues(); }); } };
    },
    getRange: function(row, column, rows, columns) {
      const reach = function() {
        const to = tab();
        return rows === undefined ? to.getRange(row, column) : columns === undefined ? to.getRange(row, column, rows) : to.getRange(row, column, rows, columns);
      };
      return {
        getValues: function() { return real === null ? empty().getRange(row, column, rows, columns).getValues() : reach().getValues(); },
        setValues: function(values) { dirty(); reach().setValues(values); },
        setValue: function(value) { dirty(); reach().setValue(value); },
      };
    },
    appendRow: function(row) { dirty(); tab().appendRow(row); },
    deleteRows: function(start, count) { dirty(); tab().deleteRows(start, count); },
    insertRowsAfter: function(after, count) { dirty(); tab().insertRowsAfter(after, count); },
    insertColumnsAfter: function(after, count) { dirty(); tab().insertColumnsAfter(after, count); },
    setFrozenRows: function(rows) { dirty(); tab().setFrozenRows(rows); },
  };
}

// ── A read: each tab once, and nothing written ────────────────────────────────

// The tab's values as getDataRange().getValues() gives them (row 1 is the
// header row), [] for a tab with nothing in it, or null when there is no such
// tab. Asked of the cache first, then of the sheet: one call to find the tab
// and one for its values, once per execution.
function tabValues_(name) {
  EXECUTION_.seen[name] = true;
  if (Object.prototype.hasOwnProperty.call(EXECUTION_.tabs, name)) return EXECUTION_.tabs[name];
  if (EXECUTION_.asked[name] !== true) {
    loadCachedTabs_([name]);
    if (Object.prototype.hasOwnProperty.call(EXECUTION_.tabs, name)) return EXECUTION_.tabs[name];
  }
  EXECUTION_.tabs[name] = sheetValues_(name);
  EXECUTION_.fresh[name] = true;
  return EXECUTION_.tabs[name];
}

function sheetValues_(name) {
  const ss = ss_();
  let values = null;
  timed_('tab:' + name, function() {
    const sheet = ss.getSheetByName(name);
    if (sheet !== null) values = sheet.getDataRange().getValues();
  });
  if (values === null) return null;
  // An empty tab comes back as one empty cell.
  if (values.length === 0 || (values.length === 1 && values[0].every(function(cell) { return cell === ''; }))) return [];
  return values;
}

// What getOrCreateSheet answers on a read: the tab as it is, with the columns
// it should have named in its header row. A tab that is missing, or that the
// old app left under this name, reads as an empty one.
function readSheet_(name, expected, keyColumns) {
  const values = tabValues_(name);
  if (values === null || values.length === 0) return snapshotSheet_(name, [expected]);
  const headers = values[0];
  if (keyColumns.length > 0 && headerProblem_(name, headers, keyColumns) === 'old') return snapshotSheet_(name, [expected]);
  const absent = expected.filter(function(col) { return headers.indexOf(col) === -1; });
  return snapshotSheet_(name, absent.length === 0 ? values : [headers.concat(absent)].concat(values.slice(1)));
}

// A copy of a tab's values that answers what a read asks of a tab. It has no
// method that writes: a read that tried to would fail, loudly.
function snapshotSheet_(name, values) {
  const width = values.reduce(function(most, row) { return Math.max(most, row.length); }, 0);
  const cell = function(row, column) {
    const line = values[row - 1];
    const value = line === undefined ? '' : line[column - 1];
    return value === undefined || value === null ? '' : value;
  };
  return {
    getName: function() { return name; },
    getLastRow: function() { return values.length; },
    getLastColumn: function() { return width; },
    getMaxRows: function() { return values.length; },
    getMaxColumns: function() { return width; },
    getDataRange: function() {
      return { getValues: function() { return values.map(function(row) { return row.slice(); }); } };
    },
    getRange: function(row, column, rows, columns) {
      const high = rows === undefined ? 1 : rows, wide = columns === undefined ? 1 : columns;
      return { getValues: function() {
        const out = [];
        for (let r = 0; r < high; r++) { const line = []; for (let c = 0; c < wide; c++) line.push(cell(row + r, column + c)); out.push(line); }
        return out;
      } };
    },
  };
}
