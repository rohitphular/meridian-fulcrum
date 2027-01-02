// Task 08, server side: update and soft delete of a transaction, one row in
// editable form, and the month list filtered and searched on the server.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime, API } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');   // a Monday; London is on GMT

// The lookups seeded, December rates (₹115 to the pound), a bank account at
// £1,000, a second one, one in rupees, a card, a loan and an investment.
function setup() {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  const sheet = runtime.ctx.ratesSheet_();
  const headers = sheet.rows[0];
  [['2026-12-01', 'GBP', 68.42], ['2026-12-01', 'INR', 7868.30]].forEach(([rate_on, currency_code, rate]) => {
    const row = { rate_on, currency_code, rate, source: 'script', id: 'x', created_at: 'x', updated_at: 'x', deleted_at: '' };
    sheet.rows.push(headers.map(h => row[h] ?? ''));
  });
  runtime.ctx.bumpDataVersion_();
  const ids = {
    bank:    add(runtime, { name: 'Example Bank', opening_balance: '1000' }),
    savings: add(runtime, { name: 'Marcus', subtype_key: 'savings', opening_balance: '250' }),
    rupees:  add(runtime, { name: 'HDFC', subtype_key: 'savings', currency_code: 'INR', opening_balance: '0' }),
    card:    add(runtime, { name: 'Barclaycard', subtype_key: 'credit-card', opening_balance: '-683' }),
    loan:    add(runtime, { name: 'Lendable', subtype_key: 'personal-loan', opening_balance: '-1594' }),
    shares:  add(runtime, { name: 'Trading212', subtype_key: 'stocks-shares', opening_balance: '5000' }),
  };
  // Each save a second after the last, so "newest first" is decided.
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
const objects = (runtime, name) => {
  const [headers, ...rows] = tab(runtime, name).rows;
  return rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]])));
};
const stored = runtime => objects(runtime, 'transactions');
const balance = (runtime, id) => runtime.ctx.balanceOf_(objects(runtime, 'accounts').find(row => row.id === id));
const tx = fields => ({ action: 'create_transaction', occurred_at: '2026-12-20T18:30', ...fields });
const spend = (ids, fields) => tx({ subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '9.80', ...fields });
const move = (key, from, to, amount, received) => tx({ subcategory_key: key, from_account_id: from, from_amount: amount, to_account_id: to, to_amount: received ?? amount });
const saved = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
const view = (runtime, fields = {}) => saved(runtime.get({ action: 'view_transactions', month: '2026-12', ...fields }));
const listed = data => data.days.flatMap(day => day.rows);
// What update_transaction is sent for a row: the whole transaction, with the updated_at last seen.
const change = (was, fields) => ({ action: 'update_transaction', id: was.id, expected_updated_at: was.updated_at, occurred_at: was.occurred_at,
  subcategory_key: was.subcategory_key, description: was.description,
  ...(was.from_account_id === '' ? {} : { from_account_id: was.from_account_id, from_amount: was.from_amount }),
  ...(was.to_account_id === '' ? {} : { to_account_id: was.to_account_id, to_amount: was.to_amount }), ...fields });
// Refused with this code and a sentence; the tab and the data version are exactly as they were.
function refused(runtime, body, code) {
  const before = JSON.stringify(tab(runtime, 'transactions').rows);
  const version = runtime.ctx.dataVersion_();
  const response = runtime.post(body);
  assert.equal(response.ok, false, JSON.stringify(response));
  assert.equal(response.error, code);
  assert.ok(response.message.length > 0 && !response.message.includes('_'), response.message);
  assert.equal(JSON.stringify(tab(runtime, 'transactions').rows), before);
  assert.equal(runtime.ctx.dataVersion_(), version);
  return response;
}

