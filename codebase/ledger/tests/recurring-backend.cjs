// Task 12, server side: the recurring_transactions tab, when one falls in a
// month, whether it has happened, the three figures, and the rule that
// nothing is ever posted by itself.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime, API } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');   // a Monday; London is on GMT
const TODAY = '2026-12-21';
const MONTH = '2026-12';

// Rates in grams of gold: ₹5,573 is £48.46.
const GBP = 68.42, INR = 7868.30;

function setup() {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  const sheet = runtime.ctx.ratesSheet_();
  const headers = sheet.rows[0];
  [['2026-11-01', 'GBP', GBP], ['2026-11-01', 'INR', INR]].forEach(([rate_on, currency_code, rate]) => {
    const row = { rate_on, currency_code, rate, source: 'script', id: 'x', created_at: 'x', updated_at: 'x', deleted_at: '' };
    sheet.rows.push(headers.map(h => row[h] ?? ''));
  });
  runtime.ctx.bumpDataVersion_();
  const ids = {
    bank:    add(runtime, { name: 'Example Bank', opening_balance: '5000' }),
    savings: add(runtime, { name: 'Marcus', subtype_key: 'savings', opening_balance: '250' }),
    rupees:  add(runtime, { name: 'ICICI', subtype_key: 'savings', currency_code: 'INR', opening_balance: '100000' }),
    card:    add(runtime, { name: 'Barclaycard', subtype_key: 'credit-card', opening_balance: '-683' }),
    loan:    add(runtime, { name: 'Lendable', subtype_key: 'personal-loan', opening_balance: '-1594', terms: { interest_rate: '12.9', end_on: '2027-06-01' } }),
  };
  const post = body => { clock.now += 1000; return runtime.post(body); };
  return { runtime, clock, ids, post };
}
function add(runtime, fields) {
  const response = runtime.post({ action: 'create_account', name: 'Account', institution: '', subtype_key: 'current', currency_code: 'GBP',
    ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields });
  assert.equal(response.ok, true, JSON.stringify(response));
  return response.data.id;
}
const tab = (runtime, name) => runtime.sheets.find(sheet => sheet.name === name);
const objects = (runtime, name) => { if (tab(runtime, name) === undefined) return []; const [headers, ...rows] = tab(runtime, name).rows; return rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]]))); };
const saved = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
const view = (runtime, month = MONTH) => saved(runtime.get({ action: 'view_recurring', month }));
const figure = (data, key) => data.figures.find(f => f.key === key);
const rowOf = (data, name) => data.rows.find(row => row.name === name);
const itemOf = (data, name) => data.all.items.find(item => item.name === name);

// Refused with this code and a sentence; no tab and no data version changed.
function refused(runtime, body, code) {
  view(runtime);   // the tab exists before the snapshot
  const before = JSON.stringify(runtime.sheets.map(sheet => sheet.rows));
  const version = runtime.ctx.dataVersion_();
  const response = runtime.post(body);
  assert.equal(response.ok, false, JSON.stringify(response));
  assert.equal(response.error, code);
  assert.ok(response.message.length > 0 && !response.message.includes('_'), response.message);
  assert.equal(JSON.stringify(runtime.sheets.map(sheet => sheet.rows)), before);
  assert.equal(runtime.ctx.dataVersion_(), version);
  return response;
}

const monthly = (fields = {}) => ({ action: 'create_recurring', name: 'Rent - OldMill', subcategory_key: 'rent', amount: '1000', frequency: 'monthly', day_of_month: '1', start_on: '2026-08-01', end_on: '', ...fields });
const salary = ids => monthly({ name: 'Salary - Vega', subcategory_key: 'monthly-pay', to_account_id: ids.bank, amount: '6400', day_of_month: '24' });
const rent = (ids, fields = {}) => monthly({ from_account_id: ids.bank, ...fields });
const repayment = (ids, fields = {}) => monthly({ name: 'Lendable repayment', subcategory_key: 'debt-repayment', from_account_id: ids.bank, to_account_id: ids.loan, amount: '500', ...fields });
const confirm = (ids, id, fields = {}) => ({ action: 'create_transaction', subcategory_key: 'rent', from_account_id: ids.bank, from_amount: '1000', occurred_at: '2026-12-01T09:00', recurring_id: id, ...fields });

// ── occurrencesIn_ ────────────────────────────────────────────────────────────

// Arrays made inside the runtime belong to another realm: copy them to compare.
const occ = (ctx, recurring, month) => [...ctx.occurrencesIn_(recurring, month)];
const rule = fields => ({ frequency: 'monthly', day_of_month: 1, day_of_week: '', month_of_year: '', start_on: '2020-01-01', end_on: '', ...fields });

test('monthly on the 31st falls on the 30th in April, and on the 30th falls on the 29th in February 2028', () => {
  const { ctx } = gasRuntime();
  assert.deepEqual(occ(ctx, rule({ day_of_month: 31 }), '2027-04'), ['2027-04-30']);
  assert.deepEqual(occ(ctx, rule({ day_of_month: 31 }), '2027-05'), ['2027-05-31']);
  assert.deepEqual(occ(ctx, rule({ day_of_month: 30 }), '2028-02'), ['2028-02-29']);
  assert.deepEqual(occ(ctx, rule({ day_of_month: 30 }), '2027-02'), ['2027-02-28']);
  // The sheet may hand the day back as text.
  assert.deepEqual(occ(ctx, rule({ day_of_month: '5' }), '2027-02'), ['2027-02-05']);
});

