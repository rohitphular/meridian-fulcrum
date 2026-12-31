// Version 0.33, server side: Goals. A goal is something to save up or a debt
// to pay off, linked to one account. view_goals works out how far along each
// is, what is still needed and whether the recent pace is enough, and words
// it; create_goal, update_goal and close_goal change the `goals` tab.
// Every figure is checked against a calculation made here from the cells of
// the sheet. Everything here is invented.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { API, gasRuntime } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');   // a Monday; London is on GMT
const ID = '3f2b8c1e-5a47-4d0b-9c6e-0123456789ab';
const OTHER = '9a1b2c3d-4e5f-4a6b-8c7d-ba9876543210';
const SECRET = 'stand-in-job-secret-0123456789abcdef';
const GBP_RATE = 68.42, INR_RATE = 7868.30;

const saved = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
const objects = (runtime, name) => {
  const sheet = runtime.sheets.find(entry => entry.name === name);
  if (sheet === undefined) return [];
  const [headers, ...rows] = sheet.rows;
  return rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]])));
};
const snapshot = runtime => JSON.stringify(runtime.sheets.map(sheet => [sheet.name, sheet.rows]));
const mark = runtime => ({ sheets: snapshot(runtime), version: runtime.ctx.dataVersion_() });
// Refused with this code and a sentence; no tab, no cell and no data version changed.
function refused(runtime, response, before, code) {
  assert.equal(response.ok, false, JSON.stringify(response).slice(0, 300));
  assert.equal(response.error, code, response.message);
  assert.ok(response.message.length > 0 && !/[a-z]_[a-z]/.test(response.message), response.message);
  assert.equal(snapshot(runtime), before.sheets);
  assert.equal(runtime.ctx.dataVersion_(), before.version);
  return response;
}

// A book of five months. Every account is tracked from 24 July 2026, except
// the new pot (1 December). What moves, month by month:
//   Holiday pot  opening 500    Sep +300  Oct +400  Nov +500  Dec +50
//   Emergency    opening 0      Sep +600  Oct +600  Nov +600
//   HDFC (INR)   opening 50000  Oct +10000  Nov −4000
//   ISA          opening 100, valued at 160 on 1 Dec
//   Barclaycard  opening −900   Sep −40 (bought on it)  Oct +150  Nov +100
//   Car loan     opening −5000, repaid 200 a month by a recurring schedule
//   Old Pot      opening 0, closed after its goal is made
//   New pot      opening 0, tracked from 1 Dec
function world({ goals = true } = {}) {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock, properties: { LEDGER_JOB_SECRET: SECRET } });
  // A session ends after a while: moving the clock a long way needs a new one (`at`).
  let token = null;
  const sign = fields => (token === null ? fields : { ...fields, token });
  const post = body => { clock.now += 1000; return runtime.post(sign(body)); };
  const at = iso => { clock.now = Date.parse(iso); token = runtime.ctx.createSession_().token; };
  saved(post({ action: 'seed_lookups' }));
  const sheet = runtime.ctx.ratesSheet_();
  [['GBP', GBP_RATE], ['INR', INR_RATE]].forEach(([currency_code, rate], index) => {
    const row = { rate_on: '2026-07-01', currency_code, rate, source: 'script', id: '00000000-0000-4000-8000-' + String(index).padStart(12, '0'), created_at: '2026-07-01T00:00:00.000Z', updated_at: '2026-07-01T00:00:00.000Z', deleted_at: '' };
    sheet.rows.push(sheet.rows[0].map(h => row[h] ?? ''));
  });
  runtime.ctx.bumpDataVersion_();
  const account = fields => saved(post({ action: 'create_account', institution: '', subtype_key: 'savings', currency_code: 'GBP', ownership_percent: '100',
    tracking_from: '2026-07-24', opening_balance: '0', ...fields })).id;
  const ids = {
    bank: account({ name: 'Monzo', subtype_key: 'current', opening_balance: '20000' }),
    pot: account({ name: 'Holiday pot', opening_balance: '500' }),
    emergency: account({ name: 'Emergency' }),
    rupees: account({ name: 'HDFC', currency_code: 'INR', opening_balance: '50000' }),
    isa: account({ name: 'ISA', subtype_key: 'stocks-shares', opening_balance: '100' }),
    card: account({ name: 'Barclaycard', subtype_key: 'credit-card', opening_balance: '-900' }),
    loan: account({ name: 'Car loan', subtype_key: 'personal-loan', opening_balance: '-5000' }),
    old: account({ name: 'Old Pot' }),
    fresh: account({ name: 'New pot', tracking_from: '2026-12-01' }),
  };
  saved(post({ action: 'create_valuation', account_id: ids.isa, valued_on: '2026-12-01', value: '160', note: '' }));
  const add = fields => saved(post({ action: 'create_transaction', ...fields }));
  const move = (to, amount, at) => add({ subcategory_key: 'move-money', from_account_id: ids.bank, from_amount: amount, to_account_id: to, to_amount: amount, occurred_at: at });
  move(ids.pot, '300', '2026-09-10T10:00'); move(ids.pot, '400', '2026-10-10T10:00'); move(ids.pot, '500', '2026-11-10T10:00'); move(ids.pot, '50', '2026-12-05T10:00');
  move(ids.emergency, '600', '2026-09-01T00:10'); move(ids.emergency, '600', '2026-10-31T23:50'); move(ids.emergency, '600', '2026-11-15T10:00');
  add({ subcategory_key: 'monthly-pay', to_account_id: ids.rupees, to_amount: '10000', occurred_at: '2026-10-05T09:00' });
  add({ subcategory_key: 'eating-out', from_account_id: ids.rupees, from_amount: '4000', occurred_at: '2026-11-12T20:00' });
  add({ subcategory_key: 'groceries', from_account_id: ids.card, from_amount: '40', occurred_at: '2026-09-20T12:00' });
  const repay = (amount, at) => add({ subcategory_key: 'debt-repayment', from_account_id: ids.bank, from_amount: amount, to_account_id: ids.card, to_amount: amount, occurred_at: at });
  repay('150', '2026-10-05T10:00'); repay('100', '2026-11-05T10:00');
  saved(post({ action: 'create_recurring', name: 'Car loan repayment', subcategory_key: 'debt-repayment', from_account_id: ids.bank, to_account_id: ids.loan, amount: '200', frequency: 'monthly', day_of_month: '25', start_on: '2026-08-01' }));

  const create = fields => post({ action: 'create_goal', ...fields });
  const made = {};
  if (goals) {
    made.holiday = saved(create({ name: 'Holiday', kind: 'save', account_id: ids.pot, target_amount: '5000', start_amount: '500', target_on: '2027-06-30' })).id;
    made.buffer = saved(create({ name: 'Buffer', kind: 'save', account_id: ids.emergency, target_amount: '3000', target_on: '2027-03-31' })).id;
    made.rupee = saved(create({ name: 'Rupee fund', kind: 'save', account_id: ids.rupees, target_amount: '100000' })).id;
    made.isa = saved(create({ name: 'ISA to 150', kind: 'save', account_id: ids.isa, target_amount: '150' })).id;
    made.card = saved(create({ name: 'Clear the card', kind: 'pay-off', account_id: ids.card, target_on: '2027-03-31' })).id;
    made.loan = saved(create({ name: 'Loan down to 1000', kind: 'pay-off', account_id: ids.loan, target_amount: '1000' })).id;
    made.old = saved(create({ name: 'Old plan', kind: 'save', account_id: ids.old, target_amount: '100' })).id;
    made.fresh = saved(create({ name: 'New start', kind: 'save', account_id: ids.fresh, target_amount: '1000', target_on: '2027-12-31' })).id;
    const old = objects(runtime, 'accounts').find(row => row.id === ids.old);
    saved(post({ action: 'close_account', id: ids.old, updated_at: old.updated_at }));
  }
  const view = () => saved(runtime.get(sign({ action: 'view_goals' })));
  const goal = id => view().goals.find(row => row.id === id);
  const rows = () => objects(runtime, 'goals').filter(row => row.id !== '');
  const row = id => rows().find(entry => entry.id === id);
  const stamp = id => runtime.ctx.isoText_(row(id).updated_at);
  return { runtime, clock, post, at, ids, add, move, create, made, view, goal, rows, row, stamp };
}

