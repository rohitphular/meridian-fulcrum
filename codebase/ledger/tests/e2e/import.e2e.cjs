// Import from CSV (0.40), end to end in a real browser against the stand-in on
// an empty book: the sample files of tests/support/import/ are loaded in order, as a
// person loading their data for the first time would, and what the screens say
// afterwards is checked. Then a file full of mistakes, and the ways in.
//
//   LEDGER_E2E_SHOTS=/some/folder   also saves a picture of each step, on a
//                                   desktop and on a phone
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { start, attempt, openGroups, assertSound, PHONE, DESKTOP } = require('./support/harness.cjs');

const SAMPLES = path.resolve(__dirname, '../support/import');
const SHOTS = process.env.LEDGER_E2E_SHOTS ?? '';

let app;
before(async () => { app = await start({ seed: 'empty' }); await app.signIn(); });
after(() => app?.stop());

// The page is never wider than the room the window gives it (without the scrollbar).
const fits = page => page.eval('document.documentElement.scrollWidth <= document.documentElement.clientWidth');

// Looks the screen over on a desktop and on a phone, and saves a picture of each when asked to.
async function look(page, label, name) {
  for (const [size, tag] of [[DESKTOP, '1280'], [PHONE, '375']]) {
    await page.setViewport(size.width, size.height);
    await app.idle(page);
    await assertSound(page, `${label}, ${tag}`);
    assert.equal(await fits(page), true, `${label}, ${tag}: the page is wider than the window`);
    if (SHOTS !== '') { fs.mkdirSync(SHOTS, { recursive: true }); await page.eval('window.scrollTo(0, 0)'); await page.screenshot(path.join(SHOTS, `${name}-${tag}.png`)); }
  }
  await page.setViewport(DESKTOP.width, DESKTOP.height);
}

// Chooses the kind of file and the file, and asks for the preview.
async function preview(page, type, file) {
  // The heading is there before the answer (0.52): wait for the form itself, or for the way back to it.
  await page.waitFor('document.getElementById("impFile") !== null || document.querySelector(\'[data-act="reset"]\') !== null', { message: 'Import to be drawn' });
  if (await page.eval('document.getElementById("impFile") === null')) await page.click('[data-act="reset"]');
  await page.choose('#impType', type);
  await page.locate('#impFile');
  await page.setFiles('#impFile', [file]);
  await page.waitFor('document.getElementById("impPreview").disabled === false', { message: 'the file to be read' });
  await page.click('#impPreview');
}

// A file of named columns: preview, check what it says, import, check what that says.
async function bring(page, type, name, summary, done, shot) {
  await preview(page, type, path.join(SAMPLES, name));
  await page.locate('#impTable');
  await app.says('#impRoot .msg', summary);
  await look(page, `preview of ${name}`, `${shot}-preview`);
  await page.click('[data-act="commit-file"]');
  await app.says('#impRoot .msg.ok', done);
  await look(page, `after importing ${name}`, `${shot}-done`);
}

const recorded = () => app.standIn.runtime.ctx.liveRows_(app.standIn.runtime.ctx.readTransactions_()).length;

