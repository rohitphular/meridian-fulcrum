// Task 14, server side: set_budget and view_budget. Today is fixed at 19
// November 2026 (a 30-day month). A target is a row with a start and an
// optional end; changing one never rewrites what earlier months were measured
// against. Every figure on the screen is asserted against a hand calculation.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime, API } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-11-19T12:00:00Z');   // a Thursday; London is on GMT
const MONTH = '2026-11';

// Rates in grams of gold. The rupee moves on 15 November, so an amount
// converted "at its own date" differs from one converted today.
const GBP = 68.42, INR_EARLY = 7868.30, INR_LATE = 8210.40;

function setup(now = NOON) {
  const clock = { now };
  const runtime = gasRuntime({ clock });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  const sheet = runtime.ctx.ratesSheet_();
  const headers = sheet.rows[0];
  [['2026-07-01', 'GBP', GBP], ['2026-07-01', 'INR', INR_EARLY], ['2026-11-15', 'GBP', GBP], ['2026-11-15', 'INR', INR_LATE]].forEach(([rate_on, currency_code, rate]) => {
    const row = { rate_on, currency_code, rate, source: 'script', id: 'x', created_at: 'x', updated_at: 'x', deleted_at: '' };
    sheet.rows.push(headers.map(h => row[h] ?? ''));
  });
  runtime.ctx.bumpDataVersion_();
  const post = body => { clock.now += 1000; return runtime.post(body); };
  const saved = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const add = fields => saved(post({ action: 'create_account', name: 'Account', institution: '', subtype_key: 'current', currency_code: 'GBP',
    ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields })).id;
  const ids = { bank: add({ name: 'Example Bank', opening_balance: '5000' }), rupees: add({ name: 'HDFC', subtype_key: 'savings', currency_code: 'INR', opening_balance: '500000' }) };
  const set = (key, amount, month = MONTH) => post({ action: 'set_budget', subcategory_key: key, amount, month });
  const spend = (key, amount, fields = {}) => saved(post({ action: 'create_transaction', subcategory_key: key, from_account_id: ids.bank, from_amount: amount, occurred_at: MONTH + '-10T12:00', ...fields }));
  const view = (month = MONTH) => saved(runtime.get({ action: 'view_budget', month }));
  return { runtime, clock, ids, post, saved, set, spend, view };
}
const tab = (runtime, name) => runtime.sheets.find(sheet => sheet.name === name);
// The live budget rows as [subcategory, amount, currency, start, end].
function stored(runtime) {
  const sheet = tab(runtime, 'budgets');
  if (sheet === undefined) return [];
  const at = name => sheet.rows[0].indexOf(name);
  return sheet.rows.slice(1).filter(row => row[at('deleted_at')] === '').map(row => ['subcategory_key', 'amount', 'currency_code', 'start_month', 'end_month'].map(name => row[at(name)]));
}
const lines = data => data.groups.flatMap(group => group.rows);
const line = (data, key) => lines(data).find(row => row.key === key);
const group = (data, key) => data.groups.find(row => row.key === key);
const target = (data, key) => (line(data, key) === undefined ? undefined : line(data, key).target);

test('a target set from October is one row that starts in October and has no end', () => {
  const { runtime, set, saved } = setup();
  const data = saved(set('groceries', '250', '2026-10'));
  assert.deepEqual(stored(runtime), [['groceries', 250, 'GBP', '2026-10-01', '']]);
  assert.deepEqual([data.subcategory_key, data.month, data.amount, data.message], ['groceries', '2026-10', '250.00', 'Target for Groceries is £250 a month from October 2026.']);
});

test('changing it from December ends October\u2019s row in November and starts a new one; October, November and December read 250, 250, 300', () => {
  const { runtime, set, saved, view } = setup();
  saved(set('groceries', '250', '2026-10'));
  saved(set('groceries', '300', '2026-12'));
  assert.deepEqual(stored(runtime), [['groceries', 250, 'GBP', '2026-10-01', '2026-11-01'], ['groceries', 300, 'GBP', '2026-12-01', '']]);
  assert.deepEqual(['2026-10', '2026-11', '2026-12'].map(month => target(view(month), 'groceries')), ['250.00', '250.00', '300.00']);
  // Before the first row there is no target, and with no spending either the line is not there.
  assert.equal(line(view('2026-09'), 'groceries'), undefined);
});

