// Version 0.24, server side: a card repayment is counted once. What is bought
// on a card is Spending on the day it is bought, so paying the card off is not
// "Debt repaid" and is not taken off Left over a second time. Which debts are
// card-like is read from the lookups: a debt whose subtype is in a group that
// a spending category may be paid from.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');
const MONTH = '2026-11';
const GBP = 68.42, INR = 7868.30;   // grams of gold; £1 is ₹115

function setup() {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  const sheet = runtime.ctx.ratesSheet_();
  [['2026-11-01', 'GBP', GBP], ['2026-11-01', 'INR', INR]].forEach(([rate_on, currency_code, rate]) => {
    const row = { rate_on, currency_code, rate, source: 'script', id: 'x', created_at: 'x', updated_at: 'x', deleted_at: '' };
    sheet.rows.push(sheet.rows[0].map(h => row[h] ?? ''));
  });
  runtime.ctx.bumpDataVersion_();
  const post = body => { clock.now += 1000; return runtime.post(body); };
  const ok = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const account = fields => ok(post({ action: 'create_account', name: 'Account', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields })).id;
  const ids = {
    bank:   account({ name: 'Lloyds', opening_balance: '5000' }),
    rupees: account({ name: 'HDFC', subtype_key: 'savings', currency_code: 'INR', opening_balance: '500000' }),
    card:   account({ name: 'Barclaycard', subtype_key: 'credit-card' }),
    later:  account({ name: 'Klarna', subtype_key: 'bnpl' }),
    icici:  account({ name: 'ICICI Card', subtype_key: 'credit-card', currency_code: 'INR' }),
    loan:   account({ name: 'Lendable', subtype_key: 'personal-loan', opening_balance: '-1594' }),
    home:   account({ name: 'Mortgage', subtype_key: 'mortgage', opening_balance: '-90000' }),
  };
  const on = day => `${MONTH}-${day}T12:00`;
  const add = body => ok(post({ action: 'create_transaction', ...body }));
  const pay = (amount, day, to = ids.bank) => add({ subcategory_key: 'monthly-pay', to_account_id: to, to_amount: amount, occurred_at: on(day) });
  const spend = (from, amount, day, key = 'groceries') => add({ subcategory_key: key, from_account_id: from, from_amount: amount, occurred_at: on(day) });
  const repay = (from, to, amount, day, toAmount = amount) => add({ subcategory_key: 'debt-repayment', from_account_id: from, from_amount: amount, to_account_id: to, to_amount: toAmount, occurred_at: on(day) });
  const home = (month = MONTH) => ok(runtime.get({ action: 'view_home', month }));
  return { runtime, clock, ids, post, ok, pay, spend, repay, home };
}
const tile = (data, key) => data.tiles.find(entry => entry.key === key);
const pence = text => Math.round(Number(text) * 100);
const adds = data => assert.equal(pence(data.left_over.amount), pence(tile(data, 'income').amount) - pence(tile(data, 'spending').amount) - pence(tile(data, 'debt').amount) - pence(tile(data, 'invest').amount));
const NOTE = (amount, to = 'credit card accounts') => amount + ' paid to ' + to + ' is not counted here: what was bought on them is already in Spending.';

test('a card spend of 100, a card repayment of 100 and a loan repayment of 50: Spending 100, Debt repaid 50, Left over is income less 150, and the note names the £100', () => {
  const s = setup();
  s.pay('3000', '01');
  s.spend(s.ids.card, '100', '03');
  s.repay(s.ids.bank, s.ids.card, '100', '20');
  s.repay(s.ids.bank, s.ids.loan, '50', '21');
  const d = s.home();
  assert.deepEqual([tile(d, 'income').amount, tile(d, 'spending').amount, tile(d, 'debt').amount, tile(d, 'invest').amount], ['3000.00', '100.00', '50.00', '0.00']);
  assert.deepEqual([d.left_over.amount, d.left_over.text], ['2850.00', '£2,850']);
  adds(d);
  assert.deepEqual(d.cards_paid, { amount: '100.00', text: '£100', show: true, note: NOTE('£100') });
  // The bar and Where it went say the same.
  assert.deepEqual(d.bar.parts.map(part => [part.key, part.amount]), [['spending', '100.00'], ['debt', '50.00'], ['invest', '0.00'], ['left', '2850.00']]);
  assert.deepEqual(d.where.rows.map(row => [row.label, row.amount]), [['Food', '100.00'], ['Debt repaid', '50.00']]);
  // All four transactions are still in the month, and the balances are untouched by the rule.
  assert.equal(d.count, 4);
  const balances = s.ok(s.runtime.get({ action: 'check_balances' })).balances;
  assert.equal(Number(balances.find(row => row.account_id === s.ids.card).balance), 0);
  assert.equal(Number(balances.find(row => row.account_id === s.ids.bank).balance), 5000 + 3000 - 100 - 50);
});

