// Version 0.43, server side: what the review and the walkthrough of 0.42 left
// open. A statement goes only into an account that has statements; an exact
// match of a recurring transaction has a way out that is stored; Debts and a
// goal to pay a debt off follow a skipped repayment; the amount ceiling is
// named; a lock made by a matched transaction holds after its month has left
// the sheet; and Transactions sends its row in parts, with the words over its
// columns and, for another currency, about what the row was in the display
// currency. Everything here is invented.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { API, gasRuntime } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');   // a Monday; London is on GMT
const MONTH = '2026-12';

const saved = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
const objects = (runtime, name) => {
  const sheet = runtime.sheets.find(entry => entry.name === name);
  if (sheet === undefined) return [];
  const [headers, ...rows] = sheet.rows;
  return rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]])));
};

function world() {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock });
  const post = body => { clock.now += 1000; return runtime.post(body); };
  saved(post({ action: 'seed_lookups' }));
  const account = fields => saved(post({ action: 'create_account', institution: '', subtype_key: 'savings', currency_code: 'GBP', ownership_percent: '100',
    tracking_from: '2026-07-24', opening_balance: '0', ...fields })).id;
  const ids = {
    bank: account({ name: 'Monzo', subtype_key: 'current', opening_balance: '5000' }),
    loan: account({ name: 'Car Loan', subtype_key: 'personal-loan', opening_balance: '-3000' }),
    flat: account({ name: 'Flat', subtype_key: 'property', opening_balance: '100000' }),
  };
  const recurring = fields => saved(post({ action: 'create_recurring', name: 'Rent', amount: '1000', subcategory_key: 'rent', from_account_id: ids.bank, frequency: 'monthly',
    day_of_month: '1', start_on: '2026-12-01', ...fields })).id;
  const add = fields => saved(post({ action: 'create_transaction', subcategory_key: 'rent', from_account_id: ids.bank, from_amount: '1000', occurred_at: '2026-12-01T09:00', ...fields }));
  const view = (month = MONTH) => saved(runtime.get({ action: 'view_recurring', month }));
  const row = (id, month = MONTH) => view(month).rows.find(entry => entry.id === id);
  const snapshot = () => JSON.stringify(runtime.sheets.map(sheet => [sheet.name, sheet.rows]));
  const refused = (body, code) => {
    const before = snapshot();
    const response = post(body);
    assert.deepEqual([response.ok, response.error], [false, code], JSON.stringify(response));
    assert.ok(response.message.length > 0 && !response.message.includes('_'), response.message);
    assert.equal(snapshot(), before, code + ': nothing was written');
    return response;
  };
  return { runtime, clock, post, ids, account, recurring, add, view, row, refused };
}

const STATEMENT = 'Date,Description,Amount\n2026-12-01,Shop,-1.00\n';

// ── G1: a statement goes only into an account that has statements ─────────────

test('a statement named for an account that has no statements is refused by the server, before the file is read and with nothing written', () => {
  const w = world();
  const response = w.refused({ action: 'preview_import', account_id: w.ids.flat, text: STATEMENT }, 'import_account_no_statement');
  assert.equal(response.message, 'A bank statement can be imported only into a bank or cash account, or a debt such as a credit card. Choose one of those.');
  // Refused whatever the file holds: the account is looked at first.
  w.refused({ action: 'preview_import', account_id: w.ids.flat, text: '' }, 'import_account_no_statement');
  // The same file into the bank account, and into the loan, is read.
  assert.equal(saved(w.post({ action: 'preview_import', account_id: w.ids.bank, text: STATEMENT })).account.name, 'Monzo');
  assert.equal(saved(w.post({ action: 'preview_import', account_id: w.ids.loan, text: STATEMENT })).account.name, 'Car Loan');
  // The list the screen offers is the same rule: the property is not in it.
  const source = fs.readFileSync(path.join(API, 'import-parse.gs'), 'utf8');
  assert.ok(source.includes("if (statementTypes_().indexOf(accountTypeKey_(account)) === -1) return { ok: false, error: 'import_account_no_statement' };"));
});

