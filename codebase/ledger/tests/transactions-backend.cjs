// Task 06, server side: the transactions tab, the validation every kind
// shares, balances that follow, the month list and the Transactions payload.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');   // a Monday; London is on GMT

// A runtime with the lookups seeded, rates on two days, and one account of
// every subtype (pounds), tracked from 24 July 2026.
function setup() {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  const sheet = runtime.ctx.ratesSheet_();
  const headers = sheet.rows[0];
  // ₹100 to the pound in November, ₹115 in December.
  [['2026-11-01', 'GBP', 70], ['2026-11-01', 'INR', 7000], ['2026-12-01', 'GBP', 68.42], ['2026-12-01', 'INR', 7868.30]].forEach(([rate_on, currency_code, rate]) => {
    const row = { rate_on, currency_code, rate, source: 'script', id: 'x', created_at: 'x', updated_at: 'x', deleted_at: '' };
    sheet.rows.push(headers.map(h => row[h] ?? ''));
  });
  runtime.ctx.bumpDataVersion_();
  const ids = {};
  for (const type of runtime.get({ action: 'get_options' }).data.account_types) {
    const liability = type.type_key === 'liability';
    ids[type.subtype_key] = add(runtime, { name: 'My ' + type.subtype_value, subtype_key: type.subtype_key, opening_balance: liability ? '-663' : '100',
      terms: type.subtype_key === 'credit-card' ? { credit_limit: '700' } : {} });
  }
  return { runtime, clock, ids };
}
function add(runtime, fields) {
  const response = runtime.post({ action: 'create_account', name: 'Example Bank Bank', institution: '', subtype_key: 'current', currency_code: 'GBP',
    ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields });
  assert.equal(response.ok, true, JSON.stringify(response));
  return response.data.id;
}
const tab = (runtime, name) => runtime.sheets.find(sheet => sheet.name === name);
const objects = (runtime, name) => {
  // A tab is made by the first write to it (0.47): until then it has no rows.
  if (!tab(runtime, name)) return [];
  const [headers, ...rows] = tab(runtime, name).rows;
  return rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]])));
};
const stored = runtime => objects(runtime, 'transactions');
const balance = (runtime, id) => runtime.ctx.balanceOf_(objects(runtime, 'accounts').find(row => row.id === id));
const tx = fields => ({ action: 'create_transaction', occurred_at: '2026-12-20T18:30', ...fields });
const spend = (ids, fields) => tx({ subcategory_key: 'groceries', from_account_id: ids.current, from_amount: '20.00', ...fields });
const earn = (ids, fields) => tx({ subcategory_key: 'monthly-pay', to_account_id: ids.current, to_amount: '6400', ...fields });
const saved = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
// Refused with this code and a sentence, and nothing written.
function refused(runtime, body, code) {
  const before = stored(runtime).length;
  const version = runtime.ctx.dataVersion_();
  const response = runtime.post(body);
  assert.equal(response.ok, false, JSON.stringify(response));
  assert.equal(response.error, code);
  assert.ok(response.message.length > 0 && !response.message.includes('_'), response.message);
  assert.equal(stored(runtime).length, before);
  assert.equal(runtime.ctx.dataVersion_(), version);
}

test('groceries from a current account: saved, and the balance falls by 20.00', () => {
  const { runtime, ids } = setup();
  const data = saved(runtime.post(spend(ids, { description: 'Tesco' })));
  assert.equal(balance(runtime, ids.current), 80);
  assert.deepEqual(data.balances, [{ account_id: ids.current, name: 'My Current', balance: '80.00', balance_text: '£80.00' }]);
  assert.equal(data.message, 'Saved. My Current is now £80.00.');
  assert.deepEqual([data.warnings, data.warning_text, data.month], [[], '', '2026-12']);
  assert.deepEqual([data.transaction.id, data.transaction.from_amount, data.transaction.to_amount, data.transaction.occurred_at], [data.id, '20.00', '', '2026-12-20T18:30:00']);
  // Accounts agrees.
  const shown = runtime.get({ action: 'view_accounts' }).data.groups.flatMap(group => group.accounts).find(row => row.id === ids.current);
  assert.equal(shown.value_text, '£80.00');
});

test('spending on a credit card at −663 leaves −683: you owe more', () => {
  const { runtime, ids } = setup();
  const data = saved(runtime.post(spend(ids, { from_account_id: ids['credit-card'] })));
  assert.equal(balance(runtime, ids['credit-card']), -683);
  assert.equal(data.balances[0].balance_text, '−£683.00');
  assert.deepEqual(data.warnings, []);
});

test('monthly pay into a current account raises the balance by 6,400', () => {
  const { runtime, ids } = setup();
  const data = saved(runtime.post(earn(ids, { to_amount: '6,400' })));
  assert.equal(balance(runtime, ids.current), 6500);
  assert.equal(data.message, 'Saved. My Current is now £6,500.00.');
});

