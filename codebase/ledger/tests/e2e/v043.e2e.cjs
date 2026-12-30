// Version 0.43 in a real browser, against the stand-in on its sample book:
// what the review and the walkthrough of 0.42 left open. Transactions in
// columns on a wide window and stacked on a phone, with another currency said
// under the amount; Escape, the focus after a save, Undo and the bell's list
// from the keyboard; what is waiting to be sent shown in the list, and Edit
// while offline; an import's reason under its row on a phone; Not this one and
// Show the transaction on Recurring; the month through a reload.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { start, attempt, assertSound, PHONE, DESKTOP } = require('./support/harness.cjs');

const SAMPLES = path.resolve(__dirname, '../support/import');
const WIDE = { width: 2000, height: 1100 };

let app;
before(async () => { app = await start({ seed: 'sample' }); await app.signIn(); });
after(() => app?.stop());

const over = page => page.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth');
const focused = page => page.eval(`(() => { const n = document.activeElement; if (n === null || n === document.body) return 'body'; return n.id !== '' ? '#' + n.id : n.tagName.toLowerCase() + [...n.attributes].filter(a => a.name.startsWith('data-')).map(a => '[' + a.name + '=' + a.value + ']').join(''); })()`);
const size = async (page, to) => { await page.setViewport(to.width, to.height); await app.idle(page); };

// ── Transactions in columns ───────────────────────────────────────────────────

