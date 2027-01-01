// 0.54, browser side: Beneficiaries is a screen of its own in the main menu
// (it was Settings → People), built as Payees is: the head with its line of
// facts and its button, the strip, the server's columns, an open row with what
// can be done and the latest spending, and one form for adding and editing.
// Insights draws the eighth view, By beneficiary; Settings → Rates reads as
// sentences. The screen decides nothing: every word, list, figure and refusal
// is the server's.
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
const text = html => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const count = (html, piece) => html.split(piece).length - 1;
// One person's row of the list, and whatever is open under it: from its own tag to the next row's.
const rowOf = (list, key) => { const from = list.split(`data-open="${key}"`)[1] ?? ''; return from.slice(from.indexOf('>') + 1).split('<div class="row tap"')[0]; };
const KEPT = new Map();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: key => (KEPT.has(key) ? KEPT.get(key) : null), setItem: (key, value) => { KEPT.set(key, String(value)); }, removeItem: key => { KEPT.delete(key); } } });

// A seeded server on 23 December 2026 with a bank account; £100 split between
// Rohit and Reena, £40 for Reena alone, and £90 in November for Rohit.
function server({ bare = false } = {}) {
  const clock = { now: Date.parse('2026-12-23T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  post({ action: 'seed_lookups' });
  const bank = post({ action: 'create_account', name: 'Example Bank', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '5000' }).id;
  const spend = (amount, at, who, more = {}) => post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: bank, from_amount: String(amount), occurred_at: at, ...(who === null ? {} : { beneficiaries: who }), ...more });
  if (!bare) {
    spend(90, '2026-11-10T12:00', null, { payee_name: 'Tesco' });
    spend(100, '2026-12-02T12:00', ['rohit', 'reena'], { payee_name: 'Tesco <b>Extra</b>' });
    spend(40, '2026-12-05T12:00', ['reena'], { description: 'Birthday lunch' });
  }
  const view = () => JSON.parse(JSON.stringify(runtime.get({ action: 'view_beneficiaries' }).data));
  return { runtime, bank, post, spend, view };
}

// The Beneficiaries screen in node: a page with nothing in it, the network
// answered by the server above, and the events a press, a save and a key send.
async function screen(s) {
  const main = await load('app/main.js');
  const dom = stubDom([...read('app/index.html').matchAll(/ id="([\w-]+)"/g)].map(match => match[1]));
  globalThis.document = dom.document;
  globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, userAgent: 'test' }, configurable: true });
  const seen = [], events = [], opened = [];
  const net = { lost: '' };
  globalThis.fetch = async (url, options = {}) => {
    const body = options.method === 'POST' ? JSON.parse(options.body) : Object.fromEntries(new URL(url).searchParams);
    for (const name of ['token', 'ip', 'city', 'country', 'ua', 'then']) delete body[name];
    seen.push(body);
    const answer = JSON.parse(JSON.stringify(options.method === 'POST' ? s.runtime.post(body) : s.runtime.get(body)));
    if (net.lost === body.action) { net.lost = ''; throw new TypeError('Failed to fetch'); }
    return { ok: true, json: async () => answer };
  };
  const [{ state }, { LedgerAPI }, paint, { SECTIONS }, section, ui] = await Promise.all([load('app/core/state.js'), load('app/core/api.js'), load('app/core/paint.js'),
    load('app/sections/sections.js'), load('app/sections/beneficiaries.js'), load('_shared/ui.js')]);
  LedgerAPI.onBusy(() => {}, () => {});
  LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 3600000).toISOString(), meta: {} });
  LedgerAPI.forget();
  paint.nameSections(SECTIONS);
  Object.assign(state, { locked: false, moreOpen: false, section: 'beneficiaries' });
  const blank = { status: 'idle', data: null, message: '', q: '', sort: null, open: null, mode: null, draft: null, kept: null, error: '' };
  state.beneficiaries = { ...blank };
  dom.document.addEventListener('lg:reload', event => events.push(event.detail ?? null));
  dom.document.addEventListener('lg:open', event => opened.push(event.detail.section));
  const show = async () => { paint.draw('beneficiaries', section.renderBeneficiaries, dom.mount); await settle(); };
  // What main.js does on lg:reload, for this screen.
  const reload = async (keepForms = false) => {
    const open = main.openForms(state);
    LedgerAPI.forget();
    state.beneficiaries = { ...state.beneficiaries, status: 'idle', data: null, message: '', open: null, mode: null, draft: null, error: '' };
    if (keepForms) main.restoreForms(state, open);
    await show();
  };
  const fire = async (type, event) => { for (const fn of dom.document.getElementById('benRoot').listeners[type] ?? []) fn(event); await settle(); };
  const press = fields => fire('click', { target: { closest: selector => (selector === 'button' ? { id: '', dataset: {}, ...fields } : null) } });
  const menu = key => fire('click', { target: { closest: selector => (selector === 'button' ? { id: '', dataset: { menu: key } } : null) } });   // its three dots (0.89)
  const tap = key => fire('click', { target: { closest: selector => (selector === '.row.tap' ? { dataset: { open: key } } : null) } });
  const save = id => fire('submit', { preventDefault() {}, target: { id: 'benForm', dataset: id === undefined ? {} : { id } } });
  const key = name => { let stopped = false; return fire('keydown', { key: name, preventDefault() { stopped = true; }, target: { classList: { contains: () => false }, dataset: {} } }).then(() => stopped); };
  const part = id => dom.document.getElementById(id)?.innerHTML ?? '';
  const toast = () => dom.document.getElementById('msgText').textContent;
  return { main, dom, state, seen, events, opened, net, show, reload, press, tap, menu, save, key, part, toast, blank, done: () => ui.hideMsg() };
}

