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
  for (const html of [c.pageHead('home', evil, evil), c.card(evil, ''), c.message('err', evil), c.emptyState('list', evil),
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
    let seen = null;
    globalThis.fetch = async (url, options) => { seen = { url, options }; return { ok: true, json: async () => ({ ok: true, data: { environment: 'prod' } }) }; };
    assert.deepEqual(await LedgerAPI.ping(), { ok: true, data: { environment: 'prod' } });
    assert.equal(seen.url, 'https://script.example/exec?action=ping');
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

    setOnline(false);
    calls = 0;
    globalThis.fetch = async () => { calls++; throw new Error('no'); };
    assert.equal((await LedgerAPI.ping()).error, 'offline');
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = realFetch;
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
    if (name !== path.join('app', 'core', 'api.js')) assert.equal(/\bfetch\(|XMLHttpRequest|sendBeacon/.test(source), false, name + ' calls the network');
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
