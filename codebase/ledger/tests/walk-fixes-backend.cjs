// Fixes from the 0.41 walkthrough, server side.
//   B04  a closed account is listed (Closed accounts) and can be reopened
//   W05  whether an account can be closed, and why not, is said with its row
//   W06  the line under Terms is each kind of account's own
//   W04  "no open goals" is not "no goals"; a goal can be deleted and brought back
//   W07  a refused valuation names the one rule that was broken
//   W11  a bank statement is imported only into an account that has statements
//   B20  Import says what Back is called for each screen it is opened from
//   and the words of the Accounts form come with view_accounts.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const read = file => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
const NOON = Date.parse('2026-12-15T12:00:00Z');
const TODAY = '2026-12-15';

function setup() {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  const post = body => { clock.now += 1000; return runtime.post(body); };
  const ok = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const refused = (response, code) => { assert.deepEqual([response.ok, response.error], [false, code], JSON.stringify(response)); return response; };
  const get = params => ok(runtime.get(params));
  const add = fields => ok(post({ action: 'create_account', name: 'Example Bank', institution: 'Example Bank Bank', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields })).id;
  const view = () => get({ action: 'view_accounts' });
  const open = id => view().groups.flatMap(group => group.accounts).find(row => row.id === id);
  const closed = id => view().closed.accounts.find(row => row.id === id);
  const stored = (tab, id) => { const sheet = runtime.sheets.find(entry => entry.name === tab); const [headers, ...lines] = sheet.rows; return lines.map(line => Object.fromEntries(headers.map((h, i) => [h, line[i]]))).find(row => row.id === id); };
  const close = id => ok(post({ action: 'close_account', id, updated_at: open(id).updated_at }));
  return { runtime, clock, post, ok, refused, get, add, view, open, closed, stored, close };
}

// ── B04: closed accounts ──────────────────────────────────────────────────────

test('a closed account is listed under Closed accounts with its last line, and is in no total, no group and no form', () => {
  const s = setup();
  const bank = s.add({ opening_balance: '500' });
  const spare = s.add({ name: 'Spare pot', institution: 'Monzo', subtype_key: 'savings' });
  const old = s.add({ name: 'Old card', institution: '', subtype_key: 'credit-card' });
  assert.deepEqual(JSON.parse(JSON.stringify(s.view().closed)), { title: 'Closed accounts', hint: 'Closed accounts are left out of net worth and are not offered on any form. Their history stays.',
    count_text: '0', action: { key: 'reopen', label: 'Reopen', icon: 'undo' }, actions: ['transactions'], accounts: [] });
  s.close(spare);
  s.close(old);
  // The pot was closed the day before.
  const sheet = s.runtime.sheets.find(entry => entry.name === 'accounts');
  sheet.rows.find(line => line.includes(spare))[sheet.rows[0].indexOf('closed_on')] = '2026-12-14';
  s.runtime.ctx.bumpDataVersion_();
  const data = s.view();
  assert.deepEqual([data.count, data.net_worth.text, data.groups.flatMap(group => group.accounts).map(row => row.id)], [1, '£500', [bank]]);
  // The latest closed first; each with who holds it, what it is and when it was closed.
  assert.deepEqual(JSON.parse(JSON.stringify(data.closed.accounts)).map(row => [row.id, row.name, row.line, row.reopen]), [
    [old, 'Old card', 'Credit Card \u00b7 closed 15 Dec 2026', { allowed: true, reason: '' }],
    [spare, 'Spare pot', 'Monzo \u00b7 Savings \u00b7 closed 14 Dec 2026', { allowed: true, reason: '' }],
  ]);
  assert.equal(data.closed.count_text, '2');
  for (const row of data.closed.accounts) assert.deepEqual(Object.keys(row).sort(), ['icon', 'id', 'line', 'name', 'reopen', 'updated_at']);
  assert.deepEqual(s.get({ action: 'get_options' }).accounts.map(account => account.id), [bank]);
});