// ── The calculation made here, from the cells of the sheet ────────────────────

const day = value => (value instanceof Date ? value.toISOString() : String(value)).slice(0, 10);
const live = row => row.deleted_at === '' || row.deleted_at === undefined;
// An account's balance: where it opened, plus what arrived, minus what left.
function balance(runtime, id) {
  const account = objects(runtime, 'accounts').find(row => row.id === id);
  let pence = Math.round(Number(account.opening_balance) * 100);
  for (const row of objects(runtime, 'transactions').filter(live)) {
    if (row.to_account_id === id) pence += Math.round(Number(row.to_amount) * 100);
    if (row.from_account_id === id) pence -= Math.round(Number(row.from_amount) * 100);
  }
  return pence / 100;
}
// What an account gained in one month ('yyyy-MM'): arrived − left.
function gained(runtime, id, month) {
  let pence = 0;
  for (const row of objects(runtime, 'transactions').filter(live)) {
    if (day(row.occurred_at).slice(0, 7) !== month) continue;
    if (row.to_account_id === id) pence += Math.round(Number(row.to_amount) * 100);
    if (row.from_account_id === id) pence -= Math.round(Number(row.from_amount) * 100);
  }
  return pence / 100;
}
const average = (runtime, id, months) => Math.round(months.reduce((sum, month) => sum + gained(runtime, id, month), 0) / months.length * 100) / 100;
const AUTUMN = ['2026-09', '2026-10', '2026-11'];
const two = n => n.toFixed(2);

test('a goal to save up: progress is what the account holds above the starting amount, against the target, with what each month needs and what the last three full months gave', () => {
  const w = world();
  const g = w.goal(w.made.holiday);
  const held = balance(w.runtime, w.ids.pot);
  assert.equal(held, 1750);
  const progress = held - 500, needed = 5000 - progress;
  const pace = average(w.runtime, w.ids.pot, AUTUMN);
  assert.equal(pace, 400);                       // (300 + 400 + 500) / 3: December, the month in hand, is not in it
  const monthly = Math.round(needed / 6 * 100) / 100;   // December to June: six months
  assert.deepEqual([g.progress, g.total, g.needed, g.monthly_needed, g.pace, g.pace_source], [two(progress), '5000.00', two(needed), two(monthly), two(pace), 'recent']);
  assert.equal(g.percent, two(progress / 5000 * 100));
  assert.deepEqual([g.percent, g.percent_text, g.progress_text, g.needed_text], ['25.00', '25%', '\u00a31,250 of \u00a35,000 saved', '\u00a33,750 to go']);
  // 3,750 at 400 a month is ten months: October 2027.
  assert.equal(Math.ceil(needed / pace), 10);
  assert.deepEqual([g.state, g.state_label, g.tone], ['behind', 'Behind', 'warn']);
  assert.equal(g.status_text, 'Behind: you add about \u00a3400 a month and need \u00a3625; at this pace you reach it in Oct 2027.');
  assert.deepEqual([g.kind, g.kind_label, g.account_name, g.currency_code, g.date_text, g.equivalent_text], ['save', 'Save up', 'Holiday pot', 'GBP', 'by 30 Jun 2027', '']);
  assert.deepEqual(g.facts, [
    { label: 'Account', text: 'Holiday pot' }, { label: 'In the account now', text: '\u00a31,750.00' }, { label: 'Starting amount', text: '\u00a3500.00' },
    { label: 'Amount to save', text: '\u00a35,000.00' }, { label: 'Reach it by', text: '30 Jun 2027' }, { label: 'Needed each month', text: '\u00a3625' },
    { label: 'Recent pace', text: 'about \u00a3400 a month (average of Sep, Oct and Nov 2026)' }, { label: 'At this pace', text: 'Oct 2027' },
  ]);
  assert.deepEqual(g.values, { name: 'Holiday', kind: 'save', account_id: w.ids.pot, target_amount: '5000', start_amount: '500', target_on: '2027-06-30' });
  assert.deepEqual([g.close_label, g.bar_label], ['Close goal', 'Share of the goal reached']);
});