// ── G2: "Not this one" ────────────────────────────────────────────────────────

test('an occurrence recorded by a transaction that only matched offers Not this one and Show the transaction; one that was confirmed offers neither way out', () => {
  const w = world();
  const id = w.recurring();
  const paid = w.add({ occurred_at: '2026-12-03T10:00' });
  const row = w.row(id);
  assert.deepEqual(row.acts, [{ key: 'unlink', label: 'Not this one', icon: 'x' }]);
  assert.deepEqual(row.show, { label: 'Show the transaction', icon: 'list', section: 'transactions', month: MONTH, open: paid.id });
  assert.ok(row.note.endsWith('If that was something else, press Not this one.'), row.note);
  // The action is one of the server's list, so the screen has a word and an icon for it.
  assert.ok(w.view().actions === undefined || Array.isArray(w.view().actions));
  assert.ok(JSON.stringify(w.runtime.ctx.occurrenceActions_()).includes('"key":"unlink","label":"Not this one"'));

  // Confirmed through Confirm: the transaction carries the recurring's id, and that is not a guess to take back.
  const other = w.recurring({ name: 'Broadband', amount: '32', subcategory_key: 'internet', day_of_month: '12', start_on: '2026-12-12' });
  const confirm = w.row(other).confirm;
  assert.ok(confirm !== null);
  saved(w.post({ action: 'create_transaction', subcategory_key: 'internet', from_account_id: w.ids.bank, from_amount: '32', occurred_at: '2026-12-12T09:00', recurring_id: other, recurring_date: '2026-12-12' }));
  const done = w.row(other);
  assert.equal(done.status, 'done');
  assert.equal(done.acts.some(act => act.key === 'unlink'), false);
  assert.equal(done.show.label, 'Show the transaction');   // W12: a done row leads to its transaction
  w.refused({ action: 'unlink_recurring', id: other, date: '2026-12-12' }, 'recurring_not_recorded');
});

test('Not this one is stored on the recurring transaction: the occurrence is expected again, the transaction is untouched, and it holds through a reload and an edit; Undo takes it back', () => {
  const w = world();
  const id = w.recurring();
  const paid = w.add({ occurred_at: '2026-12-03T10:00' });
  const before = JSON.stringify(objects(w.runtime, 'transactions'));

  const data = saved(w.post({ action: 'unlink_recurring', id, date: '2026-12-01' }));
  assert.deepEqual([data.id, data.date, data.transaction_id, data.undo], [id, '2026-12-01', paid.id, { label: 'Undo', seconds: 10 }]);
  assert.equal(data.message, 'Rent is expected again for 1 Dec 2026. The transaction of 3 Dec 2026 stays as it is.');
  assert.equal(JSON.stringify(objects(w.runtime, 'transactions')), before, 'the transaction is not changed');
  assert.equal(objects(w.runtime, 'recurring_transactions')[0].not_matched, paid.id.toLowerCase());

  // Read again from the sheet, as after a reload: still expected, with Confirm.
  w.runtime.ctx.forgetRecurring_?.();
  let row = w.row(id);
  assert.deepEqual([row.status, row.badge, row.transaction_id, row.confirm !== null, row.show], ['due', null, '', true, null]);
  assert.deepEqual(row.acts.map(act => act.key), ['skip']);
  // Editing the recurring transaction keeps what was said.
  const stored = objects(w.runtime, 'recurring_transactions')[0];
  saved(w.post({ action: 'update_recurring', id, name: 'Rent of the flat', amount: '1000', subcategory_key: 'rent', from_account_id: w.ids.bank, frequency: 'monthly',
    day_of_month: '1', start_on: '2026-12-01', expected_updated_at: w.runtime.ctx.isoText_(stored.updated_at) }));
  assert.equal(objects(w.runtime, 'recurring_transactions')[0].not_matched, paid.id.toLowerCase());
  assert.equal(w.row(id).status, 'due');
  // A second time there is nothing recorded to take away.
  w.refused({ action: 'unlink_recurring', id, date: '2026-12-01' }, 'recurring_not_recorded');

  // Undo: the transaction stands for the occurrence again.
  assert.equal(saved(w.post({ action: 'rematch_recurring', id, transaction_id: paid.id })).message, 'The transaction counts for Rent of the flat again.');
  row = w.row(id);
  assert.deepEqual([row.status, row.transaction_id], ['done', paid.id]);
  assert.equal(objects(w.runtime, 'recurring_transactions')[0].not_matched, '');
  w.refused({ action: 'rematch_recurring', id, transaction_id: paid.id }, 'recurring_not_unlinked');
  w.refused({ action: 'rematch_recurring', id: 'no-such-id', transaction_id: paid.id }, 'recurring_not_found');
});

