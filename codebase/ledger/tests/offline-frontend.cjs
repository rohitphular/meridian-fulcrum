// Version 0.30, browser side: the app with no connection. The worker keeps
// the app's own files and nothing else; a screen seen before is drawn at once
// from the last answer, which lives in memory only; a new transaction that
// could not be sent waits on the device and is sent once, in order, later.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const { stubDom } = require('./support/stub-dom.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const { sectionFiles, sectionSource } = require('./support/section-source.cjs');
const load = file => import(path.join(ROOT, file));
const settle = async (turns = 12) => { for (let n = 0; n < turns; n++) await new Promise(resolve => setImmediate(resolve)); };

// The device's storage, with everything written to it on record. In place
// before any module is loaded: core/utils.js takes localStorage when it is.
function storage() {
  const values = new Map();
  const writes = [];
  return {
    values, writes,
    getItem: key => (values.has(key) ? values.get(key) : null),
    setItem(key, value) { writes.push([key, String(value)]); values.set(key, String(value)); },
    removeItem(key) { values.delete(key); },
  };
}
const local = storage();
const session = storage();
Object.defineProperty(globalThis, 'localStorage', { value: local, configurable: true });
Object.defineProperty(globalThis, 'sessionStorage', { value: session, configurable: true });

// ── The worker ────────────────────────────────────────────────────────────────

const PAGES = 'https://example.github.io/meridian-fulcrum/codebase/ledger/app/';

// sw.js run as a worker would run it, at `scope`, with a Cache Storage and a
// network that are plain maps. `net` maps an address to 'down' (the request
// fails), 'slow' (it never answers), a status number, or nothing (200).
function worker(scope = PAGES) {
  const stores = new Map();
  const net = new Map();
  const fetched = [];
  const timers = [];
  const listeners = {};
  const key = request => (typeof request === 'string' ? request : request.url);
  const caches = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return { match: async request => store.get(key(request)), put: async (request, response) => { store.set(key(request), response); } };
    },
    keys: async () => [...stores.keys()],
    delete: async name => stores.delete(name),
  };
  const response = (url, status = 200) => ({ ok: status >= 200 && status < 300, status, url, from: 'network', clone() { return { ...this, from: 'kept' }; } });
  const fetch = request => {
    const url = key(request);
    fetched.push(url);
    const how = net.get(url);
    if (how === 'down') return Promise.reject(new TypeError('Failed to fetch'));
    if (how === 'slow') return new Promise(() => {});
    return Promise.resolve(response(url, typeof how === 'number' ? how : 200));
  };
  const self = { location: { href: scope + 'sw.js' }, addEventListener: (type, fn) => { listeners[type] = fn; }, skipWaiting() { self.skipped = true; }, clients: { claim: async () => { self.claimed = true; } } };
  const context = { self, caches, fetch, URL, Promise, setTimeout: (fn, ms) => { timers.push([fn, ms]); return timers.length; }, clearTimeout: () => {} };
  vm.runInNewContext(read('app/sw.js'), context);
  const get = (url, more = {}) => ({ url, method: 'GET', cache: 'default', mode: 'cors', ...more });
  return { context, stores, net, fetched, timers, listeners, self, get, version: /const VERSION = '([^']+)';/.exec(read('app/sw.js'))[1] };
}

test('the worker answers GETs for the app\u2019s own files and nothing else: never the Apps Script endpoint, the local job or another origin', () => {
  const w = worker();
  const { handles } = w.context;
  for (const file of ['', 'index.html', 'main.js?v=0.30', 'core/api.js?v=0.30', 'style/ledger.css?v=0.30', 'manifest.webmanifest', 'icons/icon-192.png', 'config.js?v=0.30']) assert.equal(handles(w.get(PAGES + file)), true, file);
  assert.equal(handles(w.get('https://example.github.io/meridian-fulcrum/codebase/ledger/_shared/ui.js?v=0.30')), true, 'the shared files beside the app');
  for (const url of [
    'https://script.google.com/macros/s/abc/exec?action=view_home&token=t',
    'https://script.googleusercontent.com/macros/echo?user_content_key=x',
    'http://127.0.0.1:8003/status',
    'https://ipapi.co/json/',
    'https://fonts.googleapis.com/css2?family=Space+Grotesk',
    'https://example.github.io/meridian-fulcrum/codebase/expense-tracker/app/main.js',
    'https://example.github.io/meridian-fulcrum/codebase/ledger/api/app-config.gs',
    'not an address',
  ]) assert.equal(handles(w.get(url)), false, url);
  // A change is never the worker's, wherever it goes; nor is a request that asks for no stored copy (the version check).
  assert.equal(handles(w.get(PAGES + 'main.js', { method: 'POST' })), false);
  assert.equal(handles(w.get(PAGES, { cache: 'no-store' })), false);

  // On this computer the page and the local job differ only by their port: still another origin.
  for (const host of ['http://localhost:8001', 'http://127.0.0.1:8001']) {
    const here = worker(host + '/codebase/ledger/app/');
    assert.equal(here.context.handles(here.get(host + '/codebase/ledger/app/main.js?v=0.30')), true);
    assert.equal(here.context.handles(here.get(host + '/codebase/ledger/_shared/utils.js?v=0.30')), true);
    assert.equal(here.context.handles(here.get('http://127.0.0.1:8003/view/home?month=2026-12')), false);
    assert.equal(here.context.handles(here.get('http://localhost:8003/status')), false);
    assert.equal(here.context.handles(here.get(host + '/specification/progress.md')), false);
  }

  // The fetch listener leaves such a request to the browser: it does not answer it.
  let answered = 0;
  w.listeners.fetch({ request: w.get('https://script.google.com/macros/s/abc/exec?action=view_home'), respondWith() { answered++; }, waitUntil() {} });
  w.listeners.fetch({ request: w.get('https://script.google.com/macros/s/abc/exec', { method: 'POST' }), respondWith() { answered++; }, waitUntil() {} });
  w.listeners.fetch({ request: w.get('http://127.0.0.1:8003/status'), respondWith() { answered++; }, waitUntil() {} });
  assert.equal(answered, 0);
  assert.deepEqual(w.fetched, []);
  w.listeners.fetch({ request: w.get(PAGES + 'main.js?v=0.30'), respondWith() { answered++; }, waitUntil() {} });
  assert.equal(answered, 1);
});