test('update amount 9.80 → 99.50 on a bank spend: same id and created_at, and the balance falls by a further 89.70', () => {
  const { runtime, ids, post } = setup();
  const was = saved(post(spend(ids, { description: 'Tesco' }))).transaction;
  assert.equal(balance(runtime, ids.bank), 990.2);
  const data = saved(post(change(was, { from_amount: '99.50' })));
  assert.equal(balance(runtime, ids.bank), 900.5);
  assert.equal(Math.round((990.2 - balance(runtime, ids.bank)) * 100), 8970);
  assert.deepEqual([data.id, data.transaction.id, data.transaction.created_at], [was.id, was.id, was.created_at]);
  assert.ok(data.transaction.updated_at > was.updated_at);
  assert.equal(data.message, 'Changes saved. Example Bank is now £900.50.');
  // One row, replaced in place.
  const rows = stored(runtime);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].id, rows[0].created_at, rows[0].from_amount, rows[0].description, rows[0].deleted_at], [was.id, was.created_at, 99.5, 'Tesco', '']);
  assert.equal(listed(view(runtime))[0].amount_text, '−£99.50');
});

test('update changing the From account: the old account is restored and the new one reduced', () => {
  const { runtime, ids, post } = setup();
  const was = saved(post(spend(ids))).transaction;
  const data = saved(post(change(was, { from_account_id: ids.card })));
  assert.deepEqual([balance(runtime, ids.bank), balance(runtime, ids.card)], [1000, -692.8]);
  // Both accounts moved, so both are named: the one it uses now first.
  assert.deepEqual(data.balances.map(b => [b.name, b.balance]), [['Barclaycard', '-692.80'], ['Example Bank', '1000.00']]);
  assert.equal(data.message, 'Changes saved. Barclaycard is now −£692.80. Example Bank is now £1,000.00.');
});

test('the kind and subcategory can change in an edit: a spend becomes a repayment with two accounts', () => {
  const { runtime, ids, post } = setup();
  const was = saved(post(spend(ids, { from_amount: '100' }))).transaction;
  saved(post(change(was, { subcategory_key: 'debt-repayment', to_account_id: ids.card, to_amount: '100' })));
  assert.deepEqual([balance(runtime, ids.bank), balance(runtime, ids.card)], [900, -583]);
  const data = view(runtime);
  assert.deepEqual([listed(data)[0].kind_key, listed(data)[0].line, data.totals.spending.amount], ['transfer', 'Example Bank → Barclaycard', '0.00']);
  // And back to one account: the To side is emptied on the row.
  const again = saved(runtime.get({ action: 'get_transaction', id: was.id }));
  saved(post({ action: 'update_transaction', id: was.id, expected_updated_at: again.updated_at, subcategory_key: 'groceries', occurred_at: again.occurred_at, from_account_id: ids.bank, from_amount: '100', description: '' }));
  assert.deepEqual([stored(runtime)[0].to_account_id, stored(runtime)[0].to_amount, balance(runtime, ids.card)], ['', '', -683]);
});

test('update to an ineligible account: the matching validation error, and the row is unchanged', () => {
  const { runtime, ids, post } = setup();
  const was = saved(post(spend(ids))).transaction;
  refused(runtime, change(was, { from_account_id: ids.loan }), 'from_account_ineligible');
  refused(runtime, change(was, { from_amount: '0' }), 'amount_invalid');
  refused(runtime, change(was, { subcategory_key: 'no-such' }), 'subcategory_invalid');
  refused(runtime, change(was, { to_account_id: ids.savings, to_amount: '9.80' }), 'to_account_not_allowed');
  refused(runtime, change(was, { occurred_at: '2026-07-01T10:00' }), 'before_tracking');
  refused(runtime, change(was, { occurred_at: '2026-12-25T10:00' }), 'occurred_at_invalid');
  assert.equal(balance(runtime, ids.bank), 990.2);
  assert.equal(stored(runtime)[0].updated_at, was.updated_at);
});

test('update with an old expected_updated_at: stale_write, and nothing changes', () => {
  const { runtime, ids, post } = setup();
  const was = saved(post(spend(ids))).transaction;
  saved(post(change(was, { from_amount: '12' })));   // the other tab saved first
  const response = refused(runtime, change(was, { from_amount: '50' }), 'stale_write');
  assert.match(response.message, /changed somewhere else/);
  refused(runtime, change({ ...was, updated_at: '' }, { from_amount: '50' }), 'stale_write');   // none sent
  refused(runtime, { action: 'delete_transaction', id: was.id, expected_updated_at: was.updated_at }, 'stale_write');
  assert.deepEqual([stored(runtime)[0].from_amount, balance(runtime, ids.bank)], [12, 988]);
});

