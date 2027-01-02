// Task 13, server side: view_debts. One fixture, today fixed at 19 November
// 2026: what each debt owes, pays, has left and has cost, the flags, the four
// figures and the timeline. The screen adds no table: everything is derived.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime, API } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-11-19T12:00:00Z');   // a Thursday; London is on GMT
const TODAY = '2026-11-19';
const MONTH = '2026-11';

// Rates in grams of gold: ₹2,00,000 is £1,739.13.
const GBP = 68.42, INR = 7868.30;
const pounds = rupees => Number((rupees * GBP / INR).toFixed(2));
const sum = (...amounts) => Number(amounts.reduce((total, amount) => total + amount, 0).toFixed(2));

function base() {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  const sheet = runtime.ctx.ratesSheet_();
  const headers = sheet.rows[0];
  [['2026-07-01', 'GBP', GBP], ['2026-07-01', 'INR', INR]].forEach(([rate_on, currency_code, rate]) => {
    const row = { rate_on, currency_code, rate, source: 'script', id: 'x', created_at: 'x', updated_at: 'x', deleted_at: '' };
    sheet.rows.push(headers.map(h => row[h] ?? ''));
  });
  runtime.ctx.bumpDataVersion_();
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const add = fields => post({ action: 'create_account', name: 'Account', institution: '', subtype_key: 'current', currency_code: 'GBP',
    ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields }).id;
  const recur = fields => post({ action: 'create_recurring', frequency: 'monthly', day_of_month: '1', start_on: '2026-08-01', end_on: '', ...fields });
  const tx = fields => post({ action: 'create_transaction', occurred_at: '2026-11-10T12:00', ...fields });
  const view = (month = MONTH) => { const response = runtime.get({ action: 'view_debts', month }); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  return { runtime, clock, post, add, recur, tx, view };
}

// The brief's fixture. Card B and BNPL E reach their balances through a
// recorded repayment; Card D through the interest added to it.
function fixture() {
  const s = base();
  const { add, recur, tx, post, runtime } = s;
  const ids = {
    bank:   add({ name: 'Example Bank', opening_balance: '5000' }),
    rupees: add({ name: 'ICICI', subtype_key: 'savings', currency_code: 'INR', opening_balance: '500000' }),
    a:      add({ name: 'Loan A', subtype_key: 'personal-loan', opening_balance: '-1510', terms: { interest_rate: '105.9' } }),
    b:      add({ name: 'Card B', subtype_key: 'credit-card', opening_balance: '-903.14', terms: { interest_rate: '34.9', credit_limit: '500' } }),
    c:      add({ name: 'Family loan C', subtype_key: 'personal-loan', opening_balance: '-10000' }),
    d:      add({ name: 'Card D', subtype_key: 'credit-card', currency_code: 'INR', opening_balance: '-190000' }),
    e:      add({ name: 'BNPL E', subtype_key: 'bnpl', opening_balance: '-88' }),
  };
  recur({ name: 'Salary', subcategory_key: 'monthly-pay', to_account_id: ids.bank, amount: '6400', day_of_month: '24' });
  recur({ name: 'Loan A repayment', subcategory_key: 'debt-repayment', from_account_id: ids.bank, to_account_id: ids.a, amount: '191.37', day_of_month: '9', end_on: '2027-06-09' });
  recur({ name: 'Card B repayment', subcategory_key: 'debt-repayment', from_account_id: ids.bank, to_account_id: ids.b, amount: '100' });
  recur({ name: 'Card D repayment', subcategory_key: 'debt-repayment', from_account_id: ids.rupees, to_account_id: ids.d, amount: '40000', day_of_month: '5' });
  tx({ subcategory_key: 'debt-repayment', from_account_id: ids.bank, from_amount: '100', to_account_id: ids.b, to_amount: '100' });
  tx({ subcategory_key: 'debt-repayment', from_account_id: ids.bank, from_amount: '100', to_account_id: ids.e, to_amount: '100' });
  // A fee paid from the bank to the lender, and interest added to the card itself.
  const fee = tx({ subcategory_key: 'debt-fees', from_account_id: ids.bank, from_amount: '3.50', payee_name: 'Card B Bank' });
  const payee = runtime.get({ action: 'view_payees' }).data.rows.find(row => row.name === 'Card B Bank');
  post({ action: 'update_payee', id: payee.id, expected_updated_at: payee.updated_at, linked_account_id: ids.b });
  tx({ subcategory_key: 'interest-charged', from_account_id: ids.d, from_amount: '10000' });
  return { ...s, ids, fee };
}
const debt = (data, name) => data.debts.find(row => row.name === name);
const figure = (data, key) => data.figures.find(row => row.key === key);
const flags = row => row.flags.map(flag => flag.key);

test('the order is by interest rate, highest first, then the debts with no rate', () => {
  const data = fixture().view();
  assert.deepEqual(data.debts.map(row => row.name), ['Loan A', 'Card B', 'BNPL E', 'Card D', 'Family loan C']);
  assert.deepEqual(data.debts.map(row => row.rate), ['105.9', '34.9', '', '', '']);
  assert.deepEqual([debt(data, 'Loan A').rate_text, debt(data, 'Card D').rate_text], ['105.9% interest', '']);
  assert.equal(data.count, 5);
});

test('Loan A: 7 payments left from 9 December to 9 June, 1,339.59 still to pay, ending June 2027', () => {
  const row = debt(fixture().view(), 'Loan A');
  assert.deepEqual([row.owed, row.owed_text, row.monthly, row.payments_left, row.still_to_pay, row.ends_on, row.ends_text],
    ['1510.00', '£1,510.00', '191.37', '7', '1339.59', '2027-06-09', 'Jun 2027']);
  assert.equal(row.line, '£191.37 a month · 7 payments left · ends Jun 2027');
  assert.equal(row.more, 'Still to pay £1,339.59');
  assert.deepEqual([row.subtype, row.icon, row.limit], ['Personal Loan', 'doc', null]);
});

test('Card B is over its limit with −303.14 available, and its 3.50 of fees is found through the payee', () => {
  const row = debt(fixture().view(), 'Card B');
  assert.deepEqual(flags(row), ['over_limit']);
  assert.deepEqual(JSON.parse(JSON.stringify(row.limit)), { limit: '500.00', available: '-303.14', percent: '100.00', over: true, label: 'Share of the limit used', text: '£500 limit · −£303.14 available' });
  assert.deepEqual([row.owed, row.cost, row.monthly, row.payments_left, row.still_to_pay, row.ends_on], ['803.14', '3.50', '100.00', '', '', '']);
  assert.equal(row.line, '£100 a month');
  assert.equal(row.more, 'Interest and fees so far £3.50');
});

test('a card within its limit: the bar is the share used, and nothing is flagged', () => {
  const { add, view } = base();
  add({ name: 'Bank' });
  add({ name: 'Amex', subtype_key: 'credit-card', opening_balance: '-125', terms: { credit_limit: '500' } });
  const row = debt(view(), 'Amex');
  assert.deepEqual([row.limit.percent, row.limit.over, row.limit.available, row.limit.text], ['25.00', false, '375.00', '£500 limit · £375 available']);
  assert.deepEqual(flags(row), ['no_schedule']);
});

test('Card D: ₹10,000 of interest is found through the account, and it is shown in rupees', () => {
  const row = debt(fixture().view(), 'Card D');
  assert.deepEqual([row.owed, row.owed_text, row.cost, row.monthly, row.currency_code], ['200000.00', '₹2,00,000.00', '10000.00', '40000.00', 'INR']);
  assert.equal(row.line, '₹40,000 a month');
  assert.equal(row.more, 'Interest and fees so far ₹10,000');
  // It has a schedule, and nothing has ever been repaid to it.
  assert.deepEqual(flags(row), ['no_repayment_recorded']);
});

test('interest is attributed once: through the account when it left the debt, through the payee when it left the bank', () => {
  const { ids, tx, post, runtime, view, fee } = fixture();
  // Interest added to Card D and paid to a payee linked to Card B stays with Card D.
  const payee = runtime.get({ action: 'view_payees' }).data.rows.find(row => row.name === 'Card B Bank');
  tx({ subcategory_key: 'interest-charged', from_account_id: ids.d, from_amount: '500', payee_id: payee.id });
  // Spending in another category to the same payee is not a cost of the debt.
  tx({ subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '40', payee_id: payee.id });
  // A fee paid in rupees for a debt in pounds is counted in pounds at that day's rate.
  tx({ subcategory_key: 'debt-fees', from_account_id: ids.rupees, from_amount: '1150', payee_id: payee.id });
  const data = view();
  assert.deepEqual([debt(data, 'Card D').cost, debt(data, 'Card B').cost], ['10500.00', sum(3.5, pounds(1150)).toFixed(2)]);
  // A deleted one no longer counts.
  const got = runtime.get({ action: 'get_transaction', id: fee.id }).data;
  post({ action: 'delete_transaction', id: fee.id, expected_updated_at: got.updated_at });
  assert.equal(debt(view(), 'Card B').cost, pounds(1150).toFixed(2));
});

test('Family loan C has no schedule: owed only, with monthly, ends and payments left empty', () => {
  const row = debt(fixture().view(), 'Family loan C');
  assert.deepEqual(flags(row), ['no_schedule']);
  assert.deepEqual([row.owed, row.rate, row.monthly, row.ends_on, row.ends_text, row.payments_left, row.still_to_pay, row.line, row.more, row.limit],
    ['10000.00', '', '', '', '', '', '', '', '', null]);
});

test('BNPL E stands above zero: owed is negative and flagged', () => {
  const row = debt(fixture().view(), 'BNPL E');
  assert.deepEqual([row.owed, row.owed_text], ['-12.00', '−£12.00']);
  assert.deepEqual(flags(row), ['above_zero', 'no_schedule']);
  assert.deepEqual(row.flags.map(flag => [flag.label, flag.tone]), [['Above zero', 'warning'], ['No schedule', 'neutral']]);
});

test('a debt with a schedule and no repayment transaction is flagged until one is recorded', () => {
  const { ids, tx, view } = fixture();
  assert.deepEqual(flags(debt(view(), 'Loan A')), ['no_repayment_recorded']);
  assert.deepEqual(flags(debt(view(), 'Card B')), ['over_limit']);   // it has one
  tx({ subcategory_key: 'debt-repayment', from_account_id: ids.bank, from_amount: '191.37', to_account_id: ids.a, to_amount: '191.37' });
  assert.deepEqual(flags(debt(view(), 'Loan A')), []);
  // Money borrowed from it is not a repayment to it.
  tx({ subcategory_key: 'borrowing', from_account_id: ids.d, from_amount: '100', to_account_id: ids.rupees, to_amount: '100' });
  assert.deepEqual(flags(debt(view(), 'Card D')), ['no_repayment_recorded']);
});

test('the four figures: total owed with E reducing it, monthly repayments with their share of expected income, still to pay for Loan A only, and the month\u2019s cost of debt', () => {
  const data = fixture().view();
  const owed = sum(1510, 803.14, 10000, pounds(200000), -12);
  // Count once: the two card repayments (£100 and ₹40,000) are in no monthly total; the note says so.
  const monthly = 191.37, cards = sum(100, pounds(40000));
  assert.deepEqual(data.figures.map(row => [row.key, row.label]), [['owed', 'Total owed'], ['monthly', 'Monthly repayments'], ['to_pay', 'Still to pay'], ['cost', 'Cost of debt']]);
  assert.deepEqual(data.figures.map(row => row.amount), [owed.toFixed(2), monthly.toFixed(2), '1339.59', sum(3.5, pounds(10000)).toFixed(2)]);
  assert.equal(figure(data, 'owed').text, '£14,040');
  assert.equal(figure(data, 'monthly').detail, Math.round(monthly / 6400 * 100) + '% of expected income; £' + Math.round(cards) + ' to credit card accounts is not counted: what is bought on them is already Spending');
  assert.equal(figure(data, 'monthly').detail, '3% of expected income; £448 to credit card accounts is not counted: what is bought on them is already Spending');
  assert.deepEqual([figure(data, 'to_pay').note, figure(data, 'cost').note, figure(data, 'owed').note], ['debts with an end date', 'November 2026', '']);
  assert.deepEqual([data.month, data.today, data.display_currency, data.title, data.note], [MONTH, TODAY, 'GBP', 'Debts', '']);
  assert.equal(data.sub, '5 debts');   // one line of facts (0.46); the rules are behind the disclosure
  assert.equal(data.how.lines[0], 'In the order the plan pays them.');
  // What each figure means is behind its own "i" (1.17), once.
  assert.ok(figure(data, 'to_pay').info.lines[0].includes('not the settlement figure') && !data.how.lines.some(line => /Still to pay|Monthly repayments/.test(line)));
  assert.equal(figure(data, 'monthly').info.lines[1], '£448 to credit card accounts is not counted: what is bought on them is already Spending.');
});

test('cost of debt follows the chosen month; everything else is as of today', () => {
  const { view } = fixture();
  const november = view('2026-11'), october = view('2026-10');
  assert.equal(figure(october, 'cost').amount, '0.00');
  assert.equal(figure(october, 'cost').note, 'October 2026');
  for (const key of ['owed', 'monthly', 'to_pay']) assert.equal(figure(october, key).amount, figure(november, key).amount, key);
  assert.deepEqual(october.debts, november.debts);
  // A month that is not one is this month.
  assert.equal(view('nonsense').month, MONTH);
});

test('with no expected income there is no share, and with no debts a sentence', () => {
  const { add, view } = base();
  add({ name: 'Bank', opening_balance: '100' });
  const data = view();
  assert.deepEqual([data.count, data.debts.length, data.empty_text, data.empty_icon, data.timeline.show], [0, 0, 'No debts. Nothing is owed.', 'check', false]);
  assert.deepEqual(data.figures.map(row => row.amount), ['0.00', '0.00', '0.00', '0.00']);
  assert.equal(figure(data, 'monthly').note, '');
});

test('the timeline: Loan A ends June 2027, frees 191.37, and the monthly total falls by that', () => {
  const data = fixture().view();
  const monthly = 191.37;
  assert.equal(data.timeline.show, true);
  assert.equal(data.timeline.title, 'When each debt ends');
  assert.deepEqual(JSON.parse(JSON.stringify(data.timeline.rows)).map(row => ({ ...row, id: '' })), [{
    id: '', name: 'Loan A', end_month: '2027-06', end_text: 'Jun 2027', percent: '100.00', frees: '191.37', remaining: sum(monthly, -191.37).toFixed(2),
    text: 'frees £191 a month → Monthly repayments fall to £0, card repayments go on',   // the cards' own repayments have no end (0.43)
  }]);
  assert.equal(data.timeline.note, 'Bars are measured from 19 Nov 2026 to June 2027.');
});

test('the timeline steps down soonest first, is scaled to the latest end within five years, and names a later one in a note', () => {
  const { add, recur, view } = base();
  const bank = add({ name: 'Bank', opening_balance: '9000' });
  const debtWith = (name, subtype, amount, end_on) => {
    const id = add({ name, subtype_key: subtype, opening_balance: '-5000' });
    recur({ name: name + ' repayment', subcategory_key: 'debt-repayment', from_account_id: bank, to_account_id: id, amount, end_on });
  };
  debtWith('Mortgage', 'mortgage', '900', '2045-03-01');
  debtWith('Car loan', 'personal-loan', '200', '2028-11-01');
  debtWith('Sofa', 'bnpl', '50', '2027-01-01');
  const data = view();
  assert.deepEqual(data.timeline.rows.map(row => [row.name, row.end_text, row.frees, row.remaining]), [['Sofa', 'Jan 2027', '50.00', '1100.00'], ['Car loan', 'Nov 2028', '200.00', '900.00']]);
  // 19 Nov 2026 → 1 Jan 2027 is 43 days of the 713 to 1 Nov 2028.
  assert.deepEqual(data.timeline.rows.map(row => row.percent), [(43 / 713 * 100).toFixed(2), '100.00']);
  assert.equal(data.timeline.rows[1].text, 'frees £200 a month → Monthly repayments fall to £900');
  assert.equal(data.timeline.note, 'Mortgage (to 2045) runs past this chart. Bars are measured from 19 Nov 2026 to November 2028.');
  assert.equal(figure(data, 'to_pay').amount, sum(900 * 220, 200 * 24, 50 * 2).toFixed(2));
});

test('a closed liability is absent, from the cards and from every figure', () => {
  const { add, post, runtime, view } = fixture();
  const before = view();
  const id = add({ name: 'Old card', subtype_key: 'credit-card', opening_balance: '0', terms: { interest_rate: '200' } });
  assert.equal(view().debts[0].name, 'Old card');
  const row = runtime.get({ action: 'view_accounts' }).data.groups.flatMap(group => group.accounts).find(account => account.id === id);
  post({ action: 'close_account', id, updated_at: row.updated_at });
  const after = view();
  assert.equal(debt(after, 'Old card'), undefined);
  assert.deepEqual(after.debts, before.debts);
  assert.deepEqual(after.figures, before.figures);
});

test('a repayment dated today is not counted in payments left', () => {
  const { add, recur, view } = base();
  const bank = add({ name: 'Bank', opening_balance: '900' });
  const loan = add({ name: 'Loan', subtype_key: 'personal-loan', opening_balance: '-600' });
  recur({ name: 'Loan repayment', subcategory_key: 'debt-repayment', from_account_id: bank, to_account_id: loan, amount: '50', day_of_month: '19', end_on: '2027-01-19' });
  const row = debt(view(), 'Loan');
  // 19 December and 19 January; not today, 19 November.
  assert.deepEqual([row.payments_left, row.still_to_pay, row.line], ['2', '100.00', '£50 a month · 2 payments left · ends Jan 2027']);
});

test('paymentsLeft_ counts occurrences strictly after today up to end_on, and has no answer without an end', () => {
  const { ctx } = gasRuntime();
  const rule = fields => ({ frequency: 'monthly', day_of_month: 9, day_of_week: '', month_of_year: '', start_on: '2026-08-09', end_on: '2027-06-09', ...fields });
  assert.equal(ctx.paymentsLeft_(rule(), TODAY), 7);
  assert.equal(ctx.paymentsLeft_(rule({ end_on: '' }), TODAY), null);
  assert.equal(ctx.paymentsLeft_(rule({ end_on: '2026-12-08' }), TODAY), 0);
  assert.equal(ctx.paymentsLeft_(rule({ end_on: '2026-12-09' }), TODAY), 1);
  // One that has not started yet counts from its start.
  assert.equal(ctx.paymentsLeft_(rule({ start_on: '2027-03-01' }), TODAY), 4);
  assert.equal(ctx.paymentsLeft_(rule({ frequency: 'weekly', day_of_week: 4, end_on: '2026-12-03' }), TODAY), 2);   // Thursdays 26 Nov and 3 Dec
});

test('two schedules for one debt: their sum is the monthly amount, and the later end is the end', () => {
  const { add, recur, view } = base();
  const bank = add({ name: 'Bank', opening_balance: '900' });
  const loan = add({ name: 'Loan', subtype_key: 'personal-loan', opening_balance: '-600' });
  recur({ name: 'Standing order', subcategory_key: 'debt-repayment', from_account_id: bank, to_account_id: loan, amount: '50', end_on: '2027-02-01' });
  recur({ name: 'Top-up', subcategory_key: 'debt-repayment', from_account_id: bank, to_account_id: loan, amount: '20.50', day_of_month: '15', end_on: '2026-12-15' });
  let row = debt(view(), 'Loan');
  // 1 Dec, 1 Jan, 1 Feb at 50; 15 Dec at 20.50.
  assert.deepEqual([row.monthly, row.ends_on, row.payments_left, row.still_to_pay], ['70.50', '2027-02-01', '4', '170.50']);
  // One with no end: the debt has no end either.
  recur({ name: 'Extra', subcategory_key: 'debt-repayment', from_account_id: bank, to_account_id: loan, amount: '10' });
  row = debt(view(), 'Loan');
  assert.deepEqual([row.monthly, row.ends_on, row.payments_left, row.still_to_pay, row.line], ['80.50', '', '', '', '£80.50 a month across 3 schedules']);
  assert.equal(view().timeline.show, false);
});

test('stopping a schedule leaves the debt with no schedule; one that has ended or is switched off does not count', () => {
  const { runtime, post, add, recur, view } = base();
  const bank = add({ name: 'Bank', opening_balance: '900' });
  const loan = add({ name: 'Loan', subtype_key: 'personal-loan', opening_balance: '-600' });
  const made = recur({ name: 'Loan repayment', subcategory_key: 'debt-repayment', from_account_id: bank, to_account_id: loan, amount: '50' });
  assert.deepEqual([flags(debt(view(), 'Loan')), figure(view(), 'monthly').amount], [['no_repayment_recorded'], '50.00']);
  post({ action: 'stop_recurring', id: made.id, expected_updated_at: made.updated_at });
  assert.deepEqual([flags(debt(view(), 'Loan')), debt(view(), 'Loan').monthly, figure(view(), 'monthly').amount], [['no_schedule'], '', '0.00']);
  // Switched off in the sheet.
  recur({ name: 'Second', subcategory_key: 'debt-repayment', from_account_id: bank, to_account_id: loan, amount: '75' });
  assert.equal(debt(view(), 'Loan').monthly, '75.00');
  const sheet = runtime.sheets.find(tab => tab.name === 'recurring_transactions');
  sheet.rows[sheet.rows.findIndex(row => row.includes('Second'))][sheet.rows[0].indexOf('is_active')] = false;
  runtime.ctx.bumpDataVersion_();
  assert.deepEqual(flags(debt(view(), 'Loan')), ['no_schedule']);
});

test('a jointly owed debt shows the whole of it, and the total takes your share, as net worth does', () => {
  const { add, runtime, view } = base();
  add({ name: 'Bank', opening_balance: '0' });
  add({ name: 'Joint mortgage', subtype_key: 'mortgage', opening_balance: '-300000', ownership_percent: '50' });
  const data = view();
  assert.deepEqual([debt(data, 'Joint mortgage').owed, figure(data, 'owed').amount], ['300000.00', '150000.00']);
  assert.deepEqual(JSON.parse(JSON.stringify(debt(data, 'Joint mortgage').flags[0])), { key: 'joint', label: '50% yours', tone: 'info' });
  const liabilities = runtime.get({ action: 'view_accounts' }).data.groups.find(group => group.type_key === 'liability');
  assert.equal(liabilities.total, '-150000.00');
});

test('a currency with no rate is left out of the figures and named in a note, and the screen still draws', () => {
  const { runtime, add, view } = base();
  add({ name: 'Bank', opening_balance: '0' });
  add({ name: 'Card', subtype_key: 'credit-card', opening_balance: '-100' });
  add({ name: 'Rupee card', subtype_key: 'credit-card', currency_code: 'INR', opening_balance: '-25000' });
  const sheet = runtime.ctx.ratesSheet_();
  sheet.rows = sheet.rows.filter(row => !row.includes('INR'));
  runtime.ctx.bumpDataVersion_();
  const data = view();
  assert.equal(figure(data, 'owed').amount, '100.00');
  assert.match(data.note, /no exchange rate for INR/);
  assert.equal(debt(data, 'Rupee card').owed_text, '₹25,000.00');
});

test('view_debts is a GET behind sign-in that writes nothing to the sheet; the version is task 13 or later', () => {
  const { runtime, view } = fixture();
  const [major, minor] = runtime.get({ action: 'ping' }).data.version.split('.').map(Number);
  assert.ok(major > 0 || minor >= 13);
  assert.equal(runtime.post({ action: 'view_debts', month: MONTH }).error, 'unknown_action');
  assert.equal(runtime.anon.get({ action: 'view_debts', month: MONTH }).error, 'auth');
  const version = runtime.ctx.dataVersion_();
  const before = JSON.stringify(runtime.sheets.map(sheet => sheet.rows));
  const puts = runtime.cache.puts.filter(put => put.key.includes('view_debts')).length;
  view();
  assert.equal(runtime.ctx.dataVersion_(), version);
  assert.equal(JSON.stringify(runtime.sheets.map(sheet => sheet.rows)), before);
  // Since 0.47 the answer is kept until the next change (tests/cache-backend.cjs shows a change drops it).
  assert.equal(runtime.cache.puts.filter(put => put.key.includes('view_debts')).length, puts + 1);
  // The screen adds no tab of its own.
  assert.equal(runtime.sheets.some(sheet => /debt/.test(sheet.name)), false);
  const source = fs.readFileSync(path.join(API, 'debts-core.gs'), 'utf8');
  // Conversion stays in convert_, occurrences in the one function for what is still expected (0.43; task 12's occurrencesIn_ before), and no tab is reached by name.
  assert.ok(source.includes('convert_(') && source.includes('expectedDays_(') && source.includes('RECURRING_DEBT_REPAYMENT') && source.includes('balanceOf_('));
  assert.equal(/rateOn_\(|getSheetByName|getOrCreateSheet|UrlFetchApp|appendObject_|writeObject_|cachedView_/.test(source), false);
  // Nothing is logged: no amount can reach the log.
  assert.equal(/console\./.test(source), false);
});

test('Payees offers the debts a payee\u2019s interest and fees can belong to, and the row carries the one it has', () => {
  const { ids, runtime } = fixture();
  const data = runtime.get({ action: 'view_payees' }).data;
  assert.deepEqual(JSON.parse(JSON.stringify(data.debts)).map(option => option.label), ['Not set', 'BNPL E', 'Card B', 'Card D', 'Family loan C', 'Loan A']);
  assert.deepEqual([data.debts[0].value, data.debts[2].value, data.debt_label], ['', ids.b, 'Interest and fees belong to']);
  assert.ok(data.debt_hint.length > 0);
  const row = data.rows.find(entry => entry.name === 'Card B Bank');
  assert.equal(row.form.linked_account_id, ids.b);
  assert.match(row.line, /debt: Card B/);
});
