// Version 0.32, server side: export_transactions. The file is what the list
// on Transactions is showing (the same month, the same filter, the same rows)
// or every month in the sheet. The server decides the columns, the quoting,
// the file's name and every sentence. Everything here is invented.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { API, gasRuntime, parseCsv } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');
const BOM = '\uFEFF';
// The columns of the file that is imported (1.18), then the five only the file of everything has.
const COLUMNS = ['Ref', 'Date', 'Account', 'Type', 'Category group', 'Category', 'Payee', 'Description', 'Amount', 'For', 'Other account', 'Other amount', 'Project'];
const MORE = ['Currency', 'Amount in display currency', 'Display currency', 'Other currency', 'Id'];
const SECRET = 'stand-in-job-secret-0123456789abcdef';

const saved = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
const objects = (runtime, name) => {
  const [headers, ...rows] = runtime.sheets.find(entry => entry.name === name).rows;
  return rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]])));
};
const snapshot = runtime => JSON.stringify(runtime.sheets.map(sheet => [sheet.name, sheet.rows]));

// The file as a spreadsheet reads it: the mark taken off, then rows of cells,
// each row as { column: cell }.
function table(text) {
  assert.equal(text.startsWith(BOM), true);
  const [headers, ...rows] = parseCsv(text.slice(1));
  return { headers, rows: rows.map(row => { assert.equal(row.length, headers.length); return Object.fromEntries(headers.map((h, i) => [h, row[i]])); }) };
}

// The ids of a file's rows: the file of a month does not hold them, so each row is found in the file of everything.
const keyOf = row => [row.Date, row.Account, row.Amount, row.Description].join('|');
function idsOf(w, text) {
  const all = table(saved(w.get({ scope: 'all' })).text).rows;
  assert.equal(new Set(all.map(keyOf)).size, all.length);
  return table(text).rows.map(row => all.find(one => keyOf(one) === keyOf(row)).Id);
}

// Two currencies with a rate on two days, three accounts, and a few
// transactions in November and December.
function world() {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock, properties: { LEDGER_JOB_SECRET: SECRET } });
  const post = body => { clock.now += 1000; return runtime.post(body); };
  saved(post({ action: 'seed_lookups' }));
  const rates = runtime.ctx.ratesSheet_();
  // Units of each currency for one of the base: on the 1st a pound is 100 rupees, on the 10th it is 110.
  [['2026-11-01', 'GBP', 0.8], ['2026-11-01', 'INR', 80], ['2026-12-10', 'GBP', 0.8], ['2026-12-10', 'INR', 88]].forEach(([rate_on, currency_code, rate]) => {
    clock.now += 1000;
    runtime.ctx.appendObject_(rates, runtime.ctx.stampCreate_({ rate_on, currency_code, rate, source: 'script' }));
  });
  runtime.ctx.bumpDataVersion_();
  const account = fields => saved(post({ action: 'create_account', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100',
    tracking_from: '2026-07-24', opening_balance: '0', ...fields })).id;
  const ids = { bank: account({ name: 'Monzo', opening_balance: '1000' }), rupees: account({ name: 'HDFC, Mumbai', currency_code: 'INR', opening_balance: '50000' }),
    card: account({ name: 'Barclaycard', subtype_key: 'credit-card' }) };
  const add = fields => saved(post({ action: 'create_transaction', ...fields })).id;
  const tx = {
    groceries: add({ subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '42.50', occurred_at: '2026-12-10T12:00', payee_name: 'Tesco', description: 'weekly shop', beneficiaries: ['rohit', 'reena'] }),
    pay: add({ subcategory_key: 'monthly-pay', to_account_id: ids.bank, to_amount: '3000', occurred_at: '2026-12-01T09:00', payee_name: 'Acme Works' }),
    card: add({ subcategory_key: 'debt-repayment', from_account_id: ids.bank, from_amount: '100', to_account_id: ids.card, to_amount: '100', occurred_at: '2026-12-05T10:00' }),
    rupeesEarly: add({ subcategory_key: 'eating-out', from_account_id: ids.rupees, from_amount: '1100', occurred_at: '2026-12-02T20:00', payee_name: 'Dosa Corner' }),
    rupeesLate: add({ subcategory_key: 'eating-out', from_account_id: ids.rupees, from_amount: '1100', occurred_at: '2026-12-12T20:00', payee_name: 'Dosa Corner' }),
    november: add({ subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '9.99', occurred_at: '2026-11-20T18:30', payee_name: 'Tesco' }),
  };
  const get = params => runtime.get({ action: 'export_transactions', ...params });
  const list = params => saved(runtime.get({ action: 'view_transactions', ...params }));
  return { runtime, clock, post, ids, tx, add, get, list };
}

