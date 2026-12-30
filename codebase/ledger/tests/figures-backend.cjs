// Version 0.23, server side: the figures review. Each test is a defect that
// was found by probing the real backend, written as the behaviour that is
// right: closed accounts stay at zero, planned surplus counts the rest of a
// target, a valued account keeps what was paid in after the valuation, typed
// numbers are read strictly, dates have bounds, a conversion uses one day's
// rates for both currencies, a confirmation is one transaction in the item's
// own subcategory, and payee names match whatever their accents.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');   // a Monday; London is on GMT
const GBP = 68.42, INR = 7868.30;

function setup({ now = NOON, rates = [['2026-07-01', 'GBP', GBP], ['2026-07-01', 'INR', INR]] } = {}) {
  const clock = { now };
  const runtime = gasRuntime({ clock });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  const sheet = runtime.ctx.ratesSheet_();
  const headers = sheet.rows[0];
  rates.forEach(([rate_on, currency_code, rate, created_at = '2026-07-01T00:00:00.000Z', id = ''], index) => {
    const row = { rate_on, currency_code, rate, source: 'script', id: id || '00000000-0000-4000-8000-' + String(index).padStart(12, '0'), created_at, updated_at: created_at, deleted_at: '' };
    sheet.rows.push(headers.map(h => row[h] ?? ''));
  });
  runtime.ctx.bumpDataVersion_();
  const post = body => { clock.now += 1000; return runtime.post(body); };
  const ok = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const refused = (body, code) => { const response = post(body); assert.deepEqual([response.ok, response.error], [false, code], JSON.stringify(response)); return response; };
  const account = fields => ok(post({ action: 'create_account', name: 'Account', institution: '', subtype_key: 'current', currency_code: 'GBP',
    ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields })).id;
  const get = params => ok(runtime.get(params));
  const spend = (from, amount, fields = {}) => ok(post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: from, from_amount: amount, occurred_at: '2026-12-10T12:00', ...fields }));
  const earn = (to, amount, fields = {}) => ok(post({ action: 'create_transaction', subcategory_key: 'monthly-pay', to_account_id: to, to_amount: amount, occurred_at: '2026-12-01T09:00', ...fields }));
  const move = (from, to, amount, fields = {}) => ok(post({ action: 'create_transaction', subcategory_key: 'move-money', from_account_id: from, from_amount: amount, to_account_id: to, to_amount: amount, occurred_at: '2026-12-05T10:00', ...fields }));
  return { runtime, clock, post, ok, refused, account, get, spend, earn, move };
}
const tab = (runtime, name) => runtime.sheets.find(sheet => sheet.name === name);
const objects = (runtime, name) => { const sheet = tab(runtime, name); if (sheet === undefined) return []; const [headers, ...rows] = sheet.rows; return rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]]))); };
const rowOf = (runtime, name, id) => objects(runtime, name).find(row => row.id === id);
const accountRow = (data, id) => data.groups.flatMap(group => group.accounts).find(row => row.id === id);
const netWorth = s => [s.get({ action: 'view_home' }).net_worth.amount, s.get({ action: 'view_accounts' }).net_worth.amount];

// ── 1. A closed account stays at zero ─────────────────────────────────────────

test('a transaction that touches a closed account can be neither deleted nor changed, so the account stays at zero and net worth stays true', () => {
  const s = setup();
  const bank = s.account({ name: 'Example Bank', opening_balance: '1000' }), savings = s.account({ name: 'Old Saver', subtype_key: 'savings' });
  const into = s.move(bank, savings, '100'), back = s.move(savings, bank, '100', { occurred_at: '2026-12-06T10:00' });
  const view = s.get({ action: 'view_accounts' });
  s.ok(s.post({ action: 'close_account', id: savings, updated_at: accountRow(view, savings).updated_at }));
  assert.deepEqual(netWorth(s), ['1000.00', '1000.00']);

  const sheet = JSON.stringify(objects(s.runtime, 'transactions'));
  const closed = s.refused({ action: 'delete_transaction', id: back.id, expected_updated_at: back.transaction.updated_at }, 'account_closed');
  assert.equal(closed.message, 'Old Saver is closed, so its transactions can no longer be changed or deleted. A closed account cannot be opened again.');
  // An edit that would take the closed account off the row, or change what it received.
  s.refused({ action: 'update_transaction', id: into.id, expected_updated_at: into.transaction.updated_at, subcategory_key: 'groceries', from_account_id: bank, from_amount: '100', occurred_at: '2026-12-05T10:00' }, 'account_closed');
  s.refused({ action: 'update_transaction', id: into.id, expected_updated_at: into.transaction.updated_at, subcategory_key: 'move-money', from_account_id: bank, from_amount: '250', to_account_id: savings, to_amount: '250', occurred_at: '2026-12-05T10:00' }, 'account_closed');
  assert.equal(JSON.stringify(objects(s.runtime, 'transactions')), sheet, 'nothing was written');
  assert.deepEqual(netWorth(s), ['1000.00', '1000.00']);
  assert.deepEqual(s.get({ action: 'check_balances' }).balances.map(row => row.balance).sort(), ['0.00', '1000.00']);

  // An open account's transaction cannot be moved onto the closed one either (the rule that was there already).
  const other = s.spend(bank, '5');
  s.refused({ action: 'update_transaction', id: other.id, expected_updated_at: other.transaction.updated_at, subcategory_key: 'move-money', from_account_id: bank, from_amount: '5', to_account_id: savings, to_amount: '5', occurred_at: '2026-12-10T12:00' }, 'account_closed');
  // And one that never touched it is edited and deleted as before.
  s.ok(s.post({ action: 'delete_transaction', id: other.id, expected_updated_at: other.transaction.updated_at }));
});

// ── 2. Planned surplus counts the rest of a target ────────────────────────────

test('planned surplus counts a recurring spend as a commitment and the rest of its subcategory\u2019s target as a target', () => {
  const s = setup();
  const bank = s.account({ name: 'Example Bank', opening_balance: '5000' });
  const recurring = fields => s.ok(s.post({ action: 'create_recurring', frequency: 'monthly', day_of_month: '5', start_on: '2026-07-24', ...fields }));
  recurring({ name: 'Pay', subcategory_key: 'monthly-pay', to_account_id: bank, amount: '3000', day_of_month: '25' });
  recurring({ name: 'Veg box', subcategory_key: 'groceries', from_account_id: bank, amount: '40' });
  s.ok(s.post({ action: 'set_budget', subcategory_key: 'groceries', amount: '200', month: '2026-12' }));
  let planned = s.get({ action: 'view_budget', month: '2026-12' }).planned;
  // 3,000 − 40 − (200 − 40): the whole 200 of groceries is planned for, not just the box.
  assert.deepEqual([planned.amount, planned.commitments, planned.targets], ['2800.00', '40.00', '160.00']);
  assert.equal(planned.line, 'Expected income £3,000 − commitments £40 − targets £160.');
  assert.equal(planned.note, 'Groceries: the recurring amount is a commitment, and only the rest of its target is counted.');

  // A commitment larger than its target takes the target to nothing, never below.
  recurring({ name: 'Big shop', subcategory_key: 'groceries', from_account_id: bank, amount: '300', day_of_month: '12' });
  planned = s.get({ action: 'view_budget', month: '2026-12' }).planned;
  assert.deepEqual([planned.amount, planned.commitments, planned.targets], ['2660.00', '340.00', '0.00']);
  // A weekly item counts every time it falls in the month: December 2026 has four Tuesdays after the 1st... five in all.
  recurring({ name: 'Coffee', subcategory_key: 'coffee-snacks', from_account_id: bank, amount: '3', frequency: 'weekly', day_of_week: '2' });
  s.ok(s.post({ action: 'set_budget', subcategory_key: 'coffee-snacks', amount: '20', month: '2026-12' }));
  planned = s.get({ action: 'view_budget', month: '2026-12' }).planned;
  assert.deepEqual([planned.commitments, planned.targets], ['355.00', '5.00']);   // 5 Tuesdays × 3 = 15 committed; 20 − 15 left
});

