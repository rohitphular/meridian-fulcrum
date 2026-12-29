// Version 0.40, browser side: Import is one screen for every kind of file the
// server lists. A file of named columns (accounts, payees, recurring,
// transactions of several accounts) is read as text and sent as it is; the
// server says what each row is and every word shown. The screen holds no rule
// about a file, no status and no sentence of its own.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const { stubDom } = require('./support/stub-dom.cjs');
const seedEmpty = require('./support/stand-in-seed-empty.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));
const sample = name => read('tests/support/import/' + name);
const settle = async (turns = 12) => { for (let n = 0; n < turns; n++) await new Promise(resolve => setImmediate(resolve)); };

const NASTY = '<img src=x onerror=alert(1)> & "Caf\u00e9"';

// An empty book behind the screen.
function server() {
  const clock = { now: Date.parse('2026-12-15T10:00:00Z') };
  const runtime = gasRuntime({ clock });
  seedEmpty(runtime);
  return { runtime, clock };
}

// The screen in node: the network answered by the server above, a FileReader
// that hands over a file's text, and the events a press and a choice send.
async function screen(s, type = '') {
  await load('app/main.js');
  const dom = stubDom([...read('app/index.html').matchAll(/ id="([\w-]+)"/g)].map(match => match[1]));
  globalThis.document = dom.document;
  globalThis.window = { scrollTo() {} };
  globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, userAgent: 'test' }, configurable: true });
  globalThis.FileReader = class { readAsText(file) { this.result = file.text; this.onload(); } };
  const seen = [], events = [], opened = [];
  globalThis.fetch = async (url, options = {}) => {
    const body = options.method === 'POST' ? JSON.parse(options.body) : Object.fromEntries(new URL(url).searchParams);
    for (const name of ['token', 'ip', 'city', 'country', 'ua']) delete body[name];
    seen.push(body);
    s.clock.now += 1000;
    return { ok: true, json: async () => JSON.parse(JSON.stringify(options.method === 'POST' ? s.runtime.post(body) : s.runtime.get(body))) };
  };
  const [{ state }, { LedgerAPI }, paint, { SECTIONS }, { FORMS }, imp] = await Promise.all([load('app/core/state.js'), load('app/core/api.js'), load('app/core/paint.js'),
    load('app/sections/sections.js'), load('app/sections/forms.js'), load('app/sections/import.js')]);
  LedgerAPI.onBusy(() => {}, () => {});
  LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 3600000).toISOString(), meta: {} });
  LedgerAPI.forget();
  paint.nameSections([...SECTIONS, ...FORMS]);
  Object.assign(state, { locked: false, moreOpen: false, section: 'import' });
  state.import = { status: 'idle', data: null, message: '', type: '', table: null, filter: '', account: '', fileName: '', text: '', preview: null, mapping: null, choices: {}, open: null, mapOpen: false, error: '', busy: false, requestId: null, done: '' };
  imp.openImport(state, type);
  dom.document.addEventListener('lg:reload', event => events.push(event.detail ?? null));
  dom.document.addEventListener('lg:open', event => opened.push(event.detail.section));
  const show = async () => { paint.draw('import', imp.renderImport, dom.mount); await settle(); };
  const reload = async () => { LedgerAPI.forget(); state.import = { ...state.import, status: 'idle', data: null, message: '' }; await show(); };
  const fire = async (kind, event) => { for (const fn of dom.document.getElementById('impRoot').listeners[kind] ?? []) fn(event); await settle(); };
  const press = fields => fire('click', { target: { closest: selector => (selector === 'button' ? { id: '', dataset: {}, ...fields } : null) } });
  const change = fields => fire('change', { target: { id: '', dataset: {}, value: '', ...fields } });
  const pick = (text, name = 'file.csv') => change({ id: 'impFile', files: [{ name, size: Buffer.byteLength(text, 'utf8'), text }] });
  const html = () => dom.mount.innerHTML;
  // Preview a file and import its OK rows.
  const bring = async (kind, text) => {
    await change({ id: 'impType', value: kind });
    await pick(text);
    await press({ id: 'impPreview' });
    await press({ dataset: { act: 'commit-file' } });
    await reload();
  };
  return { imp, dom, state, seen, events, opened, show, reload, press, change, pick, html, bring };
}

