// Version 0.33, server side: what needs attention. view_attention is one list,
// worked out from recurring transactions, transactions, accounts,
// reconciliations and goals: what is overdue, what is due within a week, an
// account that no longer matches its statement, a goal that is behind or
// reached. An item is there exactly while its cause is, and nothing is ever
// written. Everything here is invented.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { API, gasRuntime } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');   // a Monday; London is on GMT

const saved = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
const objects = (runtime, name) => {
  const sheet = runtime.sheets.find(entry => entry.name === name);
  if (sheet === undefined) return [];
  const [headers, ...rows] = sheet.rows;
  return rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]])));
};
const snapshot = runtime => JSON.stringify(runtime.sheets.map(sheet => [sheet.name, sheet.rows]));

// A bank account, a savings pot, a tin and a credit card, and nothing else
// until a test adds it.
function world() {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock });
  let token = null;
  const sign = fields => (token === null ? fields : { ...fields, token });
  const post = body => { clock.now += 1000; return runtime.post(sign(body)); };
  const at = iso => { clock.now = Date.parse(iso); token = runtime.ctx.createSession_().token; };
  saved(post({ action: 'seed_lookups' }));
  const account = fields => saved(post({ action: 'create_account', institution: '', subtype_key: 'savings', currency_code: 'GBP', ownership_percent: '100',
    tracking_from: '2026-07-24', opening_balance: '0', ...fields })).id;
  const ids = {
    bank: account({ name: 'Monzo', subtype_key: 'current', opening_balance: '5000' }),
    pot: account({ name: 'Holiday pot', opening_balance: '500' }),
    tin: account({ name: 'Tin', opening_balance: '200' }),
    card: account({ name: 'Barclaycard', subtype_key: 'credit-card', opening_balance: '-900' }),
  };
  const recurring = fields => saved(post({ action: 'create_recurring', subcategory_key: 'rent', from_account_id: ids.bank, frequency: 'monthly', start_on: '2026-10-01', ...fields })).id;
  const add = fields => saved(post({ action: 'create_transaction', ...fields }));
  // Confirms an expected item, as the add form does: a transaction that carries its id.
  const confirm = (id, at_, fields = {}) => add({ subcategory_key: 'rent', from_account_id: ids.bank, from_amount: '1000', occurred_at: at_, recurring_id: id, ...fields });
  const remove = made => { const now = objects(runtime, 'transactions').find(row => row.id === made.id); return saved(post({ action: 'delete_transaction', id: made.id, expected_updated_at: runtime.ctx.isoText_(now.updated_at) })); };
  const view = () => saved(runtime.get(sign({ action: 'view_attention' })));
  const texts = () => view().items.map(item => item.text);
  return { runtime, clock, post, at, ids, recurring, add, confirm, remove, view, texts };
}

// Everything at once: two overdue, four due within the week, a broken
// reconciliation, a goal behind and a goal reached.
function busy() {
  const w = world();
  // Each began this month, so none has an earlier day to have missed.
  const recurring = w.recurring;
  w.recurring = fields => recurring({ start_on: '2026-12-01', ...fields });
  const r = {
    rent: w.recurring({ name: 'Rent', amount: '1000', day_of_month: '19' }),
    gym: w.recurring({ name: 'Gym', amount: '30', day_of_month: '21', subcategory_key: 'groceries' }),
    water: w.recurring({ name: 'Water', amount: '25.50', day_of_month: '22', subcategory_key: 'groceries' }),
    card: w.recurring({ name: 'Card direct debit', amount: '200', day_of_month: '25', subcategory_key: 'debt-repayment', to_account_id: w.ids.card }),
    insurance: w.recurring({ name: 'Insurance', amount: '300', frequency: 'yearly', day_of_month: '28', month_of_year: '12', subcategory_key: 'groceries' }),
    council: w.recurring({ name: 'Council tax', amount: '150', day_of_month: '29', subcategory_key: 'groceries' }),
    cleaner: w.recurring({ name: 'Cleaner', amount: '40', frequency: 'weekly', day_of_week: '5', start_on: '2026-12-01', subcategory_key: 'groceries' }),
    pay: w.recurring({ name: 'Pay', amount: '2500', day_of_month: '1', start_on: '2027-01-01', subcategory_key: 'monthly-pay', from_account_id: '', to_account_id: w.ids.bank }),
  };
  saved(w.post({ action: 'save_reconciliation', account_id: w.ids.bank, statement_date: '2026-11-30', statement_balance: '5000' }));
  const stray = w.add({ subcategory_key: 'groceries', from_account_id: w.ids.bank, from_amount: '4.25', occurred_at: '2026-11-29T12:00' });
  const goals = {
    holiday: saved(w.post({ action: 'create_goal', name: 'Holiday', kind: 'save', account_id: w.ids.pot, target_amount: '5000', start_amount: '500', target_on: '2027-06-30' })).id,
    tin: saved(w.post({ action: 'create_goal', name: 'Tin full', kind: 'save', account_id: w.ids.tin, target_amount: '150' })).id,
  };
  return { ...w, r, stray, goals };
}

