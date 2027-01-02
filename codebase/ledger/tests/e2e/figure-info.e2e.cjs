// The "i" beside a figure (1.17) in a real browser: every one on every screen is opened at three widths; its words are
// whole, inside the window, and over everything else; Escape and a press elsewhere shut it; and it opens nothing else.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, assertSound } = require('./support/harness.cjs');

let app;
before(async () => { app = await start(); await app.signIn(); });
after(() => app?.stop());

const FIGURES = `[...document.querySelectorAll('#view :is(.strip, .fig, .bud-side) details.how-i')]`;
// How many figures of a screen have one, on the sample book.
const EXPECTED = { home: 4, accounts: 1, budget: 4, recurring: 2, debts: 4, forecast: 1, explore: 1, insights: 1 };

for (const [width, height] of [[1280, 800], [375, 812], [320, 640]]) {
  test(`at ${width}px every explanation can be opened and read whole, one at a time`, attempt(() => app, async () => {
    const page = app.page;
    await page.setViewport(width, height);
    for (const [key, count] of Object.entries(EXPECTED)) {
      await app.open(key); await app.settled();
      const where = `${key} at ${width}px`;
      assert.equal(await page.eval(`${FIGURES}.length`), count, where);
      assert.equal(await page.eval(`${FIGURES}.some(one => one.open)`), false, where + ': open before it is asked for');
      const title = await page.eval(`document.querySelector('#view h1').textContent`);
      // The "i" and the button under it each have their own room.
      assert.deepEqual(await page.eval(`[...document.querySelectorAll('#view .fig')].filter(fig => fig.querySelector('summary').getBoundingClientRect().bottom > fig.querySelector('button').getBoundingClientRect().top + 0.5).map(fig => fig.textContent.slice(0, 20))`), [], where + ': one over the other');
      for (let n = 0; n < count; n++) {
        await page.eval(`(() => { const s = ${FIGURES}[${n}].querySelector('summary'); s.scrollIntoView({ block: 'center' }); s.focus({ preventScroll: true }); })()`);
        await page.press('Enter');
        await page.waitFor(`${FIGURES}[${n}].open`, { message: `${where}: ${n}` });
        await page.eval(`new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))`);
        const now = await page.eval(`(() => { const one = ${FIGURES}[${n}], box = one.querySelector('.how-b'), r = box.getBoundingClientRect(), wide = document.documentElement.clientWidth;
          const on = (x, y) => box.contains(document.elementFromPoint(x, y));
          return { label: one.querySelector('summary').textContent, open: document.querySelectorAll('#view details.how-i[open]').length, inside: r.left >= 0 && r.right <= wide && r.top >= 0 && r.bottom <= innerHeight, box: [r.left, r.top, r.right, r.bottom].map(Math.round),
            whole: box.scrollHeight <= box.clientHeight + 1, shown: on(r.left + 12, r.top + 8) && on(r.right - 12, r.bottom - 8), over: document.documentElement.scrollWidth - wide }; })()`);
        assert.match(now.label, /^About \S/, where);
        assert.deepEqual([now.open, now.inside, now.whole, now.shown, now.over], [1, true, true, true, 0], `${where}: ${JSON.stringify(now)}`);
        if (n % 2 === 0) { await page.press('Escape'); await page.waitFor(`document.querySelectorAll('#view details.how-i[open]').length === 0`, { message: where + ': Escape shuts it' }); }
      }
      await page.eval(`document.querySelector('#view h1').click()`);
      assert.equal(await page.eval(`document.querySelectorAll('#view details.how-i[open]').length`), 0, where + ': a press elsewhere shuts it');
      assert.equal(await page.eval(`document.querySelector('#view h1').textContent`), title, where + ': it opens no other screen');
      await assertSound(page, where);
    }
  }));
}

test('pressed with a finger or a mouse, the "i" of Safe to spend explains it and the figure still opens Forecast', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(375, 812);
  await app.open('home'); await app.settled();
  await page.click('.home-safe .how-i > summary');
  await page.waitFor(`document.querySelector('.home-safe .how-i').open`, { message: 'the explanation' });
  assert.equal(await page.eval(`document.querySelector('#view h1').textContent.includes('Forecast')`), false);
  assert.match(await app.text('.home-safe .how-b'), /less what goes out before pay.*everyday spending are not taken off.*Planned surplus/);
  await page.press('Escape');
  await page.click('.home-safe .hero-main'); await app.settled();
  assert.equal(await page.eval(`document.querySelector('#view h1').textContent.trim()`), 'Forecast');
}));
