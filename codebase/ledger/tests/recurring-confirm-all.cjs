// Confirm all (1.2, backlog 48): what waits to be confirmed in a month is
// recorded in one press, each as its own Confirm records it; all or none;
// once, however often it is sent; and nothing before the press.
const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const load = file => import(path.join(__dirname, '..', file));
const ID = n => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;
const MONTH = '2026-12';

// Monday 21 December 2026. Due: rent with a payee, a repayment, a weekly class
// three times, a card bill whose project is its account's, and one due today.
function world(now = '2026-12-21T12:00:00Z') {
  const clock = { now: Date.parse(now) }, runtime = gasRuntime({ clock });
  const post = body => { clock.now += 1000; return runtime.post(body); };
  const done = body => { const r = post(body); assert.equal(r.ok, true, JSON.stringify(r)); return r.data; };
  done({ action: 'seed_lookups' });
  const project = done({ action: 'create_project', name: 'Garden', type_key: 'project', request_id: ID(900) }).id;
  const account = fields => done({ action: 'create_account', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields }).id;
  const ids = { project, bank: account({ name: 'Example Bank', opening_balance: '5000' }), rupees: account({ name: 'Rupee Savings', subtype_key: 'savings', currency_code: 'INR', opening_balance: '100000' }),
    card: account({ name: 'Example Card', subtype_key: 'credit-card', opening_balance: '-100', project_id: project }), loan: account({ name: 'Example Loan', subtype_key: 'personal-loan', opening_balance: '-1594' }) };
  const make = fields => done({ action: 'create_recurring', subcategory_key: 'rent', amount: '10', frequency: 'monthly', day_of_month: '1', start_on: '2026-12-01', end_on: '', ...fields });
  make({ name: 'Rent', from_account_id: ids.bank, amount: '1000', payee_name: 'Example Lettings' });
  make({ name: 'Loan repayment', subcategory_key: 'debt-repayment', from_account_id: ids.bank, to_account_id: ids.loan, amount: '239.50', day_of_month: '4' });
  make({ name: 'Class', subcategory_key: 'coffee-snacks', from_account_id: ids.bank, amount: '12', frequency: 'weekly', day_of_week: '2' });
  make({ name: 'Card bill', subcategory_key: 'groceries', from_account_id: ids.card, amount: '30', day_of_month: '5' });
  make({ name: 'Today', subcategory_key: 'monthly-pay', to_account_id: ids.bank, amount: '50', day_of_month: '21' });
  const view = (month = MONTH) => runtime.get({ action: 'view_recurring', month }).data;
  const rows = name => { const tab = runtime.sheets.find(sheet => sheet.name === name); if (tab === undefined) return []; const [head, ...body] = tab.rows; return body.map(row => Object.fromEntries(head.map((h, i) => [h, row[i]]))).filter(row => row.deleted_at === ''); };
  const all = (extra = {}) => ({ action: 'confirm_recurring_all', month: MONTH, request_id: ID(1), items: view().confirm_all.items.map(({ id, date, updated_at }) => ({ id, date, updated_at })), ...extra });
  return { runtime, clock, post, done, make, ids, view, rows, all };
}
const refused = (w, body, code) => {
  const before = JSON.stringify([w.rows('transactions'), w.rows('transaction_splits'), w.rows('payees')]), r = w.post(body);
  assert.deepEqual([r.ok, r.error], [false, code], JSON.stringify(r));
  assert.ok(typeof r.message === 'string' && !r.message.includes('_'), r.message);
  assert.equal(JSON.stringify([w.rows('transactions'), w.rows('transaction_splits'), w.rows('payees')]), before, 'nothing was written');
  return r;
};

test('the screen says what would be recorded, line by line, and recording it is exactly that', () => {
  const w = world(), all = w.view().confirm_all;
  assert.deepEqual([...all.items].map(item => [item.name, item.date]), [['Class', '2026-12-01'], ['Rent', '2026-12-01'], ['Loan repayment', '2026-12-04'], ['Card bill', '2026-12-05'],
    ['Class', '2026-12-08'], ['Class', '2026-12-15'], ['Today', '2026-12-21']]);
  assert.deepEqual([all.label, all.yes, all.left], ['Confirm all 7', 'Record 7', '']);
  assert.equal(w.rows('transactions').length, 0, 'nothing is recorded by looking');
  const r = w.done(w.all());
  assert.deepEqual([r.count, r.message, w.rows('transactions').length], [7, 'Recorded 7 transactions.', 7]);
  const after = w.view();
  assert.equal(after.confirm_all, null);
  assert.equal(after.rows.filter(row => row.status === 'due').length, 0);
});

