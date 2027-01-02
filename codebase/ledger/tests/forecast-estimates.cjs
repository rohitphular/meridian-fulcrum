// What Forecast adds to the known bills (1.6, api/forecast-estimates.gs): everyday spending from the budget, the extra for
// debts, and loans that stop when they are clear. Everything is invented and added up by hand; "today" is Monday 21 December 2026.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const saved = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
const plain = value => JSON.parse(JSON.stringify(value));

function world({ rates = true, today = '2026-12-21' } = {}) {
  const clock = { now: Date.parse(today + 'T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  const post = body => { clock.now += 1000; return runtime.post(body); };
  saved(post({ action: 'seed_lookups' }));
  if (rates) {
    const sheet = runtime.ctx.ratesSheet_(), headers = sheet.rows[0];
    [['GBP', 80], ['INR', 8000]].forEach(([currency_code, rate]) => { const row = { rate_on: '2026-12-01', currency_code, rate, source: 'script', id: 'r' + currency_code, created_at: 'x', updated_at: 'x', deleted_at: '' }; sheet.rows.push(headers.map(h => row[h] ?? '')); });
    runtime.ctx.bumpDataVersion_();
  }
  const account = fields => saved(post({ action: 'create_account', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '1000', ...fields })).id;
  const ids = { bank: account({ name: 'Harbour Bank' }), saver: account({ name: 'Saver', subtype_key: 'savings', opening_balance: '200' }), card: account({ name: 'Card', subtype_key: 'credit-card', opening_balance: '-300', terms: { credit_limit: '900' } }),
    rupee: account({ name: 'Lotus Bank', currency_code: 'INR', opening_balance: '5000' }), loan: account({ name: 'Car loan', subtype_key: 'personal-loan', opening_balance: '-4000' }) };
  const item = fields => saved(post({ action: 'create_recurring', frequency: 'monthly', start_on: '2026-12-01', ...fields })).id;
  const spend = fields => post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '20', occurred_at: '2026-12-10T10:00', ...fields });
  const view = (span = '') => saved(runtime.get({ action: 'view_forecast', span }));
  const of = (data, name) => data.list.rows.find(row => row.name === name);
  const alerts = () => saved(runtime.get({ action: 'view_attention' })).items.filter(one => one.kind === 'short').map(one => one.text);
  return { runtime, clock, post, ids, item, spend, view, of, alerts };
}

const budget = (w, key, amount, month = '2026-12') => saved(w.post({ action: 'set_budget', subcategory_key: key, amount: String(amount), month }));
const plan = (w, fields) => saved(w.post({ action: 'save_debt_plan', ...fields }));
const pay = w => w.item({ name: 'Pay', subcategory_key: 'monthly-pay', to_account_id: w.ids.bank, amount: '1500', day_of_month: '28' });
const repay = (w, to, amount, fields = {}) => w.item({ name: 'Repay', subcategory_key: 'debt-repayment', from_account_id: w.ids.bank, to_account_id: to, amount: String(amount), day_of_month: '5', start_on: '2027-01-01', ...fields });
const rows = (data, title) => data.days.flatMap(day => day.rows.filter(row => row.title === title).map(row => [day.day, row.amount_text]));
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.05, `${a} is not ${b}`);

test('everyday spending: what is left of this month\u2019s targets over its last days, then each month\u2019s own; Safe to spend is not changed by it, and says so when it is less', () => {
  const w = world();
  pay(w); w.spend({});
  const safe = () => plain(saved(w.runtime.get({ action: 'view_home' })).safe);
  const before = safe();
  budget(w, 'groceries', 310);
  // 290 over the 11 days from today is 26.36 a day; January is 10 a day, for 20 days: 489.96 in all.
  const data = w.view('30');
  near(Number(w.of(data, 'Harbour Bank').amount), 1000 - 20 + 1500 - 489.96);
  assert.deepEqual([data.everyday.line, data.everyday.amount_text, data.everyday.small_text], ['about £26 a day, from your budget', '\u2212£490', 'by 20 Jan 2027']);
  assert.equal(data.days.some(day => day.rows.some(row => row.title === 'Everyday spending')), false, 'an estimate is no bill in the list');
  // Only its explanation knows of it: 290 of the 310 is for the 7 days before pay at 26.36, and there is more than that to spend.
  const after = safe();
  assert.deepEqual([after.amount, after.text, after.line, after.rows, after.hint], [before.amount, before.text, before.line, before.rows, '']);
  assert.match(after.info.lines[2], /Your budget has \u00a3185 for them until then\.$/);
  // Over the target: nothing more this month, and the next starts afresh.
  w.spend({ from_amount: '400' });
  const over = w.view('30');
  assert.deepEqual([over.everyday.line, over.everyday.amount_text], ['about £10 a day from January, from your budget', '\u2212£200']);
});