test('a first import: accounts, payees, recurring, transactions and a bank statement, in order, on an empty book', attempt(() => app, async () => {
  const page = app.page;
  // An empty book: Accounts says so, and offers the import.
  await app.open('accounts');
  await app.says('#accRoot', 'No accounts yet');
  await page.click('#accRoot [data-go="import:accounts"]');
  await app.says('#view h1', 'Import accounts');
  // The order to import in is behind the "i" beside the title (1.1).
  await app.page.waitFor(`document.querySelector('#impRoot .how')?.textContent.includes('Import in this order: projects, beneficiaries, accounts, payees, recurring transactions, then transactions.') === true`, { message: 'the order to import in' });
  await app.says('#impRoot .ph', 'up to 1 MB');
  assert.deepEqual(await page.eval('[...document.getElementById("impType").options].map(o => o.value)'), ['projects', 'beneficiaries', 'accounts', 'payees', 'recurring', 'transactions', 'budget', 'statement']);
  assert.equal(await page.eval('document.getElementById("impPreview").disabled'), true, 'nothing to preview before a file is chosen');
  // The columns of the kind chosen, as the server lists them.
  await page.click('#impCols summary');
  await app.says('#impCols', 'Opening balance');
  await look(page, 'Import accounts, the form', '1-accounts-form');

  // The template is a file of the browser's own making.
  const savedBefore = app.browser.saved.size;
  await page.click('[data-act="template"]');
  const template = await app.browser.download(savedBefore);
  assert.equal(template, 'ledger-import-accounts-template.csv');
  const lines = fs.readFileSync(path.join(app.downloads, template)).subarray(3).toString('utf8').split('\r\n');
  assert.match(lines[0], /^Name,Institution,Type,Group,Currency,Tracking from,Opening balance,/);
  assert.equal(lines.length, 4, 'the column names, two example rows, and the last line end');

  await bring(page, 'accounts', '1-accounts.csv', '7 rows in this file: 7 OK.', 'Imported 7 accounts.', '1-accounts');
  await bring(page, 'payees', '2-payees.csv', '15 rows in this file: 15 OK.', 'Imported 15 payees.', '2-payees');
  await bring(page, 'recurring', '3-recurring.csv', '8 rows in this file: 8 OK.', 'Imported 8 recurring transactions.', '3-recurring');
  await preview(page, 'transactions', path.join(SAMPLES, '4-transactions-all-accounts.csv'));
  await app.says('#impRoot', '2 new payees are added with this import: Thread & Button and Example Bank.');
  await page.click('[data-act="reset"]');
  await bring(page, 'transactions', '4-transactions-all-accounts.csv', '62 rows in this file: 62 OK.', 'Imported 62 transactions. 2 new payees added.', '4-transactions');
  assert.equal(recorded(), 62);
  assert.equal(app.calls('commit_import_file').length, 4);

  // The same file again: every row is already there, and there is nothing to import.
  await preview(page, 'transactions', path.join(SAMPLES, '4-transactions-all-accounts.csv'));
  await app.says('#impRoot .msg', '62 rows in this file: 62 already there.');
  assert.equal(await page.eval('[...document.querySelectorAll("[data-act=\\"commit-file\\"]")].every(b => b.disabled)'), true);
  await look(page, 'the same file again', '4-transactions-again');
  await page.click('[data-act="reset"]');

  // The bank's own statement of one account: what the file above already recorded is left out.
  await page.choose('#impType', 'statement');
  await app.says('#view h1', 'Import statement');
  await page.choose('#impAccount', 'Everyday Current \u00b7 Current \u00b7 GBP');
  await page.setFiles('#impFile', [path.join(SAMPLES, '5-bank-statement-current-account.csv')]);
  await page.waitFor('document.getElementById("impPreview").disabled === false', { message: 'the file to be read' });
  await page.click('#impPreview');
  await page.locate('#impRoot .imp-row');
  await app.says('#impRoot .msg', '25 rows in this file for Everyday Current: 13 ready to import, 4 need a category, 8 already recorded.');
  await look(page, 'preview of the statement', '5-statement-preview');
  await page.click('[data-act="commit"]');
  await app.says('#impRoot .msg.ok', 'Imported 13 transactions');
  assert.equal(recorded(), 75);

  // What the book holds now. Back goes to Accounts, where Import was opened from.
  await page.click('#impRoot [data-go="accounts"]');
  await app.settled();
  const accounts = await app.text('#accRoot');
  for (const [name, balance] of [['Everyday Current', '£1,323.05'], ['Rainy Day Saver', '£6,631.10'], ['Rupee Savings', '₹2,21,190.00'], ['Index Fund ISA', '£12,900.00'],
    ['Flat on Example Street', '£240,000.00'], ['Sample Rewards Card', '\u2212£846.19'], ['Car Loan', '\u2212£6,676.05']]) {
    assert.ok(accounts.includes(name) && accounts.includes(balance), `${name} ${balance} in: ${accounts}`);
  }
  await look(page, 'Accounts after the imports', '6-accounts-after');
  await app.open('payees');
  await app.says('#view', 'Thread & Button');
  await app.open('recurring');
  await openGroups(app.page);
  await app.says('#view', 'Car loan instalment');
  await look(page, 'Recurring after the imports', '6-recurring-after');
  await app.open('transactions');
  await app.says('#txRoot', 'Rent December');
  await look(page, 'Transactions after the imports', '6-transactions-after');
}));

test('a file with a mistake in every row: each is refused with its own sentence, and nothing can be imported', attempt(() => app, async () => {
  const page = app.page;
  const before = recorded();
  await app.open('transactions');
  await app.action('[data-go="import"]');
  await app.says('#view h1', 'Import statement');
  await preview(page, 'transactions', path.join(SAMPLES, '6-with-mistakes.csv'));
  await page.locate('#impTable');
  await app.says('#impRoot .msg', '13 rows in this file: 13 refused.');
  const table = await app.text('#impTable');
  for (const reason of ['No open account is named \u201cHoliday Fund\u201d (column Account).', 'No category is named \u201cGrocries\u201d (column Category).',
    'The date \u201c31/02/2026\u201d in Date could not be read.', 'Groceries is money out of the account, so its amount is negative: write -20.00.',
    'Name the other one in Other account.', 'Amount: Enter a number like 12.50', 'That is before the account\'s Tracking from date.',
    'A transfer or an adjustment has no payee', 'No person in use is named \u201cNobody Known\u201d (column For).', 'which is not what Type and Category group say',
    'It cannot be more than a day ahead.', 'Say in Other amount what arrived in Rupee Savings, in INR.', 'This row has nothing in Category, which every row needs.']) {
    assert.ok(table.includes(reason), `${reason} in: ${table}`);
  }
  assert.equal(await page.eval('document.querySelectorAll("#impTable tbody tr:not(.imp-under)").length'), 13);
  assert.equal(await page.eval('[...document.querySelectorAll("[data-act=\\"commit-file\\"]")].every(b => b.disabled)'), true);
  await look(page, 'a file of mistakes', '7-mistakes-preview');
  // On a phone the table scrolls inside itself; the page does not.
  await page.setViewport(PHONE.width, PHONE.height);
  assert.equal(await page.eval('(() => { const s = document.querySelector(".imp-tbl .scroll"); return s.scrollWidth > s.clientWidth; })()'), true);
  assert.equal(await fits(page), true);
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  assert.equal(recorded(), before, 'nothing was written');
  assert.equal(app.calls('commit_import_file').length, 4, 'and nothing was sent to be');
  await page.click('[data-act="reset"]');
}));

