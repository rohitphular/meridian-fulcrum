// Version 0.29, server side: a bank statement (CSV) is imported into one
// account. preview_import reads the file and writes nothing; commit_import
// reads it again and writes the rows chosen in one write, after every one has
// passed the checks a transaction added by hand passes. Every statement here
// is invented.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { API, gasRuntime, parseCsv } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');   // a Monday; London is on GMT
const ID = '3f2b8c1e-5a47-4d0b-9c6e-0123456789ab';
const OTHER = '9a1b2c3d-4e5f-4a6b-8c7d-ba9876543210';

function setup() {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  const post = body => { clock.now += 1000; return runtime.post(body); };
  const account = fields => saved(post({ action: 'create_account', name: 'Account', institution: '', subtype_key: 'current', currency_code: 'GBP',
    ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields })).id;
  const ids = { bank: account({ name: 'Monzo', opening_balance: '1000' }), savings: account({ name: 'Pot', subtype_key: 'savings' }),
    card: account({ name: 'Barclaycard', subtype_key: 'credit-card' }), rupees: account({ name: 'HDFC', currency_code: 'INR' }) };
  const spend = fields => saved(post({ action: 'create_transaction', occurred_at: '2026-12-01T09:15', subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '10', ...fields }));
  const preview = (text, fields = {}) => post({ action: 'preview_import', account_id: ids.bank, text, ...fields });
  // A tab that does not exist yet is made, empty, by whatever reads it first (getOrCreateSheet), as on
  // every screen of the app. Every tab is there before a test starts counting.
  saved(runtime.get({ action: 'view_transactions', month: '2026-12' }));
  saved(preview('Date,Description,Amount\n01/12/2026,Warm up,-1.00\n'));
  // Every row that can be ticked is, with the category the server suggested or the one given.
  const choose = (data, pick = () => ({})) => data.rows.map(row => {
    const choice = { n: row.n, selected: row.selected, subcategory_key: row.subcategory_key, payee_name: row.payee_name, other_account_id: '' };
    return Object.assign(choice, pick(row, choice));
  });
  const commit = (text, data, rows, fields = {}) => post({ action: 'commit_import', account_id: ids.bank, text, mapping: data.mapping, preview_id: data.preview_id, rows, request_id: ID, ...fields });
  // Preview, give every new row a category (`key` for money out) unless it has a suggestion, import.
  const bring = (text, key = 'groceries', fields = {}) => {
    const data = saved(preview(text, fields));
    const rows = choose(data, row => (row.status === 'new' ? { selected: true, subcategory_key: row.subcategory_key || (row.direction === 'out' ? key : 'monthly-pay') } : {}));
    return saved(commit(text, data, rows, fields));
  };
  return { runtime, clock, ids, post, spend, preview, choose, commit, bring };
}
const saved = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
const objects = (runtime, name) => {
  const sheet = runtime.sheets.find(entry => entry.name === name);
  if (sheet === undefined) return [];
  const [headers, ...rows] = sheet.rows;
  return rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]])));
};
const snapshot = runtime => JSON.stringify(runtime.sheets.map(sheet => [sheet.name, sheet.rows]));
// Refused with this code and a sentence; no tab and no data version changed.
function refused(runtime, response, before, code) {
  assert.equal(response.ok, false, JSON.stringify(response).slice(0, 300));
  assert.equal(response.error, code);
  assert.ok(response.message.length > 0 && !/[a-z]_[a-z]/.test(response.message), response.message);
  assert.equal(snapshot(runtime), before.sheets);
  assert.equal(runtime.ctx.dataVersion_(), before.version);
  return response;
}
const mark = runtime => ({ sheets: snapshot(runtime), version: runtime.ctx.dataVersion_() });
const brief = data => data.rows.map(row => [row.date, row.description, row.amount_text, row.direction, row.status]);

// ── Invented statements ───────────────────────────────────────────────────────

const SIGNED = [
  'Date,Description,Amount,Balance',
  '01/12/2026,TESCO STORES 3297,-12.50,987.50',
  '02/12/2026,Corner Coffee,-3.00,984.50',
  '13/12/2026,ACME LTD SALARY,"2,400.00",3384.50',
].join('\n') + '\n';

const DEBIT_CREDIT = [
  'Transaction Date,Transaction Type,Sort Code,Account Number,Transaction Description,Debit Amount,Credit Amount,Balance',
  '01/12/2026,DEB,11-22-33,12345678,TESCO STORES 3297,12.50,,987.50',
  '13/12/2026,FPI,11-22-33,12345678,ACME LTD SALARY,,2400.00,3387.50',
].join('\r\n') + '\r\n\r\n';

test('the parser the tests stand in for Utilities.parseCsv with reads quotes, commas and line breaks, and throws on a quote left open', () => {
  assert.deepEqual(parseCsv('a,"b,1","c ""x""\nd"\r\n1,2,3\n'), [['a', 'b,1', 'c "x"\nd'], ['1', '2', '3']]);
  assert.deepEqual(parseCsv('a;b', ';'), [['a', 'b']]);
  assert.throws(() => parseCsv('a,"b\n1,2'));
});

