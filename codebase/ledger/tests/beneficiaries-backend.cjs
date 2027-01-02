// Task 10, server side: who each spend was for. The split on create, update
// and read; the even split; and adding, editing and retiring a beneficiary.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');   // a Monday; London is on GMT

// The lookups seeded (rohit is self; reena, aryan, natasha), December rates,
// a bank account at £1,000, a savings account and a card.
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
    card:    add(runtime, { name: 'Barclaycard', subtype_key: 'credit-card', opening_balance: '-683' }),
  };
  // Every tab is there before a test starts, so a refused request can be shown to change nothing at all.
  runtime.get({ action: 'view_payees' });
  runtime.ctx.splitsSheet_();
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
  const sheet = tab(runtime, name);
  if (sheet === undefined) return [];
  const [headers, ...rows] = sheet.rows;
  return rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]])));
};
const stored = runtime => objects(runtime, 'transactions');
const splits = runtime => objects(runtime, 'transaction_beneficiaries');
// The live split rows of one transaction, as [key, share] pairs in sheet order.
const live = (runtime, id) => splits(runtime).filter(row => row.transaction_id === id && row.deleted_at === '').map(row => [row.beneficiary_key, row.share_percent]);
const people = runtime => objects(runtime, 'beneficiaries');
const person = (runtime, key) => people(runtime).find(row => row.beneficiary_key === key);
const tx = fields => ({ action: 'create_transaction', occurred_at: '2026-12-20T18:30', ...fields });
const spend = (ids, fields) => tx({ subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '10', ...fields });
const keys = (...names) => names.map(name => ({ beneficiary_key: name }));
const saved = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
const got = (runtime, id) => saved(runtime.get({ action: 'get_transaction', id }));
const listed = (runtime, fields = {}) => saved(runtime.get({ action: 'view_transactions', month: '2026-12', ...fields })).days.flatMap(day => day.rows);
const card = runtime => saved(runtime.get({ action: 'view_beneficiaries' }));
// What update_transaction is sent for a row: the whole transaction, with the updated_at last seen.
const change = (runtime, id, fields) => {
  const now = got(runtime, id);
  return { action: 'update_transaction', id, expected_updated_at: now.updated_at, subcategory_key: now.subcategory_key, occurred_at: now.occurred_at,
    description: now.description, from_account_id: now.from_account_id, from_amount: now.from_amount, ...fields };
};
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

// ── The split on create ───────────────────────────────────────────────────────

test('spend with no split sent: one row, yourself at 100', () => {
  const { runtime, ids, post } = setup();
  const data = saved(post(spend(ids)));
  assert.deepEqual(live(runtime, data.id), [['rohit', 100]]);
  assert.deepEqual(JSON.parse(JSON.stringify(data.beneficiaries)), [{ beneficiary_key: 'rohit', share_percent: 100 }]);
  // Just for you: nothing to say about it, in the answer or in the list.
  assert.equal(data.who_for, '');
  assert.equal(data.message, 'Saved. Example Bank is now £990.00.');
  assert.equal(listed(runtime)[0].who_for, '');
  assert.equal(/for /.test(listed(runtime)[0].line), false);
  // The tab has its own columns and the four sync columns, and each row is stamped.
  assert.deepEqual([...tab(runtime, 'transaction_beneficiaries').rows[0]], ['id', 'transaction_id', 'beneficiary_key', 'share_percent', 'created_at', 'updated_at', 'deleted_at']);
  const row = splits(runtime)[0];
  assert.ok(row.id.length > 10 && row.created_at === row.updated_at && row.deleted_at === '');
  // An empty list is nothing sent.
  assert.deepEqual(live(runtime, saved(post(spend(ids, { beneficiaries: [] }))).id), [['rohit', 100]]);
});

test('spend with three keys and no shares: 34, 33, 33, and the first key gets 34', () => {
  const { runtime, ids, post } = setup();
  const data = saved(post(spend(ids, { beneficiaries: keys('rohit', 'reena', 'aryan') })));
  assert.deepEqual(live(runtime, data.id), [['rohit', 34], ['reena', 33], ['aryan', 33]]);
  assert.equal(data.who_for, 'Rohit 34%, Reena 33%, Aryan 33%');
  assert.equal(data.message, 'Saved. Example Bank is now £990.00. For Rohit 34%, Reena 33%, Aryan 33%.');
  // "First" is the first key sent, whoever that is. Bare keys are taken too.
  const other = saved(post(spend(ids, { beneficiaries: ['aryan', 'rohit', 'reena'] })));
  assert.deepEqual(live(runtime, other.id), [['aryan', 34], ['rohit', 33], ['reena', 33]]);
  // Transactions shows it on the row's line.
  const row = listed(runtime).find(entry => entry.id === data.id);
  assert.equal(row.who_for, 'Rohit 34%, Reena 33%, Aryan 33%');
  assert.match(row.line, / · for Rohit 34%, Reena 33%, Aryan 33%$/);
});

test('spend with two keys: 50, 50; one other person alone is named without a percentage', () => {
  const { runtime, ids, post } = setup();
  const data = saved(post(spend(ids, { beneficiaries: keys('rohit', 'natasha') })));
  assert.deepEqual(live(runtime, data.id), [['rohit', 50], ['natasha', 50]]);
  const alone = saved(post(spend(ids, { beneficiaries: keys('reena') })));
  assert.deepEqual(live(runtime, alone.id), [['reena', 100]]);
  assert.equal(alone.who_for, 'Reena');
  assert.match(listed(runtime).find(entry => entry.id === alone.id).line, / · for Reena$/);
});