// ── 3 and 7. What a valued account is worth ───────────────────────────────────

test('a valued account is worth its latest valuation plus what moved on the days after it; net worth no longer drops when money is invested', () => {
  const s = setup();
  const bank = s.account({ name: 'Example Bank', opening_balance: '10000' }), shares = s.account({ name: 'ISA', subtype_key: 'stocks-shares' });
  const invest = (amount, on) => s.ok(s.post({ action: 'create_transaction', subcategory_key: 'invest', from_account_id: bank, from_amount: amount, to_account_id: shares, to_amount: amount, occurred_at: on + 'T10:00' }));
  invest('5000', '2026-12-01');
  s.ok(s.post({ action: 'create_valuation', account_id: shares, valued_on: '2026-12-05', value: '5200', note: '' }));
  assert.deepEqual(netWorth(s), ['10200.00', '10200.00']);
  // Paid in on the valuation day itself: the valuation is what it was worth at the end of that day, so it already counts it.
  invest('100', '2026-12-05');
  assert.deepEqual(netWorth(s), ['10100.00', '10100.00']);
  // Paid in afterwards: it is still there. 5,200 + 300 in the ISA, 4,600 in the bank. This used to lose £300.
  invest('300', '2026-12-08');
  assert.deepEqual(netWorth(s), ['10100.00', '10100.00']);
  let row = accountRow(s.get({ action: 'view_accounts' }), shares);
  assert.deepEqual([row.value, row.balance, row.gain, row.small_text], ['5500.00', '5400.00', '100.00', 'paid in £5,400']);
  assert.ok(row.line.includes('valued 5 Dec 2026') && row.line.includes('gain £100'), row.line);
  // Taken out afterwards comes off.
  s.ok(s.post({ action: 'create_transaction', subcategory_key: 'investment-withdrawal', from_account_id: shares, from_amount: '1000', to_account_id: bank, to_amount: '1000', occurred_at: '2026-12-12T10:00' }));
  row = accountRow(s.get({ action: 'view_accounts' }), shares);
  assert.deepEqual([row.value, row.gain], ['4500.00', '100.00']);
  assert.deepEqual(netWorth(s), ['10100.00', '10100.00']);
  // A newer valuation starts again from its own day.
  s.ok(s.post({ action: 'create_valuation', account_id: shares, valued_on: '2026-12-15', value: '4800', note: '' }));
  assert.equal(accountRow(s.get({ action: 'view_accounts' }), shares).value, '4800.00');
  assert.deepEqual(netWorth(s), ['10400.00', '10400.00']);
});

test('an investment cannot be closed while it still has a value, even when its balance is zero', () => {
  const s = setup();
  const flat = s.account({ name: 'Flat', subtype_key: 'property' });
  s.ok(s.post({ action: 'create_valuation', account_id: flat, valued_on: '2026-12-01', value: '250000', note: '' }));
  const at = () => accountRow(s.get({ action: 'view_accounts' }), flat).updated_at;
  const response = s.refused({ action: 'close_account', id: flat, updated_at: at() }, 'account_still_valued');
  assert.equal(response.message, 'Flat is still valued at £250,000.00. Add a valuation of 0 dated today before closing it.');
  assert.equal(rowOf(s.runtime, 'accounts', flat).is_active, true);
  assert.equal(s.get({ action: 'view_home' }).net_worth.amount, '250000.00');
  s.ok(s.post({ action: 'create_valuation', account_id: flat, valued_on: '2026-12-21', value: '0', note: 'sold' }));
  s.ok(s.post({ action: 'close_account', id: flat, updated_at: at() }));
  assert.equal(s.get({ action: 'view_home' }).net_worth.amount, '0.00');
});

