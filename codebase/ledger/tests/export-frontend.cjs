// Version 0.32, browser side: Export on the Transactions screen. The server
// sends the button, the choices, the file and every sentence; the screen asks
// for what the list is showing and hands the browser the text it was given.
// It holds no column, no quoting rule and no sentence of its own.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const { stubDom } = require('./support/stub-dom.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const { sectionSource } = require('./support/section-source.cjs');
const load = file => import(path.join(ROOT, file));
const settle = async (turns = 12) => { for (let n = 0; n < turns; n++) await new Promise(resolve => setImmediate(resolve)); };

const NASTY = '<img src=x onerror=alert(1)> & "Caf\u00e9"';

function server() {
  const clock = { now: Date.parse('2026-12-21T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  post({ action: 'seed_lookups' });
  const bank = post({ action: 'create_account', name: 'Monzo', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '1000' }).id;
  post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: bank, from_amount: '42.50', occurred_at: '2026-12-10T12:00', payee_name: 'Tesco', description: '=SUM(1,2)' });
  post({ action: 'create_transaction', subcategory_key: 'monthly-pay', to_account_id: bank, to_amount: '3000', occurred_at: '2026-12-01T09:00', payee_name: 'Acme Works' });
  post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: bank, from_amount: '9.99', occurred_at: '2026-11-20T18:30', payee_name: 'Tesco' });
  return { runtime, post, bank };
}

// The Transactions screen in node: a page with nothing in it, the network
// answered by the server above, and a browser that records the file it was
// handed. `answer` may change what an action answers.
async function screen(s, hooks = {}) {
  await load('app/main.js');   // before there is a document: it must not start itself
  const dom = stubDom([...read('app/index.html').matchAll(/ id="([\w-]+)"/g)].map(match => match[1]).concat(['loadingOverlay', 'loadingCancel', 'loadingText', 'busyBar']));
  globalThis.document = dom.document;
  globalThis.window = { scrollTo() {} };
  globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, userAgent: 'test' }, configurable: true });
  // What the browser was given to save: the parts of each Blob, and each link that was pressed.
  const files = [], links = [], revoked = [];
  globalThis.Blob = class { constructor(parts, options) { this.parts = parts; this.type = options.type; } };
  const realCreate = URL.createObjectURL, realRevoke = URL.revokeObjectURL;
  URL.createObjectURL = blob => { files.push(blob); return 'blob:ledger/' + files.length; };
  URL.revokeObjectURL = url => { revoked.push(url); };
  dom.document.createElement = tag => { const link = { tag, clicked: 0, removed: false, click() { this.clicked++; }, remove() { this.removed = true; } }; links.push(link); return link; };
  const seen = [];
  globalThis.fetch = async (url, options = {}) => {
    const body = options.method === 'POST' ? JSON.parse(options.body) : Object.fromEntries(new URL(url).searchParams);
    for (const name of ['token', 'ip', 'city', 'country', 'ua']) delete body[name];
    seen.push(body);
    let answer = JSON.parse(JSON.stringify(options.method === 'POST' ? s.runtime.post(body) : s.runtime.get(body)));
    if (typeof hooks.answer === 'function') answer = hooks.answer(body.action, answer) ?? answer;
    return { ok: true, json: async () => answer };
  };
  const [{ state }, { LedgerAPI }, paint, { SECTIONS }, tx, ui] = await Promise.all([load('app/core/state.js'), load('app/core/api.js'), load('app/core/paint.js'),
    load('app/sections/sections.js'), load('app/sections/transactions.js'), load('_shared/ui.js')]);
  LedgerAPI.onBusy(() => {}, () => {});
  LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 3600000).toISOString(), meta: {} });
  LedgerAPI.forget();
  paint.nameSections(SECTIONS);
  Object.assign(state, { locked: false, moreOpen: false, section: 'transactions', month: '2026-12' });
  state.transactions = { status: 'idle', data: null, message: '', open: null, deleting: null, kind: '', q: '', sub: '', who: '', exporting: false };
  const show = async () => { paint.draw('transactions', tx.renderTransactions, dom.mount); await settle(); };
  const fire = async (type, event) => { for (const fn of dom.document.getElementById('txRoot')?.listeners[type] ?? []) fn(event); await settle(); };
  const press = fields => { const b = { id: '', dataset: {}, ...fields }; return fire('click', { target: { closest: selector => (selector === 'button' ? b : null), dataset: {}, classList: { contains: () => false } }, preventDefault() {} }); };
  const html = () => dom.mount.innerHTML;
  const toast = () => [dom.document.getElementById('msgText').textContent, dom.document.getElementById('msgBanner').getAttribute('role')];
  const done = () => { ui.hideMsg(); URL.createObjectURL = realCreate; URL.revokeObjectURL = realRevoke; };
  return { dom, state, seen, files, links, revoked, tx, show, press, html, toast, done, hooks };
}

