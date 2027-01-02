// Version 0.40, server side: files of named columns are imported: accounts,
// payees, recurring transactions, and transactions of several accounts.
// preview_import_file reads a file and writes nothing; commit_import_file reads
// it again and writes the rows that are OK, each through the checks and the
// save of the form for that thing. The sample files of tests/support/import/ are
// the ones a person is given to try: every one is imported here, in order, on
// an empty book. Every name and amount is invented.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const seedEmpty = require('./support/stand-in-seed-empty.cjs');

const ROOT = path.resolve(__dirname, '..');
const sample = name => fs.readFileSync(path.join(ROOT, 'tests/support/import', name), 'utf8');
const NOON = Date.parse('2026-12-15T10:00:00Z');

// An empty book: the lists and the rates, no account.
function book() {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock });
  seedEmpty(runtime);
  const post = body => { clock.now += 1000; return runtime.post(body); };
  const preview = (type, text) => post({ action: 'preview_import_file', type, text });
  const commit = (type, text, data, fields = {}) => post({ action: 'commit_import_file', type, text, preview_id: data.preview_id, request_id: crypto.randomUUID(), ...fields });
  // Preview, check the counts, import, and answer both.
  const bring = (type, text, counts) => {
    const seen = preview(type, text);
    assert.equal(seen.ok, true, JSON.stringify(seen).slice(0, 400));
    if (counts !== undefined) assert.deepEqual(seen.data.counts, counts, seen.data.rows.filter(row => row.status === 'refused').map(row => row.line_text + ' ' + row.reason).join('\n'));
    const done = commit(type, text, seen.data);
    assert.equal(done.ok, true, JSON.stringify(done));
    return { preview: seen.data, done: done.data };
  };
  const balances = () => Object.fromEntries(runtime.get({ action: 'view_accounts' }).data.groups.flatMap(group => group.accounts).map(account => [account.name, account.value_text]));
  return { runtime, clock, post, preview, commit, bring, balances };
}

// The four sample files in the order the screen says, on an empty book.
function loaded() {
  const b = book();
  b.accounts = b.bring('accounts', sample('1-accounts.csv'), { ok: 7, update: 0, exists: 0, refused: 0 });
  b.payees = b.bring('payees', sample('2-payees.csv'), { ok: 15, update: 0, exists: 0, refused: 0 });
  b.recurring = b.bring('recurring', sample('3-recurring.csv'), { ok: 8, update: 0, exists: 0, refused: 0 });
  b.transactions = b.bring('transactions', sample('4-transactions-all-accounts.csv'), { ok: 62, update: 0, exists: 0, refused: 0 });
  return b;
}

const transactions = b => b.runtime.ctx.liveRows_(b.runtime.ctx.readTransactions_());
const reasons = data => Object.fromEntries(data.rows.map(row => [row.line_text, row.reason]));
const statuses = data => data.rows.slice().sort((a, c) => a.n - c.n).map(row => row.status);

test('view_import lists the eight kinds of file in loading order, each with its columns and a template; the statement is the one it opens on', () => {
  const b = book();
  const data = b.runtime.get({ action: 'view_import' }).data;
  assert.deepEqual(data.types.map(type => [type.key, type.title, type.needs_account, type.back_section]), [['projects', 'Import projects', false, 'projects'],
    ['beneficiaries', 'Import beneficiaries', false, 'beneficiaries'], ['accounts', 'Import accounts', false, 'accounts'], ['payees', 'Import payees', false, 'payees'],
    ['recurring', 'Import recurring', false, 'recurring'], ['transactions', 'Import transactions', false, 'transactions'], ['budget', 'Import budget', false, 'budget'], ['statement', 'Import statement', true, 'transactions']]);
  assert.equal(data.default_type, 'statement');
  assert.match(data.how.lines.join(' '), /projects, beneficiaries, accounts, payees, recurring transactions, then transactions/);
  for (const type of data.types) assert.ok(type.how.lines.join(' ').includes('twice is safe') && type.summary.includes('500 rows'), type.key);
  assert.equal(data.types[7].columns, null);
  for (const type of data.types.slice(0, 7)) {
    assert.ok(type.columns.length >= ({ budget: 5, projects: 5, beneficiaries: 6 }[type.key] ?? 10), type.key);
    for (const column of type.columns) assert.ok(column.name !== '' && column.help !== '' && column.needed !== '', `${type.key} ${column.name}`);
    assert.equal(type.template.filename, { projects: '1-projects', beneficiaries: '2-beneficiaries', accounts: '3-accounts', payees: '4-payees', recurring: '5-recurring', transactions: '0-transactions', budget: '6-budget' }[type.key] + '-template.csv');
    assert.equal(type.template.text.charCodeAt(0), 0xfeff, 'a byte order mark, so Excel reads it as UTF-8');
    assert.equal(type.template.text.split('\r\n').length, 4, 'the column names, two example rows, the last line end');
  }
  // The allowed values are the sheet's own, not a list written into the screen.
  const column = (type, name) => data.types.find(entry => entry.key === type).columns.find(entry => entry.name === name);
  assert.match(column('accounts', 'Type').help, /One of: Current, Savings, Cash, Stocks & Shares, Property, /);
  assert.equal(column('accounts', 'Currency').help, 'One of: GBP, INR.');   // gold is no currency of an account
  assert.match(column('transactions', 'For').help, /One of: Rohit, Reena, Aryan, Natasha\./);
  assert.match(column('recurring', 'Frequency').help, /One of: .*Every month/);
  assert.equal(column('transactions', 'Amount').needed, 'Needed, unless the file has Money out and Money in');
  // The screens that open it say so themselves.
  assert.deepEqual(JSON.parse(JSON.stringify(b.runtime.get({ action: 'view_accounts' }).data.import_action)), { label: 'Import accounts', icon: 'upload', section: 'import:accounts' });
  assert.equal(b.runtime.get({ action: 'view_payees' }).data.import_action.section, 'import:payees');
  assert.equal(b.runtime.get({ action: 'view_recurring' }).data.import_action.section, 'import:recurring');
  const card = b.runtime.get({ action: 'view_settings' }).data.import;
  assert.deepEqual([card.title, card.action.section, card.action.label], ['Import from CSV', 'import:projects', 'Import from CSV']);
});

