// Task 01 foundation, browser side: the pure pieces (no DOM needed).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const load = file => import(path.join(ROOT, file));

test('dockLayout keeps up to five sections in the dock and raises Add in the middle', async () => {
  const { dockLayout } = await load('_shared/utils.js');
  assert.deepEqual(dockLayout(['settings']), { main: ['settings'], rest: [], raised: false });
  assert.deepEqual(dockLayout(['add', 'settings']), { main: ['add', 'settings'], rest: [], raised: false });
  assert.deepEqual(dockLayout(['home', 'tx', 'add', 'accounts', 'settings']).main, ['home', 'tx', 'add', 'accounts', 'settings']);
  const full = dockLayout(['home', 'tx', 'add', 'accounts', 'budget', 'debts', 'recurring', 'payees', 'cats', 'settings']);
  assert.deepEqual(full.main, ['home', 'tx', 'add', 'accounts']);
  assert.deepEqual(full.rest, ['budget', 'debts', 'recurring', 'payees', 'cats', 'settings']);
  assert.equal(full.raised, true);
});

test('esc escapes every character that could start markup', async () => {
  const { esc } = await load('_shared/utils.js');
  assert.equal(esc(`<img src=x onerror="a('b')">&`), '&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;');
  assert.equal(esc(null), '');
  assert.equal(esc(0), '0');
});

test('createStore prefixes keys and survives storage that throws', async () => {
  const { createStore } = await load('_shared/utils.js');
  const map = new Map();
  const store = createStore('lg', { getItem: k => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, v), removeItem: k => map.delete(k) });
  store.set('theme', 'dark');
  assert.deepEqual([...map.entries()], [['lg_theme', 'dark']]);
  assert.equal(store.get('theme'), 'dark');
  assert.equal(store.get('section'), null);
  const broken = createStore('lg', { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } });
  assert.equal(broken.get('theme'), null);
  assert.doesNotThrow(() => { broken.set('theme', 'dark'); broken.remove('theme'); });
});

test('icon falls back to a dot for an unknown or inherited name', async () => {
  const { icon, ICONS, hasIcon } = await load('_shared/icons.js');
  assert.ok(icon('home').includes(ICONS.home));
  for (const name of ['nope', 'constructor', '__proto__', undefined]) assert.ok(icon(name).includes(ICONS.dot), String(name));
  assert.equal(hasIcon('toString'), false);
  for (const [name, body] of Object.entries(ICONS)) assert.equal(/\d\.\d*[1-9]\d{3,}/.test(body) || body.includes('<script'), false, name);
});

test('shared pieces escape their text', async () => {
  const c = await load('_shared/components.js');
  const evil = '<b onclick=x>"&';
  for (const html of [c.pageHead(evil, evil), c.card(evil, ''), c.message('err', evil), c.emptyState('list', evil),
    c.button(evil, { id: evil, data: { open: evil } }), c.listRow({ title: evil, meta: evil, open: evil }), c.facts([[evil, '']])]) {
    assert.equal(html.includes('<b onclick'), false, html);
    assert.equal(/="[^"]*"&/.test(html.replace(/&quot;|&amp;|&lt;|&gt;|&#39;/g, '')), false, html);
  }
  assert.ok(c.message('err', 'x').includes('role="alert"'));
});

test('api never throws: not configured, offline, bad answers and timeouts all return a message', async () => {
  const realFetch = globalThis.fetch;
  const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const setOnline = onLine => Object.defineProperty(globalThis, 'navigator', { value: { onLine }, configurable: true });
  try {
    const { LedgerAPI } = await load('app/core/api.js');
    setOnline(true);
    globalThis.CONFIG = { SCRIPT_URL: 'TODO' };
    let calls = 0;
    globalThis.fetch = async () => { calls++; return { ok: true, json: async () => ({ ok: true, data: {} }) }; };
    assert.equal((await LedgerAPI.ping()).error, 'not_configured');
    assert.equal(calls, 0);

    globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
    LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 60000).toISOString(), meta: { ip: '203.0.113.7', ua: 'test' } });
    let seen = null;
    globalThis.fetch = async (url, options) => { seen = { url, options }; return { ok: true, json: async () => ({ ok: true, data: { environment: 'prod' } }) }; };
    assert.deepEqual(await LedgerAPI.ping(), { ok: true, data: { environment: 'prod' } });
    assert.equal(seen.url, 'https://script.example/exec?action=ping&token=tok&ip=203.0.113.7&ua=test');
    assert.equal(seen.options.method, 'GET');

    const cases = [
      [async () => { throw new TypeError('Failed to fetch'); }, 'connection_error'],
      [async () => ({ ok: false, json: async () => ({}) }), 'connection_error'],
      [async () => ({ ok: true, json: async () => { throw new SyntaxError('html'); } }), 'invalid_response'],
      [async () => ({ ok: true, json: async () => ['x'] }), 'invalid_response'],
      [async () => ({ ok: true, json: async () => null }), 'invalid_response'],
    ];
    for (const [fetchImpl, error] of cases) {
      globalThis.fetch = fetchImpl;
      const result = await LedgerAPI.ping();
      assert.deepEqual([result.ok, result.error], [false, error]);
      assert.ok(result.message.length > 10);
    }
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: false, error: 'unknown_action' }) });
    assert.ok((await LedgerAPI.ping()).message.length > 10, 'a server failure without a message still gets one');

    // The loader hooks fire once per request, and always end, even on failure.
    setOnline(true);
    const busy = [];
    LedgerAPI.onBusy(() => busy.push('start'), () => busy.push('end'));
    globalThis.fetch = async () => { busy.push('fetch'); throw new TypeError('down'); };
    await LedgerAPI.ping();
    await LedgerAPI.verify({ pin: 'x', totp: '000000' });
    assert.deepEqual(busy, ['start', 'fetch', 'end', 'start', 'fetch', 'end']);
    LedgerAPI.onBusy(() => {}, () => {});

    setOnline(false);
    calls = 0;
    globalThis.fetch = async () => { calls++; throw new Error('no'); };
    assert.equal((await LedgerAPI.ping()).error, 'offline');
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = realFetch;
    (await load('app/core/api.js')).LedgerAPI.setSession(null);
    if (nav) Object.defineProperty(globalThis, 'navigator', nav);
    delete globalThis.CONFIG;
  }
});