test('each is the row, and the people, its own Confirm would have saved', async () => {
  const { startConfirm, transactionBody } = await load('app/sections/add-draft.js');
  const { state } = await load('app/core/state.js');
  const one = world(), many = world();
  many.done(many.all());
  // One by one, as the form sends it untouched.
  const form = one.runtime.get({ action: 'get_options' }).data.add_form;
  for (const { id, date } of one.view().confirm_all.items) {
    const row = one.view().rows.find(entry => entry.id === id && entry.date === date), add = structuredClone(state.add);
    startConfirm(add, row.confirm.prefill);
    const category = form.categories.find(entry => entry.subcategory_key === add.sub);
    one.done({ action: 'create_transaction', ...transactionBody(add.draft, category, add.draft.when === '' ? '2026-12-21T12:00:00' : add.draft.when, form, null, id) });
  }
  const plain = w => {
    const names = Object.fromEntries([...w.rows('recurring_transactions'), ...w.rows('accounts'), ...w.rows('payees'), ...w.rows('projects')].map(row => [row.id, row.name]));
    const splits = w.rows('transaction_splits');
    return w.rows('transactions').map(({ id, created_at, updated_at, request_id, ...row }) => ({ ...Object.fromEntries(Object.entries(row).map(([key, value]) => [key, names[value] ?? value])),
      occurred_at: String(row.occurred_at).slice(0, 13), people: splits.filter(part => part.transaction_id === id).map(part => [part.beneficiary_key, part.share_percent]) }))
      .sort((a, b) => (a.occurred_at + a.description).localeCompare(b.occurred_at + b.description));
  };
  assert.equal(plain(one).length, 7);
  assert.deepEqual(plain(many), plain(one));
  assert.ok(plain(many).some(row => row.project_id === 'Garden') && plain(many).some(row => row.payee_id === 'Example Lettings'), 'the account\u2019s project and the payee are on them');
});

test('sent again it is recorded once', () => {
  const w = world(), body = w.all();
  w.done(body);
  // (It is told by the rows themselves: nothing has to be remembered beside them.)
  const again = w.done(body);
  assert.deepEqual([again.already_saved, again.count, w.rows('transactions').length], [true, 7, 7]);
  refused(w, { ...body, request_id: ID(2) }, 'recurring_confirm_stale');
  refused(w, { ...body, request_id: '' }, 'request_id_invalid');
});

test('what needs a look is left out and named', () => {
  const w = world();
  w.make({ name: 'Abroad', subcategory_key: 'debt-repayment', from_account_id: w.ids.rupees, to_account_id: w.ids.loan, amount: '900', day_of_month: '6' });
  w.make({ name: 'Old shop', subcategory_key: 'groceries', from_account_id: w.ids.bank, amount: '7', day_of_month: '7', payee_name: 'Old Shop' });
  const payee = w.rows('payees').find(row => row.name === 'Old Shop');
  w.done({ action: 'retire_payee', id: payee.id, expected_updated_at: new Date(payee.updated_at).toISOString() });
  // A payment on the card close to its bill: it may be it.
  w.done({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: w.ids.card, from_amount: '33', occurred_at: '2026-12-05T10:00' });
  const all = w.view().confirm_all;
  assert.match(all.left, /Abroad is in two currencies/);
  assert.match(all.left, /Old shop has a retired payee/);
  assert.match(all.left, /Card bill may be recorded already/);
  assert.ok(!all.items.some(item => ['Abroad', 'Old shop', 'Card bill'].includes(item.name)));
  const row = w.view().rows.find(entry => entry.name === 'Abroad');
  refused(w, w.all({ items: [{ id: row.id, date: row.date, updated_at: row.confirm.updated_at }] }), 'recurring_confirm_stale');
});