test('the api asks for the export with a GET carrying the month, the filter and the scope, and never remembers the answer', async () => {
  const { LedgerAPI } = await load('app/core/api.js');
  const realFetch = globalThis.fetch;
  const seen = [];
  try {
    globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, userAgent: 'test' }, configurable: true });
    LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 60000).toISOString() });
    globalThis.fetch = async (url, options = {}) => { seen.push({ url, options }); return { ok: true, json: async () => ({ ok: true, data: { text: 'x' } }) }; };
    await LedgerAPI.exportTransactions('2026-12', { kind: 'spending', q: 'tesco & co', subcategory_key: '', beneficiary: 'reena' }, 'list');
    await LedgerAPI.exportTransactions('2026-12', { kind: 'spending', q: 'tesco & co', subcategory_key: '', beneficiary: 'reena' }, 'list');
    await LedgerAPI.exportTransactions('2026-12', {}, 'all');
    assert.equal(seen.length, 3, 'asked every time: a file is never served from memory');
    const first = Object.fromEntries(new URL(seen[0].url).searchParams);
    assert.deepEqual([first.action, first.month, first.kind, first.q, first.beneficiary, first.scope, 'subcategory_key' in first], ['export_transactions', '2026-12', 'spending', 'tesco & co', 'reena', 'list', false]);
    assert.equal(seen[0].options.method ?? 'GET', 'GET');
    assert.equal(new URL(seen[2].url).searchParams.get('scope'), 'all');
  } finally {
    globalThis.fetch = realFetch;
    LedgerAPI.setSession(null);
  }
});

test('the buttons are the server\u2019s: Import opens its screen, Export opens the server\u2019s choices, and every word is escaped', async () => {
  const { screenActions, exportPanel, exportChoices } = await load('app/sections/transactions.js');
  const actions = [{ key: 'import', label: 'Import statement', icon: 'doc', section: 'import' },
    { key: 'export', label: NASTY, icon: 'download', export: { title: NASTY, hint: NASTY, cancel_label: NASTY, choices: [{ scope: 'li"st', label: NASTY }, { scope: 'all', label: 'Everything' }] } }];
  const closed = screenActions({ actions });
  assert.match(closed, /^<div class="ctl tx-act"><button type="button" data-go="import"><svg/);
  assert.match(closed, /<button type="button" data-export="export" aria-expanded="false"><svg/);
  assert.equal(closed.includes('txExport"'), false);
  // The choices open under the toolbar row the buttons are in (0.41).
  assert.match(screenActions({ actions }, true), /aria-expanded="true"/);
  assert.equal(exportPanel({ actions }), '');
  const open = exportPanel({ actions }, true);
  assert.match(open, /<div class="card tx-exp" id="txExport"><div class="card-h"><h2>&lt;img/);
  assert.match(open, /<button type="button" class="primary" data-scope="li&quot;st"><svg/);
  assert.match(open, /<button type="button" class="primary" data-scope="all"><svg[\s\S]*?<\/svg>Everything<\/button>/);
  assert.match(open, /<button type="button" id="txExportCancel"><svg/);
  for (const html of [closed, open, exportChoices(actions[1].export)]) {
    assert.equal(html.includes('<img'), false);
    assert.equal(html.replace(/<svg[\s\S]*?<\/svg>/g, '').includes('onerror=alert(1)>'), false);
  }
  assert.equal((screenActions({ actions }, true) + open).split('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;Caf\u00e9&quot;').length - 1, 5);
  // No Export from the server, no Export on the screen; an export with nothing to choose is not one.
  assert.equal(screenActions({ actions: [actions[0]] }, true).includes('data-export'), false);
  assert.deepEqual([screenActions({}), screenActions({ actions: [] }, true), screenActions(null)], ['', '', '']);
  const { hasIcon } = await load('_shared/icons.js');
  assert.equal(hasIcon('download'), true);
});

