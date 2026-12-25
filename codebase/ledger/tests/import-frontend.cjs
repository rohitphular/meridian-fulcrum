// Version 0.29, browser side: the Import statement screen. It reads the file
// as text and sends it as it is; the server decides what every row is, which
// are ticked, what can be chosen and every word shown. The screen holds no
// rule about a statement and no sentence of its own.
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
const STATEMENT = 'Date,Description,Amount\n01/12/2026,TESCO STORES 3297,-12.50\n02/12/2026,Corner Coffee,-3.00\n02/12/2026,Corner Coffee,-3.00\n'
  + `03/12/2026,"${NASTY.replace(/"/g, '""')}",-1.00\n13/12/2026,ACME LTD SALARY,"2,400.00"\nsoon,Broken,-1.00\n`;

// A seeded server with a bank account, a savings pot and one payee with a category.
function server() {
  const clock = { now: Date.parse('2026-12-21T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  runtime.post({ action: 'seed_lookups' });
  const add = fields => runtime.post({ action: 'create_account', institution: '', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields }).data.id;
  const ids = { bank: add({ name: 'Monzo <b>', subtype_key: 'current', opening_balance: '1000' }), pot: add({ name: 'Pot', subtype_key: 'savings' }) };
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  post({ action: 'create_transaction', subcategory_key: 'groceries', occurred_at: '2026-11-20T18:30', from_account_id: ids.bank, from_amount: '10', payee_name: 'Tesco' });
  const rows = () => { const [headers, ...lines] = runtime.sheets.find(sheet => sheet.name === 'transactions').rows; return lines.map(line => Object.fromEntries(headers.map((h, i) => [h, line[i]]))); };
  return { runtime, ids, post, rows };
}

// The screen in node: a page with nothing in it, the network answered by the
// server above, a FileReader that hands over a file's text, and the events a
// press, a choice and a key would send. `lost` makes the next answer to that
// action go missing after the server has acted on it.
async function screen(s) {
  const main = await load('app/main.js');   // before there is a document: it must not start itself
  const dom = stubDom([...read('app/index.html').matchAll(/ id="([\w-]+)"/g)].map(match => match[1]));
  globalThis.document = dom.document;
  globalThis.window = { scrollTo() {} };
  globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, userAgent: 'test' }, configurable: true });
  const reads = [];
  globalThis.FileReader = class { readAsText(file) { reads.push(file.name); if (file.broken) { this.onerror(); return; } this.result = file.text; this.onload(); } };
  const seen = [], events = [], opened = [];
  const net = { lost: '' };
  globalThis.fetch = async (url, options = {}) => {
    const body = options.method === 'POST' ? JSON.parse(options.body) : Object.fromEntries(new URL(url).searchParams);
    for (const name of ['token', 'ip', 'city', 'country', 'ua']) delete body[name];
    seen.push(body);
    const answer = JSON.parse(JSON.stringify(options.method === 'POST' ? s.runtime.post(body) : s.runtime.get(body)));
    if (net.lost === body.action) { net.lost = ''; throw new TypeError('Failed to fetch'); }
    return { ok: true, json: async () => answer };
  };
  const [{ state }, { LedgerAPI }, paint, { SECTIONS }, { FORMS }, imp, ui] = await Promise.all([load('app/core/state.js'), load('app/core/api.js'), load('app/core/paint.js'),
    load('app/sections/sections.js'), load('app/sections/forms.js'), load('app/sections/import.js'), load('_shared/ui.js')]);
  LedgerAPI.onBusy(() => {}, () => {});
  LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 3600000).toISOString(), meta: {} });
  LedgerAPI.forget();   // each test is a new server: nothing an earlier one answered is remembered (0.30)
  paint.nameSections([...SECTIONS, ...FORMS]);
  Object.assign(state, { locked: false, moreOpen: false, section: 'import' });
  state.import = { status: 'idle', data: null, message: '', account: '', fileName: '', text: '', preview: null, mapping: null, choices: {}, open: null, mapOpen: false, error: '', busy: false, requestId: null, done: '' };
  dom.document.addEventListener('lg:reload', event => events.push(event.detail ?? null));
  dom.document.addEventListener('lg:open', event => opened.push(event.detail.section));
  const show = async () => { paint.draw('import', imp.renderImport, dom.mount); await settle(); };
  // What main.js does on lg:reload, for this screen: the server's lists go, everything chosen stays.
  const reload = async () => { LedgerAPI.forget(); state.import = { ...state.import, status: 'idle', data: null, message: '' }; await show(); };
  const fire = async (type, event) => { for (const fn of dom.document.getElementById('impRoot').listeners[type] ?? []) fn(event); await settle(); };
  const press = fields => fire('click', { target: { closest: selector => (selector === 'button' ? { id: '', dataset: {}, ...fields } : null) } });
  const tap = n => fire('click', { target: { closest: selector => (selector === '[data-open]' ? { dataset: { open: String(n) } } : null) } });
  const change = fields => fire('change', { target: { id: '', dataset: {}, value: '', ...fields } });
  const type = (n, value) => fire('input', { target: { dataset: { payee: String(n) }, value } });
  const pick = (text, name = 'statement.csv', more = {}) => change({ id: 'impFile', files: [{ name, size: Buffer.byteLength(text, 'utf8'), text, ...more }] });
  const html = () => dom.mount.innerHTML;
  const toast = () => dom.document.getElementById('msgText').textContent;
  return { main, dom, state, seen, events, opened, reads, net, show, reload, press, tap, change, type, pick, html, toast, done: () => ui.hideMsg() };
}