test('a file with new rows, rows already there and rows refused: refused come first, the list narrows, and only the new ones are imported', attempt(() => app, async () => {
  const page = app.page;
  const before = recorded();
  const file = path.join(app.downloads, 'mixed.csv');
  fs.writeFileSync(file, ['Date,Account,Category,Payee,Description,Amount,Other account,Colour',
    '2026-12-01,everyday current,rent,Example Lettings,Rent December,-1150.00,,red',
    '2026-12-10,Everyday Current,Groceries,Corner Grocer,E2E shop,-12.34,,',
    '2026-12-10,Holiday Fund,Groceries,Corner Grocer,E2E nowhere,-1.00,,',
    '2026-12-11,Rainy Day Saver,Move money,,E2E back from savings,-50.00,Everyday Current,',
    '2026-12-11,Everyday Current,Move money,,E2E back from savings,50.00,Rainy Day Saver,',
    '2026-12-12,Sample Rewards Card,Clothing,E2E Bookshop,E2E novel,-8.99,,'].join('\r\n') + '\r\n');
  await app.openSettings('data');
  await page.click('#setImport [data-go]');
  await app.says('#view h1', 'Import projects');
  await preview(page, 'transactions', file);
  await page.locate('#impTable');
  await app.says('#impRoot .msg', '6 rows in this file: 1 refused, 3 OK, 2 already there.');
  await app.says('#impRoot', 'A column of this file is not used: Colour.');
  await app.says('#impRoot', '1 new payee is added with this import: E2E Bookshop.');
  await app.says('#impTable', 'This is the other side of row 5');
  assert.deepEqual(await page.eval('[...document.querySelectorAll("#impTable tbody tr:not(.imp-under)")].map(tr => tr.children[1].innerText.trim())'), ['Refused', 'OK', 'OK', 'OK', 'Already there', 'Already there']);
  await look(page, 'a mixed file', '8-mixed-preview');
  await page.click('[data-filter="refused"]');
  assert.deepEqual(await page.eval('[...document.querySelectorAll("#impTable tbody tr:not(.imp-under)")].map(tr => tr.children[0].innerText.trim())'), ['4']);
  assert.equal(await page.eval('document.querySelector("[data-filter=\\"refused\\"]").getAttribute("aria-pressed")'), 'true');
  await look(page, 'a mixed file, refused only', '8-mixed-refused');
  await page.click('[data-filter=""]');
  await page.click('[data-act="commit-file"]');
  await app.says('#impRoot .msg.ok', 'Imported 3 transactions. 2 already there and 1 refused were left out. 1 new payee added.');
  assert.equal(recorded(), before + 3);
  await look(page, 'a mixed file, imported', '8-mixed-done');
  // Opened from Settings: Settings is what the navigation shows, and Back goes there.
  assert.equal(await page.eval('document.querySelector("#subNav [aria-current=\\"page\\"]").dataset.section'), 'settings');
  // (On the section Import is in: 0.53.)
  await page.click('#impRoot [data-go="settings:data"]');
  await app.says('#view h1', 'Data');   // the section of Settings it was opened from, which is that screen's title (0.55)
  await page.locate('#setPane[data-section="data"]');
  await app.settled();
}));

test('each screen opens Import on its own kind of file; Transactions opens it on the statement', attempt(() => app, async () => {
  const page = app.page;
  for (const [section, root, go, heading, type] of [['accounts', '#accRoot', 'import:accounts', 'Import accounts', 'accounts'], ['payees', '#view', 'import:payees', 'Import payees', 'payees'],
    ['recurring', '#view', 'import:recurring', 'Import recurring', 'recurring']]) {
    await app.open(section);
    await page.click(`${root} [data-go="${go}"]`);
    await app.says('#view h1', heading);
    assert.equal(await page.eval('document.getElementById("impType").value'), type);
    assert.equal(await page.eval('document.title'), `${heading} \u00b7 ${section[0].toUpperCase() + section.slice(1)} \u00b7 Ledger`);   // below the screen it was opened from (0.55)
    await assertSound(page, heading);
    // Back goes to the screen it came from.
    await page.click('#impRoot .imp-end [data-go]');
    await page.waitFor(`document.querySelector('[data-section="${section}"][aria-current="page"]') !== null`, { message: `${section} to be the current section` });
    await app.settled();
  }
  await app.open('transactions');
  await app.action('[data-go="import"]');
  await app.says('#view h1', 'Import statement');
  assert.equal(await page.eval('document.getElementById("impType").value'), 'statement');
  await page.locate('#impAccount');
  await look(page, 'Import statement, the form', '9-statement-form');
}));
