// Version 0.51, server side: what review round 4 broke on purpose. A cell
// changed by hand in the sheet never puts "NaN" on a screen and never passes
// without a word: the row is named under the bell. A header row that has lost
// a column every figure is made from stops the read with a sentence. A file
// that is not text is refused whole. A session says how long it lasts.
// Everything here is invented.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { API } = require('./support/gas-runtime.cjs');
const { world, screens } = require('./support/sample-world.cjs');

const saved = response => { assert.equal(response.ok, true, JSON.stringify(response).slice(0, 300)); return response.data; };
const snapshot = w => JSON.stringify(w.runtime.sheets.map(sheet => [sheet.name, sheet.rows]));
const cell = (w, name, row, column, value) => { const tab = w.tab(name); tab.rows[row][tab.rows[0].indexOf(column)] = value; };
const sheetItems = w => saved(w.get('view_attention')).items.filter(item => item.kind === 'sheet');

test('a book the app wrote has nothing to say about the sheet', () => {
  const w = world();
  assert.deepEqual(sheetItems(w), []);
});

test('a share, an opening balance, an amount or a term that is not a number never reaches a screen as NaN', () => {
  const w = world();
  cell(w, 'accounts', 1, 'ownership_percent', 'half');
  cell(w, 'accounts', 2, 'opening_balance', 'lots');
  cell(w, 'accounts', 3, 'ownership_percent', 500);
  cell(w, 'transactions', 2, 'from_amount', 'abc');
  for (const name of ['recurring_transactions', 'account_terms']) {
    const tab = w.tab(name);
    if (tab === undefined || tab.rows.length < 2) continue;
    for (const column of ['amount', 'interest_rate', 'credit_limit']) if (tab.rows[0].includes(column)) cell(w, name, 1, column, 'n/a');
  }
  for (const [action, params] of screens(w)) {
    const answer = w.get(action, params);
    assert.doesNotMatch(JSON.stringify(answer), /NaN|Infinity|undefined|Invalid Date/, action);
  }
  // A share that is text counts as the whole account; every number is used as it is, as the job does.
  assert.equal(w.runtime.ctx.ownershipOf_({ ownership_percent: 'half' }), 100);
  assert.equal(w.runtime.ctx.ownershipOf_({ ownership_percent: 500 }), 500);
  assert.equal(w.runtime.ctx.ownershipOf_({ ownership_percent: '' }), 0);
  assert.equal(w.runtime.ctx.ownershipOf_({ ownership_percent: '50' }), 50);
  assert.equal(w.runtime.ctx.ownershipOf_({ ownership_percent: 0 }), 0);
  assert.equal(w.runtime.ctx.fieldText_('lots'), '');
  assert.equal(w.runtime.ctx.fieldText_('12.50'), '12.5');
});

test('each row the screens cannot count is named under the bell, first, by tab and row, and nothing of the row is told or written', () => {
  const w = world();
  const quiet = saved(w.get('view_attention')).count;
  const tx = w.tab('transactions'), h = tx.rows[0];
  cell(w, 'accounts', 1, 'ownership_percent', 'half-secret');
  cell(w, 'transactions', 2, 'from_amount', 'abc-secret');
  cell(w, 'transactions', 3, 'occurred_at', 'yesterday-secret');
  const before = snapshot(w);
  const data = saved(w.get('view_attention'));
  const items = data.items.filter(item => item.kind === 'sheet');
  assert.equal(items.length, 3);
  assert.equal(data.count, quiet + 3);
  assert.deepEqual(data.items.slice(0, 3), items, 'they come first');
  assert.deepEqual([data.groups[0].title, data.groups[0].at.slice(0, 3)], ['To fix', [0, 1, 2]]);
  assert.match(items[0].text, /^In the sheet, row 2 of the accounts tab has a share that is not a number, so the whole account is counted\. Correct it in the sheet\.$/);
  assert.match(items[1].text, /row 3 of the transactions tab has an amount that is not a number above zero/);
  assert.match(items[2].text, /row 4 of the transactions tab has a date the app cannot read, so it is in no month/);
  assert.deepEqual(items.map(item => [item.section, item.tone, item.icon]), [['accounts', 'warn', 'alert'], ['transactions', 'warn', 'alert'], ['transactions', 'warn', 'alert']]);
  for (const item of items) for (const key of Object.keys(item)) assert.equal(key.startsWith('_'), false);
  assert.doesNotMatch(JSON.stringify(data) + w.runtime.logs.join('\n'), /secret/);
  assert.equal(snapshot(w), before, 'nothing is repaired or written');
  // Put right: the item goes.
  cell(w, 'accounts', 1, 'ownership_percent', 100);
  assert.equal(sheetItems(w).length, 2);
  assert.equal(h.includes('occurred_at'), true);
});