test('once history has left the sheet, a valued account reads what moved before the cut-off from the valuation-carry report, and a new valuation cannot be dated in frozen history', () => {
  const s = setup();
  const bank = s.account({ name: 'Example Bank', opening_balance: '10000', tracking_from: '2026-06-01' }), shares = s.account({ name: 'ISA', subtype_key: 'stocks-shares', tracking_from: '2026-06-01' });
  s.ok(s.post({ action: 'create_valuation', account_id: shares, valued_on: '2026-07-31', value: '5000', note: '' }));
  s.ok(s.post({ action: 'create_transaction', subcategory_key: 'invest', from_account_id: bank, from_amount: '250', to_account_id: shares, to_amount: '250', occurred_at: '2026-10-02T10:00' }));
  // The job has pruned up to 1 September: August's 400 into the ISA is now only in its checkpoint.
  const sheet = s.runtime.ctx.checkpointsSheet_();
  [[bank, 9600], [shares, 400]].forEach(([account_id, balance], index) => {
    const row = { account_id, checkpoint_on: '2026-09-01', balance, id: '00000000-0000-4000-9000-00000000000' + index, created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z', deleted_at: '' };
    sheet.rows.push(sheet.rows[0].map(h => row[h] ?? ''));
  });
  s.runtime.ctx.bumpDataVersion_();
  const value = () => accountRow(s.get({ action: 'view_accounts' }), shares).value;
  // Without the report only what the sheet holds after the valuation is known.
  assert.equal(value(), '5250.00');
  const carry = (payload) => {
    const reports = s.runtime.ctx.reportsSheet_();
    reports.rows.length = 1;
    const row = { report_key: 'valuation-carry', period: 'all', generated_at: '2026-12-21T11:00:00.000Z', payload: JSON.stringify(payload), id: '00000000-0000-4000-a000-000000000001', created_at: 'x', updated_at: 'x', deleted_at: '' };
    reports.rows.push(reports.rows[0].map(h => row[h] ?? ''));
    s.runtime.ctx.bumpDataVersion_();
  };
  carry({ display_currency: 'GBP', cutoff: '2026-09-01', accounts: { [shares]: { valued_on: '2026-07-31', moved: '400.00' } } });
  assert.equal(value(), '5650.00');                       // 5,000 + 400 before the cut-off + 250 after it
  assert.equal(s.get({ action: 'view_home' }).net_worth.amount, '15000.00');   // 9,350 in the bank + 5,650
  // A report for another valuation is not this one's figure.
  carry({ display_currency: 'GBP', cutoff: '2026-09-01', accounts: { [shares]: { valued_on: '2026-06-30', moved: '400.00' } } });
  assert.equal(value(), '5250.00');
  // A run half done: the checkpoint has moved to 1 September, August's row is still in the sheet and
  // the report is still the one made for 1 August. The report stands for the days before ITS cut-off
  // and the sheet's rows count from that day, so nothing is lost and nothing is counted twice.
  const transactions = s.runtime.ctx.transactionsSheet_();
  const august = { occurred_at: '2026-08-15T10:00:00', timezone: 'Europe/London', subcategory_key: 'invest', from_account_id: bank, from_amount: 400, to_account_id: shares, to_amount: 400,
    id: '00000000-0000-4000-b000-000000000001', created_at: '2026-08-15T10:00:00.000Z', updated_at: '2026-08-15T10:00:00.000Z', deleted_at: '' };
  transactions.rows.push(transactions.rows[0].map(h => august[h] ?? ''));
  carry({ display_currency: 'GBP', cutoff: '2026-08-01', accounts: { [shares]: { valued_on: '2026-07-31', moved: '0.00' } } });
  assert.equal(value(), '5650.00');
  // The run finished: the row is gone and the report is for 1 September.
  transactions.rows.pop();
  carry({ display_currency: 'GBP', cutoff: '2026-09-01', accounts: { [shares]: { valued_on: '2026-07-31', moved: '400.00' } } });
  assert.equal(value(), '5650.00');
  // And if the row had not gone yet, it is not counted on top of the report.
  transactions.rows.push(transactions.rows[0].map(h => august[h] ?? ''));
  s.runtime.ctx.bumpDataVersion_();
  assert.equal(value(), '5650.00');
  transactions.rows.pop();
  s.runtime.ctx.bumpDataVersion_();

  // A new valuation before the cut-off would need movements the sheet no longer has.
  const frozen = s.refused({ action: 'create_valuation', account_id: shares, valued_on: '2026-08-15', value: '5100', note: '' }, 'valuation_frozen');
  assert.equal(frozen.message, 'A new valuation cannot be dated before 1 Sep 2026: that history has left the sheet. Enter what it is worth on a later day.');
  // The amount of one that is already there can be corrected, and one in the window is taken.
  s.ok(s.post({ action: 'create_valuation', account_id: shares, valued_on: '2026-07-31', value: '5001', note: '' }));
  s.ok(s.post({ action: 'create_valuation', account_id: shares, valued_on: '2026-09-01', value: '5700', note: '' }));
  assert.equal(value(), '5950.00');                       // valued on the cut-off itself: everything after it is in the sheet
});

// ── 4. Amounts are read strictly ──────────────────────────────────────────────

test('an amount is a well-formed number to the penny, below the ceiling: nothing is guessed, rounded or cut', () => {
  const s = setup();
  const bank = s.account({ name: 'Example Bank', opening_balance: '1000' });
  const amount = text => s.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: bank, from_amount: text, occurred_at: '2026-12-10T12:00' });
  // ('1.', '.5' and '£5' were in this list until version 0.23 made them the amounts they plainly are: see resilience-backend.)
  for (const text of ['12,50', '1,2,3', '1,00', ',5', '5,', '1,,000', '1 000', '.', '1..', '1e3', '0x10', '１２', '١٢', '--5', '+5', '5-', '1.2.3', 'NaN', 'Infinity', '5£', '££5', '5 GBP', '1,0000', '12,3456', '1,23,45']) {
    assert.equal(amount(text).error, 'amount_invalid', text);
  }
  for (const text of ['1.005', '2.675', '0.004', '19.999', '1,000.001', 1.005]) assert.equal(amount(text).error, 'amount_decimals', String(text));
  // The ceiling is ten thousand million since 0.42 (a million million before): 99,999,999,999 was once saved by a slip of the keyboard.
  for (const text of ['10000000000', '99999999999', '1000000000000', '99999999999999999999999', '1,00,00,00,00,00,000']) assert.equal(amount(text).error, 'amount_too_large', text);
  assert.equal(amount('1.005').message, 'An amount has at most two decimal places. Enter it to the penny.');
  assert.equal(amount('1000000000000').message, 'That amount is too large. Enter less than 10,000,000,000.');
  assert.equal(objects(s.runtime, 'transactions').length, 0);

  // What is well formed, in either grouping, is stored exactly.
  const good = { '5': 5, ' 5 ': 5, '5.5': 5.5, '0.01': 0.01, '1,234.56': 1234.56, '1,234,567.89': 1234567.89, '12,34,567.89': 1234567.89, '1,00,000': 100000, '9999999999.99': 9999999999.99, '007': 7 };
  for (const [text, stored] of Object.entries(good)) {
    const id = s.ok(amount(text)).id;
    assert.equal(rowOf(s.runtime, 'transactions', id).from_amount, stored, text);
  }
  assert.equal(s.ok(s.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: bank, from_amount: 12.5, occurred_at: '2026-12-10T12:00' })).transaction.from_amount, '12.50');
});