test('monthly is clipped to start_on and end_on: no occurrence before it starts or after it ends', () => {
  const { ctx } = gasRuntime();
  // Starts mid-month, after its day: nothing that month, one the next.
  const late = rule({ day_of_month: 10, start_on: '2026-12-15' });
  assert.deepEqual(occ(ctx, late, '2026-12'), []);
  assert.deepEqual(occ(ctx, late, '2027-01'), ['2027-01-10']);
  assert.deepEqual(occ(ctx, late, '2026-11'), []);
  // Ends on the 10th, falls on the 15th: nothing in the end month.
  const ending = rule({ day_of_month: 15, end_on: '2026-12-10' });
  assert.deepEqual(occ(ctx, ending, '2026-11'), ['2026-11-15']);
  assert.deepEqual(occ(ctx, ending, '2026-12'), []);
  assert.deepEqual(occ(ctx, ending, '2027-01'), []);
  // The first and last day themselves count.
  assert.deepEqual(occ(ctx, rule({ day_of_month: 15, start_on: '2026-12-15', end_on: '2026-12-15' }), '2026-12'), ['2026-12-15']);
  // A date cell comes back from the sheet as a Date.
  assert.deepEqual(occ(ctx, rule({ day_of_month: 15, start_on: new Date('2026-12-01T00:00:00Z'), end_on: new Date('2026-12-20T00:00:00Z') }), '2026-12'), ['2026-12-15']);
  assert.deepEqual(occ(ctx, rule({ start_on: '' }), '2026-12'), []);
});

test('weekly on Monday in a month with five Mondays falls five times', () => {
  const { ctx } = gasRuntime();
  const mondays = rule({ frequency: 'weekly', day_of_month: '', day_of_week: 1 });
  assert.deepEqual(occ(ctx, mondays, '2026-11'), ['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30']);
  assert.equal(occ(ctx, mondays, '2026-12').length, 4);
  // 7 is Sunday.
  assert.deepEqual(occ(ctx, rule({ frequency: 'weekly', day_of_week: 7 }), '2026-12'), ['2026-12-06', '2026-12-13', '2026-12-20', '2026-12-27']);
  // Clipped like every other.
  assert.deepEqual(occ(ctx, rule({ frequency: 'weekly', day_of_week: 1, start_on: '2026-11-10', end_on: '2026-11-23' }), '2026-11'), ['2026-11-16', '2026-11-23']);
});

test('quarterly from March on the 1st falls in March, June, September and December only; yearly in April in April only', () => {
  const { ctx } = gasRuntime();
  const months = fields => Array.from({ length: 12 }, (_, i) => `2027-${String(i + 1).padStart(2, '0')}`).filter(month => occ(ctx, rule(fields), month).length > 0);
  assert.deepEqual(months({ frequency: 'quarterly', day_of_month: 1, month_of_year: 3 }), ['2027-03', '2027-06', '2027-09', '2027-12']);
  assert.deepEqual(months({ frequency: 'quarterly', day_of_month: 1, month_of_year: 11 }), ['2027-02', '2027-05', '2027-08', '2027-11']);
  assert.deepEqual(months({ frequency: 'yearly', day_of_month: 5, month_of_year: 4 }), ['2027-04']);
  assert.deepEqual(occ(ctx, rule({ frequency: 'yearly', day_of_month: 5, month_of_year: 4 }), '2027-04'), ['2027-04-05']);
  assert.deepEqual(occ(ctx, rule({ frequency: 'quarterly', day_of_month: 31, month_of_year: 3 }), '2027-06'), ['2027-06-30']);
  assert.deepEqual(occ(ctx, rule({ frequency: 'yearly', day_of_month: 29, month_of_year: 2 }), '2027-02'), ['2027-02-28']);
});

// ── create_recurring ──────────────────────────────────────────────────────────

test('create_recurring stores a template row and never a transaction', () => {
  const { runtime, ids, post } = setup();
  const data = saved(post(rent(ids, { notes: 'flat 2' })));
  assert.equal(data.message, 'Added Rent - OldMill.');
  const [row] = objects(runtime, 'recurring_transactions');
  assert.deepEqual([row.name, row.subcategory_key, row.from_account_id, row.to_account_id, row.amount, row.frequency, row.day_of_month, row.day_of_week, row.month_of_year, row.start_on, row.end_on, row.payee_id, row.is_active, row.notes, row.deleted_at],
    ['Rent - OldMill', 'rent', ids.bank, '', 1000, 'monthly', 1, '', '', '2026-08-01', '', '', true, 'flat 2', '']);
  assert.ok(row.id === data.id && row.created_at === row.updated_at);
  // The tab has every column of the specification, then the sync columns.
  assert.deepEqual([...tab(runtime, 'recurring_transactions').rows[0]], ['name', 'subcategory_key', 'from_account_id', 'to_account_id', 'amount', 'frequency', 'day_of_month',
    'day_of_week', 'month_of_year', 'start_on', 'end_on', 'payee_id', 'is_active', 'notes', 'request_id', 'skipped_on', 'not_matched', 'recorded_on', 'project_id', 'id', 'created_at', 'updated_at', 'deleted_at']);
  // Nothing was posted: no transaction, and the balance has not moved.
  assert.equal(objects(runtime, 'transactions').length, 0);
  assert.equal(runtime.ctx.balanceOf_(runtime.ctx.readAccounts_().find(a => a.id === ids.bank)), 5000);
  // Only the schedule fields the frequency needs are kept.
  saved(post(rent(ids, { name: 'Window cleaner', frequency: 'weekly', day_of_week: '5', day_of_month: '9', month_of_year: '3' })));
  saved(post(rent(ids, { name: 'Insurance', frequency: 'yearly', day_of_month: '5', month_of_year: '4', day_of_week: '2' })));
  const rows = objects(runtime, 'recurring_transactions');
  assert.deepEqual([rows[1].day_of_month, rows[1].day_of_week, rows[1].month_of_year], ['', 5, '']);
  assert.deepEqual([rows[2].day_of_month, rows[2].day_of_week, rows[2].month_of_year], [5, '', 4]);
});