test('setting December again updates December\u2019s row: still two rows, and the same id', () => {
  const { runtime, set, saved, view } = setup();
  saved(set('groceries', '250', '2026-10'));
  saved(set('groceries', '300', '2026-12'));
  const sheet = tab(runtime, 'budgets');
  const id = sheet.rows[2][sheet.rows[0].indexOf('id')], updated = sheet.rows[2][sheet.rows[0].indexOf('updated_at')];
  saved(set('groceries', '280', '2026-12'));
  assert.deepEqual(stored(runtime), [['groceries', 250, 'GBP', '2026-10-01', '2026-11-01'], ['groceries', 280, 'GBP', '2026-12-01', '']]);
  assert.equal(sheet.rows.length, 3);
  assert.equal(sheet.rows[2][sheet.rows[0].indexOf('id')], id);
  assert.ok(sheet.rows[2][sheet.rows[0].indexOf('updated_at')] > updated);
  assert.deepEqual(['2026-11', '2026-12', '2027-03'].map(month => target(view(month), 'groceries')), ['250.00', '280.00', '280.00']);
});

test('an empty amount from January ends December\u2019s row in December; January has no target', () => {
  const { runtime, set, saved, view } = setup();
  saved(set('groceries', '250', '2026-10'));
  saved(set('groceries', '300', '2026-12'));
  saved(set('groceries', '280', '2026-12'));
  const removed = saved(set('groceries', '', '2027-01'));
  assert.deepEqual(stored(runtime), [['groceries', 250, 'GBP', '2026-10-01', '2026-11-01'], ['groceries', 280, 'GBP', '2026-12-01', '2026-12-01']]);
  assert.deepEqual([removed.amount, removed.message], ['', 'Target removed for Groceries from January 2027.']);
  assert.equal(target(view('2026-12'), 'groceries'), '280.00');
  assert.equal(line(view('2027-01'), 'groceries'), undefined);
  // Nothing is ever physically deleted, and removing where there is nothing says so and writes nothing.
  const writes = tab(runtime, 'budgets').writes;
  assert.equal(saved(set('groceries', '', '2027-02')).message, 'Groceries had no target in February 2027.');
  assert.equal(tab(runtime, 'budgets').writes, writes);
});

test('an empty amount in the month a row starts marks that row deleted and keeps it in the sheet', () => {
  const { runtime, set, saved, view } = setup();
  saved(set('groceries', '250', '2026-10'));
  saved(set('groceries', '300', '2026-12'));
  saved(set('groceries', '', '2026-12'));
  assert.deepEqual(stored(runtime), [['groceries', 250, 'GBP', '2026-10-01', '2026-11-01']]);
  const sheet = tab(runtime, 'budgets');
  assert.equal(sheet.rows.length, 3);
  assert.notEqual(sheet.rows[2][sheet.rows[0].indexOf('deleted_at')], '');
  assert.deepEqual(['2026-11', '2026-12'].map(month => target(view(month), 'groceries')), ['250.00', undefined]);
  // Set again after a removal: a fresh row, open-ended.
  saved(set('groceries', '260', '2026-12'));
  assert.deepEqual(stored(runtime).at(-1), ['groceries', 260, 'GBP', '2026-12-01', '']);
});