test('Beneficiaries is in the main menu beside Payees, named by one word; Settings no longer draws it', async () => {
  const { SECTIONS } = await load('app/sections/sections.js');
  const { hasIcon } = await load('_shared/icons.js');
  const keys = SECTIONS.map(section => section.key);
  assert.equal(keys[keys.indexOf('payees') + 1], 'beneficiaries');
  const entry = SECTIONS.find(section => section.key === 'beneficiaries');
  assert.deepEqual([entry.label, hasIcon(entry.icon), typeof entry.render, entry.month === true], ['Beneficiaries', true, 'function', false]);
  // The rule for every name in the menu: one word, no space in it.
  for (const section of SECTIONS) assert.match(section.label, /^\S+$/, `"${section.label}" is one word`);
  // On a phone it is under More with the other lists.
  const { dockLayout } = await load('app/core/utils.js');
  const { dockKeys } = await load('app/sections/forms.js');
  assert.ok(dockLayout(dockKeys(keys)).rest.includes('beneficiaries'));
  // The page module is registered, and the card it replaced is gone with its file.
  const html = read('app/index.html');
  assert.ok(html.includes("'sections/beneficiaries.js'") && !html.includes('settings-beneficiaries'));
  assert.equal(fs.existsSync(path.join(ROOT, 'app/sections/settings-beneficiaries.js')), false);
  const settings = read('app/sections/settings.js');
  assert.equal(/beneficiariesCard|benCard|viewBeneficiaries/.test(settings), false);
  // It is asked for ahead with the other lists, under its own name.
  const prefetch = read('app/core/prefetch.js');
  assert.ok(prefetch.includes('beneficiaries: () => LedgerAPI.viewBeneficiaries(),') && prefetch.includes('_VIEWS.categories(), _VIEWS.beneficiaries(), _VIEWS.projects(), _VIEWS.explore()]'));
});

test('the api calls: the list takes a search, a new beneficiary its attributes, and a restore is an update', async () => {
  const { LedgerAPI } = await load('app/core/api.js');
  const realFetch = globalThis.fetch;
  const seen = [];
  try {
    globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
    LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 60000).toISOString() });
    globalThis.fetch = async (url, options) => { seen.push({ url, options }); return { ok: true, json: async () => ({ ok: true, data: {} }) }; };
    const query = () => Object.fromEntries(new URL(seen.at(-1).url).searchParams);
    const body = () => JSON.parse(seen.at(-1).options.body);
    await LedgerAPI.viewBeneficiaries({ q: 'ree' });
    assert.deepEqual(query(), { action: 'view_beneficiaries', q: 'ree', token: 'tok' });
    await LedgerAPI.viewBeneficiaries({ q: '' });
    assert.deepEqual(query(), { action: 'view_beneficiaries', token: 'tok' });
    await LedgerAPI.createBeneficiary('Daya', 'id-1', { relationship_key: 'parent', is_dependent: '', birth_year: '1958' });
    assert.deepEqual(body(), { action: 'create_beneficiary', relationship_key: 'parent', birth_year: '1958', beneficiary_value: 'Daya', request_id: 'id-1', token: 'tok' });
    await LedgerAPI.updateBeneficiary({ beneficiary_key: 'aryan', expected_updated_at: 'u', restore: 'true' });
    assert.deepEqual(body(), { action: 'update_beneficiary', beneficiary_key: 'aryan', expected_updated_at: 'u', restore: 'true', token: 'tok' });
  } finally {
    globalThis.fetch = realFetch;
    LedgerAPI.setSession(null);
  }
});

test('the pure pieces: the filter, the body of a save (you are never sent a relationship), and a new draft with an id of its own', async () => {
  const { beneficiaryFilter, beneficiaryBody, canAdd, newBeneficiaryDraft } = await load('app/sections/beneficiaries.js');
  const data = server().view();
  assert.deepEqual([beneficiaryFilter({ q: '  ree ' }), beneficiaryFilter({})], [{ q: 'ree' }, { q: '' }]);
  const reena = data.rows.find(row => row.beneficiary_key === 'reena');
  assert.deepEqual(beneficiaryBody(reena, { ...reena.form, birth_year: '1990' }),
    { beneficiary_key: 'reena', expected_updated_at: reena.updated_at, beneficiary_value: 'Reena', relationship_key: '', is_dependent: '', is_household: '', birth_year: '1990' });
  const rohit = data.rows.find(row => row.is_self);
  assert.equal(Object.prototype.hasOwnProperty.call(beneficiaryBody(rohit, { ...rohit.form }), 'relationship_key'), false);
  assert.equal(canAdd(data), true);
  for (const add of [undefined, null, 'x', {}, { ...data.add, label: '' }, { ...data.add, form: null }]) assert.equal(canAdd({ ...data, add }), false, JSON.stringify(add));
  const draft = newBeneficiaryDraft(data.add, 'id-9');
  assert.deepEqual(draft, { beneficiary_value: '', relationship_key: '', is_dependent: '', is_household: '', birth_year: '', request_id: 'id-9' });
  assert.notEqual(draft, data.add.form);
});