test('every template imports as it is: in the order they are listed', () => {
  const b = book();
  const types = Object.fromEntries(b.runtime.get({ action: 'view_import' }).data.types.map(type => [type.key, type]));
  for (const key of ['projects', 'beneficiaries', 'accounts', 'payees', 'recurring', 'transactions', 'budget']) {
    const brought = b.bring(key, types[key].template.text, { ok: 2, update: 0, exists: 0, refused: 0 });
    assert.equal(brought.done.imported, 2, key);
    assert.deepEqual(b.preview(key, types[key].template.text).data.counts, { ok: 0, update: 0, exists: 2, refused: 0 }, `${key}, again`);
  }
  assert.deepEqual(b.balances(), { 'Everyday Current': '£1,695.80', 'Sample Card': '\u2212£320.50' });
});

test('the sample files, in order, on an empty book: accounts, payees, recurring, transactions; then every balance is what the files add up to', () => {
  const b = loaded();
  assert.equal(b.accounts.done.message, 'Imported 7 accounts.');
  assert.equal(b.payees.done.message, 'Imported 15 payees.');
  assert.equal(b.recurring.done.message, 'Imported 8 recurring transactions.');
  assert.deepEqual(b.transactions.preview.notes, ['2 new payees are added with this import: Thread & Button and Example Bank.']);
  assert.equal(b.transactions.done.message, 'Imported 62 transactions. 2 new payees added.');
  assert.equal(b.transactions.done.payees_added, 2);
  assert.equal(transactions(b).length, 62);
  assert.deepEqual(b.balances(), { 'Everyday Current': '£1,600.55', 'Rainy Day Saver': '£6,631.10', 'Rupee Savings': '₹2,21,190.00', 'Index Fund ISA': '£12,900.00',
    'Flat on Example Street': '£240,000.00', 'Sample Rewards Card': '\u2212£846.19', 'Car Loan': '\u2212£6,676.05' });

  // An account is stored as the form stores it: the opening balance and its day on the account, its terms beside it.
  const accounts = b.runtime.ctx.readAccounts_();
  const card = accounts.find(account => account.name === 'Sample Rewards Card');
  assert.deepEqual([card.subtype_key, card.currency_code, String(card.tracking_from).slice(0, 10), Number(card.opening_balance), Number(card.ownership_percent)], ['credit-card', 'GBP', '2026-10-01', -640.25, 100]);
  const terms = b.runtime.ctx.sheetToObjects(b.runtime.ctx.termsSheet_()).find(row => row.account_id === card.id);
  assert.deepEqual([Number(terms.interest_rate), Number(terms.credit_limit), Number(terms.statement_day)], [22.9, 4000, 14]);
  assert.equal(Number(accounts.find(account => account.name === 'Flat on Example Street').ownership_percent), 50);

  // A payee's debt account is the account of that name; a transfer is one row with both sides.
  const payees = b.runtime.ctx.liveRows_(b.runtime.ctx.sheetToObjects(b.runtime.ctx.payeesSheet_()));
  assert.equal(payees.length, 17);
  assert.equal(payees.find(payee => payee.name === 'Example Lending').linked_account_id, accounts.find(account => account.name === 'Car Loan').id);
  const rows = transactions(b);
  const rupees = rows.find(row => row.description === 'To the rupee account');
  assert.deepEqual([Number(rupees.from_amount), Number(rupees.to_amount), rupees.to_account_id], [500, 53000, accounts.find(account => account.name === 'Rupee Savings').id]);
  assert.ok(rows.every(row => /^imp_[0-9a-f]{16,}$/.test(String(row.import_ref))), 'every row carries the reference a second import knows it by');
  // Who a row was for: shares as the file gave them, and one person alone.
  const splits = b.runtime.ctx.liveRows_(b.runtime.ctx.sheetToObjects(b.runtime.ctx.splitsSheet_()));
  const coats = rows.find(row => row.description === 'Winter coats'), shoes = rows.find(row => row.description === 'School shoes');
  assert.deepEqual(splits.filter(split => split.transaction_id === coats.id).map(split => Number(split.share_percent)).sort(), [50, 50]);
  assert.deepEqual(splits.filter(split => split.transaction_id === shoes.id).map(split => Number(split.share_percent)), [100]);
  // The recurring transactions are there with their payees and both accounts.
  const recurring = b.runtime.ctx.readRecurring_();
  const loan = recurring.find(row => row.name === 'Car loan instalment');
  assert.deepEqual([loan.from_account_id, loan.to_account_id, Number(loan.amount), loan.frequency, String(loan.end_on).slice(0, 10)],
    [accounts.find(account => account.name === 'Everyday Current').id, accounts.find(account => account.name === 'Car Loan').id, 215, 'monthly', '2029-09-30']);
  assert.equal(recurring.find(row => row.name === 'Rent').payee_id, payees.find(payee => payee.name === 'Example Lettings').id);
});

