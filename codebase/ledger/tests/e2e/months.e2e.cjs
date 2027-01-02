// The month in the header (1.4): which months each screen can show, in a real
// Chrome. Home and Transactions look back; Budget and Recurring look a year
// ahead as well; Debts has no month.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, assertSound, DESKTOP, PHONE } = require('./support/harness.cjs');

let app;
before(async () => { app = await start({}); await app.signIn(); });
after(async () => { await app?.stop(); });

const month = () => app.page.eval(`document.getElementById('monthPick').value`);
const shut = id => app.page.eval(`document.getElementById('${id}').disabled`);

for (const size of [DESKTOP, PHONE]) {
  test(`at ${size.width}px Recurring and Budget go a year ahead and no further, Home comes back to this month, and Debts has no month`, attempt(() => app, async () => {
    const page = app.page;
    await page.setViewport(size.width, size.height);
    await app.open('home');
    const now = await month();
    assert.equal(await shut('monthNext'), true, 'Home does not go past this month');
    await app.open('recurring');
    assert.equal(await month(), now);
    for (let i = 0; i < 3; i++) { await page.click('#monthNext'); await app.settled(); }
    const ahead = await month();
    assert.ok(ahead > now, ahead);
    await assertSound(page, `Recurring in ${ahead}`);
    await app.open('budget');
    assert.equal(await month(), ahead, 'the month goes along to the other screen that plans');
    for (let i = 0; i < 9; i++) { await page.click('#monthNext'); await app.settled(); }
    assert.deepEqual([await shut('monthNext'), (await month()).slice(5), Number((await month()).slice(0, 4)) - Number(now.slice(0, 4))], [true, now.slice(5), 1], 'twelve months, and no more');
    await assertSound(page, 'Budget a year ahead');
    await app.open('debts');
    assert.equal(await page.eval(`document.getElementById('monthPick').getClientRects().length + document.getElementById('monthNext').getClientRects().length`), 0);
    await app.open('home');
    assert.equal(await month(), now);
    assert.equal(await app.text('#homeRoot h1'), await page.eval(`document.querySelector('#monthPick .m-long').textContent`), 'Home is of this month');
    // Its picker offers nothing to come.
    await page.click('#monthPick');
    await page.waitFor(`document.getElementById('monthDialog').open`, { message: 'the picker' });
    assert.equal(await page.eval(`[...document.querySelectorAll('.mp-grid button[data-month]')].some(b => b.dataset.month > ${JSON.stringify(now)})`), false);
    await page.press('Escape');
  }));
}

test('with one month and no other, its name stands alone: nothing to press', attempt(() => app, async () => {
  const fresh = await start({ seed: 'empty' });
  try {
    await fresh.signIn();
    for (const size of [DESKTOP, PHONE]) {
      await fresh.page.setViewport(size.width, size.height);
      await fresh.open('home');
      assert.deepEqual(await fresh.page.eval(`[document.getElementById('monthPick').disabled, ...['monthPick', 'monthPrev', 'monthNext'].map(id => document.getElementById(id).getClientRects().length > 0)]`), [true, true, false, false]);
      assert.ok(Number(await fresh.page.eval(`getComputedStyle(document.getElementById('monthPick')).opacity`)) === 1, 'the name is not faded');
    }
  } finally { await fresh.stop(); }
}));