test('the same reading applies wherever money is typed: opening balances, terms, valuations, recurring amounts and targets', () => {
  const s = setup();
  const bank = s.account({ name: 'Example Bank' }), shares = s.account({ name: 'ISA', subtype_key: 'stocks-shares' });
  const opening = text => s.post({ action: 'create_account', name: 'N' + text, institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: text });
  assert.deepEqual(['12,50', '1.005', '1000000000000', '-1000000000000', '1e21'].map(text => opening(text).error), ['account_opening_invalid', 'amount_decimals', 'amount_too_large', 'amount_too_large', 'account_opening_invalid']);
  assert.equal(s.ok(s.post({ action: 'create_account', name: 'Loan', institution: '', subtype_key: 'personal-loan', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '-1,510.25' })).id.length, 36);
  const card = terms => s.post({ action: 'create_account', name: 'Card', institution: '', subtype_key: 'credit-card', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', terms });
  assert.deepEqual([card({ credit_limit: '3,00' }).error, card({ credit_limit: '3000.005' }).error, card({ credit_limit: '1000000000000' }).error], ['terms_invalid', 'amount_decimals', 'amount_too_large']);
  const valuation = text => s.post({ action: 'create_valuation', account_id: shares, valued_on: '2026-12-01', value: text, note: '' });
  assert.deepEqual(['5,2', '5.123', '1000000000000'].map(text => valuation(text).error), ['valuation_value_invalid', 'amount_decimals', 'amount_too_large']);
  const recurring = text => s.post({ action: 'create_recurring', name: 'Rent', subcategory_key: 'rent', from_account_id: bank, amount: text, frequency: 'monthly', day_of_month: '1', start_on: '2026-12-01' });
  assert.deepEqual(['9,50', '950.005', '1000000000000'].map(text => recurring(text).error), ['recurring_amount_invalid', 'amount_decimals', 'amount_too_large']);
  const target = text => s.post({ action: 'set_budget', subcategory_key: 'groceries', amount: text, month: '2026-12' });
  assert.deepEqual(['1,5', '10.005', '1000000000000'].map(text => target(text).error), ['budget_amount_invalid', 'amount_decimals', 'amount_too_large']);
  for (const name of ['account_valuations', 'recurring_transactions', 'budgets']) assert.ok(tab(s.runtime, name) === undefined || objects(s.runtime, name).length === 0, name);
  // A rate and a share keep their own scale: 24.955% interest and a 33.33 split are not money.
  assert.equal(card({ interest_rate: '24.955', credit_limit: '3,000' }).ok, true);
});

// ── 6 and 17. Debts ───────────────────────────────────────────────────────────

test('a repayment schedule that has not started is no part of the monthly repayments, though its payments are still to come', () => {
  const s = setup();
  const bank = s.account({ name: 'Example Bank', opening_balance: '5000' });
  // A loan: a card's repayment is in no monthly total (count once), started or not.
  const card = s.account({ name: 'Loan', subtype_key: 'personal-loan', opening_balance: '-1200' });
  s.ok(s.post({ action: 'create_recurring', name: 'Card plan', subcategory_key: 'debt-repayment', from_account_id: bank, to_account_id: card, amount: '100', frequency: 'monthly', day_of_month: '10', start_on: '2027-06-01', end_on: '2027-12-31' }));
  let debts = s.get({ action: 'view_debts' });
  const figure = key => debts.figures.find(row => row.key === key).amount;
  assert.deepEqual([figure('monthly'), figure('to_pay')], ['0.00', '700.00']);
  assert.deepEqual([debts.debts[0].monthly, debts.debts[0].payments_left, debts.debts[0].still_to_pay, debts.debts[0].line], ['', '7', '700.00', '7 payments left · ends Dec 2027']);
  assert.deepEqual(debts.timeline.rows.map(row => [row.name, row.frees, row.remaining]), [['Loan', '0.00', '0.00']]);
  // The same schedule seen on its first day counts.
  const later = setup({ now: Date.parse('2027-06-01T12:00:00Z') });
  const bank2 = later.account({ name: 'Example Bank', opening_balance: '5000' }), card2 = later.account({ name: 'Loan', subtype_key: 'personal-loan', opening_balance: '-1200' });
  later.ok(later.post({ action: 'create_recurring', name: 'Card plan', subcategory_key: 'debt-repayment', from_account_id: bank2, to_account_id: card2, amount: '100', frequency: 'monthly', day_of_month: '10', start_on: '2027-06-01', end_on: '2027-12-31' }));
  debts = later.get({ action: 'view_debts' });
  assert.deepEqual([figure('monthly'), debts.debts[0].monthly], ['100.00', '100.00']);
});

test('a debt with two schedules frees each at its own end on the timeline, and the steps add up to its monthly figure', () => {
  const s = setup();
  const bank = s.account({ name: 'Example Bank', opening_balance: '5000' });
  const loan = s.account({ name: 'Loan', subtype_key: 'personal-loan', opening_balance: '-5000' });
  const plan = (name, amount, day, end) => s.ok(s.post({ action: 'create_recurring', name, subcategory_key: 'debt-repayment', from_account_id: bank, to_account_id: loan, amount, frequency: 'monthly', day_of_month: day, start_on: '2026-08-01', end_on: end }));
  plan('Main', '100', '5', '2027-06-05');
  plan('Top-up', '50', '15', '2027-03-15');
  const debts = s.get({ action: 'view_debts' });
  assert.equal(debts.figures.find(row => row.key === 'monthly').amount, '150.00');
  assert.deepEqual(debts.timeline.rows.map(row => [row.name, row.end_month, row.frees, row.remaining, row.text]), [
    ['Loan', '2027-03', '50.00', '100.00', 'frees £50 a month → Monthly repayments fall to £100'],
    ['Loan', '2027-06', '100.00', '0.00', 'frees £100 a month → Monthly repayments fall to £0'],
  ]);
  assert.deepEqual([debts.debts[0].ends_on, debts.debts[0].payments_left], ['2027-06-05', '9']);
});

// ── 9 and 10. Budget ──────────────────────────────────────────────────────────

test('a category is over only when the subcategories that have targets are: spending with no target cannot put it over', () => {
  const s = setup();
  const bank = s.account({ name: 'Example Bank', opening_balance: '5000' });
  s.ok(s.post({ action: 'set_budget', subcategory_key: 'groceries', amount: '200', month: '2026-12' }));
  s.spend(bank, '150');
  s.spend(bank, '100', { subcategory_key: 'takeaway-delivery' });
  let food = s.get({ action: 'view_budget', month: '2026-12' }).groups.find(group => group.key === 'food');
  assert.deepEqual([food.spent, food.target, food.over, food.left, food.left_text, food.bar_percent], ['150.00', '200.00', false, '50.00', '£50.00 left', '75.00']);   // both halves are of the targeted subcategories (0.42)
  assert.deepEqual([food.total, food.rest_text], ['250.00', 'Another £100.00 was spent here on subcategories with no target: £250.00 in all.']);
  // With every spent subcategory targeted the words are as before.
  s.ok(s.post({ action: 'set_budget', subcategory_key: 'takeaway-delivery', amount: '60', month: '2026-12' }));
  food = s.get({ action: 'view_budget', month: '2026-12' }).groups.find(group => group.key === 'food');
  assert.deepEqual([food.spent, food.target, food.over, food.left_text], ['250.00', '260.00', false, '£10.00 left']);
  s.spend(bank, '70');
  food = s.get({ action: 'view_budget', month: '2026-12' }).groups.find(group => group.key === 'food');
  assert.deepEqual([food.over, food.left_text, food.bar_percent], [true, '£60.00 over', '100.00']);
});

test('correcting the amount of a target that already ends keeps its end: a month whose target was removed does not get one back', () => {
  const s = setup();
  const set = (amount, month) => s.ok(s.post({ action: 'set_budget', subcategory_key: 'groceries', amount, month }));
  const rows = () => objects(s.runtime, 'budgets').filter(row => row.deleted_at === '').map(row => [row.amount, row.start_month, row.end_month]);
  const target = month => { const line = s.get({ action: 'view_budget', month }).groups.flatMap(group => group.rows).find(row => row.key === 'groceries'); return line === undefined ? '' : line.target; };
  set('100', '2026-10');
  set('', '2026-11');                        // from November there is none
  assert.deepEqual(rows(), [[100, '2026-10-01', '2026-10-01']]);
  set('120', '2026-10');                     // October's amount put right
  assert.deepEqual(rows(), [[120, '2026-10-01', '2026-10-01']]);
  assert.deepEqual([target('2026-10'), target('2026-11'), target('2026-12')], ['120.00', '', '']);
  // An open-ended one stays open, and still stops before a later one.
  set('90', '2026-12');
  set('95', '2026-12');
  assert.deepEqual(rows(), [[120, '2026-10-01', '2026-10-01'], [95, '2026-12-01', '']]);
});

// ── 11. One day's rates for both currencies ───────────────────────────────────

test('an amount is converted with both currencies\u2019 rates from the same day: the latest on or before its date that has both', () => {
  // Friday has both; Monday's fetch wrote only the rupee.
  const s = setup({ rates: [['2026-12-04', 'GBP', 68], ['2026-12-04', 'INR', 7800], ['2026-12-07', 'INR', 8500], ['2026-12-09', 'GBP', 70], ['2026-12-09', 'INR', 8600]] });
  const { convert_, rateOn_ } = s.runtime.ctx;
  assert.equal(convert_(100, 'GBP', 'INR', '2026-12-04'), 100 * 7800 / 68);
  assert.equal(convert_(100, 'GBP', 'INR', '2026-12-08'), 100 * 7800 / 68, 'not 8,500 over 68: a rate from Monday is never crossed with one from Friday');
  assert.equal(convert_(100, 'INR', 'GBP', '2026-12-08'), 100 * 68 / 7800);
  assert.equal(convert_(100, 'GBP', 'INR', '2026-12-09'), 100 * 8600 / 70);
  assert.equal(convert_(100, 'GBP', 'INR', '2027-01-01'), 100 * 8600 / 70);
  assert.equal(convert_(100, 'GBP', 'GBP', '2020-01-01'), 100);
  // Gold is always 1: with gold on one side it is the other currency's own latest rate.
  assert.equal(convert_(2, 'XAU', 'INR', '2026-12-08'), 2 * 8500);
  assert.equal(convert_(8500, 'INR', 'XAU', '2026-12-08'), 1);
  assert.equal(rateOn_('INR', '2026-12-08'), 8500);
  // No day with both on or before the date: no rate.
  assert.throws(() => convert_(100, 'GBP', 'INR', '2026-12-03'), /no_rate/);
  assert.throws(() => convert_(100, 'GBP', 'USD', '2026-12-09'), /no_rate/);
});

test('two rate rows for one day and currency: the one made last is used, whatever order the tab holds them in', () => {
  const a = ['2026-12-04', 'INR', 7800, '2026-12-04T06:00:00.000Z', '00000000-0000-4000-8000-00000000000a'];
  const b = ['2026-12-04', 'INR', 7900, '2026-12-04T09:00:00.000Z', '00000000-0000-4000-8000-000000000001'];
  const c = ['2026-12-04', 'INR', 7950, '2026-12-04T09:00:00.000Z', '00000000-0000-4000-8000-000000000002'];   // the same instant: the greater id
  const gbp = ['2026-12-04', 'GBP', 68];
  for (const order of [[gbp, a, b, c], [c, b, a, gbp], [b, gbp, c, a]]) {
    const s = setup({ rates: order });
    assert.equal(s.runtime.ctx.rateOn_('INR', '2026-12-10'), 7950);
    assert.equal(s.runtime.ctx.convert_(68, 'GBP', 'INR', '2026-12-10'), 7950);
  }
});

test('when older rates leave the sheet each currency keeps the day it shares with every other, so a conversion in the window finds the same pair', () => {
  const s = setup({ rates: [['2026-08-20', 'GBP', 66], ['2026-08-20', 'INR', 7700], ['2026-08-28', 'GBP', 67], ['2026-08-28', 'INR', 7750], ['2026-08-31', 'INR', 7790], ['2026-09-03', 'GBP', 68], ['2026-09-03', 'INR', 7800]] });
  const { rateKeepFrom_, ratesSheet_, sheetToObjects, convert_ } = s.runtime.ctx;
  // The rupee's own latest before the cut-off is the 31st, but the pound has nothing that day: both keep the 28th.
  assert.deepEqual({ ...rateKeepFrom_(sheetToObjects(ratesSheet_()), '2026-09-01') }, { GBP: '2026-08-28', INR: '2026-08-28' });
  const before = convert_(100, 'GBP', 'INR', '2026-09-01');
  assert.equal(before, 100 * 7750 / 67);
  const sheet = ratesSheet_();
  const at = sheet.rows[0].indexOf('rate_on');
  sheet.rows = sheet.rows.filter((row, index) => index === 0 || row[at] >= '2026-08-28');
  s.runtime.ctx.bumpDataVersion_();
  assert.equal(convert_(100, 'GBP', 'INR', '2026-09-01'), before);
  // A currency with no other to share a day with keeps its own latest.
  assert.deepEqual({ ...rateKeepFrom_([{ rate_on: '2026-08-01', currency_code: 'GBP', rate: 60, deleted_at: '' }, { rate_on: '2026-08-10', currency_code: 'GBP', rate: 61, deleted_at: '' }], '2026-09-01') }, { GBP: '2026-08-10' });
});

// ── 13. A confirmation is one transaction, in the item's own subcategory ──────

test('a recurring occurrence is confirmed once, by a transaction in its own subcategory; moved to another subcategory it is due again', () => {
  const s = setup();
  const bank = s.account({ name: 'Example Bank', opening_balance: '5000' });
  const rent = s.ok(s.post({ action: 'create_recurring', name: 'Rent', subcategory_key: 'rent', from_account_id: bank, amount: '1000', frequency: 'monthly', day_of_month: '1', start_on: '2026-08-01' })).id;
  const confirm = fields => s.post({ action: 'create_transaction', recurring_id: rent, subcategory_key: 'rent', from_account_id: bank, from_amount: '1000', occurred_at: '2026-12-01T09:00', ...fields });
  const status = (month = '2026-12') => s.get({ action: 'view_recurring', month }).rows.find(row => row.name === 'Rent').status;
  const first = s.ok(confirm({ from_amount: '1050' }));
  assert.equal(status(), 'done');
  // A second confirmation of the same month would be paid and never shown.
  const again = confirm({ occurred_at: '2026-12-03T09:00' });
  assert.deepEqual([again.ok, again.error], [false, 'recurring_already_confirmed']);
  assert.equal(again.message, 'Rent is already confirmed for that month. Edit the transaction that confirmed it, or add this one as a transaction of its own.');
  assert.equal(objects(s.runtime, 'transactions').length, 1);
  // A confirmation in another subcategory is not a confirmation.
  const other = confirm({ subcategory_key: 'groceries', occurred_at: '2026-11-01T09:00' });
  assert.deepEqual([other.ok, other.error], [false, 'recurring_subcategory_mismatch']);
  assert.equal(other.message, 'This confirms Rent, so it keeps that category. To record something else, add it as a transaction of its own.');
  // November is confirmed separately; moving it onto December is refused, moving it within November is fine.
  const november = s.ok(confirm({ occurred_at: '2026-11-02T09:00' }));
  const moved = s.post({ action: 'update_transaction', id: november.id, expected_updated_at: november.transaction.updated_at, subcategory_key: 'rent', from_account_id: bank, from_amount: '1000', occurred_at: '2026-12-02T09:00' });
  assert.deepEqual([moved.ok, moved.error], [false, 'recurring_already_confirmed']);
  const within = s.ok(s.post({ action: 'update_transaction', id: november.id, expected_updated_at: november.transaction.updated_at, subcategory_key: 'rent', from_account_id: bank, from_amount: '990', occurred_at: '2026-11-03T09:00' }));
  assert.equal(rowOf(s.runtime, 'transactions', november.id).recurring_id, rent);
  assert.equal(status('2026-11'), 'done');
  // Edited into groceries it stops being the rent: the link goes and December's rent is due again.
  s.ok(s.post({ action: 'update_transaction', id: first.id, expected_updated_at: first.transaction.updated_at, subcategory_key: 'groceries', from_account_id: bank, from_amount: '20', occurred_at: '2026-12-01T09:00' }));
  assert.equal(rowOf(s.runtime, 'transactions', first.id).recurring_id, '');
  assert.equal(status(), 'due');
  assert.equal(within.transaction.updated_at > november.transaction.updated_at, true);
  // A weekly item is confirmed once a week.
  const coffee = s.ok(s.post({ action: 'create_recurring', name: 'Coffee', subcategory_key: 'coffee-snacks', from_account_id: bank, amount: '3', frequency: 'weekly', day_of_week: '2', start_on: '2026-12-01' })).id;
  const cup = on => s.post({ action: 'create_transaction', recurring_id: coffee, subcategory_key: 'coffee-snacks', from_account_id: bank, from_amount: '3', occurred_at: on + 'T08:00' });
  assert.deepEqual([cup('2026-12-08').ok, cup('2026-12-10').error, cup('2026-12-15').ok], [true, 'recurring_already_confirmed', true]);
  assert.ok(cup('2026-12-10').message.includes('for that week'));
});

test('stopping a recurring transaction that has not started switches it off on its first day instead of ending it before it begins', () => {
  const s = setup();
  const bank = s.account({ name: 'Example Bank', opening_balance: '5000' });
  const made = s.ok(s.post({ action: 'create_recurring', name: 'Gym', subcategory_key: 'gym', from_account_id: bank, amount: '30', frequency: 'monthly', day_of_month: '1', start_on: '2027-02-01' }));
  const row = () => rowOf(s.runtime, 'recurring_transactions', made.id);
  const stopped = s.ok(s.post({ action: 'stop_recurring', id: made.id, expected_updated_at: row().updated_at }));
  assert.deepEqual([stopped.end_on, stopped.message], ['2027-02-01', 'Gym is stopped before it started. Nothing is expected from it.']);
  assert.deepEqual([row().start_on, row().end_on, row().is_active], ['2027-02-01', '2027-02-01', false]);
  // Nothing is expected in its month, and it cannot be stopped twice.
  const february = s.get({ action: 'view_recurring', month: '2027-02' });
  assert.equal(february.rows.some(entry => entry.name === 'Gym'), false);
  assert.equal(s.get({ action: 'view_budget', month: '2027-02' }).planned.commitments, '0.00');
  s.refused({ action: 'stop_recurring', id: made.id, expected_updated_at: row().updated_at }, 'recurring_stopped');
});

// ── 14. The day's total with a long list ──────────────────────────────────────

test('when the list is cut at its cap the last day shown still says what the whole day spent', () => {
  const s = setup();
  const bank = s.account({ name: 'Example Bank', opening_balance: '5000' });
  const cap = 250;   // TRANSACTION_LIST_CAP
  const sheet = s.runtime.ctx.transactionsSheet_();
  const headers = sheet.rows[0];
  // Two days in November: the newer has cap − 3 rows, the older 10, of £1.11 each.
  const rows = [];
  for (let n = 0; n < cap - 3; n++) rows.push('2026-11-20');
  for (let n = 0; n < 10; n++) rows.push('2026-11-19');
  rows.forEach((day, n) => {
    const row = { occurred_at: day + 'T12:00:00', timezone: 'Europe/London', subcategory_key: 'groceries', from_account_id: bank, from_amount: 1.11, id: '00000000-0000-4000-b000-' + String(n).padStart(12, '0'),
      created_at: new Date(Date.parse('2026-11-21T00:00:00Z') + n).toISOString(), updated_at: '2026-11-21T00:00:00.000Z', deleted_at: '' };
    sheet.rows.push(headers.map(h => row[h] ?? ''));
  });
  s.runtime.ctx.bumpDataVersion_();
  const view = s.get({ action: 'view_transactions', month: '2026-11' });
  assert.deepEqual([view.count, view.truncated, view.days.length, view.days[1].rows.length], [cap + 7, true, 2, 3]);
  assert.equal(view.days[1].spent_text, 'spent £11.10');                 // all ten, not the three listed
  assert.equal(view.days[0].spent_text, 'spent £' + ((cap - 3) * 1.11).toFixed(2));
  assert.equal(view.totals.spending.amount, ((cap + 7) * 1.11).toFixed(2));
});

// ── 15. Payee names, and the length of free text ──────────────────────────────

test('a payee is the same payee whatever its accents, capitals, width or ligatures; another script keeps its own letters', () => {
  const { ctx } = gasRuntime();
  const same = [['Café Nero', 'Cafe Nero'], ['Cafe\u0301 Nero', 'CAFÉ NERO'], ['Straße', 'STRASSE'], ['Ｔｅｓｃｏ', 'tesco'], ['ﬁsh & chips', 'FISH and chips'.replace(' and ', ' ')], ['Åsa', 'asa'], ['İstanbul', 'istanbul'], ['Zoë\u2019s', 'zoes']];
  for (const [a, b] of same) assert.equal(ctx.normalise_(a), ctx.normalise_(b), a + ' = ' + b);
  const different = [['Tesco', 'Tesco Metro'], ['दुकान', 'दूकान'], ['राम', 'रोम'], ['7/11', '711 Ltd'], ['Αθήνα', 'Athens']];
  for (const [a, b] of different) assert.notEqual(ctx.normalise_(a), ctx.normalise_(b), a + ' ≠ ' + b);
  assert.equal(ctx.normalise_('दुकान'), 'दुकान');
  assert.deepEqual(['', ' - ', '☕', null].map(ctx.normalise_), ['', '', '', '']);
  // Normalising twice changes nothing.
  for (const text of ['Café Nero ☕', 'Straße 7', 'İstanbul', 'ǅ', 'ﬃ', 'Ω', 'K']) assert.equal(ctx.normalise_(ctx.normalise_(text)), ctx.normalise_(text), text);
});

test('typing a name with or without its accent uses the one payee, and a name that was merged away is the payee it became', () => {
  const s = setup();
  const bank = s.account({ name: 'Example Bank', opening_balance: '5000' });
  const first = s.spend(bank, '3', { payee_name: 'Café Nero' });
  const second = s.spend(bank, '4', { payee_name: 'cafe nero' });
  assert.equal(objects(s.runtime, 'payees').length, 1);
  assert.equal(rowOf(s.runtime, 'transactions', second.id).payee_id, rowOf(s.runtime, 'transactions', first.id).payee_id);

  s.spend(bank, '5', { payee_name: 'Tesco' });
  s.spend(bank, '6', { payee_name: 'Tesco Metro' });
  const payee = name => objects(s.runtime, 'payees').find(row => row.name === name);
  s.ok(s.post({ action: 'merge_payee', from_id: payee('Tesco Metro').id, into_id: payee('Tesco').id, expected_updated_at: payee('Tesco Metro').updated_at }));
  const again = s.spend(bank, '7', { payee_name: 'tesco metro' });
  assert.equal(rowOf(s.runtime, 'transactions', again.id).payee_id, payee('Tesco').id);
  assert.equal(objects(s.runtime, 'payees').filter(row => row.deleted_at === '').length, 2, 'no duplicate was made');
  // A chain of merges is followed to its end.
  s.spend(bank, '8', { payee_name: 'Tesco Extra' });
  s.ok(s.post({ action: 'merge_payee', from_id: payee('Tesco').id, into_id: payee('Tesco Extra').id, expected_updated_at: payee('Tesco').updated_at }));
  const chained = s.spend(bank, '9', { payee_name: 'TESCO METRO' });
  assert.equal(rowOf(s.runtime, 'transactions', chained.id).payee_id, payee('Tesco Extra').id);
  // A recurring transaction resolves the name the same way.
  s.ok(s.post({ action: 'create_recurring', name: 'Shop', subcategory_key: 'groceries', from_account_id: bank, amount: '50', frequency: 'monthly', day_of_month: '1', start_on: '2026-12-01', payee_name: 'Tesco' }));
  assert.equal(objects(s.runtime, 'recurring_transactions')[0].payee_id, payee('Tesco Extra').id);
});

test('free text has a length: a longer one is refused with a sentence naming the field, and nothing is cut', () => {
  const s = setup();
  const bank = s.account({ name: 'Example Bank', opening_balance: '5000' });
  const long = n => 'x'.repeat(n);
  const tx = fields => s.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: bank, from_amount: '5', occurred_at: '2026-12-10T12:00', ...fields });
  const cases = [
    [tx({ description: long(201) }), 'The description can be at most 200 characters.'],
    [tx({ area: long(81) }), 'The area can be at most 80 characters.'],
    [tx({ city: long(81) }), 'The city can be at most 80 characters.'],
    [tx({ country: long(81) }), 'The country can be at most 80 characters.'],
    [tx({ payee_name: long(81) }), 'The payee name can be at most 80 characters.'],
    [s.post({ action: 'create_account', name: long(81), institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0' }), 'The name can be at most 80 characters.'],
    [s.post({ action: 'create_account', name: 'Ok', institution: long(81), subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0' }), 'The institution can be at most 80 characters.'],
    [s.post({ action: 'create_recurring', name: long(81), subcategory_key: 'rent', from_account_id: bank, amount: '5', frequency: 'monthly', day_of_month: '1', start_on: '2026-12-01' }), 'The name can be at most 80 characters.'],
    [s.post({ action: 'create_beneficiary', beneficiary_value: long(81) }), 'The name can be at most 80 characters.'],
  ];
  for (const [response, sentence] of cases) assert.deepEqual([response.ok, response.error, response.message], [false, 'text_too_long', sentence]);
  assert.equal(objects(s.runtime, 'transactions').length, 0);
  assert.equal(tab(s.runtime, 'payees') === undefined || objects(s.runtime, 'payees').length === 0, true);
  // At the limit it is kept whole.
  const kept = s.ok(tx({ description: long(200), payee_name: long(80), area: long(80) }));
  assert.equal(rowOf(s.runtime, 'transactions', kept.id).description.length, 200);
  const payee = objects(s.runtime, 'payees')[0];
  for (const [field, limit] of [['name', 80], ['area', 80], ['city', 80], ['country', 80], ['notes', 500]]) {
    const response = s.post({ action: 'update_payee', id: payee.id, expected_updated_at: payee.updated_at, [field]: long(limit + 1) });
    assert.deepEqual([response.ok, response.error], [false, 'text_too_long'], field);
  }
  const shares = s.account({ name: 'ISA', subtype_key: 'stocks-shares' });
  assert.equal(s.post({ action: 'create_valuation', account_id: shares, valued_on: '2026-12-01', value: '5', note: long(501) }).error, 'text_too_long');
});

// ── 16. Dates have bounds ─────────────────────────────────────────────────────

test('a date before 2000 or after 2100 is a slip of the keyboard and is refused wherever a date is typed', () => {
  const s = setup();
  const bank = s.account({ name: 'Example Bank', opening_balance: '5000', tracking_from: '2000-01-01' });
  const shares = s.account({ name: 'ISA', subtype_key: 'stocks-shares', tracking_from: '2000-01-01' });
  const account = fields => s.post({ action: 'create_account', name: 'New', institution: '', subtype_key: 'personal-loan', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields });
  const sentence = 'Enter a date between 1 January 2000 and 31 December 2100.';
  const cases = [
    account({ tracking_from: '0202-01-01' }),
    account({ tracking_from: '1999-12-31' }),
    account({ name: 'Opened', opened_on: '0202-06-01' }),
    account({ name: 'Terms', terms: { end_on: '2101-01-01' } }),
    account({ name: 'Terms', terms: { end_on: '0203-01-01' } }),
    s.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: bank, from_amount: '5', occurred_at: '0202-12-05T10:00' }),
    s.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: bank, from_amount: '5', occurred_at: '1999-12-31T23:59' }),
    s.post({ action: 'create_valuation', account_id: shares, valued_on: '0202-12-01', value: '5', note: '' }),
    s.post({ action: 'create_recurring', name: 'Rent', subcategory_key: 'rent', from_account_id: bank, amount: '5', frequency: 'monthly', day_of_month: '1', start_on: '0202-12-01' }),
    s.post({ action: 'create_recurring', name: 'Rent', subcategory_key: 'rent', from_account_id: bank, amount: '5', frequency: 'monthly', day_of_month: '1', start_on: '2026-12-01', end_on: '2202-12-01' }),
    s.post({ action: 'set_budget', subcategory_key: 'groceries', amount: '5', month: '0202-12' }),
    s.post({ action: 'set_budget', subcategory_key: 'groceries', amount: '5', month: '2101-01' }),
  ];
  cases.forEach((response, index) => assert.deepEqual([response.ok, response.error, response.message], [false, 'date_out_of_range', sentence], 'case ' + index));
  assert.equal(objects(s.runtime, 'transactions').length, 0);
  assert.deepEqual(s.get({ action: 'view_months' }).months.filter(month => month.month < '2000-01'), []);
  // The bounds themselves are dates.
  assert.equal(s.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: bank, from_amount: '5', occurred_at: '2000-01-01T00:00' }).ok, true);
  assert.equal(account({ name: 'Edge', terms: { end_on: '2100-12-31' } }).ok, true);
  assert.equal(s.post({ action: 'create_recurring', name: 'Rent', subcategory_key: 'rent', from_account_id: bank, amount: '5', frequency: 'monthly', day_of_month: '1', start_on: '2026-12-01', end_on: '2100-12-31' }).ok, true);
  // An account that already carries an old tracking day (typed before the rule) can still be edited without touching it.
  const sheet = tab(s.runtime, 'accounts');
  const at = sheet.rows[0].indexOf('tracking_from'), id = sheet.rows[0].indexOf('id');
  sheet.rows.find(row => row[id] === bank)[at] = '1990-01-01T00:00:00';
  s.runtime.ctx.bumpDataVersion_();
  const row = accountRow(s.get({ action: 'view_accounts' }), bank);
  const edit = s.post({ action: 'update_account', id: bank, updated_at: row.updated_at, ...row.form, name: 'Example Bank Bank', institution: '' });
  assert.equal(edit.ok, true, JSON.stringify(edit));
});

