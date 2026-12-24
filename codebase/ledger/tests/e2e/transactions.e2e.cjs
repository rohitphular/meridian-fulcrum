// Transactions, end to end in a real browser against the stand-in: one is
// added through the form with real key presses, seen in the list and in
// Home's figures, edited, deleted, brought back with Undo, deleted again and
// restored from Recently deleted; two are changed at once; the list is
// exported to a real file; and a statement file is imported, twice.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { start, attempt, assertSound, PHONE, DESKTOP } = require('./support/harness.cjs');

let app;
before(async () => { app = await start(); await app.signIn(); });
after(() => app?.stop());

const rowSays = (name, words) => app.page.waitFor(
  `[...document.querySelectorAll('#txRoot .row')].some(row => row.textContent.includes(${JSON.stringify(name)}) && row.textContent.includes(${JSON.stringify(words)}))`,
  { message: `a row for ${name} that says ${words}` });
const rowGone = name => app.page.waitFor(`![...document.querySelectorAll('#txRoot .row')].some(row => row.textContent.includes(${JSON.stringify(name)}))`, { message: `no row for ${name}` });

async function deleteRow(name) {
  const page = app.page;
  await page.click('.row.tap', name);
  await page.click('[data-act="delete"]');
  await page.click('[data-act="yes"]');
  await app.toast('Deleted');
  await rowGone(name);
}

for (const size of [DESKTOP, PHONE]) {
  const name = `E2E lunch ${size.width}`;
  test(`add, list, edit, delete, undo and restore at ${size.width}px`, attempt(() => app, async () => {
    const page = app.page;
    await page.setViewport(size.width, size.height);
    await app.open('home');
    const before = await app.text('#view');
    const spentBefore = /Spending (£[\d,]+)/.exec(before)[1];

    // Add: the amount is typed key by key, the category is found in the picker.
    await app.open('add');
    await page.fill('#addAmount', '40.00');
    assert.equal(await page.eval('document.getElementById("addAmount").value'), '40.00');
    await page.click('#addPick');
    await page.locate('#addPickQ');
    await page.type('eating');
    await page.click('[data-pick="eating-out"]');
    await app.says('#addPick', 'Eating out');
    await page.fill('#addDescription', name);
    await page.click('#addSave');
    await app.says('#addFlash', 'Saved');
    assert.equal(await page.eval('document.getElementById("addAmount").value'), '', 'the form is ready for the next entry');
    assert.equal(app.calls('create_transaction').at(-1).body.from_amount, '40.00');

    // It is in the list, and Home's spending has moved by it.
    await app.open('transactions');
    await rowSays(name, '\u2212£40.00');
    await app.open('home');
    const spentAfter = /Spending (£[\d,]+)/.exec(await app.text('#view'))[1];
    const pounds = text => Number(text.replace(/[£,]/g, ''));
    assert.equal(pounds(spentAfter) - pounds(spentBefore), 40, `Home's spending went from ${spentBefore} to ${spentAfter}`);

    // Edit.
    await app.open('transactions');
    await page.click('.row.tap', name);
    await page.click('[data-act="edit"]');
    await app.says('#view h1', 'Edit transaction');
    await page.waitFor('document.getElementById("addAmount")?.value === "40.00"');
    await assertSound(page, 'Edit transaction');
    // The tab is named as the page reads: an edit is not "Add transaction" (0.37).
    assert.equal(await page.eval('document.title'), 'Edit transaction \u00b7 Ledger');
    await page.fill('#addAmount', '45.50');
    await page.click('#addSave');
    await app.toast('Changes saved');
    await rowSays(name, '\u2212£45.50');
    assert.equal(await page.eval('document.title'), 'Transactions \u00b7 Ledger');

    // Delete, then Undo from the toast.
    await deleteRow(name);
    assert.equal(await page.eval('document.getElementById("msgAction").textContent'), 'Undo');
    await page.click('#msgAction');
    await app.toast('Restored 1 transaction');
    await rowSays(name, '\u2212£45.50');

    // Delete again; it is under Recently deleted, and Restore brings it back.
    await deleteRow(name);
    await app.action('[data-view="deleted"]');
    await app.says('#view h1', 'Recently deleted');
    await rowSays(name, 'Deleted');
    await assertSound(page, 'Recently deleted with a row');
    await page.click(`[data-restore="${app.calls('delete_transaction').at(-1).body.id}"]`);
    await app.toast('Restored 1 transaction');
    await rowGone(name);
    await page.click('#txDeletedBack');
    await rowSays(name, '\u2212£45.50');
    assert.ok(app.calls('restore_transactions').length >= 2, 'Undo and Restore both went to the server');
    await assertSound(page, 'Transactions at the end');
  }));
}