test('evenShares_: whole percents that total 100 for any number of people, the remainder to the first', () => {
  const { ctx } = gasRuntime();
  assert.deepEqual([1, 2, 3, 4, 6, 7].map(n => [...ctx.evenShares_(n)]), [[100], [50, 50], [34, 33, 33], [25, 25, 25, 25], [20, 16, 16, 16, 16, 16], [16, 14, 14, 14, 14, 14, 14]]);
  for (let n = 1; n <= 100; n++) assert.equal(ctx.evenShares_(n).reduce((sum, share) => sum + share, 0), 100, String(n));
});

test('custom shares are stored as sent when they total exactly 100', () => {
  const { runtime, ids, post } = setup();
  const data = saved(post(spend(ids, { beneficiaries: [{ beneficiary_key: 'rohit', share_percent: 60 }, { beneficiary_key: 'reena', share_percent: '40' }] })));
  assert.deepEqual(live(runtime, data.id), [['rohit', 60], ['reena', 40]]);
  assert.equal(data.who_for, 'Rohit 60%, Reena 40%');
  const thirds = saved(post(spend(ids, { beneficiaries: [{ beneficiary_key: 'rohit', share_percent: '33.34' }, { beneficiary_key: 'reena', share_percent: '33.33' }, { beneficiary_key: 'aryan', share_percent: '33.33' }] })));
  assert.deepEqual(live(runtime, thirds.id), [['rohit', 33.34], ['reena', 33.33], ['aryan', 33.33]]);
});

test('shares 60 and 30: beneficiary_shares_invalid, and nothing is written to either tab', () => {
  const { runtime, ids, post } = setup();
  saved(post(spend(ids)));
  const share = (...shares) => shares.map((share_percent, i) => ({ beneficiary_key: ['rohit', 'reena', 'aryan'][i], share_percent }));
  refused(runtime, spend(ids, { beneficiaries: share(60, 30) }), 'beneficiary_shares_invalid');
  assert.deepEqual([stored(runtime).length, splits(runtime).length], [1, 1]);
  // Over 100, a share of zero, a negative one, one left out, one that is not a number.
  for (const shares of [[60, 50], [100, 0], [120, -20], [50, ''], [50, 'half'], [33.33, 33.33, 33.33]]) {
    refused(runtime, spend(ids, { beneficiaries: share(...shares) }), 'beneficiary_shares_invalid');
  }
});

test('the same key twice: beneficiary_duplicate', () => {
  const { runtime, ids } = setup();
  refused(runtime, spend(ids, { beneficiaries: keys('rohit', 'reena', 'rohit') }), 'beneficiary_duplicate');
  refused(runtime, spend(ids, { beneficiaries: [{ beneficiary_key: 'reena', share_percent: 50 }, { beneficiary_key: 'reena', share_percent: 50 }] }), 'beneficiary_duplicate');
});

test('income, a transfer or an adjustment with a split: beneficiaries_not_allowed; without one they have no rows', () => {
  const { runtime, ids, post } = setup();
  const income = tx({ subcategory_key: 'monthly-pay', to_account_id: ids.bank, to_amount: '100' });
  const move = tx({ subcategory_key: 'move-money', from_account_id: ids.bank, from_amount: '5', to_account_id: ids.savings, to_amount: '5' });
  const adjust = tx({ subcategory_key: 'balance-decrease', from_account_id: ids.bank, from_amount: '5' });
  for (const body of [income, move, adjust]) refused(runtime, { ...body, beneficiaries: keys('rohit') }, 'beneficiaries_not_allowed');
  for (const body of [income, move, adjust]) {
    const data = saved(post({ ...body, beneficiaries: [] }));
    assert.deepEqual([live(runtime, data.id), JSON.parse(JSON.stringify(data.beneficiaries)), data.who_for], [[], [], '']);
    assert.deepEqual([got(runtime, data.id).beneficiaries.length, got(runtime, data.id).split_text], [0, '']);
  }
  assert.equal(splits(runtime).length, 0);
  assert.ok(listed(runtime).every(row => row.who_for === ''));
});

test('a retired or unknown beneficiary in a split: beneficiary_invalid', () => {
  const { runtime, ids, post } = setup();
  saved(post({ action: 'retire_beneficiary', beneficiary_key: 'natasha', expected_updated_at: person(runtime, 'natasha').updated_at }));
  refused(runtime, spend(ids, { beneficiaries: keys('rohit', 'natasha') }), 'beneficiary_invalid');
  refused(runtime, spend(ids, { beneficiaries: keys('rohit', 'nobody') }), 'beneficiary_invalid');
  refused(runtime, spend(ids, { beneficiaries: [{ share_percent: 100 }] }), 'beneficiary_invalid');
  refused(runtime, spend(ids, { beneficiaries: 'rohit' }), 'beneficiary_invalid');
  refused(runtime, spend(ids, { beneficiaries: [null] }), 'beneficiary_invalid');
});

// ── The split on update and delete ────────────────────────────────────────────

