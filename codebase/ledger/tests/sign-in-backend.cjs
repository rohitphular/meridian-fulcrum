// Task 02 sign-in: PIN + TOTP, sessions, lock-out, sign-in pause, audit log.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { test } = require('node:test');
const { Sheet, gasRuntime } = require('./support/gas-runtime.cjs');

const PIN = '482915';                               // test values only
const SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';  // RFC 6238 test key "12345678901234567890"
const IP = '203.0.113.7';
const AUDIT = ['ip', 'city', 'country', 'user_agent', 'first_seen', 'last_seen', 'total_attempts', 'success_count', 'failure_count', 'last_failed_at', 'is_locked', 'locked_at'];
const T0 = Date.UTC(2026, 11, 21, 12, 0, 10);

function app({ properties, sheets = [], signedIn = false } = {}) {
  const clock = { now: T0 };
  const runtime = gasRuntime({
    clock, signedIn, sheets,
    properties: properties ?? { MERIDIAN_FULCRUM_PIN: PIN, MERIDIAN_FULCRUM_SECRET: SECRET, TOTP_ENABLED: 'true' },
  });
  runtime.clock = clock;
  runtime.code = (windows = 0) => runtime.ctx.generateTotp(runtime.ctx.base32Decode(SECRET), Math.floor(clock.now / 30000) + windows);
  runtime.verify = (fields = {}) => runtime.anon.post({ action: 'verify', pin: PIN, totp: runtime.code(), ip: IP, city: 'Leeds', country: 'United Kingdom', ua: 'test-agent', ...fields });
  runtime.audit = () => runtime.sheets.find(sheet => sheet.name === 'audit_access');
  runtime.auditRow = ip => { const row = runtime.audit().rows.find(r => r[0] === ip); return row ? Object.fromEntries(AUDIT.map((name, i) => [name, row[i]])) : null; };
  return runtime;
}

test('TOTP matches the RFC 6238 test vectors', () => {
  const { ctx } = app();
  const key = ctx.base32Decode(SECRET);
  assert.equal(Buffer.from(key).toString(), '12345678901234567890');
  assert.equal(ctx.generateTotp(key, Math.floor(59 / 30)), '287082');
  assert.equal(ctx.generateTotp(key, Math.floor(1111111109 / 30)), '081804');
  assert.equal(ctx.generateTotp(key, Math.floor(20000000000 / 30)), '353130');
});

test('every action without a session is refused with auth and no handler runs', () => {
  const runtime = app();
  let ran = 0;
  vm.runInContext('function getActions_() { return { ping: spy }; } function postActions_() { return { save: spy }; }', runtime.ctx);
  runtime.ctx.spy = () => { ran++; return { ok: true }; };
  for (const token of [undefined, '', 'nope', '0'.repeat(72), PIN, { $ne: 1 }]) {
    assert.equal(runtime.anon.get({ action: 'ping', token }).error, 'auth');
    assert.equal(runtime.anon.post({ action: 'save', token }).error, 'auth');
    assert.equal(runtime.anon.post({ action: 'sign_out', token }).error, 'auth');
  }
  assert.equal(runtime.anon.get({ action: 'ping', pin: PIN }).error, 'auth', 'the PIN alone opens nothing');
  assert.equal(runtime.anon.get({ action: 'nope' }).error, 'auth', 'unknown actions are not revealed before sign-in');
  assert.equal(ran, 0);
  assert.equal(runtime.lock.attempts, 0);
  assert.equal(runtime.ctx.dataVersion_(), 0);
});