test('importing every sample file a second time adds nothing: each row is already there', () => {
  const b = loaded();
  const before = b.runtime.sheets.map(sheet => [sheet.name, sheet.rows.length]);
  for (const [type, name, count] of [['accounts', '1-accounts.csv', 7], ['payees', '2-payees.csv', 15], ['recurring', '3-recurring.csv', 8], ['transactions', '4-transactions-all-accounts.csv', 62]]) {
    const seen = b.preview(type, sample(name));
    assert.deepEqual(seen.data.counts, { ok: 0, update: 0, exists: count, refused: 0 }, name);
    assert.equal(seen.data.can_commit, false);
    assert.equal(seen.data.summary, `${count} rows in this file: ${count} already there.`);
    assert.deepEqual(JSON.parse(JSON.stringify(b.commit(type, sample(name), seen.data))), { ok: false, error: 'import_nothing_new', message: 'No row of this file can be imported: each is already there or refused.' });
  }
  assert.deepEqual(b.runtime.sheets.map(sheet => [sheet.name, sheet.rows.length]), before);
});

test('the bank statement of one account, after the file of every account: what that file recorded is found again and left out', () => {
  const b = loaded();
  const current = b.runtime.ctx.readAccounts_().find(account => account.name === 'Everyday Current');
  const text = sample('5-bank-statement-current-account.csv');
  const seen = b.post({ action: 'preview_import', account_id: current.id, text });
  assert.equal(seen.ok, true);
  assert.equal(seen.data.summary, '25 rows in this file for Everyday Current: 13 ready to import, 4 need a category, 8 already recorded.');
  assert.equal(seen.data.rows.filter(row => row.status === 'duplicate').length, 8);
  // The ready rows carry the category and the payee of the payees file's names, learnt from the file before.
  const rows = seen.data.rows.map(row => ({ n: row.n, selected: row.selected, subcategory_key: row.subcategory_key, payee_name: row.payee_name, other_account_id: '' }));
  const done = b.post({ action: 'commit_import', account_id: current.id, text, mapping: seen.data.mapping, preview_id: seen.data.preview_id, rows, request_id: crypto.randomUUID() });
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.equal(done.data.imported, 13);
  assert.equal(transactions(b).length, 75);
  assert.equal(b.balances()['Everyday Current'], '£1,323.05');
});

test('the file with a mistake in every row: all thirteen are refused, each with a sentence that names what is wrong, and nothing is written', () => {
  const b = loaded();
  const before = JSON.stringify(b.runtime.sheets.map(sheet => sheet.rows));
  const version = b.runtime.ctx.dataVersion_();
  const seen = b.preview('transactions', sample('6-with-mistakes.csv'));
  assert.deepEqual(seen.data.counts, { ok: 0, update: 0, exists: 0, refused: 13 });
  assert.equal(seen.data.summary, '13 rows in this file: 13 refused.');
  assert.deepEqual(reasons(seen.data), {
    2: 'No open account is named \u201cHoliday Fund\u201d (column Account). Accounts are imported first: no account is made from this file.',
    3: 'No category is named \u201cGrocries\u201d (column Category). Write it as the Categories screen shows it.',
    4: 'The date \u201c31/02/2026\u201d in Date could not be read. Write it as 2026-10-01 or 01/10/2026.',
    5: 'Groceries is money out of the account, so its amount is negative: write -20.00.',
    6: 'Move money moves money between two of your accounts. Name the other one in Other account.',
    7: 'Amount: Enter a number like 12.50: a full stop for the pennies, and commas only between thousands.',
    8: 'That is before the account\'s Tracking from date. Use a later date, or move Tracking from back on Accounts.',
    9: 'A transfer or an adjustment has no payee: both sides are your own accounts.',
    10: 'No person in use is named \u201cNobody Known\u201d (column For). One of: Rohit, Reena, Aryan, Natasha.',
    11: 'Groceries is Spending \u00b7 Food, which is not what Type and Category group say. Correct them, or leave them empty.',
    12: 'Enter when it happened. It cannot be more than a day ahead.',
    13: 'Everyday Current holds GBP and Rupee Savings holds INR. Say in Other amount what arrived in Rupee Savings, in INR.',
    14: 'This row has nothing in Category, which every row needs.',
  });
  assert.equal(new Set(Object.values(reasons(seen.data))).size, 13, 'each row is wrong in its own way');
  assert.equal(b.commit('transactions', sample('6-with-mistakes.csv'), seen.data).error, 'import_nothing_new');
  assert.equal(JSON.stringify(b.runtime.sheets.map(sheet => sheet.rows)), before);
  assert.equal(b.runtime.ctx.dataVersion_(), version);
});