test('the worker asks the network first and keeps what it answers; the kept copy is given only when the network fails, is slow or answers with an error', async () => {
  const w = worker();
  const { answer } = w.context;
  const file = PAGES + 'core/api.js?v=' + w.version;
  const cacheName = 'ledger-shell-' + w.version;
  // Nothing kept and no network: the failure is the browser's to show.
  w.net.set(file, 'down');
  await assert.rejects(answer(w.get(file)));
  // The network answers: that is what the page gets, and it is kept.
  w.net.delete(file);
  assert.equal((await answer(w.get(file))).from, 'network');
  assert.deepEqual([...w.stores.keys()], [cacheName]);
  assert.equal(w.stores.get(cacheName).get(file).from, 'kept');
  // With a copy kept the network is still asked, and its answer still wins.
  w.fetched.length = 0;
  assert.equal((await answer(w.get(file))).from, 'network');
  assert.deepEqual(w.fetched, [file]);
  // Offline: the kept copy.
  w.net.set(file, 'down');
  assert.equal((await answer(w.get(file))).from, 'kept');
  // The server answers with an error: the kept copy, and the error is not kept in its place.
  w.net.set(file, 503);
  assert.equal((await answer(w.get(file))).from, 'kept');
  assert.equal(w.stores.get(cacheName).get(file).status, 200);
  // A network that does not answer: the kept copy after the wait, which is about three seconds.
  w.net.set(file, 'slow');
  w.timers.length = 0;
  const waiting = answer(w.get(file));
  await settle(2);
  assert.equal(w.timers.length, 1);
  assert.equal(w.timers[0][1], 3000);
  w.timers[0][0]();
  assert.equal((await waiting).from, 'kept');

  // The page is kept once, under the folder's address, however it was asked for.
  w.net.clear();
  await answer(w.get(PAGES + 'index.html', { mode: 'navigate' }));
  assert.ok(w.stores.get(cacheName).has(PAGES));
  w.net.set(PAGES + '?source=pwa', 'down');
  assert.equal((await answer(w.get(PAGES + '?source=pwa', { mode: 'navigate' }))).from, 'kept');
});

test('the cache is named for the version, which is the page\u2019s; taking over deletes this app\u2019s older caches and no one else\u2019s', async () => {
  const w = worker();
  assert.equal(w.version, /var LEDGER_VERSION = '([^']+)'/.exec(read('app/index.html'))[1]);
  for (const name of ['ledger-shell-0.28', 'ledger-shell-0.29', 'ledger-shell-' + w.version, 'expense-tracker-v3', 'other']) w.stores.set(name, new Map());
  w.listeners.install({});
  assert.equal(w.self.skipped, true);
  let work = null;
  w.listeners.activate({ waitUntil(promise) { work = promise; } });
  await work;
  assert.deepEqual([...w.stores.keys()].sort(), ['expense-tracker-v3', 'ledger-shell-' + w.version, 'other']);
  assert.equal(w.self.claimed, true);
});

test('the page tells the worker which files make up the version: it fetches the app\u2019s own that it has not kept, and no others', async () => {
  const w = worker();
  const mine = [PAGES, PAGES + 'main.js?v=' + w.version, 'https://example.github.io/meridian-fulcrum/codebase/ledger/_shared/ui.js?v=' + w.version];
  await w.context.answer(w.get(mine[1]));
  w.fetched.length = 0;
  let work = null;
  w.listeners.message({ data: { type: 'lg-shell', files: [...mine, 'https://script.google.com/macros/s/abc/exec?action=view_home', 'http://127.0.0.1:8003/status', 7] }, waitUntil(promise) { work = promise; } });
  await work;
  assert.deepEqual(w.fetched, [mine[0], mine[2]]);
  assert.deepEqual([...w.stores.get('ledger-shell-' + w.version).keys()].sort(), [...mine].sort());
  // Anything else said to the worker is ignored.
  for (const data of [null, 'x', { type: 'other', files: mine }, { type: 'lg-shell' }]) { work = null; w.listeners.message({ data, waitUntil(promise) { work = promise; } }); assert.equal(work, null); }
});

test('the page registers the worker by a relative address, quietly, and the version check is not the worker\u2019s business', () => {
  const html = read('app/index.html');
  assert.match(html, /navigator\.serviceWorker\.register\('sw\.js'\)/);
  assert.match(html, /\.catch\(function \(\) \{ \/\* no worker: the app works as before, online only \*\/ \}\);/);
  assert.match(html, /if \(location\.protocol === 'file:' \|\| !\('serviceWorker' in navigator\)\) return;/);
  // The check still asks for the page with no stored copy, which the worker leaves alone.
  assert.match(html, /fetch\(location\.pathname, \{ cache: 'no-store' \}\)/);
  assert.match(read('app/sw.js'), /if \(request\.method !== 'GET' \|\| request\.cache === 'no-store'\) return false;/);
  // The worker is not one of the page's modules, and holds nothing but files: no session, no storage of its own.
  assert.doesNotMatch(html.slice(html.indexOf('var LEDGER_MODULES'), html.indexOf('];', html.indexOf('var LEDGER_MODULES'))), /sw\.js/);
  assert.doesNotMatch(read('app/sw.js'), /localStorage|sessionStorage|indexedDB|token|lg_session|lg_outbox/);
  // Cache Storage is used by the worker and by nothing else in the app.
  const walk = dir => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap(entry => (entry.isDirectory() ? walk(dir + '/' + entry.name) : [dir + '/' + entry.name]));
  for (const file of [...walk('app'), ...walk('_shared')].filter(name => name.endsWith('.js') && name !== 'app/sw.js')) assert.doesNotMatch(read(file), /\bcaches\.|indexedDB/, file);
});

// ── The last answers ──────────────────────────────────────────────────────────