test('ping needs a session; verify returns one that works', () => {
  const runtime = app();
  assert.equal(runtime.anon.get({ action: 'ping' }).error, 'auth');
  const signedIn = runtime.verify();
  assert.equal(signedIn.ok, true);
  assert.match(signedIn.data.token, /^[0-9a-f-]{72}$/);
  assert.equal(signedIn.data.expires_at, new Date(T0 + 6 * 3600 * 1000).toISOString());
  const ping = runtime.anon.get({ action: 'ping', token: signedIn.data.token, ip: IP });
  assert.equal(ping.ok, true);
  assert.equal(ping.data.totp_enabled, true);
  assert.notEqual(runtime.verify().data.token, signedIn.data.token, 'each sign-in is its own session');
  assert.equal(runtime.ctx.dataVersion_(), 0, 'signing in does not invalidate views');
});

test('a wrong PIN and a wrong code are answered alike: the same code and the same sentence', () => {
  const runtime = app();
  for (const pin of ['000000', '', undefined, PIN + '0', PIN.slice(0, 5), ' ' + PIN]) { runtime.cache.store.clear(); assert.equal(runtime.verify({ pin, ip: 'unknown' }).error, 'auth', String(pin)); }
  runtime.cache.store.clear();
  const wrong = runtime.code() === '000000' ? '000001' : '000000';
  for (const totp of [wrong, '', undefined, '12345', '1234567', 'abcdef']) { runtime.cache.store.clear(); assert.equal(runtime.verify({ totp, ip: 'unknown' }).error, 'auth', String(totp)); }
  runtime.cache.store.clear();
  // Neither the code nor the sentence says which of the two was wrong.
  const badCode = runtime.verify({ totp: wrong, ip: 'unknown' }), badPin = runtime.verify({ pin: 'x', ip: 'unknown' }), both = runtime.verify({ pin: 'x', totp: wrong, ip: 'unknown' });
  assert.deepEqual(badCode, badPin);
  assert.deepEqual(both, badPin);
  assert.deepEqual(badPin, { ok: false, error: 'auth', message: 'The PIN or the code is not right. Try both again; a code lasts 30 seconds.' });
  assert.equal(runtime.ctx.errorMessage_('totp_invalid'), 'Totp invalid.', 'the old code has no sentence of its own any more');
  assert.match(runtime.anon.get({ action: 'ping' }).message, /no longer signed in/);
});

test('a code from the previous or next 30-second window is accepted; two windows old is not', () => {
  const runtime = app();
  assert.equal(runtime.verify({ totp: runtime.code(-1) }).ok, true);
  assert.equal(runtime.verify({ totp: runtime.code(1) }).ok, true);
  assert.equal(runtime.verify({ totp: runtime.code(-2), ip: 'unknown' }).error, 'auth');
  assert.equal(runtime.verify({ totp: runtime.code(2), ip: 'unknown' }).error, 'auth');
  const old = runtime.code();
  runtime.clock.now += 61000;
  assert.equal(runtime.verify({ totp: old, ip: 'unknown' }).error, 'auth', 'a code expires');
});

test('the third consecutive failure locks the address, and correct values are then still refused', () => {
  const runtime = app();
  assert.equal(runtime.verify({ pin: 'x' }).error, 'auth');
  assert.equal(runtime.verify({ pin: 'x' }).error, 'auth');
  assert.equal(runtime.auditRow(IP).is_locked, false);
  assert.equal(runtime.verify({ pin: 'x' }).error, 'auth');
  const row = runtime.auditRow(IP);
  assert.deepEqual([row.failure_count, row.is_locked, row.total_attempts, row.success_count], [3, true, 3, 0]);
  assert.equal(row.locked_at, new Date(T0).toISOString());
  runtime.cache.store.clear();                         // the sign-in pause is a separate guard
  const locked = runtime.verify();
  assert.equal(locked.error, 'locked');
  assert.match(locked.message, /sheet/);
  assert.equal(runtime.auditRow(IP).total_attempts, 3, 'a locked attempt is refused before anything is checked or written');
  // Clearing the lock by hand in the sheet lets sign-in work again.
  runtime.audit().rows.find(r => r[0] === IP)[10] = false;
  assert.equal(runtime.verify().ok, true);
  assert.equal(runtime.auditRow(IP).failure_count, 0);
});