test('the saved row has its sync columns, the home timezone, and no kind anywhere', () => {
  const { runtime, ids } = setup();
  const data = saved(runtime.post(spend(ids, { description: '  Tesco  ', area: 'Isleworth', city: 'London', country: 'UK' })));
  const [row] = stored(runtime);
  assert.match(row.id, /^[0-9a-f-]{36}$/);
  assert.equal(row.id, data.id);
  assert.equal(row.created_at, row.updated_at);
  assert.match(row.created_at, /^2026-12-21T12:00:00\.000Z$/);
  assert.deepEqual([row.occurred_at, row.timezone, row.subcategory_key, row.from_account_id, row.from_amount, row.to_account_id, row.to_amount, row.payee_id, row.recurring_id, row.deleted_at],
    ['2026-12-20T18:30:00', 'Europe/London', 'groceries', ids.current, 20, '', '', '', '', '']);
  assert.deepEqual([row.description, row.area, row.city, row.country], ['Tesco', 'Isleworth', 'London', 'UK']);
  assert.deepEqual([...tab(runtime, 'transactions').rows[0]], ['id', 'occurred_at', 'timezone', 'subcategory_key', 'payee_id', 'description', 'from_account_id', 'from_amount',
    'to_account_id', 'to_amount', 'project_id', 'recurring_id', 'area', 'city', 'country', 'import_ref', 'request_id', 'created_at', 'updated_at', 'deleted_at']);
  for (const sheet of runtime.sheets) assert.equal(sheet.rows[0].includes('kind'), false, sheet.name);
  assert.equal(Object.keys(data.transaction).includes('kind'), false);
  assert.equal(runtime.ctx.dataVersion_() > 0, true);
});

test('rule 1: an unknown, missing or retired subcategory is refused', () => {
  const { runtime, ids } = setup();
  refused(runtime, spend(ids, { subcategory_key: 'no-such-thing' }), 'subcategory_invalid');
  refused(runtime, spend(ids, { subcategory_key: '' }), 'subcategory_invalid');
  refused(runtime, spend(ids, { subcategory_key: 'constructor' }), 'subcategory_invalid');
  const sheet = tab(runtime, 'categories');
  const at = sheet.rows.findIndex(row => row.includes('groceries'));
  sheet.rows[at][sheet.rows[0].indexOf('is_active')] = false;
  runtime.ctx.bumpDataVersion_();
  refused(runtime, spend(ids), 'subcategory_invalid');
});

test('rule 2: the From side is required, eligible, or empty, as the subcategory says', () => {
  const { runtime, ids } = setup();
  refused(runtime, spend(ids, { from_account_id: '' }), 'from_account_required');
  refused(runtime, spend(ids, { from_account_id: ids.mortgage }), 'from_account_ineligible');   // groceries from a mortgage
  refused(runtime, spend(ids, { from_account_id: 'not-an-account' }), 'from_account_ineligible');
  refused(runtime, earn(ids, { from_account_id: ids.savings, from_amount: '6400' }), 'from_account_not_allowed');   // income with a From account
  refused(runtime, earn(ids, { from_amount: '5' }), 'from_account_not_allowed');   // an amount with no account is still a From side
});

test('rule 2: spending from a closed account is refused', () => {
  const { runtime, ids } = setup();
  const id = add(runtime, { name: 'Old wallet', subtype_key: 'cash' });
  const row = runtime.get({ action: 'view_accounts' }).data.groups.flatMap(group => group.accounts).find(r => r.id === id);
  assert.equal(runtime.post({ action: 'close_account', id, updated_at: row.updated_at }).ok, true);
  refused(runtime, spend(ids, { from_account_id: id }), 'from_account_ineligible');
});

test('rule 3: the To side is required, eligible, or empty, as the subcategory says', () => {
  const { runtime, ids } = setup();
  refused(runtime, earn(ids, { to_account_id: '' }), 'to_account_required');
  refused(runtime, earn(ids, { to_account_id: ids['credit-card'] }), 'to_account_ineligible');
  refused(runtime, spend(ids, { to_account_id: ids.savings, to_amount: '20.00' }), 'to_account_not_allowed');   // spending with a To account as well
  refused(runtime, spend(ids, { to_amount: '20.00' }), 'to_account_not_allowed');
});

test('rule 4: an amount of 0, below zero, text, a formula or nothing is refused', () => {
  const { runtime, ids } = setup();
  for (const amount of ['0', '0.00', '-5', '−5', 'abc', '=1+1', '1e3', '']) {
    refused(runtime, spend(ids, { from_amount: amount }), 'amount_invalid');
    refused(runtime, earn(ids, { to_amount: amount }), 'amount_invalid');
  }
  refused(runtime, tx({ subcategory_key: 'move-money', from_account_id: ids.current, from_amount: '5', to_account_id: ids.savings }), 'amount_invalid');
  // Money is kept to two places: a third is refused, never rounded away.
  refused(runtime, spend(ids, { from_amount: '19.999' }), 'amount_decimals');
  refused(runtime, spend(ids, { from_amount: '0.004' }), 'amount_decimals');
  saved(runtime.post(spend(ids, { from_amount: '19.99' })));
  assert.equal(stored(runtime)[0].from_amount, 19.99);
});