test('the api has the three calls: the view is a GET, the preview and the import are signed POSTs that carry their fields as they are', async () => {
  const { LedgerAPI } = await load('app/core/api.js');
  const realFetch = globalThis.fetch;
  const seen = [];
  try {
    globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
    LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 60000).toISOString() });
    globalThis.fetch = async (url, options = {}) => { seen.push({ url, options }); return { ok: true, json: async () => ({ ok: true, data: {} }) }; };
    await LedgerAPI.viewImport();
    await LedgerAPI.previewImport({ account_id: 'a', text: 'x,"y"\n' });
    await LedgerAPI.commitImport({ account_id: 'a', text: 'x', rows: [{ n: 0 }], request_id: 'r' });
    assert.match(seen[0].url, /action=view_import/);
    assert.deepEqual([seen[1].options.method, JSON.parse(seen[1].options.body)], ['POST', { action: 'preview_import', account_id: 'a', text: 'x,"y"\n', token: 'tok' }]);
    assert.deepEqual([seen[2].options.method, JSON.parse(seen[2].options.body)], ['POST', { action: 'commit_import', account_id: 'a', text: 'x', rows: [{ n: 0 }], request_id: 'r', token: 'tok' }]);
  } finally {
    globalThis.fetch = realFetch;
    LedgerAPI.setSession(null);
  }
});

test('Import is a screen opened from Transactions, not an entry in the navigation; the page lists its module', async () => {
  const [{ SECTIONS }, { FORMS }] = await Promise.all([load('app/sections/sections.js'), load('app/sections/forms.js')]);
  const { hasIcon } = await load('_shared/icons.js');
  assert.equal(SECTIONS.some(section => section.key === 'import'), false);
  assert.deepEqual(FORMS.map(form => [form.key, form.parent, hasIcon(form.icon), typeof form.render]), [['add', 'transactions', true, 'function'], ['import', 'transactions', true, 'function'], ['reconcile', 'accounts', true, 'function']]);   // Reconcile joined in 0.32, the form a transaction is added in in 0.39
  const nav = read('app/core/nav.js');
  assert.ok(nav.includes('SECTIONS.find(s => s.key === key) ?? FORMS.find(s => s.key === key)'));
  assert.ok(nav.includes("store.set('section', section.parent ?? section.key)"));   // reopened, the app is on Transactions
  assert.ok(nav.includes('_byKey(state.section)?.parent ?? state.section'));         // and the navigation shows Transactions meanwhile
  assert.match(read('app/index.html'), /'sections\/forms\.js', 'sections\/goals\.js', 'sections\/home\.js', 'sections\/import\.js'/);
  assert.ok(read('app/main.js').includes("state.import = { ...state.import, status: 'idle', data: null, message: '' };"));
});