// ── Settings typed into the sheet ─────────────────────────────────────────────

test('a home timezone typed into the sheet that is not a timezone falls back to London instead of failing every screen', () => {
  for (const typed of ['Not/AZone', 'GMT+5', 'London', '12345', 'Europe/London; DROP']) {
    const s = setup();
    const bank = s.account({ name: 'Example Bank', opening_balance: '10' });
    s.ok(s.post({ action: 'update_setting', key: 'home_timezone', value: 'Europe/Paris' }));
    const sheet = tab(s.runtime, 'settings');
    const key = sheet.rows[0].indexOf('key'), value = sheet.rows[0].indexOf('value');
    sheet.rows.find(row => row[key] === 'home_timezone')[value] = typed;
    s.runtime.ctx.bumpDataVersion_();
    assert.equal(s.runtime.ctx.todayText_(), '2026-12-21', typed);
    for (const action of ['view_home', 'view_accounts', 'view_budget', 'view_debts', 'view_recurring', 'view_transactions', 'view_settings']) assert.equal(s.runtime.get({ action }).ok, true, typed + ' ' + action);
    assert.equal(s.spend(bank, '1').id.length, 36);
    assert.ok(s.runtime.logs.some(line => line.includes('readSettings_: error=home_timezone_invalid')), typed);
  }
  // Saving one from the app is refused as before; a real one is taken and used.
  const s = setup();
  s.refused({ action: 'update_setting', key: 'home_timezone', value: 'Not/AZone' }, 'setting_invalid');
  s.ok(s.post({ action: 'update_setting', key: 'home_timezone', value: 'Asia/Kolkata' }));
  s.clock.now = Date.parse('2026-12-21T19:00:00Z');
  assert.equal(s.runtime.ctx.todayText_(), '2026-12-22');
});

