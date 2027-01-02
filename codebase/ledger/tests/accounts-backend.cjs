// Task 05, server side: accounts, their terms and valuations, balances and net worth.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');   // a Monday
const TODAY = '2026-12-21';

// A runtime with the lookups seeded and ₹115 to the pound today.
function setup({ rates = true } = {}) {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  if (rates) {
    const sheet = runtime.ctx.ratesSheet_();
    const headers = sheet.rows[0];
    [['2026-12-21', 'GBP', 68.42], ['2026-12-21', 'INR', 7868.30]].forEach(([rate_on, currency_code, rate]) => {
      const row = { rate_on, currency_code, rate, source: 'script', id: 'x', created_at: 'x', updated_at: 'x', deleted_at: '' };
      sheet.rows.push(headers.map(h => row[h] ?? ''));
    });
    runtime.ctx.bumpDataVersion_();
  }
  return runtime;
}
const tab = (runtime, name) => runtime.sheets.find(sheet => sheet.name === name);
const objects = (runtime, name) => {
  const sheet = tab(runtime, name);
  if (!sheet) return [];
  const [headers, ...rows] = sheet.rows;
  return rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]])));
};
const account = fields => ({
  action: 'create_account', name: 'Example Bank Bank', institution: 'Example Bank Bank', subtype_key: 'current', currency_code: 'GBP',
  ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields,
});
function add(runtime, fields) {
  const response = runtime.post(account(fields));
  assert.equal(response.ok, true, JSON.stringify(response));
  return response.data.id;
}
const view = runtime => runtime.get({ action: 'view_accounts' }).data;
const shown = (runtime, id) => view(runtime).groups.flatMap(group => group.accounts).find(row => row.id === id);
const stored = (runtime, id) => objects(runtime, 'accounts').find(row => row.id === id);
const refused = (response, code) => { assert.equal(response.ok, false, JSON.stringify(response)); assert.equal(response.error, code); assert.ok(response.message.length > 0); };
// What the edit form would send back for a stored account.
const edit = (runtime, id, fields) => {
  const row = shown(runtime, id);
  return { action: 'update_account', id, updated_at: row.updated_at, ...row.form, terms: {}, ...fields };
};

test('a current account in pounds opening at 127.91 is saved and has that balance', () => {
  const runtime = setup();
  const id = add(runtime, { opening_balance: '127.91' });
  const row = stored(runtime, id);
  assert.deepEqual([row.name, row.subtype_key, row.currency_code, row.ownership_percent, row.opening_balance, row.is_active, row.tracking_from, row.closed_on, row.deleted_at],
    ['Example Bank Bank', 'current', 'GBP', 100, 127.91, true, '2026-07-24', '', '']);
  assert.match(row.id, /^[0-9a-f-]{36}$/);
  assert.equal(runtime.ctx.balanceOf_(row), 127.91);
  const line = shown(runtime, id);
  assert.deepEqual([line.balance, line.value, line.value_text, line.small_text, line.line, line.icon], ['127.91', '127.91', '£127.91', '', 'Example Bank Bank · Current', 'bank']);
  assert.equal(objects(runtime, 'account_terms').length, 0);
  assert.equal(typeof line.balance, 'string');   // money never leaves as a float
});

test('a personal loan with a rate and an end date makes one accounts row and one terms row', () => {
  const runtime = setup();
  const id = add(runtime, { name: 'Everyday Lending', subtype_key: 'personal-loan', opening_balance: '−1510', terms: { interest_rate: '105.9', end_on: '2027-06-09', term_months: '' } });
  assert.equal(objects(runtime, 'accounts').length, 1);
  const terms = objects(runtime, 'account_terms');
  assert.equal(terms.length, 1);
  assert.deepEqual([terms[0].account_id, terms[0].interest_rate, terms[0].end_on, terms[0].term_months, terms[0].rate_type, terms[0].deleted_at], [id, 105.9, '2027-06-09', '', '', '']);
  assert.match(terms[0].id, /^[0-9a-f-]{36}$/);
  assert.equal(stored(runtime, id).opening_balance, -1510);
  assert.equal(shown(runtime, id).value_text, '−£1,510.00');
  assert.deepEqual(shown(runtime, id).form.terms, { interest_rate: '105.9', rate_type: '', credit_limit: '', statement_day: '', original_principal: '', term_months: '', end_on: '2027-06-09', linked_account_id: '' });
});

test('a loan opening above zero is refused and nothing is written to either tab', () => {
  const runtime = setup();
  refused(runtime.post(account({ name: 'Loan', subtype_key: 'personal-loan', opening_balance: '50', terms: { interest_rate: '10' } })), 'account_opening_sign');
  assert.equal(objects(runtime, 'accounts').length, 0);
  assert.equal(objects(runtime, 'account_terms').length, 0);
});

test('a bank account opening below zero is refused', () => {
  const runtime = setup();
  refused(runtime.post(account({ opening_balance: '-1' })), 'account_opening_sign');
  refused(runtime.post(account({ subtype_key: 'property', opening_balance: '-0.01' })), 'account_opening_sign');
  assert.equal(objects(runtime, 'accounts').length, 0);
  // Zero is fine on both sides.
  add(runtime, { opening_balance: '0' });
  add(runtime, { name: 'Loan', subtype_key: 'personal-loan', opening_balance: '0' });
});