test('nothing twice: a bill goes on its day and the rest of its target over the month; a card repayment takes nothing off it', () => {
  const w = world();
  pay(w);
  const rent = w.item({ name: 'Rent', subcategory_key: 'rent', from_account_id: w.ids.bank, amount: '700', day_of_month: '2', start_on: '2027-01-01' });
  budget(w, 'rent', 700);
  // All of December's target is left for its 11 days (no rent was due yet); in January the bill is the whole of it.
  assert.equal(w.view('30').everyday.amount_text, '\u2212\u00a3700');
  saved(w.post({ action: 'set_budget', subcategory_key: 'rent', amount: '', month: '2026-12' }));
  budget(w, 'rent', 700, '2027-01');
  assert.equal(w.view('90').everyday, null);
  // 31 more than the bill is a pound a day in January, and 31 over 28 days in February.
  budget(w, 'rent', 731, '2027-01');
  assert.equal(w.view('30').everyday.amount_text, '\u2212\u00a320');
  budget(w, 'groceries', 310, '2027-01');
  assert.equal(w.view('30').everyday.line, 'about \u00a311 a day from January, from your budget');
  repay(w, w.ids.card, 155);
  assert.equal(w.view('30').everyday.line, 'about \u00a311 a day from January, from your budget', 'what is bought on a card adds to what it is owed');
  // A skipped bill does not go out, so its money is there to spend: 731 + 310 over 31 days.
  saved(w.post({ action: 'skip_recurring', id: rent, date: '2027-01-02' }));
  assert.equal(w.view('30').everyday.line, 'about \u00a334 a day from January, from your budget');
});

test('a bill that is still to go, other spending beside it, one that is paid, and one paid with a card: the rest of the target each time', () => {
  const w = world();
  pay(w);
  const bill = w.item({ name: 'Power', subcategory_key: 'electricity', from_account_id: w.ids.bank, amount: '165', day_of_month: '23' });
  budget(w, 'electricity', 220);
  const daily = () => w.view('30').everyday.line;
  // 220 − 165 = 55 over 11 days.
  assert.equal(daily(), 'about \u00a35 a day, from your budget');
  // 22 topped up: 33 over 11 days. The bill is still to come, and is not taken as covered by the 22.
  w.spend({ subcategory_key: 'electricity', from_account_id: w.ids.saver, from_amount: '22' });
  assert.equal(daily(), 'about \u00a33 a day, from your budget');
  // Paid early: the same 33 are left, and the bill is no longer to come.
  saved(w.spend({ subcategory_key: 'electricity', from_amount: '165', occurred_at: '2026-12-20T10:00', recurring_id: bill }));
  assert.equal(daily(), 'about \u00a33 a day, from your budget');
  assert.deepEqual(rows(w.view('30'), 'Power').filter(row => row[0] < '2027-01-01'), []);
  // Paid with a card it takes nothing out of the bank, and the target still has it.
  const c = world();
  pay(c);
  c.item({ name: 'Power', subcategory_key: 'electricity', from_account_id: c.ids.card, amount: '165', day_of_month: '23' });
  budget(c, 'electricity', 220);
  assert.equal(c.view('30').everyday.line, 'about \u00a35 a day, from your budget');
  // Bills over the target leave nothing, never less than nothing.
  budget(c, 'electricity', 100);
  assert.equal(c.view('30').everyday, null);
});

test('Home says when what is safe to spend is less than the budget needs, and by how much: the same as Forecast finds', () => {
  const w = world();
  pay(w);
  w.item({ name: 'Rent', subcategory_key: 'rent', from_account_id: w.ids.bank, amount: '900', day_of_month: '24' });
  budget(w, 'rent', 900); budget(w, 'groceries', 330);
  const home = () => plain(saved(w.runtime.get({ action: 'view_home' })).safe);
  // 1,000 − 900 is 100; 30 a day for the 7 days to the 27th is 210.
  assert.deepEqual([home().text, home().hint], ['\u00a3100', '\u00a3110 less than your everyday budget needs until then.']);
  assert.match(w.of(w.view('30'), 'Harbour Bank').line, /lowest \u2212\u00a3110\.00 on 27 Dec/);
  // Short already, the card says that and nothing more; with no pay known it asks for the pay.
  w.spend({ from_amount: '200', subcategory_key: 'clothing' });
  assert.deepEqual([home().tone, home().hint], ['neg', '']);
  const q = world();
  budget(q, 'groceries', 3000);
  assert.equal(plain(saved(q.runtime.get({ action: 'view_home' })).safe).hint, 'Add your pay to Recurring and this runs to your next pay day.');
});

