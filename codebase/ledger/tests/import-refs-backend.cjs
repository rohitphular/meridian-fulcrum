// The Ref column of a transactions file (0.59): a row that is corrected in the
// file and imported again changes its transaction instead of adding a second.
// The rules are in api/import-refs.gs. Every name and amount is invented.
'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const ACCOUNTS = 'Name,Type,Currency,Tracking from,Opening balance\nMain,Current,GBP,2027-01-01,1000\nPot,Savings,GBP,2027-01-01,500\nCard,Credit Card,GBP,2027-01-01,-100\nRupees,Savings,INR,2027-01-01,10000\n';
const HEAD = 'Ref,Date,Account,Category,Payee,Description,Amount,For,Other account,Other amount\n';
const SHOP = 'T2701-001,2027-01-02,Main,Groceries,Corner Grocer,Weekly shop,-48.35,Reena,,\n';
const COFFEE = 'T2701-002,2027-01-03,Main,Coffee & snacks,Sample Cafe,Coffee,-3.20,,,\n';
const MOVE = 'T2701-003,2027-01-04,Main,Move money,,Into savings,-200.00,,Pot,\n';

function book({ accounts = ACCOUNTS } = {}) {
  const clock = { now: Date.parse('2027-02-10T10:00:00Z') };
  const runtime = gasRuntime({ clock });
  const post = body => { clock.now += 1000; return runtime.post(body); };
  const ok = answer => { assert.equal(answer.ok, true, JSON.stringify(answer).slice(0, 500)); return answer.data; };
  ok(post({ action: 'seed_lookups' }));
  for (const [currency_code, rate] of [['GBP', 70], ['INR', 8000]]) runtime.ctx.appendObject_(runtime.ctx.ratesSheet_(), runtime.ctx.stampCreate_({ rate_on: '2027-01-01', currency_code, rate, source: 'script' }));
  runtime.ctx.bumpDataVersion_();
  const see = (text, type = 'transactions') => ok(post({ action: 'preview_import_file', type, text }));
  const commit = (text, seen, type = 'transactions') => post({ action: 'commit_import_file', type, text, preview_id: seen.preview_id, request_id: crypto.randomUUID() });
  const put = (text, type) => ok(commit(text, see(text, type), type));
  const live = name => { runtime.ctx.newExecution_('read'); const [head, ...rows] = runtime.sheets.find(sheet => sheet.name === name).rows; return rows.map(row => Object.fromEntries(head.map((h, i) => [h, row[i]]))).filter(row => row.deleted_at === ''); };
  const tx = words => { const found = live('transactions').filter(row => row.description === words); assert.equal(found.length, 1, words + ' ' + found.length); return found[0]; };
  const split = id => live('transaction_beneficiaries').filter(row => row.transaction_id === id).map(row => row.beneficiary_key + ' ' + row.share_percent);
  const payee = id => live('payees').find(row => row.id === id)?.name ?? '';
  const balance = name => { runtime.ctx.newExecution_('read'); return runtime.ctx.balanceOf_(runtime.ctx.liveRows_(runtime.ctx.readAccounts_()).find(row => row.name === name)); };
  const account = name => live('accounts').find(row => row.name === name).id;
  // An edit in the app, of some fields only.
  const edit = (id, fields) => { runtime.ctx.newExecution_('read'); const row = runtime.ctx.findTransaction_(id); return ok(post({ action: 'update_transaction', ...runtime.ctx.rowAsBody_(row, runtime.ctx.isoText_(row.updated_at)), ...fields })); };
  put(accounts, 'accounts');
  return { runtime, post, ok, see, commit, put, live, tx, split, payee, balance, account, edit };
}
const why = seen => Object.fromEntries(seen.rows.map(row => [row.line_text, row.reason]));
const what = seen => seen.rows.slice().sort((a, b) => a.n - b.n).map(row => row.status);