test('an empty book needs nothing: no items, no groups, no Goals card, and no tab is made by asking', () => {
  const runtime = gasRuntime({ clock: { now: NOON } });
  const before = runtime.sheets.map(sheet => sheet.name).join(' ');
  const data = saved(runtime.get({ action: 'view_attention' }));
  assert.deepEqual([data.count, data.items, data.groups, data.summary, data.goals], [0, [], [], '', null]);
  assert.deepEqual([data.title, data.icon, data.count_text, data.empty_text, data.close_label, data.today], ['Alerts', 'bell', 'Nothing needs attention', 'Nothing needs attention.', 'Close', '2026-12-21']);
  assert.equal(runtime.sheets.map(sheet => sheet.name).filter(name => !['settings', 'currencies'].includes(name)).join(' '), before.split(' ').filter(name => !['settings', 'currencies', ''].includes(name)).join(' '));
  for (const name of ['accounts', 'transactions', 'recurring_transactions', 'goals', 'reconciliations']) assert.equal(runtime.sheets.some(sheet => sheet.name === name), false, name);
  // Accounts and nothing else: still nothing.
  const w = world();
  assert.deepEqual([w.view().count, w.view().groups], [0, []]);
  assert.equal(w.runtime.sheets.some(sheet => sheet.name === 'recurring_transactions' || sheet.name === 'goals'), false);
});

test('the whole list, in order: overdue first, most overdue first; then what is due, soonest first; then a broken reconciliation; a goal behind; a goal reached', () => {
  const w = busy();
  const data = w.view();
  assert.deepEqual(data.items.map(item => [item.kind, item.tone, item.icon, item.text]), [
    // Every Friday from 1 December: three were missed, and the one item says so (0.42).
    ['overdue', 'warn', 'repeat', 'Cleaner \u00a340 is not confirmed 3 times: it was last due 3 days ago, and first 17 days ago.'],
    ['overdue', 'warn', 'repeat', 'Rent \u00a31,000 was due 2 days ago and is not confirmed.'],
    ['due', '', 'repeat', 'Gym \u00a330 is due today.'],
    ['due', '', 'repeat', 'Water \u00a325.50 is due tomorrow.'],
    ['due', '', 'card', 'Barclaycard payment \u00a3200 is due in 4 days.'],
    ['due', '', 'repeat', 'Insurance \u00a3300 is due in 7 days.'],
    ['reconcile', 'warn', 'alert', 'Monzo no longer matches its 30 Nov statement: \u00a34.25 out.'],
    ['goal', 'warn', 'flag', 'Holiday is behind: the balance has not grown over the last 3 full months and you need \u00a3833.33 a month.'],
    ['goal', 'ok', 'check', 'Tin full is reached. Close the goal when you are ready.'],
  ]);
  assert.deepEqual([data.count, data.count_text], [9, '9 things need attention']);
  // Eight days away, and eleven: not yet.
  assert.equal(data.items.some(item => /Council tax|Pay /.test(item.text)), false);
  // Nothing internal is sent, and every key is its own.
  assert.equal(data.items.some(item => Object.keys(item).some(key => key.startsWith('_'))), false);
  assert.equal(new Set(data.items.map(item => item.key)).size, 9);
});

