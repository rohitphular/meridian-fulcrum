// Version 0.23, server side of the browser review: a create whose answer was
// lost is not made twice (recurring items, accounts, beneficiaries), an amount
// may be typed the way people write one, the rows that cannot be changed say
// so, the valuation form says where it starts, and the forms get their length
// limits from the server.
const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime, Sheet } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');
const ID = '3f2b8c1e-5a47-4d0b-9c6e-0123456789ab';
const OTHER = '9a1b2c3d-4e5f-4a6b-8c7d-ba9876543210';

function setup(options = {}) {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock, ...options });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  const sheet = runtime.ctx.ratesSheet_();
  const headers = sheet.rows[0];
  [['2026-07-01', 'GBP', 68.42], ['2026-07-01', 'INR', 7868.30]].forEach(([rate_on, currency_code, rate], index) => {
    const row = { rate_on, currency_code, rate, source: 'script', id: '00000000-0000-4000-8000-' + String(index).padStart(12, '0'), created_at: '2026-07-01T00:00:00.000Z', updated_at: '2026-07-01T00:00:00.000Z', deleted_at: '' };
    sheet.rows.push(headers.map(h => row[h] ?? ''));
  });
  runtime.ctx.bumpDataVersion_();
  const post = body => { clock.now += 1000; return runtime.post(body); };
  const ok = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const account = fields => ok(post({ action: 'create_account', name: 'Account', institution: '', subtype_key: 'current', currency_code: 'GBP',
    ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields })).id;
  const get = params => ok(runtime.get(params));
  return { runtime, clock, post, ok, account, get };
}
const tab = (runtime, name) => runtime.sheets.find(sheet => sheet.name === name);
const objects = (runtime, name) => { const sheet = tab(runtime, name); if (sheet === undefined) return []; const [headers, ...rows] = sheet.rows; return rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]]))); };

// ── 1. A create whose answer was lost ─────────────────────────────────────────

test('a recurring item saved again with the same request id is answered with the row it already is, and nothing is added', () => {
  const s = setup();
  const bank = s.account({ name: 'Example Bank', opening_balance: '1000' });
  const rent = { action: 'create_recurring', name: 'Rent', subcategory_key: 'rent', from_account_id: bank, amount: '950', frequency: 'monthly', day_of_month: '1', start_on: '2026-12-01', request_id: ID };
  const first = s.ok(s.post(rent));
  assert.equal(first.already_saved, undefined);
  // The answer was lost; Save is pressed again, the second time with another amount typed.
  const again = s.ok(s.post(rent));
  const changed = s.ok(s.post({ ...rent, amount: '975', request_id: ID.toUpperCase() }));
  for (const answer of [again, changed]) {
    assert.deepEqual([answer.id, answer.updated_at, answer.already_saved, answer.message], [first.id, first.updated_at, true, 'Already saved.']);
  }
  const rows = objects(s.runtime, 'recurring_transactions');
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].request_id, rows[0].amount], [ID, 950]);
  assert.equal(s.get({ action: 'view_recurring', month: '2026-12' }).all.items.length, 1);
  // Another draft is another item; one sent without an id is always new.
  s.ok(s.post({ ...rent, name: 'Rent again', request_id: OTHER }));
  s.ok(s.post({ ...rent, name: 'Rent a third time', request_id: '' }));
  assert.equal(objects(s.runtime, 'recurring_transactions').length, 3);
  // An id that is not one is refused before anything is read or written.
  const bad = s.post({ ...rent, request_id: 'not-an-id' });
  assert.deepEqual([bad.ok, bad.error], [false, 'request_id_invalid']);
  assert.equal(objects(s.runtime, 'recurring_transactions').length, 3);
});

