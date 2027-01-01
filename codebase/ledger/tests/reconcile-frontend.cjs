// Version 0.32, browser side: the Reconcile screen and what Accounts shows of
// it. The server works out every balance, decides whether they agree, writes
// every sentence and says whether it may be recorded. The screen sends the
// date and the balance as typed and draws what comes back.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const { stubDom } = require('./support/stub-dom.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));
const settle = async (turns = 12) => { for (let n = 0; n < turns; n++) await new Promise(resolve => setImmediate(resolve)); };

const NASTY = '<img src=x onerror=alert(1)> & "Caf\u00e9"';
const ESCAPED = '&lt;img src=x onerror=alert(1)&gt; &amp; &quot;Caf\u00e9&quot;';

// A bank account whose name and whose payee are markup, a card and an investment.
// The bank: opening 1,000.00 · 5 Nov −50.00 · 30 Nov −12.40 · 10 Dec −37.60.
function server() {
  const clock = { now: Date.parse('2026-12-21T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  post({ action: 'seed_lookups' });
  const add = fields => post({ action: 'create_account', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields }).id;
  const ids = { bank: add({ name: NASTY, opening_balance: '1000' }), card: add({ name: 'Barclaycard', subtype_key: 'credit-card', opening_balance: '-400' }), fund: add({ name: 'ISA', subtype_key: 'stocks-shares', opening_balance: '100' }) };
  const spend = (amount, at, more = {}) => post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: amount, occurred_at: at, ...more });
  const tx = { first: spend('50', '2026-11-05T12:00', { payee_name: NASTY, description: NASTY }), odd: spend('12.40', '2026-11-30T18:00', { payee_name: 'Corner Shop' }), later: spend('37.60', '2026-12-10T12:00') };
  const rows = () => { const sheet = runtime.sheets.find(entry => entry.name === 'reconciliations'); if (sheet === undefined) return []; const [headers, ...lines] = sheet.rows; return lines.map(line => Object.fromEntries(headers.map((h, i) => [h, line[i]]))); };
  return { runtime, clock, ids, tx, post, rows };
}

// The screen in node. `lost` makes the next answer to that action go missing
// after the server has acted on it; `answer` may change what an action answers.
async function screen(s, hooks = {}) {
  const main = await load('app/main.js');   // before there is a document: it must not start itself
  const dom = stubDom([...read('app/index.html').matchAll(/ id="([\w-]+)"/g)].map(match => match[1]).concat(['loadingOverlay', 'loadingCancel', 'loadingText', 'busyBar']));
  globalThis.document = dom.document;
  globalThis.window = { scrollTo() {} };
  globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, userAgent: 'test' }, configurable: true });
  const seen = [], events = [], opened = [];
  const net = { lost: '' };
  globalThis.fetch = async (url, options = {}) => {
    const body = options.method === 'POST' ? JSON.parse(options.body) : Object.fromEntries(new URL(url).searchParams);
    for (const name of ['token', 'ip', 'city', 'country', 'ua']) delete body[name];
    seen.push({ method: options.method ?? 'GET', ...body });
    let answer = JSON.parse(JSON.stringify(options.method === 'POST' ? s.runtime.post(body) : s.runtime.get(body)));
    if (typeof hooks.answer === 'function') answer = hooks.answer(body.action, answer) ?? answer;
    if (net.lost === body.action) { net.lost = ''; throw new TypeError('Failed to fetch'); }
    return { ok: true, json: async () => answer };
  };
  const [{ state }, { LedgerAPI }, paint, { SECTIONS }, { FORMS }, rec, acc, ui] = await Promise.all([load('app/core/state.js'), load('app/core/api.js'), load('app/core/paint.js'),
    load('app/sections/sections.js'), load('app/sections/forms.js'), load('app/sections/reconcile.js'), load('app/sections/accounts.js'), load('_shared/ui.js')]);
  LedgerAPI.onBusy(() => {}, () => {});
  LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 3600000).toISOString(), meta: {} });
  LedgerAPI.forget();
  paint.nameSections([...SECTIONS, ...FORMS]);
  Object.assign(state, { locked: false, moreOpen: false, section: 'reconcile' });
  state.reconcile = { status: 'idle', data: null, message: '', account: '', date: null, balance: '', replace: false, preview: null, error: '', busy: false, requestId: null, done: '' };
  Object.assign(state.accounts, { status: 'idle', data: null, message: '', open: null, form: null, valuing: null });
  rec.startReconcile(state, s.ids.bank);
  dom.document.addEventListener('lg:reload', event => events.push(event.detail ?? null));
  dom.document.addEventListener('lg:open', event => opened.push(event.detail.section));
  const show = async () => { state.section = 'reconcile'; paint.draw('reconcile', rec.renderReconcile, dom.mount); await settle(); };
  const accounts = async () => { state.section = 'accounts'; paint.draw('accounts', acc.renderAccounts, dom.mount); await settle(); };
  // What main.js does on lg:reload, for this screen.
  const reload = async () => { LedgerAPI.forget(); state.reconcile = { ...state.reconcile, status: 'idle', data: null, message: '', preview: null }; await show(); };
  const fire = async (root, type, event) => { for (const fn of dom.document.getElementById(root)?.listeners[type] ?? []) fn(event); await settle(); };
  const press = (fields, root = 'recRoot') => { const b = { id: '', dataset: {}, ...fields }; return fire(root, 'click', { target: { closest: selector => (selector === 'button' ? b : null), dataset: {}, classList: { contains: () => false } }, preventDefault() {} }); };
  const type = (id, value) => fire('recRoot', 'input', { target: { id, value } });
  const tick = checked => fire('recRoot', 'change', { target: { id: 'recReplace', checked } });
  const compare = () => fire('recRoot', 'submit', { preventDefault() {} });
  const html = () => dom.mount.innerHTML;
  const text = () => html().replace(/<svg[\s\S]*?<\/svg>/g, '');
  return { main, dom, state, seen, events, opened, net, rec, show, accounts, reload, press, type, tick, compare, html, text, done: () => ui.hideMsg(), hooks };
}

