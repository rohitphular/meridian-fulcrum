// Node-vm GAS runtime for Ledger backend tests (copied from expense-tracker).
// Stubs PropertiesService / CacheService / LockService / Utilities /
// SpreadsheetApp with in-memory fakes so writes, data_version bumps and cache
// entries are observable. `runtime.lock.free = false` makes the script lock busy.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

// A Date whose "now" is clock.now (milliseconds), so tests can move time.
function fakeDate(clock) {
  return class extends Date {
    constructor(...args) { if (args.length === 0) super(clock.now); else super(...args); }
    static now() { return clock.now; }
  };
}

const API = path.resolve(__dirname, '../../api');

// Every call the backend makes to a Google service, counted by kind since the
// last reset (0.47). Apps Script's cost is the number of these calls, not the
// JavaScript between them, so a test can hold a request to a budget:
//   open         SpreadsheetApp.getActiveSpreadsheet
//   sheet_lookup getSheetByName, getSheets
//   sheet_read   getValues on any range
//   sheet_meta   getLastRow, getLastColumn, getMaxRows, getMaxColumns, getSpreadsheetTimeZone
//   sheet_write  appendRow, setValues, setValue, deleteRows, insertSheet, setName, setFrozenRows, insert…After
//   flush        SpreadsheetApp.flush
//   props_read / props_write, cache_read / cache_write (one per call, however many keys), lock, fetch
// `tabs` names the tabs whose values were read, `written` those written to.
const KINDS = ['open', 'sheet_lookup', 'sheet_read', 'sheet_meta', 'sheet_write', 'flush', 'props_read', 'props_write', 'cache_read', 'cache_write', 'lock', 'fetch'];
const tally = { tabs: [], written: [] };
// The tabs written to since a request began, whatever a test has reset meanwhile.
const touched = new Set();
function resetTally() { for (const kind of KINDS) tally[kind] = 0; tally.tabs = []; tally.written = []; }
resetTally();
const snapshotTally = () => ({ ...tally, tabs: tally.tabs.slice(), written: tally.written.slice(), sheet: tally.open + tally.sheet_lookup + tally.sheet_read + tally.sheet_meta + tally.sheet_write + tally.flush });

function memoryProperties(initial = {}) {
  const store = new Map(Object.entries(initial));
  const writes = [];
  // How many times a property was read: a screen must not read one per row.
  const counts = { reads: 0 };
  return {
    store, writes, counts,
    service: { getScriptProperties: () => ({
      getProperty: key => { counts.reads++; tally.props_read++; return store.has(key) ? store.get(key) : null; },
      // Every property in one call: one read, however many there are.
      getProperties: () => { counts.reads++; tally.props_read++; return Object.fromEntries(store); },
      getKeys: () => { tally.props_read++; return [...store.keys()]; },
      setProperty: (key, value) => { tally.props_write++; writes.push([key, value]); store.set(key, String(value)); },
      setProperties: values => { tally.props_write++; for (const [key, value] of Object.entries(values)) { writes.push([key, value]); store.set(key, String(value)); } },
      deleteProperty: key => { tally.props_write++; writes.push([key, null]); store.delete(key); },
    }) },
  };
}

