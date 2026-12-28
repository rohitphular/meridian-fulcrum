// Version 0.51, browser side: what review round 4 broke on purpose. The app
// opens when the browser blocks its storage; a device whose clock is hours
// out can sign in; a change whose answer was lost says so instead of "could
// not be reached"; an entry that waits while the device is online is tried
// again by itself; a file saved as UTF-16 is read as what it is.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { stubDom } = require('./support/stub-dom.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));

function storage() {
  const values = new Map();
  return { values, getItem: key => (values.has(key) ? values.get(key) : null), setItem(key, value) { values.set(key, String(value)); }, removeItem(key) { values.delete(key); } };
}
const local = storage();
Object.defineProperty(globalThis, 'localStorage', { value: local, configurable: true });
Object.defineProperty(globalThis, 'sessionStorage', { value: storage(), configurable: true });
const online = value => Object.defineProperty(globalThis, 'navigator', { value: { onLine: value, userAgent: 'test' }, configurable: true });

test('storage the browser blocks is no storage, never an error: the store and the session work without it', async () => {
  const { storageOf, createStore } = await load('_shared/utils.js');
  Object.defineProperty(globalThis, 'blockedStorage', { get() { throw new Error('SecurityError'); }, configurable: true });
  assert.equal(storageOf('blockedStorage'), null);
  assert.equal(storageOf('noSuchStorage'), null);
  assert.equal(storageOf('localStorage'), local);
  const store = createStore('lg', null);
  store.set('theme', 'dark');
  store.remove('theme');
  assert.equal(store.get('theme'), null);
  // Nothing in the app names either storage outright any more: one guarded place hands them out.
  assert.match(read('app/core/utils.js'), /export const store = createStore\('lg', storageOf\('localStorage'\)\);/);
  assert.match(read('_shared/auth.js'), /storage = storageOf\('sessionStorage'\)/);
  for (const file of ['app/core/utils.js', '_shared/auth.js', '_shared/utils.js']) assert.doesNotMatch(read(file).split('\n').filter(line => !/^\s*\/\//.test(line)).join('\n'), /globalThis\.(localStorage|sessionStorage)/, file);
});

async function gate({ storage: held, clock }) {
  const dom = stubDom();
  globalThis.document = dom.document;
  const { createAuthModule } = await load('_shared/auth.js');
  const told = [];
  let answer = null;
  const auth = createAuthModule({ sessionKey: 'lg_session', storage: held, now: () => clock.now, onSession: session => told.push(session), verifyFn: async () => answer,
    signOutFn: async () => ({ ok: true, data: {} }), metaFn: async () => ({ ip: 'unknown' }), reloadEvent: 'lg:reload', lockEvent: 'lg:lock' });
  const el = id => dom.document.getElementById(id);
  const signIn = async data => { answer = { ok: true, data }; el('pinInput').value = '1234'; el('totpInput').value = '123456'; el('pinOverlay').classList.remove('hidden'); await auth.submitPin(); };
  return { auth, el, told, signIn };
}

test('a session lasts as long as the server says, on this device’s own clock: one that is hours fast or slow still signs in', async () => {
  const server = Date.parse('2026-12-15T10:00:00Z');
  for (const skew of [7 * 3600000, 26 * 3600000, -26 * 3600000, 0]) {
    const clock = { now: server + skew };
    const held = storage();
    const g = await gate({ storage: held, clock });
    await g.signIn({ token: 'tok', expires_at: new Date(server + 6 * 3600000).toISOString(), ttl_seconds: 6 * 3600 });
    assert.equal(g.el('pinOverlay').classList.contains('hidden'), true, String(skew));
    const session = g.auth.readSession();
    assert.equal(session.token, 'tok');
    assert.equal(Date.parse(session.expires_at), clock.now + 6 * 3600000, 'six hours from now on this clock');
    // It still runs out: six hours later on the same clock it is gone.
    clock.now += 6 * 3600000;
    assert.equal(g.auth.readSession(), null);
    g.auth.lock();
  }
  // A server that does not say how long: its own time is used, as before.
  const clock = { now: server };
  const g = await gate({ storage: storage(), clock });
  await g.signIn({ token: 'tok', expires_at: new Date(server + 5000).toISOString() });
  assert.equal(g.auth.readSession().expires_at, new Date(server + 5000).toISOString());
  g.auth.lock();
  for (const bad of [0, -5, 'soon', null, Infinity]) {
    await g.signIn({ token: 'tok', expires_at: new Date(server + 5000).toISOString(), ttl_seconds: bad });
    assert.equal(g.auth.readSession().expires_at, new Date(server + 5000).toISOString(), String(bad));
    g.auth.lock();
  }
});

test('with storage blocked the session is held for the page: coming back to the front does not lock, Lock does', async () => {
  const clock = { now: 1000 };
  const blocked = { getItem() { throw new Error('SecurityError'); }, setItem() { throw new Error('SecurityError'); }, removeItem() { throw new Error('SecurityError'); } };
  for (const held of [blocked, null]) {
    const g = await gate({ storage: held, clock });
    await g.signIn({ token: 'tok', expires_at: new Date(999999).toISOString(), ttl_seconds: 60 });
    assert.equal(g.auth.readSession().token, 'tok');
    g.auth.checkSession();
    assert.equal(g.el('pinOverlay').classList.contains('hidden'), true, 'still signed in');
    g.auth.lock('Locked.');
    assert.equal(g.auth.readSession(), null);
    assert.equal(g.el('pinOverlay').classList.contains('hidden'), false);
    assert.equal(g.told.at(-1), null);
  }
});

test('a change whose answer was lost says that nobody can tell, not that the server was not reached', async () => {
  const { MESSAGES, lostChange } = await load('app/core/api-words.js');
  const lost = 'The server did not answer, so the app cannot tell whether this was saved. Look for it before you try again.';
  for (const error of ['connection_error', 'request_timeout', 'invalid_response']) assert.deepEqual(lostChange({ ok: false, error, message: MESSAGES[error] }), { ok: false, error, message: lost });
  // Everything else is said as it was: offline never left the device, stopping the wait has its own sentence, and the server's own answers are the server's.
  for (const response of [{ ok: false, error: 'offline', message: MESSAGES.offline }, { ok: false, error: 'request_cancelled', message: MESSAGES.request_cancelled }, { ok: false, error: 'amount_invalid', message: 'Enter an amount.' }, { ok: true, data: {} }]) assert.equal(lostChange(response), response);
  const api = read('app/core/api.js');
  assert.match(api, /return own \? lostChange\(response\) : response;/);
  assert.match(api, /const UNREACHED = \['offline', 'connection_error', 'request_timeout', 'invalid_response'\];/);
  assert.ok(api.split('\n').length <= 500, 'api.js stays within its 500 lines');
  assert.ok(read('app/sections/transactions.js').split('\n').length <= 501);
});

test('the words for an entry kept while online, and for a screen the server could not refresh, do not say the device is offline', async () => {
  const { WORDS, keptText, noticeText } = await load('app/core/offline.js');
  assert.equal(keptText(false), 'Saved on this device. It will be sent when you are back online.');
  assert.equal(keptText(true), 'Saved on this device: the server did not answer. It is sent again by itself in a moment, and is never saved twice.');
  const at = new Date(2026, 11, 23, 9, 5).getTime();
  assert.equal(noticeText(at, true), 'Showing what was loaded at 09:05. The server could not be reached just now.');
  assert.doesNotMatch(noticeText(at, true) + keptText(true), /offline|back online/);
  assert.equal(WORDS.list_hint, 'Saved on this device only. Each is sent when the server can be reached and you are signed in.');
  assert.match(read('app/sections/add.js'), /a\.flash = \{ text: keptText\(\), warn: '', waiting: true \};/);
});

test('the outbox lists and sends only new transactions: an entry that names another action is not the app’s', async () => {
  const { waiting } = await load('app/core/outbox.js');
  const good = { body: { action: 'create_transaction', request_id: 'a' }, refused: '' };
  local.values.set('lg_outbox', JSON.stringify([good, { body: { action: 'delete_transaction', id: 'x', request_id: 'b' }, refused: '' }, { body: { request_id: 'c' }, refused: '' }]));
  assert.deepEqual(waiting(), [good]);
  local.values.delete('lg_outbox');
});

test('an entry that waits while the device is online is tried again by itself: later each time, never twice at once, and not while locked, offline or refused', async () => {
  const { retrySoon, RETRY_MS, RETRY_MAX_MS } = await load('app/core/outbox.js');
  const { state } = await load('app/core/state.js');
  const booked = [];
  const later = (fn, ms) => { booked.push({ fn, ms }); return booked.length; };
  let sends = 0;
  const send = async () => { sends++; };
  const put = list => (list.length === 0 ? local.values.delete('lg_outbox') : local.values.set('lg_outbox', JSON.stringify(list)));
  const entry = (id, refused = '') => ({ body: { action: 'create_transaction', request_id: id }, refused });
  state.locked = false;
  online(true);

  put([]);
  assert.equal(retrySoon(send, later), false, 'nothing waits');
  put([entry('a', 'The server said no.')]);
  assert.equal(retrySoon(send, later), false, 'a refused entry is the user’s to send or discard');
  put([entry('a')]);
  online(false);
  assert.equal(retrySoon(send, later), false, 'offline: the online event sends it');
  online(true);
  state.locked = true;
  assert.equal(retrySoon(send, later), false, 'locked: signing in sends it');
  state.locked = false;
  assert.equal(booked.length, 0);

  assert.equal(retrySoon(send, later), true);
  assert.equal(retrySoon(send, later), false, 'one try is booked, not two');
  assert.deepEqual(booked.map(b => b.ms), [RETRY_MS]);
  // The try fails (the entry still waits): the next is booked, twice as far off, up to the cap.
  for (let n = 1; n < 8; n++) await booked[n - 1].fn();
  assert.equal(sends, 7);
  assert.deepEqual(booked.map(b => b.ms), [1, 2, 4, 8, 16, 20, 20, 20].map(times => Math.min(RETRY_MS * times, RETRY_MAX_MS)));
  // Locked when its time comes: nothing is sent and nothing more is booked.
  state.locked = true;
  await booked.at(-1).fn();
  assert.equal(sends, 7);
  assert.equal(booked.length, 8);
  // Sent at last: the next entry starts from the short wait again.
  state.locked = false;
  put([]);
  assert.equal(retrySoon(send, later), false);
  put([entry('b')]);
  assert.equal(retrySoon(send, later), true);
  assert.equal(booked.at(-1).ms, RETRY_MS);
  put([]);
  await booked.at(-1).fn();
  assert.equal(booked.length, 9, 'nothing waits: no further try');
  const main = read('app/main.js');
  assert.match(main, /document\.addEventListener\('lg:outbox', \(\) => retrySoon\(sendOutbox\)\);\n\s+retrySoon\(sendOutbox\);/);
});

test('a file is read by its bytes: UTF-16 with its mark as UTF-16, everything else as UTF-8', async () => {
  globalThis.document = stubDom().document;
  const { fileText } = await load('app/sections/import.js');
  const text = 'Date,Description,Amount\n01/12/2026,Café £3,-3.50\n';
  const le = new Uint8Array(2 + text.length * 2), be = new Uint8Array(2 + text.length * 2);
  le.set([0xff, 0xfe]); be.set([0xfe, 0xff]);
  [...text].forEach((letter, i) => { const code = letter.charCodeAt(0); le.set([code & 255, code >> 8], 2 + i * 2); be.set([code >> 8, code & 255], 2 + i * 2); });
  assert.equal(fileText(le.buffer), text);
  assert.equal(fileText(be.buffer), text);
  assert.equal(fileText(new TextEncoder().encode(text).buffer), text);
  assert.equal(fileText(new TextEncoder().encode('\ufeff' + text).buffer), text, 'a UTF-8 mark is dropped by the decoder');
  assert.equal(fileText(new ArrayBuffer(0)), '');
  assert.equal(fileText('already text'), 'already text');
  assert.equal(fileText(null), '');
  assert.match(read('app/sections/import.js'), /if \(typeof reader\.readAsArrayBuffer === 'function'\) reader\.readAsArrayBuffer\(file\);/);
});

test('Lock now is in Settings whatever the server says; an edit whose answer was lost explains a stale answer; an open app looks for a new version when it comes back', () => {
  const settings = read('app/sections/settings.js');
  // Since 0.53 it is on the Security section, drawn from nothing that has to be asked for, and beside Try again when the settings themselves could not be read.
  assert.match(settings, /if \(s\.status === 'failed'\) return head \+ `<div id="setRoot">\$\{card\('', message\('err', s\.message\) \+ `<div class="ctl">\$\{button\('Try again', \{ id: 'settingsRetry', iconName: 'sync', variant: 'primary' \}\)\}\$\{button\('Lock now', \{ id: 'lockNow', iconName: 'lock' \}\)\}<\/div>`\)\}<\/div>`;/);
  const security = read('app/sections/settings-cards.js').split('export function securityCard(s)')[1].split('\n}')[0];
  assert.ok(security.includes("button(_word(w, 'lock_label', 'Lock now'), { id: 'lockNow', iconName: 'lock' })"));
  assert.equal(/state\.connection|c\.status/.test(security), false);
  const add = read('app/sections/add.js');
  const save = add.split('async function _saveEdit(body)')[1].split('\n}')[0];
  assert.match(save, /if \(LOST_ANSWERS\.includes\(response\.error\)\) e\.lost = true;/);
  assert.match(save, /if \(response\.error === 'stale_write' && e\.lost === true\) \{ a\.error = WORDS\.edit_lost; e\.lost = false; \}/);
  const page = read('app/index.html');
  assert.match(page, /look\(\);\n\s+document\.addEventListener\('visibilitychange', function \(\) \{ if \(document\.visibilityState === 'visible'\) look\(\); \}\);/);
  assert.match(page, /if \(told\) return;/);
  assert.ok(page.includes("'core/api-words.js'"));
});
