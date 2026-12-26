// Fixes from review round 2 (0.49), server side.
//   R2-1  over a short period (days or weeks) a loan repayment and the interest it covered are counted once
//   R2-2  Settings offers the fetch while a transaction's date has no exchange rate, not only while today's set is missing
//   R2-3  a change that moves a transaction into another month says where it went
//   R2-4  Home and Recurring say the sum to the penny when their whole-pound figures do not add up
//   R2-5  Import has the words for a file with nothing in it
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-15T12:00:00Z');

function book({ fetch, ratesOn = ['2026-10-01', '2026-12-15'] } = {}) {
  const clock = { now: NOON };
  const runtime = gasRuntime(fetch === undefined ? { clock } : { clock, globals: { UrlFetchApp: { fetch } } });
  const post = body => { clock.now += 1000; return runtime.post(body); };
  const ok = answer => { assert.equal(answer.ok, true, JSON.stringify(answer).slice(0, 300)); return answer.data; };
  ok(post({ action: 'seed_lookups' }));
  const rates = runtime.ctx.ratesSheet_();
  for (const rate_on of ratesOn) for (const [currency_code, rate] of [['GBP', 68.42], ['INR', 7868.3]]) runtime.ctx.appendObject_(rates, runtime.ctx.stampCreate_({ rate_on, currency_code, rate, source: 'script' }));
  runtime.ctx.bumpDataVersion_();
  const account = fields => ok(post({ action: 'create_account', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-10-01', opening_balance: '0', ...fields })).id;
  const add = fields => ok(post({ action: 'create_transaction', ...fields }));
  const get = params => ok(runtime.get(params));
  return { runtime, clock, post, ok, account, add, get };
}

// What the "Am I spending less than I earn?" card says of a period: income, spending and left over, as written.
const flow = (b, span) => Object.fromEntries(b.get({ action: 'view_insights', span }).cards.find(card => card.key === 'earning').legend.map(entry => [entry.key, entry.text]));

// ── R2-1 ──────────────────────────────────────────────────────────────────────

function loanBook() {
  const b = book();
  const bank = b.account({ name: 'Bank', opening_balance: '1000' });
  const loan = b.account({ name: 'Loan', subtype_key: 'personal-loan', opening_balance: '-1000' });
  return { b, bank, loan };
}

test('a repayment on one day and the loan\u2019s interest on the next: every period that holds both counts the interest once, as the month does', () => {
  const { b, bank, loan } = loanBook();
  b.add({ subcategory_key: 'debt-repayment', from_account_id: bank, to_account_id: loan, from_amount: '60', to_amount: '60', occurred_at: '2026-12-12T10:00' });
  b.add({ subcategory_key: 'interest-charged', from_account_id: loan, from_amount: '12.34', occurred_at: '2026-12-13T10:00' });
  // The month: £60 was paid, £12.34 of it covered interest that is already Spending, so £47.66 repaid the debt.
  const home = b.get({ action: 'view_home', month: '2026-12' });
  assert.deepEqual(home.tiles.map(tile => [tile.key, tile.amount]), [['income', '0.00'], ['spending', '12.34'], ['debt', '47.66'], ['invest', '0.00']]);
  assert.equal(home.left_over.amount, '-60.00');
  // Cut into days (7 days, last week) or into weeks (30 days), the same £60 left the bank: never £72.34.
  for (const span of ['7d', 'last_week', '30d', '6m']) assert.deepEqual(flow(b, span), { income: '\u00a30', spending: '\u00a312', left: '\u2212\u00a360' }, span);
  // The debt insight's Repaid is the same figure.
  for (const span of ['7d', '30d']) {
    const debt = b.get({ action: 'view_insight', view: 'debt', span });
    assert.ok(JSON.stringify(debt).includes('\u00a348'), span);
    assert.equal(JSON.stringify(debt).includes('"\u00a360"'), false, span);
  }
});

test('the pieces of a short period still add up to the period, and interest of another month is not taken off', () => {
  const { b, bank, loan } = loanBook();
  // November's interest, then December's repayment and December's interest: only December's interest is covered by it.
  b.add({ subcategory_key: 'interest-charged', from_account_id: loan, from_amount: '20', occurred_at: '2026-11-30T10:00' });
  b.add({ subcategory_key: 'debt-repayment', from_account_id: bank, to_account_id: loan, from_amount: '60', to_amount: '60', occurred_at: '2026-12-02T10:00' });
  b.add({ subcategory_key: 'interest-charged', from_account_id: loan, from_amount: '5', occurred_at: '2026-12-04T10:00' });
  // 30 days (16 Nov to 15 Dec), week by week: spending £25, repaid £60 − £5 = £55, left −£80.
  assert.deepEqual(flow(b, '30d'), { income: '\u00a30', spending: '\u00a325', left: '\u2212\u00a380' });
  // As the two months say it: November −£20, December −£60.
  assert.equal(b.get({ action: 'view_home', month: '2026-11' }).left_over.amount, '-20.00');
  assert.equal(b.get({ action: 'view_home', month: '2026-12' }).left_over.amount, '-60.00');
  const card = b.get({ action: 'view_insights', span: '30d' }).cards.find(one => one.key === 'earning');
  const table = card.tables[0];
  const total = table.rows[table.rows.length - 1];
  assert.equal(total.label, 'Total');
  assert.deepEqual(total.cells.slice(0, 3).map(cell => cell.text), ['\u00a30', '\u00a325', '\u2212\u00a380']);
});

// ── R2-2 ──────────────────────────────────────────────────────────────────────

test('Settings offers the fetch while a date with a transaction has no rate, says how many, and stops once they are covered', () => {
  const DAY = 86400;
  let down = true;
  const fetch = url => {
    if (down) throw new Error('network');
    const symbol = decodeURIComponent(url.split('/chart/')[1].split('?')[0]);
    const query = new URL(url).searchParams;
    if (!query.has('period1')) return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ chart: { result: [{ meta: { regularMarketPrice: { 'GC=F': 2650, 'GBP=X': 0.79, 'INR=X': 84.1 }[symbol] } }] } }) };
    const stamps = [], closes = [];
    for (let t = Math.ceil(Number(query.get('period1')) / DAY) * DAY; t < Number(query.get('period2')); t += DAY) { stamps.push(t + DAY / 2); closes.push({ 'GC=F': 2600, 'GBP=X': 0.8, 'INR=X': 84 }[symbol]); }
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ chart: { result: [{ meta: { exchangeTimezoneName: symbol === 'GC=F' ? 'America/New_York' : 'Europe/London' }, timestamp: stamps, indicators: { quote: [{ close: closes }] } }] } }) };
  };
  const b = book({ fetch });
  const rates = () => b.get({ action: 'view_settings' }).rates;
  // Today's set is there and every date is covered: nothing to fetch.
  assert.deepEqual([rates().has_today, rates().can_fetch, rates().fetch_label, rates().missing_text], [true, false, 'Fetch today\u2019s rates', '']);

  const rupees = b.account({ name: 'Rupees', subtype_key: 'savings', currency_code: 'INR', tracking_from: '2026-01-01', opening_balance: '50000' });
  b.add({ subcategory_key: 'groceries', from_account_id: rupees, from_amount: '500', occurred_at: '2026-03-10T10:00' });
  // Home sends the user to Settings, and Settings now has the button and the reason.
  assert.match(b.get({ action: 'view_home', month: '2026-03' }).note, /no exchange rate for INR.*Fetch today\u2019s rates in Settings\.$/);
  assert.deepEqual([rates().has_today, rates().can_fetch], [true, true]);
  assert.equal(rates().missing_text, '1 date with a transaction has no exchange rate, so those amounts are left out of the totals. Fetch today\u2019s rates looks for that one as well.');
  b.add({ subcategory_key: 'groceries', from_account_id: rupees, from_amount: '700', occurred_at: '2026-03-12T10:00' });
  assert.match(rates().missing_text, /^2 dates with transactions have no exchange rate, .* looks for those as well\.$/);

  // The source is down: the answer says so and the button stays.
  const failed = b.ok(b.post({ action: 'fetch_rates_today' }));
  assert.match(failed.message, /The exchange rates for 2 earlier dates could not be fetched/);
  assert.equal(rates().can_fetch, true);
  // It answers: the dates are covered, and there is nothing left to offer.
  down = false;
  const done = b.ok(b.post({ action: 'fetch_rates_today' }));
  assert.equal(done.rates.remaining, 0);
  assert.deepEqual([rates().can_fetch, rates().missing_text], [false, '']);
  assert.equal(b.get({ action: 'view_home', month: '2026-03' }).note, '');
});

