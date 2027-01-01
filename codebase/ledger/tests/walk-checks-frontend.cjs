// Version 0.42, browser side: what a walk through the app with a real month of
// data found wrong. Recurring shows a recorded or skipped occurrence as the
// server describes it and offers Skip; the add form, while confirming, shows
// the transaction that may already be the one and "It is this one"; an empty
// When is said without sending; the budget's amount starts from the target
// that is there; a statement row waiting for its other account is not ticked.
// Every word and every decision is the server's. Everything here is invented.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const { sectionSource } = require('./support/section-source.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));
const text = html => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

// A seeded server on Monday 21 December 2026: a bank account, a card, and a
// rent on the 1st with a name that would be markup if it were not escaped.
function server() {
  const clock = { now: Date.parse('2026-12-21T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  post({ action: 'seed_lookups' });
  const account = fields => post({ action: 'create_account', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '5000', ...fields }).id;
  const ids = { bank: account({ name: 'Example Bank' }), card: account({ name: 'Barclaycard', subtype_key: 'credit-card', opening_balance: '-683' }) };
  const make = fields => post({ action: 'create_recurring', frequency: 'monthly', day_of_month: '1', start_on: '2026-12-01', end_on: '', subcategory_key: 'rent', from_account_id: ids.bank, amount: '1000', name: 'Rent <b>flat</b>', ...fields }).id;
  const spend = fields => post({ action: 'create_transaction', subcategory_key: 'rent', from_account_id: ids.bank, from_amount: '1000', occurred_at: '2026-12-02T09:00', ...fields });
  const view = (month = '2026-12') => runtime.get({ action: 'view_recurring', month }).data;
  const options = () => ({ status: 'ok', data: runtime.get({ action: 'get_options' }).data, message: '' });
  return { runtime, ids, post, make, spend, view, options };
}
const screen = (data, extra = {}) => ({ status: 'ok', data, message: '', open: null, allOpen: false, form: null, ...extra });

// ── The three calls ───────────────────────────────────────────────────────────

test('the api has the three calls about one occurrence: each a POST with the recurring transaction, the day, and for a link the transaction', async () => {
  const { LedgerAPI } = await load('app/core/api.js');
  const realFetch = globalThis.fetch;
  const seen = [];
  try {
    globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
    LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 60000).toISOString() });
    globalThis.fetch = async (url, options) => { seen.push({ url, options }); return { ok: true, json: async () => ({ ok: true, data: {} }) }; };
    const sent = () => [seen.at(-1).options.method, JSON.parse(seen.at(-1).options.body)];
    await LedgerAPI.skipRecurring('r1', '2026-12-01');
    assert.deepEqual(sent(), ['POST', { action: 'skip_recurring', id: 'r1', date: '2026-12-01', token: 'tok' }]);
    await LedgerAPI.unskipRecurring('r1', '2026-12-01');
    assert.deepEqual(sent(), ['POST', { action: 'unskip_recurring', id: 'r1', date: '2026-12-01', token: 'tok' }]);
    await LedgerAPI.linkRecurring('r1', '2026-12-01', 't9');
    assert.deepEqual(sent(), ['POST', { action: 'link_recurring', id: 'r1', date: '2026-12-01', transaction_id: 't9', token: 'tok' }]);
  } finally {
    globalThis.fetch = realFetch;
    LedgerAPI.setSession(null);
  }
});

// ── B01: Recurring ────────────────────────────────────────────────────────────

