// Version 0.25, browser side: the Payees screen has a button, from the server's
// payload, that opens the edit form empty for a new payee. The screen decides
// nothing: the words, the lists, the limits and every refusal are the server's.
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
const ID = '3f2b8c1e-5a47-4d0b-9c6e-0123456789ab';
const WHEN = '2026-12-20T18:30';

// A seeded server with a bank account and a loan; `spend` adds a payee the old way.
function server() {
  const clock = { now: Date.parse('2026-12-21T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  runtime.post({ action: 'seed_lookups' });
  const add = fields => runtime.post({ action: 'create_account', institution: '', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields }).data.id;
  const ids = { bank: add({ name: 'Example Bank', subtype_key: 'current', opening_balance: '1000' }), loan: add({ name: 'Lendable', subtype_key: 'personal-loan', opening_balance: '-1594' }) };
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const spend = fields => post({ action: 'create_transaction', subcategory_key: 'groceries', occurred_at: WHEN, from_account_id: ids.bank, from_amount: '10', ...fields });
  const view = () => runtime.get({ action: 'view_payees' }).data;
  return { runtime, ids, post, spend, view };
}

// The Payees screen in node: a page with nothing in it, the network answered
// by the server above, and the events a press, a save and a key would send.
// `lost` makes the next answer to that action go missing after the server has
// acted on it.
async function screen(s) {
  const main = await load('app/main.js');   // before there is a document: it must not start itself
  const dom = stubDom([...read('app/index.html').matchAll(/ id="([\w-]+)"/g)].map(match => match[1]));
  globalThis.document = dom.document;
  globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, userAgent: 'test' }, configurable: true });
  const seen = [], events = [];
  const net = { lost: '' };
  globalThis.fetch = async (url, options = {}) => {
    const body = options.method === 'POST' ? JSON.parse(options.body) : Object.fromEntries(new URL(url).searchParams);
    for (const name of ['token', 'ip', 'city', 'country', 'ua']) delete body[name];
    seen.push(body);
    const answer = JSON.parse(JSON.stringify(options.method === 'POST' ? s.runtime.post(body) : s.runtime.get(body)));
    if (net.lost === body.action) { net.lost = ''; throw new TypeError('Failed to fetch'); }
    return { ok: true, json: async () => answer };
  };
  const [{ state }, { LedgerAPI }, paint, { SECTIONS }, payees, ui] = await Promise.all([load('app/core/state.js'), load('app/core/api.js'), load('app/core/paint.js'),
    load('app/sections/sections.js'), load('app/sections/payees.js'), load('_shared/ui.js')]);
  LedgerAPI.onBusy(() => {}, () => {});
  LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 3600000).toISOString(), meta: {} });
  LedgerAPI.forget();   // each test is a new server: nothing an earlier one answered is remembered (0.30)
  paint.nameSections(SECTIONS);
  Object.assign(state, { locked: false, moreOpen: false, section: 'payees' });
  state.payees = { status: 'idle', data: null, message: '', q: '', unset: false, open: null, mode: null, draft: null, into: '', error: '' };
  dom.document.addEventListener('lg:reload', event => events.push(event.detail ?? null));
  const show = async () => { paint.draw('payees', payees.renderPayees, dom.mount); await settle(); };
  // What main.js does on lg:reload, for this screen: the data goes, and the forms come back when asked to.
  const reload = async (keepForms = false) => {
    const open = main.openForms(state);
    LedgerAPI.forget();
    state.payees = { ...state.payees, status: 'idle', data: null, message: '', open: null, mode: null, draft: null, into: '', error: '' };
    if (keepForms) main.restoreForms(state, open);
    await show();
  };
  const fire = async (type, event) => { for (const fn of dom.document.getElementById('payRoot').listeners[type] ?? []) fn(event); await settle(); };
  const button = fields => ({ id: '', dataset: {}, ...fields });
  const press = fields => fire('click', { target: { closest: selector => (selector === 'button' ? button(fields) : null) } });
  const save = () => fire('submit', { preventDefault() {}, target: { id: 'payForm', dataset: {} } });
  const key = name => { let stopped = false; return fire('keydown', { key: name, preventDefault() { stopped = true; }, target: { classList: { contains: () => false }, dataset: {} } }).then(() => stopped); };
  const html = () => dom.mount.innerHTML + (dom.document.getElementById('payAdd')?.innerHTML ?? '');
  const form = () => dom.document.getElementById('payAdd')?.innerHTML ?? '';
  const toast = () => dom.document.getElementById('msgText').textContent;
  return { main, dom, state, seen, events, net, show, reload, press, save, key, html, form, toast, done: () => ui.hideMsg() };
}

