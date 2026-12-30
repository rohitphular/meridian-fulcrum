// How every screen is built (SCREENS.md, since 0.67), held to in a real browser.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, DESKTOP, PHONE } = require('./support/harness.cjs');

let app;
const current = () => app.page.eval(`[...document.querySelectorAll('#tabNav [aria-current="page"], #dock [aria-current="page"]')].filter(n => n.getClientRects().length > 0).map(n => n.dataset.section ?? n.id)`);
const size = one => app.page.setViewport(one.width, one.height);

before(async () => { app = await start({}); await app.signIn(); await size(DESKTOP); });
after(async () => { await app?.stop(); });

test('New transaction can be pressed while another month is on its way', attempt(() => app, async () => {
  const page = app.page;
  for (const [one, steps] of [[DESKTOP, 2], [PHONE, 4]]) {
    await size(one);
    await app.open('transactions'); await app.settled();
    app.standIn.serve.delay = 1200;
    try {
      // Several months at once: the last one has not been asked for ahead, nor before.
      await page.eval(`(() => { const back = document.getElementById('monthPrev'); for (let i = 0; i < ${steps}; i++) back.click(); })()`);
      await page.waitFor(`document.getElementById('view').getAttribute('aria-busy') === 'true'`, { message: 'the list to be on its way' });
      // A press by the pointer: what it lands on is the button itself.
      const at = await page.eval(`(() => { const r = document.querySelector('#txRoot .ph-acts [data-go="add"]').getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const b = document.elementFromPoint(x, y).closest('button'); b?.click(); return b?.textContent; })()`);
      assert.equal(at, 'New transaction');
      await page.waitFor(`document.getElementById('addForm') !== null`, { message: 'the form' });
    } finally { app.standIn.serve.delay = 0; }
    await app.settled();
    await page.click('#addCancel'); await app.settled();
    for (let i = 0; i < steps; i++) await page.click('#monthNext');
    await app.settled();
  }
}));

test('while a recurring transaction is confirmed the menu shows Recurring, as the trail does; a new transaction shows Transactions', attempt(() => app, async () => {
  const page = app.page;
  for (const [one, recurring] of [[DESKTOP, 'recurring'], [PHONE, 'moreToggle']]) {
    await size(one);
    await app.open('recurring'); await app.settled();
    if (one === PHONE) await app.settled();
    // The month before has the loan's payment still to confirm.
    await page.click('#monthPrev'); await app.settled();
    await page.eval(`[...document.querySelectorAll('#recRoot button')].find(b => b.textContent.trim() === 'Confirm').click()`);
    await page.waitFor(`document.getElementById('addForm') !== null`, { message: 'the form' });
    await app.settled();
    assert.deepEqual(await current(), [recurring]);
    await page.click('#addBack'); await app.settled();
    assert.deepEqual(await current(), [recurring]);
    await page.click('#monthNext'); await app.settled();
    await app.open('transactions'); await app.newTransaction(); await app.settled();
    assert.deepEqual(await current(), ['transactions']);
    await page.click('#addCancel'); await app.settled();
  }
}));
