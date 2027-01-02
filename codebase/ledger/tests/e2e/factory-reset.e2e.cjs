// Factory reset (0.73) as a person does it, on the made-up copy only: Settings,
// Data, the box, the words and the PIN; Cancel and Escape do nothing; a wrong
// PIN says so and clears nothing; and afterwards every screen is empty, with
// nothing left waiting on the device.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, assertSound, DESKTOP, PHONE, PIN } = require('./support/harness.cjs');

const WORDS = 'CLEAR ALL LEDGER DATA';
let app;
const rows = name => (app.standIn.runtime.sheets.find(tab => tab.name === name)?.rows.length ?? 1) - 1;
const has = selector => app.page.eval(`document.querySelector(${JSON.stringify(selector)}) !== null`);
const open = async () => { await app.openSettings('about'); await app.page.click('#resetOpen'); await app.page.locate('#resetForm'); };

before(async () => { app = await start({}); await app.signIn(); });
after(async () => { await app?.stop(); });

test('the box says what goes; Cancel is where the keyboard starts, and Cancel and Escape clear nothing', attempt(() => app, async () => {
  const page = app.page, before = rows('transactions');
  for (const size of [DESKTOP, PHONE, { width: 320, height: 640 }]) {
    await page.setViewport(size.width, size.height);
    await open();
    assert.match(await app.text('.reset-goes'), new RegExp(`\\d+ transactions? · \\d+ accounts?`));
    assert.equal(await page.eval('document.activeElement.id'), 'resetNo');
    assert.equal(await page.eval(`document.getElementById('resetYes').disabled`), true);
    await assertSound(page, `the reset box at ${size.width}px`);
    await page.click('#resetNo');
    assert.equal(await has('#resetForm'), false);
    await open(); await page.press('Escape');
    await page.waitFor(`document.getElementById('resetForm') === null`, { message: 'Escape to shut the box' });
  }
  assert.equal(rows('transactions'), before);
  assert.equal(app.calls('factory_reset').length, 0);
}));

test('the button answers after something else was changed in the same visit', attempt(() => app, async () => {
  const page = app.page;
  await app.openSettings('about');
  await page.eval(`document.dispatchEvent(new CustomEvent('lg:reload'))`);   // what every saved change does
  await app.settled(page);
  await page.click('#resetOpen');   // the section is in front still: nothing is chosen again
  await page.locate('#resetForm');
  await page.click('#resetNo');
  await page.waitFor(`document.getElementById('resetForm') === null`, { message: 'the box to close' });
}));

test('the button needs the exact words and a PIN; a wrong PIN is said and clears nothing', attempt(() => app, async () => {
  const page = app.page, before = rows('transactions');
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await open();
  const off = () => page.eval(`document.getElementById('resetYes').disabled`);
  await page.fill('#resetWords', 'clear all'); await page.fill('#resetPin', '0001');
  assert.equal(await off(), true);
  await page.fill('#resetWords', WORDS);
  assert.equal(await off(), false);
  await page.click('#resetYes');
  await app.says('#resetForm .msg.err', 'The PIN is not right');
  assert.deepEqual([rows('transactions'), await page.eval(`document.getElementById('resetPin').value`)], [before, '']);
  assert.equal(await page.eval(`JSON.stringify({ ...localStorage, ...sessionStorage }).includes('0001')`), false, 'the PIN is kept nowhere');
}));

test('with the words and the PIN everything goes, on the sheet and on this device, and the app starts from empty', attempt(() => app, async () => {
  const page = app.page;
  await page.eval(`localStorage.setItem('lg_outbox', JSON.stringify([{ body: { action: 'create_transaction', request_id: '6f1c1a52-0d5e-4d0c-9d3b-2f5a4c1e7a10' }, refused: 'No.' }]))`);
  await page.fill('#resetWords', WORDS);
  await page.fill('#resetPin', PIN);
  await page.click('#resetYes');
  await page.waitFor(`document.getElementById('resetForm') === null && document.body !== null && localStorage.getItem('lg_outbox') === null`, { message: 'the reset to be done' });
  await app.settled();
  for (const name of ['transactions', 'accounts', 'payees', 'budgets', 'projects', 'goals']) assert.equal(rows(name), 0, name);
  await app.openSettings('about');
  await app.says('#resetCard', 'The database will be cleared at the next sync');
  for (const size of [DESKTOP, PHONE]) {
    await page.setViewport(size.width, size.height);
    for (const key of ['home', 'transactions', 'accounts', 'budget', 'debts', 'owed', 'recurring', 'forecast', 'goals', 'insights', 'explore', 'payees', 'beneficiaries', 'projects', 'categories']) { await app.open(key); await app.settled(); await assertSound(page, `${key}, empty, at ${size.width}px`); }
  }
  assert.equal(app.calls('factory_reset').length, 2);
}));