test('rules 5 and 6: a transfer needs two different accounts and, in one currency, one amount', () => {
  const { runtime, ids } = setup();
  const move = fields => tx({ subcategory_key: 'move-money', from_account_id: ids.current, from_amount: '25', to_account_id: ids.savings, to_amount: '25', ...fields });
  refused(runtime, move({ to_account_id: ids.current }), 'same_account');
  refused(runtime, move({ to_amount: '24.99' }), 'amounts_differ');
  const data = saved(runtime.post(move()));
  assert.deepEqual(data.balances.map(b => b.balance), ['75.00', '125.00']);
  assert.equal(data.message, 'Saved. My Current is now £75.00. My Savings is now £125.00.');
  // Two currencies: both amounts as they really were.
  const rupees = add(runtime, { name: 'ICICI', currency_code: 'INR' });
  saved(runtime.post(move({ to_account_id: rupees, from_amount: '10', to_amount: '1150' })));
  assert.deepEqual([balance(runtime, ids.current), balance(runtime, rupees)], [65, 1150]);
});

test('transfers and adjustments are validated like every other kind', () => {
  const { runtime, ids } = setup();
  // Debt repayment: bank to a debt.
  saved(runtime.post(tx({ subcategory_key: 'debt-repayment', from_account_id: ids.current, from_amount: '50', to_account_id: ids['personal-loan'], to_amount: '50' })));
  assert.deepEqual([balance(runtime, ids.current), balance(runtime, ids['personal-loan'])], [50, -613]);
  refused(runtime, tx({ subcategory_key: 'debt-repayment', from_account_id: ids.current, from_amount: '50', to_account_id: ids.savings, to_amount: '50' }), 'to_account_ineligible');
  refused(runtime, tx({ subcategory_key: 'debt-repayment', from_account_id: ids.current, from_amount: '50' }), 'to_account_required');
  // An adjustment has exactly one side.
  saved(runtime.post(tx({ subcategory_key: 'balance-decrease', from_account_id: ids.cash, from_amount: '5' })));
  assert.equal(balance(runtime, ids.cash), 95);
  refused(runtime, tx({ subcategory_key: 'balance-decrease', from_account_id: ids.cash, from_amount: '5', to_account_id: ids.current, to_amount: '5' }), 'to_account_not_allowed');
  refused(runtime, tx({ subcategory_key: 'balance-increase', from_account_id: ids.cash, from_amount: '5' }), 'from_account_not_allowed');
});

test('rule 7: nothing may be dated before the account\'s tracking_from', () => {
  const { runtime, ids } = setup();
  refused(runtime, spend(ids, { occurred_at: '2026-07-23T23:59' }), 'before_tracking');
  refused(runtime, earn(ids, { occurred_at: '2026-01-01T09:00' }), 'before_tracking');
  saved(runtime.post(spend(ids, { occurred_at: '2026-07-24T00:00' })));   // the first moment is in
  // Either account of a transfer counts.
  const late = add(runtime, { name: 'New pot', subtype_key: 'savings', tracking_from: '2026-12-01' });
  refused(runtime, tx({ subcategory_key: 'move-money', occurred_at: '2026-11-30T12:00', from_account_id: ids.current, from_amount: '5', to_account_id: late, to_amount: '5' }), 'before_tracking');
});

test('occurred_at: missing, unreadable or more than a day ahead is refused', () => {
  const { runtime, ids } = setup();
  for (const when of ['yesterday', '2026-02-30T10:00', '2026-12-20T25:00', '20/12/2026 10:00', '=NOW()']) refused(runtime, spend(ids, { occurred_at: when }), 'occurred_at_invalid');
  // Nothing at all is its own refusal, with its own sentence (0.42).
  for (const when of ['', undefined, '   ']) refused(runtime, spend(ids, { occurred_at: when }), 'occurred_at_required');
  refused(runtime, spend(ids, { occurred_at: '2026-12-22T12:01' }), 'occurred_at_invalid');   // now is 21 Dec 12:00
  refused(runtime, spend(ids, { timezone: 'Mars/Olympus' }), 'occurred_at_invalid');
  saved(runtime.post(spend(ids, { occurred_at: '2026-12-22T12:00' })));   // exactly a day ahead
  saved(runtime.post(spend(ids, { occurred_at: '2026-12-20 18:30:15' })));
  // "A day ahead" is measured in the transaction's own timezone.
  saved(runtime.post(spend(ids, { occurred_at: '2026-12-22T17:30', timezone: 'Asia/Kolkata' })));
  refused(runtime, spend(ids, { occurred_at: '2026-12-22T17:31', timezone: 'Asia/Kolkata' }), 'occurred_at_invalid');
  assert.deepEqual(stored(runtime).map(row => [row.occurred_at, row.timezone]).slice(1),
    [['2026-12-20T18:30:15', 'Europe/London'], ['2026-12-22T17:30:00', 'Asia/Kolkata']]);
});