test('view_import sends the open accounts, the limits and every word; view_transactions carries the button that opens it', () => {
  const { runtime, ids, post } = setup();
  saved(post({ action: 'close_account', id: ids.savings, updated_at: objects(runtime, 'accounts').find(row => row.id === ids.savings).updated_at }));
  const data = saved(runtime.get({ action: 'view_import' }));
  assert.deepEqual(data.accounts.map(account => account.label), ['HDFC \u00b7 Current \u00b7 INR', 'Monzo \u00b7 Current \u00b7 GBP', 'Barclaycard \u00b7 Credit Card \u00b7 GBP']);
  assert.deepEqual(data.limits, { max_chars: 1000000, max_rows: 500 });
  assert.deepEqual([data.title, data.back_section, data.accounts_section], ['Import statement', 'transactions', 'accounts']);
  // The limits are said once, under the title, and the rest behind its "i" (1.1).
  assert.ok(data.file_hint === '' && data.summary.includes('1 MB') && data.summary.includes('500 rows') && data.how.lines.some(line => line.includes('twice is safe')));
  assert.match(data.too_large_text, /larger than 1 MB\. Split it/);
  for (const key of ['intro', 'account_label', 'file_label', 'preview_label', 'back_label', 'reset_label', 'file_chosen_text', 'file_failed_text', 'accept', 'account_empty_text', 'accounts_link']) assert.ok(data[key].length > 0, key);
  const list = saved(runtime.get({ action: 'view_transactions', month: '2026-12' }));
  assert.deepEqual(list.actions[0], { key: 'new', label: 'New transaction', icon: 'plus', section: 'add', primary: true });   // the screen's main button (0.39)
  assert.deepEqual(list.actions[1], { key: 'import', label: 'Import statement', icon: 'upload', section: 'import' });
  assert.deepEqual(list.actions.map(action => action.key), ['new', 'import', 'export']);   // New transaction leads since 0.39; Export joined it in 0.32 (and Select in 0.34, once there is a row to tick)
});

test('one signed amount column: date, description and amount are found, the balance is set aside, money out is negative', () => {
  const { preview } = setup();
  const data = saved(preview(SIGNED));
  assert.deepEqual(data.mapping, { date: '0', money_out: '', money_in: '', balance: '3', amount: '2', description: '1', date_format: 'dmy', flip: false });
  assert.deepEqual(brief(data), [
    ['2026-12-01', 'TESCO STORES 3297', '\u2212\u00a312.50', 'out', 'new'],
    ['2026-12-02', 'Corner Coffee', '\u2212\u00a33.00', 'out', 'new'],
    ['2026-12-13', 'ACME LTD SALARY', '+\u00a32,400.00', 'in', 'new'],
  ]);
  assert.deepEqual(data.mapping_form.columns.map(column => column.label), ['Not in this file', 'Date', 'Description', 'Amount', 'Balance']);
  assert.deepEqual(data.mapping_form.fields.map(field => field.key), ['date', 'description', 'amount', 'money_out', 'money_in', 'balance']);
  assert.equal(data.summary, '3 rows in this file for Monzo: 3 need a category.');
  assert.deepEqual([data.needs_mapping, data.rows[0].date_text, data.rows[2].tone], [false, 'Tue 1 Dec 2026', 'pos']);
});

test('debit and credit columns, CRLF line ends and blank lines at the end: each row takes its side', () => {
  const { preview } = setup();
  const data = saved(preview(DEBIT_CREDIT));
  assert.deepEqual([data.mapping.date, data.mapping.description, data.mapping.amount, data.mapping.money_out, data.mapping.money_in, data.mapping.balance], ['0', '4', '', '5', '6', '7']);
  assert.deepEqual(brief(data), [['2026-12-01', 'TESCO STORES 3297', '\u2212\u00a312.50', 'out', 'new'], ['2026-12-13', 'ACME LTD SALARY', '+\u00a32,400.00', 'in', 'new']]);
  // A row with both sides filled says nothing certain.
  const both = saved(preview('Date,Details,Paid out,Paid in\n01/12/2026,Odd,5.00,5.00\n02/12/2026,Fine,,7.00\n'));
  assert.deepEqual(both.rows.map(row => [row.status, row.reason, row.selected]), [['invalid', 'This row has both money out and money in.', false], ['new', '', false]]);
});

test('lines above the header, a byte-order mark, and quoted fields holding commas and line breaks', () => {
  const { preview } = setup();
  const text = '\ufeffAccount Name:,Everyday Saver\nAccount Number:,****1234\nPeriod:,01/12/2026 to 20/12/2026\n\n'
    + '"Date","Type","Description","Value","Balance","Account Name"\n'
    + '"03/12/2026","POS","PRET A MANGER, LONDON\nCARD 1234","-4.95","995.05","Everyday Saver"\n'
    + '"04/12/2026","BAC","REFUND ""ORDER 7""","+20.00","1015.05","Everyday Saver"\n\n\n';
  const data = saved(preview(text));
  assert.deepEqual([data.mapping.date, data.mapping.description, data.mapping.amount, data.mapping.balance], ['0', '2', '3', '4']);
  assert.deepEqual(brief(data), [['2026-12-03', 'PRET A MANGER, LONDON CARD 1234', '\u2212\u00a34.95', 'out', 'new'], ['2026-12-04', 'REFUND "ORDER 7"', '+\u00a320.00', 'in', 'new']]);
});

test('semicolons and tabs separate columns as well as commas do', () => {
  const { preview } = setup();
  assert.deepEqual(brief(saved(preview('Booking date;Narrative;Amount\n05.12.2026;Bakery;-2,50\n'))).map(row => row[4]), ['invalid']);   // a decimal comma is not guessed at
  assert.deepEqual(brief(saved(preview('Booking date;Narrative;Amount\n05.12.2026;Bakery;-2.50\n'))), [['2026-12-05', 'Bakery', '\u2212\u00a32.50', 'out', 'new']]);
  assert.deepEqual(brief(saved(preview('Date\tMemo\tAmount\n2026-12-05\tBakery\t-2.50\n'))), [['2026-12-05', 'Bakery', '\u2212\u00a32.50', 'out', 'new']]);
});