test('Transactions draws the server\u2019s actions as buttons above the list, and none when the server sends none', async () => {
  const { screenActions } = await load('app/sections/transactions.js');
  const html = screenActions({ actions: [{ key: 'import', label: 'Import <statement>', icon: 'doc', section: 'import' }] });
  assert.match(html, /^<div class="ctl tx-act"><button type="button" data-go="import"><svg/);
  assert.ok(html.includes('Import &lt;statement&gt;</button>'));
  assert.deepEqual([screenActions({}), screenActions({ actions: [] }), screenActions(null)], ['', '', '']);
  const source = sectionSource('transactions');
  // Since 0.41 they are the right-hand side of the one toolbar row, after the kind and the search.
  assert.ok(source.includes("screenActions(d, t.exporting === true, t.more === true), { className: 'tx-filter' })"));
  assert.ok(source.includes("if (b !== null && b.dataset.go !== undefined) { document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: b.dataset.go } })); return; }"));
  assert.equal(/Import statement/.test(source), false);
});

test('the setup form is the server\u2019s: accounts, words and limits; a file is read as text and nothing is sent until Preview', async () => {
  const s = server();
  const ui = await screen(s);
  await ui.show();
  const d = ui.state.import.data;
  assert.deepEqual(ui.seen.map(body => body.action), ['view_import']);
  for (const text of [d.title, d.intro, d.account_label, d.file_label, d.file_hint, d.preview_label, d.back_label]) assert.ok(ui.html().includes(text.replace(/&/g, '&amp;')), text);
  assert.ok(ui.html().includes(`<option value="${s.ids.bank}" selected>Monzo &lt;b&gt; \u00b7 Current \u00b7 GBP</option>`));
  assert.equal(ui.html().includes('Monzo <b>'), false);
  assert.match(ui.html(), /<input id="impFile" type="file" accept="\.csv,text\/csv,text\/plain">/);
  assert.match(ui.html(), /id="impPreview" class="primary" disabled>/);
  await ui.pick(STATEMENT, '<i>dec</i>.csv');
  assert.deepEqual(ui.seen.map(body => body.action), ['view_import']);   // choosing a file sends nothing
  // The field shows its own file name, so the form is not drawn again: only the button is let go.
  assert.equal(ui.dom.document.getElementById('impPreview').disabled, false);
  assert.equal(ui.html().includes('Chosen:'), false);
  // Drawn again (the app came back to this screen), the field is empty and the screen says which file it holds.
  await ui.reload();
  assert.ok(ui.html().includes('Chosen: &lt;i&gt;dec&lt;/i&gt;.csv'));
  assert.match(ui.html(), /id="impPreview" class="primary">/);
  await ui.press({ id: 'impPreview' });
  assert.deepEqual(ui.seen.at(-1), { action: 'preview_import', account_id: s.ids.bank, text: STATEMENT });   // the text as it was read
  // Back goes where the server says.
  await ui.press({ dataset: { go: d.back_section } });
  assert.deepEqual(ui.opened, ['transactions']);
  ui.done();
});

test('a file far over the server\u2019s limit is not read, a file that cannot be read says so, and a refusal shows above the form: all in the server\u2019s words', async () => {
  const s = server();
  const ui = await screen(s);
  await ui.show();
  const d = ui.state.import.data;
  await ui.pick('x', 'huge.csv', { size: d.limits.max_chars * 4 + 1 });
  assert.deepEqual([ui.reads.length, ui.state.import.text], [0, '']);
  assert.ok(ui.html().includes(`<div class="msg err" role="alert">`) && ui.html().includes(d.too_large_text));
  await ui.pick('x', 'gone.csv', { broken: true });
  assert.ok(ui.html().includes(d.file_failed_text));
  // The server refuses what the screen let through, and the file stays chosen.
  await ui.pick('Date,Description,Amount\n01/12/2026,"open,-1.00\n', 'odd.csv');
  await ui.press({ id: 'impPreview' });
  assert.ok(ui.html().includes(s.runtime.ctx.errorMessage_('import_unreadable')));
  assert.deepEqual([ui.state.import.fileName, ui.state.import.preview], ['odd.csv', null]);
  assert.ok(ui.html().includes('Chosen: odd.csv'));
  ui.done();
});