test('the two changes need a session, are POST actions of the router, and the columns they use are the last two of the tab', () => {
  const w = world();
  for (const action of ['unlink_recurring', 'rematch_recurring']) assert.equal(w.runtime.anon.post({ action }).error, 'auth', action);
  const router = fs.readFileSync(path.join(API, 'app-router.gs'), 'utf8');
  for (const action of ['unlink_recurring', 'rematch_recurring']) assert.ok(router.includes(action + ':'), action);
  w.recurring();
  const headers = w.runtime.sheets.find(sheet => sheet.name === 'recurring_transactions').rows[0];
  // After every column the tab had before, so a sheet made by 0.42 gains them at its right edge of data columns.
  assert.equal(headers.indexOf('recorded_on'), headers.indexOf('not_matched') + 1);
  assert.ok(headers.indexOf('not_matched') > headers.indexOf('skipped'), headers.join(','));
  // Reached through getOrCreateSheet alone.
  const source = ['recurring-core.gs', 'recurring-occurrences.gs'].map(file => fs.readFileSync(path.join(API, file), 'utf8')).join('\n');
  assert.equal(/getSheetByName/.test(source), false);
});

// ── H: a lock made by a matched transaction holds after its month has left ────

test('an amount fixed by a transaction that matched without Confirm stays fixed once that transaction has left the sheet', () => {
  const w = world();
  const id = w.recurring({ start_on: '2026-08-01' });
  const paid = w.add({ occurred_at: '2026-08-02T10:00' });
  const lockOf = () => { const item = w.view().all.items.find(entry => entry.id === id); return [item.amount_locked, item.locked_reason]; };
  const before = lockOf();
  assert.equal(before[0], true, JSON.stringify(before));
  // What a sync does before the month's rows go: the day is written beside the recurring transaction.
  const leaving = objects(w.runtime, 'transactions').filter(row => row.id === paid.id);
  w.runtime.ctx.keepRecordedLocks_(leaving);
  assert.equal(w.runtime.ctx.dayText_(objects(w.runtime, 'recurring_transactions')[0].recorded_on), '2026-08-02');   // the day of the transaction that stood for it
  // The transaction is gone from the sheet, as after a prune.
  const sheet = w.runtime.sheets.find(entry => entry.name === 'transactions');
  sheet.rows = [sheet.rows[0]];
  w.runtime.ctx.forgetTransactions_?.();
  assert.deepEqual(lockOf(), before);
  // And the amount cannot be changed, as before.
  const stored = objects(w.runtime, 'recurring_transactions')[0];
  const response = w.post({ action: 'update_recurring', id, name: 'Rent', amount: '1100', subcategory_key: 'rent', from_account_id: w.ids.bank, frequency: 'monthly',
    day_of_month: '1', start_on: '2026-08-01', expected_updated_at: w.runtime.ctx.isoText_(stored.updated_at) });
  assert.equal(response.ok, false, JSON.stringify(response));
  // One call in the prune, after the data version moved.
  const prune = fs.readFileSync(path.join(API, 'window-core.gs'), 'utf8');
  assert.ok(prune.includes('keepRecordedLocks_(candidates.transactions);'));
});