test('dates: day first when nothing says otherwise, month first when a second number is above 12, ISO, named months, and a time is left out', () => {
  const { preview } = setup();
  const days = (rows, fields) => { const data = saved(preview('Date,Description,Amount\n' + rows.map(day => `${day},Shop,-1.00`).join('\n') + '\n', fields)); return [data.mapping.date_format, ...data.rows.map(row => row.date)]; };
  assert.deepEqual(days(['03/11/2026', '04/11/2026']), ['dmy', '2026-11-03', '2026-11-04']);            // every date reads either way: day first
  assert.deepEqual(days(['11/03/2026', '11/13/2026']), ['mdy', '2026-11-03', '2026-11-13']);
  assert.deepEqual(days(['03/11/2026', '13/11/2026']), ['dmy', '2026-11-03', '2026-11-13']);
  assert.deepEqual(days(['2026-11-03', '2026/11/04', '20261105']), ['ymd', '2026-11-03', '2026-11-04', '2026-11-05']);
  assert.deepEqual(days(['03 Nov 2026', '4-Nov-26', 'November 5 2026', '06/11/26', '2026-11-07T08:30:00Z', '08/11/2026 14:05']), ['dmy', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08']);
  // The user can say the file is month first; a date that is no day is refused, not moved.
  const corrected = saved(preview('Date,Description,Amount\n03/11/2026,Shop,-1.00\n', { mapping: { date: '0', description: '1', amount: '2', date_format: 'mdy' } }));
  assert.deepEqual([corrected.mapping.date_format, corrected.rows[0].date], ['mdy', '2026-03-11']);
  const bad = saved(preview('Date,Description,Amount\n31/02/2026,Shop,-1.00\nsoon,Shop,-1.00\n'));
  assert.deepEqual(bad.rows.map(row => [row.status, row.reason, row.date_text]), [['invalid', 'The date could not be read.', '31/02/2026'], ['invalid', 'The date could not be read.', 'soon']]);
});

test('amounts as banks write them: thousands, currency signs, brackets, a minus at the end, DR and CR; anything else is refused by the app\u2019s own rule', () => {
  const { runtime, preview } = setup();
  const read = value => runtime.ctx.importAmount_(value);
  const values = { '1,234.56': 1234.56, '\u00a31,234.56': 1234.56, '-\u00a312.50': -12.5, '(12.50)': -12.5, '12.50-': -12.5, '12.50 DR': -12.5, '12.50CR': 12.5, '-12.50 CR': 12.5,
    '+7.00': 7, '\u221220.00': -20, '$ 3.10': 3.1, '0.00': 0 };
  for (const [text, value] of Object.entries(values)) assert.deepEqual([text, read(text).ok, read(text).value], [text, true, value]);
  assert.equal(read('').empty, true);
  for (const text of ['12.345', '1.234,56', 'twelve', '(-5.00)', '1e3', '--5', '5 6', '=1+1', '9'.repeat(60)]) assert.equal(read(text).ok, false, text);
  const data = saved(preview('Date,Description,Amount\n01/12/2026,A,(12.50)\n01/12/2026,B,12.345\n01/12/2026,C,0.00\n01/12/2026,D,\n01/12/2026,E,1000000000000.00\n'));
  assert.deepEqual(data.rows.map(row => [row.status, row.amount_text]), [['new', '\u2212\u00a312.50'], ['invalid', '12.345'], ['invalid', '0.00'], ['invalid', ''], ['invalid', '1000000000000.00']]);
  assert.deepEqual(data.rows.map(row => row.reason).slice(1), [runtime.ctx.errorMessage_('amount_decimals'), 'This row has no amount.', 'This row has no amount.', runtime.ctx.errorMessage_('amount_too_large')]);
});

test('flip signs: a card statement that shows spending as positive', () => {
  const { ids, preview } = setup();
  const text = 'Date,Description,Amount\n01/12/2026,Bookshop,18.99\n05/12/2026,Payment received,-100.00\n';
  assert.deepEqual(brief(saved(preview(text, { account_id: ids.card }))).map(row => row[3]), ['in', 'out']);
  const flipped = saved(preview(text, { account_id: ids.card, mapping: { date: '0', description: '1', amount: '2', flip: true } }));
  assert.deepEqual([flipped.mapping.flip, ...brief(flipped).map(row => row[3])], [true, 'out', 'in']);
  assert.notEqual(flipped.preview_id, saved(preview(text, { account_id: ids.card })).preview_id);
});

test('a file with no header, or one whose columns are not recognised, asks for the columns and shows no rows until they are chosen', () => {
  const { runtime, preview } = setup();
  const text = '01/12/2026,Bakery,-2.50\n02/12/2026,Bakery,-2.75\n';
  const data = saved(preview(text));
  assert.deepEqual([data.needs_mapping, data.rows.length], [true, 0]);
  assert.match(data.mapping_text, /could not be recognised/);
  assert.deepEqual(data.mapping_form.columns.map(column => column.label), ['Not in this file', 'Column 1 (01/12/2026)', 'Column 2 (Bakery)', 'Column 3 (-2.50)']);
  const mapped = saved(preview(text, { mapping: { date: '0', description: '1', amount: '2' } }));
  assert.deepEqual(brief(mapped), [['2026-12-01', 'Bakery', '\u2212\u00a32.50', 'out', 'new'], ['2026-12-02', 'Bakery', '\u2212\u00a32.75', 'out', 'new']]);
  // A mapping that is not whole: one column twice, both kinds of amount, a column the file has not got.
  for (const mapping of [{ date: '0', description: '0', amount: '2' }, { date: '0', description: '1', amount: '2', money_out: '2' }, { date: '0', description: '1', amount: '9' }, { date: '0', description: '1' }]) {
    assert.equal(saved(preview(text, { mapping })).needs_mapping, true, JSON.stringify(mapping));
    const before = mark(runtime);
    refused(runtime, runtime.post({ action: 'commit_import', account_id: data.account.id, text, mapping, preview_id: 'x', rows: [], request_id: ID }), before, 'import_mapping_invalid');
  }
});

test('preview_import writes nothing: no tab, no data version, and it is not one of the actions that change data', () => {
  const { runtime, spend, preview } = setup();
  spend({ payee_name: 'Tesco' });
  const before = mark(runtime);
  const writes = runtime.sheets.map(sheet => sheet.writes);
  saved(preview(SIGNED));
  saved(preview(DEBIT_CREDIT));
  assert.equal(snapshot(runtime), before.sheets);
  assert.equal(runtime.ctx.dataVersion_(), before.version);
  assert.deepEqual(runtime.sheets.map(sheet => sheet.writes), writes);
  assert.equal(Object.keys(runtime.ctx.postActions_()).includes('preview_import'), false);
  assert.deepEqual(Object.keys(runtime.ctx.postReads_()), ['preview_import', 'preview_import_file', 'preview_reconcile', 'preview_bulk']);
  assert.equal(typeof runtime.ctx.postActions_().commit_import, 'function');
  assert.equal(typeof runtime.ctx.getActions_().view_import, 'function');
});

test('nobody imports or previews without a session', () => {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock, signedIn: false });
  for (const action of ['preview_import', 'commit_import']) assert.equal(runtime.post({ action, text: SIGNED }).ok, false);
  assert.equal(runtime.get({ action: 'view_import' }).ok, false);
  assert.equal(runtime.sheets.some(sheet => sheet.name === 'transactions'), false);
});