test('the api has the three calls: the form is a GET, the comparison and the save are signed POSTs that carry their fields as they are', async () => {
  const { LedgerAPI } = await load('app/core/api.js');
  const realFetch = globalThis.fetch;
  const seen = [];
  try {
    globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, userAgent: 'test' }, configurable: true });
    LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 60000).toISOString() });
    globalThis.fetch = async (url, options = {}) => { seen.push({ url, options }); return { ok: true, json: async () => ({ ok: true, data: {} }) }; };
    await LedgerAPI.viewReconcile('acc-1');
    await LedgerAPI.previewReconcile({ account_id: 'a', statement_date: '2026-11-30', statement_balance: ' 2,637.60 ' });
    await LedgerAPI.saveReconciliation({ account_id: 'a', statement_date: '2026-11-30', statement_balance: '2637.60', replace: false, request_id: 'r' });
    assert.match(seen[0].url, /action=view_reconcile&account_id=acc-1/);
    // The balance never goes in an address.
    assert.equal(seen.some(call => /2637|2,637/.test(call.url)), false);
    assert.deepEqual([seen[1].options.method, JSON.parse(seen[1].options.body)], ['POST', { action: 'preview_reconcile', account_id: 'a', statement_date: '2026-11-30', statement_balance: ' 2,637.60 ', token: 'tok' }]);
    assert.deepEqual([seen[2].options.method, JSON.parse(seen[2].options.body)], ['POST', { action: 'save_reconciliation', account_id: 'a', statement_date: '2026-11-30', statement_balance: '2637.60', replace: false, request_id: 'r', token: 'tok' }]);
  } finally {
    globalThis.fetch = realFetch;
    LedgerAPI.setSession(null);
  }
});