test('the preview draws every row as the server sent it, escaped, ticked as the server said, with the server\u2019s reasons', async () => {
  const s = server();
  const ui = await screen(s);
  await ui.show();
  await ui.pick(STATEMENT);
  await ui.press({ id: 'impPreview' });
  const p = ui.state.import.preview;
  const html = ui.html();
  assert.ok(html.includes(p.summary.replace('<b>', '&lt;b&gt;')));
  assert.equal(html.includes('<img src=x'), false);
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;Caf\u00e9&quot;'));
  assert.equal((html.match(/class="imp-row/g) ?? []).length, 6);
  // Ticked: the one row the server suggested a category for. The broken row cannot be ticked at all.
  assert.deepEqual(p.rows.map(row => ui.state.import.choices[row.n].selected), [true, false, false, false, false, false]);
  assert.match(html, /data-tick="0" aria-label="Import this row" checked>/);
  assert.match(html, /data-tick="5" aria-label="Import this row" disabled>/);
  assert.ok(html.includes('Tue 1 Dec 2026 \u00b7 Groceries'));                                   // the category's name, from the server's list
  assert.ok(html.includes(`Wed 2 Dec 2026 \u00b7 ${p.category_required_text}`));
  assert.ok(html.includes('soon \u00b7 The date could not be read.'));
  assert.ok(html.includes('<span class="badge b-warning">Cannot be imported</span>'));
  assert.ok(html.includes('<div class="amt pos">+\u00a32,400.00</div>'));
  assert.ok(html.includes('>Import 1 selected</button>'));
  assert.equal((html.match(/data-act="commit"/g) ?? []).length, 2);   // above the rows and under them
  // The columns are the server's lists, with what it detected chosen.
  assert.ok(html.includes('<details class="fold imp-map">'));
  assert.ok(html.includes('<select id="impMap_amount" data-map="amount"><option value="">Not in this file</option><option value="0">Date</option><option value="1">Description</option><option value="2" selected>Amount</option></select>'));
  assert.ok(html.includes('<option value="dmy" selected>Day first: 31/12/2026</option>'));
  ui.done();
});

test('a row opens to the server\u2019s category list; choosing one ticks it; the same category can be given to every row with its description', async () => {
  const s = server();
  const ui = await screen(s);
  await ui.show();
  await ui.pick(STATEMENT);
  await ui.press({ id: 'impPreview' });
  const imp = () => ui.state.import;
  // Ticking a row that has no category does not tick it: it opens, and the server says what is missing.
  await ui.change({ dataset: { tick: '1' }, checked: true });
  assert.deepEqual([imp().choices[1].selected, imp().open], [false, 1]);
  assert.match(ui.html(), /<select id="imp1Cat" data-cat="1"><option value="">Choose a category<\/option><optgroup label="Spending \u00b7 Housing">/);
  assert.ok(ui.html().includes(`<p class="hint">${imp().preview.category_required_text}</p>`));
  assert.equal(ui.html().includes('data-all="1"'), false);
  await ui.change({ dataset: { cat: '1' }, value: 'coffee-snacks' });
  assert.deepEqual([imp().choices[1].selected, imp().choices[1].subcategory_key, imp().choices[2].selected], [true, 'coffee-snacks', false]);
  assert.match(ui.html(), /<input id="imp1Payee" data-payee="1" list="impPayees" autocomplete="off" autocapitalize="words" maxlength="80"/);
  assert.ok(ui.html().includes('<datalist id="impPayees"><option value="Tesco"></option></datalist>'));
  await ui.type(1, 'Corner Coffee');
  assert.equal(imp().choices[1].payee_name, 'Corner Coffee');
  // The other row with this description gets the category, and is ticked.
  assert.ok(ui.html().includes(`data-all="1">`) && ui.html().includes(imp().preview.apply_all_label));
  await ui.press({ dataset: { all: '1' } });
  assert.deepEqual([imp().choices[2].selected, imp().choices[2].subcategory_key, imp().choices[2].payee_name, imp().choices[3].subcategory_key], [true, 'coffee-snacks', 'Corner Coffee', '']);
  assert.ok(ui.html().includes('>Import 3 selected</button>'));
  // A transfer asks for the other account, from the server's list, and has no payee field.
  await ui.tap(3);
  await ui.change({ dataset: { cat: '3' }, value: 'move-money' });
  assert.match(ui.html(), /<label for="imp3Other">To<\/label><select id="imp3Other" data-other="3"><option value="">Choose an account<\/option><option value="[0-9a-f-]{36}">Pot<\/option><\/select>/);
  assert.equal(ui.html().includes('id="imp3Payee"'), false);
  await ui.change({ dataset: { other: '3' }, value: s.ids.pot });
  assert.equal(imp().choices[3].other_account_id, s.ids.pot);
  // Taking the category away unticks the row; unticking by hand is kept.
  await ui.change({ dataset: { cat: '3' }, value: '' });
  assert.deepEqual([imp().choices[3].selected, imp().choices[3].other_account_id], [false, '']);
  await ui.change({ dataset: { tick: '0' }, checked: false });
  assert.equal(imp().choices[0].selected, false);
  assert.ok(ui.html().includes('>Import 2 selected</button>'));
  await ui.tap(3);
  assert.equal(imp().open, null);
  ui.done();
});

test('Import sends the file again with every row\u2019s choice and one id, shows the server\u2019s sentence, and reloads; the next preview finds them all recorded', async () => {
  const s = server();
  const ui = await screen(s);
  await ui.show();
  await ui.pick(STATEMENT);
  await ui.press({ id: 'impPreview' });
  await ui.change({ dataset: { cat: '1' }, value: 'coffee-snacks' });
  await ui.type(1, 'Corner Coffee');
  await ui.press({ dataset: { all: '1' } });
  const requestId = ui.state.import.requestId;
  assert.match(requestId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const previewId = ui.state.import.preview.preview_id;
  await ui.press({ dataset: { act: 'commit' } });
  const sent = ui.seen.find(body => body.action === 'commit_import');
  assert.deepEqual(Object.keys(sent).sort(), ['account_id', 'action', 'mapping', 'preview_id', 'request_id', 'rows', 'text']);
  assert.deepEqual([sent.text, sent.preview_id, sent.request_id, sent.rows.length], [STATEMENT, previewId, requestId, 6]);
  assert.deepEqual(sent.rows.slice(0, 3), [
    { n: 0, selected: true, subcategory_key: 'groceries', payee_name: 'Tesco', other_account_id: '' },
    { n: 1, selected: true, subcategory_key: 'coffee-snacks', payee_name: 'Corner Coffee', other_account_id: '' },
    { n: 2, selected: true, subcategory_key: 'coffee-snacks', payee_name: 'Corner Coffee', other_account_id: '' },   // the payee went with the category
  ]);
  for (const row of sent.rows) assert.deepEqual(Object.keys(row), ['n', 'selected', 'subcategory_key', 'payee_name', 'other_account_id']);   // nothing of the row itself
  const sentence = 'Imported 3 transactions into Monzo <b>. 2 without a category and 1 that could not be imported were left out. 1 new payee added. Monzo <b> is now \u00a3971.50.';
  assert.equal(ui.state.import.done, sentence);
  assert.deepEqual(ui.events, [null]);
  assert.equal(s.rows().length, 4);
  // The screen is back at the start, with the sentence and nothing of the file.
  await ui.reload();
  assert.deepEqual([ui.state.import.text, ui.state.import.preview, ui.state.import.requestId, ui.state.import.done], ['', null, null, sentence]);
  assert.ok(ui.html().includes('Monzo &lt;b&gt; is now \u00a3971.50.') && ui.html().includes('<div class="msg ok" role="status">'));
  // The same file again: everything imported is a duplicate, and nothing is ticked.
  await ui.pick(STATEMENT);
  assert.equal(ui.state.import.done, '');
  await ui.press({ id: 'impPreview' });
  assert.notEqual(ui.state.import.requestId, requestId);
  assert.deepEqual(ui.state.import.preview.rows.map(row => row.status), ['duplicate', 'duplicate', 'duplicate', 'new', 'new', 'invalid']);
  assert.match(ui.html(), />Import 0 selected<\/button>/);
  assert.match(ui.html(), /data-act="commit" disabled>/);
  ui.done();
});

test('a lost answer keeps everything on screen, and importing again sends the same id: the server answers that it is already imported', async () => {
  const s = server();
  const ui = await screen(s);
  await ui.show();
  await ui.pick(STATEMENT);
  await ui.press({ id: 'impPreview' });
  const requestId = ui.state.import.requestId;
  ui.net.lost = 'commit_import';
  await ui.press({ dataset: { act: 'commit' } });
  assert.equal(s.rows().length, 2);                                          // the server did import it
  assert.deepEqual(ui.events, [{ keepForms: true }]);
  await ui.reload();
  assert.notEqual(ui.state.import.preview, null);
  assert.ok(ui.html().includes('<div class="msg err" role="alert">') && ui.html().includes('>Import 1 selected</button>'));
  await ui.press({ dataset: { act: 'commit' } });
  const sends = ui.seen.filter(body => body.action === 'commit_import');
  assert.deepEqual(sends.map(body => body.request_id), [requestId, requestId]);
  assert.equal(s.rows().length, 2);
  assert.match(ui.state.import.done, /^Already imported, so nothing was added again\. Imported 1 transaction/);
  ui.done();
});

test('a refused import shows the server\u2019s sentence above the rows, opens the row it names and keeps every choice', async () => {
  const s = server();
  const ui = await screen(s);
  await ui.show();
  await ui.pick(STATEMENT);
  await ui.press({ id: 'impPreview' });
  await ui.change({ dataset: { cat: '4' }, value: 'move-money' });            // a transfer in, with no other account chosen
  // The page takes the tick off such a row since 0.42, so it is no longer sent like this; the server's refusal is still shown if it is.
  assert.equal(ui.state.import.choices[4].selected, false);
  ui.state.import.choices[4].selected = true;
  const before = JSON.stringify(ui.state.import.choices);
  await ui.press({ dataset: { act: 'commit' } });
  assert.equal(s.rows().length, 1);
  assert.deepEqual(ui.events, []);
  assert.match(ui.state.import.error, /^Row 5 \(Sun 13 Dec 2026, \+\u00a32,400\.00\): .+ Nothing was imported\.$/);
  assert.ok(ui.html().indexOf('class="msg err"') < ui.html().indexOf('class="card imp-list"'));
  assert.deepEqual([ui.state.import.open, JSON.stringify(ui.state.import.choices)], [4, before]);
  assert.ok(ui.html().includes('id="imp4Other"'));
  ui.done();
});

test('changing a column, the date format or the signs asks the server for the preview again with the mapping; unknown columns show only the mapping', async () => {
  const s = server();
  const ui = await screen(s);
  await ui.show();
  await ui.pick('01/12/2026,Bakery,2.50\n02/12/2026,Bakery,2.75\n', 'plain.csv');
  await ui.press({ id: 'impPreview' });
  const p = ui.state.import.preview;
  assert.equal(p.needs_mapping, true);
  assert.ok(ui.html().includes('<div class="msg warn" role="status">') && ui.html().includes(p.mapping_text));
  assert.ok(ui.html().includes('<details class="fold imp-map" open>'));
  assert.equal(ui.html().includes('data-act="commit"'), false);
  assert.ok(ui.html().includes('<option value="1">Column 2 (Bakery)</option>'));
  await ui.change({ dataset: { map: 'date' }, value: '0' });
  await ui.change({ dataset: { map: 'description' }, value: '1' });
  await ui.change({ dataset: { map: 'amount' }, value: '2' });
  const asked = ui.seen.filter(body => body.action === 'preview_import');
  assert.equal(asked.length, 4);
  assert.deepEqual([asked[3].mapping.date, asked[3].mapping.description, asked[3].mapping.amount, asked[3].text], ['0', '1', '2', '01/12/2026,Bakery,2.50\n02/12/2026,Bakery,2.75\n']);
  assert.deepEqual(ui.state.import.preview.rows.map(row => row.direction), ['in', 'in']);
  await ui.change({ dataset: { map: 'flip' }, type: 'checkbox', checked: true });
  assert.deepEqual([ui.state.import.mapping.flip, ...ui.state.import.preview.rows.map(row => row.direction)], [true, 'out', 'out']);
  assert.ok(ui.html().includes('data-map="flip" checked>') && ui.html().includes('<details class="fold imp-map" open>'));
  await ui.change({ dataset: { map: 'date_format' }, value: 'mdy' });
  assert.deepEqual(ui.state.import.preview.rows.map(row => row.date), ['2026-01-12', '2026-02-12']);
  // Choose another file: back to the start, the account still chosen.
  await ui.press({ dataset: { act: 'reset' } });
  assert.deepEqual([ui.state.import.preview, ui.state.import.text, ui.state.import.account], [null, '', s.ids.bank]);
  assert.ok(ui.html().includes('id="impFile"'));
  ui.done();
});

test('with no open account the screen says so in the server\u2019s words and offers the way to add one', async () => {
  const clock = { now: Date.parse('2026-12-21T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  runtime.post({ action: 'seed_lookups' });
  const ui = await screen({ runtime });
  await ui.show();
  const d = ui.state.import.data;
  assert.ok(ui.html().includes(d.account_empty_text) && ui.html().includes(d.accounts_link));
  assert.equal(ui.html().includes('id="impFile"'), false);
  await ui.press({ dataset: { go: d.accounts_section } });
  assert.deepEqual(ui.opened, ['accounts']);
  ui.done();
});

test('the section holds no rule about a statement and no words of its own', () => {
  const source = read('app/sections/import.js');
  const code = source.split('\n').filter(line => !/^\s*\/\//.test(line)).join('\n');
  // The file is never taken apart, compared or computed with: it is read and sent.
  assert.equal(/parseCsv|\.split\(|\.match\(|RegExp|parseFloat|parseInt|toLowerCase|toUpperCase|localeCompare|new Date|Date\.parse|Intl\.|toFixed|\.sort\(|\.reduce\(|Math\./.test(code), false);
  assert.equal(/\/[^/\n]+\/[gimsuy]*\.test\(/.test(code), false);
  assert.equal((code.match(/imp\.text|\.text\b/g) ?? []).every(use => use === 'imp.text' || use === '.text'), true);
  assert.equal(/text\.(length|slice|trim|replace|indexOf|includes|charAt)/.test(code), false);
  // No status, direction or category is named here: they are whatever the server sends.
  assert.equal(/'(new|duplicate|invalid|out|in|dmy|mdy|ymd|spending|income|transfer)'/.test(code), false);
  assert.equal(/fetch\(|XMLHttpRequest|getElementById/.test(code), false);
  // Words: every piece of text between tags is a server value. The one sentence written here is the
  // retry button of a screen whose words never arrived.
  const words = [...code.matchAll(/>\s*([A-Za-z][A-Za-z ,.'\u2019:]{2,})\s*</g)].map(match => match[1]);
  assert.deepEqual(words, []);
  const quoted = [...code.matchAll(/['"`]([A-Z][A-Za-z ,.\u2026]* [A-Za-z ,.\u2026]+)['"`]/g)].map(match => match[1]);
  assert.deepEqual(quoted, ['Try again']);
  // Everything from the server or the user goes through esc() on its way into the page.
  // A value is never put into the page bare: only the row's number (an integer the screen checked) is.
  const bare = [...code.matchAll(/\$\{\s*([A-Za-z_][\w.?]*(?:\[[^\]]+\])?)\s*\}/g)].map(match => match[1]).filter(name => name.includes('.'));
  assert.deepEqual([...new Set(bare)], ['row.n']);
  assert.ok((code.match(/esc\(/g) ?? []).length >= 30);
});