test('the groups: overdue, coming up, to check, goals, each with what it holds of the list and in its order; the line that counts them; nothing for Home', () => {
  const w = busy();
  const data = w.view();
  assert.deepEqual(data.groups, [
    { key: 'overdue', title: 'Overdue', count: 2, at: [0, 1] },
    { key: 'due', title: 'Coming up', count: 4, at: [2, 3, 4, 5] },
    { key: 'check', title: 'To check', count: 1, at: [6] },
    { key: 'goals', title: 'Goals', count: 2, at: [7, 8] },
  ]);
  assert.deepEqual([data.summary, data.open_label], ['2 overdue \u00b7 4 coming up \u00b7 1 to check \u00b7 2 on goals', 'Open Alerts']);
  // Every item is in one group, and a kind with no group would be lost: there is none.
  assert.deepEqual(data.groups.flatMap(group => group.at), data.items.map((item, i) => i));
  assert.equal('home' in data, false);
  // A group with nothing in it is not sent.
  for (const id of [w.goals.holiday, w.goals.tin]) saved(w.post({ action: 'close_goal', id, expected_updated_at: w.runtime.ctx.isoText_(objects(w.runtime, 'goals').find(row => row.id === id).updated_at) }));
  w.remove(w.stray);
  assert.deepEqual(w.view().groups.map(group => group.key), ['overdue', 'due']);
});

test('a recurring transaction is listed from the day it is a week away until it is confirmed, and says how far off it is', () => {
  const w = world();
  const id = w.recurring({ name: 'Rent', amount: '1000', day_of_month: '5', start_on: '2027-01-01' });
  const says = iso => { w.at(iso); return w.texts(); };
  assert.deepEqual(says('2026-12-28T12:00:00Z'), []);                                   // eight days before
  assert.deepEqual(says('2026-12-29T12:00:00Z'), ['Rent \u00a31,000 is due in 7 days.']);
  assert.deepEqual(says('2027-01-03T12:00:00Z'), ['Rent \u00a31,000 is due in 2 days.']);
  assert.deepEqual(says('2027-01-04T12:00:00Z'), ['Rent \u00a31,000 is due tomorrow.']);
  assert.deepEqual(says('2027-01-05T12:00:00Z'), ['Rent \u00a31,000 is due today.']);
  assert.deepEqual([w.view().items[0].kind, w.view().items[0].tone], ['due', '']);
  assert.deepEqual(says('2027-01-06T12:00:00Z'), ['Rent \u00a31,000 was due yesterday and is not confirmed.']);
  assert.deepEqual([w.view().items[0].kind, w.view().items[0].tone], ['overdue', 'warn']);
  assert.deepEqual(says('2027-01-20T12:00:00Z'), ['Rent \u00a31,000 was due 15 days ago and is not confirmed.']);
  // February's is a week away while January's is still missing: the one that is overdue is the one named.
  assert.deepEqual(says('2027-01-30T12:00:00Z'), ['Rent \u00a31,000 was due 25 days ago and is not confirmed.']);
  // Confirmed for January (a transaction that carries its id, any day of that month): now February's is the news.
  w.confirm(id, '2027-01-30T10:00');
  assert.deepEqual(w.texts(), ['Rent \u00a31,000 is due in 6 days.']);
  // Paid early: February's is confirmed before its day, and nothing is left.
  w.at('2027-02-01T12:00:00Z');
  w.confirm(id, '2027-02-01T10:00');
  assert.deepEqual(says('2027-02-02T12:00:00Z'), []);
});

test('confirming takes an item away and deleting the confirmation brings it back; a transaction in another category does not confirm it', () => {
  const w = world();
  const id = w.recurring({ name: 'Rent', amount: '1000', day_of_month: '19' });
  // November's is missing as well: one item, which says how many are waiting (0.42).
  assert.deepEqual(w.texts(), ['Rent \u00a31,000 is not confirmed 2 times: it was last due 2 days ago, and first 32 days ago.']);
  // December is confirmed: November's, still missing, is what remains.
  const december = w.confirm(id, '2026-12-20T10:00');
  assert.deepEqual(w.texts(), ['Rent \u00a31,000 was due 32 days ago and is not confirmed.']);
  const november = w.confirm(id, '2026-11-02T10:00');
  assert.deepEqual(w.texts(), []);
  w.remove(december);
  assert.deepEqual(w.texts(), ['Rent \u00a31,000 was due 2 days ago and is not confirmed.']);
  w.remove(november);
  // The same thing the Recurring screen says of it: due, with Confirm.
  const row = saved(w.runtime.get({ action: 'view_recurring', month: '2026-12' })).rows.find(entry => entry.id === id);
  assert.deepEqual([row.status, row.confirm !== null], ['due', true]);
  // October's is before the first of last month: it is history, not news.
  assert.equal(w.view().count, 1);
});

