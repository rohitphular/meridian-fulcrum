// Version 0.47, server side: no figure from before a change is ever shown.
// After every kind of change, every screen's answer is exactly what it would
// be with no cache at all; a change says which tabs it wrote to; a change that
// never finished leaves nothing stale behind.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { world, ask, MONTH, SECRET } = require('./support/sample-world.cjs');

const API = path.resolve(__dirname, '../api');

// ── No stale figure after a change, ever ──────────────────────────────────────

// Asked with whatever the cache holds, then with no cache at all: the two must be the same answers.
function agree(w, label) {
  const cached = ask(w);
  w.wipe();
  const fresh = ask(w);
  for (let i = 0; i < fresh.length; i++) assert.deepEqual(cached[i], fresh[i], `${label}: ${fresh[i][0]} ${JSON.stringify(fresh[i][1])} is not what the sheet says`);
  // And once more, now that every answer is kept again.
  const kept = ask(w);
  for (let i = 0; i < fresh.length; i++) assert.deepEqual(kept[i], fresh[i], `${label}: ${fresh[i][0]} kept`);
  return JSON.stringify(fresh);
}

// The changes, in an order one person could make them in. Each answers the request (or requests) to send.
function changes(w) {
  const made = {};
  const row = (name, find) => w.objects(name).find(find);
  const stamp = (name, id) => w.iso(row(name, r => r.id === id).updated_at);
  const got = id => w.get('get_transaction', { id }).data;
  const account = id => w.get('view_accounts').data.groups.flatMap(group => group.rows ?? group.accounts ?? []).find(r => r.id === id);
  const payee = name => w.get('view_payees').data.rows.find(r => r.name === name);
  const person = key => w.get('view_beneficiaries').data.rows.find(r => r.beneficiary_key === key);
  const uuid = () => crypto.randomUUID();
  const done = (name, answer) => { made[name] = answer.data; };
  return [
    ['create_transaction', () => done('spend', w.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: w.ids.current, from_amount: '12.34', occurred_at: '2026-12-20T18:30', payee_name: 'Corner Grocer' }))],
    ['create_transaction', () => done('rupees', w.post({ action: 'create_transaction', subcategory_key: 'eating-out', from_account_id: w.ids.rupee, from_amount: '900', occurred_at: '2026-12-19T13:00', payee_name: 'New Place', beneficiaries: ['rohit'] }))],
    ['update_transaction', () => { const now = got(made.spend.id); w.post({ action: 'update_transaction', id: now.id, expected_updated_at: now.updated_at, subcategory_key: now.subcategory_key, occurred_at: now.occurred_at, description: 'Changed', from_account_id: now.from_account_id, from_amount: '99.99' }); }],
    ['bulk_update_transactions', () => w.post({ action: 'bulk_update_transactions', rows: [made.spend.id, made.rupees.id].map(id => ({ id, expected_updated_at: got(id).updated_at })), change: { subcategory_key: 'coffee-snacks' }, request_id: uuid() })],
    ['delete_transaction', () => w.post({ action: 'delete_transaction', id: made.spend.id, expected_updated_at: got(made.spend.id).updated_at })],
    ['create_transaction', () => w.post({ action: 'create_transaction', subcategory_key: 'coffee-snacks', from_account_id: w.ids.rupee, from_amount: '850', occurred_at: '2026-12-15T18:30' })],
    ['bulk_delete_transactions', () => w.post({ action: 'bulk_delete_transactions', rows: [{ id: made.rupees.id, expected_updated_at: got(made.rupees.id).updated_at }], request_id: uuid() })],
    ['create_account', () => done('pot', w.post({ action: 'create_account', name: 'New Pot', institution: '', subtype_key: 'savings', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-01', opening_balance: '0' }))],
    ['update_account', () => w.post({ action: 'update_account', id: made.pot.id, updated_at: stamp('accounts', made.pot.id), name: 'Renamed Pot', institution: 'Bank', subtype_key: 'savings', currency_code: 'GBP', ownership_percent: '50', tracking_from: '2026-07-01', opening_balance: '75', terms: {} })],
    ['update_account', () => w.post({ action: 'update_account', id: made.pot.id, updated_at: stamp('accounts', made.pot.id), name: 'Renamed Pot', institution: 'Bank', subtype_key: 'savings', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-01', opening_balance: '0', terms: {} })],
    ['close_account', () => w.post({ action: 'close_account', id: made.pot.id, updated_at: stamp('accounts', made.pot.id) })],
    ['reopen_account', () => w.post({ action: 'reopen_account', id: made.pot.id, updated_at: stamp('accounts', made.pot.id) })],
    ['create_valuation', () => w.post({ action: 'create_valuation', account_id: w.ids.flat, valued_on: '2026-12-10', value: '215000', note: 'agent' })],
    ['create_payee', () => done('payee', w.post({ action: 'create_payee', name: 'Brand New Shop', request_id: uuid() }))],
    ['update_payee', () => { const p = payee('Brand New Shop'); w.post({ action: 'update_payee', id: p.id, expected_updated_at: p.updated_at, ...p.form, name: 'Brand Newer Shop' }); }],
    ['merge_payee', () => { const from = payee('Market Hall'), into = payee('Corner Grocer'); w.post({ action: 'merge_payee', from_id: from.id, into_id: into.id, expected_updated_at: from.updated_at }); }],
    ['retire_payee', () => { const p = payee('Brand Newer Shop'); w.post({ action: 'retire_payee', id: p.id, expected_updated_at: p.updated_at }); }],
    ['create_beneficiary', () => w.post({ action: 'create_beneficiary', beneficiary_value: 'Asha', request_id: uuid() })],
    ['update_beneficiary', () => w.post({ action: 'update_beneficiary', beneficiary_key: 'asha', expected_updated_at: person('asha').updated_at, birth_year: '1990' })],
    ['retire_beneficiary', () => w.post({ action: 'retire_beneficiary', beneficiary_key: 'asha', expected_updated_at: person('asha').updated_at })],
    ['save_debt_plan', () => w.post({ action: 'save_debt_plan', change: 'extra', value: '120' })],
    ['update_setting', () => w.post({ action: 'update_setting', key: 'display_currency', value: 'INR' })],
    ['update_setting', () => w.post({ action: 'update_setting', key: 'display_currency', value: 'GBP' })],
    ['save_quote', () => w.post({ action: 'save_quote', words: 'One step more.', who: 'Me' })],
    ['delete_quote', () => w.post({ action: 'delete_quote', id: 'start-2' })],
    ['update_setting', () => w.post({ action: 'update_setting', key: 'home_timezone', value: 'Asia/Kolkata' })],
    ['update_setting', () => w.post({ action: 'update_setting', key: 'home_timezone', value: 'Europe/London' })],
    ['fetch_rates_today', () => { w.tomorrow(); w.post({ action: 'fetch_rates_today' }); }],
    ['install_triggers', () => w.post({ action: 'install_triggers' })],
    ['set_budget', () => w.post({ action: 'set_budget', subcategory_key: 'coffee-snacks', amount: '40', month: MONTH })],
    ['set_budget', () => w.post({ action: 'set_budget', subcategory_key: 'groceries', amount: '', month: MONTH })],
    ['copy_budget', () => w.post({ action: 'copy_budget', month: MONTH })],
    ['create_recurring', () => done('rule', w.post({ action: 'create_recurring', name: 'Gym', subcategory_key: 'coffee-snacks', from_account_id: w.ids.current, amount: '25', frequency: 'monthly', day_of_month: '5', start_on: '2026-10-01', end_on: '', request_id: uuid() }))],
    ['update_recurring', () => w.post({ action: 'update_recurring', id: made.rule.id, expected_updated_at: stamp('recurring_transactions', made.rule.id), name: 'Gym', subcategory_key: 'coffee-snacks', from_account_id: w.ids.current, amount: '30', frequency: 'monthly', day_of_month: '5', start_on: '2026-10-01', end_on: '' })],
    ['skip_recurring', () => w.post({ action: 'skip_recurring', id: made.rule.id, date: '2026-12-05' })],
    ['unskip_recurring', () => w.post({ action: 'unskip_recurring', id: made.rule.id, date: '2026-12-05' })],
    // Confirm all (1.2): a month of its own, with two to record.
    ['create_recurring', () => w.post({ action: 'create_recurring', name: 'Club', subcategory_key: 'groceries', from_account_id: w.ids.current, amount: '9', frequency: 'monthly', day_of_month: '2', start_on: '2026-11-01', end_on: '2026-11-30' })],
    ['create_recurring', () => w.post({ action: 'create_recurring', name: 'Lesson', subcategory_key: 'groceries', from_account_id: w.ids.current, amount: '11', frequency: 'monthly', day_of_month: '3', start_on: '2026-11-01', end_on: '2026-11-30' })],
    ['confirm_recurring_all', () => w.post({ action: 'confirm_recurring_all', month: '2026-11', request_id: uuid(), items: w.get('view_recurring', { month: '2026-11' }).data.confirm_all.items.map(({ id, date, updated_at }) => ({ id, date, updated_at })) })],
    // A transaction that looks like the occurrence stands for it; "Not this one", its Undo, and "It is this one".
    ['create_transaction', () => done('paid', w.post({ action: 'create_transaction', subcategory_key: 'coffee-snacks', from_account_id: w.ids.current, from_amount: '30', occurred_at: '2026-12-06T09:00' }))],
    ['unlink_recurring', () => w.post({ action: 'unlink_recurring', id: made.rule.id, date: '2026-12-05' })],
    ['rematch_recurring', () => w.post({ action: 'rematch_recurring', id: made.rule.id, transaction_id: made.paid.id })],
    ['unlink_recurring', () => w.post({ action: 'unlink_recurring', id: made.rule.id, date: '2026-12-05' })],
    ['link_recurring', () => w.post({ action: 'link_recurring', id: made.rule.id, date: '2026-12-05', transaction_id: made.paid.id })],
    ['stop_recurring', () => w.post({ action: 'stop_recurring', id: made.rule.id, expected_updated_at: stamp('recurring_transactions', made.rule.id) })],
    ['create_goal', () => done('goal', w.post({ action: 'create_goal', name: 'Holiday', kind: 'save', account_id: w.ids.saver, target_amount: '5000', start_amount: '500', target_on: '2027-06-30', request_id: uuid() }))],
    ['update_goal', () => w.post({ action: 'update_goal', id: made.goal.id, expected_updated_at: stamp('goals', made.goal.id), name: 'Holiday', kind: 'save', account_id: w.ids.saver, target_amount: '6000', start_amount: '500', target_on: '2027-06-30' })],
    ['close_goal', () => w.post({ action: 'close_goal', id: made.goal.id, expected_updated_at: stamp('goals', made.goal.id) })],
    ['delete_goal', () => w.post({ action: 'delete_goal', id: made.goal.id, expected_updated_at: stamp('goals', made.goal.id) })],
    ['restore_goal', () => w.post({ action: 'restore_goal', id: made.goal.id })],
    ['create_project', () => done('project', w.post({ action: 'create_project', name: 'Garden', type_key: 'project', request_id: uuid() }))],
    ['update_project', () => w.post({ action: 'update_project', id: made.project.id, expected_updated_at: stamp('projects', made.project.id), name: 'Back garden', type_key: 'project', notes: 'More' })],
    ['close_project', () => w.post({ action: 'close_project', id: made.project.id, expected_updated_at: stamp('projects', made.project.id) })],
    ['reopen_project', () => w.post({ action: 'reopen_project', id: made.project.id, expected_updated_at: stamp('projects', made.project.id) })],
    ['remove_project', () => w.post({ action: 'remove_project', id: made.project.id, expected_updated_at: stamp('projects', made.project.id) })],
    ['create_owed', () => done('owed', w.post({ action: 'create_owed', person: 'Mina', reason: 'Dinner', amount: '84', currency_code: 'GBP', owed_on: '2026-12-10', transaction_id: '', request_id: uuid() }))],
    ['update_owed', () => w.post({ action: 'update_owed', id: made.owed.id, expected_updated_at: stamp('owed', made.owed.id), person: 'Mina', reason: 'Lunch', amount: '80', currency_code: 'GBP', owed_on: '2026-12-10', transaction_id: '' })],
    ['repay_owed', () => w.post({ action: 'repay_owed', id: made.owed.id, amount: '30', paid_on: '2026-12-11', request_id: uuid() })],
    ['delete_owed', () => w.post({ action: 'delete_owed', id: made.owed.id, expected_updated_at: stamp('owed', made.owed.id) })],
    ['restore_owed', () => w.post({ action: 'restore_owed', id: made.owed.id })],
    ['save_reconciliation', () => { const balance = w.get('check_balances').data.balances.find(entry => entry.account_id === w.ids.saver).balance; w.post({ action: 'save_reconciliation', account_id: w.ids.saver, statement_date: '2026-12-20', statement_balance: String(balance), request_id: uuid() }); }],
    ['commit_import', () => {
      const text = 'Date,Description,Amount\n01/12/2026,COFFEE HOUSE,-3.50\n02/12/2026,BOOKSHOP,-12.00\n';
      const seen = w.post({ action: 'preview_import', account_id: w.ids.current, text }).data;
      w.post({ action: 'commit_import', account_id: w.ids.current, text, mapping: seen.mapping, preview_id: seen.preview_id, request_id: uuid(),
        rows: seen.rows.map(line => ({ n: line.n, selected: line.can_select, subcategory_key: 'groceries', payee_name: 'Import Shop', other_account_id: '' })) });
    }],
    ['commit_import_file', () => {
      const text = 'Date,Account,Category,Payee,Amount\n2026-12-10,Everyday Current,Groceries,File Shop,-5.00\n2026-12-11,Rupee Savings,Groceries,File Bazaar,-640\n';
      const seen = w.post({ action: 'preview_import_file', type: 'transactions', text }).data;
      w.post({ action: 'commit_import_file', type: 'transactions', text, preview_id: seen.preview_id, request_id: uuid() });
    }],
    ['log_client_error', () => w.post({ action: 'log_client_error', message: 'TypeError: rows is undefined', stack: 'at draw (/app/core/paint.js:52:9)', version: '0.47', section: 'home', kind: 'render', viewport: '375x812', online: true, agent: 'Test', occurred_at: '2026-12-21T11:59:00.000Z' })],
    ['clear_client_errors', () => w.post({ action: 'clear_client_errors' })],
    ['write_rates', () => w.post({ action: 'write_rates', job_secret: SECRET, sets: [{ rate_on: '2026-12-14', rates: { GBP: '90.5', INR: '10650.25' } }] })],
    ['seed_lookups', () => {
      // A lookup row lost by hand comes back with the next seed.
      const sheet = w.tab('categories');
      sheet.rows.splice(sheet.rows.findIndex(line => line.includes('pet-care') || line.includes('coffee-snacks') === false && line.includes('books')), 1);
      w.post({ action: 'seed_lookups' });
    }],
    // The daily trigger: not a request at all.
    ['dailyRates', () => { w.tomorrow(); w.runtime.ctx.dailyRates(); }],
    // A cell changed by hand in the sheet (onEdit).
    ['a hand edit', () => { const sheet = w.tab('transactions'); const at = sheet.rows[0].indexOf('from_amount'); const line = sheet.rows.find((cells, i) => i > 0 && Number(cells[at]) > 0); line[at] = Number(line[at]) + 7; }],
    ['a hand edit', () => { const sheet = w.tab('accounts'); const at = sheet.rows[0].indexOf('opening_balance'); sheet.rows[1][at] = Number(sheet.rows[1][at]) + 100; }],
    ['a hand edit', () => { const sheet = w.tab('exchange_rates'); const at = sheet.rows[0].indexOf('rate'); sheet.rows.at(-1)[at] = Number(sheet.rows.at(-1)[at]) * 1.1; }],
  ];
}

test('after every kind of change, every screen says exactly what it would say with no cache at all', () => {
  const w = world();
  let before = agree(w, 'at the start');
  const moved = [];
  for (const [name, change] of changes(w)) {
    change();
    const after = agree(w, 'after ' + name);
    if (after !== before) moved.push(name);
    before = after;
  }
  // The changes really were changes: nearly every one moved a figure on some screen.
  for (const name of ['create_transaction', 'update_transaction', 'delete_transaction', 'bulk_update_transactions', 'bulk_delete_transactions', 'create_account',
    'update_account', 'close_account', 'reopen_account', 'create_valuation', 'merge_payee', 'update_setting', 'fetch_rates_today', 'set_budget', 'create_recurring', 'skip_recurring', 'confirm_recurring_all',
    'create_goal', 'create_project', 'save_reconciliation', 'commit_import', 'commit_import_file', 'write_rates', 'dailyRates', 'a hand edit']) assert.ok(moved.includes(name), name + ' changed no screen');
});

test('the changes above are every change there is but the nine the local job, the owner\u2019s switch or the reset button sends', () => {
  const w = world();
  const sent = new Set(changes(w).map(([name]) => name));
  const all = Object.keys(w.runtime.ctx.postActions_()).concat(Object.keys(w.runtime.ctx.postLogs_()));
  // Those are held to the same rule wherever they are tested: the test runtime refuses any POST that
  // writes to a tab and leaves its version where it was (the next test). Three of them also move every
  // version before they remove or write a row.
  assert.deepEqual(all.filter(action => !sent.has(action)).sort(), ['factory_reset', 'finish_reset', 'prune_before', 'remove_triggers', 'reset_data', 'restore_data', 'write_archive', 'write_checkpoints', 'write_reports']);
  for (const [file, action] of [['window-core.gs', 'pruneBefore_'], ['reset-core.gs', 'resetData_'], ['restore-core.gs', 'restoreData_']]) {
    const source = fs.readFileSync(path.join(API, file), 'utf8');
    const body = source.slice(source.indexOf('function ' + action + '('));
    // (resetData_ and the button's factoryReset_ share clearData_, which does it first: 0.73.)
    assert.match(action === 'resetData_' ? source.slice(source.indexOf('function clearData_(')) : body, /bumpDataVersion_\(\);/, action + ' moves every version before it removes or writes a row');
  }
});

test('every request of every test is held to two rules: a GET writes to no tab, and a tab a POST wrote to has another version afterwards', () => {
  const w = world();
  const spend = { action: 'create_transaction', subcategory_key: 'groceries', from_account_id: w.ids.current, from_amount: '1', occurred_at: '2026-12-20T18:30' };
  assert.equal(w.send(spend).ok, true);
  // A server that forgot to say what it wrote to is caught by the runtime itself.
  const real = w.runtime.ctx.markDirty_;
  w.runtime.ctx.markDirty_ = () => {};
  assert.throws(() => w.send(spend), /a POST wrote to transactions and left its version where it was/);
  w.runtime.ctx.markDirty_ = real;
  // And so is a read that writes.
  const view = w.runtime.ctx.viewMonths_;
  w.runtime.ctx.viewMonths_ = params => { w.tab('budgets').appendRow(['x']); return view(params); };
  w.wipe();
  assert.throws(() => w.get('view_months'), /a GET wrote to budgets/);
  w.runtime.ctx.viewMonths_ = view;
});

test('bumpDataVersion_ (a prune, a reset, a restore) drops every kept answer and every kept tab', () => {
  const w = world();
  const first = w.get('view_home', { month: MONTH });
  // Rows are taken out behind the server's back, as a prune takes them out, and the versions moved as it moves them.
  w.runtime.ctx.onEdit = undefined;
  w.tab('transactions').rows.splice(1, 5);
  assert.deepEqual(w.get('view_home', { month: MONTH }), first, 'nothing said the sheet changed');
  w.runtime.ctx.bumpDataVersion_();
  const now = w.cost(() => w.get('view_home', { month: MONTH }));
  assert.notDeepEqual(now.answer, first);
  assert.ok(now.services.tabs.length >= 8, 'every tab was read from the sheet again');
});

test('a change says which tabs it wrote to (`changed`); a refusal and a preview say nothing', () => {
  const w = world();
  const spend = w.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: w.ids.current, from_amount: '1', occurred_at: '2026-12-20T18:30', payee_name: 'Someone New' });
  assert.deepEqual(spend.changed.slice().sort(), ['payees', 'transaction_beneficiaries', 'transactions']);
  assert.deepEqual(w.post({ action: 'set_budget', subcategory_key: 'rent', amount: '900', month: MONTH }).changed, ['budgets']);
  assert.deepEqual(w.post({ action: 'update_setting', key: 'display_currency', value: 'INR' }).changed, ['settings']);
  const refused = w.send({ action: 'create_transaction', subcategory_key: 'nope' });
  assert.deepEqual([refused.ok, 'changed' in refused], [false, false]);
  const preview = w.send({ action: 'preview_import', account_id: w.ids.current, text: 'Date,Description,Amount\n01/12/2026,COFFEE,-3.50\n' });
  assert.deepEqual([preview.ok, 'changed' in preview], [true, false]);
  // A note in the log moves its own tab and nothing else: no data version.
  const version = w.runtime.ctx.dataVersion_();
  const note = w.post({ action: 'log_client_error', message: 'x', stack: '', version: '0.47', section: 'home', kind: 'render', viewport: '1x1', online: true, agent: 'T', occurred_at: '2026-12-21T11:59:00.000Z' });
  assert.deepEqual([note.changed, w.runtime.ctx.dataVersion_()], [['client_errors'], version]);
});

test('a change drops only what was made from the tabs it wrote to: a budget target leaves Accounts kept, a transaction does not', () => {
  const w = world();
  const names = () => [...w.runtime.cache.store.keys()].filter(key => key.startsWith('lg:q:'));
  w.get('view_accounts'); w.get('view_budget', { month: MONTH }); w.get('view_beneficiaries');
  w.post({ action: 'set_budget', subcategory_key: 'rent', amount: '900', month: MONTH });
  // The tabs are still kept, so neither goes to the sheet for anything but the tab that changed.
  const accounts = w.cost(() => w.get('view_accounts'));
  assert.equal(accounts.services.sheet, 0);
  const budget = w.cost(() => w.get('view_budget', { month: MONTH }));
  assert.deepEqual(budget.services.tabs, ['budgets']);
  assert.ok(budget.answer.data.rows !== undefined || budget.answer.ok);
  w.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: w.ids.current, from_amount: '1', occurred_at: '2026-12-20T18:30' });
  assert.deepEqual(w.cost(() => w.get('view_accounts')).services.tabs, ['transactions']);
  // Beneficiaries says what was spent for each person (0.54): it reads the tabs the transaction wrote to, and no other.
  assert.deepEqual(w.cost(() => w.get('view_beneficiaries')).services.tabs, ['transaction_beneficiaries']);
  assert.ok(names().length > 0);
});

test('an answer kept yesterday is not given today', () => {
  const w = world();
  w.get('view_home');
  assert.equal(w.cost(() => w.get('view_home')).services.cache_write, 0, 'kept: asked again the same day, nothing is worked out');
  // The same sheet and the same versions, the next day: worked out again, and kept for that day.
  w.tomorrow();
  w.runtime.cache.puts.length = 0;
  const next = w.cost(() => w.get('view_home'));
  assert.equal(next.answer.ok, true);
  assert.equal(w.runtime.cache.puts.filter(put => put.key.startsWith('lg:q:view_home')).length, 1);
  assert.equal(next.services.sheet, 0, 'from the tabs that are kept: a tab does not change with the day');
  assert.equal(w.cost(() => w.get('view_home')).services.cache_write, 0);
});

// ── A change that never finished ──────────────────────────────────────────────

test('while a change is being written nothing is taken from the cache, and a change that was killed leaves nothing stale behind', () => {
  const w = world();
  const first = w.get('view_home', { month: MONTH });
  // A change has said it is writing, written a row, and died before it could move the versions.
  w.runtime.props.store.set('LEDGER_WRITING', String(w.clock.now));
  const sheet = w.tab('transactions');
  const at = sheet.rows[0].indexOf('from_amount'), kind = sheet.rows[0].indexOf('subcategory_key');
  const line = sheet.rows.find((cells, i) => i > 0 && cells[kind] === 'groceries');
  w.runtime.ctx.onEdit = undefined;   // nobody edited by hand: the write was the server's own
  line[at] = Number(line[at]) + 50;
  // A read meanwhile goes to the sheet, and keeps nothing.
  w.runtime.cache.puts.length = 0;
  const during = w.cost(() => w.get('view_home', { month: MONTH }));
  assert.notDeepEqual(during.answer, first);
  assert.ok(during.services.tabs.length >= 8);
  assert.deepEqual(w.runtime.cache.puts.filter(put => /^lg:[qt]:/.test(put.key)), []);
  // Seven minutes on, no change can still be running: the next read moves every version, and the one after is kept again.
  w.clock.now += 8 * 60000;
  const late = w.get('view_home', { month: MONTH });
  assert.deepEqual(late.data.tiles, during.answer.data.tiles);
  assert.equal(w.runtime.props.store.get('LEDGER_WRITING'), '');
  assert.deepEqual(w.get('view_home', { month: MONTH }), late);
  assert.equal(w.cost(() => w.get('view_home', { month: MONTH })).services.sheet, 0);
});

test('the next change after one that was killed moves every version before it writes', () => {
  const w = world();
  w.get('view_accounts');
  w.runtime.props.store.set('LEDGER_WRITING', String(w.clock.now));
  const epoch = () => JSON.parse(w.runtime.props.store.get('LEDGER_TAB_VERSIONS')).e;
  const was = epoch();
  w.post({ action: 'set_budget', subcategory_key: 'rent', amount: '900', month: MONTH });
  assert.equal(epoch(), was + 1);
  assert.equal(w.runtime.props.store.get('LEDGER_WRITING'), '');
  assert.ok(w.cost(() => w.get('view_accounts')).services.tabs.length >= 5, 'Accounts was read from the sheet again');
});

test('a change that throws half way still moves the version of what it wrote', () => {
  const w = world();
  const before = w.get('view_transactions', { month: MONTH });
  // The transaction's row is written, then the handler fails before it can answer.
  const real = w.runtime.ctx.forgetSplits_;
  w.runtime.ctx.forgetSplits_ = () => { throw new Error('boom'); };
  const count = w.objects('transactions').length;
  const answer = w.send({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: w.ids.current, from_amount: '77.77', occurred_at: '2026-12-20T18:30' });
  w.runtime.ctx.forgetSplits_ = real;
  assert.deepEqual([answer.ok, answer.error], [false, 'request_failed']);
  assert.equal(w.objects('transactions').length, count + 1, 'the row was written before the failure');
  // The list has it at once: what was kept from before is not shown.
  const after = w.get('view_transactions', { month: MONTH });
  assert.notDeepEqual(after, before);
  w.wipe();
  assert.deepEqual(w.get('view_transactions', { month: MONTH }), after);
});

test('an edit by hand moves its tab\u2019s version and no data version; one made after a change was killed moves every version; forgetCache drops everything', () => {
  const w = world();
  const versions = () => JSON.parse(w.runtime.props.store.get('LEDGER_TAB_VERSIONS'));
  const edit = name => w.runtime.ctx.onEdit({ range: { getSheet: () => ({ getName: () => name }) } });
  const data = w.runtime.ctx.dataVersion_();
  const was = versions();
  edit('accounts');
  assert.deepEqual([versions().e, versions().t.accounts, versions().t.transactions, w.runtime.ctx.dataVersion_()], [was.e, (was.t.accounts ?? 0) + 1, was.t.transactions, data]);
  // An edit that does not say where it was moves everything.
  w.runtime.ctx.onEdit({});
  assert.equal(versions().e, was.e + 1);
  // A change was killed half way; then a cell is edited in another tab: the half-written tab is not trusted either.
  w.get('view_home', { month: MONTH });
  w.runtime.props.store.set('LEDGER_WRITING', String(w.clock.now));
  const epoch = versions().e;
  edit('budgets');
  assert.deepEqual([versions().e, w.runtime.props.store.get('LEDGER_WRITING')], [epoch + 1, '']);
  assert.ok(w.cost(() => w.get('view_home', { month: MONTH })).services.tabs.length >= 8);
  // The owner's own way, from the editor.
  assert.equal(w.cost(() => w.get('view_home', { month: MONTH })).services.sheet, 0);
  w.runtime.ctx.forgetCache();
  assert.equal(versions().e, epoch + 2);
  assert.ok(w.cost(() => w.get('view_home', { month: MONTH })).services.tabs.length >= 8);
  // While another change holds the lock neither can move a version: it is said in the log, and nothing is half done.
  w.runtime.lock.free = false;
  edit('accounts'); w.runtime.ctx.forgetCache();
  w.runtime.lock.free = true;
  assert.equal(versions().e, epoch + 2);
  assert.ok(w.runtime.logs.some(line => line === 'ERR onEdit: error=busy_retry') && w.runtime.logs.some(line => line === 'ERR forgetCache: error=busy_retry'));
});