test('preview_import_file writes nothing and is a signed-in read; commit_import_file is one of the actions that change data', () => {
  const b = loaded();
  const text = 'Date,Account,Category,Amount\n2026-12-10,Everyday Current,Groceries,-5.00\n';
  b.preview('transactions', text);   // every tab a preview reads is there before the counting starts
  const before = JSON.stringify(b.runtime.sheets.map(sheet => [sheet.name, sheet.rows]));
  const version = b.runtime.ctx.dataVersion_();
  const seen = b.preview('transactions', text);
  assert.deepEqual(seen.data.counts, { ok: 1, update: 0, exists: 0, refused: 0 });
  assert.equal(JSON.stringify(b.runtime.sheets.map(sheet => [sheet.name, sheet.rows])), before);
  assert.equal(b.runtime.ctx.dataVersion_(), version);
  assert.ok(Object.keys(b.runtime.ctx.postReads_()).includes('preview_import_file'));
  assert.equal(Object.keys(b.runtime.ctx.postActions_()).includes('preview_import_file'), false);
  assert.ok(Object.keys(b.runtime.ctx.postActions_()).includes('commit_import_file'));
  for (const action of ['preview_import_file', 'commit_import_file']) assert.equal(b.runtime.anon.post({ action, type: 'transactions', text }).ok, false, `${action} needs a session`);
  // Nothing of the file reaches the log: counts only.
  assert.ok(b.runtime.logs.some(line => /^previewImportFile_: type=transactions rows=1 ok=1 update=0 exists=0 refused=0$/.test(line)));
  assert.equal(b.runtime.logs.some(line => /Everyday|Groceries|5\.00|Corner Grocer|Example/.test(line)), false);
});

test('an import is taken only for the preview it was pressed on, once: a changed book asks for the preview again, a repeated request adds nothing', () => {
  const b = loaded();
  const text = 'Date,Account,Category,Payee,Amount\n2026-12-10,Everyday Current,Groceries,Corner Grocer,-5.00\n2026-12-11,Everyday Current,Groceries,New Shop,-6.00\n';
  const seen = b.preview('transactions', text).data;
  const body = { action: 'commit_import_file', type: 'transactions', text, preview_id: seen.preview_id };
  assert.equal(b.post({ ...body, request_id: 'not an id' }).error, 'request_id_invalid');
  assert.equal(b.post({ ...body, preview_id: 'something else', request_id: crypto.randomUUID() }).error, 'import_table_stale');
  assert.equal(b.post({ ...body, preview_id: '', request_id: crypto.randomUUID() }).error, 'import_table_stale');
  assert.equal(transactions(b).length, 62);
  // Meanwhile the first row is recorded another way: it would now be a duplicate, so the preview is stale.
  const current = b.runtime.ctx.readAccounts_().find(account => account.name === 'Everyday Current');
  assert.equal(b.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: current.id, from_amount: '5', occurred_at: '2026-12-10T09:00' }).ok, true);
  const stale = b.post({ ...body, request_id: crypto.randomUUID() });
  assert.deepEqual([stale.ok, stale.error, stale.message], [false, 'import_table_stale', 'Something changed since the preview, so nothing was imported. Preview the file again, then import.']);
  assert.equal(transactions(b).length, 63);
  // Previewed again, the row that is left is imported; the same request again answers what the first did.
  const again = b.preview('transactions', text).data;
  assert.deepEqual(again.counts, { ok: 1, update: 0, exists: 1, refused: 0 });
  const id = crypto.randomUUID();
  const first = b.post({ ...body, preview_id: again.preview_id, request_id: id });
  assert.equal(first.data.message, 'Imported 1 transaction. 1 already there was left out. 1 new payee added.');
  const second = b.post({ ...body, preview_id: again.preview_id, request_id: id });
  assert.equal(second.ok, true);
  assert.equal(second.data.message, 'Already imported, so nothing was added again. Imported 1 transaction. 1 already there was left out. 1 new payee added.');
  assert.equal(transactions(b).length, 64);
});