test('failures only lock when consecutive: a good sign-in resets the count', () => {
  const runtime = app();
  for (let round = 0; round < 3; round++) {
    assert.equal(runtime.verify({ pin: 'x' }).error, 'auth');
    assert.equal(runtime.verify({ totp: 'x' }).error, 'auth');
    assert.equal(runtime.verify().ok, true);
    runtime.cache.store.delete('lg:verify_failures');
  }
  const row = runtime.auditRow(IP);
  assert.deepEqual([row.is_locked, row.failure_count, row.success_count, row.total_attempts], [false, 0, 3, 9]);
});

test('a locked address is refused before its session or PIN is looked at', () => {
  const runtime = app();
  const { token } = runtime.verify().data;
  assert.equal(runtime.anon.get({ action: 'ping', token, ip: IP }).ok, true);
  runtime.audit().rows.find(r => r[0] === IP)[10] = true;
  assert.equal(runtime.anon.get({ action: 'ping', token, ip: IP }).error, 'locked');
  assert.equal(runtime.anon.post({ action: 'sign_out', token, ip: IP }).error, 'locked');
  assert.equal(runtime.verify().error, 'locked');
  // The order holds when nothing is configured too.
  const bare = app({ properties: {}, sheets: [new Sheet('audit_access', [AUDIT, [IP, '', '', '', '', '', 3, 0, 3, '', true, '']])] });
  assert.equal(bare.verify().error, 'locked');
});

test('five wrong sign-ins from anywhere pause sign-in for 15 minutes, whatever address is claimed', () => {
  const runtime = app();
  const session = runtime.verify().data.token;
  for (let i = 0; i < 5; i++) assert.equal(runtime.verify({ pin: 'x', ip: `198.51.100.${i}` }).error, 'auth');
  for (const ip of ['198.51.100.99', 'unknown', undefined, IP]) {
    const paused = runtime.verify({ ip });
    assert.equal(paused.error, 'too_many_attempts', String(ip));
    assert.match(paused.message, /15 minutes/);
  }
  assert.equal(runtime.cache.puts.filter(put => put.key === 'lg:verify_failures').every(put => put.ttl === 900), true);
  assert.equal(runtime.anon.get({ action: 'ping', token: session, ip: IP }).ok, true, 'an existing session keeps working');
  runtime.cache.store.delete('lg:verify_failures');    // what the cache does after 15 minutes
  assert.equal(runtime.verify().ok, true);
});

test('missing Script Properties answer not_setup and never let anyone in', () => {
  for (const properties of [{}, { MERIDIAN_FULCRUM_PIN: '  ' }, { MERIDIAN_FULCRUM_PIN: PIN, TOTP_ENABLED: 'true' }, { MERIDIAN_FULCRUM_SECRET: SECRET, TOTP_ENABLED: 'true' }]) {
    const runtime = app({ properties });
    for (const pin of [PIN, '', undefined, 'null']) assert.equal(runtime.verify({ pin }).error, 'not_setup', JSON.stringify(properties));
    assert.equal(runtime.ctx.checkPin(undefined), false);
  }
  // TOTP switched off on the server: any code passes, the PIN is still required.
  const off = app({ properties: { MERIDIAN_FULCRUM_PIN: PIN } });
  assert.equal(off.verify({ totp: '000000' }).ok, true);
  assert.equal(off.verify({ pin: 'x', totp: '000000' }).error, 'auth');
  assert.equal(off.anon.get({ action: 'ping', token: off.verify().data.token }).data.totp_enabled, false);
});