test('the screen: the head with its line and its button, the strip, the search, and the list in the server\u2019s columns', async () => {
  const s = server();
  const p = await screen(s);
  await p.show();
  assert.deepEqual(p.seen.map(body => body.action), ['view_beneficiaries']);
  const page = p.dom.mount.innerHTML;
  assert.match(page, /^<div id="benRoot"><div class="ph[^"]*">[\s\S]*?<h1>Beneficiaries<\/h1>[\s\S]*?<div class="ph-acts"><button type="button" id="benNew" class="primary"><svg[\s\S]*?<\/svg>New beneficiary<\/button><button type="button" data-go="import:beneficiaries"><svg[\s\S]*?<\/svg>Import beneficiaries<\/button><\/div><\/div><div id="benAdd"><\/div><div id="benTop">/);
  assert.ok(page.includes('<input id="benQ" type="search" autocomplete="off" enterkeyhint="search" aria-label="Search beneficiaries" placeholder="Search beneficiaries" value="">'));
  // The strip: four figures, the server's, and the disclosure under it.
  const top = p.part('benTop');
  assert.equal(count(top, 'class="strip-i'), 4);
  assert.equal(text(top), 'Beneficiaries 4 in use Spent this month \u00a3140 December 2026 Spent this year \u00a3230 2026 Most this month Reena \u00a390 \u00b7 64%');
  assert.equal(text(p.part('benHow')), 'How this is worked out ' + s.view().how.lines.join(' '), 'under the search, as on every screen (0.72)');
  // The list: one table of records, the server's headings (each one sorts), one row a person.
  const list = p.part('benList');
  assert.ok(list.startsWith('<div class="card rt rt-beneficiaries"><div class="rt-head">'));
  assert.deepEqual([...list.matchAll(/class="rt-sort" data-sort="([a-z]+)"/g)].map(match => match[1]), ['beneficiary', 'relationship', 'month', 'year', 'share', 'status', 'total']);
  assert.equal(count(list, 'class="row tap"'), 4);
  const rohit = rowOf(list, 'rohit');
  assert.equal(text(rohit), 'Rohit You Self \u00b7 not a dependent \u00b7 lives with you \u00b7 2 transactions \u00b7 \u00a350 this month not a dependent \u00b7 lives with you Self \u00a350.00 \u00a3140.00 61% You \u00a3140.00');
  assert.ok(rohit.includes('<div class="rt-c n">\u00a350.00</div><div class="rt-c n">\u00a3140.00</div><div class="rt-c n">61%</div><div class="rt-c"><span class="badge'));
  assert.equal(/undefined|NaN|\[object/.test(page + top + list), false);
  p.done();
});

test('a heading sorts the list by the server\u2019s own figure, and the other way on a second press; the search asks the server', async () => {
  const s = server();
  const p = await screen(s);
  await p.show();
  const order = () => [...p.part('benList').matchAll(/data-open="([a-z-]+)"/g)].map(match => match[1]);
  assert.deepEqual(order(), ['rohit', 'reena', 'aryan', 'natasha']);
  await p.press({ dataset: { sort: 'month' } });
  assert.deepEqual([p.state.beneficiaries.sort, order()], [{ key: 'month', dir: 'down' }, ['reena', 'rohit', 'aryan', 'natasha']]);
  assert.ok(p.part('benList').includes('data-sort="month" aria-pressed="true"') && p.part('benList').includes('<span class="vh">, descending</span>'));
  await p.press({ dataset: { sort: 'month' } });
  assert.deepEqual(order(), ['rohit', 'reena', 'aryan', 'natasha'], 'smallest first, and the two with nothing stay last');
  await p.press({ dataset: { sort: 'beneficiary' } });
  assert.deepEqual(order(), ['aryan', 'natasha', 'reena', 'rohit']);
  assert.deepEqual(p.seen.map(body => body.action), ['view_beneficiaries'], 'sorting asks the server nothing');
  // The search is the server's: what is typed is sent, and the list is what comes back.
  const source = read('app/sections/beneficiaries.js');
  assert.match(source, /state\.beneficiaries\.q = e\.target\.value;\n\s+clearTimeout\(_typing\);\n\s+_typing = setTimeout\(_refresh, SEARCH_PAUSE_MS\);/);
  assert.match(source, /LedgerAPI\.viewBeneficiaries\(beneficiaryFilter\(state\.beneficiaries\), quiet\)/);
  assert.equal(/\.filter\([^)]*\.name/.test(source), false, 'no list is narrowed in the page');
  p.done();
});

test('an open row shows what can be done, the latest spending for that person and the way into Transactions', async () => {
  const s = server();
  const p = await screen(s);
  await p.show();
  await p.tap('reena');
  assert.deepEqual([p.state.beneficiaries.open, p.state.beneficiaries.mode], ['reena', null]);
  const open = rowOf(p.part('benList'), 'reena');
  assert.ok(p.part('benList').includes('data-open="reena" role="button" tabindex="0" aria-expanded="true">'));
  assert.equal(open.includes('row-acts'), false);
  await p.menu('reena');
  const acts = rowOf(p.part('benList'), 'reena');
  assert.match(acts, /<div class="row-acts"><button type="button" data-act="edit" data-id="reena"><svg[\s\S]*?<\/svg>Edit<\/button><button type="button" data-jump="transactions:all:for:reena" data-id="reena"><svg[\s\S]*?<\/svg>Transactions<\/button><button type="button" data-jump="explore:spending\/group\/all\/person=reena" data-id="reena"><svg[\s\S]*?<\/svg>Explore<\/button><button type="button" data-act="retire" data-id="reena"><svg[\s\S]*?<\/svg>Retire<\/button><\/div>/);
  assert.equal(text(open.split('<div class="ben-recent">')[1]), 'Recent spending for Reena 5 Dec 2026 Birthday lunch Groceries \u00a340.00 2 Dec 2026 Tesco &lt;b&gt;Extra&lt;/b&gt; Groceries \u00a350.00 of \u00a3100.00 See in Transactions');
  // A payee's name with markup in it is drawn as text.
  assert.ok(open.includes('Tesco &lt;b&gt;Extra&lt;/b&gt;') && !open.includes('<b>Extra</b>'));
  // The link opens Transactions narrowed to her.
  assert.match(open, /<button type="button" data-go="transactions:all:for:reena">/);
  await p.press({ dataset: { go: 'transactions:all:for:reena' } });
  assert.deepEqual(p.opened, ['transactions:all:for:reena']);
  assert.match(read('app/core/places.js'), /if \(key === 'transactions' && rest\[0\] === 'for' && typeof rest\[1\] === 'string' && rest\[1\] !== ''\) s\.transactions = \{ \.\.\.s\.transactions, who: rest\[1\], group: '', via: false, span: '', status: 'idle', data: null, message: '', open: null \};/);
  // Tapped again it closes; someone with nothing recorded says so and has no link.
  await p.tap('reena');
  assert.equal(p.state.beneficiaries.open, null);
  await p.tap('natasha');
  await p.menu('natasha');
  const none = rowOf(p.part('benList'), 'natasha');
  assert.ok(text(none).includes('Nothing has been recorded for Natasha yet.') && !none.includes('data-go='));
  assert.match(none, /data-act="retire" data-id="natasha"><svg[\s\S]*?<\/svg>Remove<\/button>/);
  p.done();
});

test('New beneficiary opens the server\u2019s form under the head; saving sends the name, its attributes and the draft\u2019s id, then reloads', async () => {
  const s = server();
  const p = await screen(s);
  await p.show();
  assert.equal(p.part('benAdd'), '');
  await p.press({ id: 'benNew' });
  assert.deepEqual([p.state.beneficiaries.mode, p.state.beneficiaries.open], ['new', null]);
  const form = p.part('benAdd');
  // The form is a place below Beneficiaries (0.55): its name is the title, the trail above it the way back, and it is a card with the body's width.
  assert.match(p.dom.mount.innerHTML, /^<div id="benRoot"><div class="ph"><nav class="crumbs" aria-label="Breadcrumb"><ol><li><a href="#view" data-crumb="beneficiaries">Beneficiaries<\/a><\/li><li aria-current="page">New beneficiary<\/li><\/ol><\/nav><h1>New beneficiary<\/h1><p class="sub">Only the name is needed\. The rest can be set now or later\.<\/p><\/div><div id="benAdd"><\/div><\/div>$/);
  assert.match(form, /^<form class="card form-card ben-form" id="benForm" novalidate autocomplete="off">/);
  assert.match(form, /<label for="benName">Name<\/label><input id="benName" data-field="beneficiary_value" autocapitalize="words" maxlength="80" value="">/);
  // The lists are the server's, each standing on "Not set": nothing is given a default, and "self" is not on offer.
  const options = id => [...form.split(`id="${id}"`)[1].split('</select>')[0].matchAll(/<option value="([^"]*)"( selected)?>([^<]*)</g)].map(match => match[1] + (match[2] ? '*' : ''));
  assert.deepEqual(options('benRelationship'), ['*', 'partner', 'child', 'parent', 'relative', 'friend', 'other']);
  assert.deepEqual([options('benDependent'), options('benHousehold')], [['*', 'true', 'false'], ['*', 'true', 'false']]);
  assert.match(form, /<input id="benBirth" data-field="birth_year" inputmode="numeric" maxlength="4" placeholder="Not set" value="" aria-describedby="benBirthHint">/);
  assert.match(form, /<button type="submit" class="primary" id="benSave"><svg[\s\S]*?<\/svg>Add beneficiary<\/button><button type="button" data-act="cancel-new"><svg[\s\S]*?<\/svg>Cancel<\/button>/);
  assert.equal(/type="checkbox"|checked/.test(form), false);

  // A refusal is the server's sentence, in the form, which keeps what was typed.
  Object.assign(p.state.beneficiaries.draft, { beneficiary_value: 'Reena' });
  await p.save();
  assert.deepEqual([p.state.beneficiaries.mode, p.state.beneficiaries.error, p.events], ['new', 'There is already a beneficiary with that name.', []]);
  assert.ok(p.part('benAdd').includes('There is already a beneficiary with that name.') && /id="benName"[^>]*value="Reena"/.test(p.part('benAdd')));

  Object.assign(p.state.beneficiaries.draft, { beneficiary_value: 'Daya <i>Ben</i>', relationship_key: 'parent', birth_year: '1958' });
  const id = p.state.beneficiaries.draft.request_id;
  await p.save();
  assert.deepEqual(p.seen.filter(body => body.action === 'create_beneficiary').at(-1), { action: 'create_beneficiary', relationship_key: 'parent', birth_year: '1958', beneficiary_value: 'Daya <i>Ben</i>', request_id: id });
  assert.equal(p.toast(), 'Added Daya <i>Ben</i>.');
  assert.deepEqual(p.events, [null], 'the reload event, not a load of its own');
  await p.reload();
  assert.deepEqual([p.state.beneficiaries.mode, p.part('benAdd'), p.state.beneficiaries.data.count], [null, '', 5]);
  const list = p.part('benList');
  assert.ok(list.includes('Daya &lt;i&gt;Ben&lt;/i&gt;') && !list.includes('<i>Ben</i>'), 'a name is drawn as text');
  // Escape closes the form; what was typed is put away with it.
  await p.press({ id: 'benNew' });
  assert.equal(await p.key('Escape'), true);
  assert.deepEqual([p.state.beneficiaries.mode, p.state.beneficiaries.draft], [null, null]);
  p.done();
});

test('a new beneficiary whose answer was lost keeps its form, and saving again is the same person', async () => {
  const s = server();
  const p = await screen(s);
  await p.show();
  await p.press({ id: 'benNew' });
  Object.assign(p.state.beneficiaries.draft, { beneficiary_value: 'Asha' });
  p.net.lost = 'create_beneficiary';
  await p.save();
  assert.deepEqual(p.events, [{ keepForms: true }]);
  await p.reload(true);
  assert.deepEqual([p.state.beneficiaries.mode, p.state.beneficiaries.draft.beneficiary_value], ['new', 'Asha']);
  await p.save();
  assert.equal(s.view().rows.filter(row => row.name === 'Asha').length, 1);
  assert.deepEqual(p.events.at(-1), null);
  p.done();
});

test('Edit is the same form on the row; Retire and Remove ask first in the server\u2019s words; Restore brings a retired one back', async () => {
  const s = server();
  const p = await screen(s);
  await p.show();
  await p.tap('reena');
  await p.press({ dataset: { act: 'edit', id: 'reena' } });
  assert.deepEqual([p.state.beneficiaries.mode, p.state.beneficiaries.draft], ['edit', s.view().rows[1].form]);
  // The same form, as a place below the person (0.55): Beneficiaries, Reena, Edit beneficiary.
  assert.match(p.dom.mount.innerHTML, /<li><a href="#view" data-crumb="beneficiaries">Beneficiaries<\/a><\/li><li><a href="#view" data-crumb="beneficiaries:open:reena">Reena<\/a><\/li><li aria-current="page">Edit beneficiary<\/li><\/ol><\/nav><h1>Edit beneficiary<\/h1>/);
  let open = p.part('benAdd');
  assert.match(open, /<form class="card form-card ben-form" id="benForm" novalidate autocomplete="off" data-id="reena">/);
  assert.match(open, /<button type="submit" class="primary" id="benSave"><svg[\s\S]*?<\/svg>Save changes<\/button><button type="button" data-act="cancel" data-id="reena">/);
  assert.equal(open.includes('ben-recent'), false, 'the form stands alone');
  Object.assign(p.state.beneficiaries.draft, { relationship_key: 'partner', birth_year: '20' });
  await p.save('reena');
  // Refused: the server's sentence above the fields, which keep what was typed.
  assert.equal(p.state.beneficiaries.error, 'Enter the birth year as four digits. It cannot be in the future.');
  open = p.part('benAdd');
  assert.ok(open.includes('Enter the birth year as four digits.') && /id="benBirth"[^>]*value="20"/.test(open));
  p.state.beneficiaries.draft.birth_year = '1990';
  await p.save('reena');
  assert.deepEqual([p.toast(), p.events], ['Saved.', [null]]);
  await p.reload();
  assert.deepEqual(s.view().rows[1].form, { beneficiary_value: 'Reena', relationship_key: 'partner', is_dependent: '', is_household: '', birth_year: '1990' });

  // You: the relationship is a sentence, not a list, and there is nothing to retire.
  await p.tap('rohit');
  assert.equal(/data-act="retire"/.test(rowOf(p.part('benList'), 'rohit')), false);
  await p.press({ dataset: { act: 'edit', id: 'rohit' } });
  const self = p.part('benAdd');
  assert.ok(self.includes('<p class="ben-fixed">Self: this is you.</p>') && !self.includes('id="benRelationship"'));
  assert.equal(await p.key('Escape'), true);

  // Retire asks in the row; Keep puts the question away; Yes sends it.
  await p.menu('reena');
  await p.press({ dataset: { act: 'retire', id: 'reena' } });
  open = rowOf(p.part('benList'), 'reena');
  assert.equal(text(open.split('<div class="row-acts">')[1]), 'Retire Reena? They stop being offered when you add a transaction; what was recorded stays. Yes, retire Keep');
  await p.press({ dataset: { act: 'cancel', id: 'reena' } });
  assert.deepEqual([p.state.beneficiaries.mode, p.state.beneficiaries.open], [null, 'reena']);
  await p.press({ dataset: { act: 'retire', id: 'reena' } });
  await p.press({ dataset: { act: 'retire-yes', id: 'reena' } });
  assert.equal(p.toast(), 'Retired Reena. What was recorded for them stays.');
  await p.reload();
  const retired = rowOf(p.part('benList'), 'reena');
  assert.ok(retired.includes('>Retired</span>'));
  await p.menu('reena');
  open = rowOf(p.part('benList'), 'reena');
  assert.match(open, /<div class="row-acts"><span class="tx-ask">Retired: no longer offered when you add a transaction\. What was recorded stays\.<\/span><button type="button" data-act="restore" data-id="reena"><svg[\s\S]*?<\/svg>Restore<\/button><button type="button" data-jump="transactions:all:for:reena"/);
  await p.press({ dataset: { act: 'restore', id: 'reena' } });
  const asked = p.seen.filter(body => body.action === 'update_beneficiary').at(-1);
  assert.deepEqual([asked.beneficiary_key, asked.restore, Object.keys(asked).sort()], ['reena', 'true', ['action', 'beneficiary_key', 'expected_updated_at', 'restore']]);
  assert.equal(p.toast(), 'Reena is back, and is offered again when you add a transaction.');
  await p.reload();
  assert.equal(s.view().rows.find(row => row.beneficiary_key === 'reena').is_active, true);

  // Natasha was never used: Remove, and she is gone from the list.
  await p.menu('natasha');
  await p.press({ dataset: { act: 'retire', id: 'natasha' } });
  assert.ok(text(p.part('benList')).includes('Remove Natasha? Nothing was recorded for them. Yes, remove Keep'));
  await p.press({ dataset: { act: 'retire-yes', id: 'natasha' } });
  assert.equal(p.toast(), 'Removed Natasha. Nothing was recorded for them.');
  await p.reload();
  assert.equal(p.part('benList').includes('data-open="natasha"'), false);
  p.done();
});

test('an empty book of people: the sentence, one button to add the first, and no strip or search', async () => {
  const s = server({ bare: true });
  const sheet = s.runtime.sheets.find(one => one.name === 'beneficiaries');
  sheet.rows.length = 1;
  s.runtime.ctx.bumpDataVersion_();
  const p = await screen(s);
  await p.show();
  const page = p.dom.mount.innerHTML;
  assert.equal(text(page), 'Beneficiaries New beneficiary Import beneficiaries No beneficiaries yet. Add the people your spending is for. New beneficiary');
  assert.equal(/id="benQ"|class="strip/.test(page), false);
  assert.match(page, /<div class="empty"><svg[\s\S]*?<\/svg><p>No beneficiaries yet\. Add the people your spending is for\.<\/p><button type="button" data-add="beneficiary">/);
  await p.press({ dataset: { add: 'beneficiary' } });
  assert.equal(p.state.beneficiaries.mode, 'new');
  assert.ok(p.part('benAdd').includes('id="benForm"'));
  p.done();
});

test('loading and a failure with Try again; an answer that cannot be read is said plainly', async () => {
  const { beneficiariesPage } = await load('app/sections/beneficiaries.js');
  const { state } = await load('app/core/state.js');
  const kept = state.beneficiaries;
  try {
    state.beneficiaries = { ...kept, status: 'loading', data: null };
    assert.equal(text(beneficiariesPage()), 'Beneficiaries Loading beneficiaries\u2026');
    state.beneficiaries = { ...kept, status: 'failed', data: null, message: 'No <network>.' };
    const failed = beneficiariesPage();
    assert.ok(failed.includes('No &lt;network&gt;.') && failed.includes('id="benRetry"'));
  } finally { state.beneficiaries = kept; }
});

test('the screen holds no list, word or sum of its own, and follows the rules every screen does', () => {
  const source = read('app/sections/beneficiaries.js');
  for (const word of ['partner', 'child', 'parent', 'relative', 'friend', 'Not set', '>Yes<', '>No<', "'self'", 'Retire', 'Remove', 'Restore', 'In use']) assert.equal(source.includes(word), false, word);
  assert.equal(/getElementById|fetch\(|localStorage|sessionStorage|indexedDB/.test(source), false);
  assert.equal(/reduce\(|toFixed\(|toLocaleString\(/.test(source), false, 'nothing is added up or formatted in the page');
  // What the user typed, or the server said about them, is escaped wherever it is drawn.
  for (const use of ['esc(row.name)', 'esc(row.line)', 'esc(row.note)', 'esc(row.retire.ask)', 'esc(row.relationship_text)', 'esc(one.what)', 'esc(one.category)', 'esc(one.amount_text)', 'esc(r.title)', 'esc(row.amount_text)', 'esc(row.small_text)',
    "esc(f.beneficiary_value ?? '')", "esc(f.birth_year ?? '')", 'esc(d.not_set)', 'esc(o.label)', 'esc(d.search_label)', 'esc(b.q)']) assert.ok(source.includes(use), use);
  // A change says what happened and dispatches the reload; nothing loads the list directly after it.
  for (const fn of ['async function _send(key, call) {', 'async function _create() {']) {
    const body = source.split(fn)[1].split('\n}')[0];
    assert.ok(body.includes('showMsg(response.data.message)') && body.includes("new CustomEvent('lg:reload')"), fn);
    assert.equal(/_load\(\)|_ask\(/.test(body), false, fn);
  }
  // innerHTML first, events after: the listeners are attached once the page is drawn.
  const render = source.split('export function renderBeneficiaries(mount) {')[1].split('\n}')[0];
  assert.ok(render.indexOf('mount.innerHTML') < render.indexOf('_attachEvents()'));
  assert.ok(source.split('\n').length <= 500);
  // The state, what a reload keeps, and what Escape and Back close.
  assert.ok(read('app/core/state.js').includes("beneficiaries: { status: 'idle', data: null, message: '', q: '', sort: null, open: null, mode: null, draft: null, kept: null, error: '' },"));
  const reload = read('app/main.js').split("addEventListener('lg:reload'")[1].split('});')[0];
  assert.ok(reload.includes("state.beneficiaries = { ...state.beneficiaries, status: 'idle', data: null, message: '', open: null, mode: null, draft: null, error: '' };"));
  const nav = read('app/core/nav.js');
  assert.ok(nav.includes("beneficiaries: s => (s.beneficiaries.mode !== null ? (s.beneficiaries.mode = null, s.beneficiaries.draft = null, s.beneficiaries.error = '', true) : false),"));
  assert.ok(nav.includes("if (s.section === 'beneficiaries') return s.beneficiaries.mode !== null;"));
  // From 1280px the list is read across in its own columns; the files stay under the size every file keeps to.
  assert.match(read('app/style/ledger-additions.css'), /@media\(min-width:1280px\)\{\.rt\.rt-beneficiaries\{--rt-grid:/);
  for (const file of ['app/sections/transactions.js', 'app/core/api.js', 'app/main.js', 'app/core/nav.js', 'app/sections/settings.js', 'app/sections/settings-cards.js']) assert.ok(read(file).split('\n').length <= 500, file);
});

test('a link to the section Settings used to have opens the screen it is now: settings:people', async () => {
  const { movedSection } = await load('app/sections/settings.js');
  const s = server();
  const settings = { status: 'ok', data: JSON.parse(JSON.stringify(s.runtime.get({ action: 'view_settings' }).data)) };
  assert.deepEqual([movedSection(settings, 'people'), movedSection(settings, 'rates'), movedSection(settings, ''), movedSection(settings)], ['beneficiaries', null, null, null]);
  // Followed before the settings have arrived, or from an older server: the one move there has been is known.
  assert.equal(movedSection({ status: 'idle', data: null }, 'people'), 'beneficiaries');
  assert.equal(movedSection({ status: 'ok', data: { ...settings.data, moved: undefined } }, 'people'), 'beneficiaries');
  // The server's list is the one used: a section it says has moved elsewhere goes there.
  assert.equal(movedSection({ status: 'ok', data: { moved: { people: 'payees' } } }, 'people'), 'payees');
  const main = read('app/core/places.js');   // where every link is read since 0.55
  assert.ok(main.includes("const moved = key === 'settings' ? movedSection(s.settings, rest[0]) : null;"));
  assert.ok(main.includes("if (moved !== null) return applyPlace(s, moved, { exact });"));
});

// ── Insights: By beneficiary ──────────────────────────────────────────────────

test('Insights draws By beneficiary as it draws every view: a ring with a legend of names and figures, and the table beside it', async () => {
  const { insightsPage, insightsReadable, openInsight } = await load('app/sections/insights.js');
  const s = server();
  const data = JSON.parse(JSON.stringify(s.runtime.get({ action: 'view_insight', view: 'beneficiaries', span: '30d' }).data));
  assert.equal(insightsReadable(data), true);
  const html = insightsPage({ status: 'ok', data, message: '', span: '30d', view: 'beneficiaries', tab: '', path: [], selected: '', sort: null });
  assert.ok(html.includes('<option value="beneficiaries" selected>By beneficiary</option>'));
  assert.ok(html.includes('<h2 id="insTitle" class="ins-headline" tabindex="-1">Most of the \u00a3140 spent from 24 Nov to 23 Dec 2026 was for Reena: \u00a390 (64%).</h2>'));
  // A ring has its table beside it on a wide window, as every breakdown does.
  assert.deepEqual([html.includes('<div class="ins-main ins-beside ins-wide">'), count(html, 'id="insChart"'), count(html, '<table')], [true, 1, 1]);
  // The same figures as text, for anyone who cannot read the ring: every person, what was spent, the share, the change.
  const table = html.split('<table')[1].split('</table>')[0];
  assert.deepEqual([...table.matchAll(/title="Sort by ([^"]+)"/g)].map(match => match[1]), ['Beneficiary', 'Spent', 'Share', 'Count', 'Change']);
  assert.ok(table.includes('<caption class="vh">Spending by beneficiary</caption>'));
  assert.ok(text(table).includes('Reena \u00a390 64% 2 new') && text(table).includes('Rohit \u00a350 36% 1 \u2212\u00a340 less') && text(table).includes('Total \u00a3140 100% 2'));
  assert.ok(text(html).includes('counts each person\u2019s share once'));
  // 'insights:beneficiaries:30d' opens it from anywhere.
  const state = { insights: { status: 'ok', data, message: '', view: 'categories', span: '6m', tab: '', path: ['x'], selected: 'y', sort: null } };
  openInsight(state, 'beneficiaries', '30d');
  assert.deepEqual([state.insights.view, state.insights.span, state.insights.path, state.insights.status], ['beneficiaries', '30d', [], 'idle']);
  assert.ok(read('app/core/places.js').includes("if (view !== s.insights.view || (span !== '' && span !== s.insights.span)) openInsight(s, view, span);"));
});

// ── Settings → Rates ──────────────────────────────────────────────────────────

test('Settings \u2192 Rates reads as sentences: what a rate is for, facts with their buttons, and headings no one has to decode', async () => {
  const { ratesCard } = await load('app/sections/settings.js');
  const s = server({ bare: true });
  const sheet = s.runtime.ctx.ratesSheet_();
  [['GBP', 68.42], ['INR', 7868.30]].forEach(([currency_code, rate], index) => {
    const row = { rate_on: '2026-12-23', currency_code, rate, source: 'script', id: '00000000-0000-4000-8000-' + String(index).padStart(12, '0'), created_at: '2026-12-23T00:00:00.000Z', updated_at: '2026-12-23T00:00:00.000Z', deleted_at: '' };
    sheet.rows.push(sheet.rows[0].map(h => row[h] ?? ''));
  });
  s.runtime.ctx.bumpDataVersion_();
  const settings = () => ({ status: 'ok', data: JSON.parse(JSON.stringify(s.runtime.get({ action: 'view_settings' }).data)), editing: null });
  let html = ratesCard(settings());
  assert.equal(text(html), 'Exchange rates Rates turn other currencies into GBP (British Pound). They come from Yahoo Finance each day; a transaction uses the rate of its own day, or the latest earlier one. '
    + 'Latest rates Wed 23 Dec 2026 script Daily fetch Off: the rates are fetched only when you press the button. Turn on the daily fetch '
    + 'What each currency is worth Currency 1 GBP buys Worth in GBP As of Indian Rupee \u00b7 INR \u20b9115.00 \u20b91 = \u00a30.008696 23 Dec 2026 Gold \u00b7 by the gram 0.0146 g 1 g = \u00a368.42 23 Dec 2026 '
    + 'About this Every rate is stored as the price of one gram of gold in that currency, so any two currencies are one division apart. Nothing is ever converted at a fixed rate. Source: Yahoo Finance.');
  assert.equal(/Per \u00a31|Per gram of gold|per_base|per_gram/.test(html), false);
  // A table a screen reader can read across: every heading a column's, every currency its row's.
  assert.equal(count(html, '<th scope="col"'), 4);
  assert.equal(count(html, '<th scope="row">'), 2);
  assert.ok(html.includes('id="ratesDaily"') && !html.includes('id="ratesFetch"'), 'today\u2019s rates are in: nothing to fetch');

  // In gold, the owner's own display: grams, in words.
  s.post({ action: 'update_setting', key: 'display_currency', value: 'XAU' });
  html = ratesCard(settings());
  assert.ok(text(html).includes('Rates turn other currencies into gold, by the gram.'));
  assert.ok(text(html).includes('Currency 1 g of gold buys Worth in gold As of British Pound \u00b7 GBP \u00a368.42 \u00a31 = 0.0146 g 23 Dec 2026 Indian Rupee \u00b7 INR \u20b97,868.30 \u20b91 = 0.000127 g 23 Dec 2026'));
  assert.equal(html.includes('XAU'), false);

  // A date with no rate: its own row, the sentence, the dates, and the Fetch button beside them (once on the page).
  s.post({ action: 'update_setting', key: 'display_currency', value: 'GBP' });
  const rupees = s.post({ action: 'create_account', name: 'Rupees', institution: '', subtype_key: 'current', currency_code: 'INR', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0' }).id;
  s.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: rupees, from_amount: '500', occurred_at: '2026-12-10T12:00' });
  html = ratesCard(settings());
  const row = html.split('Dates with no rate')[1].split('</tr>')[0];
  assert.equal(text(row), '1 date with a transaction has no exchange rate, so those amounts are left out of the totals. Fetch today\u2019s rates looks for that one as well. 10 Dec 2026 Fetch today\u2019s rates');
  assert.equal(count(html, 'id="ratesFetch"'), 1);
  // No rates at all: the server's sentence in place of the table.
  const none = settings();
  none.data.rates.rows = [];
  assert.ok(text(ratesCard(none)).includes('No rates have been fetched yet.'));
  // The card names no currency of its own.
  const source = read('app/sections/settings-cards.js');
  for (const word of ['GBP', 'INR', 'XAU', '\u00a3', 'Per \\u00a31', 'GBP buys', 'Worth in']) assert.equal(source.includes(word), false, word);
});