test('update a spend from one beneficiary to two: the old row is marked deleted, exactly two live rows remain, and the transaction moved', () => {
  const { runtime, ids, post } = setup();
  const made = saved(post(spend(ids)));
  const before = stored(runtime)[0].updated_at;
  const data = saved(post(change(runtime, made.id, { beneficiaries: keys('rohit', 'reena') })));
  assert.deepEqual(live(runtime, made.id), [['rohit', 50], ['reena', 50]]);
  const rows = splits(runtime).filter(row => row.transaction_id === made.id);
  assert.equal(rows.length, 3);   // nothing is physically removed
  assert.ok(rows[0].deleted_at !== '' && rows[0].deleted_at === rows[0].updated_at);
  assert.ok(stored(runtime)[0].updated_at > before);
  assert.equal(data.transaction.updated_at, stored(runtime)[0].updated_at);
  assert.equal(data.message, 'Changes saved. Example Bank is now £990.00. For Rohit 50%, Reena 50%.');
  // Down to one other person, then back to yourself.
  saved(post(change(runtime, made.id, { beneficiaries: keys('reena') })));
  assert.deepEqual(live(runtime, made.id), [['reena', 100]]);
  saved(post(change(runtime, made.id, { beneficiaries: keys('rohit') })));
  assert.deepEqual(live(runtime, made.id), [['rohit', 100]]);
  assert.equal(listed(runtime)[0].who_for, '');
});

test('an update that names no one keeps the split the spend has, shares and all, and rewrites no split row', () => {
  const { runtime, ids, post } = setup();
  const made = saved(post(spend(ids, { beneficiaries: [{ beneficiary_key: 'rohit', share_percent: 60 }, { beneficiary_key: 'reena', share_percent: 40 }] })));
  const writes = tab(runtime, 'transaction_beneficiaries').writes;
  const before = stored(runtime)[0].updated_at;
  const data = saved(post(change(runtime, made.id, { from_amount: '20' })));
  assert.deepEqual(live(runtime, made.id), [['rohit', 60], ['reena', 40]]);
  assert.equal(tab(runtime, 'transaction_beneficiaries').writes, writes);
  assert.ok(stored(runtime)[0].updated_at > before);
  assert.equal(data.who_for, 'Rohit 60%, Reena 40%');
  // Naming the same people without shares is a change: the even split.
  saved(post(change(runtime, made.id, { beneficiaries: keys('rohit', 'reena') })));
  assert.deepEqual(live(runtime, made.id), [['rohit', 50], ['reena', 50]]);
});

test('a refused update leaves the split as it was', () => {
  const { runtime, ids, post } = setup();
  const made = saved(post(spend(ids, { beneficiaries: keys('rohit', 'reena') })));
  refused(runtime, change(runtime, made.id, { beneficiaries: keys('rohit', 'rohit') }), 'beneficiary_duplicate');
  refused(runtime, change(runtime, made.id, { from_amount: '0', beneficiaries: keys('aryan') }), 'amount_invalid');
  refused(runtime, { ...change(runtime, made.id, { beneficiaries: keys('aryan') }), expected_updated_at: '2026-01-01T00:00:00.000Z' }, 'stale_write');
  assert.deepEqual(live(runtime, made.id), [['rohit', 50], ['reena', 50]]);
});

test('change a spend into a transfer by editing: its split rows no longer count', () => {
  const { runtime, ids, post } = setup();
  const made = saved(post(spend(ids, { beneficiaries: keys('rohit', 'reena') })));
  const moved = { subcategory_key: 'move-money', to_account_id: ids.savings, to_amount: '10' };
  refused(runtime, change(runtime, made.id, { ...moved, beneficiaries: keys('rohit', 'reena') }), 'beneficiaries_not_allowed');
  const data = saved(post(change(runtime, made.id, moved)));
  assert.deepEqual(live(runtime, made.id), []);
  assert.deepEqual([JSON.parse(JSON.stringify(data.beneficiaries)), data.who_for, got(runtime, made.id).beneficiaries.length], [[], '', 0]);
  assert.equal(listed(runtime)[0].who_for, '');
  assert.equal(listed(runtime, { beneficiary: 'reena' }).length, 0);
  // Rows left live by hand on something that is not spending are ignored all the same.
  const sheet = tab(runtime, 'transaction_beneficiaries');
  sheet.rows.push(sheet.rows[0].map(h => ({ transaction_id: made.id, beneficiary_key: 'reena', share_percent: 100, id: 'x', created_at: '2026-12-21T12:00:00.000Z', updated_at: '2026-12-21T12:00:00.000Z', deleted_at: '' })[h]));
  runtime.ctx.bumpDataVersion_();
  assert.deepEqual([got(runtime, made.id).beneficiaries.length, listed(runtime)[0].who_for, listed(runtime, { beneficiary: 'reena' }).length], [0, '', 0]);
  // Back to spending with no one named: yourself at 100, and the stray row is retired with the rest.
  saved(post(change(runtime, made.id, { subcategory_key: 'groceries' })));
  assert.deepEqual(got(runtime, made.id).beneficiaries.map(part => [part.beneficiary_key, part.share_percent]), [['rohit', 100]]);
  assert.deepEqual(live(runtime, made.id), [['rohit', 100]]);
});