test('Reconcile is a screen opened from Accounts, not an entry in the navigation; the page lists its module', async () => {
  const [{ SECTIONS }, { FORMS }] = await Promise.all([load('app/sections/sections.js'), load('app/sections/forms.js')]);
  const { hasIcon } = await load('_shared/icons.js');
  assert.equal(SECTIONS.some(section => section.key === 'reconcile'), false);
  const form = FORMS.find(entry => entry.key === 'reconcile');
  assert.deepEqual([form.parent, hasIcon(form.icon), typeof form.render], ['accounts', true, 'function']);
  assert.match(read('app/index.html'), /'sections\/reconcile\.js', 'sections\/recurring\.js'/);
  const main = read('app/main.js');
  assert.ok(main.includes("state.reconcile = { ...state.reconcile, status: 'idle', data: null, message: '', preview: null };"));
  assert.ok(main.includes("s.reconcile.error = '';"));
  assert.match(main, /const VIEWS = \[[^\]]*'reconcile'\]/);
});

test('the form is the server\u2019s: its words, its date and its limits, every one escaped; nothing is compared until Compare', async () => {
  const s = server();
  const ui = await screen(s);
  try {
    await ui.show();
    const d = ui.state.reconcile.data;
    assert.deepEqual(ui.seen, [{ method: 'GET', action: 'view_reconcile', account_id: s.ids.bank }]);
    for (const text of [d.title, d.date.label, d.balance.label, d.balance.hint, d.notes[0].text, d.check_label, d.back.label]) assert.ok(ui.html().includes(text), text);
    assert.ok(ui.html().includes(`Check that ${ESCAPED} in Ledger`));
    assert.equal(ui.text().includes('<img'), false);
    assert.match(ui.html(), /<input id="recDate" type="date" value="2026-11-30" min="2026-07-24" max="2026-12-21">/);
    assert.match(ui.html(), /<input id="recBalance" autocomplete="off" value="">/);
    assert.match(ui.html(), /<button type="submit" class="primary" id="recCheck"><svg/);
    assert.equal(ui.html().includes('id="recResult"'), false);
    assert.equal(ui.html().includes('id="recSave"'), false);
    // Back goes where the server says.
    await ui.press({ dataset: { go: d.back.section } });
    assert.deepEqual(ui.opened, ['accounts']);
  } finally { ui.done(); }
});

test('Compare sends what was typed, untouched, and draws the server\u2019s verdict: a match can be recorded, a difference cannot', async () => {
  const s = server();
  const ui = await screen(s);
  try {
    await ui.show();
    await ui.type('recBalance', ' 937.60 ');
    ui.seen.length = 0;
    await ui.compare();
    // The date is the server's suggestion, the balance is what was typed: the screen parses nothing.
    assert.deepEqual(ui.seen, [{ method: 'POST', action: 'preview_reconcile', account_id: s.ids.bank, statement_date: '2026-11-30', statement_balance: ' 937.60 ' }]);
    const p = ui.state.reconcile.preview;
    assert.equal(p.matches, true);
    assert.match(ui.html(), /<div class="card narrow rec" id="recResult"><div class="msg ok"/);
    for (const text of [p.status_text, p.facts[0].label, p.facts[0].text, p.facts[2].label, p.list_title, p.start.label, p.start.balance_text, p.end.label, p.save_label]) assert.ok(ui.html().includes(text), text);
    assert.match(ui.html(), /<button type="button" class="primary" id="recSave"><svg/);
    // The list, in the server's order, with its words; the payee that is markup is text.
    assert.deepEqual([...ui.text().matchAll(/<div class="amt [a-z]*">([^<]+)<small>([^<]+)<\/small>/g)].map(match => [match[1], match[2]]), p.rows.map(row => [row.amount_text, row.balance_text]));
    assert.ok(ui.html().includes(`<div class="t">${ESCAPED}</div>`));
    assert.equal(ui.text().includes('<img'), false);
    assert.equal(s.rows().length, 0, 'comparing records nothing');

    // A difference: the warning, the hint, the ways to correct it, and no way to record it.
    await ui.type('recBalance', '950');
    assert.equal(ui.state.reconcile.preview, null, 'what was compared is put away when the balance changes');
    assert.equal(ui.html().includes('id="recResult"'), false);
    await ui.compare();
    const q = ui.state.reconcile.preview;
    assert.equal(q.matches, false);
    assert.match(ui.html(), /id="recResult"><div class="msg warn"/);
    assert.ok(ui.html().includes(q.status_text) && ui.html().includes(q.hint));
    assert.equal(ui.html().includes('id="recSave"'), false);
    assert.match(ui.html(), /<b class="neg">\u2212\u00a312\.40<\/b>/);
    for (const link of q.links) assert.ok(ui.html().includes(`data-go="${link.section}"`) && ui.html().includes(link.label), link.section);
    await ui.press({ dataset: { go: 'add' } });
    assert.deepEqual(ui.opened, ['add']);
    // A date typed is sent as typed.
    await ui.type('recDate', '2026-12-10');
    ui.seen.length = 0;
    await ui.compare();
    assert.deepEqual([ui.seen[0].statement_date, ui.seen[0].statement_balance], ['2026-12-10', '950']);
  } finally { ui.done(); }
});