test('a second active account with the same name, whatever its case or spacing, is refused', () => {
  const runtime = setup();
  add(runtime, {});
  refused(runtime.post(account({ name: ' example bank bank ' })), 'account_name_taken');
  assert.equal(objects(runtime, 'accounts').length, 1);
});

test('the name of a closed account can be used again', () => {
  const runtime = setup();
  const id = add(runtime, {});
  assert.equal(runtime.post({ action: 'close_account', id, updated_at: shown(runtime, id).updated_at }).ok, true);
  add(runtime, { name: 'example bank bank' });
  assert.equal(objects(runtime, 'accounts').length, 2);
});

test('gold, an unknown currency and a retired one are not account currencies', () => {
  const runtime = setup();
  refused(runtime.post(account({ currency_code: 'XAU' })), 'account_currency_invalid');
  refused(runtime.post(account({ currency_code: 'USD' })), 'account_currency_invalid');
  refused(runtime.post(account({ currency_code: '' })), 'account_currency_invalid');
  assert.equal(objects(runtime, 'accounts').length, 0);
  assert.deepEqual(runtime.get({ action: 'get_options' }).data.account_form.currencies.map(c => c.value), ['GBP', 'INR']);
});

test('a property worth ₹1,25,00,000 owned 50% is valued in full and contributes ₹62,50,000', () => {
  const runtime = setup();
  const id = add(runtime, { name: 'Rose Villa', subtype_key: 'property', currency_code: 'INR', ownership_percent: '50', opening_balance: '12500000' });
  const row = stored(runtime, id);
  assert.equal(runtime.ctx.valueOf_(row), 12500000);
  assert.equal(runtime.ctx.netWorthContribution_(row, TODAY, 'INR'), 6250000);
  let line = shown(runtime, id);
  assert.equal(line.value_text, '₹1,25,00,000.00');
  assert.equal(line.contribution, (6250000 / 115).toFixed(2));
  // What is yours of it is under the amount; the share itself is said when the row is pressed (1.0).
  assert.equal(line.small_text, '£54,348 yours');
  assert.deepEqual(line.flags, []);
  assert.ok(line.facts.some(fact => fact.label === 'Yours' && fact.text === '50%') && line.facts.every(fact => fact.text !== ''));
  runtime.post({ action: 'update_setting', key: 'display_currency', value: 'INR' });
  line = shown(runtime, id);
  assert.equal(line.contribution, '6250000.00');
  assert.equal(line.small_text, '₹62,50,000 yours');
  assert.equal(view(runtime).net_worth.text, '₹62,50,000');
});

test('an investment with 9,745 put in and valued at 8,900 is worth 8,900, a loss of 845', () => {
  const runtime = setup();
  const id = add(runtime, { name: 'Trading212', institution: 'Trading212', subtype_key: 'stocks-shares', opening_balance: '9745' });
  assert.equal(runtime.post({ action: 'create_valuation', account_id: id, valued_on: '2026-12-01', value: '8900', note: 'broker app' }).ok, true);
  const row = stored(runtime, id);
  assert.equal(runtime.ctx.balanceOf_(row), 9745);
  assert.equal(runtime.ctx.valueOf_(row), 8900);
  const line = shown(runtime, id);
  assert.deepEqual([line.balance, line.value, line.gain, line.value_text, line.small_text], ['9745.00', '8900.00', '-845.00', '£8,900.00', 'paid in £9,745']);
  assert.equal(line.line, 'Trading212 · Stocks & Shares · valued 1 Dec 2026 · loss £845');
  assert.equal(view(runtime).net_worth.amount, '8900.00');
  const valuation = objects(runtime, 'account_valuations')[0];
  assert.deepEqual([valuation.account_id, valuation.valued_on, valuation.value, valuation.note], [id, '2026-12-01', 8900, 'broker app']);
});

test('of two valuations the later date wins, whatever the order they were added in', () => {
  for (const order of [['2026-09-01', '2026-11-01'], ['2026-11-01', '2026-09-01']]) {
    const runtime = setup();
    const id = add(runtime, { name: 'Zerodha', subtype_key: 'stocks-shares', opening_balance: '100' });
    const worth = { '2026-09-01': '150', '2026-11-01': '120' };
    for (const day of order) assert.equal(runtime.post({ action: 'create_valuation', account_id: id, valued_on: day, value: worth[day] }).ok, true);
    assert.equal(runtime.ctx.valueOf_(stored(runtime, id)), 120);
    assert.equal(shown(runtime, id).value, '120.00');
    // The value on an earlier date is the valuation that was the latest then.
    assert.equal(runtime.ctx.valueOf_(stored(runtime, id), '2026-10-15'), 150);
    assert.equal(runtime.ctx.valueOf_(stored(runtime, id), '2026-08-01'), 100);
    assert.equal(objects(runtime, 'account_valuations').length, 2);
  }
});