test('the date rules of a transaction hold for every row: range, the future, before the account was tracked, frozen history, a closed account', () => {
  const { runtime, ids, post, preview } = setup();
  const text = 'Date,Description,Amount\n01/07/2026,Early,-1.00\n25/12/2026,Later,-1.00\n01/01/1890,Old,-1.00\n20/12/2026,Fine,-1.00\n' + '21/12/2026,' + 'x'.repeat(201) + ',-1.00\n';
  const data = saved(preview(text));
  const message = code => runtime.ctx.errorMessage_(code);
  assert.deepEqual(data.rows.map(row => [row.status, row.reason]).slice(0, 4), [['invalid', message('before_tracking')], ['invalid', message('occurred_at_invalid')],
    ['invalid', message('date_out_of_range')], ['new', '']]);
  assert.equal(data.rows[4].status, 'invalid');
  assert.match(data.rows[4].reason, /200 characters/);
  assert.equal(data.rows[4].description.length, 201);   // shown cut short
  // Frozen history, as a sync leaves it.
  runtime.ctx.currentCutoff_ = () => '2026-12-01';
  const frozen = saved(preview('Date,Description,Amount\n30/11/2026,Before,-1.00\n01/12/2026,After,-1.00\n'));
  assert.deepEqual(frozen.rows.map(row => row.status), ['invalid', 'new']);
  assert.match(frozen.rows[0].reason, /^History before .* is frozen/);
  runtime.ctx.currentCutoff_ = () => '';
  // A closed account, an unknown one and none at all.
  saved(post({ action: 'close_account', id: ids.savings, updated_at: objects(runtime, 'accounts').find(row => row.id === ids.savings).updated_at }));
  for (const id of [ids.savings, 'nobody', '']) refused(runtime, preview(SIGNED, { account_id: id }), mark(runtime), 'import_account_invalid');
});

test('suggestions: the payee a description names and the category it was last used for; none when nothing is known', () => {
  const { spend, preview } = setup();
  spend({ payee_name: 'Tesco', subcategory_key: 'eating-out', occurred_at: '2026-11-01T10:00' });
  spend({ payee_name: 'Tesco', subcategory_key: 'groceries', occurred_at: '2026-11-20T10:00' });
  spend({ payee_name: 'Acme Ltd', subcategory_key: 'rent', occurred_at: '2026-11-21T10:00' });   // only ever paid: no category for money coming in
  spend({ subcategory_key: 'coffee-snacks', description: 'corner  COFFEE', occurred_at: '2026-11-22T10:00' });
  const data = saved(preview(SIGNED));
  assert.deepEqual(data.rows.map(row => [row.payee_name, row.subcategory_key, row.selected, row.tick_with_category]), [
    ['Tesco', 'groceries', true, false],       // the payee's name is in the description; its latest category
    ['', 'coffee-snacks', true, false],        // the same description was recorded before
    ['Acme Ltd', '', false, true],             // known payee, but rent is not a category for money in
  ]);
  assert.equal(data.summary, '3 rows in this file for Monzo: 2 ready to import, 1 needs a category.');
  assert.deepEqual(data.payees, ['Acme Ltd', 'Tesco']);
  // The lists a row chooses from are the server's, by direction; a transfer names the accounts its other side may be.
  assert.ok(data.categories.out.some(entry => entry.value === 'groceries' && entry.payee === true && entry.other === null && entry.group === 'Spending \u00b7 Food'));
  assert.equal(data.categories.in.some(entry => entry.value === 'groceries'), false);
  const move = data.categories.out.find(entry => entry.value === 'move-money');
  assert.deepEqual([move.payee, move.other.side, move.other.accounts.map(account => account.label)], [false, 'to', ['Pot']]);   // not HDFC: another currency
  assert.deepEqual(data.categories.out.find(entry => entry.value === 'debt-repayment').other.accounts.map(account => account.label), ['Barclaycard']);
});

