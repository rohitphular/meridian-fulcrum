// =============================================================================
// LEDGER — Utils: sheet access, response wrapper, and the row helpers every
// later task builds on (sync columns, soft delete, staleness, view cache).
// =============================================================================

function json(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// The one way to reach a tab. Creates it with its header row when missing, and
// appends any expected column the tab does not have yet (a column a later
// version added goes after the last one, whatever rows the tab already has).
// Existing columns and data are never moved or rewritten; all reads and writes
// go by header name.
// `options.sync === false` is for logs (audit_access): no sync columns.
// `options.keyColumns` names the columns a Ledger tab must have. A tab of this
// name that has a header row without them is one of two things:
//   - the old app's tab (it has no Ledger sync columns): it is renamed with
//     OLD_SHEET_PREFIX, untouched, and a new tab is created in its place;
//   - a Ledger tab whose header row was damaged by hand: it is never renamed
//     or written to. The request fails with `sheet_header_damaged` until the
//     column name is put back, because a fresh tab would hide every row.
function getOrCreateSheet(name, columns, options) {
  const withSync = !(options !== undefined && options !== null && options.sync === false);
  const keyColumns = options !== undefined && options !== null && Array.isArray(options.keyColumns) ? options.keyColumns : [];
  const expected = withSync ? columns.concat(SYNC_COLUMNS.filter(function(col) { return columns.indexOf(col) === -1; })) : columns.slice();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(name);
  if (sheet && keyColumns.length > 0) {
    const found = sheetHeaders_(sheet).filter(function(h) { return String(h).trim() !== ''; });
    const missing = keyColumns.filter(function(col) { return found.indexOf(col) === -1; });
    if (found.length > 0 && missing.length > 0) {
      if (LEDGER_TAB_COLUMNS.every(function(col) { return found.indexOf(col) !== -1; })) {
        console.error('getOrCreateSheet: error=sheet_header_damaged sheet=' + name + ' missing=' + missing.join(','));
        throw knownFailure_('sheet_header_damaged', 'The header row of the ' + name + ' tab has been changed: the app cannot find the column '
          + missing.join(', ') + '. Nothing was read or written. Put the name back in row 1 of that tab, then try again.');
      }
      let parked = OLD_SHEET_PREFIX + name;
      for (let n = 2; ss.getSheetByName(parked) !== null; n++) parked = OLD_SHEET_PREFIX + name + '_' + n;
      sheet.setName(parked);
      console.log('getOrCreateSheet: renamed=' + name + ' to=' + parked);
      sheet = null;
    }
  }
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.appendRow(expected);
    sheet.setFrozenRows(1);
    console.log('getOrCreateSheet: created=' + name + ' columns=' + expected.length);
    return sheet;
  }
  const headers = sheetHeaders_(sheet);
  const absent = expected.filter(function(col) { return headers.indexOf(col) === -1; });
  if (absent.length > 0) {
    // The grid may end at the last header: make room before writing past it.
    const room = sheet.getMaxColumns() - headers.length;
    if (room < absent.length) sheet.insertColumnsAfter(sheet.getMaxColumns(), absent.length - room);
    sheet.getRange(1, headers.length + 1, 1, absent.length).setValues([absent]);
    console.log('getOrCreateSheet: sheet=' + name + ' columns_added=' + absent.length);
  }
  return sheet;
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
  return SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
}

function sheetHeaders_(sheet) {
  const lastCol = sheet.getLastColumn();
  return lastCol > 0 ? sheet.getRange(1, 1, 1, lastCol).getValues()[0] : [];
}

// Rows as objects keyed by header. `_row` is the 1-based sheet row.
function sheetToObjects(sheet) {
  const values = sheet.getDataRange().getValues();
  if (values.length <= 1) return [];
  const headers = values[0];
  return values.slice(1).map(function(row, i) {
    const obj = { _row: i + 2 };
    headers.forEach(function(h, j) { obj[h] = (row[j] !== null && row[j] !== undefined) ? row[j] : ''; });
    return obj;
  });
}

// 0-based array index of a schema field's sheet column position.
function getColIndex(schema, name) {
  const f = schema[name];
  if (!f) throw new Error('Unknown column: ' + name);
  return f.sheet_column_position - 1;
}

