// What a review of 0.89 to 0.96 found (0.97): Safe to spend, the debt plan and Home's debt card at their edges.
// Every name and figure is invented; what is expected is worked out by hand.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const seedEmpty = require('./support/stand-in-seed-empty.cjs');

const TRANSFER = 'move-money';

function world(day, held = 1000) {
  const clock = { now: Date.parse(day + 'T10:00:00Z') };
  const runtime = gasRuntime({ clock });
  seedEmpty(runtime);
  const ok = (action, fields) => { clock.now += 1000; const answer = JSON.parse(JSON.stringify(runtime.post({ action, ...fields }))); assert.equal(answer.ok, true, JSON.stringify([action, fields, answer])); return answer.data; };
  const account = (name, opening, more = {}) => ok('create_account', { name, institution: '', subtype_key: 'personal-loan', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: String(opening), ...more }).id;
  const bank = account('Bank', held, { subtype_key: 'current' });
  const recurring = (name, key, amount, on, more = {}) => ok('create_recurring', { name, subcategory_key: key, amount: String(amount), frequency: 'monthly', day_of_month: String(on), start_on: '2026-08-01', end_on: '', ...more }).id;
  const pay = (on, more) => recurring('Pay', 'monthly-pay', 3000, on, { to_account_id: bank, ...more });
  const rent = (amount, on, more) => recurring('Rent', 'rent', amount, on, { from_account_id: bank, ...more });
  const repays = (to, amount, on, more) => recurring('Repay ' + to.slice(0, 6), 'debt-repayment', amount, on, { from_account_id: bank, to_account_id: to, ...more });
  const repay = (to, amount, on, more = {}) => ok('create_transaction', { subcategory_key: 'debt-repayment', from_account_id: bank, from_amount: String(amount), to_account_id: to, to_amount: String(amount), occurred_at: on + 'T09:00', ...more });
  const plan = (change, value, id) => ok('save_debt_plan', { change, value, ...(id === undefined ? {} : { id }) });
  const home = () => runtime.get({ action: 'view_home', month: day.slice(0, 7) }).data;
  const debts = () => runtime.get({ action: 'view_debts' }).data;
  const row = key => home().safe.rows.find(one => one.key === key);
  const show = currency => ok('update_setting', { key: 'display_currency', value: currency });
  // The rates of one currency are taken away.
  const unrate = currency => { const sheet = runtime.ctx.ratesSheet_(), at = sheet.rows[0].indexOf('currency_code'); for (let i = sheet.rows.length - 1; i > 0; i--) if (sheet.rows[i][at] === currency) sheet.rows.splice(i, 1); };
  return { ok, runtime, account, bank, pay, rent, repays, repay, plan, home, debts, row, show, unrate };
}

test('pay that came early or is skipped is not the next pay: it runs to the one after', () => {
  let w = world('2026-12-28');
  const early = w.pay(31, { start_on: '2026-12-01' });
  w.rent(1500, 2, { start_on: '2027-01-01' });
  w.ok('create_transaction', { subcategory_key: 'monthly-pay', to_account_id: w.bank, to_amount: '3000', occurred_at: '2026-12-28T09:00', recurring_id: early });
  // 1,000 + 3,000 held, 1,500 to pay before 31 January.
  assert.equal(w.home().safe.amount, '2500.00');
  assert.match(w.home().safe.line, /^until pay on 31 Jan/);
  w = world('2026-12-20');
  const skipped = w.pay(31, { start_on: '2026-12-01' });
  w.rent(900, 2, { start_on: '2027-01-01' });
  w.ok('skip_recurring', { id: skipped, date: '2026-12-31' });
  assert.equal(w.home().safe.amount, '100.00');
});

test('pay that is overdue does not hide what is due: only what comes after today is met from it', () => {
  const w = world('2026-12-28', 4000);
  w.pay(27, { start_on: '2026-12-01' });
  w.rent(3000, 26, { start_on: '2026-12-01' });
  assert.equal(w.home().safe.amount, '1000.00');
  assert.equal(w.row('out').text, '\u2212\u00a33,000.00');
  // A move between two everyday accounts is no income: nothing is lost by it.
  const pot = w.account('Pot', 0, { subtype_key: 'current' });
  w.ok('update_setting', { key: 'everyday_accounts', value: w.bank + ',' + pot });
  w.ok('create_recurring', { name: 'Move', subcategory_key: TRANSFER, from_account_id: w.bank, to_account_id: pot, amount: '200', frequency: 'monthly', day_of_month: '26', start_on: '2026-12-01', end_on: '' });
  assert.equal(w.home().safe.amount, '1000.00');
});

