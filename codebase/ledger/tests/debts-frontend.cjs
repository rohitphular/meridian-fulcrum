// Task 13, browser side: Debts draws what view_debts sends and works nothing
// out. It is a month screen between Accounts and Recurring, and is loaded
// again after every change and every change of month.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));

// A seeded server on 19 November 2026 with a bank account and (unless empty)
// a loan that ends, a card over its limit and a loan with nothing set up.
function server({ empty = false } = {}) {
  const clock = { now: Date.parse('2026-11-19T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  runtime.post({ action: 'seed_lookups' });
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const add = fields => post({ action: 'create_account', institution: '', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields }).id;
  const ids = { bank: add({ name: 'Example Bank', subtype_key: 'current', opening_balance: '5000' }) };
  if (!empty) {
    ids.loan = add({ name: 'Loan <A>', subtype_key: 'personal-loan', opening_balance: '-1510', terms: { interest_rate: '105.9' } });
    ids.card = add({ name: 'Card B', subtype_key: 'credit-card', opening_balance: '-803.14', terms: { interest_rate: '34.9', credit_limit: '500' } });
    ids.family = add({ name: 'Family loan C', subtype_key: 'personal-loan', opening_balance: '-10000' });
    post({ action: 'create_recurring', name: 'Loan A repayment', subcategory_key: 'debt-repayment', from_account_id: ids.bank, to_account_id: ids.loan, amount: '191.37',
      frequency: 'monthly', day_of_month: '9', start_on: '2026-08-09', end_on: '2027-06-09' });
    post({ action: 'create_transaction', subcategory_key: 'interest-charged', from_account_id: ids.card, from_amount: '20', occurred_at: '2026-11-10T12:00' });
  }
  return { runtime, ids, post, view: (month = '2026-11') => runtime.get({ action: 'view_debts', month }).data };
}
const text = html => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const screen = data => ({ status: 'ok', data, message: '' });

test('the api has viewDebts: a GET carrying the month, or nothing for this month', async () => {
  const { LedgerAPI } = await load('app/core/api.js');
  const realFetch = globalThis.fetch;
  const seen = [];
  try {
    globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
    LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 60000).toISOString() });
    globalThis.fetch = async (url, options) => { seen.push({ url, options }); return { ok: true, json: async () => ({ ok: true, data: {} }) }; };
    const query = () => Object.fromEntries(new URL(seen.at(-1).url).searchParams);
    await LedgerAPI.viewDebts('2026-10');
    assert.deepEqual([seen.at(-1).options.method, query()], ['GET', { action: 'view_debts', month: '2026-10', token: 'tok' }]);
    await LedgerAPI.viewDebts('');
    assert.deepEqual(query(), { action: 'view_debts', token: 'tok' });
  } finally {
    globalThis.fetch = realFetch;
    LedgerAPI.setSession(null);
  }
});

test('Debts is a section between Accounts and Recurring, a month screen under More on a phone, with an icon that exists', async () => {
  const { hasIcon } = await load('_shared/icons.js');
  const { dockLayout } = await load('_shared/utils.js');
  const { dockKeys } = await load('app/sections/forms.js');
  const { SECTIONS } = await load('app/sections/sections.js');
  const keys = SECTIONS.map(section => section.key);
  assert.deepEqual(keys, ['home', 'alerts', 'transactions', 'accounts', 'budget', 'debts', 'owed', 'recurring', 'forecast', 'goals', 'insights', 'explore', 'payees', 'beneficiaries', 'projects', 'categories', 'settings']);
  const entry = SECTIONS.find(section => section.key === 'debts');
  assert.deepEqual([entry.label, entry.month, hasIcon(entry.icon), typeof entry.render], ['Debts', true, true, 'function']);
  const dock = dockLayout(dockKeys(keys));   // the dock also holds the shortcut to the form (0.39)
  assert.deepEqual(dock.main, ['home', 'transactions', 'add', 'accounts']);
  assert.ok(dock.rest.includes('debts'));
});