test('a refusal is the server\u2019s sentence above the form, with what was typed still there', async () => {
  const s = server();
  const ui = await screen(s);
  try {
    await ui.show();
    await ui.compare();
    assert.match(ui.html(), /<div class="msg err" role="alert">/);
    assert.ok(ui.html().includes('Enter the closing balance the statement shows.'));
    await ui.type('recBalance', 'about <b>900</b>');
    assert.equal(ui.state.reconcile.error, '');
    await ui.compare();
    assert.ok(ui.html().includes('Enter a number like 12.50'));
    assert.ok(ui.html().includes('value="about &lt;b&gt;900&lt;/b&gt;"'));
    await ui.type('recDate', '2027-01-31');
    await ui.type('recBalance', '1');
    await ui.compare();
    assert.ok(ui.html().includes('A statement cannot close in the future. Enter a date up to today.'));
    assert.ok(ui.html().includes('value="2027-01-31"'));
    assert.equal(ui.html().includes('id="recResult"'), false);
  } finally { ui.done(); }
});

test('recording sends exactly what was compared with its own id, shows the server\u2019s sentence, and asks every screen to load again', async () => {
  const s = server();
  const ui = await screen(s);
  try {
    await ui.show();
    await ui.type('recBalance', '937.60');
    await ui.compare();
    const id = ui.state.reconcile.requestId;
    assert.match(id, /^[0-9a-f-]{36}$/);
    ui.seen.length = 0;
    await ui.press({ id: 'recSave' });
    assert.deepEqual(ui.seen[0], { method: 'POST', action: 'save_reconciliation', account_id: s.ids.bank, statement_date: '2026-11-30', statement_balance: '937.60', replace: false, request_id: id });
    assert.equal(s.rows().length, 1);
    assert.deepEqual(ui.events, [null]);
    await ui.reload();
    assert.match(ui.html(), /<div class="msg ok" role="status">/);
    assert.ok(ui.html().includes(`${ESCAPED} is reconciled to 30 Nov 2026 at \u00a3937.60.`));
    assert.equal(ui.text().includes('<img'), false);
    assert.equal(ui.html().includes('id="recForm"'), false);
    // From there: back to Accounts, or another date with an empty form.
    await ui.press({ id: 'recAgain' });
    assert.match(ui.html(), /<input id="recDate" type="date" value="2026-12-21"/);
    assert.match(ui.html(), /<input id="recBalance" autocomplete="off" value="">/);
    assert.ok(ui.html().includes('Last reconciled to 30 Nov 2026 at \u00a3937.60.'));
  } finally { ui.done(); }
});

test('a save whose answer was lost keeps everything, and pressing again sends the same id: one row', async () => {
  const s = server();
  const ui = await screen(s);
  try {
    await ui.show();
    await ui.type('recBalance', '937.60');
    await ui.compare();
    const id = ui.state.reconcile.requestId;
    ui.net.lost = 'save_reconciliation';
    await ui.press({ id: 'recSave' });
    assert.equal(s.rows().length, 1, 'the server recorded it');
    assert.equal(ui.state.reconcile.done, '');
    assert.ok(ui.state.reconcile.error.length > 0);
    assert.ok(ui.html().includes('id="recSave"'), 'the comparison and its button are still there');
    assert.deepEqual([ui.state.reconcile.requestId, ui.state.reconcile.balance], [id, '937.60']);
    ui.seen.length = 0;
    await ui.press({ id: 'recSave' });
    assert.equal(ui.seen[0].request_id, id);
    assert.equal(s.rows().length, 1);
    assert.match(ui.state.reconcile.done, /^Already recorded: /);
  } finally { ui.done(); }
});