test('a target set for an earlier month stops before one already set for a later month: periods never overlap', () => {
  const { runtime, set, saved, view } = setup();
  saved(set('groceries', '300', '2026-12'));
  const early = saved(set('groceries', '250', '2026-10'));
  assert.deepEqual(stored(runtime), [['groceries', 300, 'GBP', '2026-12-01', ''], ['groceries', 250, 'GBP', '2026-10-01', '2026-11-01']]);
  assert.equal(early.message, 'Target for Groceries is £250 a month from October 2026 to November 2026: December 2026 already has its own.');
  // In between: November's change splits October's row and still stops before December.
  const middle = saved(set('groceries', '270', '2026-11'));
  assert.equal(middle.message, 'Target for Groceries is £270 a month from November 2026 only: December 2026 already has its own.');
  assert.deepEqual(['2026-10', '2026-11', '2026-12', '2027-01'].map(month => target(view(month), 'groceries')), ['250.00', '270.00', '300.00', '300.00']);
  // No month has two targets.
  const rows = stored(runtime).map(row => [row[3].slice(0, 7), row[4] === '' ? '9999-12' : row[4].slice(0, 7)]);
  for (const month of ['2026-09', '2026-10', '2026-11', '2026-12', '2027-01']) assert.ok(rows.filter(([start, end]) => start <= month && month <= end).length <= 1, month);
});

test('only an active spending subcategory takes a target; a refusal writes nothing', () => {
  const { runtime, set, saved } = setup();
  saved(set('groceries', '250'));
  const version = runtime.ctx.dataVersion_();
  const before = JSON.stringify(tab(runtime, 'budgets').rows);
  for (const key of ['monthly-pay', 'debt-repayment', 'opening-correction', 'no-such-thing', '', undefined, 'food']) {
    const response = set(key, '100');
    assert.deepEqual([response.ok, response.error], [false, 'budget_subcategory_invalid'], String(key));
    assert.equal(response.message, 'Choose a spending subcategory that is in use.');
  }
  // A retired spending subcategory is refused as well.
  const categories = tab(runtime, 'categories');
  categories.rows[categories.rows.findIndex(row => row.includes('tobacco'))][categories.rows[0].indexOf('is_active')] = false;
  assert.equal(set('tobacco', '0').error, 'budget_subcategory_invalid');
  assert.equal(JSON.stringify(tab(runtime, 'budgets').rows), before);
  assert.equal(runtime.ctx.dataVersion_(), version);
});

test('an amount below zero or not a number is refused, and so is a month that is not yyyy-MM; zero is a target', () => {
  const { runtime, set, saved } = setup();
  for (const amount of ['-5', '\u22125', 'abc', '1e3', '=1+1', '12.5.1', '20£', '£-5']) {
    const response = set('groceries', amount);
    assert.deepEqual([response.ok, response.error], [false, 'budget_amount_invalid'], amount);
  }
  assert.equal(set('groceries', '-5').message, 'A target is a number, zero or more. Leave it empty to remove the target.');
  for (const month of ['', null, '2026-13', '2026-1', 'November', '2026-11-01']) {
    const response = set('groceries', '100', month);
    assert.deepEqual([response.ok, response.error], [false, 'budget_month_invalid'], String(month));
  }
  assert.deepEqual(stored(runtime), []);
  saved(set('takeaway-delivery', '0'));
  saved(set('groceries', '1,250.46'));
  saved(set('coffee-snacks', 20));
  assert.deepEqual(stored(runtime).map(row => [row[0], row[1]]), [['takeaway-delivery', 0], ['groceries', 1250.46], ['coffee-snacks', 20]]);
});

test('groceries with a target of 250 and 180 spent has 70 left and is not over', () => {
  const { set, saved, spend, view } = setup();
  saved(set('groceries', '250'));
  spend('groceries', '100');
  spend('groceries', '80', { occurred_at: MONTH + '-12T09:00' });
  spend('groceries', '55', { occurred_at: '2026-10-31T23:30' });   // last month: not counted
  const row = line(view(), 'groceries');
  assert.deepEqual([row.name, row.spent, row.spent_text, row.has_target, row.target, row.of_text, row.left, row.left_text, row.over, row.bar_percent, row.badge],
    ['Groceries', '180.00', '£180.00', true, '250.00', 'of £250.00', '70.00', '£70.00 left', false, '72.00', '']);
});