test('the rules are checked in order', () => {
  const { runtime, ids } = setup();
  // Everything wrong at once: the subcategory is named first, then From, then To, then the amount, then the date.
  const all = { action: 'create_transaction', subcategory_key: 'nope', from_account_id: 'x', from_amount: '0', to_account_id: 'x', to_amount: '0', occurred_at: 'never' };
  refused(runtime, all, 'subcategory_invalid');
  refused(runtime, { ...all, subcategory_key: 'move-money' }, 'from_account_ineligible');
  refused(runtime, { ...all, subcategory_key: 'move-money', from_account_id: ids.current }, 'to_account_ineligible');
  refused(runtime, { ...all, subcategory_key: 'move-money', from_account_id: ids.current, to_account_id: ids.current }, 'amount_invalid');
  refused(runtime, { ...all, subcategory_key: 'move-money', from_account_id: ids.current, to_account_id: ids.current, from_amount: '1', to_amount: '2' }, 'same_account');
  refused(runtime, { ...all, subcategory_key: 'move-money', from_account_id: ids.current, to_account_id: ids.savings, from_amount: '1', to_amount: '2' }, 'amounts_differ');
  refused(runtime, { ...all, subcategory_key: 'move-money', from_account_id: ids.current, to_account_id: ids.savings, from_amount: '1', to_amount: '1' }, 'occurred_at_invalid');
  refused(runtime, { ...all, subcategory_key: 'move-money', from_account_id: ids.current, to_account_id: ids.savings, from_amount: '1', to_amount: '1', occurred_at: '2026-01-01T00:00' }, 'before_tracking');
});

test('a spend that takes a card past its limit is saved, with a warning', () => {
  const { runtime, ids } = setup();
  const card = ids['credit-card'];   // owes 663, limit 700
  assert.deepEqual(saved(runtime.post(spend(ids, { from_account_id: card, from_amount: '37' }))).warnings, []);   // exactly at the limit
  const data = saved(runtime.post(spend(ids, { from_account_id: card, from_amount: '0.01' })));
  assert.deepEqual(data.warnings, ['over_credit_limit']);
  assert.ok(data.warning_text.length > 0);
  assert.equal(stored(runtime).length, 2);
  assert.equal(balance(runtime, card), -700.01);
  // A repayment that leaves it over the limit does not warn: it made things better.
  assert.deepEqual(saved(runtime.post(tx({ subcategory_key: 'debt-repayment', from_account_id: ids.current, from_amount: '0.01', to_account_id: card, to_amount: '0.01' }))).warnings, []);
});

test('a repayment that takes a debt above zero is saved, with a warning', () => {
  const { runtime, ids } = setup();
  const bank = add(runtime, { name: 'Big bank', opening_balance: '5000' });
  const pay = amount => tx({ subcategory_key: 'debt-repayment', from_account_id: bank, from_amount: amount, to_account_id: ids['personal-loan'], to_amount: amount });
  assert.deepEqual(saved(runtime.post(pay('663'))).warnings, []);   // exactly settled
  const data = saved(runtime.post(pay('1')));
  assert.deepEqual(data.warnings, ['liability_above_zero']);
  assert.match(data.warning_text, /above zero/);
});

test('table-driven: every income and spending subcategory saves with an eligible account and fails with an ineligible one', () => {
  const { runtime, ids } = setup();
  const options = runtime.get({ action: 'get_options' }).data;
  const members = Object.fromEntries(options.account_scopes.map(scope => [scope.scope_key, scope.subtype_keys]));
  const all = options.account_types.map(type => type.subtype_key);
  const rows = options.categories.filter(row => row.kind_key === 'income' || row.kind_key === 'spending');
  assert.equal(rows.length > 40, true);
  let count = 0;
  for (const row of rows) {
    const side = row.kind_key === 'income' ? 'to' : 'from';
    const scope = members[row[side + '_scope_key']];
    assert.ok(Array.isArray(scope) && scope.length > 0, row.subcategory_key);
    for (const subtype of all) {
      const body = tx({ subcategory_key: row.subcategory_key, [side + '_account_id']: ids[subtype], [side + '_amount']: '1' });
      if (scope.includes(subtype)) { saved(runtime.post(body)); count++; }
      else refused(runtime, body, side + '_account_ineligible');
    }
    // The other side is never allowed.
    const other = side === 'to' ? 'from' : 'to';
    refused(runtime, tx({ subcategory_key: row.subcategory_key, [side + '_account_id']: ids[scope[0]], [side + '_amount']: '1', [other + '_account_id']: ids.current, [other + '_amount']: '1' }), other + '_account_not_allowed');
  }
  assert.equal(stored(runtime).length, count);
});

