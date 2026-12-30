// Version 0.38, server side: the decisions that were still open, settled.
//   1. Count once, for loans: interest or a fee added to a debt itself is
//      Spending, so the repayment that covers it is not Debt repaid as well
//      (Home, Insights, Recurring, Budget's planned surplus).
//   2. Income into a part-owned account counts in full; the share is for what
//      is owned and owed (final, recorded here so it cannot drift).
//   3. A currency with no rate on or before a day: the amount is left out and
//      the screen says so. Never NaN, never blank, never a rate of 1.
//   4. Gold as the display currency keeps two places in every figure.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');
const MONTH = '2026-11';
const GBP = 68.42, INR = 7868.30;   // grams of gold; £1 is ₹115

function setup(rates = [['2026-11-01', 'GBP', GBP], ['2026-11-01', 'INR', INR]]) {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  const sheet = runtime.ctx.ratesSheet_();
  rates.forEach(([rate_on, currency_code, rate]) => {
    const row = { rate_on, currency_code, rate, source: 'script', id: 'x', created_at: 'x', updated_at: 'x', deleted_at: '' };
    sheet.rows.push(sheet.rows[0].map(h => row[h] ?? ''));
  });
  runtime.ctx.bumpDataVersion_();
  const post = body => { clock.now += 1000; return runtime.post(body); };
  const ok = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const get = params => ok(runtime.get(params));
  const account = fields => ok(post({ action: 'create_account', name: 'Account', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields })).id;
  const on = day => `${MONTH}-${day}T12:00`;
  const add = body => ok(post({ action: 'create_transaction', ...body }));
  const pay = (amount, day, to) => add({ subcategory_key: 'monthly-pay', to_account_id: to, to_amount: amount, occurred_at: on(day) });
  const spend = (from, amount, day, key = 'groceries') => add({ subcategory_key: key, from_account_id: from, from_amount: amount, occurred_at: on(day) });
  const repay = (from, to, amount, day) => add({ subcategory_key: 'debt-repayment', from_account_id: from, from_amount: amount, to_account_id: to, to_amount: amount, occurred_at: on(day) });
  const recurring = (name, key, fields, amount) => ok(post({ action: 'create_recurring', name, subcategory_key: key, ...fields, amount, frequency: 'monthly', day_of_month: '15', start_on: '2026-11-01' }));
  const home = (month = MONTH) => get({ action: 'view_home', month });
  return { runtime, clock, post, ok, get, account, pay, spend, repay, recurring, home };
}
function book() {
  const s = setup();
  const ids = {
    bank: s.account({ name: 'Example Bank', opening_balance: '5000' }),
    card: s.account({ name: 'Barclaycard', subtype_key: 'credit-card' }),
    loan: s.account({ name: 'Lendable', subtype_key: 'personal-loan', opening_balance: '-1594' }),
    home: s.account({ name: 'Mortgage', subtype_key: 'mortgage', opening_balance: '-90000' }),
  };
  return { ...s, ids };
}
const tile = (data, key) => data.tiles.find(entry => entry.key === key);
const figureOf = (view, key) => view.figures.find(entry => entry.key === key);
const pence = text => Math.round(Number(text) * 100);
const adds = data => assert.equal(pence(data.left_over.amount), pence(tile(data, 'income').amount) - pence(tile(data, 'spending').amount) - pence(tile(data, 'debt').amount) - pence(tile(data, 'invest').amount));
const COST = amount => amount + ' of the repayments paid interest and fees that were added to the debt. That is already in Spending, so it is not in Debt repaid as well.';
const NONE = { amount: '0.00', text: '£0', show: false, note: '' };

// ── 1. Loan interest is counted once ──────────────────────────────────────────

