// Made-up copies of the files the owner keeps (support/keep/, 0.58): what is filled in from
// 1 January 2027, before the app is in daily use. Each is imported as it is,
// the balances are the ones worked out by hand below, and what happens to a
// file that grows, is corrected or comes back from a spreadsheet is what
// the README beside the owner's own files says (they are not in the repository). Everything in the files is invented.
'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime, parseCsv } = require('./support/gas-runtime.cjs');

const KEEP = path.join(__dirname, 'support/keep');
const file = name => fs.readFileSync(path.join(KEEP, name), 'utf8');
const JANUARY = '2027-01-transactions.csv';
const ORDER = [['accounts', '1-accounts.csv', 8], ['payees', '2-payees.csv', 10], ['recurring', '3-recurring.csv', 5], ['transactions', JANUARY, 20]];

// An empty book on 3 February 2027.
function book({ now = '2027-02-03T10:00:00Z' } = {}) {
  const clock = { now: Date.parse(now) };
  const runtime = gasRuntime({ clock });
  const post = body => { clock.now += 1000; return runtime.post(body); };
  const ok = answer => { assert.equal(answer.ok, true, JSON.stringify(answer).slice(0, 400)); return answer.data; };
  ok(post({ action: 'seed_lookups' }));
  const rates = runtime.ctx.ratesSheet_();
  for (const [currency_code, rate] of [['GBP', 70], ['INR', 8000]]) runtime.ctx.appendObject_(rates, runtime.ctx.stampCreate_({ rate_on: '2027-01-01', currency_code, rate, source: 'script' }));
  runtime.ctx.bumpDataVersion_();
  const preview = (type, text) => ok(post({ action: 'preview_import_file', type, text }));
  const put = (type, text) => {
    const seen = preview(type, text);
    return { seen, statuses: seen.rows.reduce((all, row) => ({ ...all, [row.status]: (all[row.status] ?? 0) + 1 }), {}),
      done: ok(post({ action: 'commit_import_file', type, text, preview_id: seen.preview_id, request_id: crypto.randomUUID() })) };
  };
  const all = () => { for (const [type, name, count] of ORDER) assert.equal(put(type, file(name)).done.imported, count, name); };
  const live = name => { const [head, ...rows] = runtime.sheets.find(sheet => sheet.name === name).rows; return rows.map(row => Object.fromEntries(head.map((h, i) => [h, row[i]]))).filter(row => row.deleted_at === ''); };
  const balances = () => { runtime.ctx.newExecution_('read'); return Object.fromEntries(runtime.ctx.liveRows_(runtime.ctx.readAccounts_()).map(row => [row.name, runtime.ctx.balanceOf_(row)])); };
  return { runtime, post, ok, preview, put, all, live, balances };
}

// By hand, from the two files: the opening balance, then each row of January in order.
const BY_HAND = {
  'Main Current': 2500 - 1000 - 48.35 - 200 - 250 - 120 - 300 - 400 - 50 - 100 + 2400,
  'Savings Pot': 5000 + 200 + 12.5,
  Wallet: 60 - 3.2 - 3.2 + 50,
  'Stocks ISA': 3000 + 100,
  'Sample Credit Card': -850 - 26.5 - 60 + 20 - 17.64 + 400,
  'Sample Loan': -6000 + 250 - 39.5,
  'Rupee Savings': 40000 + 34200 - 1850 - 5000,
  'Rupee Credit Card': -15000 + 5000,
};
const round = figures => Object.fromEntries(Object.entries(figures).map(([name, value]) => [name, Math.round(value * 100) / 100]));

test('the four files go in, in order, with nothing refused, and every balance is the one worked out by hand', () => {
  const b = book();
  for (const [type, name, count] of ORDER) {
    const seen = b.preview(type, file(name));
    assert.deepEqual([seen.rows.length, seen.rows.filter(row => row.reason !== '')], [count, []], name);
    assert.equal(b.put(type, file(name)).done.imported, count, name);
  }
  assert.deepEqual(b.balances(), round(BY_HAND));
  // January's own figures: the refund is income, moving money and paying debt off are neither.
  const home = b.ok(b.runtime.get({ action: 'view_home', month: '2027-01' }));
  assert.match(JSON.stringify(home), /\u00a32,43[23]\b/, 'income: 2,400.00 + 20.00 + 12.50, said in whole pounds');
  assert.equal(b.live('payees').length, 10, 'every payee named in January is in the payees file');
});

test('a file that is added to and imported again adds only its new rows, and two identical coffees are two', () => {
  const b = book();
  b.all();
  assert.equal(b.live('transactions').filter(row => row.description === 'Coffee').length, 2);
  const again = b.preview('transactions', file(JANUARY));
  assert.equal(again.rows.every(row => row.status === 'exists'), true);
  const more = file(JANUARY) + 'T2701-021,2027-01-31,Wallet,Spending,Food,Coffee & snacks,Sample Cafe,Coffee,-3.20,,,\n';
  assert.equal(b.put('transactions', more).done.imported, 1);
  assert.equal(b.live('transactions').length, 21);
});