// As CacheService: a value over 100 KB is refused (it throws), and so is a key
// over 250 characters. `fail.read` / `fail.write` make every read or write
// throw, as the service does when it is down; given a function of a key, only
// a call that names such a key does.
const CACHE_VALUE_MAX_BYTES = 100 * 1024;
// It holds 1,000 entries: past that, the 900 furthest from their end stay (the last written, when they end together).
const CACHE_MAX_ENTRIES = 1000;
const CACHE_KEPT_ENTRIES = 900;
function memoryCache(now = () => Date.now()) {
  const store = new Map();
  const ends = new Map();
  const puts = [];
  const fail = { read: false, write: false };
  const down = (flag, keys) => { if (typeof flag === 'function' ? keys.some(flag) : flag) throw new Error('fake cache: down'); };
  const put = (key, value, ttl) => {
    if (typeof value !== 'string') throw new Error('fake cache: a value is text');
    if (key.length > 250) throw new Error('Argument too large: key');
    const bytes = Buffer.byteLength(value, 'utf8');
    if (bytes > CACHE_VALUE_MAX_BYTES) throw new Error('Argument too large: value');
    puts.push({ key, bytes, ttl }); store.set(key, value); ends.set(key, { at: now() + ttl * 1000, order: puts.length });
    if (store.size > CACHE_MAX_ENTRIES) [...store.keys()].sort((a, b) => ends.get(b).at - ends.get(a).at || ends.get(b).order - ends.get(a).order).slice(CACHE_KEPT_ENTRIES).forEach(old => { store.delete(old); ends.delete(old); });
  };
  return {
    store, puts, fail,
    service: { getScriptCache: () => ({
      get: key => { tally.cache_read++; down(fail.read, [key]); return store.has(key) ? store.get(key) : null; },
      getAll: keys => { tally.cache_read++; down(fail.read, keys); return Object.fromEntries(keys.filter(key => store.has(key)).map(key => [key, store.get(key)])); },
      put: (key, value, ttl) => { tally.cache_write++; down(fail.write, [key]); put(key, value, ttl); },
      // All or nothing, as one call is: a value that is too large refuses the whole call.
      putAll: (values, ttl) => {
        tally.cache_write++;
        down(fail.write, Object.keys(values));
        for (const value of Object.values(values)) if (Buffer.byteLength(String(value), 'utf8') > CACHE_VALUE_MAX_BYTES) throw new Error('Argument too large: value');
        for (const [key, value] of Object.entries(values)) put(key, value, ttl);
      },
      remove: key => { tally.cache_write++; if (fail.write) throw new Error('fake cache: down'); store.delete(key); },
      removeAll: keys => { tally.cache_write++; if (fail.write) throw new Error('fake cache: down'); for (const key of keys) store.delete(key); },
    }) },
  };
}