test('the sheet check knows an unknown account or category, a missing or repeated id, and a rate that is no rate; past five it counts the rest', () => {
  const w = world();
  const tx = w.tab('transactions'), h = tx.rows[0];
  cell(w, 'transactions', 2, 'subcategory_key', 'no-such-category');
  const side = tx.rows[3][h.indexOf('from_account_id')] !== '' ? 'from_account_id' : 'to_account_id';
  cell(w, 'transactions', 3, side, 'no-such-account');
  cell(w, 'transactions', 4, 'id', '');
  tx.rows.push(tx.rows[5].slice());
  cell(w, 'transactions', 6, 'from_amount', tx.rows[6][h.indexOf('from_account_id')] === '' ? '' : -5);
  cell(w, 'transactions', 6, 'to_amount', tx.rows[6][h.indexOf('to_account_id')] === '' ? '' : -5);
  cell(w, 'exchange_rates', 1, 'rate', 'n/a');
  cell(w, 'accounts', 1, 'ownership_percent', 500);
  cell(w, 'accounts', 2, 'ownership_percent', '');
  const about = w.runtime.ctx.sheetProblems_().map(problem => `${problem.tab} ${problem.row} ${problem.what}`).join('\n');
  assert.match(about, /accounts 2 has a share that is not above 0 and up to 100, so its part of net worth is wrong/);
  assert.match(about, /accounts 3 has no share, so none of it is counted in net worth/);
  assert.match(about, /exchange_rates 2 is not a day, a currency and a rate above zero, so it is not used/);
  const items = sheetItems(w);
  assert.equal(items.length, 6, 'five rows and one line for the rest');
  const all = w.runtime.ctx.sheetProblems_().map(problem => `row ${problem.row} of the ${problem.tab} tab ${problem.what}`).join('\n');
  assert.match(all, /row 3 of the transactions tab has a category that is not in categories, so it is in no total/);
  assert.match(all, /row 4 of the transactions tab names an account that is not in accounts/);
  assert.match(all, /row 5 of the transactions tab has no id, so it cannot be changed or synced/);
  assert.match(all, new RegExp(`row ${tx.rows.length} of the transactions tab has the same id as row 6, so it is counted twice`));
  assert.match(items[5].text, /^\d+ more rows? in the sheet cannot be read as (it stands|they stand)\./);
});

test('a tab whose header has lost one of the columns every tab has is named under the bell, and the screens still load', () => {
  for (const column of ['id', 'created_at', 'updated_at', 'deleted_at']) {
    const w = world();
    const tab = w.tab('transactions');
    tab.rows[0][tab.rows[0].indexOf(column)] = 'my ' + column;
    const items = sheetItems(w);
    assert.equal(items[0].text, `In the sheet, row 1 of the transactions tab no longer has the column ${column}, which every row of the tab needs. Correct it in the sheet.`);
    assert.equal(w.get('view_home', { month: '2026-12' }).ok, true);
  }
});

test('a header row that has lost the date or an amount column stops every read with a sentence that names the column', () => {
  for (const column of ['occurred_at', 'from_amount', 'to_amount']) {
    const w = world();
    const tab = w.tab('transactions');
    tab.rows[0][tab.rows[0].indexOf(column)] = 'My ' + column;
    const before = snapshot(w);
    for (const action of ['view_home', 'view_transactions', 'view_accounts']) {
      const answer = w.get(action, { month: '2026-12' });
      assert.deepEqual([answer.ok, answer.error], [false, 'sheet_header_damaged'], column + ' ' + action);
      assert.match(answer.message, new RegExp(`transactions tab has been changed: the app cannot find the column ${column}\\.`));
    }
    assert.equal(snapshot(w), before);
  }
  const source = fs.readFileSync(path.join(API, 'transactions-schema.gs'), 'utf8');
  assert.match(source, /const TRANSACTION_KEY_COLUMNS = \['subcategory_key', 'from_account_id', 'to_account_id', 'occurred_at', 'from_amount', 'to_amount'\];/);
});

test('a file that is not text is refused whole, with a sentence that says what to do, by both imports, and nothing is written', () => {
  const w = world();
  const before = snapshot(w);
  const utf16 = [...'Date,Description,Amount\n01/12/2026,Coffee,-3.50\n'].map(letter => letter + '\u0000').join('');
  for (const text of [utf16, 'PK\u0003\u0004\u0014\u0000\u0006\u0000', 'Date,Amount\n01/12/2026,\ufffd\ufffd\n']) {
    for (const body of [{ action: 'preview_import', account_id: w.ids.current, text }, { action: 'preview_import_file', type: 'accounts', text }]) {
      const answer = w.send(body);
      assert.deepEqual([answer.ok, answer.error], [false, 'import_not_text'], body.action);
      assert.match(answer.message, /^That file is not plain text: .* Save or download it as CSV \(UTF-8\), then choose it again\.$/);
    }
  }
  assert.equal(snapshot(w), before);
  // Tabs, line breaks and a byte-order mark are text.
  const fine = w.send({ action: 'preview_import', account_id: w.ids.current, text: '\ufeffDate\tDescription\tAmount\r\n01/12/2026\tCoffee\t-3.50\r\n' });
  assert.equal(fine.ok, true, JSON.stringify(fine).slice(0, 200));
  assert.equal(w.runtime.ctx.importIsText_('a,b\n"c\nd",e\t\r\n'), true);
});

test('a session says how long it lasts, so a device need not share the server’s clock', () => {
  const w = world();
  const session = w.runtime.ctx.createSession_();
  assert.deepEqual(Object.keys(session), ['token', 'expires_at', 'ttl_seconds']);
  assert.equal(session.ttl_seconds, 6 * 3600);
  assert.equal(Date.parse(session.expires_at) - w.clock.now, session.ttl_seconds * 1000);
});

test('the sheet check reads through the app’s own readers, writes nothing and logs no value', () => {
  const source = fs.readFileSync(path.join(API, 'sheet-check.gs'), 'utf8');
  const code = source.split('\n').filter(line => !/^\s*\/\//.test(line)).join('\n');
  assert.doesNotMatch(code, /getSheetByName|appendRow|setValue|appendObject_|updateObject_|PropertiesService|CacheService/);
  for (const line of code.split('\n').filter(text => /console\./.test(text))) assert.match(line, /console\.warn\('attentionSheet_: (error=sheet_check_failed'|error=missing_tabs_failed'|problems=' \+ found\.length|missing_tabs=' \+ missing\.length)\)/);
  // The bell still answers when the check itself cannot run.
  const w = world();
  w.runtime.ctx.sheetProblems_ = () => { throw new Error('boom'); };
  assert.equal(w.get('view_attention').ok, true);
});