test('the file: the mark, CRLF after every line, the fixed columns, and one row per transaction, oldest first', () => {
  const w = world();
  const data = saved(w.get({ month: '2026-12' }));
  assert.equal(data.text.charCodeAt(0), 0xFEFF);
  assert.equal(data.text.slice(1).split('\r\n')[0], COLUMNS.join(','));
  assert.equal(data.text.endsWith('\r\n'), true);
  // No line ends without its carriage return.
  assert.equal(/[^\r]\n/.test(data.text), false);
  const t = table(data.text);
  assert.deepEqual(t.headers, COLUMNS);
  assert.deepEqual([data.count, t.rows.length], [5, 5]);
  assert.deepEqual([data.filename, data.mime], ['0-2026-12-transactions.csv', 'text/csv;charset=utf-8']);
  assert.equal(data.message, 'Exported 5 transactions from December 2026.');
  // The same rows as the list, which has the newest first.
  const shown = w.list({ month: '2026-12' }).days.flatMap(day => day.rows).map(row => row.id);
  assert.deepEqual(idsOf(w, data.text), shown.reverse());
  assert.deepEqual(t.rows.map(row => row.Date), ['2026-12-01', '2026-12-02', '2026-12-05', '2026-12-10', '2026-12-12']);
  assert.deepEqual(table(saved(w.get({ scope: 'all' })).text).headers, [...COLUMNS, ...MORE]);
});

test('each column: signed plain amounts, the account\u2019s currency, the display amount at that day\u2019s rate, who it was for, and the other side of a transfer', () => {
  const w = world();
  const rows = Object.fromEntries(table(saved(w.get({ scope: 'all' })).text).rows.map(row => [row.Id, row]));
  assert.deepEqual(rows[w.tx.groceries], {
    Ref: 'A2612-001', Date: '2026-12-10', Account: 'Monzo', Type: 'Spending', 'Category group': 'Food', Category: 'Groceries', Payee: 'Tesco', Description: 'weekly shop',
    Amount: '-42.50', Currency: 'GBP', 'Amount in display currency': '-42.50', 'Display currency': 'GBP', For: 'Rohit 50%, Reena 50%', Project: '',
    'Other account': '', 'Other amount': '', 'Other currency': '', Id: w.tx.groceries,
  });
  const pay = rows[w.tx.pay];
  assert.deepEqual([pay.Account, pay.Type, pay.Amount, pay.Currency, pay['Amount in display currency'], pay.Payee], ['Monzo', 'Income', '3000.00', 'GBP', '3000.00', 'Acme Works']);
  // A transfer is one row: the account the money left, the amount negative, and where it went.
  const card = rows[w.tx.card];
  assert.deepEqual([card.Account, card.Amount, card['Other account'], card['Other amount'], card['Other currency']], ['Monzo', '-100.00', 'Barclaycard', '100.00', 'GBP']);
  // Rupees are worth what they were that day: 1,100 at 100 to the pound, then at 110.
  const early = rows[w.tx.rupeesEarly], late = rows[w.tx.rupeesLate];
  assert.deepEqual([early.Account, early.Amount, early.Currency, early['Amount in display currency'], early['Display currency']], ['HDFC, Mumbai', '-1100.00', 'INR', '-11.00', 'GBP']);
  assert.deepEqual([late.Amount, late['Amount in display currency']], ['-1100.00', '-10.00']);
  // Worked out again without the app: amount × the display currency's rate ÷ its own, of the latest day both have.
  assert.equal(Number(early['Amount in display currency']), Math.round(-1100 * 0.8 / 80 * 100) / 100);
  assert.equal(Number(late['Amount in display currency']), Math.round(-1100 * 0.8 / 88 * 100) / 100);
  // An amount is never given thousands separators, a currency sign or quotes.
  const text = saved(w.get({ scope: 'all' })).text;
  assert.ok(text.includes(',3000.00,Rohit,,,,GBP,3000.00,GBP,') || text.includes(',3000.00,,,,,GBP,3000.00,GBP,'));
  assert.equal(/[\u00a3\u20b9$]/.test(text), false);
});