test('field validation: each refusal has its code and writes nothing', () => {
  const { runtime, ids } = setup();
  refused(runtime, rent(ids, { name: '  ' }), 'recurring_name_required');
  for (const amount of ['', '0', '-5', 'abc']) refused(runtime, rent(ids, { amount }), 'recurring_amount_invalid');
  refused(runtime, rent(ids, { frequency: 'daily' }), 'recurring_schedule_invalid');
  refused(runtime, rent(ids, { frequency: '' }), 'recurring_schedule_invalid');
  for (const day of ['', '0', '32', '1.10', 'x']) refused(runtime, rent(ids, { day_of_month: day }), 'recurring_schedule_invalid');
  for (const day of ['', '0', '8']) refused(runtime, rent(ids, { frequency: 'weekly', day_of_week: day }), 'recurring_schedule_invalid');
  refused(runtime, rent(ids, { frequency: 'quarterly', month_of_year: '' }), 'recurring_schedule_invalid');
  refused(runtime, rent(ids, { frequency: 'yearly', month_of_year: '13' }), 'recurring_schedule_invalid');
  refused(runtime, rent(ids, { frequency: 'yearly', day_of_month: '', month_of_year: '4' }), 'recurring_schedule_invalid');
  refused(runtime, rent(ids, { start_on: '' }), 'recurring_dates_invalid');
  refused(runtime, rent(ids, { start_on: '2026-02-30' }), 'recurring_dates_invalid');
  refused(runtime, rent(ids, { end_on: 'soon' }), 'recurring_dates_invalid');
  refused(runtime, rent(ids, { start_on: '2026-08-01', end_on: '2026-07-31' }), 'recurring_dates_invalid');
  assert.equal(objects(runtime, 'recurring_transactions').length, 0);
});

test('an adjustment, a retired subcategory or an unknown one is refused: recurring_subcategory_invalid', () => {
  const { runtime, ids } = setup();
  refused(runtime, monthly({ subcategory_key: 'balance-increase', to_account_id: ids.bank }), 'recurring_subcategory_invalid');
  refused(runtime, monthly({ subcategory_key: 'balance-decrease', from_account_id: ids.bank }), 'recurring_subcategory_invalid');
  refused(runtime, rent(ids, { subcategory_key: 'no-such' }), 'recurring_subcategory_invalid');
  const sheet = tab(runtime, 'categories');
  sheet.rows[sheet.rows.findIndex(row => row.includes('rent'))][sheet.rows[0].indexOf('is_active')] = false;
  runtime.ctx.bumpDataVersion_();
  refused(runtime, rent(ids), 'recurring_subcategory_invalid');
});

test('the accounts follow the subcategory exactly as on a transaction: a debt repayment bank to bank is to_account_ineligible', () => {
  const { runtime, ids, post } = setup();
  refused(runtime, repayment(ids, { to_account_id: ids.savings }), 'to_account_ineligible');
  refused(runtime, repayment(ids, { from_account_id: ids.card }), 'from_account_ineligible');
  refused(runtime, repayment(ids, { to_account_id: '' }), 'to_account_required');
  refused(runtime, rent(ids, { from_account_id: '' }), 'from_account_required');
  refused(runtime, rent(ids, { to_account_id: ids.savings }), 'to_account_not_allowed');
  refused(runtime, { ...salary(ids), from_account_id: ids.bank }, 'from_account_not_allowed');
  refused(runtime, monthly({ subcategory_key: 'move-money', from_account_id: ids.bank, to_account_id: ids.bank }), 'same_account');
  // A closed account cannot be used.
  const closed = add(runtime, { name: 'Old account' });
  saved(post({ action: 'close_account', id: closed, updated_at: runtime.ctx.readAccounts_().find(a => a.id === closed).updated_at }));
  refused(runtime, rent(ids, { from_account_id: closed }), 'from_account_ineligible');
  // The right pair is accepted, and so is a transfer between two currencies.
  saved(post(repayment(ids)));
  saved(post(monthly({ name: 'Money to India', subcategory_key: 'move-money', from_account_id: ids.bank, to_account_id: ids.rupees, amount: '1465', day_of_month: '25' })));
});