test('takeaway with a target of 0 and 12 spent is 12 over, with a full bar; with nothing spent the bar is empty', () => {
  const { set, saved, spend, view } = setup();
  saved(set('takeaway-delivery', '0'));
  let row = line(view(), 'takeaway-delivery');
  assert.deepEqual([row.spent, row.target, row.left, row.left_text, row.over, row.bar_percent], ['0.00', '0.00', '0.00', '£0.00 left', false, '0.00']);
  spend('takeaway-delivery', '12');
  row = line(view(), 'takeaway-delivery');
  assert.deepEqual([row.spent, row.target, row.of_text, row.left, row.left_text, row.over, row.bar_percent, row.badge],
    ['12.00', '0.00', 'of £0.00', '-12.00', '£12.00 over', true, '100.00', 'Discretionary']);
});

test('a category adds up its subcategories: Food with groceries 250 and takeaway 0 has a target of 250; its spent includes eating out, and what is left is measured on the targeted ones', () => {
  const { set, saved, spend, view } = setup();
  saved(set('groceries', '250'));
  saved(set('takeaway-delivery', '0'));
  spend('groceries', '180');
  spend('takeaway-delivery', '12');
  spend('eating-out', '31.50');
  const food = group(view(), 'food');
  assert.deepEqual([food.name, food.spent, food.spent_text, food.has_target, food.target, food.of_text, food.left, food.left_text, food.over, food.badge],
    ['Food', '192.00', '£192.00', true, '250.00', 'of £250.00', '58.00', '£58.00 left', false, '']);   // 250 − (180 + 12): eating out has no target, so it is in neither half (0.42)
  assert.deepEqual([food.total, food.total_text, food.rest, food.rest_text], ['223.50', '£223.50', '31.50', 'Another £31.50 was spent here on subcategories with no target: £223.50 in all.']);
  // Subcategories in list order; eating out has spending and no target.
  assert.deepEqual(food.rows.map(row => [row.key, row.spent, row.target]), [['groceries', '180.00', '250.00'], ['eating-out', '31.50', ''], ['takeaway-delivery', '12.00', '0.00']]);
  const eating = line(view(), 'eating-out');
  assert.deepEqual([eating.has_target, eating.of_text, eating.left, eating.left_text, eating.over, eating.bar_percent, eating.badge], [false, '', '', '', false, '', 'Discretionary']);
});

test('a category with no targets at all has an empty target and left, and still shows what was spent', () => {
  const { set, saved, spend, view } = setup();
  saved(set('groceries', '250'));
  spend('alcohol', '18');
  spend('tobacco', '9.99');
  const data = view();
  const drink = group(data, 'alcohol-tobacco');
  assert.deepEqual([drink.spent, drink.spent_text, drink.has_target, drink.target, drink.left, drink.left_text, drink.over, drink.bar_percent], ['27.99', '£27.99', false, '', '', '', false, '']);
  assert.deepEqual(data.groups.map(row => row.key), ['food', 'alcohol-tobacco']);
});

test('pace on the 19th of a 30-day month is 0.633; last month is 1 and next month 0', () => {
  const { view } = setup();
  const now = view();
  assert.deepEqual([now.today, now.pace, now.pace_percent], ['2026-11-19', '0.6333', '63.33']);
  assert.ok(Math.abs(Number(now.pace) - 19 / 30) < 0.0001);
  assert.deepEqual([view('2026-10').pace, view('2026-10').pace_percent], ['1.0000', '100.00']);
  assert.deepEqual([view('2026-12').pace, view('2026-12').pace_percent], ['0.0000', '0.00']);
  // No month sent: this month.
  assert.equal(setup().runtime.get({ action: 'view_budget' }).data.month, MONTH);
});

test('today is the home timezone\u2019s day: at 23:30 UTC on 30 June it is already July in London', () => {
  const s = setup(Date.parse('2027-06-30T23:30:00Z'));
  const data = s.view('2027-07');
  assert.deepEqual([data.today, data.pace], ['2027-07-01', (1 / 31).toFixed(4)]);
  assert.equal(s.view('2027-06').pace, '1.0000');
});