test('deleting a transaction leaves its split rows in place; they are ignored because the transaction is', () => {
  const { runtime, ids, post } = setup();
  const made = saved(post(spend(ids, { beneficiaries: keys('rohit', 'reena') })));
  const rows = JSON.stringify(tab(runtime, 'transaction_beneficiaries').rows);
  saved(post({ action: 'delete_transaction', id: made.id, expected_updated_at: made.transaction.updated_at }));
  assert.equal(JSON.stringify(tab(runtime, 'transaction_beneficiaries').rows), rows);
  assert.deepEqual([listed(runtime).length, listed(runtime, { beneficiary: 'reena' }).length], [0, 0]);
});

test('a retired beneficiary stays on the spend that already has them, and cannot be added to another', () => {
  const { runtime, ids, post } = setup();
  const made = saved(post(spend(ids, { beneficiaries: keys('rohit', 'natasha') })));
  saved(post({ action: 'retire_beneficiary', beneficiary_key: 'natasha', expected_updated_at: person(runtime, 'natasha').updated_at }));
  // Still read with their name, and marked as no longer offered.
  assert.deepEqual(got(runtime, made.id).beneficiaries.map(part => [part.beneficiary_value, part.is_active]), [['Rohit', true], ['Natasha', false]]);
  saved(post(change(runtime, made.id, { beneficiaries: keys('rohit', 'natasha', 'reena') })));
  assert.deepEqual(live(runtime, made.id), [['rohit', 34], ['natasha', 33], ['reena', 33]]);
  refused(runtime, spend(ids, { beneficiaries: keys('natasha') }), 'beneficiary_invalid');
});

// ── Reading a split ───────────────────────────────────────────────────────────

test('a beneficiary\'s amount on a £10 spend at 34% is £3.40, and a three-way split of £10.00 sums to exactly £10.00', () => {
  const { runtime, ids, post } = setup();
  const made = saved(post(spend(ids, { from_amount: '10.00', beneficiaries: keys('rohit', 'reena', 'aryan') })));
  const parts = got(runtime, made.id).beneficiaries;
  assert.deepEqual(JSON.parse(JSON.stringify(parts[0])), { beneficiary_key: 'rohit', beneficiary_value: 'Rohit', share_percent: 34, amount: '3.40', amount_text: '£3.40', is_active: true });
  assert.deepEqual(parts.map(part => part.amount), ['3.40', '3.30', '3.30']);
  assert.equal(parts.reduce((sum, part) => sum + Math.round(Number(part.amount) * 100), 0), 1000);
  assert.equal(got(runtime, made.id).split_text, 'Split: Rohit 34%, Reena 33%, Aryan 33%');
  // Amounts that do not divide: the parts still sum to the amount exactly, the odd penny to the first.
  const { ctx } = runtime;
  for (const [amount, shares] of [[10.01, [34, 33, 33]], [0.01, [50, 50]], [99.99, [33.34, 33.33, 33.33]], [1234.57, [25, 25, 25, 25]], [0.05, [34, 33, 33]]]) {
    const split = shares.map((share_percent, i) => ({ beneficiary_key: 'k' + i, share_percent }));
    const amounts = [...ctx.beneficiaryAmounts_(amount, split)];
    assert.equal(amounts.reduce((sum, part) => sum + Math.round(part * 100), 0), Math.round(amount * 100), `${amount}: ${amounts}`);
    assert.ok(amounts.every(part => part >= 0), `${amount}: ${amounts}`);
  }
  assert.deepEqual([...ctx.beneficiaryAmounts_(10.01, [{ share_percent: 34 }, { share_percent: 33 }, { share_percent: 33 }])], [3.41, 3.3, 3.3]);
  assert.deepEqual([...ctx.beneficiaryAmounts_(10, [])], []);
});

test('a spend saved before this task has no split rows and reads as yourself at 100; nothing is backfilled', () => {
  const { runtime, ids, post } = setup();
  const made = saved(post(spend(ids, { beneficiaries: keys('rohit', 'reena') })));
  // As task 09 left it: the transaction, and no rows for it.
  const sheet = tab(runtime, 'transaction_beneficiaries');
  sheet.rows.length = 1;
  runtime.ctx.bumpDataVersion_();
  const read = got(runtime, made.id);
  assert.deepEqual(read.beneficiaries.map(part => [part.beneficiary_key, part.share_percent, part.amount]), [['rohit', 100, '10.00']]);
  assert.equal(read.split_text, 'Split: Rohit 100%');
  assert.deepEqual([listed(runtime)[0].who_for, listed(runtime, { beneficiary: 'rohit' }).length, listed(runtime, { beneficiary: 'reena' }).length], ['', 1, 0]);
  assert.equal(sheet.rows.length, 1);   // reading wrote nothing
  // The tab not being there at all is the same.
  runtime.sheets.splice(runtime.sheets.indexOf(sheet), 1);
  runtime.ctx.bumpDataVersion_();
  assert.deepEqual(got(runtime, made.id).beneficiaries.map(part => part.beneficiary_key), ['rohit']);
});