test('pressing a choice asks for what the list shows, hands the browser the server\u2019s text untouched under the server\u2019s name, and says the server\u2019s sentence', async () => {
  const s = server();
  const ui = await screen(s);
  try {
    Object.assign(ui.state.transactions, { kind: 'spending', q: 'tesco' });
    await ui.show();
    const shown = ui.state.transactions.data;
    assert.ok(ui.html().includes('data-export="export"'));
    assert.equal(ui.html().includes('id="txExport"'), false);
    await ui.press({ dataset: { export: 'export' } });
    assert.equal(ui.state.transactions.exporting, true);
    for (const text of [shown.actions[2].export.title, shown.actions[2].export.hint, 'What this list shows', 'Everything in the sheet', 'Cancel']) assert.ok(ui.html().includes(text), text);
    ui.seen.length = 0;
    await ui.press({ dataset: { scope: 'list' } });
    assert.deepEqual(ui.seen, [{ action: 'export_transactions', month: '2026-12', kind: 'spending', q: 'tesco', scope: 'list' }]);
    const expected = s.runtime.get({ action: 'export_transactions', month: '2026-12', kind: 'spending', q: 'tesco', scope: 'list' }).data;
    assert.equal(ui.files.length, 1);
    assert.deepEqual([ui.files[0].parts, ui.files[0].type], [[expected.text], 'text/csv;charset=utf-8']);
    // The text is the server's, byte for byte: the mark, the apostrophe before a formula, the CRLFs.
    assert.equal(ui.files[0].parts[0].charCodeAt(0), 0xFEFF);
    assert.ok(ui.files[0].parts[0].includes(',"\'=SUM(1,2)",'));
    assert.ok(ui.files[0].parts[0].endsWith('\r\n'));
    const [link] = ui.links;
    assert.deepEqual([link.tag, link.download, link.href, link.clicked, link.removed], ['a', 'ledger-transactions-2026-12-filtered.csv', 'blob:ledger/1', 1, true]);
    assert.deepEqual(ui.toast(), ['Exported 1 transaction from December 2026, as the list is narrowed.', 'status']);
    // The choices close, and the list is as it was: an export changes nothing, so nothing is reloaded.
    assert.equal(ui.state.transactions.exporting, false);
    assert.equal(ui.html().includes('id="txExport"'), false);
    assert.deepEqual(ui.state.transactions.data, shown);

    // Everything in the sheet: the same call with the other scope.
    await ui.press({ dataset: { export: 'export' } });
    ui.seen.length = 0;
    await ui.press({ dataset: { scope: 'all' } });
    assert.equal(ui.seen[0].scope, 'all');
    assert.equal(ui.links[1].download, 'ledger-transactions-all-2026-12-21.csv');
    assert.deepEqual(ui.toast(), ['Exported 3 transactions: everything in the sheet, November 2026 to December 2026.', 'status']);
    // Cancel closes the choices without asking for anything.
    await ui.press({ dataset: { export: 'export' } });
    ui.seen.length = 0;
    await ui.press({ id: 'txExportCancel' });
    assert.deepEqual([ui.state.transactions.exporting, ui.seen.length, ui.files.length], [false, 0, 2]);
  } finally { ui.done(); }
});

test('a refusal is the server\u2019s sentence and no file; an answer that cannot be read is said to be, and nothing is saved', async () => {
  const s = server();
  let change = null;
  const ui = await screen(s, { answer: (action, answer) => (action === 'export_transactions' && change !== null ? change(answer) : answer) });
  try {
    ui.state.transactions.q = 'nothing has this in it';
    await ui.show();
    await ui.press({ dataset: { export: 'export' } });
    await ui.press({ dataset: { scope: 'list' } });
    assert.deepEqual(ui.toast(), ['Nothing in December 2026 matches, so there is nothing to export.', 'alert']);
    assert.deepEqual([ui.files.length, ui.links.length], [0, 0]);
    // The choices stay open: the other one may still have something.
    assert.equal(ui.state.transactions.exporting, true);
    for (const bad of [answer => ({ ok: true, data: { ...answer.data, text: null } }), answer => ({ ok: true, data: { message: 'x' } }), () => ({ ok: true, data: { text: 'a', filename: 7, message: 'x' } })]) {
      change = bad;
      await ui.press({ dataset: { scope: 'all' } });
      assert.deepEqual(ui.toast(), ['The server sent an answer the app could not read. Try again.', 'alert']);
      assert.equal(ui.files.length, 0);
    }
    change = () => ({ ok: false, error: 'export_too_many', message: NASTY });
    await ui.press({ dataset: { scope: 'all' } });
    assert.deepEqual(ui.toast(), [NASTY, 'alert']);   // set as text, never as markup
  } finally { ui.done(); }
});