test('with no set for today the fetch is offered as before, and a book shown in the account\u2019s own currency has nothing missing', () => {
  const b = book({ ratesOn: ['2026-10-01'] });
  const rates = b.get({ action: 'view_settings' }).rates;
  assert.deepEqual([rates.has_today, rates.can_fetch, rates.missing_text], [false, true, '']);
});

// ── R2-3 ──────────────────────────────────────────────────────────────────────

test('a transaction changed into another month says where it went; changed within its month it says nothing of it', () => {
  const b = book();
  const bank = b.account({ name: 'Bank', opening_balance: '1000' });
  const made = b.add({ subcategory_key: 'groceries', from_account_id: bank, from_amount: '10', occurred_at: '2026-12-10T10:00' });
  const change = (id, fields) => { const row = b.get({ action: 'get_transaction', id }); return b.ok(b.post({ action: 'update_transaction', id, expected_updated_at: row.updated_at ?? row.transaction?.updated_at, subcategory_key: 'groceries', from_account_id: bank, from_amount: '10', occurred_at: '2026-12-10T10:00', ...fields })); };
  const same = change(made.id, { from_amount: '11', occurred_at: '2026-12-11T10:00' });
  assert.equal(same.message, 'Changes saved. Bank is now \u00a3989.00.');
  const moved = change(made.id, { from_amount: '11', occurred_at: '2026-11-05T10:00' });
  assert.equal(moved.message, 'Changes saved. It is now in November 2026, so it has left the list of December 2026. Bank is now \u00a3989.00.');
  assert.equal(moved.month, '2026-11');
  assert.deepEqual([b.get({ action: 'view_transactions', month: '2026-12' }).count, b.get({ action: 'view_transactions', month: '2026-11' }).count], [0, 1]);
});

