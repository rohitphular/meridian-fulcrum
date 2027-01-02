// Task 09, server side: payees as rows. Matching by normalised name, a payee
// added in the same save as its transaction, rename, merge, retire, the hint
// under the payee field and the Payees screen's payload.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime, Sheet } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');   // a Monday; London is on GMT

// The lookups seeded, December rates (₹115 to the pound), two bank accounts,
// one in rupees, a card and a loan.
function setup(options = {}) {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock, ...options });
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
  };
  // Each save a second after the last, so "most recent" is decided.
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
  const sheet = tab(runtime, name);
  if (sheet === undefined) return [];
  const [headers, ...rows] = sheet.rows;
  return rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]])));
};
const payees = runtime => objects(runtime, 'payees');
const stored = runtime => objects(runtime, 'transactions');
const tx = fields => ({ action: 'create_transaction', occurred_at: '2026-12-20T18:30', ...fields });
const spend = (ids, fields) => tx({ subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '10', ...fields });
const saved = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
const options = runtime => saved(runtime.get({ action: 'get_options' }));
const view = (runtime, fields = {}) => saved(runtime.get({ action: 'view_payees', ...fields }));
const listed = runtime => saved(runtime.get({ action: 'view_transactions', month: '2026-12' })).days.flatMap(day => day.rows);
const byName = (runtime, name) => payees(runtime).find(row => row.name === name);
// Refused with this code and a sentence; no tab and no data version changed.
function refused(runtime, body, code) {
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

test('normalise_: capitals, spaces and punctuation do not make a different payee', () => {
  const { ctx } = gasRuntime();
  const forms = ["Sainsbury's", 'sainsburys', ' SAINSBURYS '].map(ctx.normalise_);
  assert.deepEqual(forms, ['sainsburys', 'sainsburys', 'sainsburys']);
  assert.equal(ctx.normalise_('Marks & Spencer'), 'marksspencer');
  assert.equal(ctx.normalise_('Café 21'), 'cafe21');           // letters of any alphabet, and digits, stay; an accent does not make a different payee
  assert.notEqual(ctx.normalise_('Apple'), ctx.normalise_('Apple Store'));
  assert.deepEqual([ctx.normalise_(''), ctx.normalise_(' - '), ctx.normalise_(null)], ['', '', '']);
});

test('a spend with a new name adds one payee with only a name, and the transaction references it', () => {
  const { runtime, ids, post } = setup();
  const data = saved(post(spend(ids, { payee_name: "  Sainsbury's " })));
  assert.equal(payees(runtime).length, 1);
  const row = payees(runtime)[0];
  assert.deepEqual([row.name, row.payee_type_key, row.channel, row.area, row.city, row.country, row.linked_account_id, row.beneficiary_key, row.is_active, row.merged_into_id, row.notes, row.deleted_at],
    ["Sainsbury's", '', '', '', '', '', '', '', true, '', '', '']);
  assert.ok(row.id.length > 0 && row.created_at === row.updated_at);
  assert.equal(stored(runtime)[0].payee_id, row.id);
  assert.deepEqual(data.payee, { id: row.id, name: "Sainsbury's", created: true, revived: false });
  assert.equal(data.transaction.payee_id, row.id);
  assert.match(data.message, /^Saved\. New payee “Sainsbury's” added\. Example Bank is now £990\.00\.$/);
});

test('a payee added with a transaction takes its location when one was given', () => {
  const { runtime, ids, post } = setup();
  saved(post(spend(ids, { payee_name: 'Fred Bakery', area: 'Isleworth', city: 'London', country: 'UK' })));
  const row = byName(runtime, 'Fred Bakery');
  assert.deepEqual([row.area, row.city, row.country], ['Isleworth', 'London', 'UK']);
  // A later transaction somewhere else does not move the payee.
  saved(post(spend(ids, { payee_name: 'fred bakery', area: 'Paddington' })));
  assert.equal(byName(runtime, 'Fred Bakery').area, 'Isleworth');
});

test("a spend with payee_name 'sainsburys' uses the existing Sainsbury's; no new row", () => {
  const { runtime, ids, post } = setup();
  const first = saved(post(spend(ids, { payee_name: "Sainsbury's" })));
  const before = JSON.stringify(tab(runtime, 'payees').rows);
  for (const name of ['sainsburys', ' SAINSBURYS ', "SAINSBURY'S"]) {
    const data = saved(post(spend(ids, { payee_name: name })));
    assert.deepEqual(data.payee, { id: first.payee.id, name: "Sainsbury's", created: false, revived: false });
    assert.equal(data.message.includes('New payee'), false);
  }
  assert.equal(JSON.stringify(tab(runtime, 'payees').rows), before);   // the first spelling is the one kept
  assert.deepEqual(stored(runtime).map(row => row.payee_id), Array(4).fill(first.payee.id));
});

test('income takes a payee too, and payee_id names one directly', () => {
  const { runtime, ids, post } = setup();
  const pay = saved(post(tx({ subcategory_key: 'monthly-pay', to_account_id: ids.bank, to_amount: '6400', payee_name: 'Vega Investments' })));
  const again = saved(post(tx({ subcategory_key: 'monthly-pay', to_account_id: ids.bank, to_amount: '6400', payee_id: pay.payee.id })));
  assert.equal(again.transaction.payee_id, pay.payee.id);
  assert.equal(payees(runtime).length, 1);
  // No payee at all stays allowed.
  assert.equal(saved(post(spend(ids))).payee, null);
  assert.equal(stored(runtime)[2].payee_id, '');
});

test('an invalid spend with a new payee name writes nothing to either tab', () => {
  const { runtime, ids } = setup();
  runtime.ctx.payeesSheet_();
  runtime.ctx.transactionsSheet_();
  refused(runtime, spend(ids, { payee_name: 'Fred Bakery', from_amount: '0' }), 'amount_invalid');
  refused(runtime, spend(ids, { payee_name: 'Fred Bakery', occurred_at: '2026-01-01T10:00' }), 'before_tracking');
  refused(runtime, spend(ids, { payee_name: 'Fred Bakery', subcategory_key: 'no-such' }), 'subcategory_invalid');
  assert.deepEqual([payees(runtime).length, stored(runtime).length], [0, 0]);
  // A name with no letter or digit is no name.
  refused(runtime, spend(ids, { payee_name: ' -- ' }), 'payee_name_required');
});

test('a transfer or an adjustment with a payee is refused: payee_not_allowed', () => {
  const { runtime, ids, post } = setup();
  const known = saved(post(spend(ids, { payee_name: 'Tesco' }))).payee.id;
  const transfer = tx({ subcategory_key: 'move-money', from_account_id: ids.bank, from_amount: '50', to_account_id: ids.savings, to_amount: '50' });
  refused(runtime, { ...transfer, payee_name: 'Tesco' }, 'payee_not_allowed');
  refused(runtime, { ...transfer, payee_name: 'Someone new' }, 'payee_not_allowed');
  refused(runtime, { ...transfer, payee_id: known }, 'payee_not_allowed');
  refused(runtime, tx({ subcategory_key: 'balance-decrease', from_account_id: ids.bank, from_amount: '3', payee_name: 'Tesco' }), 'payee_not_allowed');
  // An empty payee field is no payee.
  assert.equal(saved(post({ ...transfer, payee_name: '' })).transaction.payee_id, '');
  assert.equal(payees(runtime).length, 1);
});

test('payee_id that is unknown or retired is refused: payee_invalid', () => {
  const { runtime, ids, post } = setup();
  const tesco = saved(post(spend(ids, { payee_name: 'Tesco' }))).payee.id;
  refused(runtime, spend(ids, { payee_id: 'no-such' }), 'payee_invalid');
  saved(post({ action: 'retire_payee', id: tesco, expected_updated_at: byName(runtime, 'Tesco').updated_at }));
  refused(runtime, spend(ids, { payee_id: tesco }), 'payee_invalid');
});

test('an edit keeps the payee when none is sent, changes it by name, clears it when sent empty, and drops it on a transfer', () => {
  const { runtime, ids, post } = setup();
  const was = saved(post(spend(ids, { payee_name: 'Tesco', description: 'weekly' }))).transaction;
  const body = fields => ({ action: 'update_transaction', id: was.id, expected_updated_at: stored(runtime)[0].updated_at, occurred_at: was.occurred_at,
    subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '12', description: 'weekly', ...fields });
  assert.equal(saved(post(body({}))).transaction.payee_id, was.payee_id);                 // nothing sent: kept
  const got = saved(runtime.get({ action: 'get_transaction', id: was.id }));
  assert.deepEqual([got.payee_id, got.payee_name], [was.payee_id, 'Tesco']);
  const moved = saved(post(body({ payee_name: 'Waitrose' })));                             // a new name: added with the edit
  assert.deepEqual([moved.payee.name, moved.payee.created, payees(runtime).length], ['Waitrose', true, 2]);
  assert.match(moved.message, /^Changes saved\. New payee “Waitrose” added\./);
  assert.equal(stored(runtime)[0].payee_id, moved.payee.id);
  // A refused edit adds no payee.
  refused(runtime, body({ payee_name: 'Aldi', from_amount: '0' }), 'amount_invalid');
  assert.equal(saved(post(body({ payee_name: '' }))).transaction.payee_id, '');            // sent empty: cleared
  saved(post(body({ payee_name: 'tesco' })));
  assert.equal(stored(runtime)[0].payee_id, was.payee_id);
  // Turned into a transfer with no payee sent: the payee goes, because a transfer has none.
  const asTransfer = saved(post({ action: 'update_transaction', id: was.id, expected_updated_at: stored(runtime)[0].updated_at, occurred_at: was.occurred_at,
    subcategory_key: 'move-money', from_account_id: ids.bank, from_amount: '12', to_account_id: ids.savings, to_amount: '12' }));
  assert.equal(asTransfer.transaction.payee_id, '');
});

test('rename Apple Store to apple when Apple exists: payee_name_taken, naming Apple', () => {
  const { runtime, ids, post } = setup();
  const apple = saved(post(spend(ids, { payee_name: 'Apple' }))).payee.id;
  saved(post(spend(ids, { payee_name: 'Apple Store' })));
  const store = byName(runtime, 'Apple Store');
  const response = refused(runtime, { action: 'update_payee', id: store.id, expected_updated_at: store.updated_at, name: 'apple' }, 'payee_name_taken');
  assert.deepEqual(response.data.payee, { id: apple, name: 'Apple' });
  assert.equal(response.message, '“apple” matches the existing payee Apple. Merge instead.');
  refused(runtime, { action: 'update_payee', id: store.id, expected_updated_at: store.updated_at, name: '  ' }, 'payee_name_required');
  refused(runtime, { action: 'update_payee', id: store.id, expected_updated_at: store.updated_at, name: '!!' }, 'payee_name_required');
});

test('rename with only a change of capitals in its own name is allowed, and every transaction shows the new name', () => {
  const { runtime, ids, post } = setup();
  saved(post(spend(ids, { payee_name: 'tfl' })));
  const row = byName(runtime, 'tfl');
  const data = saved(post({ action: 'update_payee', id: row.id, expected_updated_at: row.updated_at, name: 'TfL' }));
  assert.equal(data.message, 'Saved TfL (was tfl). Every transaction shows it.');
  const now = byName(runtime, 'TfL');
  assert.ok(now.updated_at > row.updated_at);
  assert.deepEqual([now.id, now.created_at], [row.id, row.created_at]);
  assert.equal(listed(runtime)[0].title, 'TfL');
  // The copy on screen is now out of date.
  refused(runtime, { action: 'update_payee', id: row.id, expected_updated_at: row.updated_at, name: 'TFL' }, 'stale_write');
  refused(runtime, { action: 'update_payee', id: 'no-such', expected_updated_at: 'x', name: 'TFL' }, 'payee_not_found');
});

test('update_payee changes only what is sent; type and channel come from the fixed lists', () => {
  const { runtime, ids, post } = setup();
  saved(post(spend(ids, { payee_name: 'Tesco', area: 'Isleworth', city: 'London' })));
  const at = () => byName(runtime, 'Tesco').updated_at;
  const id = byName(runtime, 'Tesco').id;
  saved(post({ action: 'update_payee', id, expected_updated_at: at(), payee_type_key: 'merchant', channel: 'in-person', notes: '=big shop' }));
  let row = byName(runtime, 'Tesco');
  assert.deepEqual([row.name, row.payee_type_key, row.channel, row.area, row.city, row.notes], ['Tesco', 'merchant', 'in-person', 'Isleworth', 'London', '=big shop']);
  assert.equal(tab(runtime, 'payees').formulas, 0);
  saved(post({ action: 'update_payee', id, expected_updated_at: at(), payee_type_key: '', area: '' }));
  row = byName(runtime, 'Tesco');
  assert.deepEqual([row.payee_type_key, row.channel, row.area, row.city], ['', 'in-person', '', 'London']);
  refused(runtime, { action: 'update_payee', id, expected_updated_at: at(), payee_type_key: 'shop' }, 'payee_type_invalid');
  refused(runtime, { action: 'update_payee', id, expected_updated_at: at(), channel: 'phone' }, 'payee_channel_invalid');
});

test('linked_account_id must be an active liability account, beneficiary_key an active beneficiary: payee_link_invalid', () => {
  const { runtime, ids, post } = setup();
  saved(post(spend(ids, { payee_name: 'Zilch' })));
  const id = byName(runtime, 'Zilch').id;
  const at = () => byName(runtime, 'Zilch').updated_at;
  refused(runtime, { action: 'update_payee', id, expected_updated_at: at(), linked_account_id: ids.bank }, 'payee_link_invalid');
  refused(runtime, { action: 'update_payee', id, expected_updated_at: at(), linked_account_id: 'no-such' }, 'payee_link_invalid');
  refused(runtime, { action: 'update_payee', id, expected_updated_at: at(), beneficiary_key: 'nobody' }, 'payee_link_invalid');
  saved(post({ action: 'update_payee', id, expected_updated_at: at(), linked_account_id: ids.loan, beneficiary_key: 'reena', payee_type_key: 'lender' }));
  assert.deepEqual([byName(runtime, 'Zilch').linked_account_id, byName(runtime, 'Zilch').beneficiary_key], [ids.loan, 'reena']);
  assert.match(view(runtime).rows[0].line, /debt: Lendable · paid directly to Reena$/);
  // A closed debt cannot be linked.
  const loan = objects(runtime, 'accounts').find(row => row.id === ids.loan);
  const sheet = tab(runtime, 'accounts');
  sheet.rows[sheet.rows.findIndex(row => row.includes(ids.loan))][sheet.rows[0].indexOf('is_active')] = false;
  assert.equal(loan.is_active, true);
  saved(post(spend(ids, { payee_name: 'Klarna' })));
  refused(runtime, { action: 'update_payee', id: byName(runtime, 'Klarna').id, expected_updated_at: byName(runtime, 'Klarna').updated_at, linked_account_id: ids.loan }, 'payee_link_invalid');
  // Task 13: a payee that already names it keeps it, so its other fields can still be saved.
  saved(post({ action: 'update_payee', id, expected_updated_at: at(), linked_account_id: ids.loan, area: 'Online' }));
  assert.equal(byName(runtime, 'Zilch').linked_account_id, ids.loan);
  saved(post({ action: 'update_payee', id, expected_updated_at: at(), linked_account_id: '', beneficiary_key: '' }));
  assert.deepEqual([byName(runtime, 'Zilch').linked_account_id, byName(runtime, 'Zilch').beneficiary_key], ['', '']);
});

// A (1 transaction) and B (5), plus one deleted transaction that named A.
function mergeable() {
  const ctx = setup();
  const { runtime, ids, post } = ctx;
  const a = saved(post(spend(ids, { payee_name: 'Apple Store' }))).payee.id;
  const gone = saved(post(spend(ids, { payee_id: a }))).transaction;
  saved(post({ action: 'delete_transaction', id: gone.id, expected_updated_at: gone.updated_at }));
  let b = '';
  for (let i = 0; i < 5; i++) b = saved(post(spend(ids, { payee_name: 'Apple' }))).payee.id;
  return { ...ctx, a, b, gone };
}

test('merge A (1 transaction) into B (5): B has 6; A has deleted_at and merged_into_id = B; A is absent from get_options', () => {
  const { runtime, post, a, b, gone } = mergeable();
  assert.deepEqual(options(runtime).payees.map(row => row.name), ['Apple', 'Apple Store']);
  const before = stored(runtime).find(row => row.payee_id === a && row.deleted_at === '');
  const untouched = stored(runtime).find(row => row.payee_id === b);
  const version = runtime.ctx.dataVersion_();
  const data = saved(post({ action: 'merge_payee', from_id: a, into_id: b, expected_updated_at: byName(runtime, 'Apple Store').updated_at }));
  assert.deepEqual([data.moved, data.moved_recurring, data.message], [1, 0, 'Merged Apple Store into Apple: 1 transaction moved.']);
  assert.equal(runtime.ctx.dataVersion_(), version + 1);

  const live = stored(runtime).filter(row => row.deleted_at === '');
  assert.equal(live.filter(row => row.payee_id === b).length, 6);
  assert.equal(live.filter(row => row.payee_id === a).length, 0);
  // The moved row is stamped, so sync sees it; the others are exactly as they were.
  const after = stored(runtime).find(row => row.id === before.id);
  assert.ok(after.updated_at > before.updated_at);
  assert.deepEqual({ ...after, payee_id: '', updated_at: '' }, { ...before, payee_id: '', updated_at: '' });
  assert.deepEqual(stored(runtime).find(row => row.id === untouched.id), untouched);
  // A deleted transaction is left alone.
  assert.equal(stored(runtime).find(row => row.id === gone.id).payee_id, a);

  const from = byName(runtime, 'Apple Store'), into = byName(runtime, 'Apple');
  assert.ok(from.deleted_at !== '' && from.deleted_at === from.updated_at);
  assert.deepEqual([from.merged_into_id, into.merged_into_id, into.deleted_at], [b, '', '']);
  assert.deepEqual(options(runtime).payees, [{ id: b, name: 'Apple', project_id: '' }]);
  const rows = view(runtime).rows;
  assert.deepEqual(rows.map(row => [row.name, row.used]), [['Apple', 6]]);
  assert.deepEqual(listed(runtime).map(row => row.title), Array(6).fill('Apple'));
  // The old name is the payee it was merged into: typing it never makes the duplicate again.
  const match = saved(runtime.get({ action: 'match_payee', name: 'apple store' }));
  assert.deepEqual([match.is_new, match.match.id, match.hint.startsWith("Existing payee: Apple (that name was merged into it)")], [false, b, true]);
});

test('merge A into A, into a retired payee, into a merged one or into none: payee_merge_invalid', () => {
  const { runtime, ids, post, a, b } = mergeable();
  const at = name => byName(runtime, name).updated_at;
  refused(runtime, { action: 'merge_payee', from_id: a, into_id: a, expected_updated_at: at('Apple Store') }, 'payee_merge_invalid');
  refused(runtime, { action: 'merge_payee', from_id: a, into_id: '', expected_updated_at: at('Apple Store') }, 'payee_merge_invalid');
  refused(runtime, { action: 'merge_payee', from_id: a, into_id: 'no-such', expected_updated_at: at('Apple Store') }, 'payee_merge_invalid');
  refused(runtime, { action: 'merge_payee', from_id: 'no-such', into_id: b, expected_updated_at: 'x' }, 'payee_not_found');
  refused(runtime, { action: 'merge_payee', from_id: a, into_id: b, expected_updated_at: 'old' }, 'stale_write');
  const c = saved(post(spend(ids, { payee_name: 'Currys' }))).payee.id;
  saved(post({ action: 'retire_payee', id: c, expected_updated_at: at('Currys') }));
  refused(runtime, { action: 'merge_payee', from_id: a, into_id: c, expected_updated_at: at('Apple Store') }, 'payee_merge_invalid');
  // A retired payee can itself be merged away.
  saved(post({ action: 'merge_payee', from_id: c, into_id: b, expected_updated_at: at('Currys') }));
  refused(runtime, { action: 'merge_payee', from_id: a, into_id: c, expected_updated_at: at('Apple Store') }, 'payee_merge_invalid');
  refused(runtime, { action: 'merge_payee', from_id: c, into_id: b, expected_updated_at: at('Currys') }, 'payee_not_found');
});

test('merge already repoints the recurring tab when it exists, and never creates it', () => {
  const { runtime, post, a, b } = mergeable();
  assert.equal(tab(runtime, 'recurring_transactions'), undefined);
  runtime.sheets.push(new Sheet('recurring_transactions', [
    ['name', 'payee_id', 'id', 'created_at', 'updated_at', 'deleted_at'],
    ['Phone plan', a, 'r1', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', ''],
    ['Old plan', a, 'r2', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', '2026-12-02T00:00:00.000Z'],
    ['Music', b, 'r3', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', ''],
  ]));
  const data = saved(post({ action: 'merge_payee', from_id: a, into_id: b, expected_updated_at: byName(runtime, 'Apple Store').updated_at }));
  assert.deepEqual([data.moved, data.moved_recurring], [1, 1]);
  assert.equal(data.message, 'Merged Apple Store into Apple: 1 transaction moved, and 1 recurring transaction.');
  const rows = objects(runtime, 'recurring_transactions');
  assert.deepEqual(rows.map(row => row.payee_id), [b, a, b]);
  assert.ok(rows[0].updated_at > '2026-12-21');
  assert.deepEqual([rows[1].updated_at, rows[2].updated_at], ['2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z']);
});

test('a second request cannot interleave with a merge: the script lock is taken', () => {
  const { runtime, a, b } = mergeable();
  runtime.lock.free = false;
  refused(runtime, { action: 'merge_payee', from_id: a, into_id: b, expected_updated_at: byName(runtime, 'Apple Store').updated_at }, 'busy_retry');
});

test('retire a payee: absent from get_options; its transactions still show its name', () => {
  const { runtime, ids, post } = setup();
  const tesco = saved(post(spend(ids, { payee_name: 'Tesco' }))).payee.id;
  saved(post(spend(ids, { payee_name: 'Aldi' })));
  const data = saved(post({ action: 'retire_payee', id: tesco, expected_updated_at: byName(runtime, 'Tesco').updated_at }));
  assert.deepEqual([data.removed, data.message], [false, 'Tesco retired. Its history stays.']);
  assert.deepEqual([byName(runtime, 'Tesco').is_active, byName(runtime, 'Tesco').deleted_at], [false, '']);
  assert.deepEqual(options(runtime).payees.map(row => row.name), ['Aldi']);
  assert.deepEqual(options(runtime).add_form.payees.map(row => row.name), ['Aldi']);
  assert.deepEqual(listed(runtime).map(row => row.title).sort(), ['Aldi', 'Tesco']);
  const row = view(runtime).rows.find(entry => entry.name === 'Tesco');
  assert.deepEqual([row.is_active, row.flags, row.actions.map(action => action.key)], [false, [{ label: 'Retired', tone: 'neutral' }], ['edit', 'merge', 'transactions', 'explore']]);
  // An edit of its old transaction keeps it, by name or by id, and it stays retired.
  const was = stored(runtime)[0];
  const edit = fields => ({ action: 'update_transaction', id: was.id, expected_updated_at: stored(runtime)[0].updated_at, occurred_at: '2026-12-20T18:30',
    subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '11', ...fields });
  assert.equal(saved(post(edit({ payee_name: 'Tesco' }))).payee.revived, false);
  assert.equal(saved(post(edit({ payee_id: tesco }))).transaction.payee_id, tesco);
  assert.equal(byName(runtime, 'Tesco').is_active, false);
  // Its name still cannot be taken by another payee.
  const aldi = byName(runtime, 'Aldi');
  refused(runtime, { action: 'update_payee', id: aldi.id, expected_updated_at: aldi.updated_at, name: 'TESCO' }, 'payee_name_taken');
  // Typing its name on a new transaction brings it back.
  assert.match(saved(runtime.get({ action: 'match_payee', name: 'tesco' })).hint, /retired; saving brings it back$/);
  const back = saved(post(spend(ids, { payee_name: 'tesco' })));
  assert.deepEqual([back.payee.id, back.payee.revived], [tesco, true]);
  assert.match(back.message, /^Saved\. Tesco is back in the payee list\./);
  assert.deepEqual(options(runtime).payees.map(row => row.name), ['Aldi', 'Tesco']);
});

test('a payee that was never used is removed instead of retired: deleted_at set, the row stays', () => {
  const { runtime, ids, post } = setup();
  const only = saved(post(spend(ids, { payee_name: 'Mistyped' })));
  saved(post({ action: 'delete_transaction', id: only.transaction.id, expected_updated_at: only.transaction.updated_at }));
  const row = view(runtime).rows[0];
  assert.deepEqual([row.used, row.actions.map(action => action.label), row.retire.yes], [0, ['Edit', 'Transactions', 'Explore', 'Remove'], 'Yes, remove']);
  refused(runtime, { action: 'retire_payee', id: row.id, expected_updated_at: 'old' }, 'stale_write');
  const data = saved(post({ action: 'retire_payee', id: row.id, expected_updated_at: row.updated_at }));
  assert.deepEqual([data.removed, data.message], [true, 'Mistyped removed.']);
  assert.equal(payees(runtime).length, 1);
  assert.ok(payees(runtime)[0].deleted_at !== '');
  assert.deepEqual([view(runtime).count, options(runtime).payees], [0, []]);
  refused(runtime, { action: 'retire_payee', id: row.id, expected_updated_at: row.updated_at }, 'payee_not_found');
});

test('get_options: active payees by name, and each subcategory names the ones most used with it first', () => {
  const { runtime, ids, post } = setup();
  for (const [name, key] of [['Tesco', 'groceries'], ['Aldi', 'groceries'], ['aldi', 'groceries'], ['Wahaca', 'eating-out'], ['tesco', 'eating-out'], ['Boots', 'groceries']]) {
    saved(post(spend(ids, { payee_name: name, subcategory_key: key })));
  }
  saved(post(tx({ subcategory_key: 'monthly-pay', to_account_id: ids.bank, to_amount: '6400', payee_name: 'Vega Investments' })));
  const data = options(runtime);
  const id = name => data.payees.find(row => row.name === name).id;
  assert.deepEqual(data.payees.map(row => row.name), ['Aldi', 'Boots', 'Tesco', 'Vega Investments', 'Wahaca']);
  assert.deepEqual(Object.keys(data.payees[0]), ['id', 'name', 'project_id']);
  const form = data.add_form;
  assert.deepEqual(form.payees, data.payees);
  assert.equal(form.payee_hint, 'Pick a payee, or type a new name to add it.');
  const of = key => form.categories.find(row => row.subcategory_key === key);
  assert.deepEqual(of('groceries').payee, { label: 'Payee', placeholder: 'Search or add a payee', ids: [id('Aldi'), id('Boots'), id('Tesco')] });
  assert.deepEqual(of('eating-out').payee.ids, [id('Tesco'), id('Wahaca')]);
  assert.deepEqual(of('rent').payee.ids, []);
  assert.deepEqual([of('monthly-pay').payee.label, of('monthly-pay').payee.ids], ['Paid by', [id('Vega Investments')]]);
  // No payee field on the kinds that take none.
  assert.deepEqual([of('move-money').payee, of('balance-increase').payee, of('debt-repayment').payee], [null, null, null]);
});

test('match_payee: the existing payee and what it was last used for, a new name, or nothing typed', () => {
  const { runtime, ids, post } = setup();
  saved(post(spend(ids, { payee_name: "Sainsbury's", occurred_at: '2026-12-19T10:00', from_account_id: ids.card })));
  saved(post(spend(ids, { payee_name: 'sainsburys', occurred_at: '2026-12-20T10:00', subcategory_key: 'eating-out', from_account_id: ids.bank })));
  saved(post(spend(ids, { payee_name: 'sainsburys', occurred_at: '2026-12-18T10:00', subcategory_key: 'rent' })));   // entered last, happened first
  // (`usual`, what the form suggests for it, is suggest-backend.cjs's.)
  const match = name => { const { usual, ...rest } = saved(runtime.get({ action: 'match_payee', name })); return rest; };
  const id = byName(runtime, "Sainsbury's").id;
  assert.deepEqual(match(' SAINSBURYS '), {
    name: 'SAINSBURYS', match: { id, name: "Sainsbury's", is_active: true, project_id: '' }, is_new: false,
    last: { subcategory_key: 'eating-out', subcategory_value: 'Eating out', from_account_id: ids.bank, to_account_id: '', area: '', city: '', country: '',
      beneficiaries: [], fill_text: "Filled from your last Sainsbury's.", undo_label: 'Undo' },   // the people and the words joined it in 0.34
    hint: "Existing payee: Sainsbury's · last used for Eating out",
  });
  assert.deepEqual(match('Fred Bakery'), { name: 'Fred Bakery', match: null, is_new: true, last: null, hint: 'New payee. Saving will add “Fred Bakery”.' });
  assert.deepEqual(match(''), { name: '', match: null, is_new: false, last: null, hint: 'Pick a payee, or type a new name to add it.' });
  assert.equal(saved(runtime.get({ action: 'match_payee' })).match, null);
  // It reads only: nothing is written and no view is dropped.
  const version = runtime.ctx.dataVersion_();
  const writes = tab(runtime, 'payees').writes;
  match('Another');
  assert.deepEqual([runtime.ctx.dataVersion_(), tab(runtime, 'payees').writes, payees(runtime).length], [version, writes, 1]);
});

test('view_payees summaries: unset type, place and channel are grouped as Not set, never dropped', () => {
  const { runtime, ids, post } = setup();
  const set = (name, fields) => saved(post({ action: 'update_payee', id: byName(runtime, name).id, expected_updated_at: byName(runtime, name).updated_at, ...fields }));
  saved(post(spend(ids, { payee_name: 'Tesco', from_amount: '60' })));
  saved(post(spend(ids, { payee_name: 'Amazon', from_amount: '30' })));
  saved(post(spend(ids, { payee_name: 'Corner shop', from_amount: '10' })));
  saved(post(spend(ids, { from_amount: '500' })));                                         // no payee: in no summary
  saved(post(tx({ subcategory_key: 'monthly-pay', to_account_id: ids.bank, to_amount: '6400', payee_name: 'Vega Investments' })));
  set('Tesco', { payee_type_key: 'merchant', channel: 'in-person', area: 'Isleworth' });
  set('Amazon', { payee_type_key: 'merchant', channel: 'online' });
  set('Vega Investments', { payee_type_key: 'employer' });

  const data = view(runtime);
  const card = key => data.cards.find(entry => entry.key === key);
  const rows = key => card(key).rows.map(row => [row.label, row.amount, row.share_text, row.unset]);
  assert.deepEqual(data.cards.map(entry => entry.title), ['Spending by payee type', 'Spending by place', 'Online and in person']);
  assert.deepEqual(rows('type'), [['Merchant', '90.00', '90%', false], ['Not set', '10.00', '10%', true]]);   // income is not spending: no Employer row
  assert.deepEqual(rows('place'), [['Isleworth', '60.00', '60%', false], ['Not set', '40.00', '40%', true]]);
  assert.deepEqual(rows('channel'), [['In person', '60.00', '60%', false], ['Online', '30.00', '30%', false], ['Not set', '10.00', '10%', true]]);
  assert.equal(card('type').rows[0].amount_text, '£90');
  // Every card adds up to all spending with a payee.
  for (const entry of data.cards) assert.equal(entry.rows.reduce((sum, row) => sum + Number(row.amount), 0), 100);
  assert.equal(data.summary.split(' \u00b7 ')[0] + '. ' + data.covers_text, '4 payees. Totals cover everything recorded.');
  assert.deepEqual(data.unset, { label: 'No type set (1)', count: 1 });
});

test('view_payees places: past six the rest are added up, and Not set is still named', () => {
  const { runtime, ids, post } = setup();
  ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].forEach((name, i) => {
    saved(post(spend(ids, { payee_name: 'Shop ' + name, from_amount: String(80 - i * 10), area: 'Area ' + name })));
  });
  saved(post(spend(ids, { payee_name: 'Nowhere', from_amount: '1' })));
  const place = view(runtime).cards.find(entry => entry.key === 'place');
  assert.deepEqual(place.rows.map(row => [row.label, row.amount]), [['Area A', '80.00'], ['Area B', '70.00'], ['Area C', '60.00'], ['Area D', '50.00'],
    ['Area E', '40.00'], ['Area F', '30.00'], ['Not set', '1.00'], ['Other places', '30.00']]);
});

test('view_payees rows: most spent first, with type, channel, place, uses, spent, received and last used; q and unset_only narrow them', () => {
  const { runtime, ids, post } = setup();
  saved(post(spend(ids, { payee_name: 'Tesco', from_amount: '20', occurred_at: '2026-12-03T10:00' })));
  saved(post(spend(ids, { payee_name: 'Tesco', from_amount: '25.50', occurred_at: '2026-12-10T10:00' })));
  saved(post(spend(ids, { payee_name: "Sainsbury's", from_amount: '70' })));
  saved(post(spend(ids, { payee_name: 'Big Bazaar', from_account_id: ids.rupees, from_amount: '1150' })));   // ₹1,150 is £10
  saved(post(tx({ subcategory_key: 'monthly-pay', to_account_id: ids.bank, to_amount: '6400', payee_name: 'Vega Investments', occurred_at: '2026-12-01T09:00' })));
  saved(post(tx({ subcategory_key: 'purchase-refund', to_account_id: ids.bank, to_amount: '5', payee_name: 'tesco' })));
  const tesco = byName(runtime, 'Tesco');
  saved(post({ action: 'update_payee', id: tesco.id, expected_updated_at: tesco.updated_at, payee_type_key: 'merchant', channel: 'in-person', area: 'Isleworth' }));

  const data = view(runtime);
  assert.deepEqual(data.rows.map(row => row.name), ["Sainsbury's", 'Tesco', 'Big Bazaar', 'Vega Investments']);
  const row = data.rows[1];
  assert.deepEqual([row.line, row.used, row.spent, row.received, row.amount_text, row.small_text, row.tone],
    ['Merchant · In person · Isleworth · used 3 times · last 20 Dec 2026', 3, '45.50', '5.00', '£45.50', '+£5.00 received', '']);
  assert.deepEqual(row.form, { name: 'Tesco', payee_type_key: 'merchant', channel: 'in-person', area: 'Isleworth', beneficiary_key: '', linked_account_id: '', project_id: '' });   // the debt joined the form in task 13
  assert.deepEqual(row.actions, [{ key: 'edit', label: 'Edit', icon: 'pencil' }, { key: 'merge', label: 'Merge', icon: 'merge' },
    { key: 'transactions', label: 'Transactions', icon: 'list', go: 'transactions:all:group:payee:' + row.id }, { key: 'explore', label: 'Explore', icon: 'compass', go: 'explore:spending/sub/all/payee=' + row.id }, { key: 'retire', label: 'Retire', icon: 'stop' }]);
  assert.deepEqual(row.merge, { label: 'Merge 3 transactions', note: '3 transactions will move to the payee you choose, and Tesco is removed. This cannot be undone.' });
  assert.equal(row.updated_at, byName(runtime, 'Tesco').updated_at);
  assert.deepEqual([data.rows[2].spent, data.rows[2].line], ['10.00', 'No type · used once · last 20 Dec 2026']);
  const vega = data.rows[3];
  assert.deepEqual([vega.amount_text, vega.small_text, vega.tone, vega.merge.label], ['+£6,400.00', 'received', 'pos', 'Merge 1 transaction']);
  assert.deepEqual(data.merge_targets.map(target => target.name), ['Big Bazaar', "Sainsbury's", 'Tesco', 'Vega Investments']);
  assert.deepEqual([data.types.map(type => type.value), data.channels], [['', 'merchant', 'employer', 'landlord', 'tenant', 'lender', 'utility', 'government', 'person', 'other'],
    [{ value: '', label: 'Not set' }, { value: 'in-person', label: 'In person' }, { value: 'online', label: 'Online' }]]);

  // Search ignores capitals and punctuation, like the names themselves.
  assert.deepEqual(view(runtime, { q: 'SAINSBURYS' }).rows.map(entry => entry.name), ["Sainsbury's"]);
  assert.deepEqual(view(runtime, { q: 'b' }).rows.map(entry => entry.name), ["Sainsbury's", 'Big Bazaar']);
  const unset = view(runtime, { unset_only: 'true' });
  assert.deepEqual([unset.rows.map(entry => entry.name), unset.filter, unset.filtered], [["Sainsbury's", 'Big Bazaar', 'Vega Investments'], { q: '', unset_only: true }, true]);
  const none = view(runtime, { q: 'zzz' });
  assert.deepEqual([none.rows, none.empty_text, none.count], [[], 'No payee matches.', 4]);
  // The summaries stay those of every payee while the list is narrowed.
  assert.deepEqual(none.cards, data.cards);
});

test('view_payees with nothing yet, and with a currency that has no rate', () => {
  const { runtime, ids, post } = setup();
  const empty = view(runtime);
  assert.deepEqual([empty.count, empty.summary, empty.rows, empty.filtered], [0, '', [], false]);
  assert.match(empty.empty_text, /^No payees yet\./);
  for (const card of empty.cards) assert.deepEqual([card.rows, card.empty_text], [[], 'No spending with a payee yet.']);
  // A rupee spend dated before the first rate: listed, left out of the totals, and said so.
  const sheet = tab(runtime, 'accounts');
  sheet.rows[sheet.rows.findIndex(row => row.includes(ids.rupees))][sheet.rows[0].indexOf('tracking_from')] = '2026-07-24T00:00:00';
  saved(post(spend(ids, { payee_name: 'Big Bazaar', from_account_id: ids.rupees, from_amount: '1150', occurred_at: '2026-11-20T10:00' })));
  const data = view(runtime);
  assert.deepEqual([data.rows[0].used, data.rows[0].spent], [1, '0.00']);
  assert.match(data.note, /no exchange rate for INR/);
});

test('view_transactions: the payee is the main text of a row, and search finds a row by payee name', () => {
  const { runtime, ids, post } = setup();
  const a = saved(post(spend(ids, { payee_name: "Sainsbury's", description: 'weekly shop' }))).id;
  const b = saved(post(spend(ids, { payee_name: 'Tesco' }))).id;
  const c = saved(post(spend(ids, { description: 'Corner shop' }))).id;
  const d = saved(post(spend(ids))).id;
  const rows = Object.fromEntries(listed(runtime).map(row => [row.id, row]));
  assert.deepEqual([rows[a].title, rows[a].line, rows[a].payee_name], ["Sainsbury's", 'Groceries · Example Bank · weekly shop', "Sainsbury's"]);
  assert.deepEqual([rows[b].title, rows[b].line], ['Tesco', 'Groceries · Example Bank']);
  assert.deepEqual([rows[c].title, rows[c].line, rows[c].payee_name], ['Corner shop', 'Groceries · Example Bank', '']);
  assert.deepEqual([rows[d].title, rows[d].line], ['Groceries', 'Example Bank']);
  const found = q => saved(runtime.get({ action: 'view_transactions', month: '2026-12', q })).days.flatMap(day => day.rows).map(row => row.id);
  assert.deepEqual(found('sainsbury'), [a]);
  assert.deepEqual(found('TESCO'), [b]);
  assert.deepEqual(found('shop').sort(), [a, c].sort());
  assert.equal(saved(runtime.get({ action: 'view_transactions', month: '2026-12' })).search_label, 'Search payee, description, category, account or amount');
});

test("a tab named payees left by the old app is set aside as old_payees, untouched", () => {
  const old = new Sheet('payees', [['name', 'category', 'is_active'], ['Tesco', 'Groceries', true]]);
  const { runtime, ids, post } = setup({ sheets: [old] });
  saved(post(spend(ids, { payee_name: 'Aldi' })));
  assert.deepEqual(tab(runtime, 'old_payees').rows, [['name', 'category', 'is_active'], ['Tesco', 'Groceries', true]]);
  assert.deepEqual([...tab(runtime, 'payees').rows[0]], ['name', 'payee_type_key', 'channel', 'area', 'city', 'country', 'linked_account_id', 'beneficiary_key',
    'is_active', 'merged_into_id', 'notes', 'project_id', 'id', 'created_at', 'updated_at', 'deleted_at']);
  assert.deepEqual(payees(runtime).map(row => row.name), ['Aldi']);
});

test('the router knows the payee actions, each failure has a sentence, and the version is task 09 or later', () => {
  const { runtime } = setup();
  // '0.10' comes after '0.9': the two parts are compared as whole numbers, never as a decimal or as text.
  const [major, minor] = runtime.get({ action: 'ping' }).data.version.split('.').map(Number);
  assert.ok(major > 0 || minor >= 9);
  for (const action of ['update_payee', 'merge_payee', 'retire_payee']) assert.equal(runtime.get({ action }).error, 'unknown_action');
  for (const action of ['match_payee', 'view_payees']) assert.equal(runtime.post({ action }).error, 'unknown_action');
  assert.equal(runtime.anon.get({ action: 'view_payees' }).error, 'auth');
  assert.equal(runtime.anon.get({ action: 'match_payee', name: 'Tesco' }).error, 'auth');
  assert.equal(runtime.anon.post({ action: 'merge_payee', from_id: 'a', into_id: 'b' }).error, 'auth');
  for (const code of ['payee_not_allowed', 'payee_invalid', 'payee_name_required', 'payee_name_taken', 'payee_merge_invalid', 'payee_link_invalid',
    'payee_type_invalid', 'payee_channel_invalid', 'payee_not_found']) {
    const text = runtime.ctx.errorMessage_(code);
    assert.ok(text.length > 20 && !text.includes('_'), code);
  }
  assert.match(runtime.ctx.errorMessage_('payee_name_taken'), /Merge instead/);
  // Names and amounts never reach the log.
  assert.equal(runtime.logs.some(line => /Tesco|Sainsbury/.test(line)), false);
});