test('the display currency is the setting\u2019s, and a day with no rate leaves that cell empty and the sentence says so', () => {
  const w = world();
  saved(w.post({ action: 'update_setting', key: 'display_currency', value: 'INR' }));
  const rows = Object.fromEntries(table(saved(w.get({ scope: 'all' })).text).rows.map(row => [row.Id, row]));
  assert.deepEqual([rows[w.tx.groceries].Amount, rows[w.tx.groceries]['Amount in display currency'], rows[w.tx.groceries]['Display currency']], ['-42.50', '-4675.00', 'INR']);
  assert.deepEqual([rows[w.tx.rupeesLate]['Amount in display currency']], ['-1100.00']);
  // Before the first rate there is nothing to convert with.
  saved(w.post({ action: 'update_setting', key: 'display_currency', value: 'GBP' }));
  w.add({ subcategory_key: 'eating-out', from_account_id: w.ids.rupees, from_amount: '500', occurred_at: '2026-10-05T20:00' });
  const data = saved(w.get({ scope: 'all' }));
  const row = table(data.text).rows.find(one => one.Date === '2026-10-05');
  assert.deepEqual([row.Amount, row.Currency, row['Amount in display currency'], row['Display currency']], ['-500.00', 'INR', '', 'GBP']);
  assert.equal(data.message, 'Exported 7 transactions: everything in the sheet, October 2026 to December 2026. 1 of them has no exchange rate on that date, so the amount in GBP is left empty there.');
  // The file of a month has no such column, so nothing is said of it.
  assert.equal(saved(w.get({ month: '2026-10' })).message, 'Exported 1 transaction from October 2026.');
});

test('quoting: a comma, a quote and a line break are quoted as RFC 4180 says, and read back exactly', () => {
  const w = world();
  const nasty = 'He said "two, please"\r\nthen left';
  const id = w.add({ subcategory_key: 'groceries', from_account_id: w.ids.rupees, from_amount: '5', occurred_at: '2026-12-15T10:00', payee_name: 'Smith, Jones & "Co"', description: nasty });
  const data = saved(w.get({ month: '2026-12', q: 'Smith' }));
  assert.ok(data.text.includes('"HDFC, Mumbai"'));
  assert.ok(data.text.includes('"Smith, Jones & ""Co"""'));
  assert.ok(data.text.includes('"He said ""two, please""\r\nthen left"'));
  const [row] = table(data.text).rows;
  assert.deepEqual([idsOf(w, data.text)[0], row.Account, row.Payee, row.Description], [id, 'HDFC, Mumbai', 'Smith, Jones & "Co"', nasty]);
  // Plain text is not quoted.
  assert.ok(saved(w.get({ month: '2026-12', q: 'weekly' })).text.includes(',Tesco,weekly shop,-42.50,'));
  // The cell writer on its own.
  const cell = w.runtime.ctx.exportText_;
  assert.deepEqual(['plain', 'a,b', 'a"b', 'a\nb', ' padded ', ''].map(cell), ['plain', '"a,b"', '"a""b"', '"a\nb"', '" padded "', '']);
});