test('a second valuation for the same day corrects that day and adds no row', () => {
  const runtime = setup();
  const id = add(runtime, { name: 'Zerodha', subtype_key: 'stocks-shares', opening_balance: '100' });
  runtime.post({ action: 'create_valuation', account_id: id, valued_on: '2026-12-01', value: '150' });
  const first = objects(runtime, 'account_valuations')[0];
  runtime.post({ action: 'create_valuation', account_id: id, valued_on: '2026-12-01', value: '175.50' });
  const rows = objects(runtime, 'account_valuations');
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].id, rows[0].value], [first.id, 175.5]);
  assert.ok(rows[0].updated_at > first.updated_at);
  assert.equal(shown(runtime, id).value, '175.50');
});

test('net worth adds a pound account and a rupee account in the display currency at today\'s rate', () => {
  const runtime = setup();
  const gbp = add(runtime, { opening_balance: '1000' });
  const inr = add(runtime, { name: 'ICICI Bank', currency_code: 'INR', opening_balance: '230000' });
  const debt = add(runtime, { name: 'Card', subtype_key: 'credit-card', opening_balance: '-500' });
  const expected = 1000 + runtime.ctx.convert_(230000, 'INR', 'GBP', TODAY) - 500;
  assert.equal(expected.toFixed(2), '2500.00');
  const data = view(runtime);
  assert.equal(data.net_worth.amount, '2500.00');
  assert.equal(data.net_worth.text, '£2,500');
  assert.deepEqual(data.groups.map(g => [g.type_key, g.type_value, g.total, g.total_text, g.accounts.length]), [
    ['cash-bank', 'Cash & Bank', '3000.00', '£3,000', 2], ['investment', 'Investments', '0.00', '£0', 0], ['liability', 'Liabilities', '-500.00', '−£500', 1]]);
  assert.equal(shown(runtime, inr).small_text, '£2,000 in GBP');
  assert.equal(shown(runtime, gbp).small_text, '');
  assert.equal(runtime.ctx.netWorthContribution_(stored(runtime, debt), TODAY), -500);
  assert.equal(data.display_currency, 'GBP');
  assert.equal(data.today, TODAY);
  assert.equal(data.note, '');
});

test('an account in a currency with no rate yet is shown, left out of the totals, and the screen says so', () => {
  const runtime = setup({ rates: false });
  add(runtime, { opening_balance: '100' });
  const inr = add(runtime, { name: 'ICICI Bank', currency_code: 'INR', opening_balance: '5000' });
  const data = view(runtime);
  assert.equal(data.net_worth.amount, '100.00');
  assert.ok(data.note.includes('INR'));
  assert.deepEqual([shown(runtime, inr).contribution, shown(runtime, inr).small_text, shown(runtime, inr).value_text], ['', 'no rate for INR yet', '₹5,000.00']);
  assert.throws(() => runtime.ctx.netWorthContribution_(stored(runtime, inr), TODAY), error => error.message === 'no_rate');
});

test('closing an account that still owes 50 is refused, with the balance in the message', () => {
  const runtime = setup();
  const id = add(runtime, { name: 'Salad Money', subtype_key: 'personal-loan', opening_balance: '-50' });
  const response = runtime.post({ action: 'close_account', id, updated_at: shown(runtime, id).updated_at });
  refused(response, 'account_not_settled');
  assert.ok(response.message.includes('−£50.00') && response.message.includes('Salad Money'), response.message);
  assert.deepEqual([stored(runtime, id).is_active, stored(runtime, id).closed_on], [true, '']);
});

test('closing at a balance of zero keeps the row, marks it closed and takes it out of the forms', () => {
  const runtime = setup();
  const id = add(runtime, { opening_balance: '0' });
  const keep = add(runtime, { name: 'Cash' , subtype_key: 'cash' });
  assert.deepEqual(runtime.get({ action: 'get_options' }).data.accounts.map(a => a.id), [id, keep]);
  const before = stored(runtime, id).updated_at;
  const response = runtime.post({ action: 'close_account', id, updated_at: before });
  // Since 0.47 a change also says which tabs it wrote to (`changed`), so the page forgets only what was made from them.
  assert.deepEqual(response, { ok: true, data: { id, closed_on: TODAY, message: 'Example Bank Bank is closed. Its history stays.' }, changed: ['accounts'] });
  const row = stored(runtime, id);
  assert.deepEqual([row.is_active, row.closed_on, row.deleted_at], [false, TODAY, '']);
  assert.ok(row.updated_at > before);
  assert.equal(objects(runtime, 'accounts').length, 2);
  assert.deepEqual(runtime.get({ action: 'get_options' }).data.accounts.map(a => a.id), [keep]);
  assert.equal(shown(runtime, id), undefined);
  // A closed account takes no more changes.
  refused(runtime.post({ action: 'close_account', id, updated_at: row.updated_at }), 'account_closed');
  refused(runtime.post({ ...account({}), action: 'update_account', id, updated_at: row.updated_at }), 'account_closed');
  refused(runtime.post({ action: 'close_account', id: 'nope', updated_at: 'x' }), 'account_not_found');
});