test('on track when the recent pace is at least what each month needs, counted on the day a transaction happened, either side of midnight', () => {
  const w = world();
  const g = w.goal(w.made.buffer);
  // 600 on 1 Sep at 00:10, 600 on 31 Oct at 23:50, 600 on 15 Nov.
  assert.deepEqual(AUTUMN.map(month => gained(w.runtime, w.ids.emergency, month)), [600, 600, 600]);
  const held = balance(w.runtime, w.ids.emergency), needed = 3000 - held;
  assert.deepEqual([held, needed], [1800, 1200]);
  assert.deepEqual([g.progress, g.needed, g.monthly_needed, g.pace, g.percent], ['1800.00', '1200.00', two(needed / 3), '600.00', '60.00']);   // December to March: three months
  assert.deepEqual([g.state, g.state_label, g.tone], ['on_track', 'On track', 'ok']);
  assert.equal(g.status_text, 'On track: you add about \u00a3600 a month and need \u00a3400.');
  // The pace that is exactly what is needed is still on track; a penny less is behind.
  const exact = saved(w.post({ action: 'update_goal', id: g.id, expected_updated_at: g.updated_at, ...g.values, target_amount: '3600' }));
  assert.equal(w.goal(exact.id).status_text, 'On track: you add about \u00a3600 a month and need \u00a3600.');
  saved(w.post({ action: 'update_goal', id: g.id, expected_updated_at: w.stamp(g.id), ...g.values, target_amount: '3600.03' }));
  assert.deepEqual([w.goal(g.id).state, w.goal(g.id).monthly_needed], ['behind', '600.01']);
});

test('with no target date the server projects the month the recent pace gets there, in the account\u2019s own currency, with the display currency beside it at today\u2019s rate', () => {
  const w = world();
  const g = w.goal(w.made.rupee);
  const held = balance(w.runtime, w.ids.rupees);
  assert.equal(held, 56000);
  const pace = average(w.runtime, w.ids.rupees, AUTUMN);
  assert.equal(pace, 2000);                      // (0 + 10,000 − 4,000) / 3
  assert.deepEqual([g.progress, g.total, g.needed, g.monthly_needed, g.pace, g.currency_code, g.date_text], ['56000.00', '100000.00', '44000.00', '', '2000.00', 'INR', '']);
  assert.equal(Math.ceil(44000 / pace), 22);     // December 2026 and 22 months: October 2028
  assert.deepEqual([g.state, g.status_text], ['on_track', 'At about \u20b92,000 a month you reach it in Oct 2028.']);
  assert.deepEqual([g.progress_text, g.needed_text], ['\u20b956,000 of \u20b91,00,000 saved', '\u20b944,000 to go']);
  // Rupees to pounds at the latest rate held: amount × GBP rate ÷ INR rate.
  const pounds = amount => '\u00a3' + Math.round(amount * GBP_RATE / INR_RATE).toLocaleString('en-GB');
  assert.equal(g.equivalent_text, `About ${pounds(56000)} of ${pounds(100000)} at today\u2019s rate.`);
  assert.equal(g.equivalent_text, 'About \u00a3487 of \u00a3870 at today\u2019s rate.');
  // A goal in the display currency has no second line; with no rate there is none either, and nothing else changes.
  assert.equal(w.goal(w.made.holiday).equivalent_text, '');
  w.runtime.sheets.find(sheet => sheet.name === 'exchange_rates').rows.length = 1;
  w.runtime.ctx.bumpDataVersion_();
  const bare = w.goal(w.made.rupee);
  assert.deepEqual([bare.equivalent_text, bare.status_text, bare.progress_text], ['', g.status_text, g.progress_text]);
});

test('an investment counts at its valuation; a goal that is reached says so, is first in the list and offers to be closed as reached', () => {
  const w = world();
  const g = w.goal(w.made.isa);
  assert.equal(balance(w.runtime, w.ids.isa), 100);   // its transactions say 100; it was valued at 160
  assert.deepEqual([g.progress, g.needed, g.percent, g.percent_text, g.state, g.state_label, g.tone], ['160.00', '0.00', '100.00', '100%', 'achieved', 'Reached', 'ok']);
  assert.equal(g.status_text, 'Reached: \u00a3160 saved of the \u00a3150 target. Close the goal when you are ready.');
  assert.deepEqual([g.needed_text, g.close_label, g.monthly_needed], ['', 'Mark as reached and close', '']);
  assert.equal(w.view().goals[0].id, g.id);
  // Exactly at the target is reached; a penny short is not.
  saved(w.post({ action: 'update_goal', id: g.id, expected_updated_at: g.updated_at, ...g.values, target_amount: '160' }));
  assert.equal(w.goal(g.id).state, 'achieved');
  saved(w.post({ action: 'update_goal', id: g.id, expected_updated_at: w.stamp(g.id), ...g.values, target_amount: '160.01' }));
  assert.deepEqual([w.goal(g.id).state === 'achieved', w.goal(g.id).needed, w.goal(g.id).percent], [false, '0.01', '99.99']);
});

