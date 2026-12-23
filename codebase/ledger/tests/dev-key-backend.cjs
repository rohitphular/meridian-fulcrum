// Version 0.28, server side: the developer's key reads, and only reads,
// without a session; it is off unless the owner has set it.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const KEY = 'stand-in-dev-key-0123456789abcdef0123456789abcdef';
const NOON = Date.parse('2026-12-21T12:00:00Z');
const world = (properties = {}) => gasRuntime({ clock: { now: NOON }, properties });
const cells = runtime => JSON.stringify(runtime.sheets.filter(sheet => sheet.name !== 'audit_access').map(sheet => [sheet.name, sheet.rows]));
const read = (runtime, fields) => runtime.anon.post({ action: 'dev_read', ip: '203.0.113.9', ...fields });

test('off unless the property is set, and long enough', () => {
  for (const properties of [{}, { LEDGER_DEV_KEY: '' }, { LEDGER_DEV_KEY: 'short-key' }]) {
    const runtime = world(properties);
    const answer = read(runtime, { dev_key: properties.LEDGER_DEV_KEY ?? '', read: 'ping' });
    assert.deepEqual([answer.ok, answer.error], [false, 'dev_key_off']);
    assert.match(answer.message, /LEDGER_DEV_KEY/);
  }
  // The answer says why, by name and length, never by value.
  const why = properties => read(world(properties), { dev_key: '', read: 'ping' }).message;
  assert.match(why({}), /no Script Properties at all/);
  assert.match(why({ PIN: 'x' }), /1 other Script Properties, and none has that name/);
  assert.match(why({ 'ledger_dev_key ': KEY }), /almost that name/);
  assert.match(why({ LEDGER_DEV_KEY: 'short-key' }), /has 9 characters; it needs 32 or more/);
  assert.equal(why({ LEDGER_DEV_KEY: 'short-key' }).includes('short-key'), false);
});

test('the right key reads what a signed-in GET reads', () => {
  const runtime = world({ LEDGER_DEV_KEY: KEY });
  runtime.post({ action: 'seed_lookups' });
  assert.equal(read(runtime, { dev_key: KEY, read: 'ping' }).data.version, runtime.get({ action: 'ping' }).data.version);
  const mine = read(runtime, { dev_key: KEY, read: 'view_categories', params: {} });
  assert.equal(mine.ok, true, JSON.stringify(mine));
  assert.deepEqual(mine.data, runtime.get({ action: 'view_categories' }).data);
});

test('a wrong, missing or odd key is refused as auth and counts as a failed sign-in', () => {
  const runtime = world({ LEDGER_DEV_KEY: KEY });
  [undefined, '', KEY.slice(0, -1), KEY + 'x', KEY.toUpperCase(), 7, null, [KEY], { KEY }].forEach((dev_key, i) => {
    assert.equal(read(runtime, { dev_key, read: 'ping', ip: '198.51.100.' + i }).error, 'auth', JSON.stringify(dev_key));
  });
  // Enough wrong keys lock the address, and then even the right key is refused.
  for (let i = 0; i < 20; i++) read(runtime, { dev_key: 'wrong', read: 'ping' });
  assert.equal(read(runtime, { dev_key: KEY, read: 'ping' }).error, 'locked');
});

test('it never writes: no POST action can be reached through it', () => {
  const runtime = world({ LEDGER_DEV_KEY: KEY, LEDGER_JOB_SECRET: 'stand-in-job-secret-0123456789abcdef' });
  runtime.post({ action: 'seed_lookups' });
  const before = cells(runtime);
  for (const name of Object.keys(runtime.ctx.postActions_()).concat(['verify', 'sign_out', 'dev_read', 'constructor', 'toString', '', 7, null])) {
    assert.equal(read(runtime, { dev_key: KEY, read: name, params: {} }).error, 'unknown_action', String(name));
  }
  // The key is not a session: the ordinary doors stay shut.
  assert.equal(runtime.anon.post({ action: 'create_payee', name: 'X', dev_key: KEY, token: KEY }).error, 'auth');
  assert.equal(runtime.anon.get({ action: 'view_home', dev_key: KEY, token: KEY }).error, 'auth');
  assert.equal(cells(runtime), before);
});

test('params must be an object of text, and the key is never logged', () => {
  const runtime = world({ LEDGER_DEV_KEY: KEY });
  for (const params of [null, [], 'x', 7, { month: 7 }, { month: null }, { a: {} }]) {
    assert.equal(read(runtime, { dev_key: KEY, read: 'ping', params }).error, 'invalid_request', JSON.stringify(params));
  }
  read(runtime, { dev_key: KEY, read: 'ping' });
  read(runtime, { dev_key: KEY + 'x', read: 'ping' });
  assert.equal(JSON.stringify(runtime.logs).includes(KEY), false);
  const router = fs.readFileSync(path.join(__dirname, '..', 'api', 'app-router.gs'), 'utf8');
  const body = router.split('function devRead_')[1].split('\nfunction ')[0];
  assert.ok(body.indexOf('checkLocked(meta.ip)') < body.indexOf('DEV_KEY_PROPERTY'));   // the lock is looked at first
  assert.equal(/console\.[a-z]+\([^)]*(body\.dev_key|stored)/.test(body), false);
});