test('two transactions are given another category at once', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.open('transactions');
  await rowSays('Market Hall', 'Groceries');
  await page.click('[data-mode="select"]');
  await page.click('label.tx-pick', 'Market Hall');
  await page.click('label.tx-pick', 'Coffee & snacks');
  await app.says('#txSelCount', '2 selected');
  await page.click('[data-bulk="category"]');
  await page.choose('#txBulkValue', 'takeaway-delivery');
  await assertSound(page, 'Transactions, changing two');
  await page.click('#txBulkYes');
  assert.match(await app.toast('2 transactions'), /2 transactions/);
  if (await page.eval('document.querySelector(\'[data-sel="done"]\') !== null')) await page.click('[data-sel="done"]');
  await rowSays('Market Hall', 'Takeaway');
  const changed = await page.eval(`[...document.querySelectorAll('#txRoot .row')].filter(row => row.textContent.includes('Takeaway')).length`);
  assert.equal(changed, 2);
  const sent = app.calls('bulk_update_transactions').at(-1).body;
  assert.equal(sent.rows.length, 2);
  assert.equal(sent.change.subcategory_key, 'takeaway-delivery');
}));

test('the list is exported to a CSV file', attempt(() => app, async () => {
  const page = app.page;
  await app.open('transactions');
  const savedBefore = app.browser.saved.size;
  await app.action('[data-export="export"]');
  await page.click('[data-scope="list"]');
  const name = await app.browser.download(savedBefore);
  assert.equal(name, 'ledger-transactions-2026-12.csv');
  const bytes = fs.readFileSync(path.join(app.downloads, name));
  assert.deepEqual([...bytes.subarray(0, 3)], [0xEF, 0xBB, 0xBF], 'the file starts with a byte order mark, so Excel reads it as UTF-8');
  const lines = bytes.subarray(3).toString('utf8').split('\r\n');
  assert.match(lines[0], /^Date,Account,Type,Category group,Category,Payee,Description,Amount,Currency,/);
  assert.ok(lines.some(line => line.includes('Corner Grocer') && line.includes('Everyday Current')), 'a row of the list is in the file');
  assert.equal(app.calls('export_transactions').length, 1);
}));

test('a statement is imported, and importing it again shows every row as already recorded', attempt(() => app, async () => {
  const page = app.page;
  const file = path.join(app.downloads, 'statement.csv');
  fs.writeFileSync(file, 'Date,Description,Amount\r\n10/12/2026,E2E CAFE,-4.20\r\n11/12/2026,E2E CAFE,-3.80\r\n12/12/2026,E2E BOOKSHOP,-12.50\r\n');

  const preview = async () => {
    await app.open('transactions');
    await app.action('[data-go="import"]');
    await app.says('#view h1', 'Import statement');
    // Coming back to it, the screen still holds the last file: start again.
    if (await page.eval('document.getElementById("impFile") === null')) await page.click('[data-act="reset"]');
    await page.locate('#impFile');
    await page.setFiles('#impFile', [file]);
    await page.waitFor('document.getElementById("impPreview").disabled === false', { message: 'the file to be read' });
    await page.click('#impPreview');
    await page.locate('#impRoot .imp-row');
  };

  await preview();
  await app.says('#impRoot .msg', '3 rows in this file for Everyday Current');
  await assertSound(page, 'Import preview');
  // One category for the first café row, then the same for every row like it.
  await page.click('#impRoot [data-open="0"]');
  await page.choose('#imp0Cat', 'coffee-snacks');
  await page.click('[data-all="0"]');
  await page.waitFor(`[...document.querySelectorAll('#impRoot .imp-row')].filter(row => row.textContent.includes('Coffee & snacks')).length === 2`, { message: 'both café rows to have the category' });
  await page.click('#impRoot [data-open="2"]');
  await page.choose('#imp2Cat', 'books');
  await app.says('#impRoot [data-act="commit"]', '3');
  await assertSound(page, 'Import preview with categories');
  await page.click('#impRoot [data-act="commit"]');
  await app.says('#impRoot .msg.ok', '3');
  const sent = app.calls('commit_import').at(-1).body;
  assert.equal(sent.rows.length, 3);

  await app.open('transactions');
  await rowSays('E2E BOOKSHOP', '\u2212£12.50');
  assert.equal(await page.eval(`[...document.querySelectorAll('#txRoot .row')].filter(row => row.textContent.includes('E2E CAFE')).length`), 2);

  // The same file again: nothing in it is new.
  await preview();
  const again = await app.text('#impRoot');
  assert.match(again, /3 already recorded/);
  assert.equal(await page.eval(`[...document.querySelectorAll('#impRoot [data-tick]')].filter(box => box.checked).length`), 0, 'no row is ticked for import');
  assert.equal(await page.eval(`document.querySelector('#impRoot [data-act="commit"]').disabled`), true);
  await assertSound(page, 'Import preview of a file already imported');
}));