test('formula injection: text that starts with = + - @, a tab or a carriage return is given an apostrophe; an amount never is', () => {
  const w = world();
  const cell = w.runtime.ctx.exportText_;
  assert.deepEqual(['=SUM(A1:A9)', '+44 20 7946 0000', '-1+1', '@cmd', '\tx', '\rx'].map(cell), ["'=SUM(A1:A9)", "'+44 20 7946 0000", "'-1+1", "'@cmd", "'\tx", "\"'\rx\""]);
  // Only at the start, and an apostrophe of the text's own is left alone.
  assert.deepEqual(['a=b', 'x-1', "'quoted", 'user@example.test'].map(cell), ['a=b', 'x-1', "'quoted", 'user@example.test']);
  // Both rules together: the apostrophe first, then the quotes.
  assert.equal(cell('=HYPERLINK("https://example.test","x")'), '"\'=HYPERLINK(""https://example.test"",""x"")"');
  // In a file: a payee and a description that are formulas, on a row whose amount is negative.
  const id = w.add({ subcategory_key: 'groceries', from_account_id: w.ids.bank, from_amount: '7.25', occurred_at: '2026-12-16T10:00', payee_name: '=cmd|\' /C calc\'!A0', description: '@SUM(1+1)*cmd' });
  const data = saved(w.get({ scope: 'all' }));
  const row = table(data.text).rows.find(entry => entry.Id === id);
  assert.deepEqual([row.Payee, row.Description, row.Amount], ["'=cmd|' /C calc'!A0", "'@SUM(1+1)*cmd", '-7.25']);
  // No cell of the file starts with a character a spreadsheet would run, except the negative amounts.
  for (const line of table(data.text).rows) {
    for (const [column, value] of Object.entries(line)) {
      if (['Amount', 'Amount in display currency', 'Other amount'].includes(column)) { assert.match(value, /^(-?\d+\.\d\d)?$/, column); continue; }
      assert.equal(/^[=+\-@\t\r]/.test(value), false, column + ': ' + value);
    }
  }
  // The negative amount is a bare number in the text itself: no apostrophe, no quotes.
  assert.ok(data.text.includes(',-7.25,') && data.text.includes(',GBP,-7.25,GBP,'));
});

test('the export is the list: every filter and the search give the rows the list gives, and the sentence and the name say it is narrowed', () => {
  const w = world();
  const filters = [{}, { kind: 'spending' }, { kind: 'income' }, { subcategory_key: 'groceries' }, { q: 'tesco' }, { q: 'Dosa', kind: 'spending' }, { beneficiary: 'reena' }, { kind: 'nonsense' }];
  for (const filter of filters) {
    const shown = w.list({ month: '2026-12', ...filter }).days.flatMap(day => day.rows).map(row => row.id);
    const response = w.get({ month: '2026-12', ...filter });
    if (shown.length === 0) { assert.equal(response.error, 'export_nothing', JSON.stringify(filter)); continue; }
    assert.deepEqual(idsOf(w, saved(response).text), shown.reverse(), JSON.stringify(filter));
  }
  const narrowed = saved(w.get({ month: '2026-12', kind: 'spending', q: 'tesco' }));
  assert.deepEqual([narrowed.count, narrowed.filename, narrowed.message], [1, '0-2026-12-transactions-filtered.csv', 'Exported 1 transaction from December 2026, as the list is narrowed.']);
  // Another month is another file; a month that is not one is this month.
  assert.deepEqual(idsOf(w, saved(w.get({ month: '2026-11' })).text), [w.tx.november]);
  assert.equal(saved(w.get({ month: 'soon' })).filename, '0-2026-12-transactions.csv');
});

test('a deleted transaction is in no file', () => {
  const w = world();
  const row = objects(w.runtime, 'transactions').find(entry => entry.id === w.tx.groceries);
  saved(w.post({ action: 'delete_transaction', id: w.tx.groceries, expected_updated_at: w.runtime.ctx.isoText_(row.updated_at) }));
  for (const params of [{ month: '2026-12' }, { scope: 'all' }]) {
    const data = saved(w.get(params));
    assert.equal(table(data.text).rows.length > 0 && idsOf(w, data.text).includes(w.tx.groceries), false);
    assert.equal(data.text.includes('weekly shop'), false);
  }
  assert.equal(saved(w.get({ month: '2026-12' })).count, 4);
});