test('no more is set aside for debts than a debt can take', () => {
  let w = world('2026-12-10');
  const loan = w.account('Loan', -50);
  w.plan('extra', '300');
  assert.equal(w.row('extra').text, '\u2212\u00a350.00');
  w.plan('out', true, loan);
  assert.equal(w.row('extra'), undefined, 'the only debt is left out');
  w = world('2026-12-10');
  const gone = w.account('Loan', -100);
  w.repay(gone, 100, '2026-11-20');
  w.plan('extra', '200');
  assert.equal(w.row('extra'), undefined, 'every debt is cleared');
});

test('the extra paid before the scheduled repayment is the extra, and the repayment is still to come', () => {
  const w = world('2026-12-02', 5000);
  const card = w.account('Card', -3000);
  w.repays(card, 100, 15, { start_on: '2026-12-01' });
  w.pay(28, { start_on: '2026-12-01' });
  w.plan('extra', '200');
  w.repay(card, 200, '2026-12-02');
  assert.match(w.home().debt.advice, /^This month\u2019s extra is paid: \u00a3200/);
  assert.equal(w.row('extra'), undefined);
  assert.equal(w.row('out').text, '\u2212\u00a3100.00');
  // Near the day it is due it may be the repayment itself.
  const near = world('2026-12-14', 5000), other = near.account('Card', -3000);
  near.repays(other, 100, 15, { start_on: '2026-12-01' });
  near.plan('extra', '200');
  near.repay(other, 120, '2026-12-13');
  assert.equal(near.home().debt.advice, 'This month, pay \u00a3200 extra to Card.');
});

test('a last repayment that is due today still clears its debt', () => {
  const w = world('2026-12-15');
  const loan = w.account('Loan', -100);
  w.repays(loan, 100, 15, { start_on: '2026-12-01', end_on: '2026-12-15' });
  assert.deepEqual([w.home().debt.text, w.debts().plan.warnings], ['Dec 2026', []]);
});

test('a debt with no exchange rate is still owed: nothing is "all clear", and Debts says what is missing', () => {
  const w = world('2026-12-10');
  const loan = w.account('Loan', -100);
  w.account('Far loan', -500000, { currency_code: 'INR' });
  w.repay(loan, 100, '2026-11-20');
  w.unrate('INR');
  const card = w.home().debt;
  assert.deepEqual([card.title, card.text, card.line, card.bar, card.advice, card.tone], ['Debt-free', 'No date yet', 'there is no exchange rate for INR', null, '', '']);
  assert.ok(w.debts().plan.warnings.some(text => text.includes('no exchange rate for INR')));
  const other = w.account('Other', -100);
  w.repays(other, 100, 15);
  assert.match(w.home().debt.line, /without debts in INR$/);
});

test('a change made while there is no rate leaves the extra as it was typed', () => {
  const w = world('2026-12-10');
  w.account('Loan', -5000);
  w.plan('extra', '300');
  const kept = () => JSON.parse(w.runtime.ctx.settingValue_('debt_plan'));
  const aim = kept().aim;
  w.unrate('INR'); w.show('INR');
  w.plan('order', 'size');
  assert.ok(w.debts().plan === null || w.debts().plan.warnings.some(text => text.includes('the extra is not counted')));
  w.show('GBP');
  assert.deepEqual([kept().extra, kept().currency, kept().order, kept().aim], [300, 'GBP', 'size', aim]);
  assert.match(w.debts().plan.extra.value, /^300(\.00)?$/);
});

test('a debt that is shared is counted whole, and the plan says so', () => {
  const w = world('2026-12-10');
  w.account('Loan', -1000);
  const said = () => JSON.stringify(w.debts().plan.how).includes('A debt you share is counted whole');
  assert.equal(said(), false);
  w.account('Shared', -1000, { ownership_percent: '50' });
  assert.equal(said(), true);
});