test('an update or a close carrying an old updated_at is refused as stale', () => {
  const runtime = setup();
  const id = add(runtime, {});
  const old = edit(runtime, id, { name: 'Example Bank' });
  assert.equal(runtime.post(edit(runtime, id, { name: 'Example Bank Current' })).ok, true);
  refused(runtime.post(old), 'stale_write');
  refused(runtime.post({ ...old, updated_at: '' }), 'stale_write');
  refused(runtime.post({ action: 'close_account', id, updated_at: old.updated_at }), 'stale_write');
  assert.equal(stored(runtime, id).name, 'Example Bank Current');
  refused(runtime.post({ ...old, id: 'missing' }), 'account_not_found');
});

test('get_options lists active accounts and, for each scope, the ones it allows', () => {
  const runtime = setup();
  const bank = add(runtime, {});
  const card = add(runtime, { name: 'Barclaycard', subtype_key: 'credit-card', opening_balance: '-10' });
  const loan = add(runtime, { name: 'Reena', subtype_key: 'personal-loan' });
  const closed = add(runtime, { name: 'Old loan', subtype_key: 'personal-loan' });
  const flat = add(runtime, { name: 'Flat', subtype_key: 'property', currency_code: 'INR' });
  runtime.post({ action: 'close_account', id: closed, updated_at: shown(runtime, closed).updated_at });
  const options = runtime.get({ action: 'get_options' }).data;
  assert.deepEqual(JSON.parse(JSON.stringify(options.accounts)), [
    { id: bank, name: 'Example Bank Bank', subtype_key: 'current', currency_code: 'GBP', project_id: '' },
    { id: flat, name: 'Flat', subtype_key: 'property', currency_code: 'INR', project_id: '' },
    { id: card, name: 'Barclaycard', subtype_key: 'credit-card', currency_code: 'GBP', project_id: '' },
    { id: loan, name: 'Reena', subtype_key: 'personal-loan', currency_code: 'GBP', project_id: '' },
  ]);
  const ids = key => options.account_scopes.find(scope => scope.scope_key === key).account_ids;
  assert.deepEqual(ids('liability'), [card, loan]);
  assert.deepEqual(ids('bank'), [bank]);
  assert.deepEqual(ids('payment'), [bank, card]);
  assert.deepEqual(ids('investment'), [flat]);
  assert.equal(ids('any').length, 4);
  // Categories shows the same counts.
  const scopes = Object.fromEntries(runtime.get({ action: 'view_categories' }).data.scopes.map(s => [s.scope_value, [s.accounts_count, s.accounts_text]]));
  assert.deepEqual(scopes['Any debt'], [2, '2 accounts']);
  assert.deepEqual(scopes['Bank & cash'], [1, '1 account']);
  assert.deepEqual(scopes['Any account'], [4, '4 accounts']);
});