test('delete: deleted_at is set, the row stays in the sheet, it leaves view_transactions and the balance is restored', () => {
  const { runtime, ids, post } = setup();
  const keep = saved(post(spend(ids, { from_amount: '5', description: 'Kept' }))).transaction;
  const was = saved(post(spend(ids, { occurred_at: '2026-11-15T10:00' }))).transaction;
  assert.equal(balance(runtime, ids.bank), 985.2);
  const version = runtime.ctx.dataVersion_();
  const data = saved(post({ action: 'delete_transaction', id: was.id, expected_updated_at: was.updated_at }));
  assert.equal(data.message, 'Deleted. Example Bank is now £995.00.');
  assert.equal(runtime.ctx.dataVersion_(), version + 1);
  const rows = stored(runtime);
  assert.equal(rows.length, 2);   // never removed
  const row = rows.find(r => r.id === was.id);
  assert.ok(row.deleted_at !== '' && row.deleted_at === row.updated_at && row.updated_at > was.updated_at);
  assert.deepEqual([row.created_at, row.from_amount, row.subcategory_key], [was.created_at, 9.8, 'groceries']);   // its values are kept
  assert.equal(balance(runtime, ids.bank), 995);
  // Gone from every list, total and balance: the month, the month picker, Accounts.
  assert.deepEqual(listed(view(runtime)).map(r => r.id), [keep.id]);
  assert.equal(view(runtime, { month: '2026-11' }).count, 0);
  assert.deepEqual(saved(runtime.get({ action: 'view_months' })).months.map(m => m.month), ['2026-12']);
  const accounts = saved(runtime.get({ action: 'view_accounts' }));
  assert.ok(JSON.stringify(accounts).includes('£995.00'));
  assert.deepEqual(runtime.get({ action: 'get_transaction', id: was.id }).error, 'transaction_not_found');
});

test('deleting a transfer restores both accounts; an account with no live transaction is free again', () => {
  const { runtime, ids, post } = setup();
  const was = saved(post(move('move-money', ids.bank, ids.rupees, '500', '57500'))).transaction;
  assert.deepEqual([balance(runtime, ids.bank), balance(runtime, ids.rupees)], [500, 57500]);
  const data = saved(post({ action: 'delete_transaction', id: was.id, expected_updated_at: was.updated_at }));
  assert.deepEqual([balance(runtime, ids.bank), balance(runtime, ids.rupees)], [1000, 0]);
  assert.equal(data.message, 'Deleted. Example Bank is now £1,000.00. HDFC is now ₹0.00.');
  const accounts = objects(runtime, 'accounts');
  assert.equal(runtime.ctx.hasTransactions_(accounts.find(row => row.id === ids.rupees)), false);
});

test('delete twice: the second call answers transaction_not_found', () => {
  const { runtime, ids, post } = setup();
  const was = saved(post(spend(ids))).transaction;
  const gone = saved(post({ action: 'delete_transaction', id: was.id, expected_updated_at: was.updated_at })).transaction;
  refused(runtime, { action: 'delete_transaction', id: was.id, expected_updated_at: gone.updated_at }, 'transaction_not_found');
  refused(runtime, { action: 'delete_transaction', id: 'no-such-id', expected_updated_at: 'x' }, 'transaction_not_found');
  refused(runtime, { action: 'delete_transaction' }, 'transaction_not_found');
  assert.equal(balance(runtime, ids.bank), 1000);
});

test('update a deleted transaction: transaction_not_found', () => {
  const { runtime, ids, post } = setup();
  const was = saved(post(spend(ids))).transaction;
  const gone = saved(post({ action: 'delete_transaction', id: was.id, expected_updated_at: was.updated_at })).transaction;
  refused(runtime, change({ ...was, updated_at: gone.updated_at }, { from_amount: '50' }), 'transaction_not_found');
  refused(runtime, change({ ...was, id: 'no-such-id' }, {}), 'transaction_not_found');
});

