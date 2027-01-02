// Debt progress on Home (0.92, api/plan-home.gs). Every name and figure is invented; what is expected is worked out by hand.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const seedEmpty = require('./support/stand-in-seed-empty.cjs');

function world(day = '2026-12-01') {
  const clock = { now: Date.parse(day + 'T10:00:00Z') };
  const runtime = gasRuntime({ clock });
  seedEmpty(runtime);
  let token = runtime.ctx.createSession_().token;
  const at = iso => { clock.now = Date.parse(iso); token = runtime.ctx.createSession_().token; };
  const ok = (action, fields) => { clock.now += 1000; const answer = JSON.parse(JSON.stringify(runtime.post({ action, token, ...fields }))); assert.equal(answer.ok, true, JSON.stringify([action, answer])); return answer.data; };
  const account = (name, owed, more = {}) => ok('create_account', { name, institution: '', subtype_key: 'personal-loan', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: String(-owed), ...more }).id;
  const bank = account('Bank', -5000, { subtype_key: 'current' });
  const pays = (to, amount) => ok('create_recurring', { name: 'Repay ' + to.slice(0, 6), subcategory_key: 'debt-repayment', from_account_id: bank, to_account_id: to, amount: String(amount), frequency: 'monthly', day_of_month: '5', start_on: '2026-08-01', end_on: '' }).id;
  const repay = (to, amount, on = '2026-12-01') => ok('create_transaction', { subcategory_key: 'debt-repayment', from_account_id: bank, from_amount: String(amount), to_account_id: to, to_amount: String(amount), occurred_at: on + 'T09:00' });
  const set = (change, value, id) => ok('save_debt_plan', { change, value, ...(id === undefined ? {} : { id }) });
  const home = () => runtime.get({ action: 'view_home', token, month: new Date(clock.now).toISOString().slice(0, 7) }).data.debt;
  const plan = () => runtime.get({ action: 'view_debts', token }).data.plan;
  return { runtime, at, ok, account, pays, repay, set, home, plan };
}

test('the month it ends, what is gone of what was owed at the start, and this month\u2019s payment; only on this month', () => {
  const w = world();
  const a = w.account('Card', 1000), b = w.account('Loan', 500);
  w.account('Home', 90000, { subtype_key: 'mortgage' });
  w.set('extra', '200');
  w.repay(b, 500, '2026-11-20');
  const card = w.home();
  // £1,000 at £200 a month, December first: April.
  assert.deepEqual([card.title, card.text, card.line, card.go], ['Debt-free', 'Apr 2027', 'in 4 months \u00b7 3 months ahead of plan', 'debts']);
  assert.deepEqual(card.bar, { percent: '33.33', label: 'Share of the debt that is cleared', text: '\u00a3500 of \u00a31,500 cleared', note: '1 of 2 debts gone' });
  assert.equal(card.advice, 'This month, pay \u00a3200 extra to Card.');
  assert.equal(w.runtime.get({ action: 'view_home', month: '2026-11' }).data.debt, null);
  assert.ok(a);
});

test('ahead, on plan and behind: against the month it ended in when the plan was last changed', () => {
  const w = world('2026-12-20');
  const loan = w.account('Loan', 1000);
  w.pays(loan, 100);
  assert.equal(w.home().line, 'in 9 months', 'nothing was chosen yet: there is nothing to compare with');
  w.set('order', 'size');
  assert.equal(w.home().line, 'in 9 months \u00b7 on plan');
  w.at('2027-01-10T10:00:00Z');
  // December was never recorded, so a month has gone by with nothing paid.
  assert.deepEqual([w.home().text, w.home().line, w.home().tone], ['Oct 2027', 'in 9 months \u00b7 1 month behind plan', 'neg']);
  w.repay(loan, 400, '2027-01-09');
  // £400 is taken as January's own payment: £600 is left, and six payments from February clear it.
  assert.equal(w.home().line, 'in 6 months \u00b7 2 months ahead of plan');
  w.set('order', 'rate');
  assert.match(w.home().line, /on plan$/);
});

test('more owed than at the start, no date, all clear, and no debts at all', () => {
  const w = world();
  assert.equal(w.home(), null);
  const loan = w.account('Loan', 100);
  assert.deepEqual([w.home().text, w.home().tone, w.home().bar.percent], ['No date yet', 'neg', '0.00']);
  w.ok('create_transaction', { subcategory_key: 'interest-charged', from_account_id: loan, from_amount: '20', occurred_at: '2026-12-01T09:00' });
  assert.equal(w.home().bar.text, '\u00a320 more owed than at the start');
  w.repay(loan, 120);
  assert.deepEqual([w.home().title, w.home().text, w.home().advice, w.home().bar.percent, w.home().bar.note], ['Debts', 'All clear', '', '100.00', '1 of 1 debt gone']);
});

test('a debt that is cleared while its repayment is still set up is said on Debts, with what it frees; a card in use is not', () => {
  const w = world();
  const loan = w.account('Loan', 100), card = w.account('Card', 100, { subtype_key: 'credit-card' });
  w.account('Other', 900);
  w.pays(loan, 50); w.pays(card, 40);
  assert.deepEqual(w.plan().warnings, []);
  w.repay(loan, 100);
  assert.deepEqual(w.plan().warnings, ['Loan is cleared. Stop its repayment on Recurring, and add its \u00a350 a month to the extra in Budget.']);
  w.ok('create_transaction', { subcategory_key: 'groceries', from_account_id: card, from_amount: '10', occurred_at: '2026-12-01T09:00' });
  w.repay(card, 110);
  assert.deepEqual(w.plan().warnings.filter(text => text.includes('is cleared')).map(text => text.split(' ')[0]), ['Loan']);
});