test('view_transactions takes a beneficiary filter: spending that was at least partly for them', () => {
  const { runtime, ids, post } = setup();
  const mine = saved(post(spend(ids, { description: 'mine' })));
  const shared = saved(post(spend(ids, { description: 'shared', beneficiaries: keys('rohit', 'reena') })));
  const hers = saved(post(spend(ids, { description: 'hers', beneficiaries: keys('reena') })));
  saved(post(tx({ subcategory_key: 'monthly-pay', to_account_id: ids.bank, to_amount: '100' })));
  const view = fields => saved(runtime.get({ action: 'view_transactions', month: '2026-12', ...fields }));
  const reena = view({ beneficiary: 'reena' });
  assert.deepEqual(reena.days.flatMap(day => day.rows).map(row => row.id), [hers.id, shared.id]);
  assert.deepEqual([reena.count, reena.filtered, reena.filter.beneficiary, reena.filter.beneficiary_value, reena.totals.income.amount], [2, true, 'reena', 'For Reena', '0.00']);
  assert.deepEqual(view({ beneficiary: 'rohit' }).days.flatMap(day => day.rows).map(row => row.id), [shared.id, mine.id]);
  assert.equal(view({ beneficiary: 'aryan' }).count, 0);
  // A key the server does not know is ignored, like any other filter.
  const unknown = view({ beneficiary: 'nobody' });
  assert.deepEqual([unknown.count, unknown.filtered, unknown.filter.beneficiary], [4, false, '']);
});

// ── get_options ───────────────────────────────────────────────────────────────

test('get_options: the chips, yourself preselected, the even split for every count, and which categories take a split', () => {
  const { runtime, ids, post } = setup();
  const form = () => saved(runtime.get({ action: 'get_options' })).add_form;
  const who = form().who_for;
  assert.deepEqual(JSON.parse(JSON.stringify(who)), {
    label: 'Who for',
    chips: [{ beneficiary_key: 'rohit', beneficiary_value: 'Rohit' }, { beneficiary_key: 'reena', beneficiary_value: 'Reena' },
      { beneficiary_key: 'aryan', beneficiary_value: 'Aryan' }, { beneficiary_key: 'natasha', beneficiary_value: 'Natasha' }],
    default_keys: ['rohit'],
    even_splits: [[100], [50, 50], [34, 33, 33], [25, 25, 25, 25]],
    split_text: 'Split: {split}',
  });
  for (const row of form().categories) assert.equal(row.who_for, row.kind_key === 'spending', row.subcategory_key);
  // A new beneficiary is a chip at once; a retired one is not.
  saved(post({ action: 'create_beneficiary', beneficiary_value: 'Daya' }));
  saved(post(spend(ids, { beneficiaries: keys('rohit', 'aryan') })));
  saved(post({ action: 'retire_beneficiary', beneficiary_key: 'aryan', expected_updated_at: person(runtime, 'aryan').updated_at }));
  assert.deepEqual(form().who_for.chips.map(chip => chip.beneficiary_value), ['Rohit', 'Reena', 'Natasha', 'Daya']);
  assert.equal(form().who_for.even_splits.length, 5);   // a retired one can still be on a transaction being edited
});

// ── Beneficiaries ─────────────────────────────────────────────────────────────

test('create beneficiary Daya: the key is derived, the attributes start not set; a second Daya is beneficiary_key_taken', () => {
  const { runtime, ids, post } = setup();
  const data = saved(post({ action: 'create_beneficiary', beneficiary_value: ' Daya ' }));
  assert.deepEqual([data.beneficiary_key, data.beneficiary_value], ['daya', 'Daya']);
  const row = person(runtime, 'daya');
  assert.deepEqual([row.beneficiary_value, row.relationship_key, row.is_dependent, row.is_household, row.birth_year, row.sort_order, row.is_active, row.deleted_at],
    ['Daya', '', '', '', '', 50, true, '']);
  assert.ok(row.id.length > 10 && row.created_at === row.updated_at);
  refused(runtime, { action: 'create_beneficiary', beneficiary_value: 'Daya' }, 'beneficiary_key_taken');
  refused(runtime, { action: 'create_beneficiary', beneficiary_value: 'DAYA!' }, 'beneficiary_key_taken');
  // Lowercase and hyphenated; a name with nothing to make a key from is refused.
  assert.equal(saved(post({ action: 'create_beneficiary', beneficiary_value: "Mum & Dad's house" })).beneficiary_key, 'mum-dad-s-house');
  for (const name of ['', '   ', '!!!']) refused(runtime, { action: 'create_beneficiary', beneficiary_value: name }, 'beneficiary_name_required');
  refused(runtime, { action: 'create_beneficiary' }, 'beneficiary_name_required');
  // A key is never given to someone else: one that was retired (something was recorded for them) still holds it.
  saved(post(spend(ids, { beneficiaries: keys('rohit', 'daya') })));
  assert.equal(saved(post({ action: 'retire_beneficiary', beneficiary_key: 'daya', expected_updated_at: person(runtime, 'daya').updated_at })).removed, false);
  refused(runtime, { action: 'create_beneficiary', beneficiary_value: 'Daya' }, 'beneficiary_key_taken');
  // A name that would be read as a formula is stored as text.
  saved(post({ action: 'create_beneficiary', beneficiary_value: '=Eve' }));
  assert.deepEqual([person(runtime, 'eve').beneficiary_value, tab(runtime, 'beneficiaries').formulas], ['=Eve', 0]);
});