// A month with one of everything.
function month(ctx) {
  const { ids, post } = ctx;
  return {
    pay:      saved(post(tx({ subcategory_key: 'monthly-pay', to_account_id: ids.bank, to_amount: '6400', description: 'Salary' }))).id,
    tesco:    saved(post(spend(ids, { from_amount: '200', description: 'Tesco' }))).id,
    coffee:   saved(post(tx({ subcategory_key: 'coffee-snacks', from_account_id: ids.card, from_amount: '3.40' }))).id,
    meeting:  saved(post(tx({ subcategory_key: 'eating-out', from_account_id: ids.bank, from_amount: '12', description: 'COFFEE with Sam' }))).id,
    repay:    saved(post(move('debt-repayment', ids.bank, ids.card, '500'))).id,
    india:    saved(post({ ...move('move-money', ids.bank, ids.rupees, '500', '57500'), description: 'To India' })).id,
    adjust:   saved(post(tx({ subcategory_key: 'balance-increase', to_account_id: ids.bank, to_amount: '50' }))).id,
  };
}

test('filter kind = transfer: only transfers, and the income and spending totals are zero', () => {
  const ctx = setup();
  const t = month(ctx);
  const all = view(ctx.runtime);
  assert.equal(all.count, 7);
  assert.deepEqual([all.totals.income.amount, all.totals.spending.amount, all.filtered], ['6400.00', '215.40', false]);
  const data = view(ctx.runtime, { kind: 'transfer' });
  assert.deepEqual(listed(data).map(row => row.id), [t.india, t.repay]);
  assert.ok(listed(data).every(row => row.kind_key === 'transfer'));
  assert.deepEqual(data.totals, { income: { amount: '0.00', text: '£0' }, spending: { amount: '0.00', text: '£0' } });
  assert.deepEqual([data.count, data.summary, data.filtered, data.filter.kind], [2, '2 transactions · in £0 · out £0', true, 'transfer']);
  assert.deepEqual(data.days.map(day => day.spent_text), ['']);
  // Each kind on its own: the totals follow the filter.
  const spending = view(ctx.runtime, { kind: 'spending' });
  assert.deepEqual([spending.count, spending.totals.income.amount, spending.totals.spending.amount, spending.days[0].spent_text], [3, '0.00', '215.40', 'spent £215.40']);
  const income = view(ctx.runtime, { kind: 'income' });
  assert.deepEqual([listed(income).map(row => row.id), income.totals.income.text, income.totals.spending.text], [[t.pay], '£6,400', '£0']);
  assert.deepEqual(listed(view(ctx.runtime, { kind: 'adjustment' })).map(row => row.id), [t.adjust]);
  // The filter's choices come with the list, in form order, with a first entry for no filter.
  assert.deepEqual(all.kinds, [{ kind_key: '', kind_value: 'All kinds' }, { kind_key: 'spending', kind_value: 'Spending' }, { kind_key: 'income', kind_value: 'Income' },
    { kind_key: 'transfer', kind_value: 'Transfer' }, { kind_key: 'adjustment', kind_value: 'Adjustment' }]);
  // A kind the server does not know is no filter at all.
  assert.deepEqual([view(ctx.runtime, { kind: 'nonsense' }).count, view(ctx.runtime, { kind: 'nonsense' }).filter.kind], [7, '']);
});

test('search coffee: rows whose description or subcategory contains it, in any case', () => {
  const ctx = setup();
  const t = month(ctx);
  for (const q of ['coffee', 'COFFEE', ' Coffee ', 'offe']) {
    const data = view(ctx.runtime, { q });
    assert.deepEqual(listed(data).map(row => row.id), [t.meeting, t.coffee], q);   // one by its description, one by its subcategory
    assert.deepEqual([data.count, data.filtered, data.totals.spending.amount, data.totals.income.amount], [2, true, '15.40', '0.00'], q);
  }
  assert.deepEqual(listed(view(ctx.runtime, { q: 'tesco' })).map(row => row.id), [t.tesco]);
  assert.deepEqual(listed(view(ctx.runtime, { q: 'groceries' })).map(row => row.id), [t.tesco]);        // subcategory name
  assert.deepEqual(listed(view(ctx.runtime, { q: 'example bank' })).length > 0, true);                        // the account too, since 0.43
  assert.deepEqual(listed(view(ctx.runtime, { q: 'food' })).length, 0);                                 // not the category
  // Search and kind together.
  assert.deepEqual(listed(view(ctx.runtime, { q: 'e', kind: 'transfer' })).map(row => row.id), [t.india, t.repay]);
  assert.deepEqual(listed(view(ctx.runtime, { q: 'india', kind: 'spending' })).length, 0);
  assert.equal(view(ctx.runtime, { q: ' Coffee ' }).filter.q, 'Coffee');
});

