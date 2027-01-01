// Task 09, browser side: the payee field of the add form (suggestions, the
// server's hint, what a payee used before fills in) and the Payees screen,
// which renders view_payees and decides nothing itself.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const { sectionSource } = require('./support/section-source.cjs');
const load = file => import(path.join(ROOT, file));

// A seeded server with two bank accounts and a card.
function server() {
  const clock = { now: Date.parse('2026-12-21T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  runtime.post({ action: 'seed_lookups' });
  const add = fields => runtime.post({ action: 'create_account', institution: '', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields }).data.id;
  const ids = {
    bank: add({ name: 'Example Bank', subtype_key: 'current', opening_balance: '1000' }),
    savings: add({ name: 'Marcus', subtype_key: 'savings' }),
    card: add({ name: 'Barclaycard', subtype_key: 'credit-card', opening_balance: '-683' }),
  };
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const spend = fields => post({ action: 'create_transaction', subcategory_key: 'groceries', occurred_at: WHEN, from_account_id: ids.bank, from_amount: '10', ...fields });
  return { runtime, ids, post, spend, form: () => runtime.get({ action: 'get_options' }).data.add_form, match: name => runtime.get({ action: 'match_payee', name }).data };
}
const of = (form, key) => form.categories.find(row => row.subcategory_key === key);
const WHEN = '2026-12-20T18:30';
const draft = fields => ({ amount: '', amount2: '', from: '', to: '', when: '', description: '', payee: '', ...fields });
const fresh = fields => ({ sub: 'groceries', kind: 'spending', draft: draft(), touched: { sub: false, from: false, to: false }, editing: null, ...fields });

test('the api has the payee calls; the name lookup is a quiet GET and the list filter drops empty values', async () => {
  const { LedgerAPI } = await load('app/core/api.js');
  for (const name of ['matchPayee', 'viewPayees', 'updatePayee', 'mergePayee', 'retirePayee']) assert.equal(typeof LedgerAPI[name], 'function', name);
  const realFetch = globalThis.fetch;
  const seen = [];
  let busy = 0;
  try {
    globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
    LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 60000).toISOString() });
    LedgerAPI.onBusy(() => { busy++; }, () => {});
    globalThis.fetch = async (url, options) => { seen.push({ url, options }); return { ok: true, json: async () => ({ ok: true, data: {} }) }; };
    const query = () => Object.fromEntries(new URL(seen.at(-1).url).searchParams);
    await LedgerAPI.matchPayee("Sainsbury's & Co");
    assert.deepEqual([seen.at(-1).options.method, query()], ['GET', { action: 'match_payee', name: "Sainsbury's & Co", token: 'tok' }]);
    assert.equal(busy, 0);   // asked while typing: the loader stays down
    await LedgerAPI.viewPayees({ q: '', unset_only: '' });
    assert.deepEqual([query(), busy], [{ action: 'view_payees', token: 'tok' }, 1]);
    await LedgerAPI.viewPayees({ q: 'tesco', unset_only: 'true' });
    assert.deepEqual(query(), { action: 'view_payees', q: 'tesco', unset_only: 'true', token: 'tok' });
    const body = () => JSON.parse(seen.at(-1).options.body);
    await LedgerAPI.updatePayee({ id: 'a', expected_updated_at: 'u', name: 'Tesco' });
    assert.deepEqual([seen.at(-1).options.method, body()], ['POST', { action: 'update_payee', id: 'a', expected_updated_at: 'u', name: 'Tesco', token: 'tok' }]);
    await LedgerAPI.mergePayee('a', 'b', 'u');
    assert.deepEqual(body(), { action: 'merge_payee', from_id: 'a', into_id: 'b', expected_updated_at: 'u', token: 'tok' });
    await LedgerAPI.retirePayee('a', 'u');
    assert.deepEqual(body(), { action: 'retire_payee', id: 'a', expected_updated_at: 'u', token: 'tok' });
  } finally {
    globalThis.fetch = realFetch;
    LedgerAPI.setSession(null);
    LedgerAPI.onBusy(() => {}, () => {});
  }
});