// What Sheets does with a written string. A leading apostrophe means "text"
// and is not part of the stored value. One that starts with = + - or @ is read
// as a formula (counted in `formulas`, so a test can see it happen). Anything
// else is read the way a person typing it would be: `TRUE` is a boolean,
// `007`, `1e5`, `50%` and `£20` are numbers, `10:30` is a time and `7/11` or
// `March 2026` a date (see typedValue). Not modelled: the app's own machine
// values (yyyy-MM-dd, yyyy-MM-ddTHH:mm:ss, ISO timestamps) stay text here,
// where real Sheets may make date cells of them; every reader takes both.
const FORMULA_START = /^[=+\-@]/;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function typedValue(text) {
  const t = text.trim();
  if (/^(true|false)$/i.test(t)) return t.toLowerCase() === 'true';
  if (/^\d+(\.\d+)?%$/.test(t)) return Number(t.slice(0, -1)) / 100;
  if (/^[\u00a3$\u20ac\u20b9]\d[\d,]*(\.\d+)?$/.test(t)) return Number(t.slice(1).replace(/,/g, ''));
  if (/^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) return Number(t);
  const time = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(t);
  if (time !== null && Number(time[1]) < 24 && Number(time[2]) < 60) return new Date(Date.UTC(1899, 11, 30, Number(time[1]), Number(time[2]), Number(time[3] ?? 0)));
  // Day/month, as a sheet set to the United Kingdom reads it.
  const slash = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/.exec(t);
  if (slash !== null && Number(slash[1]) >= 1 && Number(slash[1]) <= 31 && Number(slash[2]) >= 1 && Number(slash[2]) <= 12) {
    const year = slash[3] === undefined ? 2026 : Number(slash[3]) < 100 ? 2000 + Number(slash[3]) : Number(slash[3]);
    return new Date(Date.UTC(year, Number(slash[2]) - 1, Number(slash[1])));
  }
  const named = /^([a-z]{3,9}) (\d{4})$/i.exec(t);
  if (named !== null) {
    const month = MONTHS.findIndex(name => named[1].toLowerCase() === name || (named[1].length > 3 && new Date(Date.UTC(2000, MONTHS.indexOf(name), 1)).toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' }).toLowerCase() === named[1].toLowerCase()));
    if (month !== -1) return new Date(Date.UTC(Number(named[2]), month, 1));
  }
  return text;
}

class Sheet {
  constructor(name, rows = []) { this.name = name; this.rows = rows.map(row => row.slice()); this.reads = 0; this.writes = 0; this.formulas = 0; }
  entered(value) {
    if (typeof value !== 'string') return value;
    if (value.startsWith("'")) return value.slice(1);
    if (FORMULA_START.test(value)) { this.formulas++; return value; }
    return typedValue(value);
  }
  wrote() { tally.sheet_write++; touched.add(this.name); if (!tally.written.includes(this.name)) tally.written.push(this.name); }
  getName() { return this.name; }
  setName(name) { this.wrote(); this.name = name; }
  getLastRow() { tally.sheet_meta++; return this.rows.length; }
  // The grid is as long as its data plus `spare` blank rows (none by default:
  // the hardest case for deleteRows).
  maxRows() { return this.rows.length + (this.spare ?? 0); }
  getMaxRows() { tally.sheet_meta++; return this.maxRows(); }
  insertRowsAfter(after, count) { if (after !== this.maxRows()) throw new Error('fake sheet: rows can only be added at the end'); this.wrote(); this.spare = (this.spare ?? 0) + count; }
  // As Sheets does: the rows go and those below move up; it refuses to delete
  // every row under the frozen header.
  deleteRows(start, count) {
    if (start < 2 || start + count - 1 > this.rows.length) throw new Error('fake sheet: rows out of range');
    if (count >= this.maxRows() - 1) throw new Error('Sorry, it is not possible to delete all non-frozen rows.');
    this.wrote(); this.writes++; this.deletes = (this.deletes ?? 0) + 1;
    this.rows.splice(start - 1, count);
  }
  lastColumn() { return Math.max(0, ...this.rows.map(row => row.length)); }
  getLastColumn() { tally.sheet_meta++; return this.lastColumn(); }
  // A new sheet is 26 columns wide; `columns` narrows or widens the grid for a test.
  maxColumns() { return Math.max(this.columns ?? 26, this.lastColumn()); }
  getMaxColumns() { tally.sheet_meta++; return this.maxColumns(); }
  deleteColumn(at) { this.wrote(); for (const row of this.rows) row.splice(at - 1, 1); }
  // As Sheets: `to` counts places as they were before the move, and the column comes to stand before the one there.
  moveColumns(range, to) {
    if (this.stuck) throw new Error('fake sheet: this column cannot be moved');
    this.wrote();
    const from = range.column - 1, width = this.lastColumn();
    for (const row of this.rows) { while (row.length < width) row.push(''); const [cell] = row.splice(from, 1); row.splice(to - 1 > from ? to - 2 : to - 1, 0, cell); }
  }
  insertColumnsAfter(after, count) { if (after !== this.maxColumns()) throw new Error('fake sheet: columns can only be added at the end'); this.wrote(); this.columns = after + count; }
  // As Sheets: every row as wide as the widest, and one empty cell for an empty tab.
  getDataRange() {
    return { getValues: () => {
      this.reads++; tally.sheet_read++; if (!tally.tabs.includes(this.name)) tally.tabs.push(this.name);
      return this.rows.map(row => row.slice());
    } };
  }
  setFrozenRows() { this.wrote(); }
  appendRow(row) { this.wrote(); this.writes++; this.rows.push(row.map(value => this.entered(value))); }
  getRange(start, column, count = 1, width = 1) {
    const write = values => {
      this.wrote(); this.writes++;
      values.forEach((row, offset) => {
        while (this.rows.length < start + offset) this.rows.push([]);
        row.forEach((value, index) => { this.rows[start - 1 + offset][column - 1 + index] = this.entered(value); });
      });
    };
    return {
      column,
      getValues: () => { tally.sheet_read++; return Array.from({ length: count }, (_, o) => Array.from({ length: width }, (_, i) => this.rows[start - 1 + o]?.[column - 1 + i] ?? '')); },
      setValues: write,
      setValue: value => write([[value]]),
    };
  }
}

function spreadsheet(sheets) {
  return {
    getSheets: () => { tally.sheet_lookup++; return sheets; },
    getSheetByName: name => { tally.sheet_lookup++; return sheets.find(sheet => sheet.name === name) || null; },
    insertSheet: name => { const sheet = new Sheet(name); sheets.push(sheet); sheet.wrote(); return sheet; },
    deleteSheet: sheet => { tally.sheet_write++; sheets.splice(sheets.indexOf(sheet), 1); },
    getSpreadsheetTimeZone: () => { tally.sheet_meta++; return 'Europe/London'; },
  };
}

// Utilities.parseCsv: rows of cells; a cell in double quotes may hold the
// delimiter, line breaks and "" for a quote. As the real one does, it throws
// on text it cannot read (here: a quote that is never closed).
function parseCsv(text, delimiter = ',') {
  const rows = [];
  let row = [], cell = '', quoted = false, i = 0;
  const source = String(text);
  while (i < source.length) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') { cell += '"'; i += 2; continue; }
      if (char === '"') { quoted = false; i++; continue; }
      cell += char; i++; continue;
    }
    if (char === '"' && cell === '') { quoted = true; i++; continue; }
    if (char === delimiter) { row.push(cell); cell = ''; i++; continue; }
    if (char === '\r' || char === '\n') {
      if (char === '\r' && source[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = ''; i++; continue;
    }
    cell += char; i++;
  }
  if (quoted) throw new Error('Could not parse text.');
  if (cell !== '' || row.length > 0) { row.push(cell); rows.push(row); }
  return rows;
}

// Loads api files (default: all .gs) into one context.
// `signedIn` (default true) gives get/post a valid session token; `anon` never does.
function gasRuntime({ files, globals = {}, properties = {}, sheets = [], clock = null, signedIn = true } = {}) {
  const props = memoryProperties(properties);
  const cache = memoryCache(() => (clock ? clock.now : Date.now()));
  const logs = [];
  const lock = { free: true, attempts: 0, releases: 0 };
  const ss = spreadsheet(sheets);
  const ctx = vm.createContext({
    console: { log: (...args) => logs.push(args.join(' ')), warn: (...args) => logs.push('WARN ' + args.join(' ')), error: (...args) => logs.push('ERR ' + args.join(' ')) },
    PropertiesService: props.service, CacheService: cache.service,
    SpreadsheetApp: { getActiveSpreadsheet: () => { tally.open++; return ss; }, flush: () => { tally.flush++; } },
    LockService: { getScriptLock: () => ({ tryLock: () => { tally.lock++; lock.attempts++; return lock.free; }, releaseLock() { lock.releases++; } }) },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      // Only the two patterns the app uses are honoured (a day, and a local date-time); anything else is ISO.
      formatDate: (date, zone, pattern) => {
        if (pattern === 'yyyy-MM-dd') return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
        if (pattern === "yyyy-MM-dd'T'HH:mm:ss") {
          const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(date).map(part => [part.type, part.value]));
          return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
        }
        return date.toISOString();
      },
      parseCsv,
      DigestAlgorithm: { MD5: 'md5', SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      // GAS returns signed bytes (-128..127).
      computeDigest: (algorithm, value, charset) => Array.from(crypto.createHash(algorithm).update(Buffer.from(String(value), charset)).digest(), byte => (byte > 127 ? byte - 256 : byte)),
      MacAlgorithm: { HMAC_SHA_1: 'sha1' },
      // GAS returns signed bytes (-128..127).
      computeHmacSignature: (algorithm, message, key) => Array.from(crypto.createHmac(algorithm, Buffer.from(key)).update(Buffer.from(message)).digest(), byte => (byte > 127 ? byte - 256 : byte)),
    },
    ...(clock ? { Date: fakeDate(clock) } : {}),
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: text => ({ text, getContent: () => text, setMimeType() { return this; } }) },
    ...globals,
  });
  const list = files || fs.readdirSync(API).filter(file => file.endsWith('.gs')).sort();
  for (const file of list) vm.runInContext(fs.readFileSync(path.join(API, file), 'utf8'), ctx, { filename: file });
  const read = output => JSON.parse(output.getContent());
  // A test that changes a tab's rows itself is a person editing the sheet by
  // hand, and Google then runs the backend's onEdit (a simple trigger). So
  // before every request each tab is held against what it was after the last
  // one, and onEdit is run for every tab that is no longer the same.
  const seenTabs = new Map();
  const noteTabs = () => { seenTabs.clear(); for (const sheet of sheets) seenTabs.set(sheet.name, JSON.stringify(sheet.rows)); };
  const handEdits = () => {
    if (typeof ctx.onEdit !== 'function') return;
    const names = new Set([...seenTabs.keys(), ...sheets.map(sheet => sheet.name)]);
    const kept = snapshotTally();
    for (const name of names) {
      const sheet = sheets.find(one => one.name === name);
      if (sheet !== undefined && seenTabs.get(name) === JSON.stringify(sheet.rows)) continue;
      ctx.onEdit({ range: { getSheet: () => ({ getName: () => name }) } });
    }
    // What the trigger cost is not part of the request that follows.
    for (const kind of KINDS) tally[kind] = kept[kind];
  };
  // Two rules every request of every test is held to (0.47), whatever the test is about:
  //   - a GET writes to no tab (the sign-in log apart: a refused sign-in is counted there);
  //   - a tab a POST wrote to has another version when the POST ends, so nothing kept from before it is used again.
  const versionOf = name => {
    let stored = {};
    try { stored = JSON.parse(props.store.get('LEDGER_TAB_VERSIONS') ?? '{}'); } catch (_) { stored = {}; }
    return `${stored.e ?? 0}.${stored.t?.[name] ?? 0}`;
  };
  const held = (method, run) => {
    if (typeof ctx.commitVersions_ !== 'function') return run();
    touched.clear();
    const was = name => { let stored = {}; try { stored = JSON.parse(before ?? '{}'); } catch (_) { stored = {}; } return `${stored.e ?? 0}.${stored.t?.[name] ?? 0}`; };
    const before = props.store.get('LEDGER_TAB_VERSIONS');
    const answer = run();
    const written = [...touched].filter(name => name !== 'audit_access');
    if (method === 'GET' && written.length > 0) throw new Error(`a GET wrote to ${written.join(', ')}`);
    for (const name of written) if (was(name) === versionOf(name)) throw new Error(`a POST wrote to ${name} and left its version where it was`);
    return answer;
  };
  const within = (method, run) => { handEdits(); try { return held(method, run); } finally { noteTabs(); } };
  const rawGet = parameter => within('GET', () => read(ctx.doGet({ parameter })));
  // `parameter` is what the address carried (`then`, 0.52).
  const rawPost = (body, parameter = {}) => within('POST', () => read(ctx.doPost({ parameter, postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } })));
  const token = signedIn && typeof ctx.createSession_ === 'function' ? ctx.createSession_().token : null;
  const sign = fields => (token === null || typeof fields !== 'object' || fields === null || 'token' in fields ? fields : { ...fields, token });
  const get = parameter => rawGet(sign(parameter));
  const post = (body, parameter) => rawPost(sign(body), parameter);
  const anon = { get: rawGet, post: rawPost };
  // What one request cost: `services.reset()` before it, `services.read()` after.
  noteTabs();
  const services = { reset: resetTally, read: snapshotTally };
  return { ctx, props, cache, logs, lock, sheets, Sheet, get, post, anon, token, services };
}

module.exports = { API, Sheet, gasRuntime, memoryCache, memoryProperties, parseCsv, typedValue, KINDS };