test('changed since the list was shown: nothing is recorded', () => {
  const changed = world(), body = changed.all(), rule = changed.view().all.items.find(item => item.name === 'Rent');
  changed.done({ action: 'update_recurring', id: rule.id, expected_updated_at: rule.updated_at, name: 'Rent', subcategory_key: 'rent', from_account_id: changed.ids.card, amount: '1000', frequency: 'monthly', day_of_month: '1', start_on: '2026-12-01', end_on: '' });
  refused(changed, body, 'recurring_confirm_stale');
  // A transaction that may be one of them, added after the question was opened.
  const added = world(), sent = added.all();
  added.done({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: added.ids.card, from_amount: '33', occurred_at: '2026-12-05T10:00' });
  refused(added, sent, 'recurring_confirm_stale');
});

test('one that cannot be recorded stops them all, and is named', () => {
  const w = world(), body = w.all(), real = w.runtime.ctx.confirmationFailure_;
  let n = 0;
  w.runtime.ctx.confirmationFailure_ = (...args) => (++n === 4 ? { ok: false, error: 'recurring_already_confirmed' } : real(...args));
  const r = refused(w, body, 'recurring_confirm_refused');
  w.runtime.ctx.confirmationFailure_ = real;
  assert.match(r.message, /^Card bill: .*Nothing was recorded\.$/);
});

test('a request that is not a list of occurrences is refused', () => {
  const w = world(), { items } = w.all();
  for (const bad of [undefined, [], 'x', [null], [{ id: items[0].id }], [items[0], items[0]]]) refused(w, w.all({ items: bad }), 'recurring_confirm_invalid');
  refused(w, w.all({ month: '2026-13' }), 'recurring_confirm_invalid');
  refused(w, w.all({ month: undefined }), 'recurring_confirm_invalid');
});

test('before nine in the morning one that is due today is recorded as now', () => {
  const w = world('2026-12-21T06:30:00Z');
  w.done(w.all());
  assert.match(String(w.rows('transactions').find(row => row.description === 'Today').occurred_at), /^2026-12-21T06:3/);
});

test('with one to confirm there is no Confirm all', () => {
  const w = world(), { items } = w.all();
  w.done(w.all({ items: items.slice(0, 6) }));
  assert.equal(w.view().confirm_all, null);
});

test('the question lists what it will record and is asked only for its own month; with no answer yet nothing is sent', async () => {
  const { confirmAllBar, askingAll } = await load('app/sections/recurring-confirm-all.js');
  const d = world().view(), asking = { month: MONTH, requestId: ID(3), error: '' };
  d.confirm_all.items[0].name = '<b>Class</b>'; d.confirm_all.left = 'Left out: <i>x</i>.';
  const shut = confirmAllBar({ asking: null }, d), open = confirmAllBar({ asking }, d);
  assert.ok(shut.includes('id="recAllAsk"') && !shut.includes('recAllYes') && shut.includes('Confirm all 7'));
  assert.equal(open.match(/<li>/g).length, 7);
  assert.ok(open.includes('id="recAllYes"') && open.includes('id="recAllNo"') && open.includes('&lt;b&gt;Class') && !open.includes('<i>x'));
  assert.equal(askingAll({ asking: { ...asking, month: '2026-11' } }, d), false);
  assert.equal(confirmAllBar({ asking }, { ...d, confirm_all: null }), '');
  assert.equal(confirmAllBar({ asking }, { ...d, confirm_all: undefined }), '');
});

test('a question still open when the list comes back keeps its id for the same list only, and goes when nothing is left', async () => {
  const { askAll, settleAsking } = await load('app/sections/recurring-confirm-all.js');
  const w = world(), r = { status: 'ok', data: w.view(), asking: null };
  askAll(r, true);
  const id = r.asking.requestId;
  r.asking.error = 'Lost.'; r.data = w.view(); settleAsking(r);
  assert.deepEqual([r.asking.requestId, r.asking.error], [id, 'Lost.']);
  w.done(w.all({ items: w.all().items.slice(0, 2) })); r.data = w.view(); settleAsking(r);
  assert.ok(r.asking.requestId !== id && r.asking.error === 'Lost.');
  w.done(w.all({ request_id: ID(2) })); r.data = w.view(); settleAsking(r);
  assert.equal(r.asking, null);
});