test('a session ends after six hours and when it is signed out', () => {
  const runtime = app();
  const first = runtime.verify().data.token;
  const second = runtime.verify().data.token;
  assert.equal(runtime.cache.puts.filter(put => put.key.startsWith('lg:session:')).every(put => put.ttl === 21600), true);
  assert.deepEqual(runtime.anon.post({ action: 'sign_out', token: first }), { ok: true });
  assert.equal(runtime.anon.get({ action: 'ping', token: first }).error, 'auth');
  assert.equal(runtime.anon.get({ action: 'ping', token: second }).ok, true, 'signing out ends only that session');
  runtime.clock.now += 6 * 3600 * 1000 - 1000;
  assert.equal(runtime.anon.get({ action: 'ping', token: second }).ok, true);
  runtime.clock.now += 1000;
  assert.equal(runtime.anon.get({ action: 'ping', token: second }).error, 'auth');
  assert.equal(runtime.ctx.dataVersion_(), 0);
});

test('each sign-in attempt is recorded on one audit row per address, with no secret in any cell or log line', () => {
  const runtime = app();
  runtime.verify({ pin: 'wrongpin77' });
  const badCode = runtime.code() === '111111' ? '222222' : '111111';
  runtime.verify({ totp: badCode });
  const goodCode = runtime.code();
  const { token } = runtime.verify().data;
  runtime.verify({ ip: '198.51.100.20', ua: 'other' });
  const sheet = runtime.audit();
  assert.deepEqual(Array.from(sheet.rows[0]), AUDIT, 'a log: no sync columns');
  assert.equal(sheet.rows.length, 3, 'header + one row per address');
  const row = runtime.auditRow(IP);
  assert.deepEqual([row.ip, row.city, row.country, row.user_agent, row.total_attempts, row.success_count, row.failure_count, row.is_locked],
    [IP, 'Leeds', 'United Kingdom', 'test-agent', 3, 1, 0, false]);
  assert.equal(row.first_seen, new Date(T0).toISOString());
  runtime.anon.get({ action: 'ping', token, ip: IP });
  assert.equal(runtime.auditRow(IP).total_attempts, 3, 'ordinary calls are not sign-in attempts');
  const everything = JSON.stringify(sheet.rows) + JSON.stringify(runtime.logs) + JSON.stringify([...runtime.props.store.keys()]);
  for (const secret of [PIN, SECRET, 'wrongpin77', badCode, goodCode, token]) assert.equal(everything.includes(secret), false, 'leaked: ' + secret.slice(0, 3));
  // An address the browser could not work out is not written to the log.
  runtime.verify({ ip: undefined });
  assert.equal(sheet.rows.length, 3);
});

test('audit fields sent by the browser are cut to a sane length', () => {
  const { ctx } = app();
  const meta = JSON.parse(JSON.stringify(ctx.extractMeta({ ip: ' ' + 'x'.repeat(500), city: 'y'.repeat(500), country: null, ua: 'z'.repeat(5000) })));
  assert.deepEqual([meta.ip.length, meta.city.length, meta.country, meta.ua.length], [63, 80, '', 300]);
  assert.equal(ctx.extractMeta(null).ip, 'unknown');
  assert.equal(ctx.extractMeta({ ip: '   ' }).ip, 'unknown');
});

test('the PIN and secret are also read from their old Script Property names', () => {
  const old = app({ properties: { PIN_SECRET: PIN, TOTP_SECRET: SECRET, TOTP_ENABLED: 'true' } });
  assert.equal(old.verify().ok, true);
  assert.equal(old.verify({ pin: 'x', ip: 'unknown' }).error, 'auth');
  assert.equal(old.verify({ totp: old.code(5), ip: 'unknown' }).error, 'auth');
  // The current name wins when both are set.
  const both = app({ properties: { MERIDIAN_FULCRUM_PIN: PIN, PIN_SECRET: '999999', MERIDIAN_FULCRUM_SECRET: SECRET, TOTP_SECRET: 'JBSWY3DPEHPK3PXP', TOTP_ENABLED: 'true' } });
  assert.equal(both.verify().ok, true);
  assert.equal(both.verify({ pin: '999999', ip: 'unknown' }).error, 'auth');
});
