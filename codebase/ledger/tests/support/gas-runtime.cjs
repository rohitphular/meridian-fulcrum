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

function memoryProperties(initial = {}) {
  const store = new Map(Object.entries(initial));
  const writes = [];
  return {
    store, writes,
    service: { getScriptProperties: () => ({
      getProperty: key => (store.has(key) ? store.get(key) : null),
      getKeys: () => [...store.keys()],
      setProperty: (key, value) => { writes.push([key, value]); store.set(key, String(value)); },
    }) },
  };
}

function memoryCache() {
  const store = new Map();
  const puts = [];
  return {
    store, puts,
    service: { getScriptCache: () => ({
      get: key => (store.has(key) ? store.get(key) : null),
      put: (key, value, ttl) => { puts.push({ key, bytes: Buffer.byteLength(value, 'utf8'), ttl }); store.set(key, value); },
      remove: key => store.delete(key),
    }) },
  };
}

// What Sheets does with a written string: one that starts with = + - or @ is
// read as a formula (counted in `formulas`, so a test can see it happen); a
// leading apostrophe means "text" and is not part of the stored value.
const FORMULA_START = /^[=+\-@]/;

class Sheet {
  constructor(name, rows = []) { this.name = name; this.rows = rows.map(row => row.slice()); this.reads = 0; this.writes = 0; this.formulas = 0; }
  entered(value) {
    if (typeof value !== 'string') return value;
    if (value.startsWith("'")) return value.slice(1);
    if (FORMULA_START.test(value)) this.formulas++;
    return value;
  }
  getName() { return this.name; }
  setName(name) { this.name = name; }
  getLastRow() { return this.rows.length; }
  // The grid is as long as its data plus `spare` blank rows (none by default:
  // the hardest case for deleteRows).
  getMaxRows() { return this.rows.length + (this.spare ?? 0); }
  insertRowsAfter(after, count) { if (after !== this.getMaxRows()) throw new Error('fake sheet: rows can only be added at the end'); this.spare = (this.spare ?? 0) + count; }
  // As Sheets does: the rows go and those below move up; it refuses to delete
  // every row under the frozen header.
  deleteRows(start, count) {
    if (start < 2 || start + count - 1 > this.rows.length) throw new Error('fake sheet: rows out of range');
    if (count >= this.getMaxRows() - 1) throw new Error('Sorry, it is not possible to delete all non-frozen rows.');
    this.writes++; this.deletes = (this.deletes ?? 0) + 1;
    this.rows.splice(start - 1, count);
  }
  getLastColumn() { return Math.max(0, ...this.rows.map(row => row.length)); }
  getDataRange() { return { getValues: () => { this.reads++; return this.rows.map(row => row.slice()); } }; }
  setFrozenRows() {}
  appendRow(row) { this.writes++; this.rows.push(row.map(value => this.entered(value))); }
  getRange(start, column, count = 1, width = 1) {
    const write = values => {
      this.writes++;
      values.forEach((row, offset) => {
        while (this.rows.length < start + offset) this.rows.push([]);
        row.forEach((value, index) => { this.rows[start - 1 + offset][column - 1 + index] = this.entered(value); });
      });
    };
    return {
      getValues: () => Array.from({ length: count }, (_, o) => Array.from({ length: width }, (_, i) => this.rows[start - 1 + o]?.[column - 1 + i] ?? '')),
      setValues: write,
      setValue: value => write([[value]]),
    };
  }
}

function spreadsheet(sheets) {
  return {
    getSheets: () => sheets,
    getSheetByName: name => sheets.find(sheet => sheet.name === name) || null,
    insertSheet: name => { const sheet = new Sheet(name); sheets.push(sheet); return sheet; },
    getSpreadsheetTimeZone: () => 'Europe/London',
  };
}

// Loads api files (default: all .gs) into one context.
// `signedIn` (default true) gives get/post a valid session token; `anon` never does.
function gasRuntime({ files, globals = {}, properties = {}, sheets = [], clock = null, signedIn = true } = {}) {
  const props = memoryProperties(properties);
  const cache = memoryCache();
  const logs = [];
  const lock = { free: true, attempts: 0, releases: 0 };
  const ss = spreadsheet(sheets);
  const ctx = vm.createContext({
    console: { log: (...args) => logs.push(args.join(' ')), warn: (...args) => logs.push('WARN ' + args.join(' ')), error: (...args) => logs.push('ERR ' + args.join(' ')) },
    PropertiesService: props.service, CacheService: cache.service,
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    LockService: { getScriptLock: () => ({ tryLock: () => { lock.attempts++; return lock.free; }, releaseLock() { lock.releases++; } }) },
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
  const rawGet = parameter => read(ctx.doGet({ parameter }));
  const rawPost = body => read(ctx.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } }));
  const token = signedIn && typeof ctx.createSession_ === 'function' ? ctx.createSession_().token : null;
  const sign = fields => (token === null || typeof fields !== 'object' || fields === null || 'token' in fields ? fields : { ...fields, token });
  const get = parameter => rawGet(sign(parameter));
  const post = body => rawPost(sign(body));
  const anon = { get: rawGet, post: rawPost };
  return { ctx, props, cache, logs, lock, sheets, Sheet, get, post, anon, token };
}

module.exports = { API, Sheet, gasRuntime, memoryCache, memoryProperties };