test('the request id is the last column of the recurring tab, and a tab made before it gets the column without moving a cell', () => {
  const s = setup();
  // (skipped_on came after it, in 0.42, and not_matched and recorded_on in 0.43, and project_id in 0.61: each is added the same way, after everything the tab already has.)
  const columns = ['name', 'subcategory_key', 'from_account_id', 'to_account_id', 'amount', 'frequency', 'day_of_month', 'day_of_week', 'month_of_year', 'start_on', 'end_on', 'payee_id', 'is_active', 'notes', 'request_id', 'skipped_on', 'not_matched', 'recorded_on', 'project_id'];
  // A tab as version 0.22 left it: every column but request_id, with a row in it.
  const before = columns.filter(name => !['request_id', 'skipped_on', 'not_matched', 'recorded_on', 'project_id'].includes(name)).concat(['id', 'created_at', 'updated_at', 'deleted_at']);
  const old = { name: 'Gym', subcategory_key: 'groceries', from_account_id: '', to_account_id: '', amount: 30, frequency: 'monthly', day_of_month: 5, start_on: '2026-01-01', is_active: true,
    id: OTHER, created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z', deleted_at: '' };
  s.runtime.sheets.push(new Sheet('recurring_transactions', [before, before.map(name => old[name] ?? '')]));
  const bank = s.account({ name: 'Example Bank' });
  s.ok(s.post({ action: 'create_recurring', name: 'Rent', subcategory_key: 'rent', from_account_id: bank, amount: '950', frequency: 'monthly', day_of_month: '1', start_on: '2026-12-01', request_id: ID }));
  const sheet = tab(s.runtime, 'recurring_transactions');
  assert.deepEqual(sheet.rows[0], [...before, 'request_id', 'skipped_on', 'not_matched', 'recorded_on', 'project_id']);
  assert.deepEqual(sheet.rows[1].slice(0, before.length), before.map(name => old[name] ?? ''));
  const rows = objects(s.runtime, 'recurring_transactions');
  assert.deepEqual(rows.map(row => [row.name, row.request_id ?? '']), [['Gym', ''], ['Rent', ID]]);
});

test('an account or a beneficiary created again with the same request id is not refused for its name: it was already saved', () => {
  const s = setup();
  const body = { action: 'create_account', name: 'Monzo', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '10', request_id: ID };
  const first = s.ok(s.post(body));
  assert.deepEqual([first.already_saved, first.message], [undefined, 'Account added.']);
  const again = s.ok(s.post(body));
  assert.deepEqual([again.id, again.already_saved, again.message], [first.id, true, 'Already saved.']);
  assert.equal(objects(s.runtime, 'accounts').length, 1);
  // Without the id, or with another one, the name is taken as it always was.
  for (const request_id of ['', OTHER]) assert.equal(s.post({ ...body, request_id }).error, 'account_name_taken');
  assert.equal(s.post({ ...body, name: 'Other', request_id: 'x' }).error, 'request_id_invalid');

  const person = { action: 'create_beneficiary', beneficiary_value: 'Asha', request_id: OTHER };
  const added = s.ok(s.post(person));
  assert.equal(added.message, 'Added Asha. Set the relationship when you know it.');
  const repeat = s.ok(s.post(person));
  assert.deepEqual([repeat.beneficiary_key, repeat.already_saved, repeat.message], [added.beneficiary_key, true, 'Already saved.']);
  assert.equal(s.post({ ...person, request_id: '' }).error, 'beneficiary_key_taken');
  assert.equal(objects(s.runtime, 'beneficiaries').filter(row => row.beneficiary_value === 'Asha').length, 1);
});

// ── 2. Amounts as people write them ───────────────────────────────────────────

test('an amount may lead with a currency sign, and a point may have nothing before it or nothing after it', () => {
  const s = setup();
  const bank = s.account({ name: 'Example Bank', opening_balance: '1000' });
  const amount = text => s.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: bank, from_amount: text, occurred_at: '2026-12-10T12:00' });
  const good = { '.5': '0.50', '1.': '1.00', '0.': '0.00', '£5': '5.00', '£ 5': '5.00', ' £5.25 ': '5.25', '£1,234.56': '1234.56', '₹1,23,456': '123456.00', '$.5': '0.50', '€12.': '12.00', '1,234.': '1234.00' };
  for (const [text, stored] of Object.entries(good)) {
    const response = amount(text);
    if (stored === '0.00') { assert.deepEqual([response.error, response.message], ['amount_invalid', 'Enter an amount greater than zero.'], text); continue; }
    assert.equal(s.ok(response).transaction.from_amount, stored, text);
  }
  // What the app writes can be typed back: an opening balance copied from the screen.
  const opening = text => s.post({ action: 'create_account', name: 'N ' + text, institution: '', subtype_key: 'personal-loan', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: text });
  for (const text of ['\u2212£1,510.00', '-£1,510', '£-1,510.00']) s.ok(opening(text));
  assert.deepEqual(objects(s.runtime, 'accounts').filter(row => String(row.name).startsWith('N ')).map(row => row.opening_balance), [-1510, -1510, -1510]);

  // Still refused, by the field's own code and with a sentence that says how to write one.
  const before = objects(s.runtime, 'transactions').length;
  for (const text of ['12,50', '1,2,3', '1,00', ',5', '5,', '1 000', '.', '-.', '£', '££5', '5£', '5 GBP', 'GBP5', '-£-5', '£5£', '£ 1 000', '1.2.3', '..5', '1e3', '+5', 'abc']) {
    const response = amount(text);
    assert.deepEqual([response.ok, response.error, response.message], [false, 'amount_invalid', 'Enter a number like 12.50: a full stop for the pennies, and commas only between thousands.'], text);
  }
  for (const text of ['.555', '£1.005', '0.001']) assert.equal(amount(text).error, 'amount_decimals', text);
  for (const text of ['£1000000000000', '₹1,00,00,00,00,00,000']) assert.equal(amount(text).error, 'amount_too_large', text);
  // Empty is the field's own sentence, as before.
  assert.equal(amount('').message, 'Enter an amount greater than zero.');
  assert.equal(objects(s.runtime, 'transactions').length, before);
  // A currency sign belongs to money: a rate or a share is still a bare number.
  assert.equal(s.runtime.ctx.parseNumber_('£5'), null);
  assert.deepEqual([s.runtime.ctx.parseNumber_('.5'), s.runtime.ctx.parseNumber_('1.'), s.runtime.ctx.parseNumber_('-.25')], [0.5, 1, -0.25]);
});