test('a subcategory with neither spending nor a target is not in the rows; one with either is', () => {
  const { set, saved, spend, view } = setup();
  saved(set('coffee-snacks', '20'));
  spend('eating-out', '31');
  const data = view();
  assert.deepEqual(lines(data).map(row => row.key), ['eating-out', 'coffee-snacks']);
  assert.equal(data.count, 2);
  assert.equal(line(data, 'groceries'), undefined);
});

test('\u00a310 split three ways is 3.40, 3.30 and 3.30 by beneficiary, each with their relationship', () => {
  const { runtime, saved, post, spend, view } = setup();
  spend('groceries', '10', { beneficiaries: ['rohit', 'reena', 'aryan'] });
  const reena = runtime.get({ action: 'view_beneficiaries' }).data.rows.find(row => row.beneficiary_key === 'reena');
  saved(post({ action: 'update_beneficiary', beneficiary_key: 'reena', expected_updated_at: reena.updated_at, relationship_key: 'partner' }));
  const people = view().beneficiaries;
  assert.deepEqual(people.rows.map(row => [row.key, row.name, row.amount, row.text, row.relationship, row.relationship_text, row.percent, row.percent_text]), [
    ['rohit', 'Rohit', '3.40', '£3.40', 'self', 'Self', '34.00', '34%'],
    ['aryan', 'Aryan', '3.30', '£3.30', '', 'Relationship not set', '33.00', '33%'],
    ['reena', 'Reena', '3.30', '£3.30', 'partner', 'Partner', '33.00', '33%'],
  ]);
  assert.equal(people.title, 'By beneficiary');
});

test('an old spend with no split rows is all for yourself', () => {
  const { runtime, spend, view } = setup();
  spend('groceries', '40');
  spend('eating-out', '20', { beneficiaries: ['reena'] });
  // As saved before splits existed: the first spend's rows are gone from the tab.
  const sheet = tab(runtime, 'transaction_beneficiaries');
  const first = tab(runtime, 'transactions').rows[1][tab(runtime, 'transactions').rows[0].indexOf('id')];
  sheet.rows = sheet.rows.filter(row => !row.includes(first));
  runtime.ctx.bumpDataVersion_();
  runtime.ctx.forgetSplits_();
  assert.deepEqual(view().beneficiaries.rows.map(row => [row.key, row.amount, row.percent_text]), [['rohit', '40.00', '67%'], ['reena', '20.00', '33%']]);
});

test('the beneficiary amounts add up to the month\u2019s spending and their percentages to 100', () => {
  const { spend, view } = setup();
  spend('groceries', '10', { beneficiaries: ['rohit', 'reena', 'aryan'] });
  spend('eating-out', '33.33', { beneficiaries: ['reena', 'natasha'] });
  spend('alcohol', '7.01', { beneficiaries: [{ beneficiary_key: 'rohit', share_percent: '12.5' }, { beneficiary_key: 'aryan', share_percent: '87.5' }] });
  spend('tobacco', '0.02', { beneficiaries: ['natasha'] });
  const data = view();
  const rows = data.beneficiaries.rows;
  assert.equal(rows.reduce((sum, row) => sum + Math.round(Number(row.amount) * 100), 0), Math.round(Number(data.spending.amount) * 100));
  assert.equal(data.spending.amount, '50.36');
  assert.ok(Math.abs(rows.reduce((sum, row) => sum + Number(row.percent), 0) - 100) <= 0.02);
  assert.ok(Math.abs(rows.reduce((sum, row) => sum + Number(row.percent_text.replace(/[<%]/g, '')), 0) - 100) <= rows.length / 2);
  // Largest first.
  assert.deepEqual(rows.map(row => Number(row.amount)), rows.map(row => Number(row.amount)).sort((a, b) => b - a));
});