test('get_options carries the account form: types, currencies, term fields per subtype, hints and defaults', () => {
  const runtime = setup();
  const flat = add(runtime, { name: 'Flat', subtype_key: 'property', currency_code: 'INR' });
  const form = JSON.parse(JSON.stringify(runtime.get({ action: 'get_options' }).data.account_form));
  assert.deepEqual(form.types.map(t => [t.type_key, t.type_value, t.subtypes.length]), [['cash-bank', 'Cash & Bank', 3], ['investment', 'Investments', 5], ['liability', 'Liabilities', 5]]);
  const fields = Object.fromEntries(form.types.flatMap(t => t.subtypes).map(s => [s.subtype_key, s.term_fields]));
  assert.deepEqual(fields, {
    current: [], savings: ['interest_rate', 'rate_type'], cash: [], 'stocks-shares': [], property: [], pension: [],
    'fixed-deposit': ['interest_rate', 'original_principal', 'term_months', 'end_on'], 'precious-metals': [],
    'credit-card': ['interest_rate', 'credit_limit', 'statement_day'],
    'personal-loan': ['interest_rate', 'original_principal', 'term_months', 'end_on'],
    'family-loan': ['interest_rate', 'original_principal', 'end_on'],
    mortgage: ['interest_rate', 'rate_type', 'original_principal', 'term_months', 'end_on', 'linked_account_id'],
    bnpl: ['interest_rate', 'credit_limit', 'statement_day'],
  });
  assert.ok(form.types[2].opening_hint.includes('negative'));
  assert.notEqual(form.types[0].opening_hint, form.types[2].opening_hint);
  assert.deepEqual(form.term_fields.map(f => [f.key, f.input]), [['interest_rate', 'decimal'], ['rate_type', 'choice'], ['credit_limit', 'decimal'], ['statement_day', 'integer'],
    ['original_principal', 'decimal'], ['term_months', 'integer'], ['end_on', 'date'], ['linked_account_id', 'account']]);
  assert.deepEqual(form.term_fields[1].options, [{ value: '', label: 'Not set' }, { value: 'fixed', label: 'Fixed' }, { value: 'variable', label: 'Variable' }]);
  assert.deepEqual(form.term_fields[7].options, [{ value: '', label: 'Not set' }, { value: flat, label: 'Flat' }]);
  assert.deepEqual(form.defaults, { subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', opening_balance: '0', project_id: '' });
  assert.deepEqual(form.project, { label: 'Project', hint: 'There are no projects yet.', add_label: 'Add a project', options: [{ value: '', label: 'None', closed: false }] }, 'with no project the field stands on None, with the way to add one (0.69)');
  for (const text of [form.tracking_hint, form.ownership_hint]) assert.ok(text.length > 0);
  // The line under Terms is each subtype's own (0.42, accounts-fixes-backend.cjs).
  assert.equal(form.types.every(type => type.subtypes.every(subtype => subtype.terms_hint.length > 0)), true);
});

test('balanceOf_ is opening + received − sent over transactions that are not deleted', () => {
  const runtime = setup();
  const bank = add(runtime, { opening_balance: '100' });
  const card = add(runtime, { name: 'Card', subtype_key: 'credit-card', opening_balance: '-663', terms: { credit_limit: '700' } });
  assert.deepEqual(JSON.parse(JSON.stringify(runtime.ctx.readTransactions_())), []);
  assert.equal(tab(runtime, 'transactions').rows.length, 1);   // task 06: the tab is real, and empty
  runtime.ctx.readTransactions_ = () => [
    { from_account_id: card, from_amount: 20, to_account_id: '', to_amount: '', deleted_at: '' },      // spend on the card
    { from_account_id: bank, from_amount: 100, to_account_id: card, to_amount: 100, deleted_at: '' },  // pay the card
    { from_account_id: '', from_amount: '', to_account_id: bank, to_amount: 6400.1, deleted_at: '' },  // salary
    { from_account_id: bank, from_amount: 9999, to_account_id: '', to_amount: '', deleted_at: '2026-12-01T00:00:00.000Z' },
  ];
  assert.equal(runtime.ctx.balanceOf_(stored(runtime, card)), -583);
  assert.equal(runtime.ctx.balanceOf_(stored(runtime, bank)), 6400.1);
  assert.equal(runtime.ctx.hasTransactions_(stored(runtime, bank)), true);
  assert.equal(shown(runtime, card).value_text, '−£583.00');
});

test('flags: above zero, negative and over the limit', () => {
  const runtime = setup();
  const bank = add(runtime, { opening_balance: '10' });
  const card = add(runtime, { name: 'Card', subtype_key: 'credit-card', opening_balance: '-900', terms: { credit_limit: '700' } });
  const loan = add(runtime, { name: 'Loan', subtype_key: 'personal-loan', ownership_percent: '50' });
  const keys = id => shown(runtime, id).flags.map(flag => flag.key);
  assert.deepEqual([keys(bank), keys(card), keys(loan)], [[], ['over_limit'], []]);
  assert.deepEqual([shown(runtime, bank).alert, shown(runtime, card).alert, shown(runtime, loan).alert], [false, true, false]);
  runtime.ctx.readTransactions_ = () => [
    { from_account_id: bank, from_amount: 25, to_account_id: loan, to_amount: 25, deleted_at: '' },
    { from_account_id: '', from_amount: '', to_account_id: card, to_amount: 200, deleted_at: '' },
  ];
  // The function was swapped under the server: nothing told it the sheet changed (0.47), so say so.
  runtime.ctx.bumpDataVersion_();
  assert.deepEqual([keys(bank), keys(card), keys(loan)], [['negative'], [], ['above_zero']]);   // the card owes exactly its limit
  assert.equal(shown(runtime, bank).alert, true);
  for (const flag of shown(runtime, loan).flags) assert.ok(flag.label.length > 0);
});

test('type and currency are fixed once the account has transactions; the rest can still change', () => {
  const runtime = setup();
  const id = add(runtime, { opening_balance: '10' });
  assert.deepEqual([shown(runtime, id).locked_fields, shown(runtime, id).locked_reason], [[], '']);
  assert.equal(runtime.post(edit(runtime, id, { subtype_key: 'savings', currency_code: 'INR' })).ok, true);
  runtime.ctx.readTransactions_ = () => [{ from_account_id: id, from_amount: 1, to_account_id: '', to_amount: '', deleted_at: '' }];
  assert.deepEqual(shown(runtime, id).locked_fields, ['subtype_key', 'currency_code']);
  assert.ok(shown(runtime, id).locked_reason.length > 0);
  refused(runtime.post(edit(runtime, id, { subtype_key: 'current' })), 'account_in_use');
  refused(runtime.post(edit(runtime, id, { currency_code: 'GBP' })), 'account_in_use');
  assert.equal(runtime.post(edit(runtime, id, { name: 'Renamed', institution: 'ICICI' })).ok, true);
  assert.deepEqual([stored(runtime, id).name, stored(runtime, id).subtype_key, stored(runtime, id).currency_code], ['Renamed', 'savings', 'INR']);
});

test('a goal or a checked statement fixes the currency as well, a deleted one too', () => {
  const runtime = setup();
  const id = add(runtime, { opening_balance: '10' }), free = add(runtime, { name: 'Free', opening_balance: '10' });
  const sheet = runtime.ctx.goalsSheet_();
  const goal = runtime.ctx.appendObject_(sheet, runtime.ctx.stampCreate_({ name: 'Pot', kind: 'save', account_id: id, target_amount: 20, start_amount: 10, currency_code: 'GBP' }));
  const locked = () => {
    assert.deepEqual(shown(runtime, id).locked_fields, ['subtype_key', 'currency_code']);
    assert.match(shown(runtime, id).locked_reason, /a goal or a checked statement/);
    refused(runtime.post(edit(runtime, id, { currency_code: 'INR' })), 'account_in_use');
  };
  locked();
  runtime.ctx.writeObject_(sheet, runtime.ctx.stampUpdate_(Object.assign(goal, { deleted_at: '2026-12-21T09:00:00.000Z' })));
  locked();
  assert.deepEqual(shown(runtime, free).locked_fields, []);
  assert.equal(runtime.post(edit(runtime, free, { currency_code: 'INR' })).ok, true);
});

test('an update changes the row in place, keeps terms that were not sent and clears one sent empty', () => {
  const runtime = setup();
  const id = add(runtime, { name: 'Card', subtype_key: 'credit-card', opening_balance: '-10', terms: { interest_rate: '24.9', credit_limit: '3000', statement_day: '15' } });
  const before = stored(runtime, id);
  assert.equal(runtime.post(edit(runtime, id, { name: 'Barclaycard', ownership_percent: '', opening_balance: '-20.56', terms: { credit_limit: '3500', statement_day: '' } })).ok, true);
  const after = stored(runtime, id);
  assert.equal(objects(runtime, 'accounts').length, 1);
  assert.deepEqual([after.id, after.name, after.opening_balance, after.ownership_percent, after.created_at], [before.id, 'Barclaycard', -20.56, 100, before.created_at]);
  assert.ok(after.updated_at > before.updated_at);
  const terms = objects(runtime, 'account_terms');
  assert.equal(terms.length, 1);
  assert.deepEqual([terms[0].interest_rate, terms[0].credit_limit, terms[0].statement_day], [24.9, 3500, '']);
  // No terms sent: the terms row is not touched. Terms given later to an account without any: a row is made.
  const stamp = terms[0].updated_at;
  runtime.post(edit(runtime, id, {}));
  assert.equal(objects(runtime, 'account_terms')[0].updated_at, stamp);
  const bank = add(runtime, { name: 'Saver', subtype_key: 'savings' });
  runtime.post(edit(runtime, bank, { terms: { interest_rate: '', rate_type: '' } }));
  assert.equal(objects(runtime, 'account_terms').length, 1);
  runtime.post(edit(runtime, bank, { terms: { interest_rate: '4.1', rate_type: 'variable' } }));
  assert.equal(objects(runtime, 'account_terms').length, 2);
  assert.deepEqual([shown(runtime, bank).form.terms.interest_rate, shown(runtime, bank).form.terms.rate_type], ['4.1', 'variable']);
});

test('each account rule is refused with its own code and nothing is written', () => {
  const runtime = setup();
  const cases = [
    [{ name: '   ' }, 'account_name_required'],
    [{ name: undefined }, 'account_name_required'],
    [{ subtype_key: 'piggy-bank' }, 'account_subtype_invalid'],
    [{ subtype_key: 'constructor' }, 'account_subtype_invalid'],
    [{ subtype_key: '' }, 'account_subtype_invalid'],
    [{ ownership_percent: '101' }, 'account_ownership_invalid'],
    [{ ownership_percent: '-1' }, 'account_ownership_invalid'],
    [{ ownership_percent: 'half' }, 'account_ownership_invalid'],
    [{ tracking_from: '' }, 'account_tracking_invalid'],
    [{ tracking_from: '2026-12-22' }, 'account_tracking_invalid'],   // tomorrow
    [{ tracking_from: '2026-02-30' }, 'account_tracking_invalid'],
    [{ tracking_from: 'yesterday' }, 'account_tracking_invalid'],
    [{ tracking_from: '2026-07-24T09:30' }, 'account_tracking_invalid'],
    [{ opening_balance: '' }, 'account_opening_invalid'],
    [{ opening_balance: '=1+1' }, 'account_opening_invalid'],
    [{ opening_balance: '1e3' }, 'account_opening_invalid'],
    [{ opened_on: 'soon' }, 'account_opened_invalid'],
  ];
  for (const [fields, code] of cases) refused(runtime.post(account(fields)), code);
  // The standard's order: a missing name is reported before a bad type, a bad type before a bad share.
  refused(runtime.post(account({ name: '', subtype_key: 'x', ownership_percent: '500' })), 'account_name_required');
  refused(runtime.post(account({ subtype_key: 'x', ownership_percent: '500' })), 'account_subtype_invalid');
  assert.equal(objects(runtime, 'accounts').length, 0);
  // Today is allowed, a day is stored as a day, and grouping commas are read.
  const id = add(runtime, { tracking_from: '2026-12-21', opening_balance: '1,250.5', opened_on: '2020-01-31', notes: ' joint with R ' });
  assert.deepEqual([stored(runtime, id).tracking_from, stored(runtime, id).opening_balance, stored(runtime, id).opened_on, stored(runtime, id).notes], ['2026-12-21', 1250.5, '2020-01-31', 'joint with R']);
  assert.equal(shown(runtime, id).form.tracking_from, '2026-12-21');
});

test('a retired subtype cannot be chosen for a new account but stays on the one that has it', () => {
  const runtime = setup();
  const id = add(runtime, { name: 'Klarna', subtype_key: 'bnpl' });
  const sheet = tab(runtime, 'account_types');
  const headers = sheet.rows[0];
  sheet.rows.find(r => r[headers.indexOf('subtype_key')] === 'bnpl')[headers.indexOf('is_active')] = false;
  runtime.ctx.bumpDataVersion_();
  refused(runtime.post(account({ name: 'Clearpay', subtype_key: 'bnpl' })), 'account_subtype_invalid');
  assert.equal(runtime.post(edit(runtime, id, { name: 'Klarna UK' })).ok, true);
  assert.equal(shown(runtime, id).form.subtype_value, 'Buy Now Pay Later');
});

test('terms that are not valid are refused and nothing is written', () => {
  const runtime = setup();
  const bank = add(runtime, {});
  const flat = add(runtime, { name: 'Flat', subtype_key: 'property', currency_code: 'INR' });
  const bad = [
    { interest_rate: 'high' }, { interest_rate: '-1' }, { credit_limit: 'abc' }, { credit_limit: '-5' }, { original_principal: '=2' },
    { statement_day: '0' }, { statement_day: '32' }, { statement_day: '1.10' }, { term_months: '0' }, { term_months: '2.5' },
    { rate_type: 'floating' }, { end_on: '2027-13-01' }, { end_on: 'June' },
    { linked_account_id: bank }, { linked_account_id: 'nope' },
  ];
  for (const terms of bad) refused(runtime.post(account({ name: 'Mortgage', subtype_key: 'mortgage', terms })), 'terms_invalid');
  refused(runtime.post(account({ name: 'Mortgage', subtype_key: 'mortgage', terms: 'x' })), 'terms_invalid');
  assert.equal(objects(runtime, 'accounts').length, 2);
  assert.equal(objects(runtime, 'account_terms').length, 0);
  const id = add(runtime, { name: 'Mortgage', subtype_key: 'mortgage', opening_balance: '-100', terms: { rate_type: 'fixed', statement_day: '31', term_months: '300', linked_account_id: flat } });
  assert.equal(objects(runtime, 'account_terms')[0].linked_account_id, flat);
  // A property cannot secure itself.
  refused(runtime.post(edit(runtime, flat, { terms: { linked_account_id: flat } })), 'terms_invalid');
  assert.equal(shown(runtime, id).form.terms.linked_account_id, flat);
});

test('a valuation needs an investment, a value of zero or more and a day that is not in the future', () => {
  const runtime = setup();
  const bank = add(runtime, {});
  const loan = add(runtime, { name: 'Loan', subtype_key: 'personal-loan' });
  const fund = add(runtime, { name: 'Fund', subtype_key: 'pension' });
  const gone = add(runtime, { name: 'Sold', subtype_key: 'stocks-shares' });
  runtime.post({ action: 'close_account', id: gone, updated_at: shown(runtime, gone).updated_at });
  const bad = [
    { account_id: bank, valued_on: TODAY, value: '10' }, { account_id: loan, valued_on: TODAY, value: '10' },
    { account_id: gone, valued_on: TODAY, value: '10' }, { account_id: 'nope', valued_on: TODAY, value: '10' }, { valued_on: TODAY, value: '10' },
    { account_id: fund, valued_on: TODAY, value: '-1' }, { account_id: fund, valued_on: TODAY, value: '' }, { account_id: fund, valued_on: TODAY, value: 'lots' },
    { account_id: fund, valued_on: '2026-12-22', value: '10' }, { account_id: fund, valued_on: '', value: '10' }, { account_id: fund, valued_on: '21/12/2026', value: '10' },
  ];
  // Each rule has its own code since 0.42, in the order of `bad`.
  const codes = ['valuation_not_investment', 'valuation_not_investment', 'account_closed', 'account_not_found', 'account_not_found',
    'valuation_value_invalid', 'valuation_value_invalid', 'valuation_value_invalid', 'valuation_date_future', 'valuation_date_invalid', 'valuation_date_invalid'];
  bad.forEach((fields, index) => refused(runtime.post({ action: 'create_valuation', ...fields }), codes[index]));
  assert.equal(objects(runtime, 'account_valuations').length, 0);
  assert.equal(runtime.post({ action: 'create_valuation', account_id: fund, valued_on: TODAY, value: '0' }).ok, true);
  assert.equal(shown(runtime, fund).value, '0.00');
  assert.deepEqual([shown(runtime, fund).actions, shown(runtime, bank).actions], [['edit', 'valuation', 'transactions'], ['edit', 'reconcile', 'transactions']]);
  assert.deepEqual(JSON.parse(JSON.stringify(view(runtime).actions)), [{ key: 'edit', label: 'Edit', icon: 'pencil' }, { key: 'valuation', label: 'Value', icon: 'plus' }, { key: 'reconcile', label: 'Reconcile', icon: 'scales', section: 'reconcile' },
    { key: 'transactions', label: 'Transactions', icon: 'list', section: 'transactions:group:account:' }]);
});

test('view_accounts with no accounts has three empty groups, a zero net worth and the words for the empty screen', () => {
  const runtime = setup();
  const data = view(runtime);
  assert.deepEqual(Object.keys(data).sort(), ['actions', 'add_action', 'close_form', 'closed', 'count', 'display_currency', 'empty_text', 'form', 'groups', 'import_action', 'net_worth', 'note', 'note_link', 'side', 'sub', 'today', 'valuation_form']);
  assert.equal(data.count, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(data.net_worth)), { label: 'Net worth today', amount: '0.00', text: '£0', icon: 'layers' });
  assert.deepEqual(data.groups.map(g => [g.type_value, g.total_text, g.accounts.length, g.empty_text]), [['Cash & Bank', '£0', 0, 'None yet.'], ['Investments', '£0', 0, 'None yet.'], ['Liabilities', '£0', 0, 'None yet.']]);
  assert.ok(data.empty_text.length > 0);
  // Nothing internal leaves the server.
  add(runtime, {});
  assert.equal(/_row|created_at|deleted_at/.test(JSON.stringify(view(runtime))), false);
});

test('money text groups rupees the Indian way and uses a real minus sign', () => {
  const runtime = setup();
  const money = runtime.ctx.moneyFormatter_();
  assert.equal(money(12500000, 'INR', 0), '₹1,25,00,000');
  assert.equal(money(6250000, 'INR'), '₹62,50,000.00');
  assert.equal(money(999, 'INR', 0), '₹999');
  assert.equal(money(1234.5, 'INR'), '₹1,234.50');
  assert.equal(money(-1510, 'GBP'), '−£1,510.00');
  assert.equal(money(1234567.891, 'GBP'), '£1,234,567.89');
  assert.equal(money(-0.001, 'GBP'), '£0.00');
  assert.equal(runtime.ctx.amountText_(-0.001), '0.00');
  assert.equal(runtime.ctx.parseNumber_('−1,510.50'), -1510.5);
  for (const text of ['', ' ', '.', '-.', '1..', '--1', '0x10', 'NaN', 'Infinity']) assert.equal(runtime.ctx.parseNumber_(text), null, text);
  // A point with nothing on one side of it is still a number (version 0.23): a half, and one.
  assert.deepEqual([runtime.ctx.parseNumber_('.5'), runtime.ctx.parseNumber_('1.')], [0.5, 1]);
});

test('every account change bumps the data version, so cached options and categories are rebuilt', () => {
  const runtime = setup();
  runtime.get({ action: 'get_options' });
  const version = runtime.ctx.dataVersion_();
  const id = add(runtime, { name: 'Fund', subtype_key: 'pension' });
  assert.equal(runtime.ctx.dataVersion_(), version + 1);
  assert.equal(runtime.get({ action: 'get_options' }).data.accounts.length, 1);
  runtime.post({ action: 'create_valuation', account_id: id, valued_on: TODAY, value: '5' });
  runtime.post(edit(runtime, id, { name: 'Pension' }));
  assert.equal(runtime.ctx.dataVersion_(), version + 3);
  assert.equal(runtime.get({ action: 'get_options' }).data.accounts[0].name, 'Pension');
  // A refused change bumps nothing.
  runtime.post(account({ name: '' }));
  assert.equal(runtime.ctx.dataVersion_(), version + 3);
});

test('a tab named accounts left by the old app is set aside, not written to', () => {
  const clock = { now: NOON };
  const { Sheet } = require('./support/gas-runtime.cjs');
  const old = new Sheet('accounts', [['Account', 'Type', 'Balance'], ['Example Bank', 'Current', 10]]);
  const runtime = gasRuntime({ clock, sheets: [old] });
  runtime.post({ action: 'seed_lookups' });
  add(runtime, {});
  assert.equal(old.name, 'old_accounts');
  assert.equal(old.rows.length, 2);
  assert.equal(objects(runtime, 'accounts').length, 1);
});

test('the account actions need a session and are not logged with names or amounts', () => {
  const runtime = setup();
  assert.equal(runtime.anon.get({ action: 'view_accounts' }).error, 'auth');
  for (const action of ['create_account', 'update_account', 'close_account', 'create_valuation']) assert.equal(runtime.anon.post({ action }).error, 'auth', action);
  assert.equal(runtime.get({ action: 'create_account' }).error, 'unknown_action');
  const id = add(runtime, { name: 'Secret Stash', subtype_key: 'stocks-shares', opening_balance: '4242.42' });
  runtime.post({ action: 'create_valuation', account_id: id, valued_on: TODAY, value: '5151.51' });
  runtime.post({ action: 'close_account', id, updated_at: shown(runtime, id).updated_at });
  const logged = runtime.logs.join('\n');
  for (const secret of ['Secret Stash', '4242.42', '5151.51']) assert.equal(logged.includes(secret), false, secret);
  assert.ok(logged.includes('createAccount_: id=' + id));
});