test('the rate hint in the browser reads an amount exactly as the server does', async () => {
  const s = setup();
  const { readAmount } = await import(path.join(__dirname, '../app/core/implied-rate.js'));
  const texts = ['5', ' 5 ', '5.5', '.5', '1.', '0.', '1,234.56', '12,34,567.89', '1,00,000', '£5', '£ 5', '-£5', '£-5', '\u2212£1,510.00', '₹1,23,456', '$.5', '€12.', '007',
    '12,50', '1,2,3', '1,00', ',5', '5,', '1 000', '.', '-.', '£', '££5', '5£', '5 GBP', '-£-5', '1.2.3', '1e3', '+5', 'abc', '', '   ', '１２', '١٢',
    '.555', '1.005', '0.001', '1000000000000', '999999999999.99', '10000000000', '9999999999.99', '99999999999999999999999', '1,00,00,00,00,00,000'];
  for (const text of texts) {
    const server = s.runtime.ctx.moneyField_(text, 'x');
    const browser = readAmount(text);
    assert.equal(Number.isNaN(browser), server.ok !== true, text);
    if (server.ok === true) assert.equal(browser, server.value, text);
  }
});

// ── 3. What cannot be changed says so ─────────────────────────────────────────

test('a row of a closed account carries the sentence that says it cannot be changed; every other row carries none', () => {
  const s = setup();
  const bank = s.account({ name: 'Example Bank', opening_balance: '1000' }), savings = s.account({ name: 'Old Saver', subtype_key: 'savings' });
  const move = (from, to, at) => s.ok(s.post({ action: 'create_transaction', subcategory_key: 'move-money', from_account_id: from, from_amount: '100', to_account_id: to, to_amount: '100', occurred_at: at })).id;
  const into = move(bank, savings, '2026-12-05T10:00'), back = move(savings, bank, '2026-12-06T10:00');
  const shop = s.ok(s.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: bank, from_amount: '5', occurred_at: '2026-12-07T10:00' })).id;
  const rows = () => Object.fromEntries(s.get({ action: 'view_transactions', month: '2026-12' }).days.flatMap(day => day.rows).map(row => [row.id, row.locked_text]));
  assert.deepEqual(rows(), { [into]: '', [back]: '', [shop]: '' });
  const view = s.get({ action: 'view_accounts' });
  const updatedAt = view.groups.flatMap(group => group.accounts).find(row => row.id === savings).updated_at;
  s.ok(s.post({ action: 'close_account', id: savings, updated_at: updatedAt }));
  const closed = 'Old Saver is closed, so this transaction can no longer be changed or deleted.';
  assert.deepEqual(rows(), { [into]: closed, [back]: closed, [shop]: '' });
});

test('the valuation form says the earliest day it takes: the app\u2019s first day, then the cut-off once history has left the sheet', () => {
  const s = setup();
  s.account({ name: 'ISA', subtype_key: 'stocks-shares' });
  assert.deepEqual(s.get({ action: 'view_accounts' }).valuation_form, { date_label: 'Valued on', value_label: 'Worth today', earliest_on: '2000-01-01', hint: '' });
  // A checkpoint at 1 September: history before it has left the sheet.
  const bank = s.get({ action: 'view_accounts' }).groups.flatMap(group => group.accounts)[0].id;
  const sheet = s.runtime.ctx.checkpointsSheet_();
  s.runtime.ctx.appendObject_(sheet, s.runtime.ctx.stampCreate_({ account_id: bank, checkpoint_on: '2026-09-01', balance: 0 }));
  s.runtime.ctx.forgetCheckpoints_();
  s.runtime.ctx.bumpDataVersion_();
  assert.deepEqual(s.get({ action: 'view_accounts' }).valuation_form,
    { date_label: 'Valued on', value_label: 'Worth today', earliest_on: '2026-09-01', hint: 'On or after 1 Sep 2026: earlier history has left the sheet.' });
});

// ── 4. Length limits ──────────────────────────────────────────────────────────

test('every screen with a text field is sent the limits the server enforces, and the server refuses one character more', () => {
  const s = setup();
  const limits = { ...s.runtime.ctx.textLimits_() };
  const sent = [s.get({ action: 'get_options' }).limits, s.get({ action: 'view_payees' }).limits, s.get({ action: 'view_beneficiaries' }).limits];
  for (const list of sent) assert.deepEqual(list, limits);
  assert.deepEqual([limits.name, limits.institution, limits.description, limits.area], [80, 80, 200, 80]);
  const name = 'N'.repeat(limits.name);
  s.ok(s.post({ action: 'create_beneficiary', beneficiary_value: name }));
  const long = s.post({ action: 'create_beneficiary', beneficiary_value: name + 'x' });
  assert.deepEqual([long.error, long.message], ['text_too_long', 'The name can be at most 80 characters.']);
});