test('a loan is paid until it is clear, the last payment what is left; one with an end date and no rate to that date; a card for the whole year', () => {
  const w = world();
  const small = saved(w.post({ action: 'create_account', name: 'Sofa', institution: '', subtype_key: 'personal-loan', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '-250' })).id;
  repay(w, small, 100, { name: 'Sofa' });
  repay(w, w.ids.card, 60, { name: 'Card' });
  repay(w, w.ids.loan, 2500, { name: 'Car', end_on: '2027-03-31' });
  const data = w.view('365');
  assert.deepEqual(rows(data, 'Sofa'), [['2027-01-05', '\u2212£100.00'], ['2027-02-05', '\u2212£100.00'], ['2027-03-05', '\u2212£50.00']]);
  assert.equal(rows(data, 'Card').length, 12);
  assert.deepEqual(rows(data, 'Car').map(row => row[0]), ['2027-01-05', '2027-02-05', '2027-03-05'], 'what it still costs is not known, so its end date is kept to');
});

test('a loan with a rate grows between its payments', () => {
  const w = world();
  const dear = saved(w.post({ action: 'create_account', name: 'Dear', institution: '', subtype_key: 'personal-loan', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '-200', terms: { interest_rate: '36.5' } })).id;
  repay(w, dear, 100, { name: 'Dear' });
  // 0.1% a day: 15 days make 203.00, 31 more on 103.00 make 106.19, and 28 on 6.19 make 6.36.
  const paid = rows(w.view('120'), 'Dear');
  assert.deepEqual(paid.map(row => row[0]), ['2027-01-05', '2027-02-05', '2027-03-05']);
  near(Number(paid[2][1].replace(/[^\d.]/g, '')), 6.36);
});

test('the extra goes on its own day, until the debts of the plan are clear, and makes them clear sooner', () => {
  const w = world();
  pay(w);
  plan(w, { change: 'out', id: w.ids.loan, value: true });
  plan(w, { change: 'extra', value: '200', day: '29' });
  // Card owes 300: 200 on 29 December, the last 100 on 29 January.
  assert.deepEqual(rows(w.view('90'), 'Extra for debts'), [['2026-12-29', '\u2212£200.00'], ['2027-01-29', '\u2212£100.00']]);
  // Paid already this month: only what is left of it.
  w.post({ action: 'create_transaction', subcategory_key: 'debt-repayment', from_account_id: w.ids.bank, from_amount: '150', to_account_id: w.ids.card, to_amount: '150', occurred_at: '2026-12-20T09:00' });
  assert.deepEqual(rows(w.view('90'), 'Extra for debts'), [['2026-12-29', '\u2212£50.00'], ['2027-01-29', '\u2212£100.00']]);
});

test('its day has been and the extra has not: it counts today; the next is on the 15th, the day when none is chosen', () => {
  const w = world({ today: '2026-12-30' });
  pay(w);
  plan(w, { change: 'extra', value: '200' });
  assert.deepEqual(rows(w.view('30'), 'Extra for debts').map(row => row[0]), ['2026-12-30', '2027-01-15']);
  // A month too short for the day: its last one.
  plan(w, { change: 'extra', value: '200', day: '31' });
  assert.deepEqual(rows(w.view('90'), 'Extra for debts').map(row => row[0]), ['2026-12-31', '2027-01-31', '2027-02-28']);
});

test('two everyday accounts: a day is taken from the one with more to spare, so neither is short while the other has enough', () => {
  const w = world();
  saved(w.post({ action: 'update_setting', key: 'everyday_accounts', value: w.ids.bank + ',' + w.ids.saver }));
  w.item({ name: 'Rent', subcategory_key: 'rent', from_account_id: w.ids.bank, amount: '990', day_of_month: '2', start_on: '2027-01-01' });
  budget(w, 'groceries', 110);
  // 110 over 11 days and 20 days of January: about 181; the bank can spare 10 of it and the saver has 200.
  const data = w.view('30');
  assert.deepEqual([data.warnings, w.alerts()], [[], []]);
  near(Number(w.of(data, 'Harbour Bank').amount) + Number(w.of(data, 'Saver').amount), 1200 - 990 - 110 - 20 * 110 / 31);
});