test('commit_import writes the chosen rows in one write, with their payees, splits, import reference and the import\u2019s id, and says what it did', () => {
  const { runtime, ids, spend, preview, choose, commit } = setup();
  spend({ payee_name: 'Tesco', occurred_at: '2026-11-20T10:00' });
  const data = saved(preview(SIGNED));
  const rows = choose(data, row => (row.n === 1 ? { selected: true, subcategory_key: 'coffee-snacks', payee_name: 'Corner Coffee' } : row.n === 2 ? { selected: true, subcategory_key: 'monthly-pay', payee_name: ' corner  coffee ' } : {}));
  const sheet = runtime.ctx.transactionsSheet_();
  const splits = runtime.ctx.splitsSheet_();
  const version = runtime.ctx.dataVersion_();
  const [writes, splitWrites, had] = [sheet.writes, splits.writes, sheet.rows.length];
  runtime.logs.length = 0;
  const done = saved(commit(SIGNED, data, rows));
  assert.equal(done.message, 'Imported 3 transactions into Monzo. 1 new payee added. Monzo is now \u00a33,374.50.');
  assert.deepEqual([done.imported, done.payees_added, done.left_out], [3, 1, { duplicate: 0, uncategorised: 0, invalid: 0, unticked: 0 }]);
  assert.deepEqual([sheet.writes - writes, splits.writes - splitWrites, sheet.rows.length - had], [1, 1, 3]);
  assert.equal(runtime.ctx.dataVersion_(), version + 1);
  const made = objects(runtime, 'transactions').slice(-3);
  const payees = Object.fromEntries(objects(runtime, 'payees').map(row => [row.name, row.id]));
  assert.deepEqual(Object.keys(payees), ['Tesco', 'Corner Coffee']);   // typed twice in different letters: one payee
  assert.deepEqual(made.map(row => [row.occurred_at, row.timezone, row.subcategory_key, row.from_account_id, row.from_amount, row.to_account_id, row.to_amount, row.payee_id, row.description, row.request_id]), [
    ['2026-12-01T00:00:00', 'Europe/London', 'groceries', ids.bank, 12.5, '', '', payees.Tesco, 'TESCO STORES 3297', ID],
    ['2026-12-02T00:00:00', 'Europe/London', 'coffee-snacks', ids.bank, 3, '', '', payees['Corner Coffee'], 'Corner Coffee', ID],
    ['2026-12-13T00:00:00', 'Europe/London', 'monthly-pay', '', '', ids.bank, 2400, payees['Corner Coffee'], 'ACME LTD SALARY', ID],
  ]);
  for (const row of made) assert.match(row.import_ref, /^imp_[0-9a-f]{32}$/);
  assert.equal(new Set(made.map(row => row.import_ref)).size, 3);
  assert.equal(new Set(made.map(row => row.id)).size, 3);
  assert.deepEqual(made.map(row => Date.parse(row.created_at) - Date.parse(made[0].created_at)), [0, 1, 2]);   // the file's order
  // Spending is split as the Add form would split it: to you, whole. Income has none.
  assert.deepEqual(objects(runtime, 'transaction_beneficiaries').slice(-2).map(row => [row.transaction_id, row.share_percent]), [[made[0].id, 100], [made[1].id, 100]]);
  // The list shows them, and only counts reach the log.
  const list = saved(runtime.get({ action: 'view_transactions', month: '2026-12' }));
  assert.equal(list.count, 3);
  assert.deepEqual(runtime.logs.filter(line => line.startsWith('commitImport_')), ['commitImport_: imported=3 duplicate=0 uncategorised=0 invalid=0 unticked=0 payees_added=1']);
  assert.equal(runtime.logs.some(line => /tesco|coffee|acme|12\.5|2400|2,400/i.test(line)), false);
});

test('importing the same file again adds nothing, however often, and whoever asks', () => {
  const { runtime, preview, choose, commit, bring } = setup();
  assert.equal(bring(SIGNED).imported, 3);
  const before = mark(runtime);
  const again = saved(preview(SIGNED));
  assert.deepEqual(again.rows.map(row => [row.status, row.status_text, row.reason, row.selected, row.can_select]), Array(3).fill(['duplicate', 'Duplicate', 'This row was imported before.', false, false]));
  assert.equal(again.summary, '3 rows in this file for Monzo: 3 already recorded.');
  // Even if the browser insists, with a new id: nothing is written, and the server says why.
  const forced = commit(SIGNED, again, choose(again, () => ({ selected: true, subcategory_key: 'groceries' })), { request_id: OTHER });
  assert.deepEqual([saved(forced).imported, saved(forced).message], [0, 'Imported 0 transactions into Monzo. 3 duplicates were left out.']);
  assert.equal(snapshot(runtime), before.sheets);
  // A longer statement that overlaps the first: only what is new comes in.
  const longer = SIGNED + '14/12/2026,Bakery,-2.50,3382.00\n';
  const more = saved(preview(longer));
  assert.deepEqual(more.rows.map(row => row.status), ['duplicate', 'duplicate', 'duplicate', 'new']);
  const done = saved(commit(longer, more, choose(more, row => (row.status === 'new' ? { selected: true, subcategory_key: 'groceries' } : {})), { request_id: '11111111-2222-4333-8444-555555555555' }));
  assert.equal(done.message, 'Imported 1 transaction into Monzo. 3 duplicates were left out. Monzo is now \u00a33,382.00.');
  assert.equal(objects(runtime, 'transactions').length, 4);
});

test('two identical lines on one day both come in, and a second import still adds neither', () => {
  const { runtime, preview, bring } = setup();
  const text = 'Date,Description,Amount\n02/12/2026,Corner Coffee,-3.00\n02/12/2026,Corner Coffee,-3.00\n02/12/2026,Corner Coffee,-3.50\n';
  const first = saved(preview(text));
  assert.deepEqual(first.rows.map(row => [row.status, row.group_count]), [['new', 3], ['new', 3], ['new', 3]]);
  assert.equal(bring(text, 'coffee-snacks').imported, 3);
  const refs = objects(runtime, 'transactions').map(row => row.import_ref);
  assert.equal(new Set(refs).size, 3);
  assert.deepEqual(saved(preview(text)).rows.map(row => row.status), ['duplicate', 'duplicate', 'duplicate']);
  // The same lines on another account are another statement.
  assert.deepEqual(saved(preview(text, { account_id: objects(runtime, 'accounts').find(row => row.name === 'Barclaycard').id })).rows.map(row => row.status), ['new', 'new', 'new']);
});

test('a transaction recorded by hand makes one matching line a duplicate, not every one; the user may still tick it', () => {
  const { runtime, spend, preview, choose, commit } = setup();
  spend({ subcategory_key: 'coffee-snacks', from_amount: '3', occurred_at: '2026-12-02T08:10' });
  const text = 'Date,Description,Amount\n02/12/2026,Corner Coffee,-3.00\n02/12/2026,Corner Coffee,-3.00\n02/12/2026,Refund,3.00\n';
  const data = saved(preview(text));
  assert.deepEqual(data.rows.map(row => [row.status, row.selected, row.can_select]), [['duplicate', false, true], ['new', false, true], ['new', false, true]]);   // money in for the same amount is not the purchase
  assert.equal(data.rows[0].reason, 'A transaction on this account with the same date and amount is already recorded.');
  // Left unticked it is counted as a duplicate; ticked, it comes in.
  const done = saved(commit(text, data, choose(data, row => ({ selected: true, subcategory_key: row.direction === 'out' ? 'coffee-snacks' : 'other-income' }))));
  assert.equal(done.imported, 3);
  assert.equal(objects(runtime, 'transactions').length, 4);
});

