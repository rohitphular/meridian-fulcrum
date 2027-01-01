// 0.66 in a real browser: the fields with a list of their own. Who for ticks
// several without closing, Payee picks or adds a name by hand and by keyboard,
// neither moves the form nor saves it, and both are sound at every width.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, assertSound, DESKTOP } = require('./support/harness.cjs');

let app;
const at = id => app.page.eval(`(() => { const n = document.getElementById(${JSON.stringify(id)}); return n === null ? null : { hidden: n.hidden, text: n.textContent, value: n.value ?? null }; })()`);
const names = () => app.page.eval(`[...document.querySelectorAll('#addPayeeList button')].map(row => row.textContent.trim())`);
const form = async () => { await app.open('transactions'); await app.newTransaction(); await app.settled(); };

before(async () => { app = await start({}); await app.signIn(); await app.page.setViewport(DESKTOP.width, DESKTOP.height); });
after(async () => { await app?.stop(); });

test('Who for is one shut field: opened, it ticks several and says them; Escape and a press elsewhere shut it; what is saved is who was ticked', attempt(() => app, async () => {
  const page = app.page;
  await form();
  assert.equal((await at('addWho')).hidden, true, 'nobody is listed before it is asked for');
  // Measured in the page, not the window: a press scrolls its button to the middle first.
  const height = () => page.eval(`document.getElementById('addForm').getBoundingClientRect().height`);
  await page.click('#addMore > summary'); await app.settled();   // it is behind "More details" (1.1)
  const was = await height();
  await page.click('#addWhoOpen');
  assert.equal((await at('addWho')).hidden, false);
  assert.equal(await height(), was, 'the form does not move');
  await page.click('#addWho [data-who]:nth-child(2)');
  await page.click('#addWho [data-who]:nth-child(3)');
  assert.deepEqual([(await at('addWho')).hidden, (await at('addWhoSaid')).text.split(', ').length], [false, 3], 'it stays open for the next one');
  await page.click('#addWho [data-who]:nth-child(1)');
  assert.match((await at('addWhoHint')).text, /50%.*50%/);
  await page.press('Escape');
  assert.deepEqual([(await at('addWho')).hidden, await page.eval('document.activeElement.id')], [true, 'addWhoOpen'], 'Escape shuts the list and leaves the form');
  await page.press('ArrowDown');
  await page.click('#addWhoOpen');
  await page.click('#addDescription');
  assert.equal((await at('addWho')).hidden, true, 'a press elsewhere shuts it');
  const people = await page.eval(`[...document.querySelectorAll('#addWho [aria-checked="true"]')].map(row => row.dataset.who).sort()`);
  await page.fill('#addAmount', '10');
  await page.click('#addSave');
  await app.says('#view h1', 'Transactions');   // saved, and back on the list
  await app.settled();
  const [head, ...saved] = app.standIn.runtime.sheets.find(tab => tab.name === 'transaction_beneficiaries').rows;
  const of = row => Object.fromEntries(head.map((name, i) => [name, row[i]]));
  const last = of(saved.at(-1)).transaction_id;
  assert.equal(people.length, 2);
  assert.deepEqual(saved.map(of).filter(row => row.transaction_id === last).map(row => row.beneficiary_key).sort(), people);
}));

test('Payee: a press shows them all, typing narrows them, the arrows and Enter pick one and do not save, a new name is offered as new', attempt(() => app, async () => {
  const page = app.page;
  await form();
  const saved = app.calls('create_transaction').length;
  await page.click('#addPayee');
  assert.ok((await names()).length > 3);
  await page.fill('#addPayee', 'corner');
  assert.deepEqual([(await names())[0], (await names()).at(-1)], ['Corner Grocer', 'Add \u201ccorner\u201d as a new payee']);
  await page.press('ArrowDown');
  assert.equal(await page.eval(`document.getElementById(document.getElementById('addPayee').getAttribute('aria-activedescendant')).textContent.trim()`), 'Corner Grocer');
  await page.press('Enter');
  await app.says('#addPayeeHint', 'Existing payee: Corner Grocer');
  await app.settled();
  assert.deepEqual([(await at('addPayee')).value, (await at('addPayeeList')).hidden, app.calls('create_transaction').length], ['Corner Grocer', true, saved]);
  await page.fill('#addPayee', 'Quayside Books');
  await page.click('#addPayeeList button:last-child');
  await app.settled();
  assert.deepEqual([(await at('addPayee')).value, (await at('addPayeeList')).hidden], ['Quayside Books', true]);
  // Escape with the list open leaves the form where it is; the next one is the form's own.
  await page.click('#addPayee');
  await page.press('Escape');
  assert.notEqual(await at('addForm'), null);
  assert.equal((await at('addPayeeList')).hidden, true);
}));

test('both lists are inside the window and sound from 320px to 1800px; the payee of a recurring transaction is the same field', attempt(() => app, async () => {
  const page = app.page;
  await form();
  for (const width of [320, 390, 768, 1280, 1800]) {
    await page.setViewport(width, 800);
    for (const [open, list] of [['addPayee', 'addPayeeList'], ['addWhoOpen', 'addWho']]) {
      await page.eval(`document.getElementById(${JSON.stringify(open)}).scrollIntoView({ block: 'center' })`);
      await page.click('#' + open);
      const box = await page.eval(`(() => { const r = document.getElementById(${JSON.stringify(list)}).getBoundingClientRect(); return [r.left >= 0, r.right <= document.documentElement.clientWidth, r.top >= 0, r.height > 40]; })()`);
      assert.deepEqual(box, [true, true, true, true], `${list} at ${width}px`);
      await assertSound(page, `${list} at ${width}px`);
      await page.press('Escape');
    }
  }
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.open('recurring');
  await page.click('#recAdd');
  await page.locate('#recPayee');
  await page.click('#recPayee');
  assert.equal(await page.eval(`document.getElementById('recPayeeList').hidden`), false);
}));

test('on a phone with the keyboard up, the list is in what is left of the screen; a tap on plain page shuts it', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(390, 844);
  await form();
  // (With its details open the form is long enough to put the field in the middle, as a phone does when its keyboard comes up.)
  await page.click('#addMore > summary'); await app.settled();
  await page.eval(`document.getElementById('addPayee').scrollIntoView({ block: 'center' })`);
  await page.click('#addPayee');
  await page.fill('#addPayee', '');   // a name an earlier test left is one row, not a list
  // Chrome without a window has no keyboard: what a phone says of one is said here.
  await page.eval(`(() => { Object.defineProperty(visualViewport, 'height', { value: 480, configurable: true }); visualViewport.dispatchEvent(new Event('resize')); })()`);
  const box = await page.eval(`(() => { const r = document.getElementById('addPayeeList').getBoundingClientRect(), f = document.getElementById('addPayee').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height, apart: r.bottom <= f.top || r.top >= f.bottom }; })()`);
  assert.ok(box.top >= 0 && box.bottom <= 480 && box.height >= 100 && box.apart, JSON.stringify(box));
  await page.eval(`delete visualViewport.height`);
  await page.eval(`document.querySelector('#view h1').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }))`);
  assert.equal((await at('addPayeeList')).hidden, true);
  await page.setViewport(DESKTOP.width, DESKTOP.height);
}));