test('interest of 100 added to a loan and a repayment of 500 to it: Spending 100, Debt repaid 400, and 500 in all is taken off Left over', () => {
  const s = book();
  s.pay('3000', '01', s.ids.bank);
  s.spend(s.ids.loan, '100', '05', 'interest-charged');
  s.repay(s.ids.bank, s.ids.loan, '500', '20');
  const d = s.home();
  assert.deepEqual([tile(d, 'income').amount, tile(d, 'spending').amount, tile(d, 'debt').amount], ['3000.00', '100.00', '400.00']);
  // Only £500 left the bank: before 0.38 this read 2,400.
  assert.deepEqual([d.left_over.amount, d.left_over.text], ['2500.00', '£2,500']);
  adds(d);
  assert.deepEqual(d.cost_repaid, { amount: '100.00', text: '£100', show: true, note: COST('£100') });
  assert.deepEqual(d.bar.parts.map(part => [part.key, part.amount]), [['spending', '100.00'], ['debt', '400.00'], ['invest', '0.00'], ['left', '2500.00']]);
  assert.deepEqual(d.where.rows.map(row => [row.label, row.amount]), [['Debt repaid', '400.00'], ['Cost of debt', '100.00']]);
  // The rule moves no balance: the loan owes what it did, plus the interest, less the repayment.
  const balances = s.get({ action: 'check_balances' }).balances;
  assert.equal(Number(balances.find(row => row.account_id === s.ids.loan).balance), -1594 - 100 + 500);
  assert.equal(Number(balances.find(row => row.account_id === s.ids.bank).balance), 5000 + 3000 - 500);
});

test('interest paid from the bank is money that left the bank on its own: the repayment still counts in full', () => {
  const s = book();
  s.pay('3000', '01', s.ids.bank);
  s.spend(s.ids.bank, '100', '05', 'interest-charged');
  s.repay(s.ids.bank, s.ids.loan, '500', '20');
  const d = s.home();
  assert.deepEqual([tile(d, 'spending').amount, tile(d, 'debt').amount, d.left_over.amount], ['100.00', '500.00', '2400.00']);
  adds(d);
  assert.deepEqual(d.cost_repaid, NONE);
});

test('debt by debt, and never more than was repaid: interest on one debt is not covered by a repayment to another', () => {
  const s = book();
  s.pay('3000', '01', s.ids.bank);
  s.spend(s.ids.loan, '100', '05', 'interest-charged');
  s.spend(s.ids.loan, '15', '06', 'debt-fees');
  s.repay(s.ids.bank, s.ids.loan, '60', '20');      // less than the 115 added to it: all of it paid interest and fees
  s.repay(s.ids.bank, s.ids.home, '700', '21');     // nothing was added to the mortgage
  let d = s.home();
  assert.deepEqual([tile(d, 'spending').amount, tile(d, 'debt').amount, d.left_over.amount], ['115.00', '700.00', '2185.00']);
  adds(d);
  assert.deepEqual([d.cost_repaid.amount, d.cost_repaid.note], ['60.00', COST('£60')]);
  // Interest on the mortgage with its repayment in another month covers nothing in this one.
  s.ok(s.post({ action: 'create_transaction', subcategory_key: 'interest-charged', from_account_id: s.ids.home, from_amount: '300', occurred_at: '2026-10-28T12:00' }));
  d = s.home();
  assert.deepEqual([tile(d, 'debt').amount, d.cost_repaid.amount], ['700.00', '60.00']);
  assert.deepEqual([tile(s.home('2026-10'), 'spending').amount, tile(s.home('2026-10'), 'debt').amount, s.home('2026-10').cost_repaid.show], ['300.00', '0.00', false]);
});

test('a card is unchanged: its repayment is in no figure, so interest added to it takes nothing off anything', () => {
  const s = book();
  s.pay('3000', '01', s.ids.bank);
  s.spend(s.ids.card, '25', '05', 'interest-charged');
  s.repay(s.ids.bank, s.ids.card, '200', '20');
  s.repay(s.ids.bank, s.ids.loan, '50', '21');
  const d = s.home();
  assert.deepEqual([tile(d, 'spending').amount, tile(d, 'debt').amount, d.left_over.amount, d.cards_paid.amount], ['25.00', '50.00', '2925.00', '200.00']);
  assert.deepEqual(d.cost_repaid, NONE);
});

test('Insights has the same Left over as Home for the month, to the penny', () => {
  const s = book();
  s.pay('3000', '01', s.ids.bank);
  s.spend(s.ids.loan, '100', '05', 'interest-charged');
  s.repay(s.ids.bank, s.ids.loan, '500', '20');
  s.clock.now = Date.parse('2026-11-28T12:00:00Z');
  const insights = s.get({ action: 'view_insights' });
  const text = JSON.stringify(insights);
  assert.ok(text.includes('£2,500'), 'the month\u2019s Left over');
  assert.equal(text.includes('£2,400'), false);
  assert.equal(s.home().left_over.text, '£2,500');
});