test('a row imported before and deleted since is shown as such and stays unticked; ticking it brings it back', () => {
  const { runtime, post, preview, choose, commit, bring } = setup();
  const text = 'Date,Description,Amount\n02/12/2026,Corner Coffee,-3.00\n';
  bring(text, 'coffee-snacks');
  const row = objects(runtime, 'transactions')[0];
  saved(post({ action: 'delete_transaction', id: row.id, expected_updated_at: row.updated_at }));
  const data = saved(preview(text));
  assert.deepEqual(data.rows.map(entry => [entry.status, entry.reason, entry.selected, entry.can_select]), [['duplicate', 'This row was imported before and deleted since. Tick it to bring it back.', false, true]]);
  assert.equal(saved(commit(text, data, choose(data, () => ({ selected: true, subcategory_key: 'coffee-snacks' })), { request_id: OTHER })).imported, 1);
  assert.equal(objects(runtime, 'transactions').filter(entry => entry.deleted_at === '').length, 1);
});

test('rows without a category are left out and counted, and a later import of the same file brings them in', () => {
  const { runtime, preview, choose, commit } = setup();
  const data = saved(preview(SIGNED));
  const done = saved(commit(SIGNED, data, choose(data, row => (row.n === 0 ? { selected: true, subcategory_key: 'groceries' } : row.n === 1 ? { selected: true } : {}))));
  assert.equal(done.message, 'Imported 1 transaction into Monzo. 2 without a category were left out. Monzo is now \u00a3987.50.');
  const next = saved(preview(SIGNED));
  assert.deepEqual(next.rows.map(row => row.status), ['duplicate', 'new', 'new']);
  const rest = saved(commit(SIGNED, next, choose(next, row => (row.status === 'new' ? { selected: true, subcategory_key: row.direction === 'out' ? 'coffee-snacks' : 'monthly-pay' } : {})), { request_id: OTHER }));
  assert.equal(rest.message, 'Imported 2 transactions into Monzo. 1 duplicate was left out. Monzo is now \u00a33,384.50.');
  assert.equal(objects(runtime, 'transactions').length, 3);
  // Unticked on purpose, with a category, is said differently.
  const text = 'Date,Description,Amount\n15/12/2026,One,-1.00\n15/12/2026,Two,-2.00\n15/12/2026,Bad,\n';
  const third = saved(preview(text));
  const some = saved(commit(text, third, choose(third, row => ({ selected: row.n === 0, subcategory_key: row.can_select ? 'groceries' : '' })), { request_id: '11111111-2222-4333-8444-555555555555' }));
  assert.equal(some.message, 'Imported 1 transaction into Monzo. 1 that could not be imported and 1 you unticked were left out. Monzo is now \u00a33,383.50.');
});

test('the same request sent twice writes once: from the cache, and from the rows when the cache has forgotten', () => {
  const { runtime, preview, choose, commit } = setup();
  const data = saved(preview(SIGNED));
  const rows = choose(data, row => ({ selected: true, subcategory_key: row.direction === 'out' ? 'groceries' : 'monthly-pay' }));
  const first = saved(commit(SIGNED, data, rows));
  const before = mark(runtime);
  const second = saved(commit(SIGNED, data, rows));
  assert.deepEqual([second.imported, second.already_saved], [3, true]);
  assert.equal(second.message, 'Already imported, so nothing was added again. ' + first.message);
  assert.equal(snapshot(runtime), before.sheets);
  for (const key of [...runtime.cache.store.keys()]) if (key.includes(ID)) runtime.cache.store.delete(key);
  const third = saved(commit(SIGNED, data, rows));
  assert.deepEqual([third.imported, third.already_saved], [3, true]);
  assert.match(third.message, /^Already imported, so nothing was added again: 3 transactions into Monzo\./);
  assert.equal(objects(runtime, 'transactions').length, 3);
  // An import needs an id of its own.
  for (const request_id of [undefined, '', 'nope']) {
    const response = commit(SIGNED + '20/12/2026,New,-1.00,1\n', data, rows, { request_id });
    assert.equal(response.ok, false);
  }
  assert.equal(objects(runtime, 'transactions').length, 3);
});

test('nothing at all is written when one chosen row cannot be saved, and the answer names the row', () => {
  const { runtime, ids, preview, choose, commit } = setup();
  const data = saved(preview(SIGNED));
  const good = row => ({ selected: true, subcategory_key: row.direction === 'out' ? 'groceries' : 'monthly-pay', payee_name: 'Brand New Payee' });
  const cases = {
    'a category that does not exist': { subcategory_key: 'nonsense' },
    'a spending category on money that came in': { subcategory_key: 'groceries' },
    'a transfer with no other account': { subcategory_key: 'transfer-in' },
    'a payee name that is too long': { payee_name: 'x'.repeat(81) },
  };
  const transferIn = data.categories.in.find(entry => entry.other !== null);
  cases['a transfer with no other account'].subcategory_key = transferIn.value;
  cases['an account the other side may not be'] = { subcategory_key: transferIn.value, other_account_id: ids.rupees };
  for (const [name, change] of Object.entries(cases)) {
    const before = mark(runtime);
    const response = refused(runtime, commit(SIGNED, data, choose(data, row => Object.assign(good(row), row.n === 2 ? change : {}))), before, 'import_row_invalid');
    assert.match(response.message, /^Row 3 \(Sun 13 Dec 2026, \+\u00a32,400\.00\): .+ Nothing was imported\.$/, name);
    assert.equal(response.data.n, 2);
    assert.equal(objects(runtime, 'payees').length, 0, name);   // not even the payee of the rows before it
  }
  // A row the file itself makes unusable, ticked by a browser that should not have.
  const text = 'Date,Description,Amount\n01/12/2026,Fine,-1.00\nsoon,Bad,-1.00\n';
  const bad = saved(preview(text));
  const response = refused(runtime, commit(text, bad, choose(bad, () => ({ selected: true, subcategory_key: 'groceries' }))), mark(runtime), 'import_row_invalid');
  assert.equal(response.message, 'Row 2: The date could not be read. Nothing was imported.');
});