test('the same month shown in rupees: every figure at the day\'s rate, the sum still exact, the note in rupees', () => {
  const s = setup();
  s.pay('3000', '01');
  s.spend(s.ids.card, '100', '03');
  s.repay(s.ids.bank, s.ids.card, '100', '20');
  s.repay(s.ids.bank, s.ids.loan, '50', '21');
  s.ok(s.runtime.post({ action: 'update_setting', key: 'display_currency', value: 'INR' }));
  const d = s.home();
  assert.deepEqual([tile(d, 'income').amount, tile(d, 'spending').amount, tile(d, 'debt').amount, d.left_over.amount], ['345000.00', '11500.00', '5750.00', '327750.00']);
  adds(d);
  assert.deepEqual(d.cards_paid, { amount: '11500.00', text: '₹11,500', show: true, note: NOTE('₹11,500') });
});

test('buy now pay later is a card too; a loan and a mortgage are not; with nothing paid to a card there is no note', () => {
  const s = setup();
  s.pay('3000', '01');
  s.repay(s.ids.bank, s.ids.loan, '50', '05');
  s.repay(s.ids.bank, s.ids.home, '700', '06');
  let d = s.home();
  assert.deepEqual([tile(d, 'debt').amount, d.left_over.amount], ['750.00', '2250.00']);
  assert.deepEqual(d.cards_paid, { amount: '0.00', text: '£0', show: false, note: '' });
  s.spend(s.ids.later, '40', '07', 'clothing');
  s.repay(s.ids.bank, s.ids.later, '40', '08');
  s.repay(s.ids.bank, s.ids.card, '60.50', '09');
  d = s.home();
  assert.deepEqual([tile(d, 'spending').amount, tile(d, 'debt').amount, d.left_over.amount], ['40.00', '750.00', '2210.00']);
  adds(d);
  assert.deepEqual([d.cards_paid.amount, d.cards_paid.text, d.cards_paid.show, d.cards_paid.note], ['100.50', '£101', true, NOTE('£101', 'credit card and buy now pay later accounts')]);
});

test('a card in another currency, and a card paid from an account in another currency: what left the paying account, at that day\'s rate', () => {
  const s = setup();
  s.pay('3000', '01');
  s.spend(s.ids.icici, '2300', '03');                        // ₹2,300 is £20
  s.repay(s.ids.bank, s.ids.icici, '20', '10', '2300');      // £20 from the bank pays ₹2,300 off the card
  s.repay(s.ids.rupees, s.ids.card, '11500', '11', '100');   // ₹11,500 pays £100 off the pound card
  s.repay(s.ids.rupees, s.ids.loan, '5750', '12', '50');     // and ₹5,750 pays £50 off the loan
  const d = s.home();
  assert.deepEqual([tile(d, 'spending').amount, tile(d, 'debt').amount, d.left_over.amount], ['20.00', '50.00', '2930.00']);
  adds(d);
  assert.deepEqual([d.cards_paid.amount, d.cards_paid.note], ['120.00', NOTE('£120')]);
});

test('a month with only a card repayment: nothing is used, nothing is short, and the note says where the money went', () => {
  const s = setup();
  s.repay(s.ids.bank, s.ids.card, '20', '04');
  const d = s.home();
  assert.deepEqual(d.tiles.map(entry => entry.amount), ['0.00', '0.00', '0.00', '0.00']);
  assert.deepEqual([d.left_over.amount, d.left_over.status, d.bar.show, d.where.rows.length, d.count], ['0.00', '', false, 0, 1]);
  assert.deepEqual([d.cards_paid.amount, d.cards_paid.show], ['20.00', true]);
});