test('where an item leads: the section, the month and the row, as the Recurring screen names it', () => {
  const w = busy();
  const data = w.view();
  const rent = data.items.find(item => item.text.startsWith('Rent'));
  assert.deepEqual([rent.section, rent.month, rent.open, rent.key], ['recurring', '2026-12', w.r.rent + ':2026-12-19', 'recurring:' + w.r.rent + ':2026-12-19']);
  for (const item of data.items.filter(entry => entry.section === 'recurring')) {
    const rows = saved(w.runtime.get({ action: 'view_recurring', month: item.month })).rows;
    assert.equal(rows.filter(row => row.key === item.open).length, 1, item.text);
  }
  const bank = data.items.find(item => item.kind === 'reconcile');
  assert.deepEqual([bank.section, bank.open, bank.month], ['accounts', w.ids.bank, '']);
  const goal = data.items.find(item => item.kind === 'goal');
  assert.deepEqual([goal.section, goal.open, goal.month], ['goals', w.goals.holiday, '']);
  // An overdue day in last month leads to last month.
  const last = world();
  const id = last.recurring({ name: 'Rent', amount: '1000', day_of_month: '28', start_on: '2026-11-01', end_on: '2026-11-30' });
  const item = last.view().items[0];
  assert.deepEqual([item.text, item.month, item.open], ['Rent \u00a31,000 was due 23 days ago and is not confirmed.', '2026-11', id + ':2026-11-28']);
});

test('a repayment to a debt is a payment to that debt, once; a debt with no recurring repayment has no due date, and none is made up', () => {
  const w = world();
  // The card has a statement day in its terms: that is not a day anything is due.
  const card = objects(w.runtime, 'accounts').find(row => row.id === w.ids.card);
  saved(w.post({ action: 'update_account', id: w.ids.card, updated_at: w.runtime.ctx.isoText_(card.updated_at), name: 'Barclaycard', institution: '', subtype_key: 'credit-card', currency_code: 'GBP',
    ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '-900', terms: { statement_day: '22', credit_limit: '3000', interest_rate: '24.9' } }));
  assert.equal(objects(w.runtime, 'account_terms').length, 1);
  assert.deepEqual(w.texts(), []);
  w.recurring({ name: 'Card direct debit', amount: '200', day_of_month: '20', subcategory_key: 'debt-repayment', to_account_id: w.ids.card });
  const items = w.view().items;
  assert.deepEqual(items.map(item => [item.kind, item.icon, item.text]), [['overdue', 'card', 'Barclaycard payment \u00a3200 is not confirmed 2 times: it was last due yesterday, and first 31 days ago.']]);
  // A repayment paid from an account in another currency is worded in that account's currency, as on Recurring.
  const rupees = saved(w.post({ action: 'create_account', name: 'HDFC', institution: '', subtype_key: 'savings', currency_code: 'INR', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '90000' })).id;
  w.recurring({ name: 'From India', amount: '15000', day_of_month: '23', start_on: '2026-12-01', subcategory_key: 'debt-repayment', from_account_id: rupees, to_account_id: w.ids.card });
  assert.equal(w.texts()[1], 'Barclaycard payment \u20b915,000 is due in 2 days.');
});