test('a rupee spend in a budgeted subcategory is counted, converted at the rate on its own day', () => {
  const { ids, set, saved, spend, view } = setup();
  saved(set('groceries', '250'));
  spend('groceries', '100');
  spend('groceries', '5000', { from_account_id: ids.rupees, occurred_at: MONTH + '-10T12:00' });   // before the rate moved
  const early = Number((5000 * GBP / INR_EARLY).toFixed(2)), late = Number((5000 * GBP / INR_LATE).toFixed(2));
  assert.notEqual(early, late);
  let row = line(view(), 'groceries');
  assert.equal(row.spent, (100 + early).toFixed(2));
  assert.equal(row.left, (250 - 100 - early).toFixed(2));
  // The same amount spent after the rate moved converts at the new rate.
  spend('groceries', '5000', { from_account_id: ids.rupees, occurred_at: MONTH + '-16T12:00' });
  row = line(view(), 'groceries');
  assert.equal(row.spent, (100 + early + late).toFixed(2));
  assert.equal(view().note, '');
});

test('a target is converted from its own currency at today\u2019s rate when the display currency changes', () => {
  const { runtime, post, set, saved, spend, view } = setup();
  saved(set('groceries', '250'));
  spend('groceries', '100');
  saved(post({ action: 'update_setting', key: 'display_currency', value: 'INR' }));
  const data = view();
  const row = line(data, 'groceries');
  assert.equal(data.display_currency, 'INR');
  assert.equal(row.target, (250 * INR_LATE / GBP).toFixed(2));          // today's rate
  assert.equal(row.spent, (100 * INR_EARLY / GBP).toFixed(2));          // the rate on the 10th
  assert.equal(data.form.amount_label, 'Monthly target in INR');
  // A target set now is stored in rupees; the pound one keeps its currency.
  saved(set('eating-out', '6000'));
  assert.deepEqual(stored(runtime).map(row => [row[0], row[1], row[2]]), [['groceries', 250, 'GBP'], ['eating-out', 6000, 'INR']]);
  assert.equal(line(view(), 'eating-out').of_text, 'of ₹6,000.00');
});

test('a spend or a target with no exchange rate is left out, and the note says so', () => {
  const { runtime, ids, set, saved, spend, view } = setup();
  saved(set('groceries', '250'));
  const sheet = tab(runtime, 'exchange_rates');
  spend('groceries', '5000', { from_account_id: ids.rupees });
  sheet.rows = sheet.rows.filter(row => !row.includes('INR'));
  runtime.ctx.bumpDataVersion_();
  const data = view();
  assert.equal(line(data, 'groceries').spent, '0.00');
  assert.ok(data.note.startsWith('There is no exchange rate for INR'));
});

test('spending, essential and discretionary are the same figures Home shows for the month', () => {
  const { runtime, ids, set, saved, spend, view } = setup();
  saved(set('groceries', '250'));
  spend('groceries', '54.20');
  spend('groceries', '4999', { from_account_id: ids.rupees });
  spend('eating-out', '31.07', { beneficiaries: ['rohit', 'reena'] });
  spend('rent', '900');
  spend('takeaway-delivery', '1234', { from_account_id: ids.rupees, occurred_at: MONTH + '-17T08:00' });
  const data = view();
  const home = runtime.get({ action: 'view_home', month: MONTH }).data;
  assert.equal(data.spending.amount, home.tiles.find(tile => tile.key === 'spending').amount);
  assert.equal(data.beneficiaries.essential.amount, home.essential.amount);
  assert.equal(data.beneficiaries.discretionary.amount, home.discretionary.amount);
  // The categories add up to spending exactly.
  // (A category's `spent` is what counts against its targets since 0.42; `total` is everything spent in it.)
  assert.equal(data.groups.reduce((sum, row) => sum + Math.round(Number(row.total) * 100), 0), Math.round(Number(data.spending.amount) * 100));
  for (const row of data.groups) assert.equal(row.rows.reduce((sum, sub) => sum + Math.round(Number(sub.spent) * 100), 0), Math.round(Number(row.total) * 100), row.key);
  assert.equal(data.beneficiaries.split_text, 'Essential ' + data.beneficiaries.essential.text + ' \u00b7 discretionary ' + data.beneficiaries.discretionary.text + '.');
});

