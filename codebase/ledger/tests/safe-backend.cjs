// Safe to spend (0.90, api/safe-core.gs): what the everyday accounts can spare before the next pay day.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

function world(day = '2026-12-10') {
  const clock = { now: Date.parse(day + 'T10:00:00Z') };
  const runtime = gasRuntime({ clock });
  runtime.post({ action: 'seed_lookups' });
  const post = body => { clock.now += 1000; const answer = runtime.post(body); assert.equal(answer.ok, true, JSON.stringify([body, answer])); return answer.data; };
  const account = (name, more = {}) => post({ action: 'create_account', name, institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...more }).id;
  const recurring = (name, fields) => post({ action: 'create_recurring', name, frequency: 'monthly', start_on: '2026-12-11', end_on: '', ...fields }).id;
  const ids = { bank: account('Everyday', { opening_balance: '2000' }) };
  const home = (month = day.slice(0, 7)) => runtime.get({ action: 'view_home', month }).data.safe;
  const settings = () => Object.fromEntries(runtime.get({ action: 'view_settings' }).data.settings.map(row => [row.key, row]));
  return { runtime, clock, post, account, recurring, ids, home, settings,
    pay: (more = {}) => recurring('Pay', { subcategory_key: 'monthly-pay', to_account_id: ids.bank, amount: '3000', day_of_month: '28', ...more }),
    bill: (name, amount, on, more = {}) => recurring(name, { subcategory_key: 'rent', from_account_id: ids.bank, amount, day_of_month: on, ...more }) };
}
const rows = safe => safe.rows.map(row => [row.label, row.text]);

test('what is held, less what is due before pay, and what that is a day; pay itself and what comes after it are not counted', () => {
  const w = world();
  w.pay(); w.bill('Rent', '900', '15'); w.bill('Gym', '50', '20'); w.bill('Loan', '300', '28'); w.bill('Phone', '20', '30');
  const safe = w.home();
  // 2000 - 900 - 50 = 1050 over the 18 days from the 10th to the 27th.
  assert.deepEqual([safe.amount, safe.text, safe.tone, safe.line], ['1050.00', '\u00a31,050', '', 'until pay on 28 Dec \u00b7 \u00a358 a day']);
  assert.deepEqual(rows(safe), [['In Everyday', '\u00a32,000.00'], ['Going out before pay', '\u2212\u00a3950.00']]);
  assert.equal(safe.rows[1].note, '2 payments');
  assert.equal(safe.go, 'forecast');
  assert.equal(w.home('2026-11'), null, 'it is about today, so only on this month');
});

test('below zero it says how much is missing and on which day, even when money comes in later', () => {
  const w = world();
  w.pay(); w.bill('Rent', '2034.20', '12');
  w.recurring('Refund', { subcategory_key: 'monthly-pay', to_account_id: w.ids.bank, amount: '500', day_of_month: '20' });
  const safe = w.home();
  assert.deepEqual([safe.text, safe.tone], ['\u00a30', 'neg']);
  assert.match(safe.line, /^\u00a335 short on 12 Dec, before pay on 28 Dec$/);
});

test('the lowest day decides: money that comes in after it cannot be spent before it', () => {
  const w = world();
  w.pay(); w.bill('Rent', '1500', '12');
  w.recurring('Refund', { subcategory_key: 'monthly-pay', to_account_id: w.ids.bank, amount: '800', day_of_month: '20' });
  const safe = w.home();
  assert.equal(safe.amount, '500.00');
  assert.deepEqual(rows(safe), [['In Everyday', '\u00a32,000.00'], ['Going out by 12 Dec', '\u2212\u00a31,500.00']]);
});

test('it is the forecast: the same lowest balance, for one account up to the day before pay', () => {
  const w = world();
  w.pay(); w.bill('Rent', '900', '15'); w.bill('Card', '333.33', '21');
  const line = w.runtime.get({ action: 'view_forecast', span: '30' }).data.list.rows.find(row => row.name === 'Everyday').line;
  assert.ok(line.includes('lowest \u00a3766.67 on 21 Dec'), line);
  assert.equal(w.home().text, '\u00a3766', 'rounded down, never up');
});