test('search with no match: an empty list, ok true, and words for the empty state', () => {
  const ctx = setup();
  month(ctx);
  const response = ctx.runtime.get({ action: 'view_transactions', month: '2026-12', q: 'zebra' });
  assert.equal(response.ok, true);
  assert.deepEqual([response.data.count, response.data.days, response.data.summary, response.data.filtered], [0, [], '', true]);
  assert.equal(response.data.empty_text, 'Nothing in December 2026 matches.');
  assert.deepEqual(response.data.totals, { income: { amount: '0.00', text: '£0' }, spending: { amount: '0.00', text: '£0' } });
  // A month with nothing at all says so differently.
  assert.deepEqual([view(ctx.runtime, { month: '2026-10' }).empty_text, view(ctx.runtime, { month: '2026-10' }).filtered], ['Nothing recorded in October 2026.', false]);
});

test('filter by subcategory_key: exact, named for the chip, and never a text search', () => {
  const ctx = setup();
  const t = month(ctx);
  const data = view(ctx.runtime, { subcategory_key: 'coffee-snacks' });
  assert.deepEqual(listed(data).map(row => row.id), [t.coffee]);   // not the meeting, whose description says COFFEE
  assert.deepEqual(data.filter, { kind: '', q: '', subcategory_key: 'coffee-snacks', subcategory_value: 'Coffee & snacks', beneficiary: '', beneficiary_value: '', group: '', group_value: '' });
  assert.deepEqual([data.filtered, data.totals.spending.amount], [true, '3.40']);
  const none = view(ctx.runtime, { subcategory_key: 'rent' });
  assert.deepEqual([none.count, none.filter.subcategory_value, none.empty_text], [0, 'Rent', 'Nothing in December 2026 matches.']);
  assert.deepEqual([view(ctx.runtime, { subcategory_key: 'no-such' }).count, view(ctx.runtime, { subcategory_key: 'no-such' }).filter.subcategory_key], [7, '']);
  assert.deepEqual(listed(view(ctx.runtime, { subcategory_key: 'eating-out', q: 'coffee' })).map(row => row.id), [t.meeting]);
});

test('edit a two-currency transfer: both amounts come back and both are saved', () => {
  const { runtime, ids, post } = setup();
  const was = saved(post({ ...move('move-money', ids.bank, ids.rupees, '500', '57500'), description: 'To India' })).transaction;
  const got = saved(runtime.get({ action: 'get_transaction', id: was.id }));
  assert.deepEqual(got, {
    id: was.id, updated_at: was.updated_at, payee_id: '', project_id: '', payee_name: '', beneficiaries: [], split_text: '', subcategory_key: 'move-money', kind_key: 'transfer',
    from_account_id: ids.bank, from_amount: '500.00', to_account_id: ids.rupees, to_amount: '57500.00',
    amount: '500.00', amount2: '57500.00', occurred_at: '2026-12-20T18:30', timezone: 'Europe/London', description: 'To India', ref_text: 'Ref A2612-001', month: '2026-12', note: '',
  });
  const data = saved(post({ action: 'update_transaction', id: got.id, expected_updated_at: got.updated_at, subcategory_key: got.subcategory_key, occurred_at: got.occurred_at,
    description: got.description, from_account_id: got.from_account_id, from_amount: '400', to_account_id: got.to_account_id, to_amount: '46,400' }));
  assert.deepEqual([data.transaction.from_amount, data.transaction.to_amount], ['400.00', '46400.00']);
  assert.deepEqual([stored(runtime)[0].from_amount, stored(runtime)[0].to_amount], [400, 46400]);
  assert.deepEqual([balance(runtime, ids.bank), balance(runtime, ids.rupees)], [600, 46400]);
  assert.equal(data.message, 'Changes saved. Example Bank is now £600.00. HDFC is now ₹46,400.00.');
  // One amount only is refused, as for a new one.
  const now = saved(runtime.get({ action: 'get_transaction', id: was.id }));
  refused(runtime, { action: 'update_transaction', id: now.id, expected_updated_at: now.updated_at, subcategory_key: 'move-money', occurred_at: now.occurred_at,
    from_account_id: ids.bank, from_amount: '400', to_account_id: ids.rupees }, 'to_amount_required');   // the refusal names the amount that is missing (0.42)
});