test('which debts are cards comes from the lookups: the groups spending may be paid from, not a list in the code', () => {
  const s = setup();
  s.pay('3000', '01');
  s.repay(s.ids.bank, s.ids.card, '100', '05');
  s.repay(s.ids.bank, s.ids.loan, '50', '06');
  assert.deepEqual([tile(s.home(), 'debt').amount, s.home().cards_paid.amount], ['50.00', '100.00']);
  assert.deepEqual(Object.keys(s.runtime.ctx.spendableDebtSubtypes_()).sort(), ['bnpl', 'credit-card']);
  const scopes = s.runtime.sheets.find(sheet => sheet.name === 'account_scopes');
  const head = scopes.rows[0], at = name => head.indexOf(name);
  // The sheet stops letting a credit card pay for spending, and lets a personal loan.
  const cardRow = scopes.rows.find(row => row[at('scope_key')] === 'payment' && row[at('subtype_key')] === 'credit-card');
  cardRow[at('subtype_key')] = 'personal-loan';
  s.runtime.ctx.bumpDataVersion_();
  const d = s.home();
  assert.deepEqual([tile(d, 'debt').amount, d.cards_paid.amount, d.left_over.amount], ['100.00', '50.00', '2900.00']);
  // A group no spending category uses decides nothing: 'liability' holds every debt.
  assert.deepEqual(Object.keys(s.runtime.ctx.spendableDebtSubtypes_()).sort(), ['bnpl', 'personal-loan']);
});

test('Recurring and Budget count it once too: a recurring card repayment is left out only as far as recurring spending on that card covers it; the rest is a commitment, and both screens say so', () => {
  const s = setup();
  const recurring = (name, key, fields, amount) => s.ok(s.post({ action: 'create_recurring', name, subcategory_key: key, ...fields, amount, frequency: 'monthly', day_of_month: '15', start_on: '2026-11-01' }));
  recurring('Pay', 'monthly-pay', { to_account_id: s.ids.bank }, '2000');
  recurring('Rent', 'rent', { from_account_id: s.ids.bank }, '800');
  recurring('Netflix', 'streaming', { from_account_id: s.ids.card }, '10');
  recurring('Loan', 'debt-repayment', { from_account_id: s.ids.bank, to_account_id: s.ids.loan }, '200');
  let view = s.ok(s.runtime.get({ action: 'view_recurring', month: '2026-12' }));
  const figure = key => view.figures.find(entry => entry.key === key);
  assert.deepEqual([figure('income').amount, figure('commitments').amount, figure('left').amount, figure('commitments').note], ['2000.00', '1010.00', '990.00', 'bills and debt repayments']);
  let planned = s.ok(s.runtime.get({ action: 'view_budget', month: '2026-12' })).planned;
  assert.deepEqual([planned.commitments, planned.amount, planned.note], ['1010.00', '990.00', '']);

  // £300 to the card: Netflix (£10) is bought on it and is already a commitment, so £10 is left
  // out; the other £290 pays for something no recurring transaction expects. ₹11,500 (£100) to
  // the rupee card has no recurring spending on it at all.
  recurring('Card', 'debt-repayment', { from_account_id: s.ids.bank, to_account_id: s.ids.card }, '300');
  recurring('Rupee card', 'debt-repayment', { from_account_id: s.ids.rupees, to_account_id: s.ids.icici }, '11500');
  view = s.ok(s.runtime.get({ action: 'view_recurring', month: '2026-12' }));
  assert.deepEqual([figure('income').amount, figure('commitments').amount, figure('left').amount], ['2000.00', '1400.00', '600.00']);
  assert.equal(figure('commitments').note, 'bills and debt repayments; £10 to credit card accounts is already counted as bills');
  // Both are still expected, with Confirm, like any other.
  assert.deepEqual(view.rows.map(row => row.name).sort(), ['Card', 'Loan', 'Netflix', 'Pay', 'Rent', 'Rupee card']);
  assert.equal(view.rows.find(row => row.name === 'Card').confirm.prefill.subcategory_key, 'debt-repayment');
  planned = s.ok(s.runtime.get({ action: 'view_budget', month: '2026-12' })).planned;
  assert.deepEqual([planned.income, planned.commitments, planned.cards, planned.cards_counted, planned.targets_on_cards, planned.targets, planned.amount], ['2000.00', '1400.00', '10.00', '390.00', '0.00', '0.00', '600.00']);
  assert.equal(planned.note, '£10 of repayments to credit card accounts is not a commitment here: the recurring spending on them already is. '
    + '£390 of repayments to credit card accounts is a commitment: no recurring spending on them covers it.');
  // Debts leaves every card repayment out of Monthly repayments, as Home leaves them out of Debt repaid.
  const debts = s.ok(s.runtime.get({ action: 'view_debts' }));
  assert.equal(debts.figures.find(entry => entry.key === 'monthly').amount, '200.00');
});