test('get_options gives the add form its kinds, and each subcategory the accounts its sides may use', () => {
  const { runtime, ids } = setup();
  const options = runtime.get({ action: 'get_options' }).data;
  const form = options.add_form;
  assert.deepEqual(form.kinds, [{ kind_key: 'spending', kind_value: 'Spending', icon: 'out', default_subcategory_key: '', hint: 'Money you paid out' }, { kind_key: 'income', kind_value: 'Income', icon: 'in', default_subcategory_key: '', hint: 'Money that came in' },
    // A transfer opens on Move money, whichever was used last (W10, 0.43).
    { kind_key: 'transfer', kind_value: 'Transfer', icon: 'swap', default_subcategory_key: 'move-money', hint: 'Moved between your accounts' }, { kind_key: 'adjustment', kind_value: 'Adjustment', icon: 'adjust', default_subcategory_key: '', hint: 'Correct a balance' }]);   // task 07: all four
  assert.equal(form.default_kind, 'spending');
  assert.equal(form.timezone, 'Europe/London');
  assert.equal(form.categories.length, options.categories.length);
  const of = key => form.categories.find(row => row.subcategory_key === key);
  assert.equal(of('groceries').to, null);
  assert.deepEqual([of('groceries').from.label, of('groceries').from.hint], ['Paid from', 'Anything you can pay with: Current, Savings, Cash, Credit Card, Buy Now Pay Later.']);
  assert.deepEqual(of('groceries').from.account_ids.slice().sort(), [ids.current, ids.savings, ids.cash, ids['credit-card'], ids.bnpl].sort());
  assert.equal(of('monthly-pay').from, null);
  assert.equal(of('monthly-pay').to.label, 'Paid into');
  assert.deepEqual(of('monthly-pay').to.account_ids.slice().sort(), [ids.current, ids.savings, ids.cash].sort());
  assert.deepEqual([of('groceries').icon, of('groceries').category_value, of('groceries').kind_value], ['food', 'Food', 'Spending']);
  // Every id a side offers is an account in the form's list, with the words to show.
  const known = new Set(form.accounts.map(account => account.id));
  for (const row of form.categories) for (const side of [row.from, row.to]) if (side !== null) for (const id of side.account_ids) assert.ok(known.has(id));
  assert.deepEqual(form.accounts.find(account => account.id === ids.current), { id: ids.current, label: 'My Current · Current · GBP', amount_label: 'Amount (GBP)',
    currency_code: 'GBP', project_id: '', sent_label: 'Amount sent (GBP)', received_label: 'Amount received (GBP)' });
  assert.equal(form.amount_label, 'Amount');
  // What the form offers is exactly what the server accepts.
  for (const id of of('groceries').from.account_ids) saved(runtime.post(spend(ids, { from_account_id: id })));
  // A closed account is no longer offered.
  const shown = runtime.get({ action: 'view_accounts' }).data.groups.flatMap(group => group.accounts).find(row => row.id === ids.bnpl);
  runtime.post(tx({ subcategory_key: 'debt-repayment', from_account_id: ids.current, from_amount: '683', to_account_id: ids.bnpl, to_amount: '683' }));
  assert.equal(runtime.post({ action: 'close_account', id: ids.bnpl, updated_at: shown.updated_at }).ok, true);
  assert.equal(runtime.get({ action: 'get_options' }).data.add_form.categories.find(row => row.subcategory_key === 'groceries').from.account_ids.includes(ids.bnpl), false);
});

test('the add form lists recently used subcategories first, within their kind', () => {
  const { runtime, clock, ids } = setup();
  const keys = () => runtime.get({ action: 'get_options' }).data.add_form.categories.map(row => row.subcategory_key);
  const before = keys();
  assert.equal(before[0] !== 'eating-out' && before[0] !== 'fuel', true);
  saved(runtime.post(spend(ids, { subcategory_key: 'eating-out' })));
  clock.now += 60000;
  saved(runtime.post(spend(ids, { subcategory_key: 'fuel' })));
  clock.now += 60000;
  saved(runtime.post(earn(ids, { subcategory_key: 'bonus' })));
  const after = keys();
  assert.deepEqual(after.slice(0, 2), ['fuel', 'eating-out']);
  // Income has its own recent list: bonus now leads the income rows, straight after the last spending row.
  assert.equal(after.indexOf('bonus'), before.findIndex(key => key === 'monthly-pay'));
  assert.deepEqual(after.slice().sort(), before.slice().sort());   // nothing gained or lost
  // The rest keep their order.
  assert.deepEqual(after.filter(key => !['fuel', 'eating-out', 'bonus'].includes(key)), before.filter(key => !['fuel', 'eating-out', 'bonus'].includes(key)));
});