test('the api has the two calls of a file of named columns: signed POSTs that carry their fields as they are', async () => {
  const { LedgerAPI } = await load('app/core/api.js');
  const realFetch = globalThis.fetch;
  const seen = [];
  try {
    globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
    LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 60000).toISOString() });
    globalThis.fetch = async (url, options = {}) => { seen.push({ url, options }); return { ok: true, json: async () => ({ ok: true, data: {} }) }; };
    await LedgerAPI.previewImportFile({ type: 'payees', text: 'Name\n"a,b"\n' });
    await LedgerAPI.commitImportFile({ type: 'payees', text: 'x', preview_id: 'p', request_id: 'r' });
    assert.deepEqual([seen[0].options.method, JSON.parse(seen[0].options.body)], ['POST', { action: 'preview_import_file', type: 'payees', text: 'Name\n"a,b"\n', token: 'tok' }]);
    assert.deepEqual([seen[1].options.method, JSON.parse(seen[1].options.body)], ['POST', { action: 'commit_import_file', type: 'payees', text: 'x', preview_id: 'p', request_id: 'r', token: 'tok' }]);
  } finally {
    globalThis.fetch = realFetch;
    LedgerAPI.setSession(null);
  }
});

test('the screen opens on the statement, lists the server\u2019s kinds of file, and another kind shows that kind\u2019s words, columns and template', async () => {
  const s = server();
  const ui = await screen(s);
  await ui.show();
  const d = ui.state.import.data;
  assert.deepEqual(ui.seen.map(body => body.action), ['view_import']);
  assert.ok(ui.html().includes('<h1>Import statement</h1>'));
  for (const type of d.types) assert.ok(ui.html().includes(`<option value="${type.key}"${type.key === 'statement' ? ' selected' : ''}>${type.label}</option>`), type.label);
  assert.ok(ui.html().includes(d.order_text));
  // With no account the statement says so, and the list of kinds is still there to choose accounts from.
  assert.ok(ui.html().includes(d.account_empty_text) && ui.html().includes('id="impType"'));

  await ui.change({ id: 'impType', value: 'accounts' });
  const type = d.types.find(entry => entry.key === 'accounts');
  for (const text of [`<h1>${type.title}</h1>`, type.intro, d.table_file_label, d.table_file_hint, d.template_label, d.columns_title, d.columns_hint, type.back_label]) assert.ok(ui.html().includes(text), text);
  for (const column of type.columns) assert.ok(ui.html().includes(`<th scope="row">${column.name}</th><td>${column.needed}</td>`), column.name);
  assert.match(ui.html(), /<button type="button" data-go="accounts"><svg[\s\S]*?<\/svg>Back to Accounts<\/button>/);
  assert.match(ui.html(), /<button type="button" id="impPreview" class="primary" disabled>/);
  assert.equal(ui.html().includes('id="impAccount"'), false, 'a file of accounts goes into no one account');
  assert.equal(ui.seen.length, 1, 'choosing a kind asks the server nothing');
  // Back goes where the server says.
  await ui.press({ dataset: { go: 'accounts' } });
  assert.deepEqual(ui.opened, ['accounts']);
});

test('the template is the server\u2019s file, handed to the browser to save as it is', async () => {
  const s = server();
  const ui = await screen(s, 'payees');
  await ui.show();
  const saved = [];
  const real = { createElement: ui.dom.document.createElement, URL: globalThis.URL, Blob: globalThis.Blob };
  globalThis.Blob = class { constructor(parts, options) { saved.push({ text: parts.join(''), type: options.type }); } };
  globalThis.URL = { createObjectURL: () => 'blob:x', revokeObjectURL() {} };
  ui.dom.document.createElement = () => ({ click() { saved.at(-1).name = this.download; }, remove() {} });
  ui.dom.document.body ??= {};
  ui.dom.document.body.appendChild = () => {};
  try { await ui.press({ dataset: { act: 'template' } }); }
  finally { ui.dom.document.createElement = real.createElement; globalThis.URL = real.URL; globalThis.Blob = real.Blob; }
  const template = ui.state.import.data.types.find(type => type.key === 'payees').template;
  assert.deepEqual(saved, [{ text: template.text, type: template.mime, name: 'ledger-import-payees-template.csv' }]);
  assert.equal(ui.seen.length, 1);
});

