// Version 0.88: a recurring price that went up (Alerts), and what subscriptions
// take in a year (Recurring). Everything here is invented; "today" is Monday
// 21 December 2026.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const saved = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };

function world() {
  const clock = { now: Date.parse('2026-12-21T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  const post = body => { clock.now += 1000; return runtime.post(body); };
  saved(post({ action: 'seed_lookups' }));
  const sheet = runtime.ctx.ratesSheet_(), headers = sheet.rows[0];
  [['GBP', 80], ['INR', 8000]].forEach(([currency_code, rate]) => { const row = { rate_on: '2026-09-01', currency_code, rate, source: 'script', id: 'r' + currency_code, created_at: 'x', updated_at: 'x', deleted_at: '' }; sheet.rows.push(headers.map(h => row[h] ?? '')); });
  runtime.ctx.bumpDataVersion_();
  const account = fields => saved(post({ action: 'create_account', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-09-01', opening_balance: '5000', ...fields })).id;
  const bank = account({ name: 'Harbour Bank' }), rupee = account({ name: 'Lotus Bank', currency_code: 'INR' });
  const item = fields => saved(post({ action: 'create_recurring', frequency: 'monthly', day_of_month: '5', start_on: '2026-10-01', from_account_id: bank, subcategory_key: 'streaming', ...fields })).id;
  // Paid through Confirm: tied to its recurring transaction.
  const pay = (id, day, amount, fields = {}) => saved(post({ action: 'create_transaction', recurring_id: id, subcategory_key: 'streaming', from_account_id: bank, from_amount: amount, occurred_at: day + 'T10:00', ...fields })).id;
  const rises = () => saved(runtime.ctx.viewAttention_()).items.filter(one => one.kind === 'rise');
  const yearly = (month = '2026-12') => saved(runtime.get({ action: 'view_recurring', month })).subscriptions;
  const at = day => { clock.now = Date.parse(day + 'T12:00:00Z'); };
  return { runtime, at, post, bank, rupee, item, pay, rises, yearly };
}

test('a price that stood still and went up is named with its day and what it adds in a year, and opens its row', () => {
  const w = world();
  const id = w.item({ name: 'Filmbox', amount: '10.99' });
  w.pay(id, '2026-10-05', '10.99'); w.pay(id, '2026-11-05', '10.99');
  assert.equal(w.rises().length, 0);
  w.pay(id, '2026-12-05', '12.99');
  const [one, ...more] = w.rises();
  assert.equal(more.length, 0);
  // 12 × £2.00 = £24.00
  assert.deepEqual([one.text, one.section, one.open, one.month], ['Filmbox went up from £10.99 to £12.99 on 5 Dec 2026: £24.00 more in a year.', 'recurring', id + ':2026-12-05', '2026-12']);
  // It stays for 30 days, and no longer.
  w.at('2027-01-04');
  assert.equal(w.rises().length, 1);
  w.at('2027-01-05');
  assert.equal(w.rises().length, 0);
});

test('the next payment at the new price ends it; a fall is no rise; a payment that is deleted takes its rise with it', () => {
  const w = world();
  const id = w.item({ name: 'Filmbox', amount: '10.99' });
  w.pay(id, '2026-10-05', '10.99'); w.pay(id, '2026-11-05', '12.99');
  assert.equal(w.rises().length, 0, 'more than 30 days ago');
  w.pay(id, '2026-12-05', '12.99');
  assert.equal(w.rises().length, 0, 'the same as the one before');
  const fall = w.item({ name: 'Songs', amount: '9.00' });
  w.pay(fall, '2026-12-04', '8.00');
  assert.equal(w.rises().length, 0);
  const third = w.item({ name: 'Cloud', amount: '2.00', subcategory_key: 'apps-software' });
  const paid = w.pay(third, '2026-12-06', '3.50', { subcategory_key: 'apps-software' });
  assert.equal(w.rises()[0].text, 'Cloud went up from £2.00 to £3.50 on 6 Dec 2026: £18.00 more in a year.', 'with one payment, against the expected amount');
  const row = w.runtime.ctx.readTransactions_().find(one => String(one.id) === paid);
  saved(w.post({ action: 'delete_transaction', id: paid, expected_updated_at: w.runtime.ctx.isoText_(row.updated_at) }));
  assert.equal(w.rises().length, 0);
});

test('a bill that differs every month has no price to rise; income and a repayment are never named', () => {
  const w = world();
  const power = w.item({ name: 'Power', amount: '60', subcategory_key: 'electricity' });
  [['2026-10-05', '55'], ['2026-11-05', '71'], ['2026-12-05', '90']].forEach(([day, amount]) => w.pay(power, day, amount, { subcategory_key: 'electricity' }));
  const pay = saved(w.post({ action: 'create_recurring', name: 'Pay', subcategory_key: 'monthly-pay', to_account_id: w.bank, amount: '1000', frequency: 'monthly', day_of_month: '1', start_on: '2026-12-01' })).id;
  saved(w.post({ action: 'create_transaction', recurring_id: pay, subcategory_key: 'monthly-pay', to_account_id: w.bank, to_amount: '1200', occurred_at: '2026-12-01T10:00' }));
  assert.equal(w.rises().length, 0);
});

test('a year of subscriptions, added up by hand: what was paid last, end dates, skipped days, other currencies, and all spending beside them', () => {
  const w = world();
  assert.equal(w.yearly(), null, 'none, so no card');
  const film = w.item({ name: 'Filmbox', amount: '10.99' });
  w.pay(film, '2026-11-05', '10.99'); w.pay(film, '2026-12-05', '12.99');
  w.item({ name: 'Gym', amount: '30', subcategory_key: 'gym', end_on: '2027-03-31' });                                       // Jan, Feb, Mar
  w.item({ name: 'Cricket TV', amount: '1500', from_account_id: w.rupee, frequency: 'yearly', month_of_year: '4' });          // ₹1,500 = £15
  w.item({ name: 'Rent', amount: '700', subcategory_key: 'rent' });
  const year = w.yearly();
  assert.deepEqual(year.rows.map(row => [row.name, row.amount_text, row.line]), [
    ['Filmbox', '£155.88', 'Streaming \u00b7 12 \u00d7 £12.99 \u00b7 up from £10.99 on 5 Dec 2026'],
    ['Gym', '£90.00', 'Gym \u00b7 3 \u00d7 £30.00'],
    ['Cricket TV', '£15.00', 'Streaming \u00b7 1 \u00d7 ₹1,500.00'],
  ]);
  // 155.88 + 90 + 15 = 260.88; with 12 × 700 of rent, 8,660.88
  assert.deepEqual([year.title, year.count_text, year.text], ['Subscriptions in a year', '£261', 'January 2027 to December 2027. All recurring spending: £8,661.']);
  assert.deepEqual(w.yearly('2026-11'), year, 'the same whatever month is looked at');
});

test('the card on the page is shut with its total on it, and what the server sends is escaped', async () => {
  const { recurringReadable, recurringPage } = await import(require('node:path').join(__dirname, '..', 'app/sections/recurring.js'));
  const w = world();
  w.item({ name: 'Film <b>', amount: '10' });
  const data = saved(w.runtime.get({ action: 'view_recurring', month: '2026-12' })), options = { status: 'ok', data: saved(w.runtime.get({ action: 'get_options' })), message: '' };
  assert.equal(recurringReadable(data), true);
  assert.equal(recurringReadable({ ...data, subscriptions: { title: 'x' } }), false);
  assert.equal(recurringReadable({ ...data, subscriptions: null }), true);
  const page = extra => recurringPage({ status: 'ok', data, message: '', open: null, allOpen: false, yearOpen: false, form: null, ...extra }, options);
  assert.match(page({}), /<details class="card fold" id="recYear"><summary>Subscriptions in a year <span[^>]*>£120<\/span><\/summary>/);
  assert.match(page({ yearOpen: true }), /id="recYear" open>/);
  assert.ok(page({}).includes('Film &lt;b&gt;') && !page({}).includes('Film <b>'));
});