test('a payee follows the transaction rules: a new name is added, a known one reused, and a transfer has none', () => {
  const { runtime, ids, post } = setup();
  const data = saved(post(rent(ids, { payee_name: 'OldMill Lettings' })));
  assert.equal(data.message, 'Added Rent - OldMill. New payee “OldMill Lettings” added.');
  const payee = objects(runtime, 'payees')[0];
  assert.deepEqual([payee.name, payee.is_active], ['OldMill Lettings', true]);
  assert.equal(objects(runtime, 'recurring_transactions')[0].payee_id, payee.id);
  saved(post(rent(ids, { name: 'Service charge', subcategory_key: 'service-charge', payee_name: ' oldmill lettings ' })));
  assert.equal(objects(runtime, 'payees').length, 1);
  assert.equal(objects(runtime, 'recurring_transactions')[1].payee_id, payee.id);
  refused(runtime, repayment(ids, { payee_name: 'Lendable' }), 'payee_not_allowed');
  refused(runtime, rent(ids, { payee_id: 'no-such' }), 'payee_invalid');
  refused(runtime, rent(ids, { payee_name: ' - ' }), 'payee_name_required');
  // A refused one adds no payee.
  refused(runtime, rent(ids, { payee_name: 'Somebody New', amount: '0' }), 'recurring_amount_invalid');
  assert.equal(objects(runtime, 'payees').length, 1);
});

// ── Status ────────────────────────────────────────────────────────────────────

test('an occurrence with a matching transaction is done and shows the actual amount; deleted, it is due again', () => {
  const { runtime, ids, post } = setup();
  const id = saved(post(rent(ids))).id;
  let row = rowOf(view(runtime), 'Rent - OldMill');
  assert.deepEqual([row.date, row.day, row.month_short, row.status, row.badge, row.amount_text, row.small_text], ['2026-12-01', '1', 'Dec', 'due', null, '−£1,000.00', 'expected']);
  assert.equal(row.line, 'Rent · Example Bank');
  // Due: Confirm is there with what the add form starts from.
  assert.deepEqual(row.confirm.prefill, { recurring_id: id, name: 'Rent - OldMill', subcategory_key: 'rent', from_account_id: ids.bank, to_account_id: '', amount: '1000.00', payee_name: '', project_id: '', description: 'Rent - OldMill', payee_hint: '', date: '2026-12-01', possible: null,
    occurred_at: '2026-12-01T09:00', note: 'Confirming Rent - OldMill, expected 1 Dec 2026. Change anything that was different, then save.', back_label: 'Back to Recurring' });
  assert.equal(row.confirm.label, 'Confirm');

  // Confirmed with a slightly different amount: the transaction carries the id.
  const tx = saved(post(confirm(ids, id, { from_amount: '1012.50', occurred_at: '2026-12-03T10:00' })));
  assert.equal(objects(runtime, 'transactions')[0].recurring_id, id);
  row = rowOf(view(runtime), 'Rent - OldMill');
  assert.deepEqual([row.status, row.badge, row.amount_text, row.small_text, row.confirm], ['done', { label: 'done', tone: 'positive' }, '−£1,000.00', 'actual £1,012.50', null]);
  assert.equal(runtime.ctx.matchOccurrence_({ id, frequency: 'monthly', subcategory_key: 'rent' }, '2026-12-01').id, tx.id);
  // Another month is not this one.
  assert.equal(runtime.ctx.matchOccurrence_({ id, frequency: 'monthly', subcategory_key: 'rent' }, '2026-11-01'), null);
  assert.equal(rowOf(view(runtime, '2026-11'), 'Rent - OldMill').status, 'due');

  // Editing the confirmed transaction keeps the link.
  const edited = saved(post({ action: 'update_transaction', id: tx.id, expected_updated_at: tx.transaction.updated_at, subcategory_key: 'rent', from_account_id: ids.bank, from_amount: '1015', occurred_at: '2026-12-03T10:00' }));
  assert.equal(objects(runtime, 'transactions')[0].recurring_id, id);
  assert.equal(rowOf(view(runtime), 'Rent - OldMill').small_text, 'actual £1,015.00');

  saved(post({ action: 'delete_transaction', id: tx.id, expected_updated_at: edited.transaction.updated_at }));
  row = rowOf(view(runtime), 'Rent - OldMill');
  assert.deepEqual([row.status, row.small_text, row.confirm === null], ['due', 'expected', false]);
  assert.equal(runtime.ctx.matchOccurrence_({ id, frequency: 'monthly', subcategory_key: 'rent' }, '2026-12-01'), null);
});

test('an occurrence dated tomorrow is upcoming, today is due, and next month everything is upcoming', () => {
  const { runtime, ids, post } = setup();
  saved(post(rent(ids, { name: 'Tomorrow', day_of_month: '22' })));
  saved(post(rent(ids, { name: 'Today', day_of_month: '21' })));
  saved(post(rent(ids, { name: 'Yesterday', day_of_month: '20' })));
  const data = view(runtime);
  assert.deepEqual(data.rows.map(row => [row.name, row.status]), [['Yesterday', 'due'], ['Today', 'due'], ['Tomorrow', 'upcoming']]);
  const tomorrow = rowOf(data, 'Tomorrow');
  assert.deepEqual([tomorrow.badge, tomorrow.confirm, tomorrow.small_text], [{ label: 'upcoming', tone: 'neutral' }, null, 'expected']);
  // Confirmed today: the add form's When stays on now.
  assert.equal(rowOf(data, 'Today').confirm.prefill.occurred_at, '');
  assert.deepEqual(view(runtime, '2027-01').rows.map(row => row.status), ['upcoming', 'upcoming', 'upcoming']);
  // In groups (0.99): what waits is open and the rest closed; where there is one group alone, it is open.
  const groups = data => JSON.parse(JSON.stringify(data.groups.map(group => [group.title, group.count_text, group.open])));
  assert.deepEqual(groups(data), [['To confirm', '2', true], ['Later this month', '1', false]]);
  assert.deepEqual(groups(view(runtime, '2027-01')), [['Expected', '3', true]]);
  assert.equal(data.today, TODAY);
});