test('everything in the sheet: every month, whatever the list is narrowed to, and the sentence says what the sheet no longer holds', () => {
  const w = world();
  const all = saved(w.get({ scope: 'all', month: '2026-11', kind: 'income', q: 'nothing matches this' }));
  assert.deepEqual([all.count, all.filename], [6, '0-all-transactions.csv']);
  assert.equal(all.message, 'Exported 6 transactions: everything in the sheet, November 2026 to December 2026.');
  assert.deepEqual(table(all.text).rows.map(row => row.Id).sort(), Object.values(w.tx).sort());
  // After a sync has moved history out, the file is not the whole history, and says so.
  saved(w.post({ action: 'write_checkpoints', job_secret: SECRET, checkpoint_on: '2026-09-01', checkpoints: [{ account_id: w.ids.bank, balance: '1000.00' }, { account_id: w.ids.rupees, balance: '50000.00' }, { account_id: w.ids.card, balance: '0.00' }] }));
  const after = saved(w.get({ scope: 'all' }));
  assert.equal(after.message, 'Exported 6 transactions: everything in the sheet, November 2026 to December 2026. History before ' + w.runtime.ctx.cutoffLabel_('2026-09-01')
    + ' has left the sheet and is kept in Postgres: it is not in this file.');
  assert.match(w.runtime.ctx.cutoffLabel_('2026-09-01'), /Sep.* 2026/);
  const gone = w.get({ month: '2026-08' });
  assert.deepEqual([gone.ok, gone.error, gone.message], [false, 'export_nothing', 'August 2026 has left the sheet and is kept in Postgres, so it cannot be exported from here.']);
  // A month still in the sheet with nothing in it is only empty.
  assert.equal(w.get({ month: '2026-09' }).message, 'Nothing is recorded in September 2026, so there is nothing to export.');
});

test('nothing to export is a sentence, never an empty file; more than the limit is refused with the limit in the sentence', () => {
  const w = world();
  for (const [params, sentence] of [[{ month: '2026-09' }, 'Nothing is recorded in September 2026, so there is nothing to export.'],
    [{ month: '2026-12', q: 'zzz' }, 'Nothing in December 2026 matches, so there is nothing to export.']]) {
    const response = w.get(params);
    assert.deepEqual([response.ok, response.error, response.message, response.data], [false, 'export_nothing', sentence, undefined]);
  }
  const empty = gasRuntime({ clock: { now: NOON } });
  empty.post({ action: 'seed_lookups' });
  const none = empty.get({ action: 'export_transactions', scope: 'all' });
  assert.deepEqual([none.error, none.message], ['export_nothing', 'There are no transactions in the sheet yet, so there is nothing to export.']);

  // The limit is the server's. One row over it, written straight into the tab.
  const limit = 5000;
  assert.match(fs.readFileSync(path.join(API, 'export-core.gs'), 'utf8'), /const EXPORT_MAX_ROWS = 5000;/);
  const sheet = w.runtime.sheets.find(entry => entry.name === 'transactions');
  const model = sheet.rows[1], idAt = sheet.rows[0].indexOf('id'), atAt = sheet.rows[0].indexOf('occurred_at');
  const filled = n => { while (sheet.rows.length - 1 < n) { const row = model.slice(); row[idAt] = 'row-' + sheet.rows.length; row[atAt] = '2026-08-15T10:00:00'; sheet.rows.push(row); } w.runtime.ctx.bumpDataVersion_(); w.runtime.ctx.newExecution_(); };
  filled(limit);
  assert.equal(saved(w.get({ scope: 'all' })).count, limit);
  filled(limit + 1);
  const many = w.get({ scope: 'all' });
  assert.deepEqual([many.ok, many.error, many.message], [false, 'export_too_many', 'That is 5001 transactions, and one file takes at most 5000. Export one month at a time instead.']);
  // The list scope is held to the same limit, and its month alone is under it.
  assert.equal(saved(w.get({ month: '2026-12' })).count, 5);
  const month = w.get({ month: '2026-08' });
  assert.equal(month.ok, true);
});