test('Payees is a section, before Categories, with icons that exist: its own and one per payee type', async () => {
  const { hasIcon } = await load('_shared/icons.js');
  const sections = read('app/sections/sections.js');
  const keys = [...sections.matchAll(/key: '([a-z]+)'/g)].map(match => match[1]);
  assert.deepEqual(keys, ['home', 'alerts', 'transactions', 'accounts', 'budget', 'debts', 'owed', 'recurring', 'forecast', 'goals', 'insights', 'explore', 'payees', 'beneficiaries', 'projects', 'categories', 'settings']);   // Home leads since task 11
  const entry = /\{ key: 'payees', label: 'Payees', icon: '([a-z]+)', render: renderPayees \}/.exec(sections);   // not a month screen
  assert.equal(hasIcon(entry[1]), true);
  const { ctx } = gasRuntime();
  for (const type of ctx.payeeTypes_()) assert.equal(hasIcon(type.icon), true, type.value);
  assert.equal(hasIcon(ctx.PAYEE_ICON ?? 'store'), true);
  const { runtime, spend } = server();
  spend({ payee_name: 'Tesco' });
  for (const row of runtime.get({ action: 'view_payees' }).data.rows) {
    assert.equal(hasIcon(row.icon), true);
    for (const action of row.actions) assert.equal(hasIcon(action.icon), true, action.key);
  }
});

test('the form sends payee_name on income and spending and nothing on a transfer; the server takes it as sent', async () => {
  const { transactionBody } = await load('app/sections/add.js');
  const { runtime, ids, form } = server();
  const f = form();
  const spend = transactionBody(draft({ amount: '12', from: ids.bank, payee: 'Fred Bakery' }), of(f, 'groceries'), WHEN, f);
  assert.equal(spend.payee_name, 'Fred Bakery');
  assert.equal('payee_id' in spend, false);   // the server decides whether the name is new
  const first = runtime.post({ action: 'create_transaction', ...spend });
  assert.equal(first.data.message, 'Saved. New payee “Fred Bakery” added. Example Bank is now £988.00.');
  const again = runtime.post({ action: 'create_transaction', ...transactionBody(draft({ amount: '3', from: ids.bank, payee: 'fred  bakery' }), of(f, 'groceries'), WHEN, f) });
  assert.deepEqual([again.data.payee.id, again.data.payee.created], [first.data.payee.id, false]);
  assert.equal(transactionBody(draft({ amount: '6400', payee: 'Vega Investments' }), of(f, 'monthly-pay'), WHEN, f).payee_name, 'Vega Investments');
  // A payee typed before the kind was changed is not sent with a transfer or an adjustment.
  const move = transactionBody(draft({ amount: '50', from: ids.bank, to: ids.savings, payee: 'Fred Bakery' }), of(f, 'move-money'), WHEN, f);
  assert.equal('payee_name' in move, false);
  assert.equal(runtime.post({ action: 'create_transaction', ...move }).ok, true);
  assert.equal('payee_name' in transactionBody(draft({ amount: '5', to: ids.bank, payee: 'x' }), of(f, 'balance-increase'), WHEN, f), false);
});

test('payeeList puts the payees used with the subcategory first, in the server\'s order, then the rest', async () => {
  const { payeeList } = await load('app/sections/add.js');
  const { spend, form } = server();
  for (const [name, key] of [['Tesco', 'groceries'], ['Aldi', 'groceries'], ['Aldi', 'groceries'], ['Wahaca', 'eating-out'], ['Boots', 'personal-care']]) spend({ payee_name: name, subcategory_key: key });
  const f = form();
  const names = key => payeeList(f, of(f, key)).map(payee => payee.name);
  assert.deepEqual(names('groceries'), ['Aldi', 'Tesco', 'Boots', 'Wahaca']);
  assert.deepEqual(names('eating-out'), ['Wahaca', 'Aldi', 'Boots', 'Tesco']);
  assert.deepEqual(names('rent'), ['Aldi', 'Boots', 'Tesco', 'Wahaca']);
  assert.deepEqual(names('move-money'), []);   // no payee field, nothing to suggest
});