test('a weekly one is done by a transaction in the same week, Monday to Sunday', () => {
  const { runtime, ids, post } = setup();
  const id = saved(post(rent(ids, { name: 'Cleaner', subcategory_key: 'groceries', amount: '30', frequency: 'weekly', day_of_week: '3', start_on: '2026-12-01' }))).id;
  // Wednesdays: 2, 9, 16, 23, 30. Paid on Friday the 11th: the week of the 9th.
  saved(post(confirm(ids, id, { subcategory_key: 'groceries', from_amount: '32', occurred_at: '2026-12-11T10:00' })));
  const rows = view(runtime).rows;
  assert.deepEqual(rows.map(row => [row.date, row.status]), [['2026-12-02', 'due'], ['2026-12-09', 'done'], ['2026-12-16', 'due'], ['2026-12-23', 'upcoming'], ['2026-12-30', 'upcoming']]);
  assert.equal(rows[1].small_text, 'actual £32.00');
  assert.ok(rows.every(row => row.line.includes('every week')));
  assert.equal(new Set(rows.map(row => row.key)).size, 5);
  assert.deepEqual({ ...runtime.ctx.occurrencePeriod_({ frequency: 'weekly' }, '2026-12-09') }, { from: '2026-12-07', to: '2026-12-13' });
});

test('create_transaction accepts recurring_id only for a recurring transaction that exists', () => {
  const { runtime, ids, post } = setup();
  const id = saved(post(rent(ids))).id;
  refused(runtime, confirm(ids, 'no-such'), 'recurring_not_found');
  assert.equal(objects(runtime, 'transactions').length, 0);
  saved(post(confirm(ids, id)));
  // Without one the column stays empty.
  saved(post(confirm(ids, '')));
  assert.deepEqual(objects(runtime, 'transactions').map(row => row.recurring_id), [id, '']);
});

// ── update_recurring, stop_recurring ──────────────────────────────────────────

const update = (item, fields = {}) => ({ action: 'update_recurring', id: item.id, expected_updated_at: item.updated_at, ...item.form, ...fields });

test('update_recurring replaces the row; a stale copy and an unknown id are refused', () => {
  const { runtime, ids, post } = setup();
  saved(post(rent(ids, { payee_name: 'OldMill Lettings' })));
  let item = itemOf(view(runtime), 'Rent - OldMill');
  assert.deepEqual(item.form, { name: 'Rent - OldMill', subcategory_key: 'rent', from_account_id: ids.bank, to_account_id: '', amount: '1000', frequency: 'monthly',
    day_of_month: '1', day_of_week: '', month_of_year: '', start_on: '2026-08-01', end_on: '', payee_name: 'OldMill Lettings', project_id: '' });
  assert.deepEqual([item.amount_locked, item.can_stop, item.line], [false, true, 'Rent · Example Bank · Monthly on the 1st']);
  const data = saved(post(update(item, { name: 'Rent', amount: '1050', day_of_month: '3', end_on: '2027-03-31' })));
  assert.equal(data.message, 'Saved Rent.');
  const row = objects(runtime, 'recurring_transactions')[0];
  assert.deepEqual([row.name, row.amount, row.day_of_month, row.end_on, row.id], ['Rent', 1050, 3, '2027-03-31', item.id]);
  assert.ok(row.updated_at > item.updated_at && row.updated_at === data.updated_at);
  // The payee stays when the form sends its name again; an empty name clears it.
  assert.equal(row.payee_id, objects(runtime, 'payees')[0].id);
  refused(runtime, update(item, { name: 'Again' }), 'stale_write');
  refused(runtime, { ...update(item), id: 'no-such' }, 'recurring_not_found');
  item = itemOf(view(runtime), 'Rent');
  assert.equal(item.line, 'Rent · Example Bank · Monthly on the 3rd · ends 31 Mar 2027');
  refused(runtime, update(item, { amount: '0' }), 'recurring_amount_invalid');
  saved(post(update(item, { payee_name: '' })));
  assert.equal(objects(runtime, 'recurring_transactions')[0].payee_id, '');
});

test('the amount cannot change after one confirmation: recurring_amount_locked says to stop and re-add', () => {
  const { runtime, ids, post } = setup();
  const id = saved(post(rent(ids))).id;
  const tx = saved(post(confirm(ids, id)));
  let item = itemOf(view(runtime), 'Rent - OldMill');
  assert.equal(item.amount_locked, true);
  assert.match(item.locked_reason, /stop this one and add another/);
  const response = refused(runtime, update(item, { amount: '1100' }), 'recurring_amount_locked');
  assert.match(response.message, /Stop it from today and add a new one/);
  // Everything else may still change, and the same amount is not a change.
  saved(post(update(item, { name: 'Rent - flat', amount: '1,000.00', day_of_month: '2' })));
  assert.deepEqual(objects(runtime, 'recurring_transactions').map(row => [row.name, row.amount]), [['Rent - flat', 1000]]);
  // With its only confirmation deleted it is free again.
  saved(post({ action: 'delete_transaction', id: tx.id, expected_updated_at: tx.transaction.updated_at }));
  item = itemOf(view(runtime), 'Rent - flat');
  assert.equal(item.amount_locked, false);
  saved(post(update(item, { amount: '1100' })));
  assert.equal(objects(runtime, 'recurring_transactions')[0].amount, 1100);
});

