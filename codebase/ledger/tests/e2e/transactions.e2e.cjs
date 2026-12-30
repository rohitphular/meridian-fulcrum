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
const { start, attempt, assertSound, PHONE, DESKTOP, WIDE } = require('./support/harness.cjs');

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

    // Add: the form is opened from Transactions (its New transaction button on a wide window, the + of the dock on
    // a phone); the amount is typed key by key, the category is found in the picker.
    await app.newTransaction();
    assert.equal(await page.eval('document.title'), 'New transaction \u00b7 Transactions \u00b7 Ledger');
    assert.equal(await page.eval('document.activeElement?.id'), 'addAmount', 'the form opens with the keyboard in the amount');
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('[data-section="transactions"]')].map(b => b.getAttribute('aria-current'))`), ['page', 'page'], 'Transactions is the current section in the side bar and in the dock');
    assert.equal(await page.eval(`document.querySelector('#dock [data-section="add"]').getAttribute('aria-current')`), 'false', 'the shortcut is never the current section');
    await assertSound(page, 'New transaction');
    await page.fill('#addAmount', '40.00');
    assert.equal(await page.eval('document.getElementById("addAmount").value'), '40.00');
    await page.click('#addPick');
    await page.locate('#addPickQ');
    await page.type('eating');
    await page.click('[data-pick="eating-out"]');
    await app.says('#addPick', 'Eating out');
    await page.fill('#addDescription', name);
    await page.click('#addSave');
    // Saved: the list is back, with the entry in it, and the keyboard is on the button that opened the form.
    await app.toast('Saved');
    await app.says('#view h1', 'Transactions');
    await rowSays(name, '\u2212£40.00');
    assert.equal(await page.eval('document.title'), 'Transactions \u00b7 Ledger');
    await page.waitFor(`document.activeElement?.matches('#txRoot .ph-acts > button.primary') === true`, { message: 'New transaction to have the focus' });
    assert.equal(app.calls('create_transaction').at(-1).body.from_amount, '40.00');
    assert.equal(app.calls('create_transaction').filter(call => call.body.description === name).length, 1);

    // Home's spending has moved by it.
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
    assert.equal(await page.eval('document.title'), 'Edit transaction \u00b7 Transactions \u00b7 Ledger');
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

// ── 0.39: the form is part of Transactions ────────────────────────────────────

test('New transaction is a button of Transactions, not a section: no Add in the side bar or under More; Cancel and Back return to the list', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.open('transactions');
  await app.idle();
  // The navigation lists no form: not the side bar, and not the More sheet of a phone.
  const listed = await page.eval(`[...document.querySelectorAll('#tabNav [data-section], #moreGrid [data-section]')].map(b => [b.dataset.section, b.textContent.trim()])`);
  assert.equal(listed.some(([key, label]) => key === 'add' || /add|new transaction/i.test(label)), false, JSON.stringify(listed));
  // The first button on the screen, beside the title (0.41), and the screen's one primary button; the others are in the toolbar under it.
  const buttons = await page.eval(`[...document.querySelectorAll('#txRoot .ph-acts > button, #txRoot .tx-act > button')].filter(b => b.getBoundingClientRect().height > 0).map(b => [b.textContent.trim(), b.classList.contains('primary')])`);
  assert.deepEqual(buttons, [['New transaction', true], ['Import statement', false], ['Export', false], ['Select', false], ['Recently deleted', false]]);

  // Opened, the form takes the list's place: one h1, the tab says what it is, Transactions stays current.
  await page.click('#txRoot .ph-acts > button.primary');
  await app.says('#view h1', 'New transaction');
  await app.settled();
  assert.equal(await page.eval('document.getElementById("txRoot")'), null);
  assert.equal(await page.eval('document.getElementById("announcer").textContent'), 'New transaction');
  assert.equal(await page.eval(`document.querySelector('#tabNav [data-section="transactions"]').getAttribute('aria-current')`), 'page');
  assert.equal(await page.eval('localStorage.getItem("lg_section")'), null, 'no screen is remembered: opened again, the app is on Home (0.65)');
  // What is typed is kept when the form is left with Cancel, and nothing is sent.
  const created = app.calls('create_transaction').length;
  await page.fill('#addAmount', '12.34');
  await page.click('#addCancel');
  await app.says('#view h1', 'Transactions');
  await app.settled();
  await page.waitFor(`document.activeElement?.matches('#txRoot .ph-acts > button.primary') === true`, { message: 'New transaction to have the focus after Cancel' });
  assert.equal(app.calls('create_transaction').length, created);
  // Enter on it opens the form again, with the draft; the browser's Back closes it.
  await page.press('Enter');
  await app.says('#view h1', 'New transaction');
  await page.waitFor('document.getElementById("addAmount")?.value === "12.34"', { message: 'the draft to be kept' });
  await page.eval('history.back()');
  await app.says('#view h1', 'Transactions');
  await app.settled();

  // Save and add another keeps the form for the next entry, as every save did before; Save goes back to the list.
  await page.click('#txRoot .ph-acts > button.primary');
  await page.locate('#addSaveMore');
  await page.fill('#addAmount', '3.10');
  await page.fill('#addDescription', 'E2E first of two');
  await page.click('#addSaveMore');
  await app.says('#addFlash', 'Saved');
  await page.waitFor('document.activeElement?.id === "addAmount" && document.activeElement.value === ""', { message: 'the form to be ready for the next entry' });
  assert.equal(await page.eval('document.title'), 'New transaction \u00b7 Transactions \u00b7 Ledger');
  await page.fill('#addAmount', '4.20');
  await page.fill('#addDescription', 'E2E second of two');
  await page.press('Enter');
  await app.says('#view h1', 'Transactions');
  await rowSays('E2E second of two', '\u2212£4.20');
  await rowSays('E2E first of two', '\u2212£3.10');
  assert.equal(app.calls('create_transaction').length, created + 2);
  // The form's place in the history became the list's: Back does not open the form again.
  await page.eval('history.back()');
  await app.idle();
  assert.equal(await app.text('#view h1'), 'Transactions');
  await assertSound(page, 'Transactions after two saves');
}));

test('a save shows the list on the entry\u2019s own month with nothing narrowing it; Repeat and Home open the same form', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.open('transactions');
  // The list is narrowed to something the new entry is not.
  await page.fill('#txQ', 'Corner Grocer');
  await rowGone('Market Hall');
  // Repeat opens the form on a copy; saved, it is in the list although the search would have left it out.
  await page.click('.row.tap', 'Corner Grocer');
  await page.click('[data-act="repeat"]');
  await app.says('#view h1', 'New transaction');
  await page.waitFor('document.getElementById("addAmount")?.value === "54.20"', { message: 'the copy to be in the form' });
  await page.fill('#addDescription', 'E2E repeated');
  await page.fill('#addPayee', 'E2E Repeat Shop');
  await page.click('#addSave');
  await app.says('#view h1', 'Transactions');
  await rowSays('E2E Repeat Shop', '\u2212£54.20');
  assert.equal(await page.eval('document.getElementById("txQ").value'), '', 'the search was cleared so the entry is in sight');
  await rowSays('Market Hall', 'Groceries');
}));

test('on a phone the + of the dock opens the form with Transactions current, and New transaction has a line of its own above Select and More', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(PHONE.width, PHONE.height);
  await app.open('home');
  const dock = await page.eval(`[...document.querySelectorAll('#dock button')].map(b => [b.dataset.section ?? b.id, b.textContent.trim(), b.classList.contains('fab')])`);
  assert.deepEqual(dock, [['home', 'Home', false], ['transactions', 'Transactions', false], ['add', 'New', true], ['accounts', 'Accounts', false], ['moreToggle', 'More', false]]);
  assert.equal(await page.eval(`document.querySelector('#dock [data-section="add"]').title`), 'New transaction');
  await page.click('#dock [data-section="add"]');
  await app.says('#view h1', 'New transaction');
  await app.settled();
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('#dock [aria-current="page"]')].map(b => b.dataset.section)`), ['transactions']);
  await assertSound(page, 'New transaction on a phone');
  // The dock's Transactions shows the list; its primary button is as wide as the screen lets it be.
  await page.click('#dock [data-section="transactions"]');
  await app.says('#view h1', 'Transactions');
  await app.idle();
  const seen = await actionsInSight();
  assert.deepEqual(seen.map(b => b[0]), ['New transaction', 'Select', 'More']);
  assert.ok(seen[0][1] < seen[1][1] && seen[1][1] === seen[2][1], 'New transaction, then Select and More in one row');
  assert.ok(seen.every(b => b[2] >= 44));
  await assertSound(page, 'Transactions on a phone');
  await page.setViewport(DESKTOP.width, DESKTOP.height);
}));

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
  // The list is kept while it is asked for again (0.48): look for Done only once it has been drawn afresh.
  await app.idle();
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
    // The heading is there before the answer (0.52): wait for the form itself, or for the way back to it.
    await page.waitFor('document.getElementById("impFile") !== null || document.querySelector(\'[data-act="reset"]\') !== null', { message: 'Import to be drawn' });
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

