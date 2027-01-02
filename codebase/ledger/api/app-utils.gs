// =============================================================================
// LEDGER — Utils: sheet access, response wrapper, and the row helpers every
// later task builds on (sync columns, soft delete, staleness). Reaching a tab
// is in app-sheets.gs, versions in app-versions.gs, the cache in app-cache.gs.
// =============================================================================

function json(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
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

// ── One execution ─────────────────────────────────────────────────────────────

// What one execution has in hand and need not ask a Google service for again
// (0.47). Apps Script starts every request with fresh globals; the router
// calls newExecution_ first, so the same holds wherever several requests share
// one scope (the tests).
//   mode      'read' (a GET, a preview, a developer read: tabs are read once,
//             from the cache when it has them, and nothing can be written),
//             'write' (a change, under the lock) or null (outside the router:
//             a trigger, the editor)
//   versions  the Script Properties read once (app-versions.gs)
//   settings  the settings tab's values (settings-core.gs)
//   ss, zone  the spreadsheet and its timezone, asked for once
//   tabs      a read: each tab's values by name, however often it is asked for
//   fresh     a read: the tabs that came from the sheet, to be cached
//   asked     a read: the tabs the cache has already been asked for
//   seen      a read: the tabs the answer in hand has looked at
//   sheets    a change: the tabs already reached, with their header row checked
//   dirty     the tabs written to, whose versions move when it ends
//   flagged   this execution has said "a change is being written"
//   uncached  a read that leaves the cache alone (a change is being written somewhere)
function freshExecution_(mode) {
  return { mode: mode === undefined ? null : mode, versions: null, settings: null, ss: null, zone: null,
    tabs: {}, fresh: {}, asked: {}, seen: {}, sheets: {}, declared: {}, dirty: {}, flagged: false, all: false, uncached: false,
    // Where the time went (app-timing.gs): when it started, milliseconds and calls per phase, the phases in hand.
    timings: { started: Date.now(), phases: {}, stack: [] } };
}

let EXECUTION_ = freshExecution_(null);

// Everything read "once per execution" is read again from here on, the
// in-memory indexes included (Apps Script would have started them empty).
function newExecution_(mode) {
  EXECUTION_ = freshExecution_(mode);
  forgetIndexes_();
}

// What was worked out from the tabs and kept in memory is worked out again.
function forgetIndexes_() {
  EXECUTION_.settings = null;
  RATE_INDEX_ = null;
  Object.keys(ACCOUNT_MEMO_).forEach(function(key) { delete ACCOUNT_MEMO_[key]; });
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