test('a corrected row updates its transaction: same id, new balance, and the preview says each change', () => {
  const b = book();
  assert.equal(b.put(HEAD + SHOP + COFFEE + MOVE).message.startsWith('Imported 3 transactions.'), true);
  const was = b.tx('Weekly shop');
  assert.equal(was.import_ref, 'ref_t2701-001');
  assert.equal(b.balance('Main'), 748.45);
  const fixed = HEAD + 'T2701-001,2027-01-05,Main,Eating out,Sample Cafe,Lunch,-84.35,"Rohit 50%, Reena 50%",,\n' + COFFEE + MOVE;
  // Date, amount and description all differ here, so it would be read as a Ref used twice; one of them is kept.
  assert.match(why(b.see(fixed))[2], /^Ref \u201cT2701-001\u201d already belongs to 2 Jan 2027, Weekly shop, \u2212\u00a348\.35\. If this is another transaction/);
  const text = fixed.replace(',Lunch,', ',Weekly shop,');
  const seen = b.see(text);
  assert.deepEqual([what(seen), seen.counts, seen.commit_label, seen.can_commit], [['update', 'exists', 'exists'], { ok: 0, update: 1, exists: 2, refused: 0 }, 'Update 1 transaction', true]);
  assert.equal(why(seen)[2], 'Date: 2 Jan 2027 \u2192 5 Jan 2027. Category: Groceries \u2192 Eating out. Amount: \u2212\u00a348.35 \u2192 \u2212\u00a384.35. Payee: Corner Grocer \u2192 Sample Cafe. For: Reena \u2192 Rohit 50%, Reena 50%.');
  assert.deepEqual([seen.rows[0].status, seen.rows[0].status_text, seen.rows[0].tone], ['update', 'Update', 'warning']);
  assert.match(seen.notes.join(' '), /also where it was changed in the app/);
  const done = b.ok(b.commit(text, seen));
  assert.deepEqual([done.imported, done.updated, done.message], [0, 1, 'Updated 1 transaction. 2 already there were left out.']);
  const now = b.tx('Weekly shop');
  assert.deepEqual([now.id, now.created_at, now.updated_at > was.updated_at, now.subcategory_key, b.payee(now.payee_id)], [was.id, was.created_at, true, 'eating-out', 'Sample Cafe']);
  assert.deepEqual(b.split(now.id), ['rohit 50', 'reena 50']);
  assert.equal(b.balance('Main'), 712.45);
  assert.equal(b.live('transactions').length, 3);
  assert.deepEqual(what(b.see(text)), ['exists', 'exists', 'exists'], 'and now nothing is left to change');
});

test('an emptied Payee, For or Description empties the field; a column the file does not have leaves it alone', () => {
  const b = book();
  b.put(HEAD + SHOP);
  const id = b.tx('Weekly shop').id;
  assert.deepEqual(what(b.see('Ref,Date,Account,Category,Amount\nT2701-001,2027-01-02,Main,Groceries,-48.35\n')), ['exists']);
  assert.equal(b.put('Ref,Date,Account,Category,Amount\nT2701-001,2027-01-02,Main,Groceries,-50\n').updated, 1);
  assert.deepEqual([b.payee(b.tx('Weekly shop').payee_id), b.split(id)], ['Corner Grocer', ['reena 100']]);
  const bare = HEAD + 'T2701-001,2027-01-02,Main,Groceries,,,-50,,,\n';
  assert.equal(why(b.see(bare))[2], 'Payee: Corner Grocer \u2192 none. Description: Weekly shop \u2192 none. For: Reena \u2192 Rohit.');
  b.put(bare);
  assert.deepEqual([b.tx('').payee_id, b.split(id)], ['', ['rohit 100']]);
});

test('a row moved to another account, turned round, or into another kind moves every balance it touched', () => {
  const b = book();
  b.put(HEAD + SHOP + COFFEE + MOVE);
  const moved = HEAD + SHOP.replace(',Main,', ',Card,') + COFFEE + 'T2701-003,2027-01-04,Pot,Move money,,Into savings,-200.00,,Main,\n';
  const seen = b.see(moved);
  assert.equal(why(seen)[2], 'From: Main \u2192 Card.');
  assert.equal(why(seen)[4], 'From: Main \u2192 Pot. To: Pot \u2192 Main.');
  b.put(moved);
  assert.deepEqual(['Main', 'Pot', 'Card'].map(b.balance), [1196.8, 300, -148.35]);
  // Coffee was a refund after all: income on the same account, so the person goes.
  const refund = HEAD + 'T2701-002,2027-01-03,Main,Purchase refund,Sample Cafe,Coffee,3.20,,,\n';
  assert.equal(b.put(refund).updated, 1);
  const row = b.tx('Coffee');
  assert.deepEqual([row.from_account_id, String(row.to_account_id) === b.account('Main'), b.split(row.id), b.balance('Main')], ['', true, [], 1203.2]);
  // Two currencies: what arrived is a change of its own.
  b.put(HEAD + 'T2701-009,2027-01-08,Main,Move money,,Sent,-100,,Rupees,11000\n');
  assert.equal(why(b.see(HEAD + 'T2701-009,2027-01-08,Main,Move money,,Sent,-100,,Rupees,11500\n'))[2], 'Amount received: \u20b911,000.00 \u2192 \u20b911,500.00.');
});