// The buttons above the list that are in sight, as [words, top, height, aria-expanded]: the main one beside
// the title (0.41), then the toolbar's.
const actionsInSight = () => app.page.eval(`[...document.querySelectorAll('#txRoot .ph-acts > button, #txRoot .tx-act > button')].filter(b => b.getBoundingClientRect().height > 0)
  .map(b => { const r = b.getBoundingClientRect(); return [b.textContent.trim(), Math.round(r.top), Math.round(r.height), b.getAttribute('aria-expanded')]; })`);
const focused = () => app.page.eval('document.activeElement === null ? "" : document.activeElement.textContent.trim()');

test('on a phone the list keeps Select and More in one row under New transaction; More shows the rest, Escape puts them away, and a wide screen shows all five', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(PHONE.width, PHONE.height);
  await app.open('transactions');
  await app.idle();
  // (New transaction, 0.39, has the line above them: the rest of this test is about the others.)
  const others = async () => (await actionsInSight()).filter(b => b[0] !== 'New transaction');
  let seen = await others();
  assert.deepEqual(seen.map(b => b[0]), ['Select', 'More']);
  assert.equal(seen[0][1], seen[1][1], 'one row');
  assert.equal(seen[1][3], 'false');
  await assertSound(page, 'Transactions on a phone, actions folded');

  // More shows the three folded actions under the row, one to a line, each a 44px target, and takes the keyboard to the first.
  await page.click('.tx-act [data-more]');
  await page.locate('.tx-act [data-view="deleted"]');
  seen = await others();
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
  assert.deepEqual((await others()).map(b => b[0]), ['Select', 'More']);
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
  assert.deepEqual((await others()).map(b => b[0]), ['Select', 'More']);
  // Export from under More opens the choices, with the keyboard on the first of them.
  await app.action('[data-export="export"]');
  await page.locate('[data-scope="list"]');
  assert.equal(await page.eval('document.activeElement.dataset.scope'), 'list');
  await page.click('#txExportCancel');

  // A wide screen shows all of them and no More: New transaction first, in the title's row (0.41), then the
  // four there were in one row of their own, the toolbar's.
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.idle();
  seen = await actionsInSight();
  assert.deepEqual(seen.map(b => b[0]), ['New transaction', 'Import statement', 'Export', 'Select', 'Recently deleted']);
  assert.equal(new Set(seen.slice(1).map(b => b[1])).size, 1, 'one row');
  assert.ok(seen[0][1] < seen[1][1], 'New transaction is above them, beside the title');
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
