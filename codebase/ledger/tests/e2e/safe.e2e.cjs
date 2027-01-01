// Safe to spend in a real browser (0.90): the first card of Home on this month, at both sizes; it opens Forecast; and
// what it counts is chosen in Settings with ticks.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, assertSound, PHONE, DESKTOP } = require('./support/harness.cjs');

let app;
before(async () => { app = await start(); await app.signIn(); });
after(() => app?.stop());

const shown = () => app.page.eval(`(() => { const c = document.querySelector('.home-safe'); if (c === null) return null; const t = s => c.querySelector(s).textContent.trim();
  return { first: document.querySelector('#homeRoot .card') === c, figure: t('.big'), line: t('.safe-line'), rows: [...c.querySelectorAll('dd')].map(n => n.textContent.trim()) }; })()`);

for (const [name, size] of [['a desktop', DESKTOP], ['a phone', PHONE]]) {
  test(`on ${name} it is the first card of Home, in the server's words, and opens Forecast`, attempt(() => app, async () => {
    const page = app.page;
    await page.setViewport(size.width, size.height);
    await app.open('home'); await app.settled();
    const seen = await shown();
    assert.equal(seen.first, true);
    assert.match(seen.figure, /^\u00a3[\d,]+$/);
    assert.match(seen.line, /^until pay on \d+ \w+ \u00b7 \u00a3[\d,]+ a day$/);
    // The figure is what its rows come to, rounded down.
    const sum = seen.rows.reduce((total, row) => total + Number(row.replace('\u2212', '-').replace(/[\u00a3,+]/g, '')), 0);
    assert.equal(Number(seen.figure.replace(/[\u00a3,]/g, '')), Math.floor(sum));
    await assertSound(page, 'Safe to spend on ' + name);
    // Debt progress beside it, or under it on a phone (0.92); both are of one size from 1100px.
    const debt = await page.eval(`(() => { const box = s => { const r = document.querySelector(s).getBoundingClientRect(); return { top: Math.round(r.top), left: Math.round(r.left), width: Math.round(r.width), bottom: Math.round(r.bottom) }; };
      return { safe: box('.home-safe'), debt: box('.home-debt'), big: document.querySelector('.home-debt .big').textContent, bar: document.querySelector('.home-debt .bar') !== null }; })()`);
    assert.match(debt.big, /^(No date yet|[A-Z][a-z]{2} \d{4})$/);
    assert.equal(debt.bar, true);
    if (size === DESKTOP) assert.deepEqual([debt.safe.top, debt.safe.width, debt.safe.bottom], [debt.debt.top, debt.debt.width, debt.debt.bottom]);
    else assert.ok(debt.debt.top > debt.safe.bottom && debt.debt.left === debt.safe.left);
    await page.click('.home-debt .hero-main'); await app.settled();
    assert.equal(await page.eval(`document.querySelector('#view h1').textContent.trim()`), 'Debts');
    await app.open('home'); await app.settled();
    await page.click('.home-safe .hero-main'); await app.settled();
    assert.equal(await page.eval(`document.querySelector('#view h1').textContent.trim()`), 'Forecast');
  }));
}

test('Settings: the accounts it counts are ticked and saved with the keyboard, and Home follows', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.open('home'); await app.settled();
  const before = await shown();
  await app.openSettings('general'); await app.settled();
  await page.click('[data-edit="everyday_accounts"]');
  assert.equal(await page.eval(`document.activeElement.dataset.many !== undefined`), true, 'the first tick has the keyboard');
  await page.press('Tab'); await page.press(' ');
  await assertSound(page, 'the ticks');
  await page.click('#setSave'); await app.settled();
  await page.waitFor(`document.getElementById('setMany') === null`);
  await app.open('home'); await app.settled();
  const now = await shown();
  assert.notEqual(now.figure, before.figure);
  assert.match(await page.eval(`document.querySelector('.home-safe dt').textContent`), /^In 2 accounts/);
}));