// ── G3: Debts and Goals follow a skipped repayment ────────────────────────────

test('a skipped repayment is one payment fewer on Debts and one month more for a goal to pay the debt off: both read the one function for what is still expected', () => {
  const w = world();
  const id = w.recurring({ name: 'Car loan', amount: '200', subcategory_key: 'debt-repayment', to_account_id: w.ids.loan, day_of_month: '25', start_on: '2026-11-25', end_on: '2027-06-25' });
  const debt = () => saved(w.runtime.get({ action: 'view_debts' })).debts.find(entry => entry.id === w.ids.loan);
  assert.deepEqual([debt().payments_left, debt().still_to_pay, debt().line], ['7', '1400.00', '\u00a3200 a month \u00b7 7 payments left \u00b7 ends Jun 2027']);
  const goalId = saved(w.post({ action: 'create_goal', name: 'Clear the car', kind: 'pay-off', account_id: w.ids.loan })).id;
  const goal = () => saved(w.runtime.get({ action: 'view_goals' })).goals.find(entry => entry.id === goalId);
  const first = goal().status_text;

  saved(w.post({ action: 'skip_recurring', id, date: '2027-02-25' }));
  assert.deepEqual([debt().payments_left, debt().still_to_pay, debt().line], ['6', '1200.00', '\u00a3200 a month \u00b7 6 payments left \u00b7 ends Jun 2027']);
  const second = goal().status_text;
  assert.notEqual(second, first, 'the goal\u2019s sentence moved: ' + second);

  // Expected again: both are as they were.
  saved(w.post({ action: 'unskip_recurring', id, date: '2027-02-25' }));
  assert.equal(debt().payments_left, '7');
  assert.equal(goal().status_text, first);

  // One function, used by Recurring's own figures, by Debts and by Goals.
  for (const file of ['recurring-core.gs', 'debts-core.gs', 'goals-core.gs']) assert.ok(fs.readFileSync(path.join(API, file), 'utf8').includes('expectedDays_('), file);
  assert.equal(fs.readFileSync(path.join(API, 'debts-core.gs'), 'utf8').includes('occurrencesIn_('), false);
});

// ── G4: the ceiling is named ──────────────────────────────────────────────────

test('an amount of 10,000,000,000 or more is refused with a sentence that names the limit; one just under it is saved', () => {
  const w = world();
  w.add({ from_amount: '9999999999.99' });
  const response = w.refused({ action: 'create_transaction', subcategory_key: 'rent', from_account_id: w.ids.bank, from_amount: '10000000000', occurred_at: '2026-12-01T09:00' }, 'amount_too_large');
  assert.equal(response.message, 'That amount is too large. Enter less than 10,000,000,000.');
});

// ── Transactions: a row in parts, the words over its columns, another currency ─

test('view_transactions names its columns and sends each row in parts, beside the one line a phone shows', () => {
  const w = world();
  w.add({ payee_name: 'Example Lettings', description: 'December rent' });
  const data = saved(w.runtime.get({ action: 'view_transactions', month: MONTH }));
  assert.deepEqual(data.columns, [{ key: 'what', label: 'Payee or description' }, { key: 'category', label: 'Category' }, { key: 'account', label: 'Account' }, { key: 'amount', label: 'Amount' }]);
  const row = data.days[0].rows[0];
  assert.deepEqual(row.cells, { what: 'Example Lettings', detail: 'December rent', category: 'Rent', account: 'Monzo' });
  assert.equal(row.title, 'Example Lettings');
  assert.ok(row.line.includes('Rent') && row.line.includes('Monzo'), row.line);
  // Same currency as the display: nothing more is said.
  assert.deepEqual([row.converted_text, data.converted_note], ['', '']);
  assert.equal(data.search_label, 'Search payee, description, category, account or amount');
});