test('the api has createPayee: a signed POST that carries the fields and the draft\u2019s request id as they are', async () => {
  const { LedgerAPI } = await load('app/core/api.js');
  const realFetch = globalThis.fetch;
  const seen = [];
  try {
    globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
    LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 60000).toISOString() });
    globalThis.fetch = async (url, options) => { seen.push({ url, options }); return { ok: true, json: async () => ({ ok: true, data: {} }) }; };
    await LedgerAPI.createPayee({ name: 'Corner Shop', payee_type_key: '', request_id: ID });
    // (The address also carries what the page asks next, since 0.52: questions only.)
    assert.deepEqual([seen[0].url.split('?')[0], seen[0].options.method, JSON.parse(seen[0].options.body)],
      ['https://script.example/exec', 'POST', { action: 'create_payee', name: 'Corner Shop', payee_type_key: '', request_id: ID, token: 'tok' }]);
  } finally {
    globalThis.fetch = realFetch;
    LedgerAPI.setSession(null);
  }
});

test('canAdd, newPayeeDraft and newPayeeBody: the button needs the server\u2019s words, and the draft is the server\u2019s empty form with an id of its own', async () => {
  const { canAdd, newPayeeDraft, newPayeeBody } = await load('app/sections/payees.js');
  const s = server();
  const data = s.view();
  assert.equal(canAdd(data), true);
  // An older server, or a damaged answer: no button, and nothing breaks.
  for (const add of [undefined, null, 'x', {}, { ...data.add, label: '' }, { ...data.add, form: null }, { ...data.add, save_label: 7 }]) assert.equal(canAdd({ ...data, add }), false, JSON.stringify(add));
  assert.equal(canAdd(null), false);
  const draft = newPayeeDraft(data.add, ID);
  assert.deepEqual(draft, { name: '', payee_type_key: '', channel: '', area: '', beneficiary_key: '', linked_account_id: '', project_id: '', request_id: ID });
  assert.notEqual(draft, data.add.form);   // typing never changes the server's empty form
  // What is typed goes as it is; the server takes it.
  const body = newPayeeBody({ ...draft, name: 'Lendable Ltd', payee_type_key: 'lender', channel: 'online', area: 'Hull', beneficiary_key: 'reena', linked_account_id: s.ids.loan });
  assert.deepEqual(Object.keys(body), ['name', 'payee_type_key', 'channel', 'area', 'beneficiary_key', 'linked_account_id', 'project_id', 'request_id']);
  const made = s.runtime.post({ action: 'create_payee', ...body });
  assert.equal(made.ok, true, JSON.stringify(made));
  assert.equal(s.view().rows[0].line, 'Lender \u00b7 Online \u00b7 Hull \u00b7 not used \u00b7 debt: Lendable \u00b7 paid directly to Reena');
  // The id is a UUID the server accepts, made where the other forms make theirs.
  const { newRequestId } = await load('app/sections/add.js');
  assert.equal(s.runtime.post({ action: 'create_payee', name: 'Another', request_id: newRequestId() }).ok, true);
});