test('with every account closed the screen says there is no open one, not that there are none', () => {
  const s = setup();
  assert.equal(s.view().empty_text, 'No accounts yet. Add the first one to see what you own and what you owe.');
  const only = s.add({});
  s.close(only);
  const data = s.view();
  assert.deepEqual([data.count, data.empty_text, data.closed.accounts.length], [0, 'No open accounts. Add one, or reopen a closed one below.', 1]);
});

test('reopen_account opens a closed account again: back in its group, in net worth and on the forms, with its history', () => {
  const s = setup();
  const bank = s.add({ opening_balance: '500' });
  const pot = s.add({ name: 'Pot', subtype_key: 'savings' });
  s.ok(s.post({ action: 'create_transaction', subcategory_key: 'move-money', from_account_id: bank, from_amount: '40', to_account_id: pot, to_amount: '40', occurred_at: '2026-12-01T10:00' }));
  s.ok(s.post({ action: 'create_transaction', subcategory_key: 'move-money', from_account_id: pot, from_amount: '40', to_account_id: bank, to_amount: '40', occurred_at: '2026-12-02T10:00' }));
  s.close(pot);
  const before = s.closed(pot);
  const version = s.get({ action: 'ping' }).data_version;
  const answer = s.ok(s.post({ action: 'reopen_account', id: pot, updated_at: before.updated_at }));
  assert.deepEqual(answer, { id: pot, message: 'Pot is open again.' });
  assert.notEqual(s.get({ action: 'ping' }).data_version, version);
  const row = s.stored('accounts', pot);
  assert.deepEqual([row.is_active, row.closed_on, row.deleted_at], [true, '', '']);
  assert.ok(String(row.updated_at) > before.updated_at);
  const data = s.view();
  assert.deepEqual([data.count, data.closed.accounts.length, s.open(pot).name, s.open(pot).value_text], [2, 0, 'Pot', '£0.00']);
  assert.deepEqual(s.get({ action: 'get_options' }).accounts.map(account => account.id), [bank, pot]);
  assert.equal(s.get({ action: 'view_transactions', month: '2026-12' }).days.flatMap(day => day.rows).length, 2);
});