test('a timezone is saved only when the script engine and Apps Script read it the same way', () => {
  const s = setup();
  const { isUsableTimezone_, isTimezone_ } = s.runtime.ctx;
  for (const zone of ['Europe/London', 'Asia/Kolkata', 'America/New_York', 'Pacific/Auckland', 'Pacific/Kiritimati', 'Asia/Kathmandu', 'UTC']) assert.equal(isUsableTimezone_(zone), true, zone);
  for (const zone of ['Not/AZone', '', 'GMT+5', null]) assert.equal(isUsableTimezone_(zone), false, String(zone));
  // Apps Script answers in GMT for a name it does not know: such a zone is not saved.
  const real = s.runtime.ctx.Utilities.formatDate;
  s.runtime.ctx.Utilities.formatDate = (date, zone, pattern) => real(date, zone === 'Asia/Kolkata' ? 'UTC' : zone, pattern);
  assert.deepEqual([isTimezone_('Asia/Kolkata'), isUsableTimezone_('Asia/Kolkata'), isUsableTimezone_('Europe/London')], [true, false, true]);
  s.refused({ action: 'update_setting', key: 'home_timezone', value: 'Asia/Kolkata' }, 'setting_invalid');
  s.runtime.ctx.Utilities.formatDate = real;
});

// ── A reset whose answer was lost ─────────────────────────────────────────────