// The api with a session and a network that answers from `answers` (by the
// request's fields, without the session) and can be switched off.
async function api() {
  const { LedgerAPI } = await load('app/core/api.js');
  globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, userAgent: 'test' }, configurable: true });
  const net = { down: false, seen: [], answer: fields => ({ ok: true, data: { for: fields } }) };
  globalThis.fetch = async (url, options = {}) => {
    const fields = options.method === 'POST' ? JSON.parse(options.body) : Object.fromEntries(new URL(url).searchParams);
    for (const name of ['token', 'ip', 'city', 'country', 'ua']) delete fields[name];
    net.seen.push(fields);
    if (net.down) throw new TypeError('Failed to fetch');
    const answer = net.answer(fields);
    return { ok: true, json: async () => JSON.parse(JSON.stringify(answer)) };
  };
  const told = [];
  const busy = [];
  LedgerAPI.onBusy(kind => busy.push(kind), () => {});
  LedgerAPI.onRemembered((outcome, at) => told.push(at === undefined ? outcome : [outcome, typeof at]));
  LedgerAPI.onAuthError(() => {});
  const signIn = (token = 'tok') => LedgerAPI.setSession({ token, expires_at: new Date(Date.now() + 3600000).toISOString(), meta: {} });
  LedgerAPI.setSession(null);
  signIn();
  return { LedgerAPI, net, told, busy, signIn };
}

test('a screen seen before gets its last answer at once and is asked for again behind it; a newer answer is said, the same one is not drawn again', async () => {
  const a = await api();
  let balance = '100';
  a.net.answer = fields => ({ ok: true, data: { action: fields.action, balance } });
  const first = await a.LedgerAPI.viewHome('2026-12');
  assert.deepEqual([first.data.balance, a.net.seen.length], ['100', 1]);
  // Asked again while that screen is still open: the answer it has, and no request.
  assert.equal((await a.LedgerAPI.viewHome('2026-12')).data.balance, '100');
  assert.equal(a.net.seen.length, 1);

  // The screen is opened again: the remembered answer at once, the server asked behind it with the thin bar.
  a.LedgerAPI.recheck();
  a.busy.length = 0;
  const again = await a.LedgerAPI.viewHome('2026-12');
  assert.equal(again.data.balance, '100');
  await settle();
  assert.deepEqual([a.net.seen.length, a.busy, a.told], [2, ['read'], ['same']]);

  // The server now says something else: the old answer first, then word that there is a newer one, which is the next answer.
  balance = '250';
  a.LedgerAPI.recheck();
  a.told.length = 0;
  assert.equal((await a.LedgerAPI.viewHome('2026-12')).data.balance, '100');
  await settle();
  assert.deepEqual(a.told, ['changed']);
  assert.equal((await a.LedgerAPI.viewHome('2026-12')).data.balance, '250');
  assert.equal(a.net.seen.length, 3, 'the newer answer is drawn from memory, not fetched a second time');

  // One request however often the screen asks while it is on its way.
  a.LedgerAPI.recheck();
  await Promise.all([a.LedgerAPI.viewHome('2026-12'), a.LedgerAPI.viewHome('2026-12'), a.LedgerAPI.viewHome('2026-12')]);
  await settle();
  assert.equal(a.net.seen.length, 4);

  // The user has moved on before the answer came: it is kept, and nothing is said about the screen now in front.
  balance = '300';
  a.LedgerAPI.recheck();
  a.told.length = 0;
  await a.LedgerAPI.viewHome('2026-12');
  a.LedgerAPI.recheck();
  await settle();
  assert.deepEqual(a.told, []);
  a.LedgerAPI.setSession(null);
});

test('the memory is keyed by the question: each month and each filter has its own answer, and only screens are remembered', async () => {
  const a = await api();
  const { LedgerAPI, net } = a;
  await LedgerAPI.viewHome('2026-12');
  await LedgerAPI.viewHome('2026-11');
  await LedgerAPI.viewTransactions('2026-12', { kind: 'spending' });
  await LedgerAPI.viewTransactions('2026-12', { q: 'tesco' }, true);
  await LedgerAPI.viewTransactions('2026-12', {});
  await LedgerAPI.viewPayees({ unset_only: true });
  await LedgerAPI.getOptions();
  assert.equal(net.seen.length, 7);
  const kept = [
    [await LedgerAPI.viewHome('2026-12'), { action: 'view_home', month: '2026-12' }],
    [await LedgerAPI.viewHome('2026-11'), { action: 'view_home', month: '2026-11' }],
    [await LedgerAPI.viewTransactions('2026-12', { kind: 'spending' }), { action: 'view_transactions', month: '2026-12', kind: 'spending' }],
    [await LedgerAPI.viewTransactions('2026-12', { q: 'tesco' }), { action: 'view_transactions', month: '2026-12', q: 'tesco' }],
    [await LedgerAPI.viewTransactions('2026-12'), { action: 'view_transactions', month: '2026-12' }],
    [await LedgerAPI.viewPayees({ unset_only: true }), { action: 'view_payees', unset_only: 'true' }],
    [await LedgerAPI.getOptions(), { action: 'get_options' }],
  ];
  for (const [response, fields] of kept) assert.deepEqual(response.data.for, fields);
  assert.equal(net.seen.length, 7, 'each was answered from memory with its own answer');
  // Another month or filter is another question.
  await LedgerAPI.viewHome('2026-10');
  await LedgerAPI.viewTransactions('2026-12', { kind: 'income' });
  assert.equal(net.seen.length, 9);

  // Asked with no month, the server says which month its answer is for: that month is then known as well.
  net.answer = fields => ({ ok: true, data: { for: fields, month: '2026-09' } });
  await LedgerAPI.viewRecurring('');
  const named = net.seen.length;
  assert.deepEqual((await LedgerAPI.viewRecurring('2026-09')).data.for, { action: 'view_recurring' });
  assert.equal(net.seen.length, named);
  net.answer = fields => ({ ok: true, data: { for: fields } });

  // What is asked while typing, a single transaction, and the connection test are asked every time.
  for (const call of [() => LedgerAPI.matchPayee('Tes'), () => LedgerAPI.getTransaction('x'), () => LedgerAPI.ping()]) {
    const before = net.seen.length;
    await call(); await call();
    assert.equal(net.seen.length, before + 2);
  }
  // A failure is never remembered: the next ask goes to the server.
  net.answer = () => ({ ok: false, error: 'month_invalid', message: 'No.' });
  assert.equal((await LedgerAPI.viewDebts('2026-12')).ok, false);
  net.answer = fields => ({ ok: true, data: { for: fields } });
  assert.equal((await LedgerAPI.viewDebts('2026-12')).ok, true);
  LedgerAPI.setSession(null);
});