// ── R2-4 ──────────────────────────────────────────────────────────────────────

test('Home: figures that are one apart once each is rounded to the pound come with the sum to the penny; figures that add up come with nothing', () => {
  const b = book();
  const bank = b.account({ name: 'Bank', opening_balance: '1000' });
  b.add({ subcategory_key: 'monthly-pay', to_account_id: bank, to_amount: '100.40', occurred_at: '2026-12-01T10:00' });
  b.add({ subcategory_key: 'groceries', from_account_id: bank, from_amount: '50.50', occurred_at: '2026-12-02T10:00' });
  // On screen: £100 − £51 would be £49, and Left over says £50.
  const home = b.get({ action: 'view_home', month: '2026-12' });
  assert.deepEqual([home.tiles[0].text, home.tiles[1].text, home.left_over.text], ['\u00a3100', '\u00a351', '\u00a350']);
  assert.deepEqual(home.rounding, { show: true, note: 'Each figure above is rounded on its own, so together they can be one away from Left over. To the penny: \u00a3100.40 \u2212 \u00a350.50 \u2212 \u00a30.00 \u2212 \u00a30.00 = \u00a349.90.' });
  // November has nothing, and October's figures add up as shown.
  b.add({ subcategory_key: 'monthly-pay', to_account_id: bank, to_amount: '100.40', occurred_at: '2026-10-01T10:00' });
  b.add({ subcategory_key: 'groceries', from_account_id: bank, from_amount: '50.20', occurred_at: '2026-10-02T10:00' });
  for (const month of ['2026-10', '2026-11']) assert.deepEqual(b.get({ action: 'view_home', month }).rounding, { show: false, note: '' }, month);
  // Gold keeps two places, so it always adds up.
  b.ok(b.post({ action: 'update_setting', key: 'display_currency', value: 'XAU' }));
  assert.deepEqual(b.get({ action: 'view_home', month: '2026-12' }).rounding, { show: false, note: '' });
});

test('Recurring: the same, behind "How this is worked out"', () => {
  const b = book();
  const bank = b.account({ name: 'Bank', opening_balance: '1000' });
  const item = fields => b.ok(b.post({ action: 'create_recurring', frequency: 'monthly', day_of_month: '5', start_on: '2026-10-01', end_on: '', ...fields }));
  item({ name: 'Pay', subcategory_key: 'monthly-pay', to_account_id: bank, amount: '100.40' });
  item({ name: 'Bill', subcategory_key: 'internet', from_account_id: bank, amount: '50.50' });
  const view = b.get({ action: 'view_recurring', month: '2026-12' });
  assert.deepEqual(view.figures.map(figure => figure.text), ['\u00a3100', '\u00a351', '\u00a350']);
  assert.ok(view.how.lines.includes('Each figure is rounded on its own. To the penny: \u00a3100.40 \u2212 \u00a350.50 = \u00a349.90.'), JSON.stringify(view.how.lines));
});

// ── R2-5 ──────────────────────────────────────────────────────────────────────

test('Import sends the words for a file with nothing in it', () => {
  const b = book();
  assert.equal(b.get({ action: 'view_import' }).file_empty_text, 'That file is empty. Choose a CSV file with the column names in its first row and at least one row under it.');
});