test('weekly, yearly and ended items: each by its own days, and one that is switched off expects nothing', () => {
  const w = world();
  // Every Friday from 1 December: the 4th, 11th and 18th were missed. The latest is the one named.
  const cleaner = w.recurring({ name: 'Cleaner', amount: '40', frequency: 'weekly', day_of_week: '5', start_on: '2026-12-01', subcategory_key: 'groceries' });
  assert.deepEqual(w.texts(), ['Cleaner \u00a340 is not confirmed 3 times: it was last due 3 days ago, and first 17 days ago.']);
  // A weekly one is confirmed within its own week (Monday to Sunday): last week's, then the two before.
  const paid = at_ => w.confirm(cleaner, at_, { subcategory_key: 'groceries', from_amount: '40' });
  paid('2026-12-14T10:00');
  assert.deepEqual(w.texts(), ['Cleaner \u00a340 is not confirmed 2 times: it was last due 10 days ago, and first 17 days ago.']);
  paid('2026-12-07T10:00'); paid('2026-12-01T10:00');
  assert.deepEqual(w.texts(), ['Cleaner \u00a340 is due in 4 days.']);
  // Ended yesterday: nothing more is expected of it.
  const row = objects(w.runtime, 'recurring_transactions').find(entry => entry.id === cleaner);
  const sheet = w.runtime.sheets.find(entry => entry.name === 'recurring_transactions');
  sheet.rows[1][sheet.rows[0].indexOf('end_on')] = '2026-12-20';
  w.runtime.ctx.bumpDataVersion_();
  assert.deepEqual(w.texts(), []);
  // Switched off in the sheet: nothing, even for a day that was missed.
  sheet.rows[1][sheet.rows[0].indexOf('end_on')] = '';
  sheet.rows[1][sheet.rows[0].indexOf('is_active')] = false;
  w.runtime.ctx.bumpDataVersion_();
  assert.deepEqual(w.texts(), []);
  assert.equal(row.name, 'Cleaner');
  // A yearly one in another month is not due.
  w.recurring({ name: 'Car tax', amount: '190', frequency: 'yearly', day_of_month: '22', month_of_year: '6', subcategory_key: 'groceries' });
  assert.deepEqual(w.texts(), []);
  // Income that has not arrived is overdue like anything else.
  w.recurring({ name: 'Pay', amount: '2500', day_of_month: '18', subcategory_key: 'monthly-pay', from_account_id: '', to_account_id: w.ids.bank, start_on: '2026-12-01' });
  assert.deepEqual(w.texts(), ['Pay \u00a32,500 was due 3 days ago and is not confirmed.']);
});

test('an account that no longer matches its statement is listed until it matches again, by correcting the transaction or reconciling again', () => {
  const w = world();
  saved(w.post({ action: 'save_reconciliation', account_id: w.ids.bank, statement_date: '2026-11-30', statement_balance: '5000' }));
  assert.deepEqual(w.texts(), []);
  const stray = w.add({ subcategory_key: 'groceries', from_account_id: w.ids.bank, from_amount: '4.25', occurred_at: '2026-11-29T12:00' });
  const item = w.view().items[0];
  assert.deepEqual([item.kind, item.tone, item.text], ['reconcile', 'warn', 'Monzo no longer matches its 30 Nov statement: \u00a34.25 out.']);
  // The same sentence Accounts shows on its row.
  const row = saved(w.runtime.get({ action: 'view_accounts' })).groups.flatMap(group => group.accounts).find(entry => entry.id === w.ids.bank);
  assert.equal(row.reconcile.text, 'No longer matches its 30 Nov statement: \u00a34.25 out');
  // A transaction after the statement date changes nothing about it.
  w.add({ subcategory_key: 'groceries', from_account_id: w.ids.bank, from_amount: '9', occurred_at: '2026-12-02T12:00' });
  assert.equal(w.view().count, 1);
  w.remove(stray);
  assert.deepEqual(w.texts(), []);
  // Broken again, and mended by reconciling to what the statement really said.
  w.add({ subcategory_key: 'groceries', from_account_id: w.ids.bank, from_amount: '1.10', occurred_at: '2026-11-30T12:00' });
  assert.equal(w.view().count, 1);
  saved(w.post({ action: 'save_reconciliation', account_id: w.ids.bank, statement_date: '2026-11-30', statement_balance: '4998.90' }));
  assert.deepEqual(w.texts(), []);
});