test('a recorded occurrence is drawn done in the server\u2019s word, with no Confirm and no Skip; tapped, it says how it came to be done', async () => {
  const { recurringPage } = await load('app/sections/recurring.js');
  const s = server();
  const id = s.make({});
  s.spend({});
  const data = s.view();
  const row = data.rows.find(entry => entry.id === id);
  let html = recurringPage(screen(data), s.options());
  assert.ok(text(html).includes('Done 1') && html.includes('<span class="badge b-positive">Recorded</span>'));   // its group says it on a phone, its column on a computer (0.99)
  assert.equal(html.includes('<small>'), html.split('rec-list')[0].includes('<small>'), 'as expected: nothing under the amount');
  assert.equal(html.includes('data-confirm='), false);
  assert.equal(html.includes('data-act="skip"'), false);
  assert.equal(html.includes('row-acts'), false);
  // Tapped: the server's sentence, then Edit; still nothing to confirm.
  html = recurringPage(screen(data, { open: row.key, menu: '' }), s.options());
  assert.ok(html.includes('<p class="row-note">Recorded on 2 Dec 2026 without Confirm: a transaction on the same account for the same amount. If that was something else, press Unlink.</p>'));
  html = recurringPage(screen(data, { open: row.key, menu: 'only' }), s.options());
  assert.ok(html.includes(`<div class="row-acts"><button type="button" data-act="unlink" data-id="${id}" data-date="${row.date}">`));
  assert.equal(html.includes('data-confirm='), false);
  // The name is escaped wherever it is drawn.
  assert.equal(html.includes('<b>flat</b>'), false);
  assert.ok(html.includes('Rent &lt;b&gt;flat&lt;/b&gt;'));
});

test('a due row shows Confirm and Skip without a tap; a skipped row shows its badge, and Expect again once tapped', async () => {
  const { recurringPage, occurrenceActs } = await load('app/sections/recurring.js');
  const s = server();
  const id = s.make({});
  let data = s.view();
  let row = data.rows.find(entry => entry.id === id);
  let html = recurringPage(screen(data), s.options());
  assert.ok(new RegExp(`<div class="row-acts due"><button type="button" aria-label="Confirm [^"]+" data-confirm="${row.key}">(?:<svg[\\s\\S]*?</svg>)?Confirm</button></div>`).test(html));
  // One action rule (0.46): Confirm is what the row is waiting for; Skip is one tap away, on the opened row, beside it.
  assert.equal(html.includes('data-act="skip"'), false);
  assert.ok(new RegExp(`<div class="row-acts due"><button type="button" aria-label="Confirm [^"]+" data-confirm="${row.key}">(?:<svg[\\s\\S]*?</svg>)?Confirm</button></div><button type="button" class="more-b"[^>]*></button></div><div class="row-acts"><button type="button" data-act="skip" data-id="${id}" data-date="2026-12-01">(?:<svg[\\s\\S]*?</svg>)?Skip</button>`).test(recurringPage(screen(data, { open: row.key, menu: 'only' }), s.options())));
  s.post({ action: 'skip_recurring', id, date: '2026-12-01' });
  data = s.view();
  row = data.rows.find(entry => entry.id === id);
  html = recurringPage(screen(data), s.options());
  assert.ok(html.includes('<span class="badge b-neutral">skipped</span>'));
  assert.equal(html.includes('data-confirm=') || html.includes('data-act="unskip"'), false);
  assert.ok(text(html).includes('1 skipped in December 2026 is left out of the figures.'));
  html = recurringPage(screen(data, { open: row.key, menu: 'over' }), s.options());
  assert.ok(new RegExp(`<p class="row-note">Skipped: it is not expected this time and is left out of the figures above\\.</p><div class="row-acts"><button type="button" data-act="unskip" data-id="${id}" data-date="2026-12-01">(?:<svg[\\s\\S]*?</svg>)?Unskip</button><button type="button" data-act="edit"`).test(html));
  // The row's own actions are whatever the server lists: none from an older server, and nothing that is not an action.
  assert.equal(occurrenceActs({ id: 'r', date: '2026-12-01' }), '');
  assert.equal(occurrenceActs({ id: 'r', date: '2026-12-01', acts: [null, 'skip', { key: 'skip' }, { label: 'Skip' }] }), '');
  assert.ok(occurrenceActs({ id: 'r"', date: '2026-12-01', acts: [{ key: 'skip', label: '<i>Skip</i>', icon: 'x' }] }).includes('data-id="r&quot;"'));
  assert.equal(occurrenceActs({ id: 'r', date: '2026-12-01', acts: [{ key: 'skip', label: '<i>Skip</i>', icon: 'x' }] }).includes('<i>'), false);
});