test('reopen_account is checked before anything is written: signed in, the account there, closed, the copy current, its name still free', () => {
  const s = setup();
  const pot = s.add({ name: 'Pot', subtype_key: 'savings' });
  assert.equal(s.runtime.anon.post({ action: 'reopen_account', id: pot }).error, 'auth');
  s.refused(s.post({ action: 'reopen_account', id: 'nope', updated_at: 'x' }), 'account_not_found');
  s.refused(s.post({ action: 'reopen_account', updated_at: 'x' }), 'account_not_found');
  assert.equal(s.refused(s.post({ action: 'reopen_account', id: pot, updated_at: s.open(pot).updated_at }), 'account_not_closed').message, 'That account is already open.');
  s.close(pot);
  const row = s.closed(pot);
  s.refused(s.post({ action: 'reopen_account', id: pot, updated_at: '2026-01-01T00:00:00.000Z' }), 'stale_write');
  // Another account took its name while it was closed: said with the row, and refused in the same words.
  const twin = s.add({ name: 'pot', subtype_key: 'savings' });
  const told = s.closed(pot).reopen;
  assert.deepEqual(told, { allowed: false, reason: 'An open account is now called Pot. Rename that one first, then reopen this one.' });
  const stamp = JSON.stringify(s.stored('accounts', pot));
  assert.equal(s.refused(s.post({ action: 'reopen_account', id: pot, updated_at: row.updated_at }), 'account_name_taken').message, told.reason);
  assert.equal(JSON.stringify(s.stored('accounts', pot)), stamp);
  // Renamed, it can come back.
  s.ok(s.post({ action: 'update_account', id: twin, updated_at: s.open(twin).updated_at, name: 'Pot two', institution: '', subtype_key: 'savings', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0' }));
  assert.equal(s.closed(pot).reopen.allowed, true);
  s.ok(s.post({ action: 'reopen_account', id: pot, updated_at: row.updated_at }));
  // It can be closed and opened as often as wanted.
  s.close(pot);
  s.ok(s.post({ action: 'reopen_account', id: pot, updated_at: s.closed(pot).updated_at }));
  assert.equal(s.open(pot).close.allowed, true);
});

// ── W05: the rule before the question ─────────────────────────────────────────

test('every row says whether it can be closed now, and why not, in the words close_account refuses with', () => {
  const s = setup();
  const flat = s.add({ name: 'Zero' });
  const bank = s.add({ name: 'Everyday', opening_balance: '173.05' });
  const card = s.add({ name: 'Card', subtype_key: 'credit-card', opening_balance: '-20' });
  const fund = s.add({ name: 'Fund', subtype_key: 'pension' });
  s.ok(s.post({ action: 'create_valuation', account_id: fund, valued_on: TODAY, value: '900' }));
  assert.deepEqual(s.open(flat).close, { allowed: true, reason: '' });
  const told = {
    [bank]: ['account_not_settled', 'Everyday still has a balance of £173.05. Bring it to zero before closing.'],
    [card]: ['account_not_settled', 'Card still has a balance of \u2212£20.00. Bring it to zero before closing.'],
    [fund]: ['account_still_valued', 'Fund is still valued at £900.00. Add a valuation of 0 dated today before closing it.'],
  };
  for (const [id, [code, sentence]] of Object.entries(told)) {
    const row = s.open(id);
    assert.deepEqual(row.close, { allowed: false, reason: sentence });
    assert.equal(s.refused(s.post({ action: 'close_account', id, updated_at: row.updated_at }), code).message, sentence);
    assert.equal(s.stored('accounts', id).is_active, true);
  }
  // The question, and the words of its two answers, come with the view.
  assert.deepEqual(JSON.parse(JSON.stringify(s.view().close_form)), { label: 'Close account', ask: 'Close this account? Its history stays, and it can be reopened.', yes_label: 'Yes, close', no_label: 'Keep' });
  // Brought to zero, it can be closed, and the answer says so in a sentence.
  s.ok(s.post({ action: 'create_valuation', account_id: fund, valued_on: TODAY, value: '0' }));
  assert.deepEqual(s.open(fund).close, { allowed: true, reason: '' });
  assert.equal(s.close(fund).message, 'Fund is closed. Its history stays.');
});

// ── W06: the line under Terms ─────────────────────────────────────────────────

test('the sentence about the monthly payment is under the terms of a loan only; savings and a fixed deposit do not carry it', () => {
  const s = setup();
  const form = s.get({ action: 'get_options' }).account_form;
  const hint = {};
  for (const type of form.types) for (const subtype of type.subtypes) hint[subtype.subtype_key] = subtype.terms_hint;
  const loan = 'Optional. The monthly payment is not here: it is set on Recurring.';
  assert.deepEqual([hint['personal-loan'], hint.mortgage], [loan, loan]);
  assert.deepEqual([hint.savings, hint['fixed-deposit'], hint['credit-card'], hint.bnpl, hint.current], ['Optional.', 'Optional.', 'Optional.', 'Optional.', 'Optional.']);
  assert.equal(Object.values(hint).filter(text => text === loan).length, 2);
  // One line for every kind of account is no longer sent.
  assert.equal(Object.prototype.hasOwnProperty.call(form, 'terms_hint'), false);
});

// ── The words of the Accounts form ────────────────────────────────────────────

test('view_accounts carries the words of its form, and every change answers with the sentence the screen shows', () => {
  const s = setup();
  const data = s.view();
  assert.deepEqual(JSON.parse(JSON.stringify(data.form)), { new_title: 'New account', edit_title: 'Edit {name}', add_label: 'Add account', save_label: 'Save changes', cancel_label: 'Cancel', added_text: 'Account added.' });
  assert.equal(data.add_action.label, 'New account');
  const id = s.add({});
  assert.equal(s.ok(s.post({ action: 'update_account', id, updated_at: s.open(id).updated_at, name: 'Renamed', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0' })).message, 'Changes saved.');
  const fund = s.add({ name: 'Fund', subtype_key: 'pension' });
  assert.equal(s.ok(s.post({ action: 'create_valuation', account_id: fund, valued_on: TODAY, value: '10' })).message, 'Valuation saved.');
});

// ── W07: a valuation's refusal ────────────────────────────────────────────────

test('a refused valuation says only the rule that was broken', () => {
  const s = setup();
  const bank = s.add({});
  const fund = s.add({ name: 'Fund', subtype_key: 'pension' });
  const gone = s.add({ name: 'Sold', subtype_key: 'stocks-shares' });
  s.close(gone);
  const value = fields => s.post({ action: 'create_valuation', account_id: fund, valued_on: TODAY, value: '10', ...fields });
  const cases = [
    [{ account_id: bank }, 'valuation_not_investment', 'Only investments are valued. This account is known by its balance.'],
    [{ account_id: gone }, 'account_closed', 'That account is closed.'],
    [{ account_id: 'nope' }, 'account_not_found', 'That account is no longer there. Reload and try again.'],
    [{ value: '' }, 'valuation_value_invalid', 'Enter what it is worth: a number, zero or more.'],
    [{ value: '-1' }, 'valuation_value_invalid', 'Enter what it is worth: a number, zero or more.'],
    [{ valued_on: '' }, 'valuation_date_invalid', 'Enter the day it was valued.'],
    [{ valued_on: '15/12/2026' }, 'valuation_date_invalid', 'Enter the day it was valued.'],
    [{ valued_on: '2026-12-16' }, 'valuation_date_future', 'A valuation cannot be dated in the future. Enter a day up to today.'],
    [{ value: '5.123' }, 'amount_decimals', 'An amount has at most two decimal places. Enter it to the penny.'],
  ];
  for (const [fields, code, sentence] of cases) assert.equal(s.refused(value(fields), code).message, sentence, code);
  // On an investment no refusal speaks of investments, and none carries two rules.
  for (const [fields] of cases.slice(3)) assert.equal(/investment/i.test(value(fields).message), false);
  assert.equal(s.runtime.sheets.some(sheet => sheet.name === 'account_valuations' && sheet.rows.length > 1), false);
  // The one sentence that held three rules is gone, and so is its code.
  assert.equal(read('api/app-router.gs').includes('valuation_invalid:'), false);
  for (const file of ['api/accounts-validation.gs', 'api/accounts-core.gs']) assert.equal(read(file).includes("'valuation_invalid'"), false, file);
});

// ── W04: goals ────────────────────────────────────────────────────────────────

function goals() {
  const s = setup();
  const pot = s.add({ name: 'Pot', subtype_key: 'savings', opening_balance: '50' });
  const tin = s.add({ name: 'Tin', subtype_key: 'savings', opening_balance: '5' });
  const view = () => s.get({ action: 'view_goals' });
  const make = fields => s.ok(s.post({ action: 'create_goal', name: 'Holiday', kind: 'save', account_id: pot, target_amount: '1000', ...fields })).id;
  const stamp = id => [...view().goals, ...view().closed].find(goal => goal.id === id).updated_at;
  return { ...s, pot, tin, view, make, stamp };
}

test('with closed goals and none open, the screen says there are no open goals; with none at all, that there are none yet', () => {
  const g = goals();
  assert.equal(g.view().empty_text, 'No goals yet. Add one to see how far along it is and whether the pace is enough.');
  const id = g.make({});
  g.ok(g.post({ action: 'close_goal', id, expected_updated_at: g.stamp(id) }));
  const data = g.view();
  assert.deepEqual([data.goals.length, data.closed.length, data.empty_text], [0, 1, 'No open goals. Add one to see how far along it is and whether the pace is enough.']);
  // The words of deleting come with the view, and a closed goal carries the copy a delete must send.
  assert.deepEqual([data.delete_label, JSON.parse(JSON.stringify(data.delete_confirm))], ['Delete', { text: 'Delete this goal? It leaves the list. Its account and transactions are not touched.', yes_label: 'Yes, delete it', no_label: 'Keep it' }]);
  assert.equal(data.closed[0].updated_at, g.stored('goals', id).updated_at);
});

test('delete_goal takes a goal out of the list, open or closed: the row stays in the sheet marked deleted, and its account is free again', () => {
  const g = goals();
  const open = g.make({});
  const done = g.make({ name: 'Tin full', account_id: g.tin, target_amount: '1' });
  g.ok(g.post({ action: 'close_goal', id: done, expected_updated_at: g.stamp(done) }));
  assert.equal(g.runtime.anon.post({ action: 'delete_goal', id: open }).error, 'auth');
  g.refused(g.post({ action: 'delete_goal', id: 'nope', expected_updated_at: 'x' }), 'goal_not_found');
  g.refused(g.post({ action: 'delete_goal', id: open, expected_updated_at: '2026-01-01T00:00:00.000Z' }), 'stale_write');
  assert.equal(g.stored('goals', open).deleted_at, '');
  const version = g.get({ action: 'ping' }).data_version;
  assert.deepEqual(g.ok(g.post({ action: 'delete_goal', id: open, expected_updated_at: g.stamp(open) })), { id: open, message: 'Deleted Holiday.', undo_label: 'Undo' });
  assert.notEqual(g.get({ action: 'ping' }).data_version, version);
  const row = g.stored('goals', open);
  assert.ok(row.deleted_at !== '' && row.deleted_at === row.updated_at && row.name === 'Holiday');
  assert.deepEqual([g.view().goals.length, g.view().closed.map(goal => goal.id)], [0, [done]]);
  // A second delete finds nothing; the closed one goes the same way.
  g.refused(g.post({ action: 'delete_goal', id: open, expected_updated_at: row.updated_at }), 'goal_not_found');
  g.ok(g.post({ action: 'delete_goal', id: done, expected_updated_at: g.stamp(done) }));
  assert.deepEqual([g.view().goals.length, g.view().closed.length, g.view().empty_text.startsWith('No goals yet.')], [0, 0, true]);
  assert.equal(g.get({ action: 'view_attention' }).items.some(item => item.section === 'goals'), false);
  // The account backs nothing now: another goal can take it.
  g.make({ name: 'Second try' });
});

test('restore_goal brings a deleted goal back as it was, and refuses when its account has since been given to another open goal', () => {
  const g = goals();
  const first = g.make({ target_on: '2027-06-30' });
  const before = g.view().goals[0];
  g.ok(g.post({ action: 'delete_goal', id: first, expected_updated_at: before.updated_at }));
  assert.equal(g.runtime.anon.post({ action: 'restore_goal', id: first }).error, 'auth');
  g.refused(g.post({ action: 'restore_goal', id: 'nope' }), 'goal_not_found');
  g.refused(g.post({ action: 'restore_goal' }), 'goal_not_found');
  const back = g.ok(g.post({ action: 'restore_goal', id: first }));
  assert.deepEqual([back.id, back.message], [first, 'Holiday is back.']);
  const after = g.view().goals[0];
  assert.deepEqual({ ...after, updated_at: '' }, { ...before, updated_at: '' });
  assert.equal(g.stored('goals', first).deleted_at, '');
  // Not deleted: there is nothing to bring back.
  assert.equal(g.refused(g.post({ action: 'restore_goal', id: first }), 'goal_not_deleted').message, 'That goal cannot be brought back: it is not among the deleted ones.');
  // Deleted, and its account given to another goal meanwhile: refused, and nothing is written.
  g.ok(g.post({ action: 'delete_goal', id: first, expected_updated_at: after.updated_at }));
  g.make({ name: 'Car' });
  const stamp = JSON.stringify(g.stored('goals', first));
  const no = g.refused(g.post({ action: 'restore_goal', id: first }), 'goal_account_taken');
  assert.equal(no.message, 'Its account now backs the goal \u201cCar\u201d, so Holiday cannot be brought back. Close or delete that goal first.');
  assert.equal(JSON.stringify(g.stored('goals', first)), stamp);
  // A closed goal counts no balance, so it always comes back.
  const done = g.make({ name: 'Tin full', account_id: g.tin, target_amount: '1' });
  g.ok(g.post({ action: 'close_goal', id: done, expected_updated_at: g.stamp(done) }));
  g.ok(g.post({ action: 'delete_goal', id: done, expected_updated_at: g.stamp(done) }));
  g.make({ name: 'Tin again', account_id: g.tin, target_amount: '100' });
  g.ok(g.post({ action: 'restore_goal', id: done }));
  assert.deepEqual(g.view().closed.map(goal => [goal.id, goal.badge.label]), [[done, 'Reached']]);
});

// ── W11, B20: Import ──────────────────────────────────────────────────────────

test('a bank statement is offered only the open accounts of a type that has statements: the ones that can be reconciled', () => {
  const s = setup();
  const bank = s.add({ name: 'Everyday' });
  const card = s.add({ name: 'Card', subtype_key: 'credit-card' });
  const loan = s.add({ name: 'Loan', subtype_key: 'personal-loan' });
  s.add({ name: 'House', subtype_key: 'property', opening_balance: '250000' });
  s.add({ name: 'Pension', subtype_key: 'pension' });
  const shut = s.add({ name: 'Old current' });
  s.close(shut);
  const offered = s.get({ action: 'view_import' }).accounts;
  assert.deepEqual(offered.map(account => account.value), [bank, card, loan]);
  assert.deepEqual(offered.map(account => account.label), ['Everyday \u00b7 Current \u00b7 GBP', 'Card \u00b7 Credit Card \u00b7 GBP', 'Loan \u00b7 Personal Loan \u00b7 GBP']);
  // The same accounts carry Reconcile: one rule, written once.
  const rows = s.view().groups.flatMap(group => group.accounts);
  assert.deepEqual(rows.filter(row => row.actions.includes('reconcile')).map(row => row.id).sort(), [bank, card, loan].sort());
  assert.ok(read('api/accounts-schema.gs').includes('types: statementTypes_(), section: \'reconcile\''));
  // With investments only, there is nothing to import a statement into.
  const other = setup();
  other.add({ name: 'House', subtype_key: 'property', opening_balance: '1' });
  assert.deepEqual(other.get({ action: 'view_import' }).accounts, []);
});

test('view_import says what Back is called for every screen Import is opened from', () => {
  const s = setup();
  assert.deepEqual(JSON.parse(JSON.stringify(s.get({ action: 'view_import' }).backs)), [
    { section: 'transactions', label: 'Back to Transactions', target: 'transactions' }, { section: 'accounts', label: 'Back to Accounts', target: 'accounts' }, { section: 'payees', label: 'Back to Payees', target: 'payees' },
    // Settings is gone back to on the section Import is in (0.53).
    { section: 'recurring', label: 'Back to Recurring', target: 'recurring' }, { section: 'settings', label: 'Back to Settings', target: 'settings:data' }, { section: 'reconcile', label: 'Back to Reconcile', target: 'reconcile' },
  ]);
});

// ── The router ────────────────────────────────────────────────────────────────

test('the router knows the three new changes, and every new code has a sentence of its own', () => {
  const s = setup();
  for (const action of ['reopen_account', 'delete_goal', 'restore_goal']) assert.equal(s.runtime.anon.post({ action }).error, 'auth', action);
  for (const code of ['account_not_closed', 'valuation_not_investment', 'valuation_value_invalid', 'valuation_date_invalid', 'valuation_date_future', 'goal_not_deleted']) {
    const sentence = s.runtime.ctx.errorMessage_(code);
    assert.notEqual(sentence, code.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase()) + '.', code);
    assert.ok(sentence.length > 20 && sentence.endsWith('.'), code);
  }
});