// What to hand Sheets so that a cell ends up holding `value`.
// Sheets reads typed text the way a person typing it would be read: `=1+1` is
// a formula, `March 2026` and `7/11` are dates, `10:30` a time, `50%`, `007`
// and `1e5` numbers, `TRUE` a boolean. A leading apostrophe tells it "this is
// text": the cell then holds the text exactly as typed and reads back without
// the apostrophe.
//   - A string for a column a person types into (TEXT_COLUMNS) always gets
//     one, so whatever was typed is what comes back.
//   - A string for any other column is a value the app made (an id, a key, a
//     day, a timestamp): it is written as it is, as before, unless it starts
//     with = + - @ or an apostrophe.
// Numbers, booleans, dates and empty text pass through. Every write by header
// name goes through here (rowValues_); a write built by hand must call this,
// with the column's name, for anything a person typed.
function cellValue_(value, column) {
  if (typeof value !== 'string' || value === '') return value;
  if (TEXT_COLUMNS.indexOf(column) !== -1) return "'" + value;
  return /^[=+\-@']/.test(value) ? "'" + value : value;
}

function rowValues_(headers, obj) {
  return headers.map(function(h) { return (obj[h] !== null && obj[h] !== undefined) ? cellValue_(obj[h], h) : ''; });
}

// Appends an object as a row, by header name. Returns the object with `_row`.
function appendObject_(sheet, obj) {
  sheet.appendRow(rowValues_(sheetHeaders_(sheet), obj));
  obj._row = sheet.getLastRow();
  return obj;
}

// Appends many objects as rows in one write, by header name.
function appendObjects_(sheet, objects) {
  if (objects.length === 0) return;
  const headers = sheetHeaders_(sheet);
  sheet.getRange(sheet.getLastRow() + 1, 1, objects.length, headers.length).setValues(objects.map(function(obj) { return rowValues_(headers, obj); }));
}

// Rewrites the row an object was read from (`_row`), by header name.
function writeObject_(sheet, obj) {
  const headers = sheetHeaders_(sheet);
  sheet.getRange(obj._row, 1, 1, headers.length).setValues([rowValues_(headers, obj)]);
  return obj;
}

// Writes the named columns of many rows that were read from a tab (each has
// its `_row`), in one write per column however many rows there are. Every
// other cell of those columns is written back as it was read. For a change
// to many rows at once, after every one of them has been checked.
function writeColumns_(sheet, rows, columns) {
  if (rows.length === 0) return;
  const values = sheet.getDataRange().getValues();
  if (values.length <= 1) return;
  const headers = values[0];
  columns.forEach(function(column) {
    const at = headers.indexOf(column);
    if (at === -1) return;
    const cells = values.slice(1).map(function(line) { return [cellValue_(line[at], column)]; });
    rows.forEach(function(row) {
      const value = row[column];
      cells[row._row - 2] = [value === null || value === undefined ? '' : cellValue_(value, column)];
    });
    sheet.getRange(2, at + 1, cells.length, 1).setValues(cells);
  });
}

// ── Sync columns ──────────────────────────────────────────────────────────────

function newId_() {
  return Utilities.getUuid();
}

// UTC, ISO 8601, millisecond precision.
function nowIso_() {
  return new Date().toISOString();
}

function stampCreate_(row) {
  const now = nowIso_();
  row.id = newId_();
  row.created_at = now;
  row.updated_at = now;
  row.deleted_at = '';
  return row;
}

// updated_at always moves forward, even for two writes in the same millisecond:
// sync and the staleness check both rely on it changing with every write.
function stampUpdate_(row) {
  let now = nowIso_();
  const previous = isoText_(row.updated_at);
  if (previous !== '' && now <= previous) now = new Date(new Date(previous).getTime() + 1).toISOString();
  row.updated_at = now;
  return row;
}

// Nothing is ever physically deleted by the app. The row stays in the sheet.
function softDelete_(row) {
  stampUpdate_(row);
  row.deleted_at = row.updated_at;
  return row;
}

// Every read goes through this.
function liveRows_(rows) {
  return rows.filter(function(row) { return isoText_(row.deleted_at) === ''; });
}

// Sheets may hand a timestamp cell back as a Date; compare as ISO text.
function isoText_(value) {
  if (value === null || value === undefined) return '';
  if (Object.prototype.toString.call(value) === '[object Date]') return isNaN(value.getTime()) ? '' : value.toISOString();
  return String(value).trim();
}

// A screen may hold a row that has since changed. Returns the failure to send
// back, or null when the caller's copy is current.
function checkFresh_(row, expectedUpdatedAt) {
  if (isoText_(expectedUpdatedAt) !== '' && isoText_(expectedUpdatedAt) === isoText_(row.updated_at)) return null;
  return { ok: false, error: 'stale_write' };
}

// ── Data version and view cache ───────────────────────────────────────────────

// What one execution has already read and need not read again: the data
// version (a Script Property) and the settings tab. A screen that converts
// hundreds of rows asks for both on every row. Apps Script starts every
// request with fresh globals; the router also calls newExecution_ first, so
// the same holds wherever several requests share one scope (the tests).
let EXECUTION_ = { version: null, settings: null };

function newExecution_() {
  EXECUTION_ = { version: null, settings: null };
}

function dataVersion_() {
  if (EXECUTION_.version !== null) return EXECUTION_.version;
  const stored = PropertiesService.getScriptProperties().getProperty(DATA_VERSION_PROPERTY);
  const n = Number(stored);
  EXECUTION_.version = stored !== null && Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
  return EXECUTION_.version;
}

// Called once by the router after every successful mutation, and by a handler
// that removes rows before it starts (prune_before). The stored value is read
// again, never taken from this execution's copy, and the copy then follows
// it: everything read "once per data version" is read again from here on.
function bumpDataVersion_() {
  EXECUTION_.version = null;
  const next = dataVersion_() + 1;
  PropertiesService.getScriptProperties().setProperty(DATA_VERSION_PROPERTY, String(next));
  EXECUTION_.version = next;
  return next;
}

// Returns fn()'s result, cached until the next mutation. A cache failure never
// fails the request: the view is simply computed.
function cachedView_(key, fn) {
  const cacheKey = 'lg:v' + dataVersion_() + ':' + key;
  let cache = null;
  try {
    cache = CacheService.getScriptCache();
    const hit = cache.get(cacheKey);
    if (hit !== null && hit !== undefined) return JSON.parse(hit);
  } catch (_) {
    console.warn('cachedView_: cache_read_failed key=' + key);
  }
  const value = fn();
  try {
    const text = JSON.stringify(value);
    if (cache !== null && text !== undefined && text.length <= VIEW_CACHE_MAX_BYTES) cache.put(cacheKey, text, VIEW_CACHE_TTL_SECONDS);
  } catch (_) {
    console.warn('cachedView_: cache_write_failed key=' + key);
  }
  return value;
}

// ── One-time setup ────────────────────────────────────────────────────────────

// Run once from the Apps Script editor after the first push. Google then asks
// for permission to use the sheet; nothing is written.
function authorize() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  console.log('authorize: ok=true sheets=' + ss.getSheets().length);
}