test('the page from a real answer: the title and its line, four figures, a card per debt in the server\u2019s order, and the timeline', async () => {
  const { debtsPage, debtsReadable } = await load('app/sections/debts.js');
  const data = server().view();
  assert.equal(debtsReadable(data), true);
  const html = debtsPage(screen(data));
  // One line of facts under the title; the rules are behind the disclosure (0.46).
  assert.ok(html.startsWith('<div class="ph ph-row"><div class="ph-t"><h1>Debts</h1><p class="sub">3 debts · costliest first</p></div><div class="ph-acts"><button type="button" id="debtAdd" class="primary">'), html.slice(0, 220));
  assert.ok(html.includes('<details class="how"><summary>How this is worked out</summary><div class="how-b"><p>Costliest first.</p><p>Still to pay is every payment to the end, not the settlement figure.</p>'));
  // Four figures in the one strip: a label, a figure in ink, and at most one note.
  assert.equal((html.match(/<dl class="strip debt-figures">/g) || []).length, 1);
  assert.equal((html.match(/<div class="strip-i/g) || []).length, 4);
  assert.equal(html.includes('class="stat"'), false);
  assert.ok(html.includes('<div class="strip-i lead"><div><dt>Total owed</dt><dd><b>£12,333</b></dd></div></div>'));
  assert.ok(html.includes('<div class="strip-i"><div><dt>Still to pay</dt><dd><b>£1,340</b><small>debts with an end date</small></dd></div></div>'));
  assert.ok(html.includes('<dt>Cost of debt</dt><dd><b>£20</b><small>November 2026</small></dd>'));
  // One card per debt, costliest first; the name is escaped.
  const cards = html.split('<div class="debts">')[1].split('<div class="card"><div class="card-h">')[0];
  assert.equal((cards.match(/<div class="card">/g) || []).length, 3);
  assert.ok(cards.indexOf('Loan &lt;A&gt;') < cards.indexOf('Card B') && cards.indexOf('Card B') < cards.indexOf('Family loan C'));
  assert.equal(html.includes('Loan <A>'), false);
  const words = text(html);
  assert.ok(words.includes('Loan &lt;A&gt; Personal Loan £1,510.00 owed 105.9% interest No repayment recorded £191.37 a month · 7 payments left · ends Jun 2027 Still to pay £1,339.59'));
  assert.ok(words.includes('Card B Credit Card £823.14 owed 34.9% interest Over limit No schedule £500 limit · −£323.14 available Interest and fees so far £20'));
  assert.ok(words.includes('Family loan C Personal Loan £10,000.00 owed No schedule'));
  // The rate is a badge in ink; a warning flag is amber; a plain one has no tone. What is owed is never red.
  assert.ok(html.includes('<span class="badge b-info">105.9% interest</span><span class="badge b-warning">No repayment recorded</span>'));
  assert.ok(html.includes('<span class="badge b-danger">Over limit</span><span class="badge b-neutral">No schedule</span>'));
  assert.equal(/class="[^"]*\bneg\b/.test(html), false);
  // The limit bar is drawn from the server's percentage, red only when over.
  assert.ok(html.includes('<div class="bar" role="img" aria-label="Share of the limit used"><i class="over" style="width:100.00%"></i></div><span class="m">£500 limit · −£323.14 available</span>'));
  assert.equal((html.match(/<div class="use">/g) || []).length, 1);
  // The timeline: a bar to the end month, and what that frees.
  assert.ok(html.includes('<div class="card"><div class="card-h"><h2>When each debt ends</h2><span class="card-m">to June 2027</span></div><div class="tl"><span class="tl-n">Loan &lt;A&gt;</span><div class="track"><i style="width:100.00%"></i></div><span class="mut tl-e">Jun 2027</span></div>'
    + '<p class="tl-free mut">frees £191 a month → Monthly repayments fall to £0</p></div>'), html.slice(html.indexOf('When each debt ends') - 60, html.indexOf('When each debt ends') + 500));
  // What the bars are measured from is behind the disclosure.
  assert.ok(data.how.lines.includes('Bars are measured from 19 Nov 2026 to June 2027.'));
  // New debt is the one button (0.77); a debt's own are there once its row is opened, in the server's words.
  assert.deepEqual([(html.split('id="debtPlan"')[0].match(/<button/g) || []).length, text(html.split('class="ph-acts">')[1].split('</div>')[0])], [1, 'New debt']);
  assert.equal((cards.match(/aria-expanded="false"/g) || []).length, 3);
  const opened = debtsPage({ ...screen(data), open: data.debts[1].id, menu: 'only' });
  assert.deepEqual([...opened.matchAll(/<button type="button" data-act="(\w+)" data-id="([^"]+)">/g)].map(m => [m[1], m[2] === data.debts[1].id]), [['edit', true], ['transactions', true]]);
  assert.ok(text(opened).includes('Edit Transactions'));
});

test('a card within its limit has a plain bar, and a debt with nothing to say has no badges and no lines', async () => {
  const { debtsPage } = await load('app/sections/debts.js');
  const data = server().view();
  const card = { ...data.debts[1], flags: [], rate_text: '', line: '', more: '', limit: { ...data.debts[1].limit, over: false, percent: '25.00' } };
  const html = debtsPage(screen({ ...data, debts: [card], plan: null, timeline: { ...data.timeline, show: false } }));
  assert.ok(html.includes('<i style="width:25.00%"></i>'));
  assert.equal(/class="fl|class="facts|class="tl"|<h2>/.test(html), false);
});

test('with no debts there is a sentence with an icon, not an empty grid, and no timeline', async () => {
  const { debtsPage, debtsReadable } = await load('app/sections/debts.js');
  const data = server({ empty: true }).view();
  assert.equal(debtsReadable(data), true);
  const html = debtsPage(screen(data));
  assert.ok(html.includes('<div class="card"><div class="empty">') && text(html).includes('No debts. Nothing is owed. New debt'));
  assert.equal(html.includes('class="debts"'), false);
  assert.equal(html.includes('class="tl"'), false);
});

test('loading, a failure with Try again, a note about a missing rate, and an answer that cannot be read', async () => {
  const { debtsPage, debtsReadable } = await load('app/sections/debts.js');
  assert.ok(text(debtsPage({ status: 'loading', data: null, message: '' })).includes('Loading what is owed'));
  const failed = debtsPage({ status: 'failed', data: null, message: 'Something <went> wrong.' });
  assert.ok(failed.includes('Something &lt;went&gt; wrong.') && failed.includes('id="debtRetry" class="primary"'));
  const data = server().view();
  assert.ok(debtsPage(screen({ ...data, note: 'No rate for <INR>.' })).includes('<div class="msg warn" role="status">') );
  assert.ok(debtsPage(screen({ ...data, note: 'No rate for <INR>.' })).includes('No rate for &lt;INR&gt;.'));
  for (const broken of [null, {}, { ...data, figures: null }, { ...data, debts: 'x' }, { ...data, timeline: null }, { ...data, timeline: {} }, { ...data, sub: undefined }]) assert.equal(debtsReadable(broken), false);
});

test('Debts is asked for again after every change and every change of month', () => {
  const main = read('app/main.js');
  const body = event => main.split(`addEventListener('${event}'`)[1].split('});')[0];
  for (const event of ['lg:reload', 'lg:month']) assert.ok(body(event).includes("state.debts = { status: 'idle', data: null, message: '', open: null };"), event);
  assert.ok(read('app/core/state.js').includes("debts: { status: 'idle', data: null, message: '', open: null },"));
  const source = read('app/sections/debts.js');
  assert.ok(source.includes("if (state.debts.status === 'idle') _load();"));
  assert.ok(source.includes("LedgerAPI.viewDebts(state.month ?? '')") && source.includes('if (ticket !== _ticket) return;'));
  assert.ok(source.includes("if (state.section === 'debts' && _mount !== null) draw('debts', renderDebts, _mount);"));
});

test('every value from the server is escaped, and the section holds no lists, rules or sums of its own', () => {
  const source = read('app/sections/debts.js');
  for (const field of ['debt.name', 'debt.subtype', 'debt.owed_text', 'debt.owed_label',
    'limit.text', 'debt.line', 'debt.more', 'row.name', 'row.percent', 'row.end_text', 'row.text']) {
    const uses = [...source.matchAll(new RegExp('\\$\\{([^}]*\\b' + field.replace(/\./g, '\\.') + '\\b[^}]*)\\}', 'g'))];
    assert.ok(uses.length > 0, field);
    for (const match of uses) assert.ok(match[1].includes('esc(') || /===/.test(match[1]), `${field}: ${match[0]}`);
  }
  // The shared pieces escape what they are given.
  for (const use of ["statStrip(d.figures, { className: 'debt-figures' })", 'disclosure(d.how)', "badge(debt.rate_text, 'info') + badges(debt.flags)", 'cardHead(timeline.title,', "progressBar({ percent: limit.percent, tone: limit.over ? 'over' : '', label: limit.label })"]) assert.ok(source.includes(use), use);
  assert.ok(source.includes('pageHead(d.title, d.sub,') && source.includes("warning(d.note, d.note_link)") && source.includes('emptyState(d.empty_icon, d.empty_text,') && source.includes('chip(debt.icon)'));
  // The words that are rules or lists are the server's.
  const code = source.replace(/^\s*\/\/.*$/gm, '');
  for (const word of ['Total owed', 'Monthly repayments', 'Still to pay', 'Cost of debt', 'interest', 'payments left', 'a month', 'Over limit', 'over_limit', 'no_schedule', 'above_zero', 'No debts',
    'Costliest', 'frees', 'debt-repayment', 'cost-of-debt', 'liability', 'credit-card', 'GBP', '£'])
    assert.equal(code.includes(word), false, word);
  // No arithmetic, formatting, ordering or dates worked out, no request built here.
  assert.equal(/toFixed|toLocaleString|parseFloat|parseInt|Number\(|Intl\.|Math\.|new Date|\.sort\(|\.reduce\(|\.filter\(| [*\/] /.test(code), false);
  assert.equal(/fetch\(|getElementById|loadAll/.test(source), false);
  // innerHTML first, events after; listeners on the root.
  assert.ok(/mount\.innerHTML = `<div id="debtRoot">\$\{debtsPage\(state\.debts\)\}<\/div>`;[^;]*?if \(el\('debtRoot'\) !== null\) _attachEvents\(\);/.test(source));
});

test('the styles Debts uses exist', () => {
  const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css'));
  for (const rule of ['.debts{', '.debts .card{', '.debts .row{', '.use{', '.facts{', '.badge.b-info{', '.bar i.over{', '.tl{', '.tl .track{', '.tl .track i{', '.tl-free{', '.debt-fl{', '.strip{', '.how{'])
    assert.ok(css.includes(rule), rule);
});

test('the payee edit form offers the debts from the payload and sends the one chosen; an older server that sends none is left alone', async () => {
  const { payeeBody } = await load('app/sections/payees.js');
  const source = read('app/sections/payees-form.js');   // the form is a file of its own since 0.55
  for (const use of ['esc(d.debt_label)', 'esc(d.debt_hint)', '_options(d.debts, f.linked_account_id)', 'data-field="linked_account_id"', '!Array.isArray(d.debts)']) assert.ok(source.includes(use), use);
  for (const word of ['Interest and fees', 'liability']) assert.equal(source.includes(word), false, word);
  const { runtime, ids, post, view } = server();
  post({ action: 'create_transaction', subcategory_key: 'debt-fees', from_account_id: ids.bank, from_amount: '3.50', occurred_at: '2026-11-11T12:00', payee_name: 'Card B Bank' });
  const row = runtime.get({ action: 'view_payees' }).data.rows[0];
  assert.equal(view().debts[1].more, 'Interest and fees so far £20');
  post({ action: 'update_payee', ...payeeBody(row, { ...row.form, linked_account_id: ids.card }) });
  assert.equal(view().debts[1].more, 'Interest and fees so far £23.50');
  assert.equal('linked_account_id' in JSON.parse(JSON.stringify(payeeBody(row, { name: 'Card B Bank', payee_type_key: '', channel: '', area: '' }))), false);
});

test('the debt plan (0.91): first under the figures, in the server\u2019s words; its rows are not the boxes below; a refusal stands beside what was typed', async () => {
  const { debtsPage } = await load('app/sections/debts.js');
  const { planCard, planReadable, isPlanRow } = await load('app/sections/debts-plan.js');
  const data = server().view(), plan = data.plan, page = (more = {}) => debtsPage({ ...screen(data), ...more });
  assert.equal(planReadable(plan), true);
  assert.ok(page().indexOf('id="debtPlan"') > page().indexOf('debt-figures') && page().indexOf('id="debtPlan"') < page().indexOf('class="debts"'));
  for (const one of plan.figures) assert.ok(planCard(plan, {}).includes(`<dt>${one.label}</dt><dd><b>${one.text}</b>`), one.label);
  assert.ok(plan.rows.every((row, n) => row.n === String(n + 1)));
  // One debt, two rows: a menu in one opens none in the other.
  const first = plan.rows[0].id, menus = html => html.split('class="row-acts').length - 1;
  assert.deepEqual([menus(page({ open: 'plan:' + first, menu: 'only' })), menus(page({ open: first, menu: 'only' })), isPlanRow('plan:x'), isPlanRow('x')], [1, 1, true, false]);
  assert.ok(planCard(plan, { open: 'plan:' + first, menu: 'only', dating: first }).includes('<option value="" selected>No date</option>'));
  const wrong = planCard(plan, { planDraft: '1<2', planError: 'No <number>.' });
  assert.ok(wrong.includes('value="1&lt;2" aria-invalid="true"') && wrong.includes('No &lt;number&gt;.'));
  const many = { ...plan, rows: Array.from({ length: 9 }, (_, n) => ({ ...plan.rows[0], id: 'r' + n, name: '<b>' + n, n: String(n + 1) })), shown: 5 };
  assert.deepEqual([planCard(many, {}).split('data-open=').length - 1, planCard(many, { planAll: true }).split('data-open=').length - 1 - plan.out.rows.length], [5, 9]);
  assert.ok(!planCard(many, {}).includes('<b>0'));
  for (const bad of [null, undefined, {}, { ...plan, rows: null }, { ...plan, by: {} }]) assert.equal(planCard(bad, {}), '');
});