test('stop_recurring ends it today: still listed in past months and this one, absent from next month', () => {
  const { runtime, ids, post } = setup();
  saved(post(rent(ids)));
  saved(post(rent(ids, { name: 'Gym', subcategory_key: 'groceries', amount: '30', day_of_month: '28' })));
  const item = itemOf(view(runtime), 'Rent - OldMill');
  refused(runtime, { action: 'stop_recurring', id: item.id, expected_updated_at: 'old' }, 'stale_write');
  refused(runtime, { action: 'stop_recurring', id: 'no-such', expected_updated_at: item.updated_at }, 'recurring_not_found');
  const data = saved(post({ action: 'stop_recurring', id: item.id, expected_updated_at: item.updated_at }));
  assert.deepEqual([data.end_on, data.message], [TODAY, 'Rent - OldMill ends today. Past months still show it.']);
  const row = objects(runtime, 'recurring_transactions')[0];
  assert.deepEqual([row.end_on, row.is_active, row.deleted_at], [TODAY, true, '']);
  assert.ok(rowOf(view(runtime, '2026-11'), 'Rent - OldMill') !== undefined);
  assert.ok(rowOf(view(runtime, '2026-12'), 'Rent - OldMill') !== undefined);
  assert.equal(rowOf(view(runtime, '2027-01'), 'Rent - OldMill'), undefined);
  assert.ok(rowOf(view(runtime, '2027-01'), 'Gym') !== undefined);
  // One that falls later this month is gone from this month too.
  const gym = itemOf(view(runtime), 'Gym');
  saved(post({ action: 'stop_recurring', id: gym.id, expected_updated_at: gym.updated_at }));
  assert.equal(rowOf(view(runtime), 'Gym'), undefined);
  // It is still in the list of everything, and cannot be stopped twice.
  const stopped = itemOf(view(runtime), 'Rent - OldMill');
  assert.deepEqual([stopped.can_stop, stopped.line], [false, 'Rent · Example Bank · Monthly on the 1st · ends 21 Dec 2026']);
  refused(runtime, { action: 'stop_recurring', id: stopped.id, expected_updated_at: stopped.updated_at }, 'recurring_stopped');
});

// ── Figures ───────────────────────────────────────────────────────────────────

test('the figures: salary 6,400, rent 1,000, a repayment 500 and a transfer to savings 200 give income 6,400, commitments 1,500, left 4,900', () => {
  const { runtime, ids, post } = setup();
  saved(post(salary(ids)));
  saved(post(rent(ids)));
  saved(post(repayment(ids)));
  saved(post(monthly({ name: 'To savings', subcategory_key: 'move-money', from_account_id: ids.bank, to_account_id: ids.savings, amount: '200', day_of_month: '26' })));
  const data = view(runtime);
  assert.deepEqual(data.figures.map(f => [f.key, f.label, f.amount, f.text, f.tone]), [
    ['income', 'Expected income', '6400.00', '£6,400', 'pos'],
    ['commitments', 'Commitments', '1500.00', '£1,500', ''],
    ['left', 'Left after commitments', '4900.00', '£4,900', ''],
  ]);
  assert.equal(figure(data, 'commitments').note, 'bills and debt repayments');
  // By date, each with its sign: income +, spending −, a transfer none.
  assert.deepEqual(data.rows.map(row => [row.day, row.name, row.amount_text, row.tone, row.line]), [
    ['1', 'Lendable repayment', '£500.00', '', 'Debt repayment · Example Bank → Lendable'],
    ['1', 'Rent - OldMill', '−£1,000.00', '', 'Rent · Example Bank'],
    ['24', 'Salary - Vega', '+£6,400.00', 'pos', 'Monthly pay · Example Bank'],
    ['26', 'To savings', '£200.00', '', 'Move money · Example Bank → Marcus'],
  ]);
  assert.deepEqual([data.count, data.month, data.month_label, data.sub, data.how.lines[0]], [4, '2026-12', 'December 2026', '4 expected \u00b7 2 to confirm', 'Nothing is posted until you confirm it.']);   // facts on the line, the rule behind the disclosure (0.46)
  // A confirmed item still counts as expected, at its expected amount.
  saved(post(confirm(ids, itemOf(data, 'Rent - OldMill').id, { from_amount: '1040' })));
  assert.equal(figure(view(runtime), 'commitments').amount, '1500.00');
  // Commitments above income: the figure is red.
  saved(post(rent(ids, { name: 'School fees', amount: '6000', day_of_month: '15' })));
  const short = figure(view(runtime), 'left');
  assert.deepEqual([short.amount, short.text, short.tone], ['-1100.00', '−£1,100', 'neg']);
  // A month it does not fall in is not counted.
  saved(post(rent(ids, { name: 'Insurance', amount: '300', frequency: 'yearly', day_of_month: '5', month_of_year: '4' })));
  assert.equal(figure(view(runtime), 'commitments').amount, '7500.00');
  assert.equal(figure(view(runtime, '2027-04'), 'commitments').amount, '7800.00');
});