test('a reset asked for again with the same id, after its answer was lost, says it was done and touches nothing; any other request is refused as before', () => {
  const ALLOWED = 'LEDGER_RESET_ALLOWED', CONFIRM = 'CLEAR ALL LEDGER DATA';
  const s = setup();
  const bank = s.account({ name: 'Example Bank', opening_balance: '10' });
  s.spend(bank, '1');
  const id = '6f0c2a54-3f55-4c1e-9d9c-1f6d1a1b2c3d', other = '6f0c2a54-3f55-4c1e-9d9c-1f6d1a1b2c3e';
  s.refused({ action: 'reset_data', confirm: CONFIRM, reset_id: 'not an id' }, 'request_id_invalid');
  s.refused({ action: 'reset_data', confirm: CONFIRM, reset_id: id }, 'reset_not_allowed');
  assert.equal(objects(s.runtime, 'transactions').length, 1);

  s.runtime.props.store.set(ALLOWED, 'yes');
  const done = s.ok(s.post({ action: 'reset_data', confirm: CONFIRM, reset_id: id.toUpperCase() }));
  assert.equal(done.emptied.transactions, 1);
  assert.equal(done.already_done, undefined);
  assert.equal(s.runtime.props.store.get(ALLOWED), undefined);
  assert.equal(s.runtime.props.store.get('LEDGER_LAST_RESET'), id);

  // New data since: the replay must not clear it.
  const again = s.account({ name: 'Monzo', opening_balance: '5' });
  const cells = JSON.stringify(s.runtime.sheets.map(sheet => [sheet.name, sheet.rows]));
  const replay = s.ok(s.post({ action: 'reset_data', confirm: CONFIRM, reset_id: id }));
  assert.deepEqual([replay.already_done, replay.emptied, replay.seeded], [true, {}, 0]);
  assert.equal(JSON.stringify(s.runtime.sheets.map(sheet => [sheet.name, sheet.rows])), cells);
  assert.equal(rowOf(s.runtime, 'accounts', again).name, 'Monzo');
  // Another id, no id, or the wrong words: refused, as if no reset had ever run.
  s.refused({ action: 'reset_data', confirm: CONFIRM, reset_id: other }, 'reset_not_allowed');
  s.refused({ action: 'reset_data', confirm: CONFIRM }, 'reset_not_allowed');
  s.refused({ action: 'reset_data', confirm: 'yes', reset_id: id }, 'reset_not_confirmed');
  // The next real reset takes its own id.
  s.runtime.props.store.set(ALLOWED, 'yes');
  s.ok(s.post({ action: 'reset_data', confirm: CONFIRM, reset_id: other }));
  s.refused({ action: 'reset_data', confirm: CONFIRM, reset_id: id }, 'reset_not_allowed');
  assert.equal(s.ok(s.post({ action: 'reset_data', confirm: CONFIRM, reset_id: other })).already_done, true);
});