test('whatever the period the warnings are those of Alerts, thirty days ahead', () => {
  const w = world();
  w.item({ name: 'Rent', subcategory_key: 'rent', from_account_id: w.ids.bank, amount: '400', day_of_month: '2', start_on: '2027-01-01' });
  const year = w.view('365');
  // 400 a month from 1,000: below zero on 2 March, which is in the list and no warning yet.
  assert.equal(w.of(year, 'Harbour Bank').tone, 'neg');
  assert.deepEqual([year.warnings, w.alerts()], [[], []]);
  budget(w, 'groceries', 1100);
  const alerts = w.alerts().sort();
  for (const span of ['30', '60', '180', '365']) assert.deepEqual(plain(w.view(span).warnings).sort(), alerts, span);
  assert.ok(alerts.length > 0);
});

test('Debts says what is spare from the day of the extra to the pay after it and warns when the extra is more than that (1.5)', () => {
  const w = world();
  const debts = extra => saved(w.runtime.get({ action: 'view_debts', ...(extra === undefined ? {} : { extra }) })).plan;
  assert.equal(debts().extra.spare, '', 'with no pay there is no day to look to');
  pay(w);
  w.item({ name: 'Rent', subcategory_key: 'rent', from_account_id: w.ids.bank, amount: '1900', day_of_month: '2', start_on: '2027-01-01' });
  budget(w, 'groceries', 310);
  plan(w, { change: 'extra', value: '', day: '29' });
  // 1,000 + 1,500 − 310 over December's last days − 1,900 − 10 a day to 27 January = 20 on its lowest day.
  assert.equal(debts().extra.spare, 'About £20 is spare from 29 Dec until pay.');
  assert.deepEqual(debts('15').warnings.filter(text => text.includes('short')), []);
  const tried = debts('100');
  // From 20 to 80 below at the end of 27 January.
  assert.ok(tried.warnings[0].startsWith('Harbour Bank would be about £80 short on 27 Jan, before pay'), tried.warnings[0]);
  assert.equal(tried.extra.spare, debts().extra.spare, 'what is spare does not depend on what is tried');
});

test('the extra before pay day: Home sets it aside, Forecast pays it that day and Debts says whether it fits, all from one day (1.16)', () => {
  const w = world({ today: '2026-12-10' });
  pay(w);
  w.item({ name: 'Rent', subcategory_key: 'rent', from_account_id: w.ids.bank, amount: '400', day_of_month: '12' });
  budget(w, 'groceries', 220);
  plan(w, { change: 'extra', value: '200' });
  const home = () => plain(saved(w.runtime.get({ action: 'view_home' })).safe), debts = () => saved(w.runtime.get({ action: 'view_debts' })).plan;
  // 1,000 − rent 400 − 200 on the 15th; the everyday 220, ten a day, is what Safe to spend is for.
  assert.equal(home().amount, '400.00');
  assert.deepEqual(home().rows.at(-1), { key: 'extra', label: 'Extra for debts', text: '\u2212\u00a3200.00', note: '15 Dec' });
  assert.deepEqual(rows(w.view('30'), 'Extra for debts'), [['2026-12-15', '\u2212\u00a3200.00']]);
  // Without the extra: 600 less 18 days at 10 a day, to 27 December = 420.
  assert.equal(debts().extra.spare, 'About \u00a3420 is spare from 15 Dec until pay.');
  assert.equal(debts().warnings.some(text => text.includes('short')), false);
  plan(w, { change: 'extra', value: '500' });
  assert.ok(debts().warnings[0].startsWith('Harbour Bank would be about \u00a380 short on 27 Dec, before pay'), debts().warnings[0]);
  // On pay day or after it, it is paid from that pay: nothing is set aside before.
  plan(w, { change: 'extra', value: '200', day: '28' });
  assert.deepEqual([home().amount, home().rows.some(row => row.key === 'extra')], ['600.00', false]);
});

test('after pay day what is set aside is what is left of this month and the next one, when both go before the pay that follows (1.16)', () => {
  const w = world({ today: '2026-12-29' });
  pay(w);
  plan(w, { change: 'extra', value: '100' });
  const extra = () => plain(saved(w.runtime.get({ action: 'view_home' })).safe).rows.find(row => row.key === 'extra');
  assert.deepEqual([extra().text, extra().note], ['\u2212\u00a3200.00', '29 Dec and 15 Jan']);
  w.post({ action: 'create_transaction', subcategory_key: 'debt-repayment', from_account_id: w.ids.bank, from_amount: '100', to_account_id: w.ids.card, to_amount: '100', occurred_at: '2026-12-29T09:00' });
  assert.deepEqual([extra().text, extra().note], ['\u2212\u00a3100.00', '15 Jan']);
  // 1,000 and the pay of yesterday, less what was paid: what is spare is before the next one goes.
  const spare = saved(w.runtime.get({ action: 'view_debts' })).plan.extra.spare;
  assert.ok(spare.startsWith('About \u00a32,400 is spare from 15 Jan until pay.'), spare);
});