test('get_transaction gives one amount for one account or one currency, and says what must be chosen again', () => {
  const { runtime, ids, post } = setup();
  const one = saved(post(spend(ids, { description: 'Tesco' }))).transaction;
  const got = saved(runtime.get({ action: 'get_transaction', id: one.id }));
  assert.deepEqual([got.amount, got.amount2, got.from_amount, got.to_amount, got.to_account_id, got.kind_key], ['9.80', '', '9.80', '', '', 'spending']);
  const pay = saved(post(tx({ subcategory_key: 'monthly-pay', to_account_id: ids.bank, to_amount: '6400' }))).transaction;
  const paid = saved(runtime.get({ action: 'get_transaction', id: pay.id }));
  assert.deepEqual([paid.amount, paid.amount2, paid.from_account_id, paid.from_amount], ['6400.00', '', '', '']);
  const same = saved(post(move('move-money', ids.bank, ids.savings, '100'))).transaction;
  assert.deepEqual([saved(runtime.get({ action: 'get_transaction', id: same.id })).amount, saved(runtime.get({ action: 'get_transaction', id: same.id })).amount2], ['100.00', '']);
  for (const id of ['no-such-id', '', undefined]) assert.equal(runtime.get({ action: 'get_transaction', ...(id === undefined ? {} : { id }) }).error, 'transaction_not_found');
  assert.ok(!runtime.get({ action: 'get_transaction', id: 'x' }).message.includes('_'));
  // A retired category: the note says so, and saving on it is refused like a new one would be.
  const sheet = tab(runtime, 'categories');
  const key = sheet.rows[0].indexOf('subcategory_key'), active = sheet.rows[0].indexOf('is_active');
  sheet.rows.find(row => row[key] === 'groceries')[active] = false;
  runtime.ctx.bumpDataVersion_();
  const retired = saved(runtime.get({ action: 'get_transaction', id: one.id }));
  assert.match(retired.note, /category is no longer in use/);
  refused(runtime, change(one, { from_amount: '1' }), 'subcategory_invalid');
  saved(post(change(one, { subcategory_key: 'eating-out' })));   // another category: saved
});

test('an update keeps the columns the form does not send, and the timezone the row was written in', () => {
  const { runtime, ids, post } = setup();
  const was = saved(post(spend(ids, { timezone: 'Asia/Kolkata', occurred_at: '2026-12-21T17:00' }))).transaction;
  const sheet = tab(runtime, 'transactions');
  sheet.rows[1][sheet.rows[0].indexOf('payee_id')] = 'payee-7';
  sheet.rows[1][sheet.rows[0].indexOf('recurring_id')] = 'rec-3';
  saved(post(change(was, { from_amount: '11', description: '=SUM(A1)' })));
  const row = stored(runtime)[0];
  assert.deepEqual([row.payee_id, row.recurring_id, row.timezone, row.occurred_at, row.from_amount, row.description], ['payee-7', 'rec-3', 'Asia/Kolkata', '2026-12-21T17:00:00', 11, '=SUM(A1)']);
  assert.equal(sheet.formulas, 0);   // typed text is still written as text
});

test('an edit can warn like a new entry: a card past its limit, a debt above zero', () => {
  const { runtime, ids, post } = setup();
  const limited = add(runtime, { name: 'Amex', subtype_key: 'credit-card', opening_balance: '-90', terms: { credit_limit: '100' } });
  const was = saved(post(spend(ids, { from_account_id: limited, from_amount: '5' }))).transaction;
  const over = saved(post(change(was, { from_amount: '50' })));
  assert.deepEqual(over.warnings, ['over_credit_limit']);
  assert.ok(over.warning_text.length > 0 && !over.warning_text.includes('_'));
  const repay = saved(post(move('debt-repayment', ids.bank, ids.card, '100'))).transaction;
  assert.deepEqual(saved(post(change(repay, { from_amount: '700', to_amount: '700' }))).warnings, ['liability_above_zero']);
  assert.equal(balance(runtime, ids.card), 17);
});