test('whatever the server sends for the Export action, the screen is drawn or is a failed screen: never a hole, never stuck', async () => {
  const s = server();
  let mutate = null;
  const ui = await screen(s, { answer: (action, answer) => { if (action === 'view_transactions' && mutate !== null && answer.ok === true) mutate(answer.data.actions); return answer; } });
  const { LedgerAPI } = await load('app/core/api.js');
  const bad = [
    actions => { actions[2] = null; }, actions => { actions[2].export = null; }, actions => { actions[2].export = []; }, actions => { actions[2].export.choices = null; },
    actions => { actions[2].export.choices = [null]; }, actions => { actions[2].export.choices = [{}]; }, actions => { actions[2].export.choices = 'all'; },
    actions => { delete actions[2].export.title; delete actions[2].export.hint; delete actions[2].export.cancel_label; }, actions => { actions[2].label = null; actions[2].icon = null; },
  ];
  try {
    for (const [n, change] of bad.entries()) {
      mutate = change;
      LedgerAPI.forget();
      ui.state.transactions = { status: 'idle', data: null, message: '', open: null, deleting: null, kind: '', q: '', sub: '', who: '', exporting: true };
      await ui.show();
      const html = ui.html();
      assert.equal(/role="status">Loading/.test(html) || html === '', false, 'case ' + n);
      const failed = html.includes('failRoot') || /id="\w+Retry"/.test(html);
      if (failed) assert.ok(html.includes('The server sent an answer the app could not read. Try again.'), 'case ' + n);
      else assert.equal(/\b(undefined|NaN)\b|\[object Object\]|>null</.test(html.replace(/<svg[\s\S]*?<\/svg>/g, '')), false, 'case ' + n + ': ' + html.slice(0, 400));
    }
  } finally { ui.done(); }
});

test('the screen holds no rule about the file: no column, no quoting, no sentence, no limit; the choices close with Escape like any layer', () => {
  const source = sectionSource('transactions');
  for (const word of ['Exported', 'Export to CSV', 'Everything in the sheet', 'What this list shows', '\\uFEFF', '\\r\\n', 'text/csv', '.csv', 'Category group', 'Amount in display', '5000']) {
    assert.equal(source.includes(word), false, word);
  }
  // The file is the server's text and name, passed on as they came.
  assert.ok(source.includes('new Blob([file.text], { type: file.mime })'));
  assert.ok(source.includes('link.download = file.filename;'));
  assert.ok(source.includes('showMsg(response.data.message);'));
  assert.ok(source.includes("if (response.ok !== true) { showMsg(response.message, 'warn'); return; }"));
  assert.equal(/innerHTML[^\n]*response\./.test(source), false);
  // What is asked for is the month and filter the server last answered with: the rows on screen.
  assert.ok(source.includes('return { month: data.month, filter: { kind: f.kind, q: f.q, subcategory_key: f.subcategory_key, beneficiary: f.beneficiary ?? \'\', group: f.group ?? \'\', span: data.span ?? \'\' } };'));
  const nav = read('app/core/nav.js');
  assert.ok(nav.includes('if (s.transactions.exporting === true) { s.transactions.exporting = false; return true; }'));
  // The two buttons sit on one line at any width, and are full height.
  const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css'));
  assert.ok(css.includes('.tx-act{justify-content:flex-end}') && css.includes('.tools-r>.ctl{margin:0}'));
  assert.match(css, /\nbutton\{[^}]*min-height:44px/);
  assert.ok(css.includes('@media(max-width:520px){.tx-exp .ctl>button{flex:1 1 100%}}'));
  // The page and its worker are the backend's version, and the worker keeps the new module.
  assert.match(read('app/index.html'), /var LEDGER_VERSION = '0\.94';/);
  assert.match(read('app/sw.js'), /const VERSION = '0\.94';/);
  assert.match(read('api/app-config.gs'), /const APP_VERSION {5}= '0\.94';/);
});

test('the list\u2019s own answer says what an export would ask for: the month and filter as the server understood them', async () => {
  const s = server();
  const ui = await screen(s);
  try {
    Object.assign(ui.state.transactions, { kind: 'no such kind', q: '  Tesco  ' });
    await ui.show();
    const query = ui.tx.exportQuery(ui.state.transactions.data);
    const f = ui.state.transactions.data.filter;
    assert.deepEqual(query, { month: '2026-12', filter: { kind: f.kind, q: f.q, subcategory_key: f.subcategory_key, beneficiary: f.beneficiary ?? '', group: '', span: '' } });
    // So the file has the rows on screen, whatever was typed.
    const ids = ui.state.transactions.data.days.flatMap(day => day.rows).map(row => row.id);
    await ui.press({ dataset: { export: 'export' } });
    await ui.press({ dataset: { scope: 'list' } });
    const lines = ui.files[0].parts[0].trimEnd().split('\r\n').slice(1);
    assert.deepEqual(lines.map(line => line.split(',').pop()), ids);
  } finally { ui.done(); }
});