test('only core/api.js calls the network, and sections never use getElementById directly', () => {
  const files = [];
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).forEach(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full); else if (entry.name.endsWith('.js')) files.push(full);
  });
  walk(path.join(ROOT, 'app')); walk(path.join(ROOT, '_shared'));
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    const name = path.relative(ROOT, file);
    if (name !== path.join('app', 'core', 'api.js') && name !== path.join('app', 'sw.js')) assert.equal(/\bfetch\(|XMLHttpRequest|sendBeacon/.test(source), false, name + ' calls the network');
    if (name.startsWith(path.join('app', 'sections'))) assert.equal(source.includes('getElementById'), false, name);
  }
});

test('the manifest is installable and its icons exist at the stated sizes', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'app/manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.name, 'Ledger');
  assert.equal(manifest.display, 'standalone');
  const size = file => { const png = fs.readFileSync(path.join(ROOT, 'app', file)); assert.equal(png.toString('latin1', 1, 4), 'PNG'); return `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`; };
  for (const entry of manifest.icons) assert.equal(size(entry.src), entry.sizes, entry.src);
  assert.deepEqual(manifest.icons.map(entry => `${entry.sizes} ${entry.purpose}`).sort(), ['192x192 any', '512x512 any', '512x512 maskable']);
  assert.equal(size('icons/apple-touch-icon.png'), '180x180');
  const html = fs.readFileSync(path.join(ROOT, 'app/index.html'), 'utf8');
  for (const needle of ['rel="manifest"', 'rel="apple-touch-icon"', 'viewport-fit=cover', 'name="theme-color"']) assert.ok(html.includes(needle), needle);
});

test('a stored session is used until it expires; a damaged or expired one is cleared', async () => {
  const { createAuthModule } = await load('_shared/auth.js');
  const map = new Map();
  const storage = { getItem: k => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, v), removeItem: k => map.delete(k) };
  let clock = 1000;
  const sessions = [];
  const auth = createAuthModule({ sessionKey: 'lg_session', storage, now: () => clock, onSession: s => sessions.push(s), verifyFn: null, signOutFn: null, metaFn: null, reloadEvent: 'lg:reload' });
  assert.equal(auth.readSession(), null);
  const good = { token: 'tok', expires_at: new Date(5000).toISOString(), meta: { ip: 'unknown' } };
  map.set('lg_session', JSON.stringify(good));
  assert.deepEqual(auth.readSession(), good);
  clock = 5000;
  assert.equal(auth.readSession(), null, 'expired');
  assert.equal(map.has('lg_session'), false);
  for (const bad of ['{not json', 'null', '{}', JSON.stringify({ token: '', expires_at: good.expires_at }), JSON.stringify({ token: 'tok', expires_at: 'soon' })]) {
    clock = 1000;
    map.set('lg_session', bad);
    assert.equal(auth.readSession(), null, bad);
    assert.equal(map.has('lg_session'), false, bad);
  }
  assert.equal(sessions.every(s => s === null), true);
});

test('the PIN is never stored, logged or put in an address', () => {
  const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
  const auth = read('_shared/auth.js');
  assert.match(auth, /const session = \{ token: res\.data\.token, expires_at: expiryOf\(res\.data\), meta \};/);
  assert.equal(/localStorage/.test(auth + read('app/core/auth.js')), false);
  assert.equal(/console\./.test(auth + read('app/core/auth.js') + read('app/core/api.js')), false);
  assert.match(read('app/core/api.js'), /verify:\s+\(fields, then = \[\]\) => _send\(\{ action: 'verify', \.\.\.fields \}, false, then\)/, 'sign-in is a POST body, not a query string');
  assert.match(read('app/index.html'), /id="pinInput" type="password" inputmode="numeric" autocomplete="off"/);
  assert.match(read('app/index.html'), /id="totpInput" type="text" inputmode="numeric"/);
});