test('view_transactions shows only the month asked for, newest first, each row ready to render', () => {
  const { runtime, clock, ids } = setup();
  saved(runtime.post(spend(ids, { occurred_at: '2026-12-01T09:00', description: 'Tesco' })));
  saved(runtime.post(earn(ids, { occurred_at: '2026-12-20T08:00' })));
  saved(runtime.post(spend(ids, { occurred_at: '2026-12-20T19:00', from_account_id: ids['credit-card'], from_amount: '12.50', subcategory_key: 'eating-out' })));
  saved(runtime.post(spend(ids, { occurred_at: '2026-11-30T10:00', description: 'November' })));
  clock.now += 1000;
  saved(runtime.post(spend(ids, { occurred_at: '2026-12-20T19:00', from_amount: '3' })));   // same minute, entered later
  const data = saved(runtime.get({ action: 'view_transactions', month: '2026-12' }));
  assert.deepEqual([data.month, data.month_label, data.display_currency, data.count, data.note], ['2026-12', 'December 2026', 'GBP', 4, '']);
  assert.deepEqual(data.days.map(day => [day.day, day.label, day.spent_text, day.rows.length]), [['2026-12-20', 'Sun 20 Dec', 'spent £15.50', 3], ['2026-12-01', 'Tue 1 Dec', 'spent £20.00', 1]]);
  const rows = data.days.flatMap(day => day.rows);
  assert.deepEqual(rows.map(row => [row.title, row.line, row.amount_text, row.tone, row.kind_key, row.icon]), [
    ['Groceries', 'My Current', '−£3.00', '', 'spending', 'food'],
    ['Eating out', 'My Credit Card', '−£12.50', '', 'spending', 'food'],
    ['Monthly pay', 'My Current', '+£6,400.00', 'pos', 'income', 'briefcase'],
    ['Tesco', 'Groceries · My Current', '−£20.00', '', 'spending', 'food'],
  ]);
  for (const row of rows) { assert.match(row.id, /^[0-9a-f-]{36}$/); assert.ok(row.updated_at.length > 0); assert.equal(row.small_text, ''); }
  assert.deepEqual(data.totals, { income: { amount: '6400.00', text: '£6,400' }, spending: { amount: '35.50', text: '£36' } });
  assert.equal(data.summary, '4 transactions · in £6,400 · out £36');
  // No month asked for means this month; nonsense means this month too.
  assert.equal(runtime.get({ action: 'view_transactions' }).data.count, 4);
  assert.equal(runtime.get({ action: 'view_transactions', month: '2026-13' }).data.month, '2026-12');
  const november = runtime.get({ action: 'view_transactions', month: '2026-11' }).data;
  assert.deepEqual([november.count, november.days[0].rows[0].title, november.summary], [1, 'November', '1 transaction · in £0 · out £20']);
  const empty = runtime.get({ action: 'view_transactions', month: '2026-08' }).data;
  assert.deepEqual([empty.count, empty.days, empty.summary, empty.empty_text], [0, [], '', 'Nothing recorded in August 2026.']);
});

test('a transaction at 23:30 on the last day of a month belongs to that month, in its own timezone', () => {
  const { runtime, ids } = setup();
  saved(runtime.post(spend(ids, { occurred_at: '2026-11-30T23:30' })));
  // 23:30 in India on 30 November is still 30 November there, whatever the server's zone.
  saved(runtime.post(spend(ids, { occurred_at: '2026-11-30T23:30', timezone: 'Asia/Kolkata', from_amount: '7' })));
  saved(runtime.post(spend(ids, { occurred_at: '2026-12-01T00:00', from_amount: '9' })));
  const month = key => runtime.get({ action: 'view_transactions', month: key }).data;
  assert.deepEqual(month('2026-11').days.flatMap(day => day.rows).map(row => row.amount_text).sort(), ['−£20.00', '−£7.00']);
  assert.deepEqual(month('2026-12').days.flatMap(day => day.rows).map(row => row.amount_text), ['−£9.00']);
  // A cell Sheets has turned into a date is read the same way.
  const sheet = tab(runtime, 'transactions');
  sheet.rows[1][sheet.rows[0].indexOf('occurred_at')] = new Date('2026-11-30T23:30:00Z');   // the sheet's zone is London, on GMT
  runtime.ctx.bumpDataVersion_();
  assert.equal(month('2026-11').count, 2);
});

test('totals convert each row at the rate on its own date', () => {
  const { runtime, ids } = setup();
  const rupees = add(runtime, { name: 'ICICI', currency_code: 'INR', opening_balance: '500000' });
  saved(runtime.post(spend(ids, { occurred_at: '2026-12-10T10:00', from_amount: '100' })));                              // £100
  saved(runtime.post(spend(ids, { occurred_at: '2026-12-11T10:00', from_account_id: rupees, from_amount: '11500' })));    // ₹11,500 at 115 = £100
  const december = runtime.get({ action: 'view_transactions', month: '2026-12' }).data;
  assert.equal(december.totals.spending.amount, '200.00');
  assert.deepEqual(december.days.map(day => day.spent_text), ['spent £100.00', 'spent £100.00']);
  assert.equal(december.days[0].rows[0].amount_text, '−₹11,500.00');   // the row itself stays in its own currency
  // The same rupees in November were worth more pounds: ₹100 to the pound then.
  saved(runtime.post(spend(ids, { occurred_at: '2026-11-15T10:00', from_account_id: rupees, from_amount: '11500' })));
  saved(runtime.post(earn(ids, { occurred_at: '2026-11-16T10:00', to_account_id: rupees, to_amount: '37000', subcategory_key: 'rent-received' })));
  const november = runtime.get({ action: 'view_transactions', month: '2026-11' }).data;
  assert.deepEqual([november.totals.spending.amount, november.totals.income.amount], ['115.00', '370.00']);
  // In rupees the pound spend converts the other way, at its own date.
  assert.equal(runtime.post({ action: 'update_setting', key: 'display_currency', value: 'INR' }).ok, true);
  assert.equal(runtime.get({ action: 'view_transactions', month: '2026-12' }).data.totals.spending.text, '₹23,000');
});