test('what the browser sends is checked before anything else: the preview it came from, the shape of the choices, and that something is chosen', () => {
  const { runtime, preview, choose, commit } = setup();
  const data = saved(preview(SIGNED));
  const rows = choose(data, () => ({ selected: true, subcategory_key: 'groceries' }));
  const before = mark(runtime);
  refused(runtime, commit(SIGNED + '20/12/2026,Extra,-1.00,1\n', data, rows), before, 'import_preview_stale');
  refused(runtime, commit(SIGNED, data, rows, { mapping: { ...data.mapping, flip: true } }), before, 'import_preview_stale');
  refused(runtime, commit(SIGNED, data, rows, { preview_id: '' }), before, 'import_preview_stale');
  for (const sent of [null, 'all', [{ n: 7 }], [{ n: 0 }, { n: 0 }], [{ n: -1 }], [{ n: 0.5 }], [{ n: 0, subcategory_key: 5 }], [{ n: 0, selected: 'yes' }], [null], Array(4).fill({ n: 0 })]) {
    refused(runtime, commit(SIGNED, data, sent), before, 'import_choices_invalid');
  }
  refused(runtime, commit(SIGNED, data, []), before, 'import_nothing_chosen');
  refused(runtime, commit(SIGNED, data, choose(data, () => ({ selected: false, subcategory_key: 'groceries' }))), before, 'import_nothing_chosen');
  // The row's date, amount and description are the file's: anything else sent on a row is ignored.
  const done = saved(commit(SIGNED, data, choose(data, row => ({ selected: row.n === 0, subcategory_key: 'groceries', from_amount: '0.01', amount: '0.01', date: '2026-08-01', description: 'changed', occurred_at: '2026-08-01T00:00' }))));
  assert.equal(done.imported, 1);
  const row = objects(runtime, 'transactions')[0];
  assert.deepEqual([row.occurred_at, row.from_amount, row.description], ['2026-12-01T00:00:00', 12.5, 'TESCO STORES 3297']);
});

test('a transfer between two of the user\u2019s accounts is imported from one statement and found as a duplicate on the other', () => {
  const { runtime, ids, preview, choose, commit } = setup();
  const text = 'Date,Description,Amount\n10/12/2026,To Pot,-250.00\n';
  const data = saved(preview(text));
  const done = saved(commit(text, data, choose(data, () => ({ selected: true, subcategory_key: 'move-money', other_account_id: ids.savings, payee_name: 'Dropped' }))));
  assert.equal(done.imported, 1);
  const row = objects(runtime, 'transactions')[0];
  assert.deepEqual([row.subcategory_key, row.from_account_id, row.from_amount, row.to_account_id, row.to_amount, row.payee_id], ['move-money', ids.bank, 250, ids.savings, 250, '']);
  assert.equal(objects(runtime, 'payees').length, 0);   // a transfer has no payee
  const other = saved(preview('Date,Description,Amount\n10/12/2026,From Monzo,250.00\n', { account_id: ids.savings }));
  assert.deepEqual(other.rows.map(entry => [entry.status, entry.selected]), [['duplicate', false]]);
});

test('the limits: one megabyte of text and 500 rows, each refused with a sentence that says to split the file', () => {
  const { runtime, preview, choose, commit } = setup();
  const line = n => `0${1 + (n % 9)}/12/2026,Shop ${n},-${1 + (n % 50)}.00`;
  const file = count => 'Date,Description,Amount\n' + Array.from({ length: count }, (_, n) => line(n)).join('\n') + '\n';
  const before = mark(runtime);
  const many = refused(runtime, preview(file(501)), before, 'import_too_many_rows');
  assert.equal(many.message, 'That file has more than 500 rows. Split it into smaller files, for example one per month, and import them one at a time.');
  const large = refused(runtime, preview('Date,Description,Amount\n' + '01/12/2026,' + 'x'.repeat(1000001) + ',-1.00\n'), before, 'import_too_large');
  assert.equal(large.message, 'That file is larger than 1 MB. Split it into smaller files, for example one per month, and import them one at a time.');
  for (const text of ['', '   \n\n', 'Date,Description,Amount\n', undefined, 7, ['a']]) refused(runtime, preview(text), before, 'import_file_empty');
  refused(runtime, preview('Date,Description,Amount\n01/12/2026,"never closed,-1.00\n'), before, 'import_unreadable');
  refused(runtime, preview(Array(80).fill('x').join(',') + '\n' + Array(80).fill('1').join(',') + '\n'), before, 'import_unreadable');
  refused(runtime, commit(file(501), { mapping: {}, preview_id: 'x' }, []), before, 'import_too_many_rows');
  // Exactly 500 rows is one import, and one write.
  const text = file(500);
  const data = saved(preview(text));
  assert.equal(data.rows.length, 500);
  const sheet = runtime.ctx.transactionsSheet_();
  const writes = sheet.writes;
  const done = saved(commit(text, data, choose(data, () => ({ selected: true, subcategory_key: 'groceries' }))));
  assert.deepEqual([done.imported, sheet.writes - writes, objects(runtime, 'transactions').length], [500, 1, 500]);
  assert.equal(new Set(objects(runtime, 'transactions').map(row => row.import_ref)).size, 500);
});