test('a goal to pay off: progress is what has been repaid since the goal was made, and the pace is what was repaid on balance over the last three full months', () => {
  const w = world();
  const g = w.goal(w.made.card);
  const owed = -balance(w.runtime, w.ids.card);
  assert.equal(owed, 690);                       // 900 + 40 bought − 250 repaid
  assert.equal(Number(w.row(g.id).start_amount), 690);   // what was owed when the goal was made: the server set it
  const pace = average(w.runtime, w.ids.card, AUTUMN);
  assert.equal(pace, 70);                        // (−40 + 150 + 100) / 3
  assert.deepEqual([g.progress, g.total, g.needed, g.monthly_needed, g.pace, g.pace_source, g.percent], ['0.00', '690.00', '690.00', '230.00', '70.00', 'recent', '0.00']);
  assert.deepEqual([g.state, g.kind_label, g.progress_text, g.needed_text], ['behind', 'Pay off a debt', '\u00a30 of \u00a3690 repaid', '\u00a3690 still to repay']);
  assert.equal(Math.ceil(690 / 70), 10);
  assert.equal(g.status_text, 'Behind: you repay about \u00a370 a month and need \u00a3230; at this pace you reach it in Oct 2027.');
  assert.deepEqual(g.facts.slice(0, 4), [{ label: 'Debt', text: 'Barclaycard' }, { label: 'Owed now', text: '\u00a3690.00' }, { label: 'Owed at the start', text: '\u00a3690.00' }, { label: 'Owe no more than', text: '\u00a30.00' }]);
  assert.deepEqual(g.values, { name: 'Clear the card', kind: 'pay-off', account_id: w.ids.card, target_amount: '', start_amount: '', target_on: '2027-03-31' });

  // A repayment moves it: 460 of 690 repaid, 230 left over three months.
  saved(w.post({ action: 'create_transaction', subcategory_key: 'debt-repayment', from_account_id: w.ids.bank, from_amount: '460', to_account_id: w.ids.card, to_amount: '460', occurred_at: '2026-12-20T10:00' }));
  const after = w.goal(g.id);
  assert.deepEqual([after.progress, after.needed, after.percent, after.monthly_needed, after.state], ['460.00', '230.00', two(460 / 690 * 100), two(230 / 3), 'behind']);
  assert.equal(after.status_text, 'Behind: you repay about \u00a370 a month and need \u00a376.67; at this pace you reach it in Apr 2027.');
  // Editing its name or date keeps what was owed at the start; the form never sends it, and cannot.
  saved(w.post({ action: 'update_goal', id: g.id, expected_updated_at: w.stamp(g.id), ...g.values, name: 'Card to zero', start_amount: '5' }));
  assert.deepEqual([Number(w.row(g.id).start_amount), w.goal(g.id).progress], [690, '460.00']);
  // Paid off: reached, and it says the debt owes nothing.
  saved(w.post({ action: 'create_transaction', subcategory_key: 'debt-repayment', from_account_id: w.ids.bank, from_amount: '230', to_account_id: w.ids.card, to_amount: '230', occurred_at: '2026-12-21T09:00' }));
  const done = w.goal(g.id);
  assert.deepEqual([done.state, done.percent, done.needed, done.status_text], ['achieved', '100.00', '0.00', 'Reached: Barclaycard owes nothing. Close the goal when you are ready.']);
});

test('a debt with a running monthly repayment schedule is paced by the schedule, as Debts counts it; without one, by what was repaid', () => {
  const w = world();
  const g = w.goal(w.made.loan);
  assert.equal(-balance(w.runtime, w.ids.loan), 5000);
  assert.deepEqual([g.progress, g.total, g.needed, g.pace, g.pace_source], ['0.00', '4000.00', '4000.00', '200.00', 'schedule']);   // down to 1,000: 4,000 to repay
  assert.equal(4000 / 200, 20);                  // 20 payments, December's (the 25th, still to come on the 21st) the first: July 2028
  assert.deepEqual([g.state, g.status_text], ['on_track', 'At \u00a3200 a month you reach it in Jul 2028.']);
  assert.deepEqual(g.facts.slice(3), [{ label: 'Owe no more than', text: '\u00a31,000.00' }, { label: 'Repayment schedule', text: '\u00a3200 a month, from Recurring' }, { label: 'At this pace', text: 'Jul 2028' }]);
  assert.equal(g.values.target_amount, '1000');
  // The same monthly figure Debts shows for it.
  const debt = saved(w.runtime.get({ action: 'view_debts' })).debts.find(row => row.id === w.ids.loan);
  assert.equal(debt.monthly, g.pace);
  // With a date the schedule is what is compared: after December's 200, 3,800 over the 19 months to July needs 200.
  saved(w.post({ action: 'update_goal', id: g.id, expected_updated_at: g.updated_at, ...g.values, target_on: '2028-07-31' }));
  assert.equal(w.goal(g.id).status_text, 'On track: your schedule repays \u00a3200 a month and you need \u00a3200.');
  saved(w.post({ action: 'update_goal', id: g.id, expected_updated_at: w.stamp(g.id), ...g.values, target_on: '2028-06-30' }));
  assert.equal(w.goal(g.id).status_text, 'Behind: your schedule repays \u00a3200 a month and you need \u00a3211.11; at this pace you reach it in Jul 2028.');

  // The schedule is stopped: it ends today, so it no longer runs, and nothing was ever repaid.
  const schedule = objects(w.runtime, 'recurring_transactions')[0];
  saved(w.post({ action: 'stop_recurring', id: schedule.id, expected_updated_at: w.runtime.ctx.isoText_(schedule.updated_at) }));
  const stopped = w.goal(g.id);
  assert.deepEqual([stopped.pace, stopped.pace_source, stopped.state], ['0.00', 'recent', 'behind']);
  assert.equal(stopped.status_text, 'Behind: on balance nothing was repaid over the last 3 full months and you need \u00a3222.22 a month.');
});

test('not enough history yet is said, with what each month needs; an account that is closed stops its goal and says what to do', () => {
  const w = world();
  const fresh = w.goal(w.made.fresh);
  // Tracked from 1 December: no full month before this one.
  assert.deepEqual([fresh.state, fresh.state_label, fresh.tone, fresh.pace, fresh.pace_source, fresh.monthly_needed], ['no_pace', 'No pace yet', '', '', '', two(1000 / 12)]);
  assert.equal(fresh.status_text, 'Not enough history yet to judge the pace: you need \u00a383.33 a month to reach it by 31 Dec 2027.');
  saved(w.post({ action: 'update_goal', id: fresh.id, expected_updated_at: fresh.updated_at, ...fresh.values, target_on: '' }));
  assert.equal(w.goal(fresh.id).status_text, 'Not enough history yet to say when: Ledger needs one full month of New pot.');
  // A month later there is one full month, and it gave nothing.
  w.at('2027-01-10T12:00:00Z');
  assert.deepEqual([w.goal(fresh.id).state, w.goal(fresh.id).status_text], ['behind', 'The balance has not grown over the last full month, so there is no month to project.']);

  const w2 = world();
  const old = w2.goal(w2.made.old);
  assert.deepEqual([old.state, old.state_label, old.tone, old.needed_text, old.monthly_needed], ['account_closed', 'Account closed', '', '', '']);
  assert.equal(old.status_text, 'Old Pot is closed, so this goal no longer moves. Edit it to use another account, or close it.');
  assert.equal(w2.view().goals[w2.view().goals.length - 1].id, old.id);
});