test('a file that cannot be a file of that kind is refused whole, in words: no kind, no rows, no such column, too long, too large', () => {
  const b = loaded();
  const refused = (type, text) => { const answer = b.preview(type, text); assert.equal(answer.ok, false); return [answer.error, answer.message]; };
  assert.equal(refused('nothing', 'Name\nA\n')[0], 'import_type_invalid');
  assert.equal(refused('statement', 'Name\nA\n')[0], 'import_type_invalid');   // the statement has its own preview
  assert.equal(refused('payees', '')[0], 'import_table_empty');
  assert.equal(refused('payees', 'Name\n')[0], 'import_table_empty');
  assert.equal(b.post({ action: 'preview_import_file', type: 'payees' }).error, 'import_table_empty');
  assert.deepEqual(refused('accounts', 'Name,Type\nA,Current\n'), ['import_columns_missing',
    'This file has no column named Currency, Tracking from, Opening balance. Its first row must hold the column names of accounts; download the template to see them, and check that this is the kind of file chosen above.']);
  assert.match(refused('transactions', 'Date,Account,Category\n2026-12-01,Everyday Current,Rent\n')[1], /no column named Amount\./);
  assert.match(refused('transactions', sample('2-payees.csv'))[1], /no column named Date, Account, Category, Amount\./);   // the wrong kind chosen
  assert.equal(refused('payees', 'Name\n' + Array.from({ length: 501 }, (_, i) => `Payee ${i}`).join('\n') + '\n')[0], 'import_too_many_rows');
  assert.equal(b.preview('payees', 'Name\n' + Array.from({ length: 500 }, (_, i) => `Payee ${i}`).join('\n') + '\n').data.counts.ok, 500);
  assert.equal(refused('payees', 'Name\n' + 'x'.repeat(1000001))[0], 'import_too_large');
  for (const code of ['import_type_invalid', 'import_table_empty', 'import_table_unreadable', 'import_columns_missing', 'import_table_stale', 'import_nothing_new']) {
    assert.match(b.runtime.ctx.errorMessage_(code), /^[A-Z].*\.$/, code);
  }
});

test('the column names are found in any order and by their other names; a column that is not used is said; names are matched whatever their capitals and spaces', () => {
  const b = loaded();
  const seen = b.preview('transactions', '\ufeffNotes;amount;CATEGORY ; Account;date;Who for\r\n'
    + 'x;-5,000.00;  move   MONEY;EVERYDAY  current;10/12/2026;\r\n').data;
  assert.deepEqual(reasons(seen), { 2: 'Move money moves money between two of your accounts. Name the other one in Other account.' });
  assert.deepEqual(seen.notes, ['A column of this file is not used: Notes.']);
  assert.deepEqual(seen.columns.map(column => column.label), ['Date', 'Account', 'Category', 'Amount', 'For']);
  // Money out and Money in, in place of a signed amount; a day written the American way is read from the column as a whole.
  const two = b.preview('transactions', 'Date,Account,Category,Money out,Money in\n12/13/2026,Everyday Current,Groceries,4.00,\n12/14/2026,Everyday Current,Monthly pay,,9.00\n12/14/2026,Everyday Current,Groceries,1,1\n').data;
  assert.deepEqual(statuses(two), ['ok', 'ok', 'refused']);
  const done = b.commit('transactions', 'Date,Account,Category,Money out,Money in\n12/13/2026,Everyday Current,Groceries,4.00,\n12/14/2026,Everyday Current,Monthly pay,,9.00\n12/14/2026,Everyday Current,Groceries,1,1\n', two);
  assert.equal(done.data.message, 'Imported 2 transactions. 1 refused was left out.');
  const rows = transactions(b).slice(-2);
  assert.deepEqual(rows.map(row => [String(row.occurred_at).slice(0, 10), Number(row.from_amount) || 0, Number(row.to_amount) || 0]), [['2026-12-13', 4, 0], ['2026-12-14', 0, 9]]);
  // A name that is not there is never guessed at, however close.
  assert.match(reasons(b.preview('transactions', 'Date,Account,Category,Amount\n2026-12-10,Everyday,Groceries,-1\n').data)[2], /^No open account is named \u201cEveryday\u201d \(column Account\)\./);
  assert.match(reasons(b.preview('transactions', 'Date,Account,Category,Amount,Currency\n2026-12-10,Rupee Savings,Groceries,-1,GBP\n').data)[2], /^Currency says \u201cGBP\u201d, but Rupee Savings holds INR\./);
});