test('update_beneficiary: the display name and the attributes; only what is sent changes, and the key never does', () => {
  const { runtime, post } = setup();
  const at = () => person(runtime, 'reena').updated_at;
  const before = at();
  saved(post({ action: 'update_beneficiary', beneficiary_key: 'reena', expected_updated_at: at(), relationship_key: 'partner' }));
  saved(post({ action: 'update_beneficiary', beneficiary_key: 'reena', expected_updated_at: at(), is_dependent: 'false', is_household: true }));
  saved(post({ action: 'update_beneficiary', beneficiary_key: 'reena', expected_updated_at: at(), birth_year: '1990', beneficiary_value: 'Reena P' }));
  const row = person(runtime, 'reena');
  assert.deepEqual([row.beneficiary_key, row.beneficiary_value, row.relationship_key, row.is_dependent, row.is_household, row.birth_year, row.is_active],
    ['reena', 'Reena P', 'partner', false, true, 1990, true]);
  assert.ok(row.updated_at > before);
  // Set back to "not set": stored empty, never as a default.
  saved(post({ action: 'update_beneficiary', beneficiary_key: 'reena', expected_updated_at: at(), relationship_key: '', is_dependent: '', is_household: '', birth_year: '' }));
  assert.deepEqual(['relationship_key', 'is_dependent', 'is_household', 'birth_year'].map(column => person(runtime, 'reena')[column]), ['', '', '', '']);
  // A split that names the key shows the new name at once.
  assert.equal(saved(runtime.get({ action: 'get_options' })).add_form.who_for.chips[1].beneficiary_value, 'Reena P');
  // A name another beneficiary has, no name, someone who is not there, an old copy of the row.
  refused(runtime, { action: 'update_beneficiary', beneficiary_key: 'reena', expected_updated_at: at(), beneficiary_value: 'aryan' }, 'beneficiary_key_taken');
  refused(runtime, { action: 'update_beneficiary', beneficiary_key: 'reena', expected_updated_at: at(), beneficiary_value: ' ' }, 'beneficiary_name_required');
  refused(runtime, { action: 'update_beneficiary', beneficiary_key: 'nobody', expected_updated_at: at(), birth_year: '1990' }, 'beneficiary_invalid');
  refused(runtime, { action: 'update_beneficiary', beneficiary_key: 'reena', expected_updated_at: before, birth_year: '1990' }, 'stale_write');
  refused(runtime, { action: 'update_beneficiary', beneficiary_key: 'reena', birth_year: '1990' }, 'stale_write');
});

test('birth year 20, a year in the future, a relationship not in the list, a yes-or-no that is neither: beneficiary_attribute_invalid', () => {
  const { runtime, post } = setup();
  const at = () => person(runtime, 'reena').updated_at;
  const edit = fields => ({ action: 'update_beneficiary', beneficiary_key: 'reena', expected_updated_at: at(), ...fields });
  for (const year of ['20', '2027', '19900', 'abcd', '1990.5', '-199']) assert.match(refused(runtime, edit({ birth_year: year }), 'beneficiary_attribute_invalid').message, /birth year as four digits/);
  saved(post(edit({ birth_year: 2026 })));   // this year is not the future
  // One code; the sentence says which value was wrong.
  assert.match(refused(runtime, edit({ relationship_key: 'colleague' }), 'beneficiary_attribute_invalid').message, /relationship from the list/);
  refused(runtime, edit({ relationship_key: 'self' }), 'beneficiary_attribute_invalid');   // there is one "you" already
  refused(runtime, edit({ is_dependent: 'maybe' }), 'beneficiary_attribute_invalid');
  refused(runtime, edit({ is_household: 1 }), 'beneficiary_attribute_invalid');
  // One bad value refuses the whole change.
  refused(runtime, edit({ relationship_key: 'partner', birth_year: '20' }), 'beneficiary_attribute_invalid');
  assert.equal(person(runtime, 'reena').relationship_key, '');
});

test('retire the self row, or give it another relationship: beneficiary_self_required', () => {
  const { runtime, post } = setup();
  const at = () => person(runtime, 'rohit').updated_at;
  refused(runtime, { action: 'retire_beneficiary', beneficiary_key: 'rohit', expected_updated_at: at() }, 'beneficiary_self_required');
  refused(runtime, { action: 'update_beneficiary', beneficiary_key: 'rohit', expected_updated_at: at(), relationship_key: 'partner' }, 'beneficiary_self_required');
  refused(runtime, { action: 'update_beneficiary', beneficiary_key: 'rohit', expected_updated_at: at(), relationship_key: '' }, 'beneficiary_self_required');
  // Everything else about yourself can change.
  saved(post({ action: 'update_beneficiary', beneficiary_key: 'rohit', expected_updated_at: at(), relationship_key: 'self', beneficiary_value: 'Rohit P', birth_year: '1985' }));
  assert.deepEqual([person(runtime, 'rohit').beneficiary_value, person(runtime, 'rohit').birth_year], ['Rohit P', 1985]);
  assert.equal(runtime.get({ action: 'check_lookups' }).ok, true);
});