test('the list is in the order that needs something first: reached, behind, on track, no pace, closed account; then by date, then by name', () => {
  const w = world();
  const view = w.view();
  assert.deepEqual(view.goals.map(goal => [goal.name, goal.state]), [
    ['ISA to 150', 'achieved'], ['Clear the card', 'behind'], ['Holiday', 'behind'], ['Buffer', 'on_track'], ['Loan down to 1000', 'on_track'], ['Rupee fund', 'on_track'],
    ['New start', 'no_pace'], ['Old plan', 'account_closed'],
  ]);
  assert.deepEqual([view.title, view.add_label, view.icon, view.closed, view.closed_title, view.edit_label], ['Goals', 'New goal', 'flag', [], 'Closed', 'Edit']);
  assert.deepEqual(view.confirm, { text: 'Close this goal? It stays in the list below, marked closed, and can no longer be changed.', yes_label: 'Yes, close it', no_label: 'Keep it open' });
  // Nothing internal is sent.
  assert.equal(Object.keys(view.goals[0]).some(key => key.startsWith('_')), false);
  // An empty book has its sentence and no goals.
  const empty = world({ goals: false }).view();
  assert.deepEqual([empty.goals, empty.empty_text], [[], 'No goals yet. Add one to see how far along it is and whether the pace is enough.']);
});

test('a target date that has passed is behind and says so; a pace too slow to ever arrive says that instead of a month', () => {
  const w = world();
  w.at('2027-07-02T12:00:00Z');
  const late = w.goal(w.made.holiday);
  assert.deepEqual([late.state, late.status_text, late.monthly_needed], ['behind', 'Behind: 30 Jun 2027 has passed with \u00a33,750 still to go.', '']);
  // On the day itself it has not passed: one month is left.
  w.at('2027-06-30T12:00:00Z');
  assert.equal(w.goal(w.made.holiday).monthly_needed, '3750.00');

  const slow = world({ goals: false });
  slow.move(slow.ids.emergency, '0.01', '2026-12-01T10:00');
  const id = saved(slow.create({ name: 'Far away', kind: 'save', account_id: slow.ids.pot, target_amount: '900000000' })).id;
  assert.equal(slow.goal(id).status_text, 'At about \u00a3400 a month it takes more than 100 years.');
});

test('the recent pace only counts months the sheet still holds whole: a month before the cut-off, or before the account was tracked, is not in it', () => {
  const w = world();
  // A sync moves the cut-off to 1 September: nothing before it is in the sheet. Every balance stays what it was.
  const checkpoints = Object.values(w.ids).map(id => {
    let pence = Math.round(Number(objects(w.runtime, 'accounts').find(row => row.id === id).opening_balance) * 100);
    for (const row of objects(w.runtime, 'transactions').filter(live)) {
      if (day(row.occurred_at) >= '2026-09-01') continue;
      if (row.to_account_id === id) pence += Math.round(Number(row.to_amount) * 100);
      if (row.from_account_id === id) pence -= Math.round(Number(row.from_amount) * 100);
    }
    return { account_id: id, balance: (pence / 100).toFixed(2) };
  });
  saved(w.post({ action: 'write_checkpoints', job_secret: SECRET, checkpoint_on: '2026-09-01', checkpoints }));
  const g = w.goal(w.made.holiday);
  assert.deepEqual([g.pace, g.progress, g.status_text], ['400.00', '1250.00', 'Behind: you add about \u00a3400 a month and need \u00a3625; at this pace you reach it in Oct 2027.']);
  // Seen from 15 November the three months before are August, September and October: August is before the cut-off.
  w.clock.now = Date.parse('2026-11-15T12:00:00Z');
  const earlier = w.goal(w.made.holiday);
  assert.equal(earlier.pace, two(average(w.runtime, w.ids.pot, ['2026-09', '2026-10'])));
  assert.equal(earlier.pace, '350.00');
  assert.equal(earlier.facts.find(fact => fact.label === 'Recent pace').text, 'about \u00a3350 a month (average of Sep and Oct 2026)');

  // With no cut-off, August counts for an account tracked from 24 July, and July, which it was not tracked for whole, does not.
  const plain = world();
  plain.clock.now = Date.parse('2026-10-15T12:00:00Z');
  const october = plain.goal(plain.made.holiday);
  assert.equal(october.pace, two(average(plain.runtime, plain.ids.pot, ['2026-08', '2026-09'])));
  assert.deepEqual([october.pace, october.facts.find(fact => fact.label === 'Recent pace').text], ['150.00', 'about \u00a3150 a month (average of Aug and Sep 2026)']);
});

test('an account backs one open goal at a time: a second is refused by name, whichever kind, and allowed once the first is closed', () => {
  const w = world();
  const before = mark(w.runtime);
  const twice = refused(w.runtime, w.create({ name: 'Second', kind: 'save', account_id: w.ids.pot, target_amount: '100' }), before, 'goal_account_taken');
  assert.equal(twice.message, 'Holiday pot already backs the goal \u201cHoliday\u201d. An account backs one open goal at a time, so its balance is never counted twice. Choose another account, or close that goal first.');
  refused(w.runtime, w.create({ name: 'Second', kind: 'pay-off', account_id: w.ids.card }), before, 'goal_account_taken');
  // Moving another goal onto it is refused too; saving a goal again on its own account is not.
  const buffer = w.goal(w.made.buffer);
  refused(w.runtime, w.post({ action: 'update_goal', id: buffer.id, expected_updated_at: buffer.updated_at, ...buffer.values, account_id: w.ids.pot }), before, 'goal_account_taken');
  saved(w.post({ action: 'update_goal', id: buffer.id, expected_updated_at: buffer.updated_at, ...buffer.values, name: 'Buffer two' }));
  // The form says which accounts are taken.
  const save = w.view().form.kinds.find(kind => kind.key === 'save');
  assert.equal(save.accounts.find(option => option.id === w.ids.pot).label, 'Holiday pot (GBP) \u00b7 backs \u201cHoliday\u201d');
  assert.equal(save.accounts.find(option => option.id === w.ids.bank).label, 'Monzo (GBP)');
  assert.equal(w.view().form.note, 'An account backs one open goal at a time, so a balance is never counted twice.');
  // Closed, the account is free again.
  saved(w.post({ action: 'close_goal', id: w.made.holiday, expected_updated_at: w.stamp(w.made.holiday) }));
  const again = saved(w.create({ name: 'Second', kind: 'save', account_id: w.ids.pot, target_amount: '100' }));
  assert.equal(w.goal(again.id).state, 'achieved');
});