test('a save the server refuses shows its sentence and the comparison as it now stands: the page never decides that it matched', async () => {
  const s = server();
  const ui = await screen(s);
  try {
    await ui.show();
    await ui.type('recBalance', '937.60');
    await ui.compare();
    assert.ok(ui.html().includes('id="recSave"'));
    // A transaction changes on another device before Record is pressed.
    s.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: s.ids.bank, from_amount: '7.60', occurred_at: '2026-11-20T12:00' });
    ui.seen.length = 0;
    await ui.press({ id: 'recSave' });
    assert.deepEqual(ui.seen.map(call => call.action), ['save_reconciliation', 'preview_reconcile']);
    assert.equal(s.rows().length, 0);
    assert.ok(ui.html().includes('Ledger is \u00a37.60 lower than the statement on 30 Nov 2026. Nothing was recorded: correct the transactions, then compare again.'));
    assert.equal(ui.html().includes('id="recSave"'), false);
    assert.match(ui.html(), /id="recResult"><div class="msg warn"/);
    assert.deepEqual(ui.events, []);
  } finally { ui.done(); }
});

test('replacing the latest reconciliation is the server\u2019s offer: the page shows its checkbox and sends back whether it was ticked', async () => {
  const s = server();
  s.post({ action: 'save_reconciliation', account_id: s.ids.bank, statement_date: '2026-11-30', statement_balance: '937.60' });
  const ui = await screen(s);
  try {
    await ui.show();
    assert.equal(ui.html().includes('id="recReplace"'), false);
    await ui.type('recDate', '2026-11-10');
    await ui.type('recBalance', '950');
    await ui.compare();
    const offer = ui.state.reconcile.preview.replace;
    assert.match(ui.html(), /<label class="rec-check"><input type="checkbox" id="recReplace" aria-describedby="recReplaceHint"><span>Replace the reconciliation to 30 Nov 2026<\/span><\/label>/);
    assert.ok(ui.html().includes(offer.hint));
    // Not ticked: sent as it is, and the server's refusal is shown.
    await ui.press({ id: 'recSave' });
    assert.equal(ui.seen.find(call => call.action === 'save_reconciliation').replace, false);
    assert.ok(ui.html().includes('is already reconciled to 30 Nov 2026, which is later.'));
    assert.equal(s.rows()[0].statement_date, '2026-11-30');
    // Ticked: sent, and the latest is replaced.
    await ui.tick(true);
    ui.seen.length = 0;
    await ui.press({ id: 'recSave' });
    assert.equal(ui.seen[0].replace, true);
    assert.deepEqual(s.rows().map(row => [row.statement_date, row.statement_balance]), [['2026-11-10', 950]]);
    assert.match(ui.state.reconcile.done, /is reconciled to 10 Nov 2026 at \u00a3950\.00\.$/);
  } finally { ui.done(); }
});