test('the same file again writes nothing, and capitals or spaces in a Ref are the same Ref', () => {
  const b = book();
  b.put(HEAD + SHOP + COFFEE + MOVE);
  const before = JSON.stringify(b.live('transactions'));
  const text = HEAD + SHOP.replace('T2701-001', ' t2701-001 ') + COFFEE + MOVE;
  const seen = b.see(text);
  assert.deepEqual([what(seen), seen.can_commit], [['exists', 'exists', 'exists'], false]);
  assert.equal(b.commit(text, seen).error, 'import_nothing_new');
  assert.equal(JSON.stringify(b.live('transactions')), before);
});

test('a Ref twice in a file refuses every row that has it; one used again for another month, or too long, is refused', () => {
  const b = book();
  assert.deepEqual(why(b.see(HEAD + SHOP + COFFEE.replace('002', '001') + MOVE)), { 2: 'Rows 2 and 3 have the same Ref, \u201cT2701-001\u201d. Each row needs its own.', 3: 'Rows 2 and 3 have the same Ref, \u201cT2701-001\u201d. Each row needs its own.', 4: '' });
  assert.match(why(b.see(HEAD + SHOP.replace('T2701-001', 'x'.repeat(41))))[2], /^Ref is longer than 40 characters/);
  b.put(HEAD + 'T2701-001,2027-01-01,Main,Rent,,Rent,-500,,,\n');
  // February's rent, with January's Ref left on the copied row: the same amount and words, so only the month tells.
  assert.match(why(b.see(HEAD + 'T2701-001,2027-02-01,Main,Rent,,Rent,-500,,,\n'))[2], /^Ref \u201cT2701-001\u201d already belongs to 1 Jan 2027, Rent, \u2212\u00a3500\.00\./);
  assert.equal(b.live('transactions').length, 1);
});

test('a transaction deleted in the app stays deleted, and its Ref is told so', () => {
  const b = book();
  b.put(HEAD + SHOP);
  const row = b.tx('Weekly shop');
  b.ok(b.post({ action: 'delete_transaction', id: row.id, expected_updated_at: row.updated_at }));
  const seen = b.see(HEAD + SHOP.replace('48.35', '50.00'));
  assert.deepEqual([what(seen), /imported before and deleted since/.test(why(seen)[2])], [['exists'], true]);
});

test('rows imported before they had a Ref are given it, corrected at the same time or not; so is one recorded by hand', () => {
  const b = book();
  const bare = text => text.replace(/^(Ref|T2701-\d+),/gm, ',').replace(/^,/, 'Old,');
  b.put(bare(HEAD + SHOP + COFFEE + COFFEE));
  assert.equal(b.live('transactions').every(row => /^imp_/.test(row.import_ref)), true);
  b.ok(b.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: b.account('Main'), from_amount: '9.00', occurred_at: '2027-01-06T08:15:00', description: 'by hand' }));
  const ids = b.live('transactions').map(row => row.id);
  const text = HEAD + SHOP.replace('Groceries', 'Eating out') + COFFEE + COFFEE.replace('002', '004') + 'T2701-005,2027-01-06,Main,Coffee & snacks,,Typed later,-9.00,,,\n';
  const seen = b.see(text);
  assert.deepEqual(what(seen), ['update', 'update', 'update', 'update']);
  assert.equal(why(seen)[2], 'Already recorded without a Ref, and gets this one. Category: Groceries \u2192 Eating out.');
  assert.equal(why(seen)[3], 'Already recorded without a Ref, and gets this one.');
  assert.equal(b.put(text).updated, 4);
  assert.deepEqual(b.live('transactions').map(row => row.id), ids);
  assert.deepEqual(b.live('transactions').map(row => row.import_ref), ['ref_t2701-001', 'ref_t2701-002', 'ref_t2701-004', 'ref_t2701-005']);
  assert.equal(b.tx('Typed later').occurred_at.includes('08:15'), true, 'the time typed in the app is kept');
  assert.deepEqual(what(b.see(text)), ['exists', 'exists', 'exists', 'exists']);
});