test('the memory is dropped by a change, a lock and another session; an answer asked for before the drop is not remembered after it', async () => {
  const main = await load('app/main.js');   // before the api is set up: loading it wires the gate to the api
  const { state } = await load('app/core/state.js');
  const a = await api();
  const { LedgerAPI, net } = a;
  const asks = async () => { const before = net.seen.length; await LedgerAPI.viewAccounts(); return net.seen.length - before; };
  assert.equal(await asks(), 1);
  assert.equal(await asks(), 0);
  // lg:reload (after every saved change) forgets: everything, unless the change has just said which tabs
  // it wrote to (0.47, tests/cache-frontend.cjs), and no change has said so here.
  LedgerAPI.afterChange();
  assert.equal(await asks(), 1);
  assert.match(read('app/main.js'), /document\.addEventListener\('lg:reload', e => \{[\s\S]*?const open = openForms\(state\);\n\s+\/\/ Nothing remembered from before the change is shown as current\.\n\s+LedgerAPI\.afterChange\(\);/);
  // Locking forgets (lg:lock calls forgetData).
  main.forgetData(state);
  assert.equal(await asks(), 1);
  assert.match(read('app/main.js'), /document\.addEventListener\('lg:lock', \(\) => \{[\s\S]*?forgetData\(state\);/);
  // Another session never sees it, nor does the same person signed in again.
  a.signIn('other');
  assert.equal(await asks(), 1);
  LedgerAPI.setSession(null);
  assert.equal((await LedgerAPI.viewAccounts()).error, 'auth');
  a.signIn('tok');
  assert.equal(await asks(), 1);

  // An answer on its way when everything was forgotten is given to who asked, and not kept.
  let release = null;
  const real = globalThis.fetch;
  globalThis.fetch = (url, options) => new Promise(resolve => { release = () => resolve(real(url, options)); });
  const late = LedgerAPI.viewCategories();
  await settle(2);
  LedgerAPI.forget();
  release();
  assert.equal((await late).ok, true);
  globalThis.fetch = real;
  const before = net.seen.length;
  await LedgerAPI.viewCategories();
  assert.equal(net.seen.length, before + 1);

  // A refusal while looking again: the remembered answer goes, and the screen is told to ask for itself.
  LedgerAPI.recheck();
  a.told.length = 0;
  net.answer = () => ({ ok: false, error: 'month_invalid', message: 'No.' });
  assert.equal((await LedgerAPI.viewCategories()).ok, true);
  await settle();
  assert.deepEqual(a.told, ['changed']);
  assert.deepEqual([(await LedgerAPI.viewCategories()).ok, (await LedgerAPI.viewCategories()).message], [false, 'No.']);
  LedgerAPI.setSession(null);
});

test('offline, a remembered screen stays with the time it was loaded; nothing about it is ever written to the device', async () => {
  const a = await api();
  const { LedgerAPI, net } = a;
  local.writes.length = 0;
  session.writes.length = 0;
  await LedgerAPI.viewHome('2026-12');
  await LedgerAPI.viewBudget('2026-12');
  LedgerAPI.recheck();
  a.told.length = 0;
  net.down = true;
  const shown = await LedgerAPI.viewHome('2026-12');
  assert.equal(shown.ok, true);
  await settle();
  assert.deepEqual(a.told, [['unreached', 'number']]);
  // It is still there the next time, and asked for again then.
  LedgerAPI.recheck();
  assert.equal((await LedgerAPI.viewHome('2026-12')).ok, true);
  await settle();
  // The browser itself says it is offline: the same, without a request.
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: false, userAgent: 'test' }, configurable: true });
  LedgerAPI.recheck();
  a.told.length = 0;
  const seen = net.seen.length;
  assert.equal((await LedgerAPI.viewBudget('2026-12')).ok, true);
  await settle();
  assert.deepEqual([a.told, net.seen.length], [[['unreached', 'number']], seen]);
  // A screen that was never seen says the device is offline, in the app's usual sentence.
  assert.deepEqual((await LedgerAPI.viewDebts('2026-12')).error, 'offline');
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, userAgent: 'test' }, configurable: true });
  // Back online: the server's answer replaces it.
  net.down = false;
  LedgerAPI.recheck();
  a.told.length = 0;
  await LedgerAPI.viewHome('2026-12');
  await settle();
  assert.deepEqual(a.told, ['same']);

  // Memory only.
  assert.deepEqual([local.writes, session.writes], [[], []]);
  assert.doesNotMatch(read('app/core/api.js'), /setItem|localStorage\.|sessionStorage\.|indexedDB|\bcaches\.|\bstore\./);
  LedgerAPI.setSession(null);

  // The notice is the page's own sentence, with the time on this device's clock.
  const { noticeText, clockTime, WORDS } = await load('app/core/offline.js');
  const at = new Date(2026, 11, 23, 9, 5).getTime();
  assert.equal(clockTime(at), '09:05');
  assert.equal(noticeText(at, false), 'Showing what was loaded at 09:05. You are offline.');
  // Online, and the server still could not be reached: it does not say the device is offline (0.51).
  assert.equal(noticeText(at, true), 'Showing what was loaded at 09:05. The server could not be reached just now.');
  assert.equal(WORDS.gate, 'You are offline. Ledger needs a connection to unlock.');
});