test('retire a beneficiary: is_active false, off the form, the row and the history stay', () => {
  const { runtime, ids, post } = setup();
  const made = saved(post(spend(ids, { beneficiaries: keys('rohit', 'aryan') })));
  refused(runtime, { action: 'retire_beneficiary', beneficiary_key: 'aryan', expected_updated_at: 'old' }, 'stale_write');
  refused(runtime, { action: 'retire_beneficiary', beneficiary_key: 'nobody', expected_updated_at: 'old' }, 'beneficiary_invalid');
  const data = saved(post({ action: 'retire_beneficiary', beneficiary_key: 'aryan', expected_updated_at: person(runtime, 'aryan').updated_at }));
  assert.equal(data.message, 'Retired Aryan. What was recorded for them stays.');
  assert.deepEqual([person(runtime, 'aryan').is_active, person(runtime, 'aryan').deleted_at, people(runtime).length], [false, '', 4]);
  assert.deepEqual(saved(runtime.get({ action: 'get_options' })).beneficiaries.map(row => row.beneficiary_key), ['rohit', 'reena', 'natasha']);
  assert.equal(listed(runtime).find(row => row.id === made.id).who_for, 'Rohit 50%, Aryan 50%');
  assert.equal(runtime.get({ action: 'check_lookups' }).ok, true);
});

test('a beneficiary typed straight into the sheet, with no sync columns filled, can still be edited', () => {
  const { runtime, post } = setup();
  const sheet = tab(runtime, 'beneficiaries');
  sheet.rows.push(sheet.rows[0].map(h => ({ beneficiary_key: 'maya', beneficiary_value: 'Maya', sort_order: 60, is_active: true })[h] ?? ''));
  runtime.ctx.bumpDataVersion_();
  saved(post({ action: 'update_beneficiary', beneficiary_key: 'maya', expected_updated_at: '', relationship_key: 'friend' }));
  assert.ok(person(runtime, 'maya').relationship_key === 'friend' && person(runtime, 'maya').updated_at !== '');
});

test('view_beneficiaries: rows for the Settings card; what is not set is said to be not set, never given a default', () => {
  const { runtime, ids, post } = setup();
  saved(post({ action: 'update_beneficiary', beneficiary_key: 'reena', expected_updated_at: person(runtime, 'reena').updated_at,
    relationship_key: 'partner', is_dependent: false, is_household: true, birth_year: '1990' }));
  saved(post(spend(ids, { beneficiaries: keys('rohit', 'aryan') })));
  saved(post({ action: 'retire_beneficiary', beneficiary_key: 'aryan', expected_updated_at: person(runtime, 'aryan').updated_at }));
  const data = card(runtime);
  assert.deepEqual(data.rows.map(row => row.name), ['Rohit', 'Reena', 'Natasha', 'Aryan']);   // list order, retired last
  assert.equal(data.count, 4);
  const [rohit, reena, natasha, aryan] = data.rows;
  const part = (row, names) => Object.fromEntries(names.map(name => [name, JSON.parse(JSON.stringify(row[name]))]));
  assert.deepEqual(part(reena, ['beneficiary_key', 'updated_at', 'name', 'icon', 'is_active', 'is_self', 'flags', 'line', 'form', 'relationship_text', 'editable', 'note', 'retire']), {
    beneficiary_key: 'reena', updated_at: person(runtime, 'reena').updated_at, name: 'Reena', icon: 'user', is_active: true, is_self: false, flags: [],
    line: 'Partner · not a dependent · lives with you · born 1990 · nothing recorded',
    form: { beneficiary_value: 'Reena', relationship_key: 'partner', is_dependent: 'false', is_household: 'true', birth_year: '1990', notes: '' },
    relationship_text: '', editable: true, note: '',
    // Nothing was ever recorded for Reena, so she can be removed outright (0.54); Aryan, who has a share of a transaction, is retired.
    retire: { label: 'Remove', ask: 'Remove Reena? Nothing was recorded for them.', yes: 'Yes, remove' },
  });
  // Never set: empty in the form, and the line says so. No "no", no zero.
  assert.deepEqual(JSON.parse(JSON.stringify(natasha.form)), { beneficiary_value: 'Natasha', relationship_key: '', is_dependent: '', is_household: '', birth_year: '', notes: '' });
  assert.equal(natasha.line, 'Relationship not set \u00b7 nothing recorded');
  // You: marked, the relationship is fixed, and there is no retiring.
  assert.deepEqual([rohit.is_self, rohit.flags[0].label, rohit.relationship_text, rohit.retire, rohit.line], [true, 'You', 'Self: this is you.', null, 'Self · not a dependent · lives with you · 1 transaction · £5 this month']);
  // Retired: shown, not edited.
  assert.deepEqual([aryan.is_active, aryan.editable, aryan.flags[0].label, aryan.retire, aryan.note.length > 20], [false, false, 'Retired', null, true]);
  // The lists the fields draw: each starts with "Not set"; "self" is not on offer.
  assert.deepEqual(data.relationships.map(option => option.value), ['', 'partner', 'child', 'parent', 'relative', 'friend', 'other']);
  assert.deepEqual([data.relationships[0].label, data.relationships[1].label], ['Not set', 'Partner']);
  assert.deepEqual(JSON.parse(JSON.stringify(data.yes_no)), [{ value: '', label: 'Not set' }, { value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }]);
  assert.ok(data.summary.length > 10 && data.add.button === 'Add' && typeof data.hints.birth_year === 'string');
});