test('an INR commitment is converted for the figure and shown in INR in its row', () => {
  const { runtime, ids, post } = setup();
  saved(post(monthly({ name: 'Service charge - Rose Villa', subcategory_key: 'service-charge', from_account_id: ids.rupees, amount: '5573', day_of_month: '10' })));
  saved(post(monthly({ name: 'Rent received - Rose Villa', subcategory_key: 'rent-received', to_account_id: ids.rupees, amount: '37000' })));
  const data = view(runtime);
  const expected = Number((5573 * GBP / INR).toFixed(2));   // 48.46
  assert.equal(expected, 48.46);
  assert.deepEqual([figure(data, 'commitments').amount, figure(data, 'commitments').text], ['48.46', '£48']);
  assert.equal(figure(data, 'income').amount, (37000 * GBP / INR).toFixed(2));
  assert.equal(rowOf(data, 'Service charge - Rose Villa').amount_text, '−₹5,573.00');
  assert.equal(rowOf(data, 'Rent received - Rose Villa').amount_text, '+₹37,000.00');
  assert.equal(data.note, '');
  // In rupees the same figures are the rupee amounts.
  saved(post({ action: 'update_setting', key: 'display_currency', value: 'INR' }));
  assert.equal(figure(view(runtime), 'commitments').text, '₹5,573');
});

test('a currency with no rate is left out of the figures with a note, and the row is still shown', () => {
  const { runtime, ids, post } = setup();
  const sheet = tab(runtime, 'exchange_rates');
  sheet.rows.splice(1);
  runtime.ctx.bumpDataVersion_();
  saved(post(monthly({ name: 'Service charge', subcategory_key: 'service-charge', from_account_id: ids.rupees, amount: '5573' })));
  saved(post(rent(ids)));
  const data = view(runtime);
  assert.equal(figure(data, 'commitments').amount, '1000.00');
  assert.match(data.note, /no exchange rate for INR/);
  assert.equal(rowOf(data, 'Service charge').amount_text, '−₹5,573.00');
});

// ── Payees ────────────────────────────────────────────────────────────────────

test('merging a payee used by a recurring row points the row at the survivor; a payee on a recurring row is retired, not removed', () => {
  const { runtime, ids, post } = setup();
  saved(post(rent(ids, { payee_name: 'Oak Hill' })));
  saved(post(rent(ids, { name: 'Service charge', subcategory_key: 'service-charge', payee_name: 'OldMill Lettings' })));
  const payee = name => objects(runtime, 'payees').find(row => row.name === name);
  const listed = name => saved(runtime.get({ action: 'view_payees' })).rows.find(row => row.name === name);
  // Never on a transaction, but expected again: it is in use.
  const row = listed('Oak Hill');
  assert.deepEqual(row.actions.map(action => [action.key, action.label]), [['edit', 'Edit'], ['merge', 'Merge'], ['transactions', 'Transactions'], ['explore', 'Explore'], ['retire', 'Retire']]);
  assert.match(row.line, /on 1 recurring transaction/);
  assert.match(row.retire.ask, /^Retire Oak Hill\?/);

  const from = payee('Oak Hill'), into = payee('OldMill Lettings');
  const data = saved(post({ action: 'merge_payee', from_id: from.id, into_id: into.id, expected_updated_at: from.updated_at }));
  assert.deepEqual([data.moved, data.moved_recurring], [0, 1]);
  const rows = objects(runtime, 'recurring_transactions');
  assert.deepEqual(rows.map(r => r.payee_id), [into.id, into.id]);
  assert.ok(rows[0].updated_at > rows[0].created_at);
  assert.equal(itemOf(view(runtime), 'Rent - OldMill').form.payee_name, 'OldMill Lettings');
  assert.match(listed('OldMill Lettings').line, /on 2 recurring transactions/);

  // Retiring keeps it on the rows that have it, and an edit of such a row keeps it too.
  const retired = saved(post({ action: 'retire_payee', id: into.id, expected_updated_at: payee('OldMill Lettings').updated_at }));
  assert.equal(retired.removed, false);
  const item = itemOf(view(runtime), 'Rent - OldMill');
  const { payee_name, ...fields } = item.form;
  saved(post({ action: 'update_recurring', id: item.id, expected_updated_at: item.updated_at, ...fields, name: 'Rent' }));
  assert.equal(objects(runtime, 'recurring_transactions')[0].payee_id, into.id);
  // The prefill for Confirm carries the payee's name.
  assert.equal(rowOf(view(runtime), 'Rent').confirm.prefill.payee_name, 'OldMill Lettings');
});

// ── The rest of the payload ───────────────────────────────────────────────────

test('view_recurring sends what the form draws: subcategories without adjustments, the frequencies, and where Ends starts for a debt', () => {
  const { runtime, ids } = setup();
  const data = view(runtime);
  const form = data.form;
  const categories = runtime.ctx.categoryIndex_();
  assert.ok(form.subcategory_keys.length > 0 && form.subcategory_keys.every(key => categories[key].kind_key !== 'adjustment'));
  assert.ok(['monthly-pay', 'rent', 'debt-repayment', 'move-money'].every(key => form.subcategory_keys.includes(key)));
  assert.deepEqual(form.kinds.map(kind => kind.kind_key), ['spending', 'income', 'transfer']);
  assert.deepEqual(form.frequencies.map(f => [f.value, f.fields]), [['monthly', ['day_of_month']], ['weekly', ['day_of_week']], ['quarterly', ['day_of_month', 'month_of_year']], ['yearly', ['day_of_month', 'month_of_year']]]);
  assert.deepEqual([form.weekdays.length, form.weekdays[0], form.months.length, form.months[11]], [7, { value: '1', label: 'Monday' }, 12, { value: '12', label: 'December' }]);
  assert.deepEqual(form.defaults, { frequency: 'monthly', day_of_month: '1', day_of_week: '1', month_of_year: '12', start_on: TODAY, end_on: '' });
  // The loan has terms with an end date; the card has none.
  assert.deepEqual(form.ends_by_account, { [ids.loan]: '2027-06-01' });
  // Nothing set up: the empty state says what to do.
  assert.deepEqual([data.rows, data.all.items, data.count], [[], [], 0]);
  assert.match(data.empty_text, /^Nothing is set up yet\./);
  assert.deepEqual(data.actions, [{ key: 'edit', label: 'Edit', icon: 'pencil' }]);
  // An unreadable month is this month.
  assert.equal(saved(runtime.get({ action: 'view_recurring', month: 'x' })).month, MONTH);
  assert.equal(saved(runtime.get({ action: 'view_recurring' })).month, MONTH);
});