// ── 0.38 ──────────────────────────────────────────────────────────────────────

// The buttons above the list that are in sight, as [words, top, height, aria-expanded].
const actionsInSight = () => app.page.eval(`[...document.querySelectorAll('#txRoot .tx-act > button')].filter(b => b.getBoundingClientRect().height > 0)
  .map(b => { const r = b.getBoundingClientRect(); return [b.textContent.trim(), Math.round(r.top), Math.round(r.height), b.getAttribute('aria-expanded')]; })`);
const focused = () => app.page.eval('document.activeElement === null ? "" : document.activeElement.textContent.trim()');

test('on a phone the list keeps Select and More in one row; More shows the rest, Escape puts them away, and a wide screen shows all four', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(PHONE.width, PHONE.height);
  await app.open('transactions');
  await app.idle();
  let seen = await actionsInSight();
  assert.deepEqual(seen.map(b => b[0]), ['Select', 'More']);
  assert.equal(seen[0][1], seen[1][1], 'one row');
  assert.equal(seen[1][3], 'false');
  await assertSound(page, 'Transactions on a phone, actions folded');

  // More shows the three folded actions under the row, one to a line, each a 44px target, and takes the keyboard to the first.
  await page.click('.tx-act [data-more]');
  await page.locate('.tx-act [data-view="deleted"]');
  seen = await actionsInSight();
  assert.deepEqual(seen.map(b => b[0]), ['Import statement', 'Export', 'Select', 'Recently deleted', 'More']);
  assert.equal(seen[4][3], 'true');
  const folded = [seen[0], seen[1], seen[3]];
  assert.ok(folded.every(b => b[2] >= 44 && b[1] > seen[2][1]), 'each folded action is under the row and 44px tall');
  assert.equal(new Set(folded.map(b => b[1])).size, 3, 'one to a line');
  assert.equal(await focused(), 'Import statement');
  await assertSound(page, 'Transactions on a phone, More open');

  // Escape puts them away and the keyboard is back on More; Enter on it shows them again.
  await page.press('Escape');
  await page.waitFor(`document.querySelector('.tx-act [data-more]').getAttribute('aria-expanded') === 'false'`, { message: 'More to close' });
  assert.deepEqual((await actionsInSight()).map(b => b[0]), ['Select', 'More']);
  assert.equal(await focused(), 'More');
  await page.press('Enter');
  await page.locate('.tx-act [data-view="deleted"]');
  await page.press('Tab');
  assert.equal(await focused(), 'Export');

  // Choosing one of them does what it did before, and they are folded again afterwards.
  await page.click('.tx-act [data-view="deleted"]');
  await app.says('#view h1', 'Recently deleted');
  await page.click('#txDeletedBack');
  await app.says('#view h1', 'Transactions');
  await app.idle();
  assert.deepEqual((await actionsInSight()).map(b => b[0]), ['Select', 'More']);
  // Export from under More opens the choices, with the keyboard on the first of them.
  await app.action('[data-export="export"]');
  await page.locate('[data-scope="list"]');
  assert.equal(await page.eval('document.activeElement.dataset.scope'), 'list');
  await page.click('#txExportCancel');

  // A wide screen is as it was: all four in one row and no More.
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.idle();
  seen = await actionsInSight();
  assert.deepEqual(seen.map(b => b[0]), ['Import statement', 'Export', 'Select', 'Recently deleted']);
  assert.equal(new Set(seen.map(b => b[1])).size, 1, 'one row');
}));

test('a tap that lands while the screen is drawn again is not lost: in a section and in the navigation', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.open('transactions');
  await app.idle();
  // The press, then the control is replaced by one just like it (what a redraw does), then the release.
  const tapAcross = async selector => {
    const at = await page.locate(selector);
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', buttons: 1, clickCount: 1 });
    await page.eval(`(() => { const old = document.querySelector(${JSON.stringify(selector)}); old.replaceWith(old.cloneNode(true)); })()`);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', buttons: 0, clickCount: 1 });
  };
  await tapAcross('.tx-act [data-mode="select"]');
  await page.locate('#txSel');
  assert.equal(await page.eval(`document.querySelectorAll('label.tx-pick').length > 0`), true);
  await page.click('[data-sel="done"]');

  await tapAcross('#tabNav [data-section="accounts"]');
  await page.waitFor(`document.querySelector('#tabNav [data-section="accounts"][aria-current="page"]') !== null`, { message: 'Accounts to open' });
  await app.settled();
  assert.deepEqual(page.errors, []);
}));