test('every new failure has a sentence of its own, and the import module logs counts only', () => {
  const { runtime } = setup();
  const codes = ['import_account_invalid', 'import_account_no_statement', 'import_file_empty', 'import_too_large', 'import_too_many_rows', 'import_unreadable', 'import_mapping_invalid', 'import_preview_stale',
    'import_choices_invalid', 'import_nothing_chosen', 'import_row_invalid', 'import_not_text'];
  const fallback = runtime.ctx.errorMessage_('no_such_code_at_all');
  for (const code of codes) assert.notEqual(runtime.ctx.errorMessage_(code), fallback, code);
  const source = ['import-core.gs', 'import-parse.gs', 'import-rows.gs'].map(file => fs.readFileSync(path.join(API, file), 'utf8')).join('\n');
  const used = [...source.matchAll(/error: '(import_[a-z_]+)'/g)].map(match => match[1]);
  assert.deepEqual([...new Set(used)].sort(), [...codes].sort());
  // Every log line is a function name and counts: no cell of the file can reach one.
  for (const match of source.matchAll(/console\.(log|warn|error)\(([^;]+)\);/g)) assert.equal(/description|amount_shown|date_shown|cells|\.text|payee_name|\.name/.test(match[2]), false, match[0]);
  // The sheet is reached through getOrCreateSheet's helpers only.
  assert.equal(/getSheetByName|appendRow\(|SpreadsheetApp/.test(source), false);
});

// ── Mutated files ─────────────────────────────────────────────────────────────

function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('property: no mutation of a statement makes the server throw, write on a preview, or write a row that is not a real transaction', () => {
  const { runtime, ids, preview, choose, commit } = setup();
  const rnd = random(20261223);
  const whole = below => Math.floor(rnd() * below);
  const bits = ['"', ',', '\n', '\r\n', ';', '\t', '-', '(', ')', '\u00a3', '=', '+', '@', "'", '\ufeff', '\u0000', 'DR', 'CR', '1e9', '99/99/9999', '2026-12-05', '0', ' ', '\ud83d\ude00', '<b>', '%', 'NaN', 'Infinity',
    '01/12/2026', '-5.00', 'Date', 'Amount', 'Description', 'Balance', 'Debit', 'Credit', '=HYPERLINK("x")', '1,2,3'];
  const seeds = [SIGNED, DEBIT_CREDIT, 'Date,Description,Amount\n01/12/2026,"A, B",(4.50)\n02/12/2026,C,7.25 CR\n', '2026-12-01;x;-1.00\n'];
  const mutate = text => {
    let out = text;
    for (let n = 1 + whole(4); n > 0; n--) {
      const at = whole(out.length + 1), kind = whole(5);
      if (kind === 0) out = out.slice(0, at) + bits[whole(bits.length)] + out.slice(at);
      else if (kind === 1) out = out.slice(0, at) + out.slice(at + 1 + whole(6));
      else if (kind === 2) out = out.slice(0, at) + out.slice(whole(out.length), whole(out.length) + whole(30)) + out.slice(at);
      else if (kind === 3) { const lines = out.split('\n'); lines.splice(whole(lines.length), 0, lines[whole(lines.length)]); out = lines.join('\n'); }
      else out = out.split('').reverse().slice(0, 1 + whole(out.length)).join('') + out.slice(at);
    }
    return out;
  };
  const known = new Set(['import_file_empty', 'import_unreadable', 'import_not_text', 'import_row_invalid', 'import_nothing_chosen', 'import_mapping_invalid', 'import_too_many_rows']);
  let previews = 0, imports = 0, written = 0;
  for (let round = 0; round < 400; round++) {
    const text = mutate(seeds[whole(seeds.length)]);
    const account = [ids.bank, ids.card, ids.rupees][whole(3)];
    const before = mark(runtime);
    const answer = preview(text, { account_id: account });
    assert.equal(snapshot(runtime), before.sheets, 'a preview wrote');
    if (answer.ok !== true) { assert.ok(known.has(answer.error), `${answer.error}: ${JSON.stringify(text)}`); continue; }
    previews++;
    const data = answer.data;
    for (const row of data.rows) {
      assert.ok(['new', 'duplicate', 'invalid'].includes(row.status));
      if (row.status === 'invalid') assert.ok(row.reason !== '' && !row.can_select && !row.selected, JSON.stringify(row));
      if (row.status !== 'invalid') { assert.match(row.date, /^\d{4}-\d{2}-\d{2}$/); assert.match(row.amount_text, /^[\u2212+]/); }
    }
    if (data.needs_mapping) continue;
    // Everything the server lets be ticked is ticked, half the time everything there is.
    const all = rnd() < 0.25;
    const rows = choose(data, row => ({ selected: all || row.can_select, subcategory_key: row.direction === 'out' ? 'groceries' : 'other-income', payee_name: rnd() < 0.3 ? 'Shop ' + whole(5) : '' }));
    const had = objects(runtime, 'transactions').length;
    const request_id = '00000000-0000-4000-8000-' + String(round).padStart(12, '0');
    const done = commit(text, data, rows, { account_id: account, request_id });
    if (done.ok !== true) {
      assert.ok(known.has(done.error), `${done.error}: ${JSON.stringify(text)}`);
      assert.equal(snapshot(runtime), before.sheets, 'a refused import wrote');
      continue;
    }
    imports++;
    const made = objects(runtime, 'transactions').slice(had);
    assert.equal(made.length, done.data.imported);
    written += made.length;
    for (const row of made) {
      const amount = row.from_account_id === '' ? row.to_amount : row.from_amount;
      assert.ok(typeof amount === 'number' && amount > 0 && amount <= 9999999999.99 && Math.round(amount * 100) === Number((amount * 100).toFixed(4)), JSON.stringify(row));
      assert.match(String(row.occurred_at), /^20\d\d-\d\d-\d\dT00:00:00$/);
      assert.ok(row.occurred_at >= '2026-07-24' && row.occurred_at <= '2026-12-22T23:59:59', row.occurred_at);
      assert.match(row.import_ref, /^imp_[0-9a-f]{32}$/);
      assert.equal(row.request_id, request_id);
      assert.equal(typeof row.description, 'string');
      assert.ok(row.description.length <= 200);
      assert.ok([row.from_account_id, row.to_account_id].includes(account));
    }
  }
  // No reference twice among live rows, and no formula reached a cell.
  const refs = objects(runtime, 'transactions').map(row => row.import_ref);
  assert.equal(new Set(refs).size, refs.length);
  assert.equal(runtime.sheets.reduce((sum, sheet) => sum + sheet.formulas, 0), 0);
  assert.ok(previews > 200 && imports > 30 && written > 30, `${previews} ${imports} ${written}`);
});