test('a payee used before fills in the subcategory and account it was last used with, only where nothing was chosen by hand', async () => {
  const { payeePrefill, chosenSides } = await load('app/sections/add.js');
  const { ids, spend, post, form, match } = server();
  spend({ payee_name: 'Wahaca', subcategory_key: 'eating-out', from_account_id: ids.card });
  post({ action: 'create_transaction', subcategory_key: 'monthly-pay', occurred_at: WHEN, to_account_id: ids.savings, to_amount: '6400', payee_name: 'Vega Investments' });
  const f = form();
  const last = match('wahaca').last;
  // A fresh form on Groceries from the bank: both follow the payee.
  assert.deepEqual(payeePrefill(fresh(), f, last), { sub: 'eating-out', kind: 'spending', from: ids.card, to: '' });
  // The category was chosen by hand: it stays, the account still follows.
  assert.deepEqual(payeePrefill(fresh({ touched: { sub: true, from: false, to: false } }), f, last), { sub: 'groceries', kind: 'spending', from: ids.card, to: '' });
  // The account was chosen by hand: it stays, the category still follows.
  const chose = fresh({ draft: draft({ from: ids.bank }), touched: { sub: false, from: true, to: false } });
  assert.deepEqual(payeePrefill(chose, f, last), { sub: 'eating-out', kind: 'spending', from: ids.bank, to: '' });
  // Both chosen by hand, a form already there, an edit, or a payee never used: nothing changes.
  assert.equal(payeePrefill(fresh({ touched: { sub: true, from: true, to: false } }), f, last), null);
  assert.equal(payeePrefill(fresh({ sub: 'eating-out', draft: draft({ from: ids.card }) }), f, last), null);
  assert.equal(payeePrefill(fresh({ editing: { id: 'x' } }), f, last), null);
  assert.equal(payeePrefill(fresh(), f, match('Somewhere new').last), null);
  assert.equal(payeePrefill(fresh(), f, null), null);
  // Who paid last time: the form moves to income, into the account it went to.
  const pay = payeePrefill(fresh(), f, match('vega investments').last);
  assert.deepEqual(pay, { sub: 'monthly-pay', kind: 'income', from: '', to: ids.savings });
  assert.equal(chosenSides(of(f, 'monthly-pay'), draft({ to: pay.to })).to, ids.savings);
  // An account that has since been closed, or a category that is gone, is not offered: the form stays as it is.
  assert.equal(payeePrefill(fresh(), f, { subcategory_key: 'no-such', from_account_id: 'closed', to_account_id: '' }), null);
});

test('an edited transaction carries its payee into the form by name, and saving it unchanged keeps the payee', async () => {
  const { editDraft, transactionBody, endEdit } = await load('app/sections/add.js');
  const { runtime, ids, spend, form } = server();
  const made = spend({ payee_name: "Sainsbury's", description: 'weekly' });
  const got = runtime.get({ action: 'get_transaction', id: made.id }).data;
  const filled = editDraft(got);
  assert.equal(filled.draft.payee, "Sainsbury's");
  const f = form();
  const send = d => runtime.post({ action: 'update_transaction', id: got.id, expected_updated_at: runtime.get({ action: 'get_transaction', id: got.id }).data.updated_at,
    ...transactionBody(d, of(f, 'groceries'), d.when, f) });
  assert.deepEqual([send(filled.draft).data.transaction.payee_id, runtime.get({ action: 'view_payees' }).data.count], [made.payee.id, 1]);
  // Cleared in the form: the transaction has no payee afterwards.
  assert.equal(send({ ...filled.draft, payee: '' }).data.transaction.payee_id, '');
  // Leaving the edit puts back the entry the form held, its payee included, and drops the hint.
  const add = { sub: 'groceries', kind: 'spending', draft: filled.draft, pick: false, q: '', error: '', payeeHint: 'Existing payee', editing: { keep: { sub: 'rent', kind: 'spending', draft: draft({ payee: 'OldMill' }) } } };
  endEdit(add);
  assert.deepEqual([add.sub, add.draft.payee, add.payeeHint, add.editing], ['rent', 'OldMill', '', null]);
  assert.equal(ids.bank.length > 0, true);
});