test('Preview sends the kind and the file as it was read; the preview draws every row as the server sent it, refused first, escaped', async () => {
  const s = server();
  const ui = await screen(s, 'accounts');
  await ui.show();
  await ui.bring('accounts', sample('1-accounts.csv'));
  assert.match(ui.html(), /<div class="msg ok" role="status">[\s\S]*?Imported 7 accounts\.<\/div>/);
  assert.deepEqual(ui.events, [null], 'one reload after the import');

  const text = `Name,Type,Notes\r\n${NASTY.replace(/"/g, '""').replace(/^/, '"').replace(/$/, '"')},Merchant,x\r\ncorner grocer,Shopkeeper,\r\nNew One,,\r\nNew One,,\r\n`;
  await ui.change({ id: 'impType', value: 'payees' });
  await ui.pick(text, 'payees <b>.csv');
  assert.equal(ui.seen.filter(body => body.action === 'preview_import_file').length, 1, 'choosing a file sends nothing');
  await ui.press({ id: 'impPreview' });
  const sent = ui.seen.at(-1);
  assert.deepEqual(sent, { action: 'preview_import_file', type: 'payees', text });
  const t = ui.state.import.table;
  assert.equal(t.summary, '4 rows in this file: 2 refused, 2 OK.');
  const page = ui.html();
  assert.ok(page.includes('<h1>Import payees</h1>'));
  for (const words of [t.summary, t.commit_hint, t.commit_label, t.reset_label, t.row_label, t.status_label, t.reason_label]) assert.ok(page.includes(words), words);
  assert.equal(page.includes('<img'), false);
  assert.ok(page.includes('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;Caf\u00e9&quot;'));
  // The rows in the server's order (refused first), each with its number in the file, its status and why.
  const order = [...page.matchAll(/<tr class="imp-(\w+)"><td class="n">(\d+)<\/td><td><span class="badge b-(\w*)">([^<]+)<\/span><\/td><td class="imp-why">([^<]*)<\/td>/g)].map(match => [match[1], match[2], match[3], match[4]]);
  assert.deepEqual(order, [['refused', '3', 'danger', 'Refused'], ['refused', '5', 'danger', 'Refused'], ['ok', '2', 'positive', 'OK'], ['ok', '4', 'positive', 'OK']]);
  for (const row of t.rows) if (row.reason !== '') assert.ok(page.includes(row.reason.replace(/&/g, '&amp;')), row.reason);
  assert.match(page, /<button type="button" class="primary" data-act="commit-file"><svg[\s\S]*?<\/svg>Import 2 payees<\/button>/);
  // The list narrows to one status, by the server's keys.
  assert.match(page, /<button type="button" data-filter="" aria-pressed="true">All <span class="badge b-neutral">4<\/span><\/button><button type="button" data-filter="refused" aria-pressed="false">Refused <span class="badge b-neutral">2<\/span>/);
  await ui.press({ dataset: { filter: 'ok' } });
  assert.deepEqual([...ui.html().matchAll(/<tr class="imp-(\w+)">/g)].map(match => match[1]), ['ok', 'ok']);
  assert.match(ui.html(), /data-filter="ok" aria-pressed="true"/);
});

test('Import sends the kind, the file, the preview\u2019s id and one request id, and nothing about a row; then the server\u2019s sentence, a reload, and the form again', async () => {
  const s = server();
  const ui = await screen(s, 'payees');
  await ui.show();
  const text = 'Name\nFirst Shop\nSecond Shop\n';
  await ui.pick(text);
  await ui.press({ id: 'impPreview' });
  const id = ui.state.import.requestId;
  const previewId = ui.state.import.table.preview_id;
  assert.match(id, /^[0-9a-f-]{36}$/);
  await ui.press({ dataset: { act: 'commit-file' } });
  assert.deepEqual(ui.seen.at(-1), { action: 'commit_import_file', type: 'payees', text, preview_id: previewId, request_id: id });
  assert.deepEqual(Object.keys(ui.seen.at(-1)).sort(), ['action', 'preview_id', 'request_id', 'text', 'type']);
  assert.deepEqual(ui.events, [null]);
  assert.deepEqual([ui.state.import.table, ui.state.import.text, ui.state.import.fileName, ui.state.import.done], [null, '', '', 'Imported 2 payees.']);
  await ui.reload();
  assert.ok(ui.html().includes('Imported 2 payees.') && ui.html().includes('id="impFile"'));
  assert.match(ui.html(), /<button type="button" data-go="payees"><svg[\s\S]*?<\/svg>Back to Payees<\/button>/);
  // The same file again: every row is there, and Import is not offered.
  await ui.pick(text);
  await ui.press({ id: 'impPreview' });
  assert.equal(ui.state.import.table.summary, '2 rows in this file: 2 already there.');
  assert.match(ui.html(), /data-act="commit-file" disabled>/);
  const before = ui.seen.length;
  await ui.press({ dataset: { act: 'commit-file' } });
  assert.equal(ui.seen.length, before, 'nothing is sent when nothing can be imported');
  // Choose another file puts the preview away.
  await ui.press({ dataset: { act: 'reset' } });
  assert.deepEqual([ui.state.import.table, ui.state.import.text], [null, '']);
});