test('Skip and Expect again send one request, show the server\u2019s sentence (with its Undo after a skip) and ask for the screen again through lg:reload', () => {
  const source = read('app/sections/recurring.js');
  const fn = source.split('async function _occurrence(act, id, date, back = null)')[1].split('\n}')[0];
  assert.ok(fn.includes('await LedgerAPI.skipRecurring(id, date)') && fn.includes('await LedgerAPI.unskipRecurring(id, date)'));
  assert.ok(fn.includes("showMsg(response.data.message, 'success'") && fn.includes("act === 'skip' ? () => _occurrence('unskip', id, date)") && fn.includes('label: undo.label, seconds: undo.seconds'));
  assert.equal((fn.match(/document\.dispatchEvent\(new CustomEvent\('lg:reload', \{ detail: \{ keepForms: true \} \}\)\)/g) ?? []).length, 2);
  // A refusal is said in the server's words, and the screen is asked for again.
  assert.ok(fn.includes("showMsg(response.message, 'warn')"));
  assert.equal(/_load\(|viewRecurring/.test(fn), false);
  // The words on the buttons and in the toast are never the section's.
  const code = source.replace(/^\s*\/\/.*$/gm, '');
  for (const word of ['Skip', 'Unskip', 'skipped', 'recorded', 'Undo', 'not expected']) assert.equal(code.includes(word), false, word);
  // The click is heard on the row's own buttons.
  assert.ok(/const _OCCURRENCE = \['skip', 'unskip', 'unlink'\];/.test(code) && /_OCCURRENCE\.includes\([a-z.]*dataset\.act\)/.test(code));   // and Not this one, since 0.43
});

// ── B01: the add form while confirming ────────────────────────────────────────

test('Confirm carries the day, the transaction that may already be it, and the payee\u2019s hint into the add form; leaving drops them', async () => {
  const { startConfirm, endConfirm } = await load('app/sections/add.js');
  const s = server();
  const id = s.make({ payee_name: 'OldMill Lettings' });
  const paid = s.spend({ from_amount: '1025', occurred_at: '2026-12-09T10:00' });
  const payee = s.runtime.get({ action: 'view_payees' }).data.rows.find(row => row.name === 'OldMill Lettings');
  s.post({ action: 'retire_payee', id: payee.id, expected_updated_at: payee.updated_at });
  const prefill = s.view().rows.find(entry => entry.id === id).confirm.prefill;
  const add = { sub: 'groceries', kind: 'spending', subOf: {}, pick: true, q: '', draft: { amount: '', amount2: '', from: '', to: '', when: '', description: '', payee: '', who: null }, payeeHint: '',
    touched: { sub: false, from: false, to: false }, error: '', flash: null, saving: false, editing: null, confirming: null };
  startConfirm(add, prefill);
  assert.deepEqual([add.confirming.recurring_id, add.confirming.date], [id, '2026-12-01']);
  assert.deepEqual(add.confirming.possible, { transaction_id: paid.id, label: 'It is this one', text: prefill.possible.text });
  assert.equal(add.payeeHint, 'Existing payee: OldMill Lettings \u00b7 retired; saving brings it back');
  endConfirm(add);
  assert.equal(add.confirming, null);
  // From a server that sends neither: nothing is made up.
  startConfirm(add, { ...prefill, possible: undefined, payee_hint: undefined, date: undefined });
  assert.deepEqual([add.confirming.possible ?? null, add.payeeHint], [null, '']);
});

test('the add form shows the server\u2019s warning with its button; "It is this one" ties the transaction and saves nothing, then goes back to Recurring through lg:reload', () => {
  const source = sectionSource('add');
  // Drawn only while confirming something that has a possible match; both texts escaped by the shared pieces.
  assert.ok(source.includes("(c === null || (c.possible ?? null) === null ? '' : `<div id=\"addPossible\">${message('warn', c.possible.text)}<div class=\"ctl\">${button(c.possible.label, { id: 'addIsThis', iconName: 'check' })}</div></div>`)"));
  const fn = source.split('async function _isThis()')[1].split('\n}')[0];
  assert.ok(fn.includes('await LedgerAPI.linkRecurring(c.recurring_id, c.date, c.possible.transaction_id)'));
  assert.equal(/createTransaction|updateTransaction|transactionBody/.test(fn), false);
  assert.ok(/showMsg\(response\.data\.message\);[\s\S]*endConfirm\(a\);[\s\S]*state\.section = 'recurring';[\s\S]*document\.dispatchEvent\(new CustomEvent\('lg:reload'\)\);/.test(fn));
  // Refused: the server's sentence in the form, which stays as it is.
  assert.ok(/if \(response\.ok !== true\) \{\s*a\.error = response\.message;\s*_repaint\(\);/.test(fn));
  assert.ok(source.includes("if (b.id === 'addIsThis') { _isThis(); return; }"));
  for (const word of ['It is this one', 'already recorded', 'may already be']) assert.equal(source.replace(/^\s*\/\/.*$/gm, '').includes(word), false, word);
});

// ── B09: an empty When ────────────────────────────────────────────────────────

test('When emptied by hand is sent as empty, never as now; untouched it is now; and the form says the server\u2019s sentence without sending anything', async () => {
  const { whenSent } = await load('app/sections/add.js');
  const NOW = '2026-12-21T12:00';
  assert.equal(whenSent({ when: '' }, NOW), NOW);
  assert.equal(whenSent({ when: '', whenEmpty: false }, NOW), NOW);
  assert.equal(whenSent({ when: '2026-12-20T08:30' }, NOW), '2026-12-20T08:30');
  assert.equal(whenSent({ when: '', whenEmpty: true }, NOW), '');
  const source = sectionSource('add');
  const save = source.split('async function _save(')[1].split('\n}')[0];
  // Before anything is sent or kept for later: the sentence get_options gave, and the field.
  const guard = save.indexOf("if (a.draft.whenEmpty === true && typeof form.when_required_text === 'string' && form.when_required_text !== '') {");
  assert.ok(guard > 0 && guard < save.indexOf('LedgerAPI.'));
  assert.ok(/a\.error = form\.when_required_text;\s*a\.flash = null;\s*_repaint\(\);\s*el\('addWhen'\)\?\.focus\(\{ preventScroll: true \}\);\s*return;/.test(save));
  // Whether it is empty is read from the field itself, and the field is drawn empty again.
  assert.ok(source.includes("if (input.dataset.field === 'when') whenEmpty = input.value === '';"));
  assert.ok(source.includes("value=\"${esc(d.whenEmpty === true ? '' : d.when === '' ? _now : d.when)}\""));
  assert.equal(source.replace(/^\s*\/\/.*$/gm, '').includes('Enter when'), false);
});

// ── B10: a refusal goes when what it was about is typed ───────────────────────

test('a refusal about an amount or When leaves the screen as soon as that field is typed in; the note about an entry already saved stays', () => {
  const source = sectionSource('add');
  assert.ok(source.includes("if (state.add.error !== '' && state.add.error !== CORRECTION_TEXT && ['amount', 'amount2', 'when'].includes(e.target.dataset.field)) _dropError();"));
  const drop = source.split('function _dropError()')[1].split('\n}')[0];
  assert.ok(drop.includes("state.add.error = '';") && drop.includes("querySelector(':scope > .msg.err')") && drop.includes('.remove()'));
  // Nothing is drawn again for it: the field being typed in keeps its caret.
  assert.equal(/_repaint\(|innerHTML/.test(drop), false);
});

test('the rate hint reads an amount under the same ceiling as the server: ten thousand million is not an amount', async () => {
  const { readAmount, impliedRate } = await load('app/core/implied-rate.js');
  assert.equal(readAmount('9999999999.99'), 9999999999.99);
  for (const typed of ['10000000000', '99999999999', '10,000,000,000']) assert.ok(Number.isNaN(readAmount(typed)), typed);
  assert.equal(impliedRate('99999999999', '5'), '');
});

// ── B03 and B14: Budget ───────────────────────────────────────────────────────

function budgetServer() {
  const s = server();
  const spend = (key, amount) => s.post({ action: 'create_transaction', subcategory_key: key, from_account_id: s.ids.bank, from_amount: amount, occurred_at: '2026-12-10T12:00' });
  s.post({ action: 'set_budget', subcategory_key: 'groceries', amount: '300', month: '2026-12' });
  s.post({ action: 'set_budget', subcategory_key: 'eating-out', amount: '45.5', month: '2026-12' });
  spend('groceries', '120');
  spend('coffee-snacks', '10.50');
  return { ...s, budget: () => s.runtime.get({ action: 'view_budget', month: '2026-12' }).data };
}
const budgetScreen = (data, more = {}) => ({ status: 'ok', data, message: '', sub: '', amount: '', filled: '', error: '', focus: false, ...more });

test('a category line shows the server\u2019s second sentence under what is left, when some of its spending has no target; a line without one draws nothing more', async () => {
  const { budgetPage } = await load('app/sections/budget.js');
  const s = budgetServer();
  const html = budgetPage(budgetScreen(s.budget(), { groups: { food: true } }), s.options());
  // The row's detail line since 0.46 (every row amount to two decimals); every other line's is empty.
  assert.ok(html.includes('<div class="m rt-d">Another \u00a310.50 was spent here on subcategories with no target: \u00a3130.50 in all.</div>'));
  assert.equal((html.match(/<div class="m rt-d">[^<]/g) ?? []).length, 1);
  assert.ok(text(html).includes('Food \u00a3120.00 of \u00a3345.50 Another \u00a310.50 was spent here'));
  // The sentence is the server's and escaped; an older answer without it draws the line as before.
  const source = read('app/sections/budget.js');
  assert.ok(source.includes('recordCells(line, columns)') && read('_shared/records.js').includes('<${tag} class="m rt-d">${_cell(cells.detail ?? \'\')}</${tag}>'));
  assert.equal(budgetPage(budgetScreen({ ...s.budget(), columns: undefined }), s.options()).includes('rt-d'), false);
  assert.equal(source.replace(/^\s*\/\/.*$/gm, '').includes('no target'), false);
});

test('the amount starts from the target the chosen subcategory has, follows another choice, and never replaces what was typed', async () => {
  const { chosenSub, presentTarget, budgetPage } = await load('app/sections/budget.js');
  const s = budgetServer();
  const data = s.budget(), options = s.options();
  const groups = options.data.budget_form.groups;
  // Looked up, never worked out: the server's text for that subcategory, or nothing.
  assert.deepEqual([presentTarget(data.form, 'groceries'), presentTarget(data.form, 'eating-out'), presentTarget(data.form, 'alcohol')], ['300', '45.50', '']);
  for (const form of [null, undefined, {}, { targets: null }, { targets: { groceries: 300 } }]) assert.equal(presentTarget(form, 'groceries'), '');
  // The row stands on the one chosen, else the first listed.
  const first = groups[0].options[0].value;
  assert.deepEqual([chosenSub({ sub: '' }, groups), chosenSub({ sub: 'eating-out' }, groups), chosenSub({ sub: 'no-such' }, groups), chosenSub({ sub: '' }, [])], [first, 'eating-out', first, '']);
  // Drawn with the amount the screen holds.
  const html = budgetPage(budgetScreen(data, { sub: 'groceries', amount: '300', filled: '300' }), options);
  assert.ok(/<input id="budAmount"[^>]* value="300">/.test(html));
  // The rule that fills it: only while the field is empty or still holds what it was filled with.
  const source = read('app/sections/budget.js');
  const fill = source.split('function _prefill(b, groups)')[1].split('\n}')[0];
  assert.ok(fill.includes("if (b.amount === '' || b.amount === b.filled) { b.amount = presentTarget(b.data.form, sub); b.filled = b.amount; }"));
  assert.ok(fill.includes("if (b.notes === '' || b.notes === b.notesFilled) { b.notes = presentNotes(b.data.form, sub); b.notesFilled = b.notes; }"));
  assert.ok(source.includes("if (state.budget.status === 'ok' && budgetGroupsReadable(state.options)) _prefill(state.budget, state.options.data.budget_form.groups);"));
  assert.equal(/Number\(|parseFloat|toFixed/.test(fill), false);
});

// ── B11: a statement row that waits for its other account ─────────────────────

test('a statement row whose category needs another account is unticked until one is chosen, then ticked; a plain category ticks as before', async () => {
  const { awaitsOther, settleTick } = await load('app/sections/import-table.js');
  const preview = { categories: { out: [{ value: 'groceries', other: null }, { value: 'debt-repayment', other: { label: 'To', accounts: [] } }], in: [{ value: 'refund', other: null }] } };
  const row = { n: 0, direction: 'out', tick_with_category: true };
  assert.equal(awaitsOther(preview, row, { subcategory_key: 'debt-repayment', other_account_id: '' }), true);
  assert.equal(awaitsOther(preview, row, { subcategory_key: 'debt-repayment' }), true);
  assert.equal(awaitsOther(preview, row, { subcategory_key: 'debt-repayment', other_account_id: 'card' }), false);
  assert.equal(awaitsOther(preview, row, { subcategory_key: 'groceries', other_account_id: '' }), false);
  assert.equal(awaitsOther(preview, row, { subcategory_key: '', other_account_id: '' }), false);
  assert.equal(awaitsOther(preview, { ...row, direction: 'in' }, { subcategory_key: 'debt-repayment', other_account_id: '' }), false);   // not in that direction's list
  for (const broken of [null, {}, { categories: null }, { categories: { out: 'x' } }]) assert.equal(awaitsOther(broken, row, { subcategory_key: 'debt-repayment', other_account_id: '' }), false);
  const settled = (choice, r = row, wasWaiting = false) => { const c = { ...choice }; settleTick(preview, r, c, wasWaiting); return c.selected; };
  // A transfer chosen with no account yet: off, even if it was ticked.
  assert.equal(settled({ subcategory_key: 'debt-repayment', other_account_id: '', selected: true }), false);
  // The account chosen: on, because the server said that was all it waited for.
  assert.equal(settled({ subcategory_key: 'debt-repayment', other_account_id: 'card', selected: false }), true);
  // A row the server ticked from the start and the user unticked on purpose keeps its tick off when the category changes...
  assert.equal(settled({ subcategory_key: 'groceries', other_account_id: '', selected: false }, { ...row, tick_with_category: false }), false);
  // ...unless it was the other account it had been waiting for.
  assert.equal(settled({ subcategory_key: 'debt-repayment', other_account_id: 'card', selected: false }, { ...row, tick_with_category: false }, true), true);
  // No category: off.
  assert.equal(settled({ subcategory_key: '', other_account_id: '', selected: true }), false);
  // The screen uses them where a category, an account or a tick changes, and says the server's sentence.
  const source = read('app/sections/import.js');
  assert.ok((source.match(/settleTick\(/g) ?? []).length >= 3 && source.includes('awaitsOther(imp.preview, row, choice)'));
  assert.ok(source.includes('p.other_required_text'));
  assert.equal(source.replace(/^\s*\/\/.*$/gm, '').includes('other account'), false);
});