test('the form is the server\u2019s: the kinds, the fields each has, the accounts each may be linked to, the limit of the name and the days it takes', () => {
  const w = world();
  const form = w.view().form;
  assert.deepEqual(form.kinds.map(kind => [kind.key, kind.label, kind.account_label, kind.fields.map(field => field.key)]), [
    ['save', 'Save up', 'Account', ['target_amount', 'start_amount']], ['pay-off', 'Pay off a debt', 'Debt', ['target_amount']]]);
  // Saving up: open bank, cash and investment accounts. Paying off: open debts. A closed account is in neither.
  const names = key => form.kinds.find(kind => kind.key === key).accounts.map(option => option.label.split(' (')[0]);
  assert.deepEqual(names('save').sort(), ['Emergency', 'HDFC', 'Holiday pot', 'ISA', 'Monzo', 'New pot']);
  assert.deepEqual(names('pay-off').sort(), ['Barclaycard', 'Car loan']);
  assert.deepEqual([form.name_max, form.date_min, form.date_max], [80, '2026-12-22', '2100-12-31']);
  assert.deepEqual([form.new_title, form.edit_title, form.name_label, form.kind_label, form.add_save_label, form.save_label, form.cancel_label, form.accounts_label],
    ['New goal', 'Edit goal', 'Name', 'Kind of goal', 'Add goal', 'Save changes', 'Cancel', 'Open Accounts']);
  for (const kind of form.kinds) for (const field of kind.fields) assert.ok(field.label.length > 0 && field.hint.length > 0);
  // With no debt at all the kind says so.
  const none = world({ goals: false });
  for (const id of [none.ids.card, none.ids.loan]) {
    const owed = -balance(none.runtime, id);
    saved(none.post({ action: 'create_transaction', subcategory_key: 'debt-repayment', from_account_id: none.ids.bank, from_amount: String(owed), to_account_id: id, to_amount: String(owed), occurred_at: '2026-12-20T10:00' }));
    saved(none.post({ action: 'close_account', id, updated_at: objects(none.runtime, 'accounts').find(row => row.id === id).updated_at }));
  }
  const debts = none.view().form.kinds.find(kind => kind.key === 'pay-off');
  assert.deepEqual([debts.accounts, debts.no_accounts_text], [[], 'There is no open debt to pay off.']);
});

test('every refusal has its own code and sentence and writes nothing', () => {
  const w = world({ goals: false });
  const before = mark(w.runtime);
  const good = { name: 'Holiday', kind: 'save', account_id: w.ids.pot, target_amount: '5000', start_amount: '', target_on: '' };
  const no = (fields, code) => refused(w.runtime, w.create({ ...good, ...fields }), before, code);
  no({ name: '   ' }, 'goal_name_required');
  assert.equal(no({ name: 'x'.repeat(81) }, 'text_too_long').message, 'The name can be at most 80 characters.');
  no({ kind: 'spend' }, 'goal_kind_invalid');
  no({ kind: '' }, 'goal_kind_invalid');
  no({ account_id: '' }, 'goal_account_required');
  no({ account_id: OTHER }, 'account_not_found');
  // A kind and an account that do not go together.
  assert.equal(no({ account_id: w.ids.card }, 'goal_account_invalid').message, 'Barclaycard is a debt. A goal to save up is linked to a bank, cash or investment account.');
  assert.equal(no({ kind: 'pay-off', account_id: w.ids.pot, target_amount: '' }, 'goal_account_invalid').message, 'Holiday pot is not a debt. A goal to pay off is linked to a debt.');
  // The amounts.
  for (const amount of ['', '0', '-5', 'lots']) no({ target_amount: amount }, 'goal_target_invalid');
  no({ target_amount: '10.005' }, 'amount_decimals');
  no({ target_amount: '1000000000000' }, 'amount_too_large');
  no({ start_amount: '-1' }, 'goal_start_invalid');
  no({ start_amount: 'some' }, 'goal_start_invalid');
  assert.match(no({ kind: 'pay-off', account_id: w.ids.card, target_amount: '-1' }, 'goal_target_invalid').message, /zero or more, or leave it empty/);
  // A debt that already owes no more than the amount has nothing to pay off.
  assert.equal(no({ kind: 'pay-off', account_id: w.ids.card, target_amount: '700' }, 'goal_nothing_to_repay').message,
    'Barclaycard owes \u00a3690.00, which is already no more than \u00a3700.00. Enter a lower amount, or leave it empty to pay it off completely.');
  // The date: a real day, in range, after today.
  no({ target_on: '2027-02-30' }, 'goal_date_invalid');
  no({ target_on: 'soon' }, 'goal_date_invalid');
  no({ target_on: '2101-01-01' }, 'date_out_of_range');
  no({ target_on: '2026-12-21' }, 'goal_date_past');
  no({ target_on: '2026-12-01' }, 'goal_date_past');
  no({ request_id: 'not-an-id' }, 'request_id_invalid');
  // A closed account.
  const closed = world();
  const mk = mark(closed.runtime);
  assert.equal(refused(closed.runtime, closed.create({ ...good, account_id: closed.ids.old }), mk, 'account_closed').message, 'Old Pot is closed, so a goal cannot be linked to it.');
  // Nothing was made: not even the tab.
  assert.equal(w.runtime.sheets.some(sheet => sheet.name === 'goals'), false);
  // The amounts are taken as they are typed elsewhere: a currency sign and thousands commas.
  const typed = saved(w.create({ ...good, target_amount: '\u00a35,000.50', start_amount: ' 1,000 ' }));
  assert.deepEqual([Number(w.row(typed.id).target_amount), Number(w.row(typed.id).start_amount)], [5000.5, 1000]);
});

test('every error code a goal can answer with has a sentence of its own', () => {
  const runtime = gasRuntime();
  for (const code of ['goal_name_required', 'goal_kind_invalid', 'goal_account_required', 'goal_account_invalid', 'goal_account_taken', 'goal_target_invalid', 'goal_start_invalid',
    'goal_nothing_to_repay', 'goal_date_invalid', 'goal_date_past', 'goal_not_found', 'goal_closed']) {
    const text = runtime.ctx.errorMessage_(code);
    assert.ok(text.length > 10 && !/[a-z]_[a-z]/.test(text) && text !== code.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase()) + '.', code + ': ' + text);
  }
});