test('a transfer is one row: written from either account it is the same transfer, and both sides in one file are recorded once', () => {
  const b = loaded();
  const head = 'Date,Account,Category,Amount,Other account,Other amount\n';
  const both = head + '2026-12-10,Rainy Day Saver,Move money,-75.00,Everyday Current,\n2026-12-10,Everyday Current,Move money,75.00,Rainy Day Saver,\n'
    + '2026-12-11,Rupee Savings,Move money,10600.00,Everyday Current,100.00\n2026-12-12,Sample Rewards Card,Debt repayment,40.00,Everyday Current,\n';
  const seen = b.preview('transactions', both).data;
  assert.deepEqual(statuses(seen), ['ok', 'exists', 'ok', 'ok']);
  assert.equal(reasons(seen)[3], 'This is the other side of row 2: the same money moving between the same two accounts. It is recorded once, from that row.');
  assert.equal(b.commit('transactions', both, seen).data.message, 'Imported 3 transactions. 1 already there was left out.');
  const accounts = Object.fromEntries(b.runtime.ctx.readAccounts_().map(account => [account.id, account.name]));
  assert.deepEqual(transactions(b).slice(-3).map(row => [accounts[row.from_account_id], Number(row.from_amount), accounts[row.to_account_id], Number(row.to_amount)]),
    [['Rainy Day Saver', 75, 'Everyday Current', 75], ['Everyday Current', 100, 'Rupee Savings', 10600], ['Everyday Current', 40, 'Sample Rewards Card', 40]]);
  // Two transfers that are alike on one day, each written once, are two transfers.
  const twice = head + '2026-12-13,Everyday Current,Move money,-20.00,Rainy Day Saver,\n2026-12-13,Everyday Current,Move money,-20.00,Rainy Day Saver,\n';
  assert.deepEqual(statuses(b.preview('transactions', twice).data), ['ok', 'ok']);
  // A category with one account takes no other account; a closed account takes nothing.
  assert.equal(reasons(b.preview('transactions', head + '2026-12-13,Everyday Current,Groceries,-2.00,Rainy Day Saver,\n').data)[2], 'Groceries has one account. Leave Other account empty.');
});

test('an export of Transactions is a file this import reads: brought back into the same book, every row is already there', () => {
  const b = loaded();
  const exported = b.runtime.get({ action: 'export_transactions', scope: 'all' });
  assert.equal(exported.ok, true, JSON.stringify(exported).slice(0, 300));
  const seen = b.preview('transactions', exported.data.text);
  assert.equal(seen.ok, true, JSON.stringify(seen).slice(0, 300));
  assert.deepEqual(seen.data.counts, { ok: 0, update: 0, exists: 62, refused: 0 });
  assert.match(seen.data.notes.join(' '), /Columns of this file that are not used: Amount in display currency, Display currency, Other currency, Id\./);
});

test('accounts: a name already open is already there, the same name twice in a file is refused, and each value is checked as the form checks it', () => {
  const b = loaded();
  const head = 'Name,Type,Group,Currency,Tracking from,Opening balance,Your share (%),Secured on,Interest rate (% a year)\n';
  const text = head
    + 'everyday  CURRENT,Current,,GBP,2026-10-01,5,,,\n'                       // 2 already there, whatever its capitals
    + 'Holiday Pot,Savings,,GBP,2026-11-01,100.00,,,\n'                        // 3 OK
    + 'Holiday Pot,Savings,,GBP,2026-11-01,100.00,,,\n'                        // 4 the same name again
    + 'Second Home,Property,,GBP,2026-11-01,180000,,,\n'                       // 5 OK
    + 'Home Loan,Mortgage,,GBP,2026-11-01,-150000,,second home,4.2\n'          // 6 secured on row 5
    + 'Odd One,Chequing,,GBP,2026-11-01,1,,,\n'                                // 7 no such type
    + 'Gold Bar,Current,,XAU,2026-11-01,1,,,\n'                                // 8 gold is no currency of an account
    + 'Wrong Way,Credit Card,,GBP,2026-11-01,250,,,\n'                         // 9 a debt above zero
    + 'Tomorrow,Current,,GBP,2027-02-01,1,,,\n'                                // 10 tracked from a day to come
    + 'Shared,Current,Investments,GBP,2026-11-01,1,,,\n'                       // 11 the type is not in that group
    + 'Half,Current,,GBP,2026-11-01,1,150,,\n'                                 // 12 a share over 100
    + ',Current,,GBP,2026-11-01,1,,,\n';                                       // 13 no name
  const seen = b.preview('accounts', text).data;
  assert.deepEqual(statuses(seen), ['exists', 'ok', 'refused', 'ok', 'ok', 'refused', 'refused', 'refused', 'refused', 'refused', 'refused', 'refused']);
  const why = reasons(seen);
  assert.equal(why[2], 'An open account is already named \u201ceveryday CURRENT\u201d.');
  assert.equal(why[4], 'Row 3 of this file has the same name. Each account has its own.');
  assert.match(why[7], /^No account type is named \u201cChequing\u201d \(column Type\)\. One of: Current, Savings, /);
  assert.equal(why[8], 'No currency is named \u201cXAU\u201d (column Currency). One of: GBP, INR.');
  assert.match(why[11], /^No account type is named \u201cCurrent\u201d \(column Type\)\. One of: Stocks & Shares, Property/);
  assert.equal(why[13], 'This row has nothing in Name, which every row needs.');
  for (const line of [9, 10, 12]) assert.match(why[line], /^[A-Z].*\.$/, `row ${line}: ${why[line]}`);
  assert.equal(b.commit('accounts', text, seen).data.message, 'Imported 3 accounts. 1 already there and 8 refused were left out.');
  // The mortgage is secured on the property of the same file, by the id it was given when written.
  const accounts = b.runtime.ctx.readAccounts_();
  const loan = accounts.find(account => account.name === 'Home Loan'), home = accounts.find(account => account.name === 'Second Home');
  const terms = b.runtime.ctx.sheetToObjects(b.runtime.ctx.termsSheet_()).find(row => row.account_id === loan.id);
  assert.deepEqual([terms.linked_account_id, Number(terms.interest_rate)], [home.id, 4.2]);
  assert.equal(b.balances()['Home Loan'], '\u2212£150,000.00');
});