test('the payee field is drawn from the payload, escaped; the hint is the server\'s and is asked for after a pause', () => {
  const source = sectionSource('add');
  const field = source.split('function _payee(form, category, d)')[1].split('\n}')[0];
  for (const use of ['esc(category.payee.label)', 'esc(category.payee.placeholder)', 'esc(hint)', 'form.payee_hint']) assert.ok(field.includes(use), use);
  assert.ok(field.includes("nameField('addPayee', 'addPayees'") && field.includes("nameList('addPayees'") && field.includes('data-field="payee"'));
  assert.ok(source.includes("(category.payee ? _payee(form, category, d) : '')"));   // no field on a transfer or an adjustment
  for (const word of ['Paid by', 'Payee<', 'New payee', 'Existing payee', 'Pick a payee', 'Tesco', 'retired;']) assert.equal(source.includes(word), false, word);
  // No matching in the browser: the name goes to the server as typed.
  assert.equal(/toLowerCase|normalise|localeCompare/.test(source), false);
  const typed = source.split('function _payeeTyped()')[1].split('\n}')[0];
  assert.ok(typed.includes('_payeeTimer = setTimeout(_matchPayee, PAYEE_PAUSE_MS)') && typed.includes('clearTimeout(_payeeTimer)'));
  const asked = source.split('async function _matchPayee()')[1].split('\n}')[0];
  assert.ok(asked.includes('LedgerAPI.matchPayee(name)'));
  assert.ok(asked.includes('ticket !== _payeeTicket'));                          // a later answer wins
  assert.ok(asked.includes("el('addPayeeHint').textContent = response.data.hint"));   // text, never HTML
  assert.ok(asked.includes('payeePrefill(a, state.options.data.add_form, response.data.last)'));
  // After a save the payee starts again and the next entry is a fresh one.
  const saved = source.split('if (response.ok === true) {')[1].split('return;')[0];
  assert.ok(saved.includes("a.draft.payee = ''") && saved.includes("a.payeeHint = ''") && saved.includes('a.touched = { sub: false, from: false, to: false }'));
  // What counts as chosen by hand: a kind, a category from the picker or from Categories, an account.
  assert.equal(source.split('a.touched.sub = true').length, 3);
  assert.ok(source.includes('state.add.touched[name] = true'));
  assert.ok(read('app/sections/categories.js').includes('touched: { ...state.add.touched, sub: true }'));
  assert.ok(read('app/core/state.js').includes("payee: '', who: null }, payeeHint: '', touched: { sub: false, from: false, to: false }"));
});

test('payeeFilter, payeeBody and mergeTargets: what the Payees screen sends, and whom a row can merge into', async () => {
  const { payeeFilter, payeeBody, mergeTargets } = await load('app/sections/payees.js');
  assert.deepEqual(payeeFilter({ q: '  tes ', unset: false }), { q: 'tes', unset_only: '' });
  assert.deepEqual(payeeFilter({ q: '', unset: true }), { q: '', unset_only: 'true' });
  const { runtime, spend } = server();
  spend({ payee_name: 'Apple' });
  spend({ payee_name: 'Apple Store' });
  const view = () => runtime.get({ action: 'view_payees' }).data;
  const row = view().rows.find(entry => entry.name === 'Apple Store');
  assert.deepEqual(mergeTargets(view().merge_targets, row.id).map(target => target.name), ['Apple']);
  // The form's values as the row gave them, changed, go back as the server takes them.
  const body = payeeBody(row, { ...row.form, name: 'Apple Shop', payee_type_key: 'merchant', channel: 'in-person', area: 'Oxford Circus' });
  assert.deepEqual(Object.keys(body), ['id', 'expected_updated_at', 'name', 'payee_type_key', 'channel', 'area', 'beneficiary_key', 'linked_account_id', 'project_id']);   // the debt joined the form in task 13
  const saved = runtime.post({ action: 'update_payee', ...body });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  assert.equal(view().rows.find(entry => entry.id === row.id).line, 'Merchant · In person · Oxford Circus · used once · last 20 Dec 2026');
  // A clash is refused with the server's sentence, which the row shows as it is.
  const again = view().rows.find(entry => entry.id === row.id);
  const clash = runtime.post({ action: 'update_payee', ...payeeBody(again, { ...again.form, name: 'APPLE' }) });
  assert.deepEqual([clash.error, clash.message], ['payee_name_taken', '“APPLE” matches the existing payee Apple. Merge instead.']);
});

