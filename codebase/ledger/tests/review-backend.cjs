// Version 0.48, server side: what the design review changed in the payloads.
// Gold reads as a weight; Import and Reconcile have a line of facts and keep
// their sentence behind the disclosure; Transactions' sentence about another
// currency is behind one too; Accounts has small cards beside its groups; a
// debt in another currency says what it is in the display currency.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

// Rates in grams of gold: £1 is ₹115.
const GBP = 68.42, INR = 7868.30;

function server() {
  const clock = { now: Date.parse('2026-12-15T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  runtime.post({ action: 'seed_lookups' });
  const rates = runtime.ctx.ratesSheet_();
  [['GBP', GBP], ['INR', INR]].forEach(([currency_code, rate]) => runtime.ctx.appendObject_(rates, runtime.ctx.stampCreate_({ rate_on: '2026-07-01', currency_code, rate, source: 'test' })));
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const get = (action, more = {}) => { const response = runtime.get({ action, ...more }); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const account = (name, subtype_key, more = {}) => post({ action: 'create_account', name, institution: '', subtype_key, currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-01', opening_balance: '0', ...more }).id;
  return { runtime, post, get, account };
}

test('gold is a weight: its unit follows the figure, tied to it; every currency with a sign is written as before', () => {
  const { runtime } = server();
  const money = runtime.ctx.moneyFormatter_();
  assert.equal(money(1477.714, 'XAU'), '1,477.71\u00a0g');
  assert.equal(money(-0.5, 'XAU'), '\u22120.50\u00a0g');
  // A total in gold keeps its two places, as before.
  assert.equal(money(43.85, 'XAU', 0), '43.85\u00a0g');
  assert.equal(money(0, 'XAU'), '0.00\u00a0g');
  assert.deepEqual([money(1510, 'GBP'), money(-1510, 'GBP'), money(12500000, 'INR', 0), money(5, 'ZZZ')], ['\u00a31,510.00', '\u2212\u00a31,510.00', '\u20b91,25,00,000', 'ZZZ 5.00']);
});

test('Import: under the title a line of facts, the same for every kind of file; what it does is behind the disclosure, word for word', () => {
  const s = server();
  s.account('Everyday', 'current');
  const data = s.get('view_import');
  assert.equal(data.summary, 'CSV file \u00b7 up to 1 MB \u00b7 500 rows at most');
  assert.deepEqual([data.how.label, [...data.how.lines]], ['About this', [data.intro]]);
  assert.ok(data.intro.startsWith('Bring a bank statement into one account.'));
  assert.equal(data.types.length, 5);
  for (const type of data.types) {
    assert.equal(type.summary, data.summary, type.key);
    assert.deepEqual([type.how.label, [...type.how.lines]], ['About this', [type.intro]], type.key);
    // Facts, not a sentence: no full stop, no instruction.
    assert.equal(/[.!?]|\b(Tap|Press|Choose|Bring)\b/.test(type.summary), false, type.summary);
  }
});

test('Reconcile: the line under the title says which account and in what; the sentence is behind the disclosure', () => {
  const s = server();
  const id = s.account('Everyday', 'current', { opening_balance: '100' });
  const data = s.get('view_reconcile', { account_id: id });
  assert.equal(data.summary, 'Everyday \u00b7 GBP');
  assert.deepEqual([data.how.label, [...data.how.lines]], ['About this', [data.intro]]);
  assert.ok(data.intro.includes('Everyday'));
});

test('Transactions: the sentence about another currency is behind the disclosure, and a list all in the display currency has none', () => {
  const s = server();
  const bank = s.account('Everyday', 'current', { opening_balance: '500' });
  s.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: bank, from_amount: '12.50', occurred_at: '2026-12-10T12:00' });
  let data = s.get('view_transactions', { month: '2026-12' });
  assert.deepEqual([data.converted_note, data.how.label, [...data.how.lines]], ['', 'How this is worked out', []]);
  const rupees = s.account('Rupees', 'savings', { currency_code: 'INR', opening_balance: '50000' });
  s.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: rupees, from_amount: '1250', occurred_at: '2026-12-11T12:00' });
  data = s.get('view_transactions', { month: '2026-12' });
  assert.ok(data.converted_note.startsWith('Totals are in GBP.'));
  assert.deepEqual([...data.how.lines], [data.converted_note]);
});

test('Accounts: beside the groups, what is owned by group and by currency and what is owed against it, each with its share', () => {
  const s = server();
  assert.deepEqual([...s.get('view_accounts').side], [], 'nothing owned: no card');
  s.account('Everyday', 'current', { opening_balance: '6000' });
  s.account('Fund', 'stocks-shares', { opening_balance: '3000.40' });
  let side = s.get('view_accounts').side;
  // One currency and nothing owed: one card.
  assert.deepEqual(side.map(card => card.key), ['owned']);
  assert.deepEqual(side[0].rows.map(row => [row.label, row.text, row.small, row.bar.percent, row.bar.tone]), [['Cash & Bank', '\u00a36,000.00', '67%', '66.66', 'share'], ['Investments', '\u00a33,000.40', '33%', '33.34', 'share']]);
  s.account('Rupees', 'savings', { currency_code: 'INR', opening_balance: '115000' });   // £1,000
  s.account('Card', 'credit-card', { opening_balance: '-500' });
  side = s.get('view_accounts').side;
  assert.deepEqual(side.map(card => [card.key, card.title]), [['owned', 'What you own'], ['currency', 'Held in'], ['owed', 'What you owe']]);
  assert.deepEqual(side[1].rows.map(row => [row.label, row.text, row.small]), [['GBP', '\u00a39,000.40', '90%'], ['INR', '\u00a31,000.00', '10%']]);
  assert.deepEqual(side[2].rows.map(row => [row.label, row.text, row.small, row.bar.percent]), [['Against what you own', '\u00a3500.00', '5% of it', '5.00']]);
  for (const card of side) for (const row of card.rows) {
    assert.match(row.text, /\.\d\d$/, 'an amount down a card has its pence, as Budget\u2019s side cards have');
    assert.ok(typeof row.bar.label === 'string' && row.bar.label.includes(row.label));
  }
  // The shares of a card add up to the whole.
  assert.equal(side[0].rows.reduce((sum, row) => sum + Number(row.bar.percent), 0).toFixed(0), '100');
});

test('Debts: a debt in another currency keeps its own amount and says what that is in the display currency today', () => {
  const s = server();
  s.account('Card', 'credit-card', { opening_balance: '-800' });
  s.account('Rupee card', 'credit-card', { currency_code: 'INR', opening_balance: '-200000' });
  const debts = s.get('view_debts').debts;
  const by = name => debts.find(debt => debt.name === name);
  assert.deepEqual([by('Card').owed_text, by('Card').owed_label], ['\u00a3800.00', 'owed']);
  assert.deepEqual([by('Rupee card').owed_text, by('Rupee card').owed_label], ['\u20b92,00,000.00', 'owed \u00b7 \u00a31,739 in GBP']);
});
