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
// appends any expected column the tab does not have yet. Existing columns and
// data are never moved or rewritten; all reads and writes go by header name.
// `options.sync === false` is for logs (audit_access): no sync columns.
// `options.keyColumns` names the columns a Ledger tab must have. A tab of this
// name that has a header row without them belongs to the old app: it is renamed
// with OLD_SHEET_PREFIX, untouched, and a new tab is created in its place.
function getOrCreateSheet(name, columns, options) {
  const withSync = !(options !== undefined && options !== null && options.sync === false);
  const keyColumns = options !== undefined && options !== null && Array.isArray(options.keyColumns) ? options.keyColumns : [];
  const expected = withSync ? columns.concat(SYNC_COLUMNS.filter(function(col) { return columns.indexOf(col) === -1; })) : columns.slice();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(name);
  if (sheet && keyColumns.length > 0) {
    const found = sheetHeaders_(sheet).filter(function(h) { return String(h).trim() !== ''; });
    if (found.length > 0 && keyColumns.some(function(col) { return found.indexOf(col) === -1; })) {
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
  let added = 0;
  expected.forEach(function(col) {
    if (headers.indexOf(col) !== -1) return;
    sheet.getRange(1, headers.length + ++added).setValue(col);
  });
  if (added > 0) console.log('getOrCreateSheet: sheet=' + name + ' columns_added=' + added);
  return sheet;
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

// Sheets reads text that starts with = + - or @ as a formula. A leading
// apostrophe tells it "this is text": the cell then holds the text exactly as
// typed and reads back without the apostrophe. Text that itself starts with an
// apostrophe gets one more for the same reason. Numbers, booleans and dates
// pass through. Every write by header name goes through here (rowValues_);
// a write built by hand must call this for anything a person typed.
function cellValue_(value) {
  return typeof value === 'string' && /^[=+\-@']/.test(value) ? "'" + value : value;
}

function rowValues_(headers, obj) {
  return headers.map(function(h) { return (obj[h] !== null && obj[h] !== undefined) ? cellValue_(obj[h]) : ''; });
}

// Appends an object as a row, by header name. Returns the object with `_row`.
function appendObject_(sheet, obj) {
  sheet.appendRow(rowValues_(sheetHeaders_(sheet), obj));
  obj._row = sheet.getLastRow();
  return obj;
}

// Rewrites the row an object was read from (`_row`), by header name.
function writeObject_(sheet, obj) {
  const headers = sheetHeaders_(sheet);
  sheet.getRange(obj._row, 1, 1, headers.length).setValues([rowValues_(headers, obj)]);
  return obj;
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

function dataVersion_() {
  const stored = PropertiesService.getScriptProperties().getProperty(DATA_VERSION_PROPERTY);
  const n = Number(stored);
  return stored !== null && Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

// Called once by the router after every successful mutation.
function bumpDataVersion_() {
  const next = dataVersion_() + 1;
  PropertiesService.getScriptProperties().setProperty(DATA_VERSION_PROPERTY, String(next));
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