test('a refusal of the whole file is shown above the form in the server\u2019s words, and the form stays', async () => {
  const s = server();
  const ui = await screen(s, 'accounts');
  await ui.show();
  await ui.pick(sample('2-payees.csv'));
  await ui.press({ id: 'impPreview' });
  assert.equal(ui.state.import.table, null);
  assert.match(ui.state.import.error, /^This file has no column named Currency, Tracking from, Opening balance\./);
  assert.ok(ui.html().includes(ui.state.import.error) && ui.html().includes('id="impFile"'));
});

test('another kind is another file: opening the screen on a kind, or choosing one, puts away what was chosen; the same kind keeps it', async () => {
  const { openImport } = await load('app/sections/import.js');
  const s = { import: { type: 'payees', fileName: 'a.csv', text: 'x', preview: {}, table: {}, filter: 'ok', mapping: {}, choices: { 1: {} }, open: 1, mapOpen: true, error: 'e', requestId: 'r', done: 'd', status: 'ok', data: {}, account: 'acc' } };
  const kept = s.import;
  openImport(s, 'payees');
  assert.equal(s.import, kept);
  openImport(s, 'accounts');
  assert.deepEqual(s.import, { type: 'accounts', fileName: '', text: '', preview: null, table: null, filter: '', mapping: null, choices: {}, open: null, mapOpen: false, error: '', requestId: null, done: '', status: 'ok', data: {}, account: 'acc' });
  // main.js hands the screen what follows the colon; Import alone is the statement.
  const main = read('app/core/places.js');   // where every link is read since 0.55
  assert.ok(main.includes("const [key, ...rest] = String(link ?? '').split(':');"));
  assert.ok(main.includes("if (key === 'import') openImport(s, rest.join(':'));"));
  assert.ok(read('app/main.js').includes('const key = applyPlace(state, e.detail.section, { exact: e.detail.exact === true });'));
});

test('the pure pieces: a kind and a preview are drawn only when they are whole; an unknown kind falls back to the server\u2019s own', async () => {
  const t = await load('app/sections/import-table.js');
  const s = server();
  const data = s.runtime.get({ action: 'view_import' }).data;
  assert.equal(t.chosenType(data, 'payees').key, 'payees');
  assert.equal(t.chosenType(data, '').key, 'statement');
  assert.equal(t.chosenType(data, 'never heard of it').key, 'statement');
  assert.equal(t.chosenType({ types: 'x', default_type: 'statement' }, 'payees'), null);
  assert.equal(t.typeReadable({ ...data.types[0], template: null }), false);
  assert.equal(t.typeReadable({ ...data.types[0], columns: [{ name: 'A' }] }), false);
  const preview = s.runtime.post({ action: 'preview_import_file', type: 'payees', text: 'Name\nA\n\n' }).data;
  assert.equal(t.canPreviewTable(preview), true);
  for (const broken of [null, { ...preview, rows: 'x' }, { ...preview, summary: 1 }, { ...preview, rows: [{ ...preview.rows[0], cells: [] }] }, { ...preview, filters: [{ key: 'ok' }] }]) assert.equal(t.canPreviewTable(broken), false);
  assert.deepEqual(t.shownRows({ rows: [{ status: 'a' }, { status: 'b' }] }, 'b'), [{ status: 'b' }]);
  assert.equal(t.shownRows({ rows: [{ status: 'a' }, { status: 'b' }] }, '').length, 2);
  assert.deepEqual(t.tableCommitBody({ text: 'T', table: { preview_id: 'P' }, requestId: 'R', choices: { 1: {} } }, 'payees'), { type: 'payees', text: 'T', preview_id: 'P', request_id: 'R' });
  // The button another screen offers: the server's, or nothing.
  assert.match(t.importButton({ label: 'Import <payees>', icon: 'doc', section: 'import:payees' }), /^<button type="button" data-go="import:payees"><svg[\s\S]*<\/svg>Import &lt;payees&gt;<\/button>$/);
  for (const none of [undefined, null, {}, { label: 'x' }]) assert.equal(t.importButton(none), '');
});