test('a row with no rate on its date is shown, left out of the totals, and the screen says so', () => {
  const { runtime, ids } = setup();
  const rupees = add(runtime, { name: 'ICICI', currency_code: 'INR', opening_balance: '500', tracking_from: '2026-08-01' });
  saved(runtime.post(spend(ids, { occurred_at: '2026-09-10T10:00', from_account_id: rupees, from_amount: '100' })));   // before the first stored rate
  saved(runtime.post(spend(ids, { occurred_at: '2026-09-11T10:00', from_amount: '5' })));
  const data = saved(runtime.get({ action: 'view_transactions', month: '2026-09' }));
  assert.equal(data.count, 2);
  assert.equal(data.totals.spending.amount, '5.00');
  assert.match(data.note, /INR/);
});

test('a deleted transaction is ignored by balances, the list and the months', () => {
  const { runtime, ids } = setup();
  saved(runtime.post(spend(ids, { occurred_at: '2026-10-05T10:00' })));
  const sheet = tab(runtime, 'transactions');
  sheet.rows[1][sheet.rows[0].indexOf('deleted_at')] = '2026-12-21T12:00:00.000Z';
  runtime.ctx.bumpDataVersion_();
  assert.equal(balance(runtime, ids.current), 100);
  assert.equal(runtime.get({ action: 'view_transactions', month: '2026-10' }).data.count, 0);
  assert.deepEqual(runtime.get({ action: 'view_months' }).data.months.map(m => m.month), ['2026-12']);
});

test('view_months lists the months that have transactions, newest first, and always this month', () => {
  const { runtime, ids } = setup();
  assert.deepEqual(saved(runtime.get({ action: 'view_months' })), { current: '2026-12', months: [{ month: '2026-12', label: 'December 2026', short_label: 'Dec 2026' }],
    names: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], title: 'Choose a month', current_label: 'This month' });
  saved(runtime.post(spend(ids, { occurred_at: '2026-09-30T23:30' })));
  saved(runtime.post(spend(ids, { occurred_at: '2026-11-02T10:00' })));
  saved(runtime.post(spend(ids, { occurred_at: '2026-11-20T10:00' })));
  assert.deepEqual(runtime.get({ action: 'view_months' }).data.months.map(m => [m.month, m.short_label]), [['2026-12', 'Dec 2026'], ['2026-11', 'Nov 2026'], ['2026-09', 'Sep 2026']]);
});

test('once an account has transactions its type and currency are fixed, and the form is told why', () => {
  const { runtime, ids } = setup();
  const shown = () => runtime.get({ action: 'view_accounts' }).data.groups.flatMap(group => group.accounts).find(row => row.id === ids.current);
  const edit = fields => ({ action: 'update_account', id: ids.current, updated_at: shown().updated_at, ...shown().form, terms: {}, ...fields });
  assert.deepEqual(shown().locked_fields, []);
  saved(runtime.post(spend(ids)));
  assert.deepEqual([shown().locked_fields, shown().locked_reason], [['subtype_key', 'currency_code'], 'Fixed: this account has transactions.']);
  for (const fields of [{ subtype_key: 'savings' }, { currency_code: 'INR' }]) {
    const response = runtime.post(edit(fields));
    assert.deepEqual([response.ok, response.error], [false, 'account_in_use']);
  }
  assert.equal(runtime.post(edit({ name: 'Renamed', opening_balance: '150' })).ok, true);
  assert.deepEqual([shown().name, shown().value_text, shown().form.subtype_key, shown().form.currency_code], ['Renamed', '£130.00', 'current', 'GBP']);
  // An account with none can still change both.
  const other = runtime.get({ action: 'view_accounts' }).data.groups.flatMap(group => group.accounts).find(row => row.id === ids.cash);
  assert.equal(runtime.post({ action: 'update_account', id: ids.cash, updated_at: other.updated_at, ...other.form, terms: {}, subtype_key: 'savings', currency_code: 'INR' }).ok, true);
});

test('tracking_from may move back, but never past the account\'s first transaction', () => {
  const { runtime, ids } = setup();
  const shown = () => runtime.get({ action: 'view_accounts' }).data.groups.flatMap(group => group.accounts).find(row => row.id === ids.current);
  const move = day => runtime.post({ action: 'update_account', id: ids.current, updated_at: shown().updated_at, ...shown().form, terms: {}, tracking_from: day });
  saved(runtime.post(spend(ids, { occurred_at: '2026-10-05T10:00' })));
  saved(runtime.post(earn(ids, { occurred_at: '2026-09-01T09:00' })));
  const late = move('2026-09-02');
  assert.deepEqual([late.ok, late.error], [false, 'account_tracking_in_use']);
  assert.ok(late.message.length > 0);
  assert.equal(shown().form.tracking_from, '2026-07-24');
  assert.equal(move('2026-09-01').ok, true);    // the day of the first transaction is fine
  assert.equal(move('2026-01-01').ok, true);    // and back as far as wanted
  // No transaction is ever left before tracking_from.
  for (const row of stored(runtime)) assert.equal(row.occurred_at >= '2026-01-01T00:00:00', true);
});