// ── Net worth is one figure ───────────────────────────────────────────────────

test('net worth is the same figure on Home and on Accounts when shares of accounts come to half pennies', () => {
  // Half of an odd penny is not a whole number of pence. Added up unrounded, the total landed on one
  // side of a penny or the other depending on the order: Home adds the accounts as the sheet lists
  // them, Accounts adds them group by group, and the job's report adds what is owned and what is owed.
  const s = setup();
  const pennies = ['1000.01', '0.03', '2500.55', '77.77', '0.01', '333.33', '19.99', '4100.05'];
  pennies.forEach((opening, index) => s.account({ name: 'Joint ' + index, subtype_key: index % 2 === 0 ? 'current' : 'savings', ownership_percent: index % 3 === 0 ? '50' : '33.33', opening_balance: opening }));
  s.account({ name: 'Card', subtype_key: 'credit-card', ownership_percent: '50', opening_balance: '-250.25' });
  s.account({ name: 'Rupees', subtype_key: 'cash', currency_code: 'INR', ownership_percent: '50', opening_balance: '12345.67' });
  for (const display of ['GBP', 'INR']) {
    s.ok(s.post({ action: 'update_setting', key: 'display_currency', value: display }));
    const home = s.get({ action: 'view_home' }), accounts = s.get({ action: 'view_accounts' });
    const rows = accounts.groups.flatMap(group => group.accounts);
    // Each account's share is shown to the penny, and the totals are those pennies added.
    const shares = rows.reduce((sum, row) => sum + Math.round(Number(row.contribution) * 100), 0);
    const groups = accounts.groups.reduce((sum, group) => sum + Math.round(Number(group.total) * 100), 0);
    assert.equal(rows.length, 10);
    assert.deepEqual([Math.round(Number(home.net_worth.amount) * 100), Math.round(Number(accounts.net_worth.amount) * 100), groups], [shares, shares, shares], display);
  }
});
