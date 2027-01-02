// The extra for debts is set on Budget and only tried on Debts (1.5). Every name and figure is invented; what is expected
// is worked out by hand.
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const seedEmpty = require('./support/stand-in-seed-empty.cjs');

const load = file => import(pathToFileURL(path.join(__dirname, '..', file)).href);
function world(day = '2026-12-01') {
  const clock = { now: Date.parse(day + 'T10:00:00Z') };
  const runtime = gasRuntime({ clock });
  seedEmpty(runtime);
  const plain = value => JSON.parse(JSON.stringify(value));
  const post = (action, fields) => { clock.now += 1000; return plain(runtime.post({ action, ...fields })); };
  const ok = (action, fields) => { const answer = post(action, fields); assert.equal(answer.ok, true, JSON.stringify([action, answer])); return answer.data; };
  const account = (name, owed, more = {}) => ok('create_account', { name, institution: '', subtype_key: 'personal-loan', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: String(-owed), ...more }).id;
  const bank = account('Bank', -5000, { subtype_key: 'current' });
  const pay = amount => ok('create_recurring', { name: 'Pay', subcategory_key: 'monthly-pay', from_account_id: '', to_account_id: bank, amount: String(amount), frequency: 'monthly', day_of_month: '28', start_on: '2026-08-01' });
  const extra = value => ok('save_debt_plan', { change: 'extra', value });
  const budget = month => plain(runtime.get({ action: 'view_budget', month })).data;
  const debts = tried => plain(runtime.get({ action: 'view_debts', ...(tried === undefined ? {} : { extra: tried }) }));
  return { ok, post, account, bank, pay, extra, budget, debts };
}

test('the extra is a line of its own on Budget, taken off Planned surplus from this month until the debts are clear, never before', () => {
  const w = world();
  w.pay(2000);
  w.account('Card', 1000);
  w.ok('set_budget', { subcategory_key: 'groceries', amount: '400', month: '2026-11' });
  let now = w.budget('2026-12');
  assert.deepEqual([now.planned.amount, now.extra.text, now.extra.line, now.extra.edit, now.extra.value], ['1600.00', '', 'Nothing set. Any amount clears the debts sooner.', 'Set', '']);
  assert.equal(w.extra('300').message, 'Extra for debts: \u00a3300 on the 15th of each month.');
  now = w.budget('2026-12');
  assert.deepEqual([now.planned.amount, now.planned.extra, now.planned.budget, now.extra.text, now.extra.line, now.extra.edit], ['1300.00', '300.00', '400.00', '\u00a3300.00', 'on the 15th \u00b7 on top of the repayments \u00b7 goes to Card first', 'Change']);
  assert.equal(now.planned.line, 'Expected income \u00a32,000 \u2212 budget \u00a3400 \u2212 debt repayments \u00a3300 = \u00a31,300.');
  // In the sum it is with the debt repayments (1.20), and it ends the list with them; it is no spending and no target.
  assert.deepEqual(now.figures.map(one => one.text), ['\u00a32,000', '\u00a3400', '\u00a3300', '\u00a31,300']);
  assert.equal(now.figures[2].note, '\u00a3300 extra included');
  assert.deepEqual(now.groups.map(group => [group.key, group.target]), [['food', '400.00'], ['debts', '300.00']]);
  assert.deepEqual(now.groups[1].rows.map(row => [row.name, row.end_text, row.cells.detail]), [['Extra for debts', '\u00a3300 to pay', 'on the 15th']]);
  // 1,000 at 300 a month is four months: December to March.
  assert.deepEqual(['2026-11', '2027-03', '2027-04'].map(month => { const view = w.budget(month); return [view.planned.amount, view.extra?.line ?? null]; }),
    [['1600.00', null], ['1300.00', 'on the 15th \u00b7 on top of the repayments \u00b7 goes to Card first'], ['1600.00', 'The debts are clear by Mar 2027, so nothing is set aside.']]);
  assert.equal(w.extra('').message, 'Nothing extra is set aside for the debts.');
  assert.equal(w.budget('2026-12').planned.amount, '1600.00');
});

test('with no target and nothing else the line is still there; with nothing owed there is none; an amount set before says it is not needed', () => {
  const w = world();
  assert.equal(w.budget('2026-12').extra, null);
  const loan = w.account('Loan', 100);
  w.extra('50');
  const view = w.budget('2026-12');
  assert.deepEqual([view.extra.text, view.planned.show, view.planned.line], ['\u00a350.00', true, 'No income is expected in December 2026, so there is no planned surplus yet. Add your pay on Recurring.']);
  w.ok('create_transaction', { subcategory_key: 'debt-repayment', from_account_id: w.bank, from_amount: '100', to_account_id: loan, to_amount: '100', occurred_at: '2026-12-01T09:00' });
  assert.deepEqual([w.budget('2026-12').extra.line, w.budget('2026-12').planned.extra], ['Nothing in the plan is owed, so nothing is set aside.', '0.00']);
});