test('Recurring and planned surplus: a recurring repayment is a commitment only for what is over the recurring interest added to that debt', () => {
  const s = book();
  const view = () => s.get({ action: 'view_recurring', month: '2026-12' });
  const shown = () => { const v = view(); return [figureOf(v, 'commitments').amount, figureOf(v, 'left').amount, figureOf(v, 'commitments').detail]; };
  s.recurring('Pay', 'monthly-pay', { to_account_id: s.ids.bank }, '2000');
  s.recurring('Rent', 'rent', { from_account_id: s.ids.bank }, '800');
  s.recurring('Loan', 'debt-repayment', { from_account_id: s.ids.bank, to_account_id: s.ids.loan }, '300');
  assert.deepEqual(shown(), ['1100.00', '900.00', 'bills and debt repayments']);
  // £40 of interest is added to the loan each month: a bill, and paid by the £300.
  s.recurring('Loan interest', 'interest-charged', { from_account_id: s.ids.loan }, '40');
  assert.deepEqual(shown(), ['1100.00', '900.00', 'bills and debt repayments; £40 of the repayments pays interest and fees already counted as bills']);
  // Interest added to a debt nothing recurring repays is a bill and nothing else.
  s.recurring('Mortgage interest', 'interest-charged', { from_account_id: s.ids.home }, '250');
  assert.deepEqual(shown()[0], '1350.00');
  // Interest paid from the bank is a second payment out of the bank.
  s.recurring('Overdraft interest', 'interest-charged', { from_account_id: s.ids.bank }, '5');
  assert.deepEqual(shown()[0], '1355.00');
  const planned = s.get({ action: 'view_budget', month: '2026-12' }).planned;
  assert.deepEqual([planned.income, planned.commitments, planned.amount], ['2000.00', '1355.00', '645.00']);
  assert.equal(planned.note, '£40 of repayments pays interest and fees already counted as a commitment.');
});

// ── 2. A part-owned account ───────────────────────────────────────────────────

test('income into and spending from a half-owned account count in full, as entered; the share is for what is owned', () => {
  const s = setup();
  const joint = s.account({ name: 'Joint', ownership_percent: '50', opening_balance: '1000' });
  s.pay('3000', '01', joint);
  s.spend(joint, '200', '02');
  const d = s.home();
  assert.deepEqual([tile(d, 'income').amount, tile(d, 'spending').amount, d.left_over.amount], ['3000.00', '200.00', '2800.00']);
  // Net worth takes half of what the account holds.
  assert.equal(d.net_worth.amount, '1900.00');
});

// ── 3. A currency with no rate on or before a day ─────────────────────────────

const VIEWS = [{ action: 'view_home', month: MONTH }, { action: 'view_transactions', month: MONTH }, { action: 'view_accounts' }, { action: 'view_budget', month: MONTH },
  { action: 'view_recurring', month: MONTH }, { action: 'view_debts', month: MONTH }, { action: 'view_insights' }, { action: 'view_payees' }, { action: 'view_goals' }, { action: 'view_attention' }];

