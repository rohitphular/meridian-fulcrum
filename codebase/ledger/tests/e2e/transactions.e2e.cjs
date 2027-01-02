// Transactions, end to end in a real browser against the stand-in: one is
// added through the form with real key presses, seen in the list and in
// Home's figures, edited and deleted for good; two are changed at once; the list is
// exported to a real file; and a statement file is imported, twice.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { start, attempt, openMenu, assertSound, PHONE, DESKTOP, WIDE } = require('./support/harness.cjs');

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
  test(`add, list, edit and delete at ${size.width}px`, attempt(() => app, async () => {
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
    await page.waitFor(`document.activeElement?.matches('#txRoot .ph-acts > button.primary, #dock [data-section="add"]') === true && document.activeElement.getClientRects().length > 0`, { message: 'New transaction to have the focus' });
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
    // The Ref the app gave it is under the title (1.19).
    assert.match(await app.text('#view .sub'), /^Ref A\d{4}-\d{3}$/);
    await assertSound(page, 'Edit transaction');
    // The tab is named as the page reads: an edit is not "Add transaction" (0.37).
    assert.equal(await page.eval('document.title'), 'Edit transaction \u00b7 Transactions \u00b7 Ledger');
    await page.fill('#addAmount', '45.50');
    await page.click('#addSave');
    await app.toast('Changes saved');
    await rowSays(name, '\u2212£45.50');
    assert.equal(await page.eval('document.title'), 'Transactions \u00b7 Ledger');

    // Delete: it asks, says it is final, and there is no way back (0.74).
    await page.click('.row.tap', name);
    await page.click('[data-act="delete"]');
    await rowGone('no such row');
    assert.match(await app.text('#txRoot .tx-ask'), /^Delete this transaction\? This cannot be undone\.$/);
    await assertSound(page, 'Delete, asked');
    await page.click('[data-act="keep"]');
    await page.click('.row.tap', name);
    await deleteRow(name);
    assert.equal(await page.eval(`(() => { const b = document.getElementById('msgAction'); return b === null || b.hidden || b.getClientRects().length === 0; })()`), true, 'the message has no Undo');
    await page.click('#dock [data-section="home"], #tabNav [data-section="home"]').catch(() => app.open('home'));
    await app.open('transactions');
    await rowGone(name);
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
  const buttons = await page.eval(`[...document.querySelectorAll('#txRoot .ph-acts > button, #txRoot .tx-act button')].filter(b => b.getBoundingClientRect().height > 0).map(b => [b.textContent.trim(), b.classList.contains('primary')])`);
  assert.deepEqual(buttons, [['New transaction', true], ['Import statement', false], ['Export', false], ['Select', false]]);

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

test('on a phone the + of the dock opens the form with Transactions current, and the list has only Select beside its title', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(PHONE.width, PHONE.height);
  await app.open('home');
  const dock = await page.eval(`[...document.querySelectorAll('#dock button')].map(b => [b.dataset.section ?? b.id, b.textContent.trim(), b.classList.contains('fab')])`);
  assert.deepEqual(dock, [['home', 'Home', false], ['transactions', 'Transactions', false], ['add', 'New', true], ['budget', 'Budget', false], ['moreToggle', 'More', false]]);
  assert.equal(await page.eval(`document.querySelector('#dock [data-section="add"]').title`), 'New transaction');
  await page.click('#dock [data-section="add"]');
  await app.says('#view h1', 'New transaction');
  await app.settled();
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('#dock [aria-current="page"]')].map(b => b.dataset.section)`), ['transactions']);
  await assertSound(page, 'New transaction on a phone');
  // The dock's Transactions shows the list; New transaction is the dock's alone (0.71).
  await page.click('#dock [data-section="transactions"]');
  await app.says('#view h1', 'Transactions');
  await app.idle();
  const seen = await actionsInSight();
  assert.deepEqual(seen.map(b => b[0]), ['Select']);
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
  // On a phone the line under a title holds the description already: it is not said again below it (0.79).
  await page.setViewport(PHONE.width, PHONE.height);
  const twice = `[...document.querySelectorAll('#txRoot .tx-pick')].filter(row => (row.querySelector('.rt-d')?.textContent ?? '') !== '').map(row => row.querySelector('.rt-d').checkVisibility())`;
  const details = await page.eval(twice);
  assert.ok(details.length > 0, 'a row with a description is in the list');
  assert.ok(details.every(shown => shown === false), 'a description is said once on a phone');
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  assert.ok((await page.eval(twice)).every(Boolean), 'a description stands under its title on a wide screen');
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
  assert.equal(name, '0-2026-12-transactions.csv');
  const bytes = fs.readFileSync(path.join(app.downloads, name));
  assert.deepEqual([...bytes.subarray(0, 3)], [0xEF, 0xBB, 0xBF], 'the file starts with a byte order mark, so Excel reads it as UTF-8');
  const lines = bytes.subarray(3).toString('utf8').split('\r\n');
  assert.match(lines[0], /^Ref,Date,Account,Type,Category group,Category,Payee,Description,Amount,For,Other account,Other amount,Project$/);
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
const actionsInSight = () => app.page.eval(`[...document.querySelectorAll('#txRoot .ph-acts > button, #txRoot .tx-act button')].filter(b => b.getBoundingClientRect().height > 0)
  .map(b => { const r = b.getBoundingClientRect(); return [b.textContent.trim(), Math.round(r.top), Math.round(r.height), b.getAttribute('aria-expanded')]; })`);
const focused = () => app.page.eval('document.activeElement === null ? "" : document.activeElement.textContent.trim()');

test('on a phone Select stands in the title row as an icon; a wide screen shows all four actions in words', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(PHONE.width, PHONE.height);
  await app.open('transactions');
  await app.idle();
  let seen = (await actionsInSight()).filter(b => b[0] !== 'New transaction');
  assert.deepEqual(seen.map(b => b[0]), ['Select']);
  const at = await page.eval(`(() => { const b = document.querySelector('.tx-act [data-mode="select"]').getBoundingClientRect(), h = document.querySelector('#view h1').getBoundingClientRect(); return { w: b.width, h: b.height, beside: b.top < h.bottom && b.left > h.right - 1, right: innerWidth - b.right }; })()`);
  assert.ok(at.w === 44 && at.h >= 44 && at.beside && at.right >= 0 && at.right <= 20, JSON.stringify(at));
  await assertSound(page, 'Transactions on a phone');
  await page.click('.tx-act [data-mode="select"]');
  await page.locate('#txSel');
  await page.click('[data-sel="done"]');
  await app.idle();
  assert.equal(await focused(), 'Select');

  // A wide screen: New transaction in the title's row, then the three others in one row of their own.
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.idle();
  seen = await actionsInSight();
  assert.deepEqual(seen.map(b => b[0]), ['New transaction', 'Import statement', 'Export', 'Select']);
  assert.equal(new Set(seen.slice(1).map(b => b[1])).size, 1, 'one row');
  assert.ok(seen[0][1] < seen[1][1], 'New transaction is above them, beside the title');
}));

for (const size of [DESKTOP, PHONE]) test(`Show Transactions on an account opens its own list at ${size.width}px, and the way back is there`, attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(size.width, size.height);
  await app.open('accounts');
  await app.idle();
  // (The row may still be open from the size before.)
  if (await page.eval(`document.querySelector('#accRoot [data-act="transactions"]') === null`)) await openMenu(page, '#accRoot', 'Everyday Current');
  await assertSound(page, 'an open account');
  assert.equal(await app.text('#accRoot [data-act="transactions"]'), 'Transactions');
  await page.click('#accRoot [data-act="transactions"]');
  await app.says('#view h1', 'Transactions');
  await app.idle();
  const asked = app.calls('view_transactions').at(-1);
  assert.match(asked.body.group, /^account:/);
  assert.match(await app.text('#txRoot .ph .sub'), /\d+ transactions? .* in \u00a3[\d,]+ .* out \u00a3[\d,]+/);
  assert.match(await app.text('#txList .chips, #txList .fil, #txList'), /Everyday Current/);
  await assertSound(page, 'the list of one account');
  await page.eval('history.back()');
  await app.says('#view h1', 'Accounts');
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

for (const size of [DESKTOP, PHONE]) {
  test(`every month is searched at once, those that have left the sheet too, at ${size.width}px`, async () => {
    const own = await start({ width: size.width, height: size.height });
    try {
      const { leaveSheet } = require('../support/older.cjs');
      const { moved } = leaveSheet(own.standIn.runtime);
      assert.ok(moved >= 4, String(moved));
      await own.signIn();
      await own.open('transactions');
      const page = own.page;
      assert.equal(await page.eval('document.getElementById("monthPick").hidden'), false);
      await page.fill('#txQ', 'grocer');
      await page.waitFor(`(rows => rows.length > 0 && rows.every(row => /grocer/i.test(row.textContent)))([...document.querySelectorAll('#txList .row')])`, { message: 'this month, searched' });
      const count = () => page.eval(`Number(/^\\d+/.exec(document.querySelector('#txRoot .ph .sub').textContent)[0])`);
      const inMonth = await count();
      await page.eval(`(() => { const s = document.getElementById('txSpan'); s.value = 'all'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await page.waitFor(`document.querySelectorAll('#txList .day').length >= 4 && /20\\d\\d/.test(document.querySelector('#txList .day span').textContent)`, { message: 'days of several months, each with its year' });
      assert.ok(await count() >= inMonth + 4, 'the months before are in it');
      assert.equal(await page.eval('document.getElementById("txQ").value'), 'grocer', 'what was searched for stays');
      assert.equal(await page.eval('document.getElementById("monthPick").hidden'), true, 'the month in the header says nothing about this list');
      // The oldest has left the sheet: it opens, says why it cannot be changed, and offers only the way to what it is linked to.
      await page.eval(`[...document.querySelectorAll('#txList .row.tap')].at(-1).click()`);
      await page.waitFor(`/it can be read here, not changed/.test(document.querySelector('#txList .row-acts')?.textContent ?? '')`, { message: 'why it cannot be changed' });
      assert.equal(await page.eval(`document.querySelectorAll('#txList .row-acts button:not([data-jump])').length`), 0);
      await assertSound(page, 'Transactions, all months');
      // Another screen and back: still every month. One month again: the header's month is back.
      await own.open('home');
      assert.equal(await page.eval('document.getElementById("monthPick").hidden'), false);
      await own.open('transactions');
      await page.waitFor(`document.getElementById('txSpan')?.value === 'all' && document.getElementById('monthPick').hidden === true`, { message: 'still all months' });
      await page.eval(`(() => { const s = document.getElementById('txSpan'); s.value = ''; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await page.waitFor(`document.getElementById('monthPick').hidden === false && document.querySelectorAll('#txList .day').length <= 3`, { message: 'one month again' });
      assert.equal(await count(), inMonth);
    } finally { await own.stop(); }
  });
}