test('the Payees screen escapes server text, holds no list of its own and filters nothing in the browser', () => {
  // (Since 0.55 the form and the views are files of their own: the three are read as one.)
  const source = read('app/sections/payees.js') + read('app/sections/payees-form.js') + read('app/sections/payees-views.js');
  const fields = ['d.search_label', 'd.area_placeholder', 'fact.label', 'fact.text', 'row.amount_text', 'view.headline', 'view.note',
    'row.name', 'row.line', 'row.tone', 'row.small_text', 'row.merge.note', 'row.retire.ask', 'o.value', 'o.label', 't.id', 't.name',
    'f.name', 'f.area', 'p.q'];
  for (const field of fields) {
    const uses = [...source.matchAll(new RegExp('\\$\\{([^}]*\\b' + field.replace(/\./g, '\\.') + '\\b[^}]*)\\}', 'g'))];
    assert.ok(uses.length > 0, field);
    for (const match of uses) assert.ok(match[1].includes('esc(') || /===/.test(match[1]), `${field}: ${match[0]}`);
  }
  assert.ok(source.includes('data-open="${esc(row.id)}"') && source.includes('data-id="${esc(row.id)}"'));
  // Buttons and messages escape their own text.
  for (const use of ['actionButtons(row.actions, row.id)', 'button(row.merge.label,', 'button(row.retire.yes,', "message('warn', d.note)", "message('err', state.payees.error)", "emptyState('store', d.empty_text, ", "emptyState('search', d.empty_text)"]) assert.ok(source.includes(use), use);
  // The types, the channels and their names are the server's.
  for (const word of ['merchant', 'employer', 'lender', 'in-person', 'online', 'Merchant', 'In person', 'Not set', 'No type', 'Retired', 'Retire', 'Remove', 'Merge into', 'cannot be undone', 'Search payees', '£']) {
    assert.equal(source.includes(word), false, word);
  }
  assert.ok(source.includes('_options(d.types, f.payee_type_key)') && source.includes('_options(d.channels, f.channel)'));
  // Search and the filter go to the server; nothing is narrowed, sorted or added up here.
  assert.ok(source.includes('LedgerAPI.viewPayees(payeeFilter(state.payees), quiet)'));
  assert.equal(/toLowerCase|\.sort\(|\.reduce\(|toFixed|Number\(|category-search/.test(source), false);
  assert.ok(/addEventListener\('input'[\s\S]*?clearTimeout\(_typing\);\s*_typing = setTimeout\(_refresh, SEARCH_PAUSE_MS\)/.test(source));
  // What is shown is chosen from the server's list (0.55); only the view of payees with no type asks the server, which narrows the list.
  assert.ok(source.includes("if (e.target.id === 'payShow') { _show(e.target.value); return; }"));
  assert.ok(source.includes("return { q: p.q.trim(), unset_only: p.unset || p.view === UNSET_VIEW ? 'true' : '' };"));
  assert.ok(source.includes('if (ticket !== _ticket) return false;'));
  // The search box is not redrawn with the list.
  const paint = source.split('function _paint()')[1].split('\n}')[0];
  assert.ok(paint.includes("el('payList').innerHTML") && !paint.includes('id="payQ"'));
  assert.equal(/getElementById|fetch\(|confirm\(|alert\(|loadAll/.test(source), false);
});

test('merge needs a second, explicit press that says how many transactions move; every change reloads through lg:reload', () => {
  const source = read('app/sections/payees.js');
  // The first press only opens the row on its merge line.
  assert.ok(source.includes("if (act === 'edit' || act === 'merge' || act === 'retire') _open(id, act);"));
  const merge = source.split('function _merge(row)')[1].split('\n}')[0];
  assert.ok(merge.includes("button(row.merge.label, { iconName: 'merge', variant: 'danger', data: { act: 'merge-yes', id: row.id } })"));
  assert.ok(merge.includes('esc(row.merge.note)') && merge.includes("data: { act: 'cancel', id: row.id }"));
  // Only that second press sends the merge, with the updated_at the row carried; the same for retire.
  assert.equal(source.split('LedgerAPI.mergePayee').length, 2);
  assert.ok(source.includes("if (act === 'merge-yes') _send(id, row => LedgerAPI.mergePayee(row.id, state.payees.into, row.updated_at));"));
  assert.equal(source.split('LedgerAPI.retirePayee').length, 2);
  assert.ok(source.includes("if (act === 'retire-yes') _send(id, row => LedgerAPI.retirePayee(row.id, row.updated_at));"));
  // The server's words: how many move, and that it cannot be undone.
  const { runtime, spend } = server();
  spend({ payee_name: 'Apple' });
  spend({ payee_name: 'Apple Store' });
  spend({ payee_name: 'apple store' });
  const row = runtime.get({ action: 'view_payees' }).data.rows.find(entry => entry.name === 'Apple Store');
  assert.deepEqual(row.merge, { label: 'Merge 2 transactions', note: '2 transactions will move to the payee you choose, and Apple Store is removed. This cannot be undone.' });

  const send = source.split('async function _send(id, call)')[1].split('\n}')[0];
  assert.ok(/response\.ok === true\) \{\s*showMsg\(response\.data\.message\);\s*(?:\/\/[^\n]*\s*)?focusNext\([^;]*\);\s*document\.dispatchEvent\(new CustomEvent\('lg:reload'\)\)/.test(send));
  assert.ok(send.includes('state.payees.error = response.message'));   // refused: shown in the row, which keeps its values
  assert.ok(send.includes('GONE.includes(response.error)') && source.includes("const GONE = ['stale_write', 'payee_not_found']"));
  assert.ok(send.indexOf('_capture()') < send.indexOf('await call(row)'));
  assert.equal(/_load\(\)|_ask\(\)/.test(send), false);   // never calls a loader directly
});

test('the search and the filter survive a reload; an open row does not', () => {
  const main = read('app/main.js');
  const body = main.split("addEventListener('lg:reload'")[1].split('});')[0];
  assert.ok(body.includes("state.payees = { ...state.payees, status: 'idle', data: null, message: '', open: null, mode: null, draft: null, into: '', error: '' }"));
  assert.ok(read('app/core/state.js').includes("payees: { status: 'idle', data: null, message: '', q: '', unset: false, view: '', sort: null, open: null, mode: null, draft: null, kept: null, into: '', error: '' }"));
  const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css'));
  for (const rule of ['.pay-filter button[aria-pressed="true"]{', '.pay-edit{']) assert.ok(css.includes(rule), rule);
});

test('Transactions draws the payee as the server wrote it: the title, with the rest in the muted line', () => {
  const source = sectionSource('transactions');
  assert.ok(source.includes('<div class="t">${esc(row.title)}</div><div class="m">${esc(row.line)}</div>'));
  assert.equal(/payee/i.test(source), false);   // the list needed no change: the server's title and search label carry it
  const { runtime, spend } = server();
  spend({ payee_name: 'Tesco', description: 'big shop' });
  const data = runtime.get({ action: 'view_transactions', month: '2026-12', q: 'tesco' }).data;
  assert.deepEqual([data.days[0].rows[0].title, data.days[0].rows[0].line, data.search_label], ['Tesco', 'Groceries · Example Bank · big shop', 'Search payee, description, category, account or amount']);
});