test('with no targets at all the list still shows the month\u2019s spending, with a sentence inviting the first target', () => {
  const { set, saved, spend, view } = setup();
  let data = view();
  assert.deepEqual([data.groups.length, data.count, data.invite, data.sub], [0, 0, '', '']);
  assert.equal(data.empty_text, 'Nothing spent in November 2026 and no targets yet. Choose a subcategory above and set the first one.');
  assert.deepEqual([data.beneficiaries.rows.length, data.beneficiaries.empty_text, data.beneficiaries.split_text], [0, 'No spending in November 2026 yet.', '']);
  spend('groceries', '54.20');
  data = view();
  assert.deepEqual(lines(data).map(row => [row.key, row.spent_text, row.has_target]), [['groceries', '£54.20', false]]);
  assert.equal(data.invite, 'No targets yet. Choose a subcategory above and set the first one to see how the month is going.');
  assert.equal(data.sub, '1 subcategory · no targets yet');   // one line of facts (0.46)
  saved(set('groceries', '250'));
  data = view();
  assert.deepEqual([data.invite, data.sub, data.how.lines.includes('The line on each bar is how far through the month you are.')], ['', '1 subcategory · 1 target', true]);   // the rule is behind the disclosure (0.46)
  // A month before the target started: no invitation (targets exist), no line about bars.
  assert.deepEqual([view('2026-10').invite, view('2026-10').sub, view('2026-10').empty_text], ['', '', 'Nothing spent in October 2026, and no target applies to it.']);
});

test('the words of the set-target row come with the view, and its list with get_options: spending subcategories only, grouped by category', () => {
  const { runtime, view } = setup();
  assert.deepEqual(view('2026-12').form, { subcategory_label: 'Subcategory', amount_label: 'Monthly target in GBP', button: 'Set target',
    hint: 'Applies from December 2026. Leave the amount empty to remove a target.', targets: {}, notes_label: 'Notes', notes: {}, notes_max: 500 });
  const options = runtime.get({ action: 'get_options' }).data;
  const groups = options.budget_form.groups;
  const spending = options.categories.filter(row => row.kind_key === 'spending');
  assert.deepEqual(groups.flatMap(g => g.options.map(o => o.value)), spending.map(row => row.subcategory_key));
  assert.deepEqual(groups.map(g => g.label), [...new Set(spending.map(row => row.category_value))]);
  assert.deepEqual(groups.find(g => g.label === 'Food').options.slice(0, 2), [{ value: 'groceries', label: 'Groceries' }, { value: 'eating-out', label: 'Eating out' }]);
  // A retired subcategory is not offered.
  const categories = tab(runtime, 'categories');
  categories.rows[categories.rows.findIndex(row => row.includes('tobacco'))][categories.rows[0].indexOf('is_active')] = false;
  runtime.ctx.bumpDataVersion_();
  assert.equal(runtime.get({ action: 'get_options' }).data.budget_form.groups.some(g => g.options.some(o => o.value === 'tobacco')), false);
});

test('a retired subcategory keeps its line while it has spending or a target, and Categories no longer offers Budget target on it', () => {
  const { runtime, set, saved, view } = setup();
  saved(set('tobacco', '0'));
  const categories = tab(runtime, 'categories');
  categories.rows[categories.rows.findIndex(row => row.includes('tobacco'))][categories.rows[0].indexOf('is_active')] = false;
  runtime.ctx.bumpDataVersion_();
  assert.equal(target(view(), 'tobacco'), '0.00');
  const rows = runtime.get({ action: 'view_categories' }).data.rows;
  assert.ok(rows.find(row => row.subcategory_key === 'tobacco').actions_later.includes('budget'));
  assert.deepEqual(rows.find(row => row.subcategory_key === 'groceries').actions_later, []);
  assert.equal(rows.find(row => row.subcategory_key === 'monthly-pay').actions.includes('budget'), false);
});