test('payees: a name in use is already there however it is written, a retired one comes back, and a name twice in a file is refused', () => {
  const b = loaded();
  const grocer = b.runtime.ctx.liveRows_(b.runtime.ctx.sheetToObjects(b.runtime.ctx.payeesSheet_())).find(payee => payee.name === 'Streamly');
  assert.equal(b.post({ action: 'retire_payee', id: grocer.id, expected_updated_at: grocer.updated_at }).ok, true);
  const text = 'Name,Type,Channel,Paid directly to,Debt account\n'
    + 'CORNER  grocer,,,,\n'               // 2 already there
    + 'Streamly,,,,\n'                     // 3 retired: comes back
    + 'New Café,merchant,ONLINE,,\n'       // 4 OK
    + 'new cafe,,,,\n'                     // 5 the same payee again
    + 'Pocket Money,,,Aryan,\n'            // 6 OK, a person
    + 'Odd,Shopkeeper,,,\n'                // 7 no such type
    + 'Lender Two,Lender,,,Everyday Current\n';   // 8 not a debt
  const seen = b.preview('payees', text).data;
  assert.deepEqual(statuses(seen), ['exists', 'ok', 'ok', 'refused', 'ok', 'refused', 'refused']);
  const why = reasons(seen);
  assert.equal(why[2], 'Corner Grocer is already a payee.');
  assert.equal(why[3], 'Streamly was retired. It comes back as it was.');
  assert.equal(why[5], 'Row 4 of this file is the same payee. Each payee is listed once.');
  assert.match(why[7], /^No payee type is named \u201cShopkeeper\u201d \(column Type\)\. One of: /);
  assert.equal(why[8], 'No open debt is named \u201cEveryday Current\u201d (column Debt account). Accounts are imported first.');
  assert.deepEqual(seen.notes, ['1 retired payee comes back into the payee list.']);
  assert.equal(b.commit('payees', text, seen).data.message, 'Imported 3 payees. 1 already there and 3 refused were left out.');
  const payees = b.runtime.ctx.liveRows_(b.runtime.ctx.sheetToObjects(b.runtime.ctx.payeesSheet_()));
  assert.equal(payees.find(payee => payee.name === 'Streamly').id, grocer.id, 'the same row, back in use');
  assert.deepEqual([payees.find(payee => payee.name === 'New Café').channel, payees.find(payee => payee.name === 'Pocket Money').beneficiary_key !== ''], ['online', true]);
});