test('a goal is listed when it falls behind or is reached, and not while it is on track, has no pace yet, or once it is closed', () => {
  const w = world();
  const stamp = id => w.runtime.ctx.isoText_(objects(w.runtime, 'goals').find(row => row.id === id).updated_at);
  // On track: 600 a month arrives and 400 is needed.
  for (const at_ of ['2026-09-10T10:00', '2026-10-10T10:00', '2026-11-10T10:00']) w.add({ subcategory_key: 'move-money', from_account_id: w.ids.bank, from_amount: '600', to_account_id: w.ids.pot, to_amount: '600', occurred_at: at_ });
  const id = saved(w.post({ action: 'create_goal', name: 'Holiday', kind: 'save', account_id: w.ids.pot, target_amount: '3500', target_on: '2027-03-31' })).id;
  assert.deepEqual(w.texts(), []);
  assert.equal(w.view().goals.rows[0].status_text, 'On track: you add about \u00a3600 a month and need \u00a3400.');
  // The target is raised: behind, with the goal's own sentence.
  const values = { name: 'Holiday', kind: 'save', account_id: w.ids.pot, target_on: '2027-03-31' };
  saved(w.post({ action: 'update_goal', id, expected_updated_at: stamp(id), ...values, target_amount: '5300' }));
  assert.deepEqual(w.view().items.map(item => [item.kind, item.tone, item.icon, item.text]), [['goal', 'warn', 'flag', 'Holiday is behind: you add about \u00a3600 a month and need \u00a31,000; at this pace you reach it in May 2027.']]);
  // Lowered to what is there: reached.
  saved(w.post({ action: 'update_goal', id, expected_updated_at: stamp(id), ...values, target_amount: '2300' }));
  assert.deepEqual(w.view().items.map(item => [item.kind, item.tone, item.icon, item.text]), [['goal', 'ok', 'check', 'Holiday is reached. Close the goal when you are ready.']]);
  // Closed: nothing to do any more.
  saved(w.post({ action: 'close_goal', id, expected_updated_at: stamp(id) }));
  assert.deepEqual([w.texts(), w.view().goals], [[], null]);
  // No pace yet is not news.
  const fresh = saved(w.post({ action: 'create_account', name: 'New pot', institution: '', subtype_key: 'savings', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-12-01', opening_balance: '0' })).id;
  saved(w.post({ action: 'create_goal', name: 'New start', kind: 'save', account_id: fresh, target_amount: '1000' }));
  assert.deepEqual(w.texts(), []);
});

test('Home\u2019s Goals card: the first three open goals in the Goals screen\u2019s order, each with its bar, its figures and its one sentence', () => {
  const w = busy();
  const card = w.view().goals;
  const goals = saved(w.runtime.get({ action: 'view_goals' })).goals;
  assert.deepEqual([card.title, card.icon, card.section, card.link_label, card.more_text], ['Goals', 'flag', 'goals', 'All goals', '']);
  assert.deepEqual(card.rows.map(row => row.name), ['Tin full', 'Holiday']);
  assert.deepEqual(card.rows.map(row => row.id), goals.map(goal => goal.id));
  for (const [i, row] of card.rows.entries()) {
    assert.deepEqual(Object.keys(row).sort(), ['bar_label', 'icon', 'id', 'name', 'percent', 'percent_text', 'progress_text', 'state_label', 'status_text', 'tone']);
    for (const key of Object.keys(row)) assert.equal(row[key], goals[i][key], key);
  }
  assert.deepEqual([card.rows[0].percent, card.rows[0].progress_text, card.rows[0].tone, card.rows[1].percent_text], ['100.00', '\u00a3200 of \u00a3150 saved', 'ok', '0%']);
  // Five open goals: three are shown and the rest are counted.
  for (const name of ['A', 'B', 'C']) {
    const id = saved(w.post({ action: 'create_account', name: 'Pot ' + name, institution: '', subtype_key: 'savings', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0' })).id;
    saved(w.post({ action: 'create_goal', name: 'Goal ' + name, kind: 'save', account_id: id, target_amount: '100' }));
  }
  const many = w.view().goals;
  assert.deepEqual([many.rows.length, many.more_text], [3, 'and 2 more']);
  assert.deepEqual(many.rows.map(row => row.id), saved(w.runtime.get({ action: 'view_goals' })).goals.slice(0, 3).map(goal => goal.id));
});

test('asking writes nothing: no cell, no tab, no data version; and each tab is read once however many items there are', () => {
  const w = busy();
  // A change, so nothing is in hand from an earlier request.
  w.add({ subcategory_key: 'groceries', from_account_id: w.ids.bank, from_amount: '1', occurred_at: '2026-12-20T12:00' });
  const before = { sheets: snapshot(w.runtime), version: w.runtime.ctx.dataVersion_(), writes: JSON.stringify(w.runtime.sheets.map(sheet => sheet.writes)), tabs: w.runtime.sheets.length };
  const reads = w.runtime.sheets.map(sheet => sheet.reads);
  const puts = w.runtime.cache.puts.length, properties = w.runtime.props.writes.length;
  const data = w.view();
  assert.equal(data.count, 9);
  assert.deepEqual([snapshot(w.runtime), w.runtime.ctx.dataVersion_(), JSON.stringify(w.runtime.sheets.map(sheet => sheet.writes)), w.runtime.sheets.length], [before.sheets, before.version, before.writes, before.tabs]);
  // Since 0.47 the answer and the tabs it was made from are kept in the cache (one putAll); no property is written.
  assert.equal(w.runtime.props.writes.length, properties);
  assert.equal(w.runtime.cache.puts.slice(puts).filter(put => put.key.startsWith('lg:q:view_attention:')).length, 1);
  assert.ok(w.runtime.cache.puts.slice(puts).every(put => /^lg:[qt]:/.test(put.key)));
  w.runtime.sheets.forEach((sheet, i) => assert.ok(sheet.reads - reads[i] <= 1, `${sheet.name} was read ${sheet.reads - reads[i]} times`));
  // And it is the same answer when asked again.
  assert.deepEqual(w.view(), data);
  const core = fs.readFileSync(path.join(API, 'attention-core.gs'), 'utf8');
  assert.equal(/appendObject_|writeObject_|appendRow|setValues|setValue\(|stampCreate_|stampUpdate_|softDelete_|getOrCreateSheet|cachedView_|bumpDataVersion_/.test(core), false);
});

test('view_attention is a signed-in GET, and its log line holds counts only', () => {
  const w = busy();
  assert.equal(w.runtime.anon.get({ action: 'view_attention' }).error, 'auth');
  assert.equal(w.runtime.post({ action: 'view_attention' }).error, 'unknown_action');
  const router = fs.readFileSync(path.join(API, 'app-router.gs'), 'utf8');
  assert.ok(router.slice(router.indexOf('function getActions_()'), router.indexOf('function postActions_()')).includes('view_attention: viewAttention_'));
  w.runtime.logs.length = 0;
  w.view();
  assert.deepEqual(w.runtime.logs.filter(line => line.startsWith('viewAttention_')), ['viewAttention_: items=9 goals=2']);
  assert.equal(w.runtime.logs.some(line => /Rent|Monzo|Holiday|1,000|4\.25/.test(line)), false);
});

// ── A sync that has stopped (0.81) ────────────────────────────────────────────

test('a sync that has stopped is one thing to check, from the fourth day, and leads to Settings, Data', () => {
  const w = world();
  const synced = at => {
    const ctx = w.runtime.ctx;
    ctx.newExecution_('write');
    ctx.storeReports_(ctx.checkedReports_([{ report_key: 'monthly-summary', period: 'all', payload: { display_currency: 'GBP', rows: [] } }], at).entries);
    ctx.commitVersions_(true, false);
    ctx.newExecution_(null);
  };
  // Never synced: there is nothing to have stopped.
  assert.equal(w.view().items.some(item => item.kind === 'sync'), false);
  synced('2026-12-18T02:30:00.000Z');
  assert.deepEqual(w.view().items, []);
  synced('2026-12-17T02:30:00.000Z');
  assert.deepEqual(w.view().items.map(item => [item.kind, item.tone, item.text, item.section]), [['sync', 'warn', 'The last sync was 4 days ago. What was entered since is not backed up.', 'settings:copy']]);
  assert.deepEqual(w.view().groups, [{ key: 'check', title: 'To check', count: 1, at: [0] }]);
});