test('a row corrected in the file updates its transaction; every row has a Ref of its own, the month in front', () => {
  const b = book();
  b.all();
  const refs = file(JANUARY).trim().split('\n').slice(1).map(line => line.split(',')[0]);
  assert.deepEqual(refs, refs.map((ref, i) => 'T2701-' + String(i + 1).padStart(3, '0')));
  const text = file(JANUARY).replace('Weekly shop,-48.35', 'Weekly shop,-84.35').replace('Food,Eating out', 'Food,Takeaway & delivery');
  const done = b.put('transactions', text);
  assert.deepEqual([done.statuses, done.done.updated, b.live('transactions').length], [{ update: 2, exists: 18 }, 2, 20]);
  assert.equal(b.balances()['Main Current'], Math.round((BY_HAND['Main Current'] - 36) * 100) / 100);
  // January's file copied for February with its Refs left in: nothing of January is touched.
  const copied = b.preview('transactions', file(JANUARY).replace(/2027-01-0(\d)/g, '2027-02-0$1').split('\n').slice(0, 4).join('\n') + '\n');
  assert.equal(copied.rows.every(row => row.status === 'refused' && /already belongs to/.test(row.reason)), true);
});

test('a file saved again by a spreadsheet is the same file: day first dates, a mark at its start, Windows line ends, commas in thousands, empty rows', () => {
  const b = book();
  b.all();
  const saved = '\ufeff' + file(JANUARY).replace(/2027-(\d\d)-(\d\d)/g, '$2/$1/2027').replace('-1000.00', '"-1,000.00"').replace('34200.00', '"34,200.00"').replace(/-200\.00/, '-200') .replace(/\n/g, '\r\n') + ',,,,,,,,,,,\r\n,,,,,,,,,,,\r\n';
  const seen = b.preview('transactions', saved);
  assert.deepEqual([seen.rows.length, seen.rows.filter(row => row.status !== 'exists')], [20, []]);
});

test('January is refused while it is still December, and the blank file has the same columns with no row', () => {
  const b = book({ now: '2026-12-29T10:00:00Z' });
  assert.equal(b.preview('accounts', file('1-accounts.csv')).rows.every(row => row.status === 'refused'), true);
  assert.equal(file('blank-transactions.csv'), file(JANUARY).split('\n')[0] + '\n');
});

test('names-to-use.csv holds every category, type, currency and person the lists hold, and no other', () => {
  const b = book();
  const rows = b.runtime.ctx.Utilities.parseCsv(file('names-to-use.csv')).slice(1);
  const listed = column => rows.filter(row => row[0] === column).map(row => row[3]);
  const column = (tab, name) => b.live(tab).map(row => row[name]);
  assert.deepEqual(rows.filter(row => row[0] === 'Category').map(row => row.slice(1, 4)), b.runtime.ctx.readLookup_('categories').map(row => [row.kind_value, row.category_value, row.subcategory_value]));
  assert.deepEqual(listed('Account type'), column('account_types', 'subtype_value'));
  assert.deepEqual(listed('Currency'), ['GBP', 'INR']);
  assert.deepEqual(listed('For'), column('beneficiaries', 'beneficiary_value'));
  const help = b.ok(b.runtime.get({ action: 'view_import' })).types.flatMap(type => (type.columns ?? []).map(one => one.help)).join(' ');
  for (const [name, count] of [['Frequency', 4], ['Payee type', 9], ['Payee channel', 2], ['Rate type', 2], ['Weekday', 7]]) {
    assert.equal(listed(name).length, count, name);
    for (const value of listed(name)) assert.ok(help.includes(value), value);
  }
});

// The file of a month that is exported takes the place of the one that was filled in (1.18).
test('the month exported has the name, the columns, the Refs and the order of its own file, and imported again it changes nothing', () => {
  const b = book();
  b.all();
  // One from the app, which gave it a Ref of its own (1.19), whose words start as a formula does.
  const bank = b.live('accounts').find(row => row.name === 'Main Current').id;
  b.ok(b.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: bank, from_amount: '4.10', occurred_at: '2027-01-30T17:00', description: '-20% shelf', payee_name: 'Corner Grocer' }));
  const exported = b.ok(b.runtime.get({ action: 'export_transactions', scope: 'list', month: '2027-01' }));
  assert.equal(exported.filename, '0-' + JANUARY);
  const lines = text => text.replace(/^\ufeff/, '').trim().split(/\r?\n/);
  assert.equal(lines(exported.text)[0], lines(file(JANUARY))[0] + ',Project');
  const refs = text => lines(text).slice(1).map(line => line.split(',')[0]).filter(ref => ref !== '');
  assert.deepEqual(refs(exported.text).slice().sort(), ['A2701-001', ...refs(file(JANUARY))].sort());
  // Cell for cell, what each row says of the other account is what its own file says: an amount only between two currencies.
  const other = text => { const [head, ...rows] = parseCsv(text.replace(/^\ufeff/, '')); const at = name => head.indexOf(name); return rows.filter(row => /^T/.test(row[0])).map(row => [row[at('Ref')], row[at('Other account')], row[at('Other amount')] === '' ? '' : Number(row[at('Other amount')])].join(' | ')).sort(); };
  assert.deepEqual(other(exported.text), other(file(JANUARY)));
  const days = lines(exported.text).slice(1).map(line => line.split(',')[1]);
  assert.deepEqual(days, days.slice().sort());
  const again = b.preview('transactions', exported.text);
  assert.deepEqual(again.rows.filter(row => row.status !== 'exists').map(row => [row.line, row.status, row.reason]), []);
  assert.equal(again.rows.length, 21);
});