test('the list is capped with a truncated flag, and the count and totals are of every matching row', () => {
  const { runtime, ids } = setup();
  const cap = 250;   // TRANSACTION_LIST_CAP
  // Written straight to the tab: 252 saves through the lock would only be slow.
  saved(runtime.post(spend(ids, { from_amount: '1', description: 'First' })));
  const sheet = tab(runtime, 'transactions');
  const template = sheet.rows[1];
  const at = sheet.rows[0].indexOf('occurred_at'), id = sheet.rows[0].indexOf('id'), text = sheet.rows[0].indexOf('description');
  for (let i = 0; i < cap + 1; i++) {
    const row = template.slice();
    row[id] = 'row-' + i;
    row[text] = 'Row ' + i;
    row[at] = '2026-12-' + String(1 + (i % 19)).padStart(2, '0') + 'T10:00:00';
    sheet.rows.push(row);
  }
  runtime.ctx.bumpDataVersion_();
  const data = view(runtime);
  assert.deepEqual([data.count, listed(data).length, data.truncated], [cap + 2, cap, true]);
  assert.equal(data.truncated_text, 'Showing the newest 250 of 252. Narrow the list to see the rest.');
  assert.equal(data.totals.spending.amount, '252.00');
  assert.equal(listed(data)[0].title, 'First');   // newest first: the oldest are the ones left out
  const few = view(runtime, { q: 'Row 25' });
  assert.deepEqual([few.count, few.truncated, few.truncated_text], [2, false, '']);   // Row 25 and Row 250
});

test('nothing reads the transactions tab without liveRows_', () => {
  let reads = 0;
  for (const file of fs.readdirSync(API).filter(name => name.endsWith('.gs'))) {
    const source = fs.readFileSync(path.join(API, file), 'utf8');
    for (const match of source.matchAll(/(.{0,12})\b(readTransactions_\(\)|sheetToObjects\(transactionsSheet_\(\)\))/g)) {
      if (match[1].includes('function ')) continue;                                             // readTransactions_'s own definition
      if (match[2].startsWith('sheetToObjects')) { assert.ok(['accounts-core.gs', 'window-core.gs'].includes(file), file); continue; }   // its one read of the tab, and the prune, which removes deleted rows too
      if (['import-rows.gs', 'import-refs.gs'].includes(file) && match[1].endsWith('const all = ')) continue;   // the import's duplicate check and its Refs, which tell a deleted import apart (0.29, 0.59)
      if (file === 'import-refs.gs' && match[1].endsWith('[month] = ')) continue;              // the next Ref: the number of a deleted transaction is not given again (1.19)
      if (file === 'archive-core.gs') continue;                                              // the ids the sheet still holds, deleted ones among them: none is shown twice (0.82)
      if (file === 'beneficiaries-core.gs' && match[1].endsWith(' every = ')) continue;      // read whole to tell the splits of a deleted transaction apart (0.74)
      reads++;
      assert.ok(match[1].endsWith('liveRows_('), `${file}: ${match[0]}`);
    }
  }
  assert.ok(reads >= 7, String(reads));
});

test('the router knows the new actions, each failure has a sentence, and the version is task 08 or later', () => {
  const { runtime } = setup();
  // '0.10' comes after '0.9': the two parts are compared as whole numbers, never as a decimal or as text.
  const [major, minor] = runtime.get({ action: 'ping' }).data.version.split('.').map(Number);
  assert.ok(major > 0 || minor >= 8);
  // update and delete are POSTs only; get_transaction is a GET only.
  for (const action of ['update_transaction', 'delete_transaction']) assert.equal(runtime.get({ action }).error, 'unknown_action');
  assert.equal(runtime.post({ action: 'get_transaction', id: 'x' }).error, 'unknown_action');
  assert.equal(runtime.anon.post({ action: 'delete_transaction', id: 'x' }).error, 'auth');
  assert.equal(runtime.anon.get({ action: 'get_transaction', id: 'x' }).error, 'auth');
  assert.match(runtime.ctx.errorMessage_('transaction_not_found'), /no longer there/);
});