test('another Ref with the same day and amount is another transaction; a row without a Ref, or a bank statement, still finds it recorded', () => {
  const b = book();
  b.put(HEAD + COFFEE);
  assert.deepEqual(what(b.see(HEAD + COFFEE.replace('002', '003'))), ['ok'], 'in a file of its own');
  assert.equal(b.put(HEAD + COFFEE + COFFEE.replace('002', '003')).imported, 1);
  assert.deepEqual(what(b.see(HEAD + COFFEE.replace('T2701-002', '') + COFFEE.replace('T2701-002', '') + COFFEE.replace('T2701-002', ''))), ['exists', 'exists', 'ok'], 'counted');
  const statement = b.ok(b.post({ action: 'preview_import', account_id: b.account('Main'), text: 'Date,Description,Amount\n2027-01-03,CAFE 1,-3.20\n2027-01-03,CAFE 2,-3.20\n2027-01-03,CAFE 3,-3.20\n' }));
  assert.equal(statement.counts.duplicate, 2);
});

test('a correction never hides a new row: what a Ref stands for is no other row, on any account', () => {
  const b = book();
  b.put(HEAD + SHOP);
  // The shop was on the card; a new row without a Ref has the old account, day and amount.
  const text = HEAD + SHOP.replace(',Main,', ',Card,') + ',2027-01-02,Main,Groceries,,Another shop,-48.35,,,\n';
  assert.deepEqual(what(b.see(text)), ['update', 'ok']);
  const done = b.put(text);
  assert.equal(done.message, 'Imported 1 transaction. Updated 1 transaction.');
  assert.deepEqual([b.balance('Main'), b.balance('Card')], [951.65, -148.35]);
});

test('new and corrected rows go together: one button, and a new payee both name is added once', () => {
  const b = book();
  b.put(HEAD + SHOP);
  const text = HEAD + SHOP.replace('Corner Grocer', 'Bazaar Stores') + COFFEE.replace('Sample Cafe', 'bazaar  stores') + MOVE;
  const seen = b.see(text);
  assert.deepEqual([seen.commit_label, seen.filters.map(one => one.label)], ['Import 2 and update 1 transaction', ['All', 'Update', 'OK']]);
  const done = b.ok(b.commit(text, seen));
  assert.deepEqual([done.imported, done.updated, done.payees_added], [2, 1, 1]);
  assert.equal(b.tx('Weekly shop').payee_id, b.tx('Coffee').payee_id);
});

test('an edit in the app is kept where the file says nothing, put back where it does, and one made after the preview stops the import', () => {
  const b = book();
  b.put(HEAD + SHOP);
  const { id } = b.tx('Weekly shop');
  b.edit(id, { occurred_at: '2027-01-02T18:40:00', city: 'Exampleton' });
  assert.deepEqual(what(b.see(HEAD + SHOP)), ['exists'], 'a time of day and a city are not in the file');
  b.edit(id, { from_amount: '60.00' });
  const seen = b.see(HEAD + SHOP);
  assert.equal(why(seen)[2], 'Amount: \u2212\u00a360.00 \u2192 \u2212\u00a348.35.');
  b.edit(id, { description: 'Weekly shop', from_amount: '61.00' });
  assert.equal(b.commit(HEAD + SHOP, seen).error, 'import_table_stale');
  assert.equal(Number(b.tx('Weekly shop').from_amount), 61);
  b.put(HEAD + SHOP);
  const row = b.tx('Weekly shop');
  assert.deepEqual([Number(row.from_amount), row.city, row.occurred_at.includes('18:40')], [48.35, 'Exampleton', true]);
});

test('an update passes the checks an edit passes: a row that would be refused is refused, and nothing else is stopped', () => {
  const b = book();
  b.put(HEAD + SHOP + COFFEE);
  const seen = b.see(HEAD + SHOP.replace('Groceries', 'Move money') + COFFEE.replace('-3.20', '-3.40'));
  assert.deepEqual(what(seen), ['refused', 'update']);
  const other = b.see(HEAD + SHOP.replace('Reena', 'Nobody'));
  assert.match(why(other)[2], /^No person in use is named/);
  // The other side of a transfer, with a Ref of its own, is still not a second transfer.
  assert.deepEqual(what(b.see(HEAD + MOVE + 'T2701-010,2027-01-04,Pot,Move money,,Into savings,200.00,,Main,\n')), ['ok', 'exists']);
});

// ── The Ref of a transaction added in the app (1.19) ─────────────────────────

const byHand = (b, more = {}) => b.ok(b.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: b.account('Main'), from_amount: '9.00', occurred_at: '2027-01-06T08:15', description: 'by hand', ...more }));
const refs = b => b.live('transactions').map(row => row.import_ref);