test('a currency switched on later: a transaction dated before its first rate is left out and named, never NaN, blank or converted at 1', () => {
  // Dollars get their first rate on 20 November; pounds had one all along.
  const s = setup([['2026-11-01', 'GBP', GBP], ['2026-11-01', 'INR', INR], ['2026-11-20', 'GBP', GBP], ['2026-11-20', 'INR', INR], ['2026-11-20', 'USD', 85.525]]);
  const currencies = s.runtime.sheets.find(sheet => sheet.name === 'currencies');
  const head = currencies.rows[0];
  const usd = currencies.rows[1].slice();
  usd[head.indexOf('currency_code')] = 'USD'; usd[head.indexOf('currency_value')] = 'US Dollar'; usd[head.indexOf('symbol')] = '$'; usd[head.indexOf('id')] = 'usd-row';
  currencies.rows.push(usd);
  s.runtime.ctx.bumpDataVersion_();
  const bank = s.account({ name: 'Example Bank', opening_balance: '1000' });
  const dollars = s.account({ name: 'Chase', currency_code: 'USD', opening_balance: '0' });
  s.pay('3000', '01', bank);
  s.spend(dollars, '50', '05');    // before the first dollar rate: no rate on or before the day
  s.spend(dollars, '125', '25');   // the rate of 20 November is the latest earlier one: £100

  const d = s.home();
  assert.deepEqual([tile(d, 'spending').amount, d.left_over.amount], ['100.00', '2900.00']);
  assert.ok(d.note.startsWith('There is no exchange rate for USD on some of these dates, so those amounts are left out.'), d.note);
  const list = s.get({ action: 'view_transactions', month: MONTH });
  assert.equal(list.totals.spending.amount, '100.00');
  assert.ok(list.note.includes('USD'), list.note);

  // Every screen still answers, and none of them holds a figure that is not one.
  s.clock.now = Date.parse('2026-11-28T12:00:00Z');
  VIEWS.forEach(params => {
    const response = s.runtime.get(params);
    assert.equal(response.ok, true, params.action + ': ' + JSON.stringify(response).slice(0, 200));
    const text = JSON.stringify(response.data);
    ['NaN', 'undefined', 'Infinity', 'null%'].forEach(word => assert.equal(text.includes(word), false, params.action + ' holds ' + word));
  });
});

test('a later rate is never used for an earlier day, and with no rate at all nothing is guessed', () => {
  const s = setup();
  const { convert_, rateOn_ } = s.runtime.ctx;
  assert.throws(() => rateOn_('GBP', '2026-10-31'), /no_rate/);
  assert.throws(() => convert_(10, 'USD', 'GBP', '2026-11-05'), /no_rate/);
  assert.equal(rateOn_('GBP', '2026-12-21'), GBP);   // the latest earlier one, seven weeks on
});

// ── 4. Gold as the display currency ───────────────────────────────────────────

test('shown in gold, every figure keeps two places: a total is not rounded to a whole gram', () => {
  const s = setup();
  const bank = s.account({ name: 'Example Bank', opening_balance: '5000' });
  s.pay('3000', '01', bank);
  s.spend(bank, '30', '02');
  s.ok(s.post({ action: 'update_setting', key: 'display_currency', value: 'XAU' }));
  const d = s.home();
  // £30 is 0.44 g: before 0.38 the tile said g0.
  assert.deepEqual([tile(d, 'income').text, tile(d, 'spending').text, d.left_over.text, d.where.rows[0].text], ['43.85\u00a0g', '0.44\u00a0g', '43.41\u00a0g', '0.44\u00a0g']);
  adds(d);
  assert.equal(s.get({ action: 'view_transactions', month: MONTH }).summary, '2 transactions \u00b7 in 43.85\u00a0g \u00b7 out 0.44\u00a0g');
  // Pounds and rupees are as they were: totals without pennies.
  s.ok(s.post({ action: 'update_setting', key: 'display_currency', value: 'GBP' }));
  assert.equal(tile(s.home(), 'spending').text, '£30');
});

// ── 5. What a narrow screen folds on Transactions ─────────────────────────────

test('view_transactions says which actions a narrow screen folds: all but Select, or all but Import statement while there is nothing to tick', () => {
  const s = setup();
  const bank = s.account({ name: 'Example Bank', opening_balance: '5000' });
  let view = s.get({ action: 'view_transactions', month: MONTH });
  assert.deepEqual(view.actions.map(action => action.key), ['new', 'import', 'export', 'deleted']);
  assert.deepEqual(view.actions_menu, { label: 'More', icon: 'more', keys: ['export', 'deleted'] });
  s.spend(bank, '30', '02');
  view = s.get({ action: 'view_transactions', month: MONTH });
  assert.deepEqual(view.actions.map(action => action.key), ['new', 'import', 'export', 'select', 'deleted']);
  assert.deepEqual(view.actions_menu, { label: 'More', icon: 'more', keys: ['export', 'deleted', 'import'] });
  // Every folded key is an action that is there.
  view.actions_menu.keys.forEach(key => assert.ok(view.actions.some(action => action.key === key), key));
});

test('the version is 0.47', () => {
  assert.equal(gasRuntime().get({ action: 'ping' }).data.version, '0.69');
});