test('the list carries the Export action with its choices; export_transactions is a signed-in GET that writes nothing and logs counts only', () => {
  const w = world();
  const actions = w.list({ month: '2026-12' }).actions;
  assert.deepEqual(actions.map(action => action.key), ['new', 'import', 'export', 'select']);   // New transaction leads since 0.39; Select joined them in 0.34
  const offer = actions[2];
  assert.deepEqual([offer.label, offer.icon, offer.export.title, offer.export.cancel_label], ['Export', 'download', 'Export to CSV', 'Cancel']);
  assert.deepEqual(offer.export.choices, [{ scope: 'list', label: 'What this list shows' }, { scope: 'all', label: 'Everything in the sheet' }]);
  assert.ok(offer.export.hint.length > 0);
  assert.equal(typeof w.runtime.ctx.getActions_().export_transactions, 'function');
  assert.equal('export_transactions' in w.runtime.ctx.postActions_(), false);

  const before = snapshot(w.runtime), version = w.runtime.ctx.dataVersion_();
  w.runtime.logs.length = 0;
  saved(w.get({ month: '2026-12' }));
  saved(w.get({ scope: 'all' }));
  w.get({ month: '2026-09' });
  assert.equal(snapshot(w.runtime), before);
  assert.equal(w.runtime.ctx.dataVersion_(), version);
  const lines = w.runtime.logs.filter(entry => entry.includes('exportTransactions_'));
  assert.equal(lines.length, 3);
  for (const line of lines) assert.match(line, /^exportTransactions_: scope=(list|all) rows=\d+( filtered=(true|false) unrated=\d+)?$/);
  assert.equal(w.runtime.logs.some(entry => /Tesco|weekly shop|Monzo|42\.50|Dosa/.test(entry)), false);

  const signedOut = gasRuntime({ clock: { now: NOON }, signedIn: false });
  const refused = signedOut.get({ action: 'export_transactions', scope: 'all' });
  assert.equal(refused.ok, false);
  assert.equal(refused.data, undefined);
  // Both refusals have a sentence of their own in the router.
  for (const code of ['export_nothing', 'export_too_many']) assert.ok(w.runtime.ctx.errorMessage_(code).length > 20 && !/[a-z]_[a-z]/.test(w.runtime.ctx.errorMessage_(code)), code);
  // The columns are written once, in export-core.gs, and the README documents the same ones.
  const readme = fs.readFileSync(path.resolve(API, '../README.md'), 'utf8');
  for (const column of [...COLUMNS, ...MORE]) assert.ok(readme.includes('| `' + column + '` |'), column);
});

// As the file is filled in (1.19): what arrived is said only when it is in another currency, and is then never lost.
test('Other amount is empty between two accounts of one currency and there between two, and the file still changes nothing', () => {
  const w = world();
  w.add({ subcategory_key: 'move-money', from_account_id: w.ids.bank, from_amount: '50', to_account_id: w.ids.rupees, to_amount: '5512.25', occurred_at: '2026-12-15T10:00' });
  const text = saved(w.get({ month: '2026-12' })).text;
  const moves = table(text).rows.filter(row => row['Other account'] !== '').map(row => [row.Account, row.Amount, row['Other account'], row['Other amount']]);
  assert.deepEqual(moves, [['Monzo', '-100.00', 'Barclaycard', ''], ['Monzo', '-50.00', 'HDFC, Mumbai', '5512.25']]);
  const again = saved(w.post({ action: 'preview_import_file', type: 'transactions', text }));
  assert.deepEqual(again.rows.filter(row => row.status !== 'exists').map(row => [row.status, row.reason]), []);
  assert.equal(again.rows.length, 6);
  const less = saved(w.post({ action: 'preview_import_file', type: 'transactions', text: text.replace('5512.25', '5400.00') }));
  assert.deepEqual(less.rows.filter(row => row.status !== 'exists').map(row => row.status), ['update'], 'and a corrected one is seen');
});
