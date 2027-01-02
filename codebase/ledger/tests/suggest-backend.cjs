// Version 1.6, server side: what the New transaction form suggests (view_suggestions), and what is usual with one payee.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const saved = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };

// Saturday 2 January 2027, noon.
function world() {
  const clock = { now: Date.parse('2027-01-02T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  saved(runtime.post({ action: 'seed_lookups' }));
  const sheet = runtime.ctx.ratesSheet_();
  [['GBP', 68.42], ['INR', 7868.3]].forEach(([currency_code, rate]) => {
    const row = { rate_on: '2026-09-01', currency_code, rate, source: 'script', id: 'x', created_at: 'x', updated_at: 'x', deleted_at: '' };
    sheet.rows.push(sheet.rows[0].map(h => row[h] ?? ''));
  });
  runtime.ctx.bumpDataVersion_();
  const post = body => { clock.now += 1000; return runtime.post(body); };
  const account = fields => saved(post({ action: 'create_account', name: 'Harbour Bank', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-08-01', opening_balance: '5000', ...fields })).id;
  const bank = account({}), savings = account({ name: 'Rainy Day', subtype_key: 'savings' });
  const spend = (day, subcategory_key, payee_name, from_amount, more = {}) => saved(post({ action: 'create_transaction', occurred_at: day + 'T10:00', subcategory_key, payee_name, from_account_id: bank, from_amount, ...more }));
  const item = fields => saved(post({ action: 'create_recurring', name: 'Rent', subcategory_key: 'rent', from_account_id: bank, amount: '900', frequency: 'monthly', day_of_month: '1', start_on: '2027-01-01', end_on: '', ...fields }));
  const list = () => saved(runtime.get({ action: 'view_suggestions' }));
  return { runtime, post, bank, savings, spend, item, list };
}
const titles = data => data.items.map(one => [one.title, one.sub, one.amount_text, one.why]);

test('with nothing recorded and nothing due there is nothing to suggest', () => {
  assert.deepEqual(world().list().items, []);
});

test('every one that is due is suggested, and saving what it fills in confirms it', () => {
  const w = world();
  w.item({ payee_name: 'Old Mill' });
  for (let i = 1; i <= 6; i++) w.item({ name: 'Bill ' + i, subcategory_key: 'electricity', day_of_month: '2', amount: String(10 + i), start_on: '2027-01-02' });
  w.item({ name: 'Later', subcategory_key: 'internet', day_of_month: '9' });
  const data = w.list();
  assert.equal(data.items.length, 7);
  assert.equal(data.more_label, 'Show all (7)');
  const rent = data.items[0];
  assert.deepEqual([rent.title, rent.sub, rent.amount_text, rent.why, rent.fill_text], ['Rent', 'Old Mill', '£900.00', 'Due yesterday', 'Filled from Rent, due yesterday.']);
  assert.equal(data.items[1].why, 'Due today');
  const f = rent.prefill;
  assert.equal(f.occurred_at.slice(0, 10), '2027-01-01');
  saved(w.post({ action: 'create_transaction', recurring_id: f.recurring_id, subcategory_key: f.subcategory_key, occurred_at: f.occurred_at, from_account_id: f.from_account_id, from_amount: f.amount, payee_name: f.payee_name, description: f.description }));
  assert.equal(w.list().items.some(one => one.title === 'Rent'), false, 'recorded: not suggested again');
  const row = saved(w.runtime.get({ action: 'view_recurring', month: '2027-01' })).rows.find(one => one.name === 'Rent');
  assert.equal(row.status, 'done');
});

test('a monthly pattern needs two of the last three months within three days, and three in a row may become recurring', () => {
  const w = world();
  w.spend('2026-12-04', 'gym', 'Peak Gym', '30');
  w.spend('2026-11-01', 'gym', 'Peak Gym', '30');
  assert.deepEqual(titles(w.list()), [['Gym', 'Peak Gym', '£30.00', 'Around this day each month']]);
  assert.equal(w.list().items[0].recurring, null);
  w.spend('2026-09-30', 'gym', 'Peak Gym', '30');
  const one = w.list().items[0];
  assert.deepEqual({ ...one.recurring.start }, { name: 'Peak Gym', subcategory_key: 'gym', from: w.bank, to: '', amount: '30.00', payee: 'Peak Gym', frequency: 'monthly', day_of_month: '2' });
  // Recorded already for this turn.
  w.spend('2026-12-30', 'gym', 'Peak Gym', '30');
  assert.deepEqual(w.list().items, []);
});

test('one day outside the three is no pattern', () => {
  const w = world();
  w.spend('2026-12-06', 'gym', 'Peak Gym', '30');
  w.spend('2026-11-06', 'gym', 'Peak Gym', '30');
  assert.deepEqual(w.list().items, []);
});

test('a weekly pattern needs this weekday in three of five weeks, and an amount that varies is a hint', () => {
  const w = world();
  w.spend('2026-12-26', 'groceries', 'Corner Shop', '58.20');
  w.spend('2026-12-19', 'groceries', 'Corner Shop', '61.90');
  w.spend('2026-12-13', 'groceries', 'Corner Shop', '20');   // a Sunday
  assert.equal(w.list().items[0].why, 'Often used', 'two Saturdays are no pattern; three times in sixty days is often');
  w.spend('2026-12-05', 'groceries', 'Corner Shop', '70');
  const one = w.list().items[0];
  assert.deepEqual([one.why, one.amount_text, one.hint, one.prefill.amount], ['Most Saturdays', 'about £62', 'about £62', '']);
  w.spend('2027-01-02', 'groceries', 'Corner Shop', '60');
  assert.deepEqual(w.list().items, [], 'recorded today');
});

test('a transfer and income are suggested too, and what Recurring looks after is not suggested twice', () => {
  const w = world();
  const move = day => saved(w.post({ action: 'create_transaction', occurred_at: day + 'T10:00', subcategory_key: 'move-money', from_account_id: w.bank, from_amount: '100', to_account_id: w.savings, to_amount: '100' }));
  ['2026-12-28', '2026-12-20', '2026-12-10'].forEach(move);
  ['2026-12-27', '2026-12-21', '2026-12-11'].forEach(day => w.spend(day, 'electricity', 'Bright Power', '40'));
  assert.deepEqual(titles(w.list()).map(row => row[1]), ['Harbour Bank to Rainy Day', 'Bright Power']);
  w.item({ name: 'Power', subcategory_key: 'electricity', day_of_month: '20', amount: '40' });
  assert.deepEqual(titles(w.list()).map(row => row[1]), ['Harbour Bank to Rainy Day']);
});

test('a payee that is chosen has its own list: what is usual with it', () => {
  const w = world();
  w.spend('2026-12-10', 'groceries', 'Corner Shop', '12');
  w.spend('2026-12-11', 'eating-out', 'Corner Shop', '5');
  w.spend('2026-12-11', 'eating-out', 'Blue Cafe', '5');
  const ask = name => saved(w.runtime.get({ action: 'match_payee', name })).usual;
  assert.deepEqual(ask('corner shop').items.map(one => one.prefill.subcategory_key).sort(), ['eating-out', 'groceries']);
  assert.equal(ask('Nobody yet'), null);
});

test('at most five habits beside what is due, both among the first five', () => {
  const w = world();
  for (let i = 1; i <= 7; i++) ['2026-12-27', '2026-12-21', '2026-12-11'].forEach(day => w.spend(day, 'groceries', 'Shop ' + i, '5'));
  assert.equal(w.list().items.length, 5);
  for (let i = 1; i <= 4; i++) w.item({ name: 'Bill ' + i, subcategory_key: 'electricity', amount: String(10 + i) });
  const data = w.list();
  assert.deepEqual(data.items.map(one => one.due), [true, true, true, false, false, true, false, false, false]);
});