// ── A create whose answer was lost ────────────────────────────────────────────
// The forms give each new draft an id (request_id). Transactions and recurring
// items store it on the row. An account and a beneficiary are found by their
// name instead, so the id is only remembered here, for as long as a session
// lasts: the same create sent again is answered "Already saved." with what the
// first one answered, instead of being refused because its name is now taken.
// A cache failure never fails the request: the create is then simply checked
// as any other, and its name is what stops a second row.

const REQUEST_MEMORY_SECONDS = 21600;

// { ok: true, id } with the id in lower case ('' when none was sent), or the refusal.
function requestIdOf_(body) {
  const id = textOf_(body.request_id).toLowerCase();
  if (id !== '' && !REQUEST_ID_PATTERN.test(id)) return { ok: false, error: 'request_id_invalid' };
  return { ok: true, id: id };
}

// What the create with this id answered, with already_saved set, or null.
function recalledRequest_(action, requestId) {
  if (requestId === '') return null;
  let data = null;
  try {
    const hit = CacheService.getScriptCache().get('lg:req:' + action + ':' + requestId);
    if (hit === null || hit === undefined) return null;
    data = JSON.parse(hit);
  } catch (_) {
    console.warn('recalledRequest_: cache_read_failed action=' + action);
    return null;
  }
  if (data === null || typeof data !== 'object') return null;
  console.log('recalledRequest_: already_saved action=' + action);
  return { ok: true, data: Object.assign({}, data, { already_saved: true, message: 'Already saved.' }) };
}

function rememberRequest_(action, requestId, data) {
  if (requestId === '') return;
  try {
    CacheService.getScriptCache().put('lg:req:' + action + ':' + requestId, JSON.stringify(data), REQUEST_MEMORY_SECONDS);
  } catch (_) {
    console.warn('rememberRequest_: cache_write_failed action=' + action);
  }
}