test('search finds a row by its account and by its amount, typed plain or as it is shown (W18)', () => {
  const w = world();
  w.add({ payee_name: 'Example Lettings', from_amount: '1234.50' });
  w.add({ payee_name: 'Corner Grocer', subcategory_key: 'groceries', from_amount: '20', occurred_at: '2026-12-02T09:00' });
  const found = q => saved(w.runtime.get({ action: 'view_transactions', month: MONTH, q })).days.flatMap(day => day.rows).map(row => row.title);
  assert.deepEqual(found('1234.5'), ['Example Lettings']);
  assert.deepEqual(found('1,234.50'), ['Example Lettings']);
  assert.deepEqual(found('monzo').sort(), ['Corner Grocer', 'Example Lettings']);
  assert.deepEqual(found('grocer'), ['Corner Grocer']);
  assert.deepEqual(found('no such thing'), []);
});

test('a row in a currency that is not the display currency keeps its own amount and says about what it was in the display currency on its day; the list says what that small print is (W13)', () => {
  const w = world();
  // Rates per gram of gold, from before the row's day: 100 rupees to the pound.
  const sheet = w.runtime.ctx.ratesSheet_();
  [['GBP', 90], ['INR', 9000]].forEach(([currency_code, rate], index) => {
    const row = { rate_on: '2026-12-01', currency_code, rate, source: 'script', id: '00000000-0000-4000-8000-00000000000' + index, created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z', deleted_at: '' };
    sheet.rows.push(sheet.rows[0].map(h => row[h] ?? ''));
  });
  w.runtime.ctx.bumpDataVersion_();
  const rupees = w.account({ name: 'Rupee Savings', currency_code: 'INR', opening_balance: '500000' });
  w.add({ from_account_id: rupees, from_amount: '1250', subcategory_key: 'groceries', occurred_at: '2026-12-08T09:00', payee_name: 'Bazaar Stores' });
  w.add({ payee_name: 'Example Lettings' });
  const data = saved(w.runtime.get({ action: 'view_transactions', month: MONTH }));
  const rows = Object.fromEntries(data.days.flatMap(day => day.rows).map(row => [row.title, row]));
  assert.equal(rows['Bazaar Stores'].amount_text, '\u2212\u20b91,250.00');
  assert.equal(rows['Bazaar Stores'].converted_text, '\u2248 \u00a312.50');
  assert.equal(rows['Example Lettings'].converted_text, '');
  assert.equal(data.converted_note, 'Totals are in GBP. A row in another currency shows its own amount, with about what that was in GBP on its day under it.');
  // No rate is written into the code: the conversion is convert_'s, at the row's day.
  const source = fs.readFileSync(path.join(API, 'transactions-view.gs'), 'utf8');
  assert.equal(/\b(117|0\.0085|83)\b/.test(source), false);
});

// ── W10, W03: what the form opens on, what the device is called ───────────────

test('each kind of the form says which subcategory it opens on: a transfer opens on moving money, the others on none', () => {
  const w = world();
  const kinds = saved(w.runtime.get({ action: 'get_options' })).add_form.kinds;
  assert.deepEqual(kinds.map(kind => [kind.kind_key, kind.default_subcategory_key]), [['spending', ''], ['income', ''], ['transfer', 'move-money'], ['adjustment', '']]);
});

test('no API file is over 500 lines except the one that was before 0.43, and goals writes are in their own file', () => {
  const long = fs.readdirSync(API).filter(file => file.endsWith('.gs'))
    .filter(file => fs.readFileSync(path.join(API, file), 'utf8').split('\n').length - 1 > 500);
  assert.deepEqual(long, ['import-table-rows.gs']);
  assert.ok(fs.readFileSync(path.join(API, 'goals-write.gs'), 'utf8').includes('function createGoal_(body) {'));
});