test('view_beneficiaries is cached until the next change, and every beneficiary change bumps the data version', () => {
  const { runtime, post } = setup();
  const sheet = tab(runtime, 'beneficiaries');
  card(runtime);
  const reads = sheet.reads;
  card(runtime);
  assert.equal(sheet.reads, reads);
  const version = runtime.ctx.dataVersion_();
  saved(post({ action: 'create_beneficiary', beneficiary_value: 'Daya' }));
  saved(post({ action: 'update_beneficiary', beneficiary_key: 'daya', expected_updated_at: person(runtime, 'daya').updated_at, relationship_key: 'friend' }));
  saved(post({ action: 'retire_beneficiary', beneficiary_key: 'daya', expected_updated_at: person(runtime, 'daya').updated_at }));
  assert.equal(runtime.ctx.dataVersion_(), version + 3);
  // Nothing was recorded for Daya, so retiring removes the row from the list (it is marked deleted, never erased).
  assert.equal(card(runtime).rows.some(row => row.name === 'Daya'), false);
  assert.notEqual(person(runtime, 'daya').deleted_at, '');
});

// ── Payees ────────────────────────────────────────────────────────────────────

test('view_payees: a payee paid directly to a beneficiary says so by name, and the edit form lists the people it can be', () => {
  const { runtime, ids, post } = setup();
  saved(post(spend(ids, { payee_name: 'Reena (cash)' })));
  const view = () => saved(runtime.get({ action: 'view_payees' }));
  const row = () => view().rows[0];
  assert.deepEqual(view().beneficiaries.map(option => [option.value, option.label]), [['', 'Not set'], ['rohit', 'Rohit'], ['reena', 'Reena'], ['aryan', 'Aryan'], ['natasha', 'Natasha']]);
  assert.deepEqual([view().beneficiary_label, row().form.beneficiary_key, /paid directly/.test(row().line)], ['Paid directly to', '', false]);
  saved(post({ action: 'update_payee', id: row().id, expected_updated_at: row().updated_at, beneficiary_key: 'reena' }));
  assert.match(row().line, / · paid directly to Reena$/);
  assert.equal(row().form.beneficiary_key, 'reena');
  // Retired: still named on the payee that has them, still saved with it, offered to no other.
  saved(post({ action: 'retire_beneficiary', beneficiary_key: 'reena', expected_updated_at: person(runtime, 'reena').updated_at }));
  assert.deepEqual(view().beneficiaries.find(option => option.value === 'reena'), { value: 'reena', label: 'Reena (retired)' });
  saved(post({ action: 'update_payee', id: row().id, expected_updated_at: row().updated_at, name: 'Reena cash', beneficiary_key: 'reena' }));
  saved(post({ action: 'update_payee', id: row().id, expected_updated_at: row().updated_at, beneficiary_key: '' }));
  assert.equal(view().beneficiaries.some(option => option.value === 'reena'), false);
  refused(runtime, { action: 'update_payee', id: row().id, expected_updated_at: row().updated_at, beneficiary_key: 'reena' }, 'payee_link_invalid');
});

// ── Router ────────────────────────────────────────────────────────────────────

test('the router knows the beneficiary actions, each failure has a sentence, and the version is task 10 or later', () => {
  const { runtime, ids, post } = setup();
  // '0.10' comes after '0.9': the two parts are compared as whole numbers, never as a decimal or as text.
  const [major, minor] = runtime.get({ action: 'ping' }).data.version.split('.').map(Number);
  assert.ok(major > 0 || minor >= 10);
  for (const action of ['create_beneficiary', 'update_beneficiary', 'retire_beneficiary']) assert.equal(runtime.get({ action }).error, 'unknown_action');
  assert.equal(runtime.post({ action: 'view_beneficiaries' }).error, 'unknown_action');
  assert.equal(runtime.anon.get({ action: 'view_beneficiaries' }).error, 'auth');
  assert.equal(runtime.anon.post({ action: 'create_beneficiary', beneficiary_value: 'Daya' }).error, 'auth');
  for (const code of ['beneficiaries_not_allowed', 'beneficiary_invalid', 'beneficiary_duplicate', 'beneficiary_shares_invalid', 'beneficiary_key_taken',
    'beneficiary_name_required', 'beneficiary_self_required', 'beneficiary_attribute_invalid']) {
    const text = runtime.ctx.errorMessage_(code);
    assert.ok(text.length > 20 && !text.includes('_'), code);
  }
  // Names and amounts never reach the log.
  saved(post(spend(ids, { from_amount: '77.31', beneficiaries: keys('rohit', 'reena') })));
  saved(post({ action: 'create_beneficiary', beneficiary_value: 'Zebedee' }));
  saved(post({ action: 'update_beneficiary', beneficiary_key: 'zebedee', expected_updated_at: person(runtime, 'zebedee').updated_at, birth_year: '1971' }));
  saved(post({ action: 'retire_beneficiary', beneficiary_key: 'zebedee', expected_updated_at: person(runtime, 'zebedee').updated_at }));
  assert.equal(runtime.logs.some(line => /zebedee|77\.31|1971/i.test(line.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ''))), false);   // the key is the name in lowercase
  assert.ok(runtime.logs.some(line => line.startsWith('createBeneficiary_: ')));
});