test('with no payees the screen still offers the button, in the action colour, with the server\u2019s label; pressing it opens the server\u2019s form', async () => {
  const s = server();
  const p = await screen(s);
  await p.show();
  const page = p.dom.mount.innerHTML;
  assert.ok(page.includes('No payees yet. Add one here, or type a name in the Payee field when you add a transaction.'));
  assert.match(page, /<div class="ph-acts"><button type="button" id="payNew" class="primary"><svg[\s\S]*?<\/svg>New payee<\/button><button type="button" data-go="import:payees"><svg[\s\S]*?<\/svg>Import payees<\/button><\/div><\/div><div id="payAdd"><\/div>/);   // in the title row since 0.41
  assert.equal(page.includes('id="payQ"'), false);   // nothing to search yet
  assert.equal(p.form(), '');
  await p.press({ id: 'payNew' });
  assert.deepEqual([p.state.payees.mode, p.state.payees.open, p.state.payees.error], ['new', null, '']);
  assert.match(p.state.payees.draft.request_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const form = p.form();
  // The form is a place below Payees (0.55): its name is the title, the trail above it the way back; it is a card with the body's width, its fields in named groups.
  assert.match(p.dom.mount.innerHTML, /^<div id="payRoot"><div class="ph"><nav class="crumbs" aria-label="Breadcrumb"><ol><li><a href="#view" data-crumb="payees">Payees<\/a><\/li><li aria-current="page">New payee<\/li><\/ol><\/nav><h1>New payee<\/h1><p class="sub">Only the name is needed\. The rest can be set now or later\.<\/p><\/div><div id="payAdd"><\/div><\/div>$/);
  assert.match(form, /^<form class="card form-card pay-form" id="payForm" novalidate autocomplete="off"><div class="form"><h2 class="form-g">Who it is<\/h2>/);
  assert.deepEqual([...form.matchAll(/<h2 class="form-g">([^<]*)<\/h2>/g)].map(match => match[1]), ['Who it is', 'Type and place', 'What it is tied to']);
  assert.match(form, /<input id="payName" data-field="name" autocapitalize="words" maxlength="80" value="">/);
  assert.match(form, /<input id="payArea" data-field="area" autocapitalize="words" maxlength="80" placeholder="No single place" value="">/);
  // Every list is the server's, each starting on its empty choice.
  const data = s.view();
  const options = list => list.map((o, i) => `<option value="${o.value}"${i === 0 ? ' selected' : ''}>${o.label.replace('&', '&amp;')}</option>`).join('');
  for (const [id, list] of [['payType', data.types], ['payChannel', data.channels], ['payPerson', data.add.beneficiaries], ['payDebt', data.add.debts]]) {
    assert.ok(form.includes(`<select id="${id}"`) && form.includes(options(list) + '</select>'), id);
  }
  assert.match(form, /<button type="submit" class="primary" id="paySave"><svg[\s\S]*?<\/svg>Add payee<\/button><button type="button" data-act="cancel-new"><svg[\s\S]*?<\/svg>Cancel<\/button>/);
  assert.equal(form.includes('data-id='), false);   // it belongs to no row
  p.done();
});

test('Save sends create_payee once with what was typed; the toast is the server\u2019s message and the screen reloads through lg:reload', async () => {
  const s = server();
  s.spend({ payee_name: 'Tesco' });
  const p = await screen(s);
  await p.show();
  // First on the page, in the title row; its form opens above the search, the filter and the summaries.
  assert.match(p.dom.mount.innerHTML, /<div class="ph-acts"><button type="button" id="payNew" class="primary"><svg[\s\S]*?<\/svg>New payee<\/button><button type="button" data-go="import:payees"><svg[\s\S]*?<\/svg>Import payees<\/button><\/div><\/div><div id="payAdd"><\/div><div class="tools pay-filter">/);
  assert.match(p.dom.mount.innerHTML, /<label class="pick-l" for="payShow"><span>Show<\/span><select id="payShow">[\s\S]*?<\/select>[\s\S]*?<\/div><div id="payNotes">[\s\S]*?<\/div><div id="payList">/);   // one thing at a time (0.55)
  await p.press({ id: 'payNew' });
  Object.assign(p.state.payees.draft, { name: 'Corner Shop', payee_type_key: 'merchant', area: 'Leeds' });
  const id = p.state.payees.draft.request_id;
  await p.save();
  const sent = p.seen.filter(body => body.action === 'create_payee');
  assert.deepEqual(sent, [{ action: 'create_payee', name: 'Corner Shop', payee_type_key: 'merchant', channel: '', area: 'Leeds', beneficiary_key: '', linked_account_id: '', project_id: '', request_id: id }]);
  assert.equal(p.toast(), 'Added Corner Shop. It is offered when you add a transaction.');
  assert.deepEqual(p.events, [null]);   // a plain reload: the form is done
  await p.reload();
  assert.deepEqual([p.state.payees.mode, p.state.payees.draft, p.form()], [null, null, '']);
  const row = p.state.payees.data.rows.find(entry => entry.name === 'Corner Shop');
  assert.ok(p.state.payees.data.groups[1].rows.includes(row.id));   // with the ones nothing names yet, one closed line (1.0)
  p.state.payees.groups = { unused: true }; await p.show();
  assert.deepEqual([row.line, row.amount_text, row.actions.map(action => action.label)], ['Merchant \u00b7 Leeds \u00b7 not used', '', ['Edit', 'Merge', 'Transactions', 'Explore', 'Remove']]);
  const list = p.dom.document.getElementById('payList').innerHTML;
  assert.ok(list.includes('<div class="t">Corner Shop</div><div class="m">Merchant</div>'));
  assert.equal(/undefined|NaN/.test(list), false);
  // The add form's picker has it.
  assert.deepEqual(s.runtime.get({ action: 'get_options' }).data.add_form.payees.map(payee => payee.name), ['Corner Shop', 'Tesco']);
  // A new draft has a new id.
  await p.press({ id: 'payNew' });
  assert.notEqual(p.state.payees.draft.request_id, id);
  assert.equal(p.state.payees.draft.name, '');
  p.done();
});

test('a refusal is shown in the form, which keeps what was typed and its id; nothing reloads', async () => {
  const s = server();
  s.spend({ payee_name: "Sainsbury's" });
  const p = await screen(s);
  await p.show();
  await p.press({ id: 'payNew' });
  const id = p.state.payees.draft.request_id;
  Object.assign(p.state.payees.draft, { name: 'sainsburys', area: 'York <b>' });
  await p.save();
  assert.equal(p.state.payees.error, '\u201csainsburys\u201d matches the existing payee Sainsbury\'s. Use that one.');
  const form = p.form();
  assert.ok(form.includes('role="alert"') && form.includes('\u201csainsburys\u201d matches the existing payee Sainsbury&#39;s. Use that one.'));
  assert.ok(form.includes('value="sainsburys"') && form.includes('value="York &lt;b&gt;"'));
  assert.deepEqual([p.state.payees.mode, p.state.payees.draft.request_id, p.events], ['new', id, []]);
  // No name: the server's sentence again; then a good name goes through.
  p.state.payees.draft.name = '';
  await p.save();
  assert.equal(p.state.payees.error, 'A payee needs a name with at least one letter or digit.');
  p.state.payees.draft.name = 'Aldi';
  await p.save();
  assert.deepEqual([p.toast(), p.events], ['Added Aldi. It is offered when you add a transaction.', [null]]);
  // A retired payee's name: the server brings it back, and its sentence is the toast.
  const tesco = s.spend({ payee_name: 'Tesco' }).payee;
  s.post({ action: 'retire_payee', id: tesco.id, expected_updated_at: s.view().rows.find(row => row.id === tesco.id).updated_at });
  await p.reload();
  await p.press({ id: 'payNew' });
  p.state.payees.draft.name = 'tesco';
  await p.save();
  assert.equal(p.toast(), 'Tesco was retired. Tesco is back in the payee list, as it was.');
  assert.equal(s.view().rows.filter(row => row.name.toLowerCase() === 'tesco').length, 1);
  p.done();
});

test('a lost answer keeps the form through the reload; saving again sends the same id and says Already saved, and one payee was made', async () => {
  const s = server();
  s.spend({ payee_name: 'Tesco' });
  const p = await screen(s);
  await p.show();
  await p.press({ id: 'payNew' });
  p.state.payees.draft.name = 'Corner Shop';
  const id = p.state.payees.draft.request_id;
  p.net.lost = 'create_payee';
  await p.save();
  assert.deepEqual(p.events, [{ keepForms: true }]);
  assert.equal(p.state.payees.error, 'The server did not answer, so the app cannot tell whether this was saved. Look for it before you try again.');
  await p.reload(true);
  // The list is fresh and has the payee; the form is still there with what was typed.
  assert.ok(p.state.payees.data.rows.some(row => row.name === 'Corner Shop'));
  assert.deepEqual([p.state.payees.mode, p.state.payees.draft.name, p.state.payees.draft.request_id], ['new', 'Corner Shop', id]);
  assert.ok(p.form().includes('value="Corner Shop"') && p.form().includes('cannot tell whether this was saved'));
  await p.save();
  assert.deepEqual(p.seen.filter(body => body.action === 'create_payee').map(body => body.request_id), [id, id]);
  assert.deepEqual([p.toast(), p.events], ['Already saved.', [{ keepForms: true }, null]]);
  assert.equal(s.view().rows.filter(row => row.name === 'Corner Shop').length, 1);
  p.done();
});

test('Cancel, Escape and Back close the form; a draft survives a redraw, a search and the end of a session', async () => {
  const s = server();
  s.spend({ payee_name: 'Tesco' });
  const p = await screen(s);
  const { closeLayer, layerOpen } = await load('app/core/nav.js');
  await p.show();
  await p.press({ id: 'payNew' });
  p.state.payees.draft.name = 'Half typed';
  // The form has a history entry of its own, so Back closes it; Escape through the app's own handler does too.
  assert.equal(layerOpen(p.state), true);
  // A redraw of the whole screen, and a change of the search: the form is still there with the draft.
  await p.show();
  assert.ok(p.form().includes('value="Half typed"'));
  p.state.payees.q = 'tes';
  for (const fn of p.dom.document.getElementById('payRoot').listeners.input) fn({ target: { id: 'payQ', value: 'tes' } });
  await new Promise(resolve => setTimeout(resolve, 400));
  await settle();
  assert.deepEqual([p.seen.at(-1), p.state.payees.mode, p.state.payees.draft.name], [{ action: 'view_payees', q: 'tes' }, 'new', 'Half typed']);
  assert.ok(p.form().includes('value="Half typed"'));
  // A press on the button while the form is open keeps the draft.
  await p.press({ id: 'payNew' });
  assert.equal(p.state.payees.draft.name, 'Half typed');
  // The session ends: the data goes, the draft stays; signing in again puts the form back.
  const kept = p.main.openForms(p.state).payees;
  assert.deepEqual([kept.mode, kept.draft.name], ['new', 'Half typed']);
  p.main.forgetData(p.state);
  assert.deepEqual([p.state.payees.data, p.state.payees.draft.name], [null, 'Half typed']);
  await p.reload(true);
  assert.ok(p.form().includes('value="Half typed"'));
  // Cancel.
  await p.press({ dataset: { act: 'cancel-new' } });
  assert.deepEqual([p.state.payees.mode, p.state.payees.draft, p.form(), layerOpen(p.state)], [null, null, '', false]);
  // Escape, in the section: the key is taken, so nothing else acts on it.
  await p.press({ id: 'payNew' });
  assert.equal(await p.key('Escape'), true);
  assert.deepEqual([p.state.payees.mode, p.form()], [null, '']);
  // Back (and Escape from anywhere else on the page) go through the app's layers.
  await p.press({ id: 'payNew' });
  assert.deepEqual([closeLayer(p.state), p.state.payees.mode, p.state.payees.draft, p.state.payees.error], ['section', null, null, '']);
  // Opening the form closes a row that was open on its actions.
  const row = p.state.payees.data.rows[0];
  Object.assign(p.state.payees, { open: row.id, mode: 'edit', draft: { ...row.form } });
  await p.show();
  // The edit form of a row is as it was: its own button, its row's id, the lists of every payee.
  // (Since 0.55 it is the same card as the new payee's, a place below the payee, and the list is put away while it is open.)
  const edit = p.form();
  assert.match(p.dom.mount.innerHTML, /<li aria-current="page">Edit payee<\/li><\/ol><\/nav><h1>Edit payee<\/h1>/);
  assert.match(edit, new RegExp(`<form class="card form-card pay-form" id="payForm" novalidate autocomplete="off" data-id="${row.id}">`));
  assert.match(edit, /<input id="payName" data-field="name" autocapitalize="words" maxlength="80" value="Tesco">[\s\S]*Save changes<\/button><button type="button" data-act="cancel" data-id=/);
  Object.assign(p.state.payees, { open: null, mode: null, draft: null });
  await p.show();
  await p.press({ id: 'payNew' });
  assert.deepEqual([p.state.payees.open, p.state.payees.mode, p.state.payees.draft.name], [null, 'new', '']);
  assert.equal(p.form().split('id="payForm"').length, 2);   // one form on the page
  p.done();
});

test('everything the server sends for the form is escaped, and a server that sends no add draws no button', async () => {
  const s = server();
  s.spend({ payee_name: 'Tesco' });
  const { payeesPage, newPayeeCard } = await load('app/sections/payees.js');
  const { state } = await load('app/core/state.js');
  const data = s.view();
  const bad = '<img src=x onerror=1> & "x"', safe = '&lt;img src=x onerror=1&gt; &amp; &quot;x&quot;';
  const evil = { ...data, add: { ...data.add, label: bad, title: bad, hint: bad, save_label: bad, cancel_label: bad,
    beneficiaries: [{ value: bad, label: bad }], debts: [{ value: bad, label: bad }] } };
  state.payees = { status: 'ok', data: evil, message: '', q: '', unset: false, open: null, mode: 'new', draft: { ...data.add.form, name: bad, area: bad }, into: '', error: bad };
  const { payeeForm } = await load('app/sections/payees-form.js');
  const html = payeesPage() + newPayeeCard() + payeeForm(null);
  assert.equal(html.includes('<img'), false);
  assert.equal(html.split(safe).length - 1, 15);   // the head twice (the title in the trail and as the heading, the hint), then error, name, area, two lists (value and label each), save, cancel
  const older = { ...data };
  delete older.add;
  state.payees = { ...state.payees, data: older, mode: null, draft: null, error: '' };
  assert.equal(payeesPage().includes('payNew'), false);
  assert.ok(payeesPage().includes('id="payQ"'));
  state.payees = { status: 'idle', data: null, message: '', q: '', unset: false, open: null, mode: null, draft: null, into: '', error: '' };
});

test('the section holds no word, list or limit of its own for the new payee, and sends the change from one guarded place', () => {
  const source = read('app/sections/payees.js');
  for (const word of ['New payee', 'Add payee', 'Only the name', 'Already saved', 'Added ', 'is back in', 'Use that one', 'was merged', 'No payees yet']) assert.equal(source.includes(word), false, word);
  assert.equal(/maxlength="\d|getElementById|\bfetch\(|loadAll/.test(source), false);
  for (const use of ['pageHead(words.title,', "button(d.add.label, { id: 'payNew', iconName: 'plus', variant: 'primary' })"]) assert.ok(source.includes(use), use);
  // The form itself is a file of its own (0.55), with no word of its own either.
  const formSource = read('app/sections/payees-form.js');
  for (const word of ['New payee', 'Add payee', 'Only the name', 'Who it is', 'Edit payee']) assert.equal(formSource.includes(word), false, word);
  for (const use of ['esc(words.save_label)', 'button(words.cancel_label,', "maxLength(d.limits, 'name')", "maxLength(d.limits, 'area')", 'state.payees.data.add.beneficiaries', 'state.payees.data.add.debts']) assert.ok(formSource.includes(use), use);
  // One call, in _create, behind the same guard as every other change of the screen; it never calls a loader.
  assert.equal(source.split('LedgerAPI.createPayee(').length, 2);
  const create = source.split('async function _create()')[1].split('\n}')[0];
  assert.ok(create.indexOf('if (_sending ||') !== -1 && create.indexOf('if (_sending ||') < create.indexOf('await LedgerAPI.createPayee(newPayeeBody(p.draft))'));
  assert.ok(create.indexOf('_capture()') < create.indexOf('await LedgerAPI.createPayee('));
  assert.match(create, /response\.ok === true\) \{\s*showMsg\(response\.data\.message\);\s*(?:\/\/[^\n]*\s*)?focusNext\([^;]*\);\s*document\.dispatchEvent\(new CustomEvent\('lg:reload'\)\);/);
  assert.ok(create.includes("if (LOST_ANSWERS.includes(response.error)) { document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } })); return; }"));
  assert.equal(/_load\(\)|_ask\(|_refresh\(/.test(create), false);
  // The form is drawn first and the events are on the root, set once per draw.
  const render = source.split('export function renderPayees(mount)')[1].split('\n}')[0];
  assert.ok(render.indexOf('mount.innerHTML') < render.indexOf('_attachEvents()'));
  assert.equal(source.split('addEventListener(').length - 1, 5);
  // Every keystroke in the new form reaches the draft, as in the edit form.
  assert.ok(source.includes("if ((p.mode === 'edit' || p.mode === 'new') && el('payForm') !== null)"));
  // The button is a 44px target in the action colour and keeps to the row at any width.
  const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css'));
  assert.match(css, /button\{[^}]*min-height:44px/);
  assert.match(css, /button\.primary\{background:var\(--ember\)/);
  assert.match(css, /\.ctl\{display:flex;gap:8px;align-items:center;flex-wrap:wrap\}/);
  assert.ok(css.includes('.ph-acts{display:flex;gap:8px;align-items:center;justify-content:flex-end;') && css.includes('.pay-new{'));
  assert.equal(/\.pay-new[^{]*\{[^}]*(min-)?width:\s*\d{3,}px/.test(css), false);
});

test('opening a row while the new payee form is open keeps what was typed, and New payee brings it back', async () => {
  const s = server();
  s.spend({ payee_name: 'Tesco' });
  const p = await screen(s);
  await p.show();
  await p.press({ id: 'payNew' });
  const id = p.state.payees.draft.request_id;
  Object.assign(p.state.payees.draft, { name: 'Corner Shop', area: 'Leeds' });
  const row = p.state.payees.data.rows[0];
  await p.press({ dataset: { act: 'cancel', id: row.id } });   // what a tap on the row does
  assert.deepEqual([p.state.payees.open, p.state.payees.mode, p.form()], [row.id, null, '']);
  await p.press({ id: 'payNew' });
  assert.deepEqual([p.state.payees.mode, p.state.payees.draft.name, p.state.payees.draft.area, p.state.payees.draft.request_id, p.state.payees.kept], ['new', 'Corner Shop', 'Leeds', id, null]);
  assert.ok(p.form().includes('value="Corner Shop"'));
  // Cancel throws the draft away: the next one is empty, with a new id.
  await p.press({ dataset: { act: 'cancel', id: row.id } });   // what a tap on the row does
  await p.press({ id: 'payNew' });
  await p.press({ dataset: { act: 'cancel-new' } });
  assert.equal(p.state.payees.kept, null);
  await p.press({ id: 'payNew' });
  assert.equal(p.state.payees.draft.name, '');
  assert.notEqual(p.state.payees.draft.request_id, id);
  p.done();
});
