// The files the owner keeps from 1 January 2027 (samples/keep/, 0.58), put in
// through the Import screen of an empty book on 3 February 2027, and the year
// turning over: a book started in 2026, opened on 2 January 2027.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { start, attempt, assertSound, DESKTOP, PHONE } = require('./support/harness.cjs');

const KEEP = path.resolve(__dirname, '../../samples/keep');
const FILES = [['accounts', '1-accounts.csv', 'Imported 8 accounts.'], ['payees', '2-payees.csv', 'Imported 10 payees.'], ['recurring', '3-recurring.csv', 'Imported 5 recurring transactions.'],
  ['transactions', '2027-01-transactions.csv', 'Imported 20 transactions.']];
let app, turned;
before(async () => {
  [app, turned] = await Promise.all([start({ seed: 'empty', today: '2027-02-03' }), start({ today: '2027-01-02' })]);
  await Promise.all([app.signIn(), turned.signIn()]);
});
after(() => Promise.all([app?.stop(), turned?.stop()]));

async function send(type, name) {
  const page = app.page;
  if (await page.eval('document.getElementById("impFile") === null')) await page.click('[data-act="reset"]');
  await page.choose('#impType', type);
  await page.locate('#impFile');
  await page.setFiles('#impFile', [path.join(KEEP, name)]);
  await page.waitFor('document.getElementById("impPreview").disabled === false', { message: 'the file to be read' });
  await page.click('#impPreview');
  await page.locate('#impTable');
}

test('the four files go in through the page, and Accounts, Home and Transactions show the figures worked out by hand', attempt(() => app, async () => {
  const page = app.page;
  await app.openSettings('data');
  await page.click('#setImport [data-go]');
  await app.settled();
  for (const [type, name, done] of FILES) {
    await send(type, name);
    await page.click('[data-act="commit-file"]');
    await app.says('#impRoot', done);
  }
  await app.open('accounts');
  const accounts = await app.text('#view');
  for (const figure of ['\u00a32,431.65', '\u00a35,212.50', '\u00a3103.60', '\u00a33,100.00', '\u2212\u00a3534.14', '\u2212\u00a35,789.50', '\u20b967,350.00', '\u2212\u20b910,000.00']) assert.ok(accounts.includes(figure), figure);
  await assertSound(page, 'Accounts');
  // January, one month back from today's.
  await app.open('home');
  assert.equal(await page.eval(`document.getElementById('monthPick').value`), '2027-02');
  await page.click('#monthPrev');
  await app.settled();
  assert.equal(await page.eval(`document.getElementById('monthPick').value`), '2027-01');
  assert.match(await app.text('#view'), /\u00a32,43[23]\b/);
  await assertSound(page, 'Home in January');
  await app.open('transactions');
  assert.equal((await app.text('#view')).match(/Coffee(?! &)/g)?.length >= 2, true);
}));

test('the January file sent a second time adds nothing: every row is already there', attempt(() => app, async () => {
  await app.openSettings('data');
  await app.page.click('#setImport [data-go]');
  await app.settled();
  await send('transactions', '2027-01-transactions.csv');
  assert.equal((await app.text('#impTable')).match(/Already there/g).length, 20);
}));

test('the year turns over: Home opens on January 2027, one step back is December 2026, the picker has both years, and every screen still draws', attempt(() => turned, async () => {
  const page = turned.page;
  for (const size of [DESKTOP, PHONE]) {
    await page.setViewport(size.width, size.height);
    await turned.open('home');
    if (size === PHONE) { await page.click('#monthPick'); await page.click('.mp-now'); await turned.settled(); }
    assert.equal(await page.eval(`document.getElementById('monthPick').value`), '2027-01');
    await page.click('#monthPrev');
    await turned.settled();
    assert.equal(await page.eval(`document.getElementById('monthPick').value`), '2026-12');
    await page.click('#monthPick');
    assert.equal(await page.eval(`document.querySelector('.mp-year b').textContent`), '2026');
    await page.click('#monthBody [data-step="right"]');
    assert.equal(await page.eval(`document.querySelector('.mp-year b').textContent`), '2027');
    await page.click('#monthBody [data-month="2027-01"]');
    await turned.settled();
    assert.equal(await page.eval(`document.getElementById('monthPick').value`), '2027-01');
    await turned.visit(['alerts', 'transactions', 'accounts', 'budget', 'debts', 'recurring', 'goals', 'insights'], async name => {
      assert.equal(/NaN|undefined|null|\[object|Infinity|Invalid/.test(await turned.text('#view')), false, name);
      await assertSound(page, `${name} at ${size.width}px on 2 January`);
    });
  }
}));