test('Accounts: the row carries the server\u2019s Reconcile action and its sentence about the latest reconciliation, escaped, with the server\u2019s tone', async () => {
  const s = server();
  const ui = await screen(s);
  try {
    await ui.accounts();
    assert.equal(ui.html().includes('acc-rec'), false);
    s.post({ action: 'save_reconciliation', account_id: s.ids.bank, statement_date: '2026-11-30', statement_balance: '937.60' });
    const { LedgerAPI } = await load('app/core/api.js');
    const again = async () => { LedgerAPI.forget(); Object.assign(ui.state.accounts, { status: 'idle', data: null }); await ui.accounts(); };
    await again();
    // One that agrees is said when the row is pressed, not on every row (1.0).
    assert.equal(ui.html().includes('acc-rec'), false);
    assert.ok(ui.state.accounts.data.groups.flatMap(group => group.accounts).find(entry => entry.id === s.ids.bank).facts.some(fact => fact.label === 'Last reconciled' && fact.text === '30 Nov 2026'));
    // A transaction on the statement date is changed elsewhere: the server's warning, in the warning's colour.
    s.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: s.ids.bank, from_amount: '12.40', occurred_at: '2026-11-12T12:00' });
    await again();
    assert.match(ui.html(), /<div class="m acc-rec warn"><svg[\s\S]*?<\/svg><span>No longer matches its 30 Nov statement: \u00a312\.40 out<\/span><\/div>/);
    // Whatever the server says is text.
    const { renderAccounts } = await load('app/sections/accounts.js');
    const row = ui.state.accounts.data.groups.flatMap(group => group.accounts).find(entry => entry.id === s.ids.bank);
    row.reconcile = { tone: 'warn', text: NASTY };
    renderAccounts(ui.dom.mount);
    assert.ok(ui.html().includes(`<span>${ESCAPED}</span>`));
    for (const bad of [null, undefined, 'text', { text: 7 }, { tone: 'warn', text: '' }, []]) { row.reconcile = bad; renderAccounts(ui.dom.mount); assert.equal(ui.html().includes('acc-rec'), false, JSON.stringify(bad)); }

    // The action: only on the rows the server gives it to, and it opens the screen for that account.
    Object.assign(ui.state.accounts, { open: s.ids.bank, menu: 'only' });
    renderAccounts(ui.dom.mount);
    assert.match(ui.html(), new RegExp(`<button type="button" data-act="reconcile" data-id="${s.ids.bank}"><svg[\\s\\S]*?</svg>Reconcile</button>`));
    ui.state.accounts.open = s.ids.fund;
    renderAccounts(ui.dom.mount);
    assert.equal(ui.html().includes('data-act="reconcile"'), false);
    ui.state.reconcile = { ...ui.state.reconcile, account: 'someone-else', balance: '5', date: '2026-01-01', done: 'x', error: 'y' };
    await ui.press({ dataset: { act: 'reconcile', id: s.ids.card } }, 'accRoot');
    assert.deepEqual(ui.opened, ['reconcile']);
    assert.deepEqual(ui.state.reconcile, { status: 'idle', data: null, message: '', account: s.ids.card, date: null, balance: '', replace: false, preview: null, error: '', busy: false, requestId: null, done: '' });
    // Opened again for the same account, what was typed is still there.
    ui.state.reconcile.balance = '-200';
    ui.rec.startReconcile(ui.state, s.ids.card);
    assert.equal(ui.state.reconcile.balance, '-200');
  } finally { ui.done(); }
});

test('whatever part of the comparison is wrong, the screen says the answer could not be read or draws it whole: never a hole, never stuck', async () => {
  const s = server();
  s.post({ action: 'save_reconciliation', account_id: s.ids.bank, statement_date: '2026-11-05', statement_balance: '950' });
  let change = null;
  const ui = await screen(s, { answer: (action, answer) => { if (action === 'preview_reconcile' && change !== null && answer.ok === true) change(answer.data); return answer; } });
  const good = s.runtime.post({ action: 'preview_reconcile', account_id: s.ids.bank, statement_date: '2026-11-01', statement_balance: '1000' }).data;
  assert.ok(good.replace !== null && good.rows.length === 0);
  // Each list emptied to [null], its first element null, each object null: as resilience-frontend does for the GETs.
  const trails = [];
  const walk = (node, trail) => {
    if (node === null || typeof node !== 'object') return;
    for (const key of Array.isArray(node) ? (node.length > 0 ? [0] : []) : Object.keys(node)) {
      const value = node[key], here = trail.concat([key]);
      if (Array.isArray(value)) { trails.push([here, [null]]); if (value.length > 0) trails.push([here.concat([0]), null]); }
      else if (value !== null && typeof value === 'object') trails.push([here, null]);
      walk(value, here);
    }
  };
  const both = [['2026-11-01', '1000'], ['2026-12-10', '1']];
  let tried = 0, unreadable = 0;
  try {
    for (const [date, balance] of both) {
      trails.length = 0;
      walk(JSON.parse(JSON.stringify(s.runtime.post({ action: 'preview_reconcile', account_id: s.ids.bank, statement_date: date, statement_balance: balance }).data)), []);
      for (const [trail, value] of trails.slice()) {
        change = data => { let node = data; for (const key of trail.slice(0, -1)) node = node[key]; node[trail[trail.length - 1]] = value; };
        ui.rec.startReconcile(ui.state, 'none');
        ui.rec.startReconcile(ui.state, s.ids.bank);
        await ui.show();
        await ui.type('recDate', date);
        await ui.type('recBalance', balance);
        await ui.compare();
        const html = ui.html(), where = date + ' ' + trail.join('.');
        tried++;
        assert.equal(html === '' || /role="status">Loading/.test(html), false, where);
        const failed = html.includes('failRoot') || ui.state.reconcile.error !== '';
        if (failed) { unreadable++; assert.ok(html.includes('The server sent an answer the app could not read. Try again.'), where); }
        else assert.equal(/\b(undefined|NaN)\b|\[object Object\]|>null</.test(ui.text()), false, where);
        // A bad answer never leaves a way to record.
        if (failed) assert.equal(html.includes('id="recSave"'), false, where);
      }
    }
    assert.ok(tried >= 20 && unreadable >= 10, `${tried} tried, ${unreadable} unreadable`);
  } finally { ui.done(); }
});