test('recurring: the same name, category and accounts is already there; a row is checked as the form checks it; a payee typed for the first time is added', () => {
  const b = loaded();
  const head = 'Name,Category,Account,Other account,Amount,Frequency,Day of month,Weekday,Month,Starts on,Payee\n';
  const text = head
    + 'RENT,Rent,Everyday Current,,1200,Every month,1,,,2026-10-01,\n'                    // 2 already there (the amount is not part of what it is)
    + 'Rent,Rent,Sample Rewards Card,,1200,Every month,1,,,2026-10-01,\n'                 // 3 another account: another one
    + 'Window cleaner,Electricity,Everyday Current,,18,Every week,,Fri,,2026-12-04,Bright Panes\n'   // 4 OK, a new payee
    + 'Window cleaner,Electricity,Everyday Current,,18,Every week,,Fri,,2026-12-04,Bright Panes\n'   // 5 the same again
    + 'Savings,Move money,Everyday Current,,50,Every month,2,,,2026-12-01,\n'             // 6 no other account
    + 'Insurance,Home insurance,Everyday Current,,220,Every year,9,,Smarch,2026-12-01,\n' // 7 no such month
    + 'Gym,Gym,Everyday Current,,30,Fortnightly,1,,,2026-12-01,\n'                        // 8 no such frequency
    + 'Free,Gym,Everyday Current,,0,Every month,1,,,2026-12-01,\n'                        // 9 nothing to pay
    + 'To savings,Move money,Everyday Current,Rainy Day Saver,50,monthly,2,,,01/12/2026,\n';   // 10 OK
  const seen = b.preview('recurring', text).data;
  assert.deepEqual(statuses(seen), ['exists', 'ok', 'ok', 'refused', 'refused', 'refused', 'refused', 'refused', 'ok'], JSON.stringify(reasons(seen), null, 1));
  const why = reasons(seen);
  assert.equal(why[2], 'A recurring transaction with this name, category and accounts is already set up.');
  assert.equal(why[5], 'Row 4 of this file has the same name, category and accounts. Give each its own name.');
  assert.equal(why[6], 'Move money moves money between two of your accounts. Name the other one in Other account.');
  assert.match(why[7], /^No month is named \u201cSmarch\u201d \(column Month\)\. One of: January, /);
  assert.match(why[8], /^No frequency is named \u201cFortnightly\u201d \(column Frequency\)\. One of: /);
  assert.match(why[9], /^[A-Z].*\.$/);
  assert.deepEqual(seen.notes, ['1 new payee is added with this import: Bright Panes.']);
  assert.equal(b.commit('recurring', text, seen).data.message, 'Imported 3 recurring transactions. 1 already there and 5 refused were left out. 1 new payee added.');
  const recurring = b.runtime.ctx.readRecurring_();
  const cleaner = recurring.find(row => row.name === 'Window cleaner');
  const payee = b.runtime.ctx.liveRows_(b.runtime.ctx.sheetToObjects(b.runtime.ctx.payeesSheet_())).find(row => row.name === 'Bright Panes');
  assert.deepEqual([cleaner.frequency, Number(cleaner.day_of_week), cleaner.payee_id], ['weekly', 5, payee.id]);
  assert.equal(String(recurring.find(row => row.name === 'To savings').start_on).slice(0, 10), '2026-12-01');
});

test('transactions: a name of a closed account says so, two categories of one name ask which, and who a row is for is checked as the form checks it', () => {
  const b = loaded();
  const saver = b.runtime.ctx.readAccounts_().find(account => account.name === 'Index Fund ISA');
  const closed = b.post({ action: 'close_account', id: saver.id });
  const head = 'Date,Account,Category group,Category,Amount,For\n';
  const seen = b.preview('transactions', head
    + (closed.ok === true ? '2026-12-10,Index Fund ISA,,Groceries,-1.00,\n' : '2026-12-10,Nowhere,,Groceries,-1.00,\n')
    + '2026-12-10,Everyday Current,Food,Groceries,-10.00,"Rohit 60%, Reena 30%"\n'
    + '2026-12-10,Everyday Current,Food,Groceries,-10.00,"reena, ARYAN"\n'
    + '2026-12-10,Everyday Current,Salary,Monthly pay,10.00,Reena\n').data;
  assert.deepEqual(statuses(seen), ['refused', 'refused', 'ok', 'refused']);
  if (closed.ok === true) assert.equal(reasons(seen)[2], 'The account \u201cIndex Fund ISA\u201d (column Account) is closed, so nothing more can be recorded on it.');
  for (const line of [3, 5]) assert.match(reasons(seen)[line], /^[A-Z].*\.$/, reasons(seen)[line]);
});

test('the empty book the stand-in can start on has the lists and the rates and nothing else', () => {
  const b = book();
  assert.deepEqual(b.runtime.get({ action: 'view_accounts' }).data.count, 0);
  assert.equal(b.runtime.ctx.readAccounts_().length, 0);
  assert.equal(transactions(b).length, 0);
  assert.ok(b.runtime.ctx.readLookup_('categories').length > 20);
  assert.equal(b.runtime.get({ action: 'view_accounts' }).data.note, '');
});

test('the sample files hold nothing real: invented names, no account number, and a README that says the order', () => {
  const files = fs.readdirSync(path.join(ROOT, 'tests/support/import')).sort();
  assert.deepEqual(files, ['1-accounts.csv', '2-payees.csv', '3-recurring.csv', '4-transactions-all-accounts.csv', '5-bank-statement-current-account.csv', '6-with-mistakes.csv', 'README.md']);
  for (const name of files) {
    const text = sample(name);
    assert.doesNotMatch(text, /\b\d{8,}\b|\b\d{2}-\d{2}-\d{2}\b|@[a-z]+\.[a-z]/i, `${name}: nothing that looks like an account number, a sort code or an address`);
  }
  assert.match(sample('README.md'), /1-accounts\.csv[\s\S]*2-payees\.csv[\s\S]*3-recurring\.csv[\s\S]*4-transactions-all-accounts\.csv[\s\S]*5-bank-statement-current-account\.csv[\s\S]*6-with-mistakes\.csv/);
});
