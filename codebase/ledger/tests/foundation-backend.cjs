// Task 01 foundation: router, sync-column helpers, getOrCreateSheet, view cache.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const { API, Sheet, gasRuntime } = require('./support/gas-runtime.cjs');

const SYNC = ['id', 'created_at', 'updated_at', 'deleted_at'];
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const plain = value => JSON.parse(JSON.stringify(value));

test('every .gs file loads alone and in any order', () => {
  const files = fs.readdirSync(API).filter(file => file.endsWith('.gs')).sort();
  for (const file of files) {
    assert.doesNotThrow(() => vm.runInContext(fs.readFileSync(path.join(API, file), 'utf8'), vm.createContext({}), { filename: file }), file);
  }
  assert.doesNotThrow(() => gasRuntime({ files: files.slice().reverse() }));
});

test('ping answers with environment, version, data version and server time', () => {
  const runtime = gasRuntime();
  const response = runtime.get({ action: 'ping' });
  assert.equal(response.ok, true);
  assert.deepEqual(Object.keys(response.data).sort(), ['data_version', 'environment', 'server_time', 'totp_enabled', 'totp_text', 'version']);
  assert.equal(response.data.environment, 'prod');
  assert.equal(response.data.version, runtime.ctx.ping_().data.version);
  assert.equal(response.data.data_version, 0);
  assert.match(response.data.server_time, ISO);
});