test('opening a section draws what it showed last and keeps every open form; a redraw that passes through Loading gives the focus and the caret back', async () => {
  const main = await load('app/main.js');
  const { state } = await load('app/core/state.js');
  const s = JSON.parse(JSON.stringify(state));
  Object.assign(s.home, { status: 'ok', data: { x: 1 } });
  Object.assign(s.transactions, { status: 'ok', data: { days: [] }, q: 'tesco', kind: 'spending', open: 'row-1' });
  Object.assign(s.accounts, { status: 'ok', data: {}, form: { id: null, draft: { name: 'Monzo' } } });
  Object.assign(s.payees, { status: 'ok', data: {}, mode: 'new', draft: { name: 'Corner' } });
  Object.assign(s.budget, { status: 'failed', data: null, message: 'x', amount: '25' });
  Object.assign(s.options, { status: 'ok', data: { add_form: {} } });
  Object.assign(s.settings, { status: 'ok', data: { header: {} } });
  s.add.draft.amount = '9.99';
  main.refreshViews(s);
  for (const key of ['home', 'transactions', 'accounts', 'payees', 'budget', 'categories', 'recurring', 'debts', 'beneficiaries', 'import', 'reconcile']) assert.deepEqual([key, s[key].status, s[key].data, s[key].message], [key, 'idle', null, '']);
  assert.deepEqual([s.transactions.q, s.transactions.kind, s.accounts.form.draft.name, s.payees.mode, s.payees.draft.name, s.budget.amount, s.add.draft.amount], ['tesco', 'spending', 'Monzo', 'new', 'Corner', '25', '9.99']);
  // The lists every form draws from and the header are not asked for again: the add form works from them offline.
  assert.deepEqual([s.options.status, s.settings.status], ['ok', 'ok']);
  const source = read('app/main.js');
  assert.match(source, /onOpen\(\(\) => \{ paintNotice\(null\); LedgerAPI\.recheck\(\); refreshViews\(state\); prefetchNear\(\); \}\);/);
  assert.match(source, /document\.addEventListener\('lg:month', \(\) => \{\n\s+paintNotice\(null\);\n\s+LedgerAPI\.recheck\(\);/);

  // A field with the focus, a draw that takes it away (Loading…), and a draw that brings it back, all in one turn.
  const { keepFocus } = await load('app/core/paint.js');
  const field = value => ({ id: 'txSearch', tagName: 'INPUT', value, dataset: {}, selectionStart: 2, selectionEnd: 2, getAttribute: () => 'search', focus() { doc.activeElement = this; }, setSelectionRange(start, end) { this.caret = [start, end]; } });
  let inside = [field('tes')];
  const root = { contains: node => node === root || inside.includes(node), hasAttribute: () => true, focus() { doc.activeElement = root; }, querySelectorAll: () => inside };
  const doc = { body: {}, activeElement: inside[0], getElementById: id => inside.find(node => node.id === id) ?? null };
  const real = globalThis.document;
  globalThis.document = doc;
  try {
    keepFocus(root, () => { inside = []; doc.activeElement = doc.body; });
    assert.equal(doc.activeElement, root, 'with the field gone the region holds the focus');
    keepFocus(root, () => { inside = []; });
    const back = field('tes');
    keepFocus(root, () => { inside = [back]; });
    assert.equal(doc.activeElement, back);
    assert.deepEqual(back.caret, [2, 2]);
    // A turn later the field that went away is forgotten: a draw then does not move the focus by itself.
    keepFocus(root, () => { inside = []; doc.activeElement = doc.body; });
    await settle(3);
    await new Promise(resolve => setTimeout(resolve, 5));
    const later = field('tes');
    keepFocus(root, () => { inside = [later]; });
    assert.equal(doc.activeElement, root);
  } finally {
    globalThis.document = real;
  }
});

// ── The outbox ────────────────────────────────────────────────────────────────

// A seeded server with one bank account.
function server() {
  const clock = { now: Date.parse('2026-12-21T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  runtime.post({ action: 'seed_lookups' });
  const bank = runtime.post({ action: 'create_account', name: 'Example Bank', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '5000' }).data.id;
  const rows = () => { const [headers, ...lines] = (runtime.sheets.find(sheet => sheet.name === 'transactions') ?? { rows: [[]] }).rows; return lines.map(line => Object.fromEntries(headers.map((h, i) => [h, line[i]]))); };
  return { runtime, clock, bank, rows };
}

// The page in node with that server behind the network. `net.down` makes
// every request fail before it leaves; `net.lost` lets the server act and
// loses its answer.
async function page(s) {
  const main = await load('app/main.js');   // before there is a document: it must not start itself
  const dom = stubDom([...read('app/index.html').matchAll(/ id="([\w-]+)"/g)].map(match => match[1]));
  globalThis.document = dom.document;
  globalThis.window = { scrollTo() {} };
  globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, userAgent: 'test' }, configurable: true });
  const net = { down: false, lost: false, seen: [], bodies: [] };
  globalThis.fetch = async (url, options = {}) => {
    if (net.down) throw new TypeError('Failed to fetch');
    const body = options.method === 'POST' ? JSON.parse(options.body) : Object.fromEntries(new URL(url).searchParams);
    net.bodies.push({ ...body });
    for (const name of ['token', 'ip', 'city', 'country', 'ua']) delete body[name];
    net.seen.push(body);
    s.clock.now += 1000;
    const answer = JSON.parse(JSON.stringify(options.method === 'POST' ? s.runtime.post(body) : s.runtime.get(body)));
    if (net.lost) { net.lost = false; throw new TypeError('Failed to fetch'); }
    return { ok: true, json: async () => answer };
  };
  const [{ state }, { LedgerAPI }, paint, { SECTIONS }, add, outbox, offline] = await Promise.all([load('app/core/state.js'), load('app/core/api.js'), load('app/core/paint.js'),
    load('app/sections/sections.js'), load('app/sections/add.js'), load('app/core/outbox.js'), load('app/core/offline.js')]);
  const busy = [];
  LedgerAPI.onBusy(kind => busy.push(kind), () => {});
  LedgerAPI.onRemembered(null);
  LedgerAPI.setSession(null);
  LedgerAPI.setSession({ token: 'secret-session-token', expires_at: new Date(Date.now() + 3600000).toISOString(), meta: { ip: '10.0.0.1', city: 'Leeds', country: 'UK', ua: 'test' } });
  paint.nameSections(SECTIONS);
  local.values.clear();
  main.forgetData(state);
  Object.assign(state, { locked: false, moreOpen: false, section: 'add', month: null });
  state.add = { sub: 'groceries', kind: null, subOf: {}, pick: false, q: '', draft: { amount: '', amount2: '', from: s.bank, to: '', when: '', description: '', payee: '', who: null }, payeeHint: '', touched: { sub: false, from: false, to: false }, error: '', flash: null, saving: false, requestId: null, sent: null, editing: null, confirming: null };
  const events = [];
  dom.document.addEventListener('lg:reload', event => events.push(event.detail ?? null));
  const show = async () => { paint.draw('add', add.renderAdd, dom.mount); await settle(); };
  const type = fields => Object.assign(state.add.draft, fields);
  const save = async () => { for (const fn of dom.document.getElementById('addRoot').listeners.submit ?? []) fn({ preventDefault() {} }); await settle(); };
  const stored = () => JSON.parse(local.values.get('lg_outbox') ?? '[]');
  return { main, dom, state, LedgerAPI, net, busy, events, show, type, save, stored, outbox, offline, html: () => dom.mount.innerHTML };
}
const text = html => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('a new transaction that cannot be sent is kept on the device, said plainly, and the form is ready for the next; a refusal is not kept', async () => {
  const s = server();
  const p = await page(s);
  await p.show();
  assert.ok(p.html().includes('id="addSave"'));
  // The connection goes. The form still has its lists, from this session.
  p.net.down = true;
  p.type({ amount: '12.50', description: 'lunch <b>', when: '2026-12-20T13:00' });
  await p.save();
  assert.deepEqual(p.stored().map(entry => entry.refused), ['']);
  const body = p.stored()[0].body;
  assert.deepEqual({ ...body, request_id: 'x' }, { action: 'create_transaction', subcategory_key: 'groceries', occurred_at: '2026-12-20T13:00', description: 'lunch <b>', from_account_id: s.bank, from_amount: '12.50', payee_name: '', beneficiaries: body.beneficiaries, request_id: 'x' });
  assert.match(body.request_id, /^[0-9a-f-]{36}$/);
  // Said in the page's own sentence; the amount and description are cleared, the account and category stay.
  assert.ok(text(p.html()).includes('Saved on this device: the server did not answer. It is sent again by itself in a moment, and is never saved twice.'));
  assert.deepEqual(p.state.add.flash, { text: 'Saved on this device: the server did not answer. It is sent again by itself in a moment, and is never saved twice.', warn: '', waiting: true });
  assert.deepEqual([p.state.add.draft.amount, p.state.add.draft.description, p.state.add.draft.when, p.state.add.draft.from, p.state.add.sub, p.state.add.error, p.state.add.requestId], ['', '', '', s.bank, 'groceries', '', null]);
  // Nothing reached the server: no screen is asked for again, and what the app remembers stays.
  assert.deepEqual(p.events, []);
  assert.equal(p.state.options.status, 'ok');
  // Neither the session nor anything about the device is stored with it.
  const raw = local.values.get('lg_outbox');
  assert.doesNotMatch(raw, /secret-session-token|token|10\.0\.0\.1|Leeds|"pin"|"totp"/);
  assert.deepEqual(local.writes.filter(([key]) => key !== 'lg_outbox' && key !== 'lg_section' && key !== 'lg_theme'), []);
  assert.deepEqual(session.writes, []);

  // A second one, with the browser itself saying it is offline: kept after the first.
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: false, userAgent: 'test' }, configurable: true });
  p.type({ amount: '3.00', description: 'coffee' });
  await p.save();
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, userAgent: 'test' }, configurable: true });
  assert.deepEqual(p.stored().map(entry => entry.body.from_amount), ['12.50', '3.00']);
  assert.notEqual(p.stored()[0].body.request_id, p.stored()[1].body.request_id);

  // The server's own no is shown above the form and the entry stays in it: nothing is kept.
  p.net.down = false;
  p.type({ amount: 'abc', description: 'bad' });
  await p.save();
  assert.equal(p.stored().length, 2);
  assert.deepEqual([p.state.add.draft.amount, p.state.add.draft.description, p.state.add.error !== ''], ['abc', 'bad', true]);
  assert.equal(s.rows().length, 0);

  // keep() itself drops anything secret it is handed, and needs the request id.
  assert.equal(p.outbox.keep({ subcategory_key: 'groceries', from_amount: '1', token: 'T', pin: '1234', totp: '123456', ip: 'x', request_id: 'r-1' }), true);
  assert.deepEqual(p.stored()[2], { body: { action: 'create_transaction', subcategory_key: 'groceries', from_amount: '1', request_id: 'r-1' }, refused: '' });
  assert.equal(p.outbox.keep({ subcategory_key: 'groceries', from_amount: '1' }), false);
  // Only a new transaction: the source keeps nothing else, and an edit goes the way it always did.
  const source = sectionSource('add');
  assert.equal(source.split('keep(').length - 1, 1);
  assert.doesNotMatch(source.split('async function _saveEdit')[1].split('// ── Events')[0], /keep\(|WAITS/);
  // (Since 0.43 the Transactions list shows what is waiting: it reads the list and nothing else.)
  for (const file of fs.readdirSync(path.join(ROOT, 'app/sections')).filter(name => name !== 'add.js' && name !== 'transactions-waiting.js')) assert.doesNotMatch(read('app/sections/' + file), /outbox\.js/, file);
  assert.match(read('app/sections/transactions-waiting.js'), /import \{ waiting \} from '\.\.\/core\/outbox\.js';/);
  assert.doesNotMatch(read('app/sections/transactions-waiting.js'), /keep\(|discard\(|sendWaiting\(|store\./);
  assert.deepEqual(p.outbox.WAITS, ['offline', 'connection_error', 'request_timeout', 'invalid_response', 'request_cancelled']);
  p.LedgerAPI.setSession(null);
});

test('with storage switched off the form keeps the entry and says the save failed, as before', async () => {
  const s = server();
  const p = await page(s);
  await p.show();
  const set = local.setItem;
  local.setItem = () => { throw new Error('QuotaExceededError'); };
  try {
    p.net.down = true;
    p.type({ amount: '12.50', description: 'lunch' });
    await p.save();
    assert.deepEqual([p.stored().length, p.state.add.draft.amount, p.state.add.draft.description], [0, '12.50', 'lunch']);
    assert.ok(p.state.add.error.includes('cannot tell whether this was saved'));
    assert.equal(typeof p.state.add.requestId, 'string', 'the same id goes with the next try');
  } finally {
    local.setItem = set;
    p.LedgerAPI.setSession(null);
  }
});

test('what waits is sent in order, once each, behind the screen; a repeat of one the server already has is safe', async () => {
  const s = server();
  const p = await page(s);
  await p.show();
  p.net.down = true;
  for (const [amount, description] of [['1.00', 'first'], ['2.00', 'second'], ['3.00', 'third']]) { p.type({ amount, description, when: '2026-12-20T13:00' }); await p.save(); }
  assert.equal(p.stored().length, 3);

  // Still out of reach: the run stops at the first and nothing is lost or reordered.
  const none = await p.outbox.sendWaiting();
  assert.deepEqual([none.sent, none.stopped.error, p.stored().map(entry => entry.body.description)], [0, 'connection_error', ['first', 'second', 'third']]);
  assert.deepEqual(p.events, []);

  // It survives the page being loaded again: a fresh copy of the module reads the same list.
  const again = await import(path.join(ROOT, 'app/core/outbox.js') + '?reloaded');
  assert.deepEqual(again.waiting().map(entry => entry.body.description), ['first', 'second', 'third']);

  // Back online. The first is saved but its answer is lost: it stays, and the run stops.
  p.net.down = false;
  p.net.lost = true;
  p.net.seen.length = 0;
  p.busy.length = 0;
  const lost = await p.outbox.sendWaiting();
  assert.deepEqual([lost.sent, lost.stopped.error, p.stored().length, s.rows().length], [0, 'connection_error', 3, 1]);
  // Sent again: the server answers that it has it, and the rest follow in order. One row each.
  const done = await p.outbox.sendWaiting();
  assert.deepEqual([done.sent, done.refused, done.stopped], [3, 0, null]);
  assert.deepEqual(p.net.seen.map(body => [body.action, body.description]), [['create_transaction', 'first'], ['create_transaction', 'first'], ['create_transaction', 'second'], ['create_transaction', 'third']]);
  assert.deepEqual(s.rows().map(row => row.description), ['first', 'second', 'third']);
  assert.equal(local.values.has('lg_outbox'), false, 'nothing is left on the device');
  // Each went out signed with the session, which was never stored; and never covered the page.
  assert.ok(p.net.bodies.every(body => body.token === 'secret-session-token'));
  assert.deepEqual(p.busy, []);
  // The form no longer says an entry is waiting.
  assert.equal(p.state.add.flash, null);
  // The screens are drawn again from fresh data, with open forms kept.
  assert.deepEqual(p.events, [{ keepForms: true }]);
  // Nothing waiting: nothing is sent and nothing is drawn again.
  p.net.seen.length = 0;
  assert.deepEqual([(await p.outbox.sendWaiting()).sent, p.net.seen, p.events.length], [0, [], 1]);
  p.LedgerAPI.setSession(null);
});

test('an entry told that another change is being saved is not refused: it waits, and is sent on the next try', async () => {
  const s = server();
  const p = await page(s);
  await p.show();
  p.net.down = true;
  for (const [amount, description] of [['1.00', 'first'], ['2.00', 'second']]) { p.type({ amount, description, when: '2026-12-20T13:00' }); await p.save(); }
  p.net.down = false;
  const lock = s.runtime.ctx.LockService.getScriptLock;
  s.runtime.ctx.LockService.getScriptLock = () => ({ tryLock: () => false, releaseLock() {} });
  const held = await p.outbox.sendWaiting();
  assert.deepEqual([held.sent, held.refused, held.stopped.error, p.stored().map(entry => entry.refused)], [0, 0, 'busy_retry', ['', '']]);
  s.runtime.ctx.LockService.getScriptLock = lock;
  const done = await p.outbox.sendWaiting();
  assert.deepEqual([done.sent, done.stopped, s.rows().map(row => row.description)], [2, null, ['first', 'second']]);
  p.LedgerAPI.setSession(null);
});

test('an entry the server refuses is kept with the server\u2019s sentence and does not hold up the rest; nothing is sent while the app is locked', async () => {
  const s = server();
  const p = await page(s);
  await p.show();
  p.net.down = true;
  for (const [amount, description] of [['1.00', 'good'], ['abc', 'bad'], ['3.00', 'also good']]) { p.type({ amount, description, when: '2026-12-20T13:00' }); await p.save(); }
  p.net.down = false;

  // Locked: nothing leaves the device.
  p.state.locked = true;
  p.net.seen.length = 0;
  assert.deepEqual([(await p.outbox.sendWaiting()).sent, p.net.seen.length, p.stored().length], [0, 0, 3]);
  // No session (the gate would be up): the first answer stops the run.
  p.state.locked = false;
  p.LedgerAPI.setSession(null);
  p.LedgerAPI.onAuthError(() => {});
  const out = await p.outbox.sendWaiting();
  assert.deepEqual([out.sent, out.stopped.error, p.stored().length, p.net.seen.length], [0, 'auth', 3, 0]);

  p.LedgerAPI.setSession({ token: 'secret-session-token', expires_at: new Date(Date.now() + 3600000).toISOString(), meta: {} });
  const run = await p.outbox.sendWaiting();
  assert.deepEqual([run.sent, run.refused, run.stopped], [2, 1, null]);
  assert.deepEqual(s.rows().map(row => row.description), ['good', 'also good']);
  const left = p.stored();
  assert.deepEqual(left.map(entry => entry.body.description), ['bad']);
  const sentence = s.runtime.post({ ...left[0].body }).message;
  assert.ok(/^Enter a number like/.test(sentence) && left[0].refused === sentence, 'the sentence is the server\u2019s');

  // It is not sent again by itself; Send now on it asks the server once more.
  p.net.seen.length = 0;
  assert.deepEqual([(await p.outbox.sendWaiting()).sent, p.net.seen.length], [0, 0]);
  const once = await p.outbox.sendWaiting(left[0].body.request_id);
  assert.deepEqual([once.sent, once.refused, p.net.seen.length, p.stored().length], [0, 1, 1, 1]);
  // Discard takes it off the device.
  p.outbox.discard(left[0].body.request_id);
  assert.deepEqual([p.stored(), local.values.has('lg_outbox')], [[], false]);
  // A list that cannot be read is an empty one, never an error.
  for (const bad of ['{', '"x"', '[1,null,{"body":{}},{"body":{"request_id":"a"}}]']) { local.values.set('lg_outbox', bad); assert.deepEqual(p.outbox.waiting(), []); }
  local.values.delete('lg_outbox');
  p.LedgerAPI.setSession(null);
});

test('the pill counts what is waiting and the list shows each as it was typed, escaped, with Send now and Discard, which asks first', async () => {
  const s = server();
  const p = await page(s);
  const { pillText, waitingRow, listPage, sentText, WORDS, paintPill } = p.offline;
  assert.deepEqual([pillText(1), pillText(2), pillText(12)], ['1 waiting to send', '2 waiting to send', '12 waiting to send']);
  assert.deepEqual([sentText(1), sentText(3)], ['The waiting transaction was sent.', '3 waiting transactions were sent.']);
  const entry = { body: { action: 'create_transaction', request_id: 'r-1', occurred_at: '2026-12-20T13:00', from_amount: '12.50', description: '<img src=x onerror=alert(1)> & "lunch"', payee_name: 'Tesco' }, refused: '' };
  const row = waitingRow(entry, false);
  assert.equal(text(row), '12.50 2026-12-20 13:00 <img src=x onerror=alert(1)> & "lunch" Send now Discard'.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])));
  assert.doesNotMatch(row, /<img/);
  assert.match(row, /<button type="button" data-id="r-1" data-act="send"><svg[\s\S]*?<\/svg>Send now<\/button><button type="button" data-id="r-1" data-act="discard"><svg[\s\S]*?<\/svg>Discard<\/button>/);
  // Discard asks first.
  const asking = waitingRow(entry, true);
  assert.equal(text(asking).endsWith('Discard this transaction? It was never sent. Yes, discard Keep'), true);
  assert.match(asking, /class="danger" data-id="r-1" data-act="yes"/);
  assert.doesNotMatch(asking, /data-act="send"/);
  // Money in: the amount received. No description: the payee, else the page says there is none. A refusal: the server's sentence, escaped.
  assert.ok(text(waitingRow({ body: { request_id: 'r-2', occurred_at: '2026-12-01T09:00', to_amount: '3000', description: '', payee_name: 'Acme <Ltd>' }, refused: '' }, false)).startsWith('3000 2026-12-01 09:00 Acme &lt;Ltd&gt;'));
  assert.ok(text(waitingRow({ body: { request_id: 'r-3', to_amount: '1' }, refused: 'Enter an <amount>.' }, false)).includes('No description Enter an &lt;amount&gt;. Send now'));
  const list = listPage([entry, { ...entry, body: { ...entry.body, request_id: 'r-9' } }], { asking: 'r-9', note: { tone: 'err', text: 'This device is offline.' } });
  assert.ok(text(list).startsWith('Waiting to send Saved on this device only.'));
  assert.equal(list.split('class="ob-row"').length - 1, 2);
  assert.ok(list.includes('This device is offline.') && list.includes(`aria-label="${WORDS.close}"`));
  // Every word the page owns is in one place.
  for (const file of ['app/main.js', ...sectionFiles('add'), 'app/core/outbox.js', 'app/core/api.js', 'app/index.html']) assert.doesNotMatch(read(file), /waiting to send|Saved on this device|needs a connection|Showing what was loaded/i, file);

  // The pill is hidden with nothing waiting and at the gate, and shows the count otherwise.
  const pill = p.dom.document.getElementById('outboxPill');
  paintPill();
  assert.equal(pill.hidden, true);
  p.outbox.keep({ ...entry.body });
  p.outbox.keep({ ...entry.body, request_id: 'r-2' });
  paintPill();
  assert.deepEqual([pill.hidden, text(pill.innerHTML)], [false, '2 waiting to send']);
  p.state.locked = true;
  paintPill();
  assert.deepEqual([pill.hidden, pill.innerHTML], [true, '']);
  p.state.locked = false;
  local.values.delete('lg_outbox');

  // The pill and the list's buttons are 44px targets, and the list fits a 320px screen.
  const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css'));
  assert.match(css, /\.outbox-pill\{[^}]*min-height:44px/);
  assert.match(css, /^button\{[^}]*min-height:44px/m);
  assert.match(css, /dialog\.outbox\{width:min\(520px,calc\(100vw - 24px\)\)/);
  assert.match(css, /\.app\.locked \.outbox-pill\{display:none\}/);
  const html = read('app/index.html');
  assert.match(html, /<button type="button" id="outboxPill" class="outbox-pill" aria-haspopup="dialog" hidden><\/button>/);
  assert.match(html, /<dialog class="outbox" id="outboxDialog" aria-labelledby="outboxTitle"><div id="outboxBody"><\/div><\/dialog>/);
  // The gate's line and the notice are in the page, hidden until they have something to say.
  assert.match(html, /<div class="msg warn hidden" id="gateOffline" role="status">/);
  assert.match(html, /<div class="msg warn hidden" id="staleNote" role="status">/);
  p.LedgerAPI.setSession(null);
});

test('what waits is sent when the browser is back online, after sign-in, when the app opens and when it comes back to the front', () => {
  const source = read('app/main.js');
  assert.match(source, /globalThis\.addEventListener\('online', async \(\) => \{\n\s+paintGate\(\);\n\s+if \(state\.locked\) return;\n\s+if \(await sendOutbox\(\) > 0 \|\| state\.locked\) return;/);
  assert.match(source, /\/\/ Signed in again: what waited on this device is sent\.\n\s+if \(signedIn\) sendOutbox\(\);/);
  assert.match(source, /if \(startAuth\(\)\) \{ state\.locked = false; paintPill\(\); loadSettings\(\); loadAttention\(\); showSection\('home'\); sendOutbox\(\); \}/);
  assert.match(source, /document\.addEventListener\('visibilitychange', \(\) => \{ if \(document\.visibilityState === 'visible' && !state\.locked\) sendOutbox\(\); \}\);/);
  // After a send the screens reload through lg:reload, never by calling a loader.
  assert.match(read('app/core/outbox.js'), /if \(result\.sent > 0 && globalThis\.document !== undefined\) document\.dispatchEvent\(new CustomEvent\('lg:reload', \{ detail: \{ keepForms: true \} \}\)\);/);
});