// Runs in the page: where the words over the columns and the cells of each row are.
function columnsOf() {
  const seen = node => { const r = node.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const left = node => Math.round(node.getBoundingClientRect().left);
  const right = node => Math.round(node.getBoundingClientRect().right);
  const head = document.querySelector('#txList .rt-head');
  const rows = [...document.querySelectorAll('#txList .card > .row.tap')].filter(row => row.dataset.waiting === undefined);
  return {
    head: head !== null && seen(head),
    words: head === null ? [] : [...head.querySelectorAll('.rt-head-b > span, .rt-head-a')].map(node => node.textContent.trim()),
    headLefts: head === null ? [] : [...head.querySelectorAll('.rt-head-b > span')].map(left),
    headRight: head === null ? 0 : right(head.querySelector('.rt-head-a')),
    rows: rows.map(row => ({
      lefts: [left(row.querySelector('.t')), ...[...row.querySelectorAll('.rt-c')].map(left)],
      cells: [...row.querySelectorAll('.rt-c')].filter(seen).map(node => node.textContent.trim()),
      line: [...row.querySelectorAll('.body > .m:not(.rt-d)')].filter(seen).length,
      right: right(row.querySelector('.amt')),
      height: Math.round(row.getBoundingClientRect().height),
    })),
  };
}

test('Transactions is read in columns from 1280px, under the server\u2019s words for them, and as title, line and amount on a phone', attempt(() => app, async () => {
  const page = app.page;
  for (const to of [DESKTOP, WIDE]) {
    await size(page, to);
    await app.open('transactions');
    const at = await page.call(columnsOf);
    const where = to.width + 'px';
    assert.equal(at.head, true, where + ': the words over the columns are shown');
    assert.deepEqual(at.words, ['Payee or description', 'Category', 'Account', 'Amount'], where);
    assert.ok(at.rows.length >= 5, where + ': the sample month has rows');
    for (const row of at.rows) {
      // Each cell starts where the word over it starts, and every amount ends under "Amount".
      assert.deepEqual(row.lefts, at.headLefts, `${where}: a row's cells are under their words`);
      assert.equal(row.right, at.headRight, `${where}: the amount ends under its word`);
      assert.equal(row.cells.length, 2, where + ': category and account are cells of their own');
      assert.equal(row.line, 0, where + ': the one-line summary is not drawn as well');
      // (Round 5: a name too long for its column takes a second line instead of being cut, so a row is at most a two-line name and its detail.)
      assert.ok(row.height <= 92, `${where}: a row is ${row.height}px tall`);
    }
    assert.ok(at.rows.some(row => row.cells[0] === 'Groceries') && at.rows.some(row => row.cells[1].includes('Everyday Current')), where);
    assert.equal(await over(page), 0, where);
    await assertSound(page, 'Transactions in columns, ' + where);
  }
  // Ticking rows keeps the columns under their words.
  await size(page, DESKTOP);
  await page.click('#txRoot button[data-mode]');
  await page.locate('#txList .rt-head.pick');
  const picking = await page.eval(`(() => { const l = n => Math.round(n.getBoundingClientRect().left); const head = [...document.querySelectorAll('#txList .rt-head-b > span')].map(l);
    const row = document.querySelector('#txList .row.tx-pick'); return { head, row: [l(row.querySelector('.t')), ...[...row.querySelectorAll('.rt-c')].map(l)] }; })()`);
  assert.deepEqual(picking.row, picking.head, 'a selection\u2019s rows are under the same words');
  await page.press('Escape');
  await page.waitFor('document.querySelector("#txList .rt-head.pick") === null', { message: 'the selection to be left' });
  assert.equal(await focused(page), 'button[data-mode=select]', 'Escape leaves the selection and the keyboard is back on Select');

  await size(page, PHONE);
  await app.open('transactions');
  const phone = await page.call(columnsOf);
  assert.equal(phone.head, false, 'no column words on a phone');
  for (const row of phone.rows) { assert.equal(row.cells.length, 0); assert.equal(row.line, 1, 'the one line under the title'); }
  assert.equal(await over(page), 0);
  await assertSound(page, 'Transactions on a phone');
  await size(page, DESKTOP);
}));

test('a row in another currency keeps its own amount and says about what it was in the display currency; the list says what that small print is', attempt(() => app, async () => {
  const page = app.page;
  await size(page, DESKTOP);
  await app.open('transactions');
  const row = await page.eval(`(() => { const row = [...document.querySelectorAll('#txList .row.tap')].find(r => r.textContent.includes('Bazaar Stores')); const amt = row.querySelector('.amt');
    return { amount: amt.firstChild.textContent.trim(), small: [...amt.querySelectorAll('small')].map(n => n.textContent.trim()) }; })()`);
  assert.equal(row.amount, '\u2212\u20b91,250.00');
  assert.equal(row.small.length, 1);
  assert.match(row.small[0], /^\u2248 \u00a3[\d,]+\.\d\d$/);
  // Behind the disclosure over the list since 0.48, shut until asked for; no loose paragraph under the list.
  assert.equal(await page.eval(`document.querySelector('#txList details.how .how-b').textContent.trim()`), 'Totals are in GBP. A row in another currency shows its own amount, with about what that was in GBP on its day under it.');
  assert.equal(await page.eval(`document.querySelector('#txList details.how').open`), false);
  assert.equal(await page.eval(`document.querySelector('#txList .tx-conv')`), null);
  // A row in the display currency says nothing more.
  assert.equal(await page.eval(`[...document.querySelectorAll('#txList .row.tap')].find(r => r.textContent.includes('Market Hall')).querySelectorAll('.amt small').length`), 0);
  // Search by the amount and by the account (the server's search).
  await page.fill('#txQ', '1,250');
  await page.waitFor(`document.querySelectorAll('#txList .card > .row.tap').length === 1`, { message: 'the search to narrow the list to one row' });
  await app.says('#txList', 'Bazaar Stores');
  await page.fill('#txQ', 'rupee');
  await page.waitFor(`document.querySelectorAll('#txList .card > .row.tap').length === 1 && document.getElementById('txList').textContent.includes('Bazaar Stores')`, { message: 'the search by account' });
  await page.fill('#txQ', '');
  await page.waitFor(`document.querySelectorAll('#txList .card > .row.tap').length >= 5`, { message: 'the whole month again' });
}));

// ── Keyboard ──────────────────────────────────────────────────────────────────

test('Escape closes an open row and gives it the focus back, on Transactions and on Categories; in the form it is Cancel', attempt(() => app, async () => {
  const page = app.page;
  await size(page, DESKTOP);
  for (const [key, root] of [['transactions', '#txList'], ['categories', '#catList']]) {
    await app.open(key);
    await page.eval(`document.querySelector('${root} .row.tap').focus()`);
    await page.press('Enter');
    await page.waitFor(`document.querySelectorAll('${root} .row.tap[aria-expanded="true"]').length === 1`, { message: key + ': the row to open' });
    await page.press('Tab');
    assert.equal(await page.eval(`document.activeElement.closest('.row-acts') !== null`), true, key + ': Tab goes to the row\u2019s actions');
    await page.press('Escape');
    await page.waitFor(`document.querySelectorAll('${root} .row.tap[aria-expanded="true"]').length === 0`, { message: key + ': Escape to close the row' });
    assert.equal(await page.eval(`document.activeElement.matches('${root} .row.tap')`), true, key + ': the row has the focus again, not the page');
  }
  // The form: Escape leaves it as Cancel does, back to the list it was opened from.
  await app.open('transactions');
  await app.newTransaction();
  await app.says('#view h1', 'New transaction');
  await page.press('Escape');
  await app.says('#view h1', 'Transactions');
  await assertSound(page, 'Transactions after Escape left the form');
}));

test('after a save the keyboard is on what was used, not on the page: an Insights range, a Budget target, a setting', attempt(() => app, async () => {
  const page = app.page;
  await size(page, DESKTOP);
  await app.open('insights');
  // The range is a dropdown since 0.46: chosen with the keyboard on it, and the keyboard is still on it when the answer is drawn.
  await page.eval(`document.getElementById('insSpan').focus()`);
  await page.choose('#insSpan', '7d');
  await page.waitFor(`document.querySelector('#insSpan')?.value === '7d' && document.querySelector('.ins-wait') === null`, { message: 'the range to be chosen' });
  await app.idle();
  assert.equal(await page.eval('document.activeElement?.id ?? ""'), 'insSpan');

  await app.open('budget');
  await page.eval(`document.getElementById('budAmount').focus()`);
  await page.type('25');
  await page.press('Enter');
  await app.toast('Target for');
  await app.idle();
  await page.waitFor(`document.activeElement !== null && document.activeElement.id === 'budAmount'`, { message: 'the amount field to have the focus after the save' });

  await app.openSettings('general');
  await page.eval(`document.querySelector('button[data-edit="display_currency"]').focus()`);
  await page.press('Enter');
  await page.locate('#setValue');
  await page.eval(`document.getElementById('setSave').focus()`);
  await page.press('Enter');
  await app.toast('Saved.');
  await page.waitFor(`document.activeElement !== null && document.activeElement.matches('button[data-edit="display_currency"]')`, { message: 'the Change button to have the focus after the save' });
}));

test('Undo is the next Tab stop while its message is up, and Tab never leaves the list the bell opens', attempt(() => app, async () => {
  const page = app.page;
  await size(page, DESKTOP);
  await app.open('transactions');
  const before = await page.eval(`document.querySelectorAll('#txList .card > .row.tap').length`);
  await page.eval(`[...document.querySelectorAll('#txList .row.tap')].find(r => r.textContent.includes('Market Hall')).focus()`);
  await page.press('Enter');
  await page.locate('#txList [data-act="delete"]');
  await page.eval(`document.querySelector('#txList [data-act="delete"]').focus()`);
  await page.press('Enter');
  await page.locate('#txList [data-act="yes"]');
  await page.eval(`document.querySelector('#txList [data-act="yes"]').focus()`);
  await page.press('Enter');
  await app.toast('Deleted.');
  await page.waitFor(`document.querySelectorAll('#txList .card > .row.tap').length === ${before - 1}`, { message: 'the row to go' });
  await page.press('Tab');
  assert.equal(await focused(page), '#msgAction', 'one Tab reaches Undo');
  await page.press('Enter');
  await page.waitFor(`document.querySelectorAll('#txList .card > .row.tap').length === ${before}`, { message: 'the row to come back' });

  await page.eval(`document.getElementById('attentionBell').focus()`);
  await page.press('Enter');
  await page.waitFor('document.getElementById("attentionDialog").open', { message: 'the bell\u2019s list to open' });
  for (let i = 0; i < 14; i++) {
    await page.press('Tab', { shift: i >= 7 });
    assert.equal(await page.eval(`document.getElementById('attentionDialog').contains(document.activeElement)`), true, `press ${i + 1}: the focus left the list`);
  }
  await page.press('Escape');
  await page.waitFor('!document.getElementById("attentionDialog").open');
  assert.equal(await focused(page), '#attentionBell');
}));

// ── Offline ───────────────────────────────────────────────────────────────────

test('offline: what was saved on this device is in the list, marked as waiting, and Edit says it needs a connection instead of opening a screen that cannot load', attempt(() => app, async () => {
  const page = app.page;
  await size(page, DESKTOP);
  await app.open('transactions');
  await app.newTransaction();
  await page.click('#addCancel');
  await app.says('#view h1', 'Transactions');
  const created = app.calls('create_transaction').length;

  await app.setOffline(true);
  // Edit on a row that is on screen: the list stays, and says why.
  await page.click('#txList .row.tap', 'Corner Grocer');
  await page.click('#txList [data-act="edit"]');
  await app.toast('offline');
  assert.equal(await app.text('#view h1'), 'Transactions', 'the list is still in front');

  await app.newTransaction();
  await page.fill('#addAmount', '7.25');
  await page.fill('#addDescription', 'E2E waiting coffee');
  await page.click('#addSave');
  await app.says('#addFlash', 'Saved on this device.');
  await page.click('#addCancel');
  await app.says('#view h1', 'Transactions');
  await page.locate('#txWaiting .row.tx-wait');
  const waiting = await app.text('#txWaiting');
  assert.ok(waiting.includes('E2E waiting coffee') && waiting.includes('7.25') && /waiting/i.test(waiting), waiting);
  assert.equal(app.calls('create_transaction').length, created, 'nothing reached the backend');
  // It is in no total: the month's summary is as it was.
  await assertSound(page, 'Transactions with one waiting row');
  for (const to of [PHONE, DESKTOP]) { await size(page, to); assert.equal(await over(page), 0, to.width + 'px'); }
  // The row opens the list it can be sent or discarded from.
  await page.eval(`document.querySelector('#txWaiting .row.tx-wait').focus()`);
  await page.press('Enter');
  await page.waitFor('document.getElementById("outboxDialog").open', { message: 'the waiting list to open' });
  await page.press('Escape');
  await page.waitFor('!document.getElementById("outboxDialog").open');

  await app.setOffline(false);
  await app.toast('The waiting transaction was sent.');
  await page.waitFor('document.getElementById("txWaiting") === null', { message: 'the waiting block to go' });
  await app.says('#txList', 'E2E waiting coffee');
  assert.equal(app.calls('create_transaction').length, created + 1);
}));

// ── Import: the reason under its row on a phone ───────────────────────────────

test('an import preview on a phone shows each refused row\u2019s reason under the row, inside the window; a wide window keeps the Why column', attempt(() => app, async () => {
  const page = app.page;
  await size(page, DESKTOP);
  await app.open('transactions');
  await app.action('[data-go="import"]');
  await app.says('#view h1', 'Import');
  await page.choose('#impType', 'transactions');
  await page.locate('#impFile');
  await page.setFiles('#impFile', [path.join(SAMPLES, '6-with-mistakes.csv')]);
  await page.waitFor('document.getElementById("impPreview").disabled === false', { message: 'the file to be read' });
  await page.click('#impPreview');
  await page.locate('#impTable');
  const shown = () => page.eval(`(() => { const seen = n => { const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const width = document.documentElement.clientWidth;
    const under = [...document.querySelectorAll('#impTable .imp-reason')].filter(seen);
    return { column: [...document.querySelectorAll('#impTable td.imp-why')].filter(seen).length, under: under.length,
      reasons: [...document.querySelectorAll('#impTable td.imp-why')].filter(n => n.textContent.trim() !== '').length,
      inside: under.every(n => { const r = n.getBoundingClientRect(); return r.left >= 0 && r.right <= width; }), first: under.length === 0 ? '' : under[0].textContent.trim(),
      over: document.documentElement.scrollWidth - width }; })()`);
  const wide = await shown();
  assert.deepEqual([wide.column, wide.under, wide.over], [13, 0, 0], 'a wide window: the column, and no second line');
  assert.ok(wide.reasons >= 10, 'most rows of this file are refused: ' + wide.reasons);
  await size(page, PHONE);
  const phone = await shown();
  assert.deepEqual([phone.column, phone.under, phone.inside, phone.over], [0, wide.reasons, true, 0], JSON.stringify(phone));
  assert.ok(phone.first.length > 10, phone.first);
  // Still in sight after the table is scrolled sideways to read its columns.
  await page.eval(`(() => { const s = document.getElementById('impTable').closest('.scroll') ?? document.getElementById('impTable').parentElement; s.scrollLeft = 400; })()`);
  assert.equal((await shown()).inside, true, 'the reason stays in the window while the columns scroll');
  await assertSound(page, 'Import preview on a phone');
  await size(page, DESKTOP);
  await page.click('[data-act="reset"]');
}));

// ── Recurring: Not this one, Show the transaction; the month is kept ──────────

test('Not this one expects the occurrence again and Undo takes it back; Show the transaction opens that row; a phone shows a long line whole', attempt(() => app, async () => {
  const page = app.page;
  await size(page, DESKTOP);
  await app.open('recurring');
  const row = `.rec-list .row.tap[data-open$=":2026-12-01"]`;
  await app.says(row, 'ecorded');
  await page.click(row);
  await page.locate('.rec-list [data-act="unlink"]');
  assert.equal(await app.text('.rec-list [data-act="unlink"]'), 'Not this one');
  await page.eval(`document.querySelector('.rec-list [data-act="unlink"]').focus()`);
  await page.press('Enter');
  await app.toast('is expected again for 1 Dec 2026');
  await page.waitFor(`document.querySelector('${row}').closest('.rec-item').querySelector('[data-confirm]') !== null`, { message: 'Confirm to be offered again' });
  assert.equal(app.calls('unlink_recurring').length, 1);
  assert.equal(await page.eval(`document.activeElement.matches('${row}')`), true, 'the row has the focus after the change');
  // It holds through a reload.
  await page.reload();
  await app.settled();
  await app.open('recurring');
  assert.equal(await page.eval(`document.querySelector('${row}').closest('.rec-item').querySelector('[data-confirm]') !== null`), true, 'still expected after a reload');
  assert.deepEqual([app.calls('unlink_recurring')[0].body.date, app.calls('unlink_recurring')[0].body.id.length > 10], ['2026-12-01', true]);

  // Show the transaction on a recorded row: Transactions, with that row open and in sight.
  const rent = `.rec-list .row.tap[data-open$=":2026-12-02"]`;
  await page.click(rent);
  await page.locate('.rec-list [data-show]');
  assert.equal(await app.text('.rec-list [data-show]'), 'Show the transaction');
  await page.click('.rec-list [data-show]');
  await app.says('#view h1', 'Transactions');
  await page.waitFor(`document.querySelectorAll('#txList .row.tap[aria-expanded="true"]').length === 1`, { message: 'the transaction\u2019s row to be open' });
  await app.says('#txList .row.tap[aria-expanded="true"]', 'Example Lettings');
  assert.equal(await page.eval(`(() => { const r = document.querySelector('#txList .row.tap[aria-expanded="true"]').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()`), true, 'the row is in the window');

  // A phone: the line under the name is read whole, on up to three lines, and is never cut to one with an ellipsis (round 5; it was one line until 0.51).
  await size(page, PHONE);
  await app.open('recurring');
  const lines = await page.eval(`[...document.querySelectorAll('.rec-list .rec-item:not(.open) .row .m')].filter(n => n.getBoundingClientRect().height > 0).map(n => ({ height: Math.round(n.getBoundingClientRect().height), cut: n.scrollWidth > n.clientWidth + 1 || getComputedStyle(n).whiteSpace === 'nowrap' }))`);
  assert.ok(lines.length >= 2 && lines.every(line => line.height <= 62 && line.cut === false), 'each line is whole, on three lines at the most: ' + JSON.stringify(lines));
  assert.equal(await over(page), 0);
  await size(page, DESKTOP);
}));

test('Undo in the message takes Not this one back', attempt(() => app, async () => {
  const page = app.page;
  await size(page, DESKTOP);
  await app.open('recurring');
  const row = `.rec-list .row.tap[data-open$=":2026-12-02"]`;
  await app.says(row, 'ecorded');
  // (The row may still be open from the test before.)
  if (await page.eval(`document.querySelector('.rec-list [data-act="unlink"]') === null`)) await page.click(row);
  await page.click('.rec-list [data-act="unlink"]');
  await app.toast('is expected again for 2 Dec 2026');
  await page.click('#msgAction');
  await page.waitFor(`document.querySelector('${row}').textContent.includes('recorded')`, { message: 'the row to be recorded again' });
  assert.equal(app.calls('rematch_recurring').length, 1);
}));

test('the month chosen stays from screen to screen, and opening the app again starts from the current one (0.67)', attempt(() => app, async () => {
  const page = app.page;
  await size(page, DESKTOP);
  await app.open('transactions');
  await page.click('#monthPrev');
  await page.waitFor(`document.getElementById('monthPick').value === '2026-11'`, { message: 'November to be chosen' });
  await app.idle();
  await app.open('budget');
  await app.settled();
  assert.equal(await page.eval(`document.getElementById('monthPick').value`), '2026-11');
  await page.eval(`localStorage.setItem('lg_month', '{"month":"2026-11","current":"2026-12"}')`);
  await page.reload();
  await app.settled();
  assert.equal(await page.eval(`localStorage.getItem('lg_month')`), null);
  await page.waitFor(`document.getElementById('monthPick').value === '2026-12'`, { message: 'December again' });
  await app.idle();
}));

// ── Categories and Home on a very wide window ─────────────────────────────────

test('at 2000px no group of categories is parted between two columns, and Home ends its boxes together', attempt(() => app, async () => {
  const page = app.page;
  await size(page, WIDE);
  await app.open('categories');
  const parted = await page.eval(`[...document.querySelectorAll('#catList .cat-group')].filter(group => { const box = group.getBoundingClientRect(); return [...group.children].some(n => { const r = n.getBoundingClientRect(); return r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1; }); }).length`);   // (its subcategories stand indented under the heading since 0.55, so each is held to the group's own box)
  assert.ok(await page.eval(`document.querySelectorAll('#catList .cat-group').length`) >= 10);
  assert.equal(parted, 0, 'a heading stays with its rows');
  assert.ok(await page.eval(`new Set([...document.querySelectorAll('#catList .cat-group')].map(n => Math.round(n.getBoundingClientRect().left))).size`) >= 2, 'the list runs in columns');

  await app.open('home');
  const home = await page.eval(`(() => { const b = s => document.querySelector(s).getBoundingClientRect();
    const hero = b('.home-hero'), tiles = b('.home-tiles'), low = b('.home-low'), view = b('#view');
    return { gap: Math.round(Math.abs(hero.bottom - tiles.bottom)), under: Math.round(low.top - hero.bottom), full: Math.round(view.right - low.right), over: document.documentElement.scrollWidth - document.documentElement.clientWidth }; })()`);
  assert.ok(home.gap <= 1, `the two boxes end ${home.gap}px apart`);
  assert.ok(home.under >= 0 && home.under <= 60 && home.full <= 1, JSON.stringify(home));
  assert.equal(home.over, 0);
  await assertSound(page, 'Home at 2000px');
  await size(page, DESKTOP);
}));