test('the same create sent twice is one goal: the second is answered with what the first made', () => {
  const w = world({ goals: false });
  const fields = { name: 'Holiday', kind: 'save', account_id: w.ids.pot, target_amount: '5000', request_id: ID };
  const first = saved(w.create(fields));
  assert.deepEqual([first.message, first.already_saved], ['Saved Holiday.', undefined]);
  const before = mark(w.runtime);
  // Sent again, even with something changed in it: the row the first one made, untouched.
  const second = saved(w.create({ ...fields, target_amount: '9000', request_id: ID.toUpperCase() }));
  assert.deepEqual([second.id, second.already_saved, second.message, second.updated_at], [first.id, true, 'Already saved: Holiday.', first.updated_at]);
  assert.equal(snapshot(w.runtime), before.sheets);
  assert.equal(w.rows().length, 1);
  assert.deepEqual([w.row(first.id).request_id, Number(w.row(first.id).target_amount)], [ID, 5000]);
  // Another id is another goal, and is checked like any other.
  refused(w.runtime, w.create({ ...fields, request_id: OTHER }), mark(w.runtime), 'goal_account_taken');
  // The row as it is stored: by header name, with the sync columns.
  const row = w.row(first.id);
  assert.deepEqual(Object.keys(row), ['name', 'kind', 'account_id', 'target_amount', 'start_amount', 'target_on', 'currency_code', 'closed_on', 'outcome', 'request_id', 'id', 'created_at', 'updated_at', 'deleted_at']);
  assert.deepEqual([row.name, row.kind, row.account_id, row.currency_code, row.closed_on, row.outcome, row.deleted_at], ['Holiday', 'save', w.ids.pot, 'GBP', '', '', '']);
});

test('an update or a close needs the copy the screen holds to be current; a name typed as a formula is stored as text', () => {
  const w = world();
  const g = w.goal(w.made.holiday);
  const before = mark(w.runtime);
  const change = { action: 'update_goal', id: g.id, ...g.values, name: '=SUM(A1)' };
  refused(w.runtime, w.post({ ...change, expected_updated_at: '2026-01-01T00:00:00.000Z' }), before, 'stale_write');
  refused(w.runtime, w.post(change), before, 'stale_write');
  refused(w.runtime, w.post({ action: 'close_goal', id: g.id, expected_updated_at: '' }), before, 'stale_write');
  refused(w.runtime, w.post({ ...change, id: OTHER, expected_updated_at: g.updated_at }), before, 'goal_not_found');
  refused(w.runtime, w.post({ action: 'close_goal', id: '', expected_updated_at: g.updated_at }), before, 'goal_not_found');
  const done = saved(w.post({ ...change, expected_updated_at: g.updated_at }));
  assert.ok(done.updated_at > g.updated_at);
  assert.deepEqual([w.row(g.id).name, w.goal(g.id).name, done.message], ['=SUM(A1)', '=SUM(A1)', 'Saved =SUM(A1).']);
  assert.equal(w.runtime.sheets.find(sheet => sheet.name === 'goals').formulas, 0);
  // The copy from before that save is now out of date.
  refused(w.runtime, w.post({ ...change, expected_updated_at: g.updated_at }), mark(w.runtime), 'stale_write');
  // A stored date that has since passed may stay when something else is edited; a new one must be ahead.
  w.at('2027-07-02T12:00:00Z');
  saved(w.post({ ...change, name: 'Holiday', expected_updated_at: w.stamp(g.id) }));
  refused(w.runtime, w.post({ ...change, target_on: '2027-07-01', expected_updated_at: w.stamp(g.id) }), mark(w.runtime), 'goal_date_past');
});

test('a goal moved to another account takes that account\u2019s currency, and a pay-off goal takes what that debt owes as its start', () => {
  const w = world({ goals: false });
  const id = saved(w.create({ name: 'Savings', kind: 'save', account_id: w.ids.pot, target_amount: '2000' })).id;
  const g = w.goal(id);
  saved(w.post({ action: 'update_goal', id, expected_updated_at: g.updated_at, ...g.values, account_id: w.ids.rupees, target_amount: '200000' }));
  assert.deepEqual([w.row(id).currency_code, w.goal(id).currency_code, w.goal(id).progress_text], ['INR', 'INR', '\u20b956,000 of \u20b92,00,000 saved']);
  // Its kind changed to paying off the loan: the start is what the loan owes now.
  saved(w.post({ action: 'update_goal', id, expected_updated_at: w.stamp(id), ...g.values, kind: 'pay-off', account_id: w.ids.loan, target_amount: '' }));
  assert.deepEqual([w.row(id).kind, Number(w.row(id).start_amount), Number(w.row(id).target_amount), w.row(id).currency_code], ['pay-off', 5000, 0, 'GBP']);
});