test('a transaction added in the app has a Ref of its month: the next number, never one used before, and a repeated save keeps its own', () => {
  const b = book();
  b.put(HEAD + SHOP);
  const request_id = crypto.randomUUID();
  const first = byHand(b, { request_id }).transaction.id;
  byHand(b, { request_id });
  byHand(b); byHand(b, { occurred_at: '2027-02-01T09:00' });
  assert.deepEqual(refs(b), ['ref_t2701-001', 'app_a2701-001', 'app_a2701-002', 'app_a2702-001']);
  const row = b.live('transactions').find(one => one.import_ref === 'app_a2701-002');
  b.ok(b.post({ action: 'delete_transaction', id: row.id, expected_updated_at: row.updated_at }));
  byHand(b);
  assert.equal(refs(b).at(-1), 'app_a2701-003', 'the number of a deleted one is not given again');
  // Moved to another month it is still the same transaction, by the same Ref.
  b.edit(first, { occurred_at: '2027-02-03T08:15' });
  assert.deepEqual([b.live('transactions').find(one => one.id === first).import_ref, b.runtime.get({ action: 'get_transaction', id: first }).data.ref_text], ['app_a2701-001', 'Ref A2701-001']);
  assert.equal(b.runtime.ctx.sheetProblems_ === undefined || b.runtime.ctx.sheetProblems_().length === 0, true);
});

test('written in the file later under a Ref of its own, it is the same transaction and takes that Ref: no second copy', () => {
  const b = book();
  const id = byHand(b).transaction.id, text = HEAD + 'T2701-005,2027-01-06,Main,Groceries,,by hand,-9.00,,,\n', was = b.balance('Main');
  const seen = b.see(text);
  assert.deepEqual([what(seen), why(seen)[2]], [['update'], 'Already recorded as A2701-001, and gets this Ref.']);
  assert.equal(b.put(text).updated, 1);
  assert.deepEqual([b.live('transactions').map(row => [row.id, row.import_ref]), b.balance('Main')], [[[id, 'ref_t2701-005']], was]);
  assert.deepEqual(what(b.see(text)), ['exists']);
  // Without any Ref, and on a statement of the bank, it is found too.
  byHand(b, { from_amount: '11.00' });
  assert.deepEqual(what(b.see(HEAD + ',2027-01-06,Main,Groceries,,other words,-11.00,,,\n')), ['exists']);
});

test('exported with its Ref it is known by it, corrected by it, and never taken for another row of the same day and amount', () => {
  const b = book();
  const id = byHand(b).transaction.id;
  const own = 'A2701-001,2027-01-06,Main,Groceries,,by hand,-9.00,,,\n', other = 'T2701-006,2027-01-06,Main,Groceries,,another,-9.00,,,\n';
  assert.deepEqual(what(b.see(HEAD + own + other)), ['exists', 'ok']);
  assert.equal(b.put(HEAD + own.replace('-9.00', '-9.50') + other).message.startsWith('Imported 1 transaction'), true);
  assert.deepEqual(b.live('transactions').map(row => [row.id === id, row.import_ref, String(row.from_amount)]), [[true, 'ref_a2701-001', '9.5'], [false, 'ref_t2701-006', '9']]);
  byHand(b);
  assert.equal(refs(b).at(-1), 'app_a2701-002', 'a Ref that came back from a file still counts');
  const row = b.live('transactions').at(-1);
  b.ok(b.post({ action: 'delete_transaction', id: row.id, expected_updated_at: row.updated_at }));
  assert.match(why(b.see(HEAD + own.replace('001', '002')))[2], /deleted/i);
});

test('a refused row keeps its transaction: no other row of that day and amount takes it, with a Ref or without', () => {
  for (const typed of [false, true]) {
    const b = book();
    if (typed) b.put(HEAD + 'A2701-001,2027-01-06,Main,Groceries,,by hand,-9.00,,,\n'); else byHand(b);
    const wrong = 'A2701-001,2027-01-06,Main,No such category,,by hand,-9.00,,,\n';
    assert.deepEqual(what(b.see(HEAD + wrong + 'T2701-006,2027-01-06,Main,Groceries,,another,-9.00,,,\n')), ['refused', 'ok'], String(typed));
    assert.deepEqual(what(b.see(HEAD + wrong + ',2027-01-06,Main,Groceries,,another,-9.00,,,\n')), ['refused', 'ok'], String(typed));
  }
});