test('one whose category was retired or whose account was closed is flagged and cannot be confirmed until it is edited', () => {
  const { runtime, ids, post } = setup();
  const old = add(runtime, { name: 'Old account' });
  saved(post(rent(ids, { name: 'Old rent', from_account_id: old })));
  saved(post({ action: 'close_account', id: old, updated_at: runtime.ctx.readAccounts_().find(a => a.id === old).updated_at }));
  const data = view(runtime);
  const row = rowOf(data, 'Old rent');
  assert.deepEqual([row.status, row.confirm, row.badge], ['due', null, { label: 'needs editing', tone: 'warning' }]);
  assert.match(itemOf(data, 'Old rent').note, /account.* closed/);
});

test('a row switched off in the sheet expects nothing new and keeps what happened', () => {
  const { runtime, ids, post } = setup();
  const id = saved(post(rent(ids))).id;
  saved(post(confirm(ids, id, { occurred_at: '2026-11-02T09:00' })));
  const sheet = tab(runtime, 'recurring_transactions');
  sheet.rows[1][sheet.rows[0].indexOf('is_active')] = false;
  runtime.ctx.bumpDataVersion_();
  assert.deepEqual(view(runtime, '2026-11').rows.map(row => row.status), ['done']);
  assert.deepEqual(view(runtime, '2026-12').rows, []);
  assert.equal(figure(view(runtime, '2026-12'), 'commitments').amount, '0.00');
});

test('view_months offers the twelve months ahead once something recurring is set up, so the month ahead can be looked at', () => {
  const { runtime, ids, post } = setup();
  const months = () => saved(runtime.get({ action: 'view_months' })).months.map(option => option.month);
  assert.deepEqual(months(), ['2026-12']);
  saved(post(rent(ids)));
  assert.deepEqual([months().length, months()[0], months().at(-2), months().at(-1)], [13, '2027-12', '2027-01', '2026-12']);
  assert.equal(saved(runtime.get({ action: 'view_months' })).current, '2026-12');
});

test('Categories offers Recurring on income, spending and transfers that are in use, never on an adjustment', () => {
  const { runtime } = setup();
  const rows = saved(runtime.get({ action: 'view_categories' })).rows;
  for (const row of rows) assert.equal(row.actions.includes('recurring'), row.kind_key !== 'adjustment', row.subcategory_key);
  assert.ok(rows.every(row => !row.actions_later.includes('recurring')));
});

test('the router knows the four actions behind sign-in, each change bumps the data version, and the version is task 12 or later', () => {
  const { runtime, ids, post } = setup();
  const [major, minor] = runtime.get({ action: 'ping' }).data.version.split('.').map(Number);
  assert.ok(major > 0 || minor >= 12);
  assert.equal(runtime.post({ action: 'view_recurring', month: MONTH }).error, 'unknown_action');
  assert.equal(runtime.anon.get({ action: 'view_recurring', month: MONTH }).error, 'auth');
  for (const action of ['create_recurring', 'update_recurring', 'stop_recurring']) {
    assert.equal(runtime.get({ action }).error, 'unknown_action');
    assert.equal(runtime.anon.post({ action }).error, 'auth');
  }
  let version = runtime.ctx.dataVersion_();
  view(runtime);
  assert.equal(runtime.ctx.dataVersion_(), version);
  saved(post(rent(ids)));
  assert.equal(runtime.ctx.dataVersion_(), ++version);
  const item = itemOf(view(runtime), 'Rent - OldMill');
  saved(post(update(item, { name: 'Rent' })));
  assert.equal(runtime.ctx.dataVersion_(), ++version);
  // Each new code has a sentence of its own.
  for (const code of ['recurring_name_required', 'recurring_amount_invalid', 'recurring_schedule_invalid', 'recurring_dates_invalid', 'recurring_subcategory_invalid', 'recurring_amount_locked', 'recurring_not_found', 'recurring_stopped']) {
    const sentence = runtime.ctx.errorMessage_(code);
    assert.ok(!sentence.toLowerCase().startsWith('recurring ') && !sentence.includes('_'), code);
  }
  for (const file of ['recurring-core.gs', 'recurring-view.gs', 'recurring-validation.gs', 'recurring-schema.gs']) {
    const source = fs.readFileSync(path.join(API, file), 'utf8');
    assert.equal(/rateOn_\(|getSheetByName|UrlFetchApp|ScriptApp/.test(source), false, file);
  }
  // Nothing in these files writes a transaction, and no amount reaches the log.
  for (const file of ['recurring-core.gs', 'recurring-view.gs']) assert.equal(/transactionsSheet_\(|createTransaction_\(/.test(fs.readFileSync(path.join(API, file), 'utf8')), false, file);
  assert.equal(runtime.logs.some(line => /1000|6400/.test(line.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ''))), false);
});