test('a tab named transactions left by the old app is set aside, untouched', () => {
  const { Sheet } = require('./support/gas-runtime.cjs');
  const old = new Sheet('transactions', [['date', 'type', 'amount', 'account', 'category'], ['2025-01-01', 'money-out', 5, 'Example Bank', 'Food']]);
  const runtime = gasRuntime({ clock: { now: NOON }, sheets: [old], properties: { LEDGER_COLUMN_ORDER: '1.14' } });
  runtime.post({ action: 'seed_lookups' });
  // A read writes nothing (0.47): the old tab reads as an empty one, and stays where it is.
  assert.deepEqual(runtime.get({ action: 'view_months' }).data.months.map(m => m.month), ['2026-12']);
  assert.equal(old.name, 'transactions');
  // The first change that writes a transaction sets it aside.
  const bank = add(runtime, {});
  saved(runtime.post(tx({ subcategory_key: 'groceries', from_account_id: bank, from_amount: '20.00' })));
  assert.equal(old.name, 'old_transactions');
  assert.deepEqual(old.rows[1], ['2025-01-01', 'money-out', 5, 'Example Bank', 'Food']);
  assert.equal(tab(runtime, 'transactions').rows[0].includes('from_account_id'), true);
  assert.equal(stored(runtime).length, 1);
});

test('typed text that Sheets would read as a formula is stored as text and read back unchanged', () => {
  const { runtime, ids } = setup();
  const guard = runtime.ctx.cellValue_;
  assert.deepEqual(['=1+1', '+44 20', '-5 refund', '@home', "'quoted", 'Tesco', '', '2026-12-21T12:00:00.000Z'].map(guard),
    ["'=1+1", "'+44 20", "'-5 refund", "'@home", "''quoted", 'Tesco', '', '2026-12-21T12:00:00.000Z']);
  assert.deepEqual([guard(-5), guard(0), guard(true), guard(null)], [-5, 0, true, null]);   // only text is touched

  const texts = ['=HYPERLINK("http://x","y")', '+44 7700 900123', '-5 refund', '@home', "'til Friday"];
  for (const text of texts) saved(runtime.post(spend(ids, { description: text, area: text, city: text, country: text })));
  assert.equal(tab(runtime, 'transactions').formulas, 0);   // nothing reached the sheet as a formula
  assert.deepEqual(stored(runtime).map(row => row.description), texts);
  assert.deepEqual(stored(runtime).map(row => row.city), texts);
  const titles = runtime.get({ action: 'view_transactions', month: '2026-12' }).data.days.flatMap(day => day.rows).map(row => row.title);
  assert.deepEqual(titles.slice().sort(), texts.slice().sort());

  // Accounts (task 05): name, institution, and a valuation's note.
  const id = add(runtime, { name: '=SUM(A1:A9)', institution: '+Bank', subtype_key: 'stocks-shares' });
  assert.equal(runtime.post({ action: 'create_valuation', account_id: id, valued_on: '2026-12-01', value: '5', note: '@broker' }).ok, true);
  const row = () => runtime.get({ action: 'view_accounts' }).data.groups.flatMap(group => group.accounts).find(r => r.id === id);
  assert.deepEqual([row().name, row().form.name, row().form.institution], ['=SUM(A1:A9)', '=SUM(A1:A9)', '+Bank']);
  // Saving the edit form again rewrites the whole row; it is still text.
  assert.equal(runtime.post({ action: 'update_account', id, updated_at: row().updated_at, ...row().form, terms: {}, institution: '-Bank' }).ok, true);
  assert.deepEqual([row().name, row().form.institution], ['=SUM(A1:A9)', '-Bank']);
  assert.equal(objects(runtime, 'account_valuations')[0].note, '@broker');
  // The same name cannot be taken twice, guarded or not.
  assert.equal(runtime.post({ action: 'create_account', name: '=sum(a1:a9)', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0' }).error, 'account_name_taken');
  for (const name of ['accounts', 'account_valuations', 'account_terms']) assert.equal(tab(runtime, name).formulas, 0, name);
});

test('the sign-in log stores what the browser reports as text, never as a formula', () => {
  const runtime = gasRuntime({ clock: { now: NOON }, properties: { MERIDIAN_FULCRUM_PIN: '4321' } });
  const meta = { ip: '=1+1', city: '=IMPORTXML("http://x","//a")', country: '+UK', ua: '@agent' };
  runtime.anon.post({ action: 'verify', pin: '0000', totp: '000000', ...meta });
  runtime.anon.post({ action: 'verify', pin: '0000', totp: '000000', ...meta });
  const log = tab(runtime, 'audit_access');
  assert.equal(log.formulas, 0);
  assert.equal(log.rows.length, 2);   // the second attempt found the first one's row
  assert.deepEqual([...log.rows[1].slice(0, 4)], ['=1+1', '=IMPORTXML("http://x","//a")', '+UK', '@agent']);
});