test('Debts is a calculator: an amount that is tried changes what it shows and nothing that is kept', () => {
  const w = world();
  w.account('Card', 1000);
  w.extra('100');
  const kept = w.debts().data.plan;
  assert.deepEqual([kept.extra.trying, kept.extra.use, kept.extra.reset, kept.extra.note, kept.figures[0].text], [false, null, '', '\u00a3100 a month is in your budget.', 'Sep 2027']);
  const tried = w.debts('500').data.plan;
  assert.deepEqual([tried.extra.trying, tried.extra.use, tried.extra.reset, tried.extra.note, tried.figures[0].text], [true, { label: 'Use in my budget', value: tried.extra.value }, 'Back to \u00a3100', '\u00a3100 a month is in your budget.', 'Jan 2027']);
  assert.equal(tried.advice, 'With \u00a3500 extra a month: this month, pay \u00a3500 extra to Card.');
  assert.equal(w.debts('0').data.plan.figures[0].text, 'No date yet');
  assert.equal(w.debts('100').data.plan.extra.trying, false, 'the amount that is kept is not a trial');
  assert.deepEqual([w.debts('-5').error, w.debts('1.234').error, w.debts('x').error], ['amount_invalid', 'amount_decimals', 'amount_invalid']);
  assert.deepEqual(w.debts().data.plan, kept);
  assert.equal(w.budget('2026-12').extra.text, '\u00a3100.00');
});

test('the two screens draw what the server sends, escaped: the line and its field on Budget, the way there on Debts', async () => {
  const { extraCard } = await load('app/sections/budget.js');
  const { planCard } = await load('app/sections/debts-plan.js');
  const row = { title: 'Extra <b>', icon: 'flag', line: 'goes to <i>', text: '\u00a31', label: 'Each <u>', value: '1', hint: 'Leave it.', edit: 'Change', button: 'Save', cancel: 'Cancel' };
  const closed = extraCard(row, {}), open = extraCard(row, { extraOpen: true, extraDraft: '2"', extraError: 'No <em>' });
  assert.ok(closed.includes('id="budExtraEdit"') && !closed.includes('budExtraForm') && !closed.includes('<b>') && !closed.includes('<i>'));
  assert.ok(open.includes('value="2&quot;"') && open.includes('aria-invalid="true"') && open.includes('No &lt;em&gt;') && !open.includes('budExtraEdit'));
  for (const bad of [null, undefined, {}, 'x']) assert.equal(extraCard(bad ?? null, {}), '');
  const w = world(); w.account('Card', 1000);
  assert.ok(!planCard(w.debts().data.plan, {}).includes('planUse'));
  const tried = planCard(w.debts('200').data.plan, {});
  assert.ok(tried.includes('id="planUse"') && tried.includes('id="planReset"') && tried.includes('Nothing extra is in your budget yet.') && !tried.includes('planSave'));
});

test('the day is set beside the amount: 15 until then, kept by every other change, and only a day of a month is taken (1.16)', async () => {
  const w = world();
  w.pay(2000); w.account('Card', 1000);
  assert.deepEqual([w.budget('2026-12').extra.day_label, w.budget('2026-12').extra.day], ['Day of the month', '15']);
  assert.equal(w.ok('save_debt_plan', { change: 'extra', value: '300', day: '3' }).message, 'Extra for debts: \u00a3300 on the 3rd of each month.');
  w.ok('save_debt_plan', { change: 'order', value: 'size' });
  w.extra('200');
  assert.deepEqual([w.budget('2026-12').extra.day, w.budget('2026-12').extra.line], ['3', 'on the 3rd \u00b7 on top of the repayments \u00b7 goes to Card first']);
  for (const day of ['0', '32', '1.5', 'x', '', '-1']) assert.equal(w.post('save_debt_plan', { change: 'extra', value: '300', day }).error, 'plan_day_invalid', day);
  assert.equal(w.budget('2026-12').extra.value, '200', 'a day that is refused changes no amount');
  const { extraCard } = await load('app/sections/budget.js');
  const row = { ...w.budget('2026-12').extra, day_label: 'Day <b>' };
  const open = extraCard(row, { extraOpen: true, extraDay: '7"' });
  assert.ok(open.includes('id="budExtraDay"') && open.includes('value="7&quot;"') && open.includes('Day &lt;b&gt;'));
  assert.ok(extraCard(row, { extraOpen: true }).includes('value="3"'));
  // The field that is wrong is the one that is marked.
  const marked = b => [...extraCard(row, { extraOpen: true, extraError: 'No', ...b }).matchAll(/id="(budExtra\w*)"[^>]*aria-invalid="true"/g)].map(found => found[1]);
  assert.deepEqual([marked({}), marked({ extraDayWrong: true })], [['budExtra'], ['budExtraDay']]);
});