test('the screen holds no rule of its own: no arithmetic on money, no comparison of balances, no sentence about a match', () => {
  const source = read('app/sections/reconcile.js');
  for (const word of ['matches', 'higher', 'lower', 'Reconciled', 'No longer', 'difference', 'parseFloat', 'Number(', 'toFixed', 'Math.', 'statement closes']) assert.equal(source.includes(word), false, word);
  // Whether it may be recorded is the server's flag, and the tone is the server's.
  assert.ok(source.includes('p.can_save === true'));
  assert.ok(source.includes("message(p.tone === 'ok' ? 'ok' : 'warn', p.status_text)"));
  // Every value from the server or the user goes through esc() or a helper that escapes.
  const markup = source.split('// \u2500\u2500 Loading and sending')[0].split('// \u2500\u2500 Markup')[1];
  const loose = [...new Set([...markup.matchAll(/\$\{([^}]*)\}/g)].map(match => match[1]).filter(inner => !/^esc\(/.test(inner)))].sort();
  // Each of these is markup made by a helper that escapes, a fixed word, or a fixed class: none is a value put in raw.
  assert.deepEqual(loose, ["back", "button(d.again_label, { id: 'recAgain', iconName: 'scales' ", "cardHead(p.list_title)", "fact.tone === 'warn' ? 'neg' : ''", "icon('check')", "icon('scales')", "links",
    "message('ok', r.done)", "message(p.tone === 'ok' ? 'ok' : 'warn', p.status_text)", "r.busy ? ' disabled' : ''", "r.error === '' ? '' : message('err', r.error)", "r.replace === true ? ' checked' : ''", "save"]);
  const accounts = read('app/sections/accounts.js') + read('app/sections/accounts-list.js');
  assert.ok(accounts.includes('<span>${esc(note.text)}</span>'));
  assert.equal(/Reconciled to|No longer matches/.test(accounts), false);
  // After a save the page asks for everything again; it never edits what it holds.
  assert.ok(source.includes("document.dispatchEvent(new CustomEvent('lg:reload'));"));
  // The controls are full height and the layout breaks rather than overflows.
  const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css'));
  assert.ok(css.includes('.rec-check{display:flex;align-items:center;gap:10px;min-height:44px;cursor:pointer}'));
  assert.ok(css.includes('@media(max-width:520px){.rec-end>button{flex:1 1 100%}}'));
  assert.ok(css.includes('.row .m.acc-rec{display:flex;gap:5px;align-items:flex-start;white-space:normal;overflow:visible;overflow-wrap:anywhere}'));
  const own = css.slice(css.indexOf('/* export and reconcile (0.32)'), css.indexOf('/* insights (0.31)'));
  assert.ok(own.length > 200);
  assert.equal(/#[0-9A-Fa-f]{3,8}\b|rgb\(/.test(own), false, 'tokens only: it follows the theme, dark included');
});