test('with nothing chosen: the largest income, and the account it is paid into; both can be chosen in Settings', () => {
  const w = world();
  const other = w.account('Pocket', { opening_balance: '100' }), shut = w.account('Savings', { subtype_key: 'savings', opening_balance: '9000' });
  const small = w.recurring('Side work', { subcategory_key: 'monthly-pay', to_account_id: other, amount: '200', day_of_month: '18' });
  const pay = w.pay();
  let now = w.settings();
  assert.deepEqual([now.everyday_accounts.input, now.everyday_accounts.value, now.everyday_accounts.text], ['many', w.ids.bank, 'Everyday (chosen for you)']);
  assert.deepEqual([now.pay_income.input, now.pay_income.value, now.pay_income.text, now.pay_income.options.length], ['choice', pay, 'Pay (chosen for you)', 2]);
  w.post({ action: 'update_setting', key: 'everyday_accounts', value: `${other},${w.ids.bank}` });
  w.post({ action: 'update_setting', key: 'pay_income', value: small });
  now = w.settings();
  assert.deepEqual([now.everyday_accounts.text, now.pay_income.text], ['Everyday, Pocket', 'Side work']);
  const safe = w.home();
  assert.deepEqual([safe.amount, safe.rows[0].label, safe.line.startsWith('until pay on 18 Dec')], ['2100.00', 'In 2 accounts', true]);
  for (const [key, value] of [['everyday_accounts', 'nobody'], ['everyday_accounts', `${other},x`], ['pay_income', `${small},${pay}`], ['pay_income', other]])
    assert.equal(w.runtime.post({ action: 'update_setting', key, value }).error, 'setting_invalid', key + ' ' + value);
  // One that was chosen and is gone is as if it had not been.
  w.runtime.post({ action: 'update_setting', key: 'everyday_accounts', value: '' });
  assert.equal(w.settings().everyday_accounts.text, 'Pocket (chosen for you)');
  assert.ok(shut);
});

test('with no pay it runs to the end of the month and says what to add; with no bank account there is nothing to say', () => {
  const w = world();
  w.bill('Rent', '900', '15');
  const safe = w.home();
  assert.deepEqual([safe.line.startsWith('until the end of December'), safe.hint_link.section, safe.rows[1].label], [true, 'recurring', 'Going out this month']);
  const clock = { now: Date.parse('2026-12-10T10:00:00Z') }, bare = gasRuntime({ clock });
  bare.post({ action: 'seed_lookups' });
  assert.equal(bare.get({ action: 'view_home' }).data.safe ?? null, null);
  const shown = Object.fromEntries(bare.get({ action: 'view_settings' }).data.settings.map(row => [row.key, row]));
  assert.deepEqual([shown.everyday_accounts.input, shown.pay_income.text], ['', 'No income in Recurring yet']);
});

test('a payment that is overdue counts today; one that is recorded or skipped does not count again', () => {
  const w = world('2026-12-16');
  w.pay({ start_on: '2026-12-17' });
  const rent = w.bill('Rent', '900', '15', { start_on: '2026-12-01' });
  assert.equal(w.home().amount, '1100.00');
  w.post({ action: 'skip_recurring', id: rent, date: '2026-12-15' });
  assert.equal(w.home().amount, '2000.00');
});

test('income due today or overdue and not recorded yet is not there to spend, but covers what is due after it', () => {
  const w = world('2026-12-28');
  w.pay({ start_on: '2026-12-01' });
  w.bill('Rent', '2500', '30');
  let safe = w.home();
  assert.deepEqual([safe.amount, safe.tone, safe.line.startsWith('until pay on 28 Jan')], ['2000.00', '', true]);
  assert.deepEqual(rows(safe), [['In Everyday', '\u00a32,000.00'], ['Going out today', 'nothing']]);
  w.bill('Gym', '50', '28');
  safe = w.home();
  assert.deepEqual([safe.amount, rows(safe)[1]], ['2000.00', ['Going out today', 'nothing']], 'what arrives today is more than what leaves');
  const due = world('2026-12-28');
  due.bill('Gym', '50', '28');
  assert.equal(due.home().amount, '1950.00');
});

test('the extra for debts that is still to be paid this month is set aside, as far as it fits, and never makes the month short (0.91)', () => {
  const w = world();
  w.pay(); w.bill('Rent', '900', '15');
  const loan = w.account('Loan', { subtype_key: 'personal-loan', opening_balance: '-5000' });
  w.post({ action: 'save_debt_plan', change: 'extra', value: '300' });
  assert.deepEqual([w.home().amount, rows(w.home())[2]], ['800.00', ['Extra for debts', '\u2212\u00a3300.00']]);
  // £100 of it is paid: the bank is down by that, and £200 is still to go.
  w.post({ action: 'create_transaction', subcategory_key: 'debt-repayment', from_account_id: w.ids.bank, from_amount: '100', to_account_id: loan, to_amount: '100', occurred_at: '2026-12-10T09:00' });
  assert.deepEqual([w.home().amount, rows(w.home())[2]], ['800.00', ['Extra for debts', '\u2212\u00a3200.00']]);
  w.post({ action: 'save_debt_plan', change: 'extra', value: '5000' });
  const safe = w.home();
  assert.deepEqual([safe.amount, safe.tone, safe.rows[2].text, safe.rows[2].note], ['0.00', '', '\u2212\u00a31,000.00', 'of \u00a34,900.00']);
});