test('router returns unknown_action for an unknown, missing or inherited action', () => {
  const runtime = gasRuntime();
  for (const action of ['nope', '', undefined, 'constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    const response = runtime.get({ action });
    assert.deepEqual([response.ok, response.error], [false, 'unknown_action'], String(action));
    assert.equal(typeof response.message, 'string');
    assert.notEqual(response.message, '');
  }
  assert.equal(runtime.post({ action: 'nope' }).error, 'unknown_action');
  assert.equal(runtime.post({ action: 'ping' }).error, 'unknown_action', 'ping is a GET');
});

test('a POST with a broken or non-object JSON body is refused', () => {
  const runtime = gasRuntime();
  assert.equal(runtime.anon.post('{not json').error, 'invalid_json');
  assert.equal(runtime.anon.post('').error, 'invalid_json');
  assert.equal(JSON.parse(runtime.ctx.doPost({}).getContent()).error, 'invalid_json');
  assert.equal(runtime.anon.post('[1,2]').error, 'invalid_request');
  assert.equal(runtime.anon.post('null').error, 'invalid_request');
  assert.equal(runtime.lock.attempts, 0, 'nothing is locked for a request that cannot run');
});

test('a mutation runs under the script lock, bumps the data version once, and a busy lock answers busy_retry', () => {
  const runtime = gasRuntime();
  let calls = 0;
  vm.runInContext('function postActions_() { return { save_ok: saveOk, save_bad: saveBad, save_throw: saveThrow }; }', runtime.ctx);
  runtime.ctx.saveOk = () => { calls++; return { ok: true, data: { saved: true } }; };
  runtime.ctx.saveBad = () => ({ ok: false, error: 'name_required' });
  runtime.ctx.saveThrow = () => { throw new Error('secret detail'); };

  assert.deepEqual(runtime.post({ action: 'save_ok' }), { ok: true, data: { saved: true } });
  assert.equal(runtime.ctx.dataVersion_(), 1);
  assert.deepEqual([runtime.lock.attempts, runtime.lock.releases], [1, 1]);

  const refused = runtime.post({ action: 'save_bad' });
  assert.equal(refused.error, 'name_required');
  assert.equal(refused.message, 'Name required.');
  assert.equal(runtime.ctx.dataVersion_(), 1, 'a refused change does not invalidate views');

  const thrown = runtime.post({ action: 'save_throw' });
  assert.equal(thrown.error, 'request_failed');
  assert.equal(JSON.stringify(thrown).includes('secret detail'), false);
  assert.equal(runtime.logs.some(line => line.includes('secret detail')), false);
  assert.equal(runtime.ctx.dataVersion_(), 2, 'a handler that threw may have written');
  assert.equal(runtime.lock.releases, 3, 'the lock is always released');

  runtime.lock.free = false;
  assert.equal(runtime.post({ action: 'save_ok' }).error, 'busy_retry');
  assert.equal(calls, 1, 'the handler never ran while the lock was busy');
  assert.equal(runtime.ctx.dataVersion_(), 2);
});

test('stampCreate_ sets a unique id, equal created_at and updated_at, and an empty deleted_at', () => {
  const { ctx } = gasRuntime();
  const row = ctx.stampCreate_({ name: 'Monzo' });
  assert.equal(row.name, 'Monzo');
  assert.match(row.id, UUID);
  assert.match(row.created_at, ISO);
  assert.equal(row.updated_at, row.created_at);
  assert.equal(row.deleted_at, '');
  assert.notEqual(ctx.stampCreate_({}).id, row.id);
});

test('stampUpdate_ moves updated_at forward and leaves created_at alone', () => {
  const { ctx } = gasRuntime();
  const row = ctx.stampCreate_({});
  const { id, created_at: createdAt } = row;
  let previous = row.updated_at;
  for (let i = 0; i < 5; i++) {   // several writes inside one millisecond still move forward
    ctx.stampUpdate_(row);
    assert.ok(row.updated_at > previous, `${row.updated_at} > ${previous}`);
    assert.match(row.updated_at, ISO);
    previous = row.updated_at;
  }
  assert.deepEqual([row.id, row.created_at, row.deleted_at], [id, createdAt, '']);

  const old = { created_at: '2020-01-01T00:00:00.000Z', updated_at: '2020-01-01T00:00:00.000Z' };
  ctx.stampUpdate_(old);
  assert.ok(old.updated_at > '2026-01-01');
  assert.equal(old.created_at, '2020-01-01T00:00:00.000Z');
});

test('softDelete_ sets deleted_at and bumps updated_at; liveRows_ leaves the row out', () => {
  const { ctx } = gasRuntime();
  const keep = ctx.stampCreate_({ name: 'keep' });
  const gone = ctx.stampCreate_({ name: 'gone' });
  const before = gone.updated_at;
  ctx.softDelete_(gone);
  assert.match(gone.deleted_at, ISO);
  assert.equal(gone.deleted_at, gone.updated_at);
  assert.ok(gone.updated_at > before);
  assert.equal(gone.name, 'gone', 'the row itself is kept');
  assert.deepEqual(plain(ctx.liveRows_([keep, gone])).map(row => row.name), ['keep']);
  // A deleted_at cell read back from Sheets as a Date still counts as deleted.
  assert.deepEqual(plain(ctx.liveRows_([keep, { name: 'date', deleted_at: new Date() }, { name: 'blank', deleted_at: ' ' }])).map(row => row.name), ['keep', 'blank']);
});

test('checkFresh_ returns stale_write for an older, missing or different timestamp', () => {
  const { ctx } = gasRuntime();
  const row = ctx.stampCreate_({});
  const seen = row.updated_at;
  assert.equal(ctx.checkFresh_(row, seen), null);
  ctx.stampUpdate_(row);
  assert.deepEqual(plain(ctx.checkFresh_(row, seen)), { ok: false, error: 'stale_write' });
  assert.equal(ctx.checkFresh_(row, row.updated_at), null);
  assert.equal(ctx.checkFresh_({ updated_at: new Date(row.updated_at) }, row.updated_at), null, 'a Date cell compares as ISO text');
  for (const missing of [undefined, null, '', '2099-01-01T00:00:00.000Z']) {
    assert.equal(ctx.checkFresh_(row, missing).error, 'stale_write', String(missing));
  }
});

test('getOrCreateSheet on a new tab writes the id, the given columns and the three times', () => {
  const runtime = gasRuntime();
  const sheet = runtime.ctx.getOrCreateSheet('payees', ['payee_key', 'payee_value']);
  assert.equal(runtime.sheets.length, 1);
  assert.equal(sheet.getName(), 'payees');
  assert.deepEqual(plain(sheet.rows), [['id', 'payee_key', 'payee_value', ...SYNC.slice(1)]]);
  // A sync column already listed by the caller is not written twice.
  const own = runtime.ctx.getOrCreateSheet('own', ['id', 'name']);
  assert.deepEqual(plain(own.rows[0]), ['id', 'name', 'created_at', 'updated_at', 'deleted_at']);
  // Asking again changes nothing.
  runtime.ctx.getOrCreateSheet('payees', ['payee_key', 'payee_value']);
  assert.equal(runtime.sheets.length, 2);
  assert.deepEqual(plain(sheet.rows), [['id', 'payee_key', 'payee_value', ...SYNC.slice(1)]]);
});

test('getOrCreateSheet appends a missing column to an existing tab and leaves the data as it was', () => {
  const data = [
    ['payee_key', 'payee_value', ...SYNC],
    ['tesco', 'Tesco', 'id-1', '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z', ''],
    ['aldi', 'Aldi', 'id-2', '2026-01-03T00:00:00.000Z', '2026-01-03T00:00:00.000Z', '2026-01-04T00:00:00.000Z'],
  ];
  const runtime = gasRuntime({ sheets: [new Sheet('payees', data)] });
  const sheet = runtime.ctx.getOrCreateSheet('payees', ['payee_key', 'payee_value', 'default_subcategory_key']);
  assert.equal(runtime.sheets.length, 1);
  assert.deepEqual(sheet.rows[0], ['payee_key', 'payee_value', ...SYNC, 'default_subcategory_key']);
  assert.deepEqual(sheet.rows.slice(1).map(row => row.slice(0, 6)), data.slice(1));
  const rows = plain(runtime.ctx.sheetToObjects(sheet));
  assert.deepEqual(rows.map(row => [row._row, row.payee_key, row.id, row.default_subcategory_key]), [[2, 'tesco', 'id-1', ''], [3, 'aldi', 'id-2', '']]);
  assert.deepEqual(plain(runtime.ctx.liveRows_(runtime.ctx.sheetToObjects(sheet))).map(row => row.payee_key), ['tesco']);

  // A tab made before the sync columns existed gains them too.
  const legacy = new Sheet('legacy', [['name'], ['a']]);
  runtime.sheets.push(legacy);
  runtime.ctx.getOrCreateSheet('legacy', ['name']);
  assert.deepEqual(legacy.rows, [['name', ...SYNC], ['a']]);
});

test('rows are appended and rewritten by header name, whatever the column order', () => {
  const runtime = gasRuntime({ sheets: [new Sheet('payees', [['id', 'payee_value', 'updated_at', 'payee_key', 'created_at', 'deleted_at']])] });
  const { ctx } = runtime;
  const sheet = ctx.getOrCreateSheet('payees', ['payee_key', 'payee_value']);
  const row = ctx.appendObject_(sheet, ctx.stampCreate_({ payee_key: 'tesco', payee_value: 'Tesco' }));
  assert.equal(row._row, 2);
  assert.deepEqual(sheet.rows[1], [row.id, 'Tesco', row.updated_at, 'tesco', row.created_at, '']);
  const stored = ctx.sheetToObjects(sheet)[0];
  stored.payee_value = 'Tesco Extra';
  ctx.writeObject_(sheet, ctx.stampUpdate_(stored));
  assert.equal(sheet.rows.length, 2);
  assert.deepEqual(sheet.rows[1], [row.id, 'Tesco Extra', stored.updated_at, 'tesco', row.created_at, '']);
});

test('cachedView_ returns the cached value on the second call and recomputes after bumpDataVersion_', () => {
  const runtime = gasRuntime();
  const { ctx } = runtime;
  let computed = 0;
  const view = () => ({ n: ++computed });
  assert.deepEqual(plain(ctx.cachedView_('home', view)), { n: 1 });
  assert.deepEqual(plain(ctx.cachedView_('home', view)), { n: 1 });
  assert.equal(computed, 1);
  assert.deepEqual(plain(ctx.cachedView_('accounts', view)), { n: 2 }, 'another key is another entry');
  assert.equal(ctx.bumpDataVersion_(), 1);
  assert.equal(runtime.props.store.get('DATA_VERSION'), '1');
  assert.deepEqual(plain(ctx.cachedView_('home', view)), { n: 3 });
  assert.deepEqual(plain(ctx.cachedView_('home', view)), { n: 3 });
  assert.equal(runtime.get({ action: 'ping' }).data.data_version, 1);
});

test('cachedView_ still answers when the cache is unavailable or the value is too large', () => {
  const broken = gasRuntime({ signedIn: false, globals: { CacheService: { getScriptCache: () => { throw new Error('cache down'); } } } });
  assert.deepEqual(plain(broken.ctx.cachedView_('home', () => ({ n: 1 }))), { n: 1 });
  const runtime = gasRuntime();
  let computed = 0;
  const big = () => { computed++; return { text: 'x'.repeat(200000) }; };
  runtime.ctx.cachedView_('big', big);
  runtime.ctx.cachedView_('big', big);
  assert.equal(computed, 2, 'a value over the cache limit is computed each time');
  assert.equal(runtime.cache.puts.filter(put => put.key.startsWith('lg:v')).length, 0);
});