test('closing keeps the goal: it is marked reached or closed as it stood that day, leaves the open list, and can never be changed again', () => {
  const w = world();
  const reached = saved(w.post({ action: 'close_goal', id: w.made.isa, expected_updated_at: w.stamp(w.made.isa) }));
  assert.deepEqual([reached.outcome, reached.closed_on, reached.message], ['achieved', '2026-12-21', 'ISA to 150 is reached and closed.']);
  w.at('2026-12-22T12:00:00Z');
  const given = saved(w.post({ action: 'close_goal', id: w.made.holiday, expected_updated_at: w.stamp(w.made.holiday) }));
  assert.deepEqual([given.outcome, given.closed_on, given.message], ['closed', '2026-12-22', 'Holiday is closed.']);
  // Both rows are still in the tab, not deleted.
  assert.equal(w.rows().length, 8);
  assert.deepEqual([w.row(w.made.isa).outcome, w.row(w.made.isa).deleted_at, day(w.row(w.made.holiday).closed_on)], ['achieved', '', '2026-12-22']);
  const view = w.view();
  assert.equal(view.goals.some(goal => goal.id === w.made.isa || goal.id === w.made.holiday), false);
  // Newest first.
  assert.deepEqual(view.closed, [
    { id: w.made.holiday, updated_at: w.stamp(w.made.holiday), name: 'Holiday', icon: 'safe', badge: { label: 'Closed', tone: '' }, text: 'Save up \u00b7 Holiday pot \u00b7 closed 22 Dec 2026' },
    { id: w.made.isa, updated_at: w.stamp(w.made.isa), name: 'ISA to 150', icon: 'safe', badge: { label: 'Reached', tone: 'ok' }, text: 'Save up \u00b7 ISA \u00b7 closed 21 Dec 2026' },
  ]);
  const before = mark(w.runtime);
  refused(w.runtime, w.post({ action: 'close_goal', id: w.made.isa, expected_updated_at: w.stamp(w.made.isa) }), before, 'goal_closed');
  refused(w.runtime, w.post({ action: 'update_goal', id: w.made.isa, expected_updated_at: w.stamp(w.made.isa), name: 'Again', kind: 'save', account_id: w.ids.isa, target_amount: '1' }), before, 'goal_closed');
  // A goal whose account was closed can be closed too.
  assert.equal(saved(w.post({ action: 'close_goal', id: w.made.old, expected_updated_at: w.stamp(w.made.old) })).outcome, 'closed');
});

test('view_goals writes nothing and makes no tab; the actions are signed-in only and the changes are among those that bump the data version', () => {
  const empty = world({ goals: false });
  const before = mark(empty.runtime);
  const writes = JSON.stringify(empty.runtime.sheets.map(sheet => sheet.writes));
  empty.view();
  assert.equal(snapshot(empty.runtime), before.sheets);
  assert.equal(empty.runtime.sheets.some(sheet => sheet.name === 'goals'), false);
  const w = world();
  const mk = mark(w.runtime), wrote = JSON.stringify(w.runtime.sheets.map(sheet => sheet.writes));
  w.view(); w.view();
  assert.deepEqual([snapshot(w.runtime), w.runtime.ctx.dataVersion_(), JSON.stringify(w.runtime.sheets.map(sheet => sheet.writes))], [mk.sheets, mk.version, wrote]);
  assert.equal(writes, JSON.stringify(empty.runtime.sheets.map(sheet => sheet.writes)));
  // Without a session nothing is answered.
  assert.equal(w.runtime.anon.get({ action: 'view_goals' }).error, 'auth');
  for (const action of ['create_goal', 'update_goal', 'close_goal']) assert.equal(w.runtime.anon.post({ action }).error, 'auth');
  const router = fs.readFileSync(path.join(API, 'app-router.gs'), 'utf8');
  const posts = router.slice(router.indexOf('function postActions_()'), router.indexOf('function postReads_()'));
  for (const action of ['create_goal', 'update_goal', 'close_goal']) assert.ok(posts.includes(action + ':'), action);
  assert.ok(router.slice(router.indexOf('function getActions_()'), router.indexOf('function postActions_()')).includes('view_goals: viewGoals_'));
  // A change is seen by the next read: the data version moved.
  const version = w.runtime.ctx.dataVersion_();
  saved(w.post({ action: 'close_goal', id: w.made.fresh, expected_updated_at: w.stamp(w.made.fresh) }));
  assert.notEqual(w.runtime.ctx.dataVersion_(), version);
});

test('reset_data empties the tab; the log never holds a name or an amount of a goal', () => {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock, properties: { LEDGER_JOB_SECRET: SECRET, LEDGER_RESET_ALLOWED: 'yes' } });
  const post = body => { clock.now += 1000; return runtime.post(body); };
  saved(post({ action: 'seed_lookups' }));
  const pot = saved(post({ action: 'create_account', name: 'Holiday pot', institution: '', subtype_key: 'savings', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '4321.09' })).id;
  runtime.logs.length = 0;
  const id = saved(post({ action: 'create_goal', name: 'Lisbon trip', kind: 'save', account_id: pot, target_amount: '8765.43', start_amount: '1234.56' })).id;
  const row = () => objects(runtime, 'goals').find(entry => entry.id === id);
  saved(runtime.get({ action: 'view_goals' }));
  saved(runtime.get({ action: 'view_attention' }));
  saved(post({ action: 'update_goal', id, expected_updated_at: runtime.ctx.isoText_(row().updated_at), name: 'Lisbon trip', kind: 'save', account_id: pot, target_amount: '8765.43' }));
  saved(post({ action: 'close_goal', id, expected_updated_at: runtime.ctx.isoText_(row().updated_at) }));
  assert.ok(runtime.logs.some(line => line.startsWith('createGoal_: id=')) && runtime.logs.some(line => line.startsWith('closeGoal_: id=')));
  assert.equal(runtime.logs.some(line => /Lisbon|Holiday pot|8765|1234\.56|4321/.test(line.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ''))), false, runtime.logs.join('\n'));
  // The tab is one of those a reset empties, and the header row stays.
  assert.equal(objects(runtime, 'goals').length, 1);
  saved(post({ action: 'reset_data', confirm: 'CLEAR ALL LEDGER DATA' }));
  const tab = runtime.sheets.find(sheet => sheet.name === 'goals');
  assert.deepEqual([tab.rows.length, tab.rows[0].slice(0, 3).join(' ')], [1, 'name kind account_id']);
});

test('the tab is reached only through getOrCreateSheet, reading never makes it, and the screen is not cached', () => {
  const core = ['goals-core.gs', 'goals-write.gs', 'goals-validation.gs'].map(file => fs.readFileSync(path.join(API, file), 'utf8')).join('\n');
  assert.equal(/getSheetByName/.test(core), false);
  assert.ok(core.includes('return getOrCreateSheet(GOALS_SHEET, GOAL_COLUMNS, { keyColumns: GOAL_KEY_COLUMNS });'));
  assert.ok(core.includes('if (existingSheet_(GOALS_SHEET) === null) return [];'));
  assert.equal(/cachedView_/.test(core), false);
  // Conversion goes through convert_ alone, at today's rate: no rate is written here.
  assert.equal(/rateOn_|ratePair_|\* ?\d+\.\d+/.test(core), false);
  assert.ok(fs.readFileSync(path.join(API, 'app-config.gs'), 'utf8').includes("const GOALS_SHEET               = 'goals';"));
});