test('Accounts, Payees, Recurring and Settings each offer the server\u2019s way into Import, and open it through lg:open', async () => {
  for (const [file, use] of [['app/sections/accounts.js', 'importButton(a.data.import_action)'], ['app/sections/payees.js', 'importButton(d.import_action)'], ['app/sections/recurring.js', 'importButton(d.import_action)']]) {
    const source = read(file);
    assert.ok(source.includes(use), file);
    assert.ok(source.includes("document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: b.dataset.go } }))"), file);
    assert.equal(/import:(accounts|payees|recurring)|Import (accounts|payees|recurring)/.test(source), false, `${file} names no kind of file and no label of its own`);
  }
  const { importCard } = await load('app/sections/settings.js');
  const s = server();
  const card = importCard({ status: 'ok', data: s.runtime.get({ action: 'view_settings' }).data });
  // The card's header, its one button, and what it is for behind the card's disclosure (0.46).
  assert.match(card, /^<div class="card" id="setImport"><div class="card-h"><h2>Import from CSV<\/h2><\/div><div class="ctl"><button type="button" data-go="import:accounts"><svg[\s\S]*<\/svg>Import from CSV<\/button><\/div><details class="how"><summary>About this<\/summary><div class="how-b"><p>[^<]+<\/p><\/div><\/details><\/div>$/);
  assert.equal(importCard({ status: 'ok', data: {} }), '');
  assert.equal(importCard({ status: 'loading', data: null }), '');
  assert.equal(/Import from CSV|import:accounts/.test(read('app/sections/settings.js')), false);
});

test('the page lists the new module, the stylesheet keeps the preview inside the page, and the table section holds no rule and no words of its own', () => {
  assert.match(read('app/index.html'), /'sections\/import\.js', 'sections\/import-table\.js', /);
  const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css'));
  assert.ok(css.includes('.imp-table td,.imp-table th{white-space:nowrap}'));
  assert.ok(css.includes('.scroll{overflow-x:auto'));
  const source = read('app/sections/import-table.js');
  const code = source.split('\n').filter(line => !/^\s*\/\//.test(line)).join('\n');
  assert.ok(code.includes('<div class="scroll" tabindex="0" role="region"'), 'the table scrolls inside itself, and the keyboard can reach it');
  assert.equal(/parseCsv|\.split\(|\.match\(|RegExp|parseFloat|parseInt|toLowerCase|toUpperCase|localeCompare|new Date|Date\.parse|Intl\.|toFixed|\.sort\(|\.reduce\(|Math\./.test(code), false);
  assert.equal(/text\.(length|slice|trim|replace|indexOf|includes|charAt)/.test(code), false);
  // No status, kind of file or column is named here: they are whatever the server sends.
  assert.equal(/'(ok|exists|refused|accounts|payees|recurring|transactions|statement)'/.test(code), false);
  assert.equal(/fetch\(|XMLHttpRequest|getElementById|LedgerAPI/.test(code), false);
  const words = [...code.matchAll(/>\s*([A-Za-z][A-Za-z ,.'\u2019:]{2,})\s*</g)].map(match => match[1]);
  assert.deepEqual(words, []);
  const quoted = [...code.matchAll(/['"`]([A-Z][A-Za-z ,.\u2026]* [A-Za-z ,.\u2026]+)['"`]/g)].map(match => match[1]);
  assert.deepEqual(quoted, []);
  // Nothing from the server goes into the page bare.
  const bare = [...code.matchAll(/\$\{\s*([A-Za-z_][\w.?]*(?:\[[^\]]+\])?)\s*\}/g)].map(match => match[1]).filter(name => name.includes('.'));
  assert.deepEqual(bare, []);
  assert.ok((code.match(/esc\(/g) ?? []).length >= 25);
});