test('once a target exists the month picker offers the twelve months ahead, each marked, so a target can be set ahead (1.4)', () => {
  const { runtime, set, saved } = setup();
  const months = () => runtime.get({ action: 'view_months' }).data.months.map(option => option.month);
  assert.deepEqual(months(), ['2026-11']);
  saved(set('groceries', '250'));
  assert.deepEqual([months().length, months()[0], months().at(-2), months().at(-1)], [13, '2027-11', '2026-12', '2026-11']);
  const all = runtime.get({ action: 'view_months' }).data.months;
  assert.deepEqual(all.filter(option => option.ahead !== true).map(option => option.month), ['2026-11']);
});

test('a month cell that Sheets turned into a date, or that was typed as yyyy-MM, is read as its month', () => {
  const { runtime, set, saved, view } = setup();
  saved(set('groceries', '250', '2026-10'));
  const sheet = tab(runtime, 'budgets');
  const at = name => sheet.rows[0].indexOf(name);
  sheet.rows[1][at('start_month')] = new Date('2026-10-01T00:00:00+01:00');   // midnight in London, summer time
  sheet.rows[1][at('end_month')] = '2026-11';
  runtime.ctx.bumpDataVersion_();
  assert.deepEqual(['2026-09', '2026-10', '2026-11', '2026-12'].map(month => target(view(month), 'groceries')), [undefined, '250.00', '250.00', undefined]);
});

test('set_budget is a POST behind sign-in that bumps the data version; view_budget is a GET that writes nothing to the sheet and is kept only until the next change; the version is task 14 or later', () => {
  const { runtime, set, saved, spend, view } = setup();
  const [major, minor] = runtime.get({ action: 'ping' }).data.version.split('.').map(Number);
  assert.ok(major > 0 || minor >= 14);
  assert.equal(runtime.anon.get({ action: 'view_budget' }).error, 'auth');
  assert.equal(runtime.anon.post({ action: 'set_budget', subcategory_key: 'groceries', amount: '1', month: MONTH }).error, 'auth');
  assert.equal(runtime.get({ action: 'set_budget' }).error, 'unknown_action');
  assert.equal(runtime.post({ action: 'view_budget' }).error, 'unknown_action');
  let version = runtime.ctx.dataVersion_();
  saved(set('groceries', '250'));
  assert.equal(runtime.ctx.dataVersion_(), version + 1);
  spend('groceries', '10');
  view();
  version = runtime.ctx.dataVersion_();
  const writes = runtime.sheets.reduce((sum, sheet) => sum + sheet.writes, 0);
  const puts = runtime.cache.puts.length;
  view(); view('2026-10');
  assert.equal(runtime.ctx.dataVersion_(), version);
  assert.equal(runtime.sheets.reduce((sum, sheet) => sum + sheet.writes, 0), writes);
  // Since 0.47: December's answer came from the cache (asked just before), October's is kept now. A change drops both.
  assert.equal(runtime.cache.puts.filter((put, i) => i >= puts && put.key.includes('view_budget')).length, 1);
  const was = JSON.stringify(view());
  spend('groceries', '5');
  assert.notEqual(JSON.stringify(view()), was);
  // No amount is logged.
  assert.equal(runtime.logs.some(entry => /setBudget_.*250/.test(entry.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ''))), false);
  // Conversion stays in convert_, and the tab is reached only through getOrCreateSheet.
  const source = fs.readFileSync(path.join(API, 'budgets-core.gs'), 'utf8') + fs.readFileSync(path.join(API, 'budgets-plan.gs'), 'utf8');
  assert.equal(/getSheetByName|rateOn_\(/.test(source), false);
  assert.ok(source.includes('getOrCreateSheet(BUDGETS_SHEET, BUDGET_COLUMNS, { keyColumns: BUDGET_KEY_COLUMNS })'));
  assert.deepEqual([...tab(runtime, 'budgets').rows[0]], ['subcategory_key', 'amount', 'currency_code', 'start_month', 'end_month', 'notes', 'id', 'created_at', 'updated_at', 'deleted_at']);
});
