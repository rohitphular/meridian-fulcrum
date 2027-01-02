// The bar at the top of a phone and the month picker (0.57), in a real browser.
// The bar broke at 400px in 0.56, between two sizes that were tested: here it
// is measured at every width from 280px to 760px, with the longest month name,
// with and without a transaction waiting to be sent.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, assertSound, PHONE, DESKTOP } = require('./support/harness.cjs');

let app;
before(async () => { app = await start({ seed: 'sample', ...PHONE }); await app.signIn(); });
after(() => app?.stop());

// What stands in the bar, left to right, and what is wrong with it. Runs in the page.
function bar() {
  const top = document.querySelector('.top'), pick = document.getElementById('monthPick');
  const seen = [...top.querySelectorAll('button, .brand, #ccyBadge')].map(node => ({ name: node.id || node.className, box: node.getBoundingClientRect() })).filter(one => one.box.width > 0).sort((a, b) => a.box.left - b.box.left);
  const wrong = [];
  for (const [i, one] of seen.entries()) {
    if (one.box.left < -0.5 || one.box.right > innerWidth + 0.5) wrong.push(one.name + ' leaves the window');
    if (one.name !== 'ccyBadge' && one.name !== 'brand' && (one.box.width < 43.5 || one.box.height < 43.5)) wrong.push(`${one.name} is ${one.box.width}x${one.box.height}`);
    if (i > 0 && one.box.left < seen[i - 1].box.right - 0.5) wrong.push(`${one.name} is over ${seen[i - 1].name}`);
    if (Math.abs((one.box.top + one.box.bottom) / 2 - (seen[0].box.top + seen[0].box.bottom) / 2) > 2) wrong.push(one.name + ' is not on the line');
  }
  if (pick.scrollWidth > pick.clientWidth + 1) wrong.push('the month is cut');
  if (document.documentElement.scrollWidth > document.documentElement.clientWidth) wrong.push('the page is wider than the window');
  return { names: seen.map(one => one.name), wrong };
}

test('at every width from 280px to 760px the month is whole and nothing in the bar is cut, small, off the line or over its neighbour', attempt(() => app, async () => {
  const page = app.page;
  await app.open('home');
  const words = await page.eval(`(() => { const p = document.getElementById('monthPick'); const was = [p.querySelector('.m-long').textContent, p.querySelector('.m-short').textContent]; p.querySelector('.m-long').textContent = 'September 2026'; p.querySelector('.m-short').textContent = 'Sep 2026'; return was; })()`);
  const problems = [];
  for (const waiting of [false, true]) {
    await page.eval(`(() => { const pill = document.getElementById('outboxPill'); pill.hidden = ${!waiting}; if (${waiting} && pill.innerHTML === '') pill.innerHTML = '<svg class="ic" viewBox="0 0 24 24"></svg><span>1 not sent</span>'; })()`);
    for (let width = 280; width <= 760; width += 4) {
      await page.setViewport(width, 800);
      const at = await page.call(bar);
      if (at.wrong.length > 0) problems.push(`${width}px${waiting ? ', one waiting' : ''}: ${at.wrong.join(', ')}`);
      if (width < 720 && !waiting) assert.deepEqual(at.names, ['monthPick', 'monthPrev', 'monthNext', 'attentionBell'], width + 'px');
    }
  }
  assert.deepEqual(problems, []);
  await page.eval(`(() => { document.getElementById('outboxPill').hidden = true; const p = document.getElementById('monthPick'); p.querySelector('.m-long').textContent = ${JSON.stringify(words[0])}; p.querySelector('.m-short').textContent = ${JSON.stringify(words[1])}; })()`);
  await page.setViewport(PHONE.width, PHONE.height);
}));

test('the month opens the picker: a month is chosen, "This month" comes back, a year is stepped, Escape and the page beside it close it', attempt(() => app, async () => {
  const page = app.page;
  for (const size of [PHONE, DESKTOP]) {
    await page.setViewport(size.width, size.height);
    await app.open('home');
    await app.settled();
    const now = await page.eval(`document.getElementById('monthPick').value`);
    const open = async () => { await page.click('#monthPick'); await page.waitFor(`document.getElementById('monthDialog').open`, { message: 'the picker' }); };
    await open();
    await assertSound(page, `The month picker at ${size.width}px`);
    assert.equal(await page.eval(`document.activeElement.dataset.month`), now, 'the keyboard is on the month on screen');
    const box = await page.eval(`(() => { const r = document.getElementById('monthDialog').getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, wide: innerWidth, high: innerHeight }; })()`);
    assert.ok(box.left >= 0 && box.right <= box.wide + 0.5 && box.top >= 0 && box.bottom <= box.high + 0.5, JSON.stringify(box));
    if (size === PHONE) assert.ok(Math.abs(box.bottom - box.high) <= 1 && box.left === 0, 'a sheet from the bottom');
    const target = await page.eval(`[...document.querySelectorAll('.mp-grid [data-month]')].find(node => node.dataset.month !== '${now}').dataset.month`);
    await page.click(`.mp-grid [data-month="${target}"]`);
    await app.settled();
    assert.equal(await page.eval(`document.getElementById('monthPick').value`), target);
    assert.equal(await page.eval(`document.getElementById('monthDialog').open`), false);
    assert.equal(await app.text('#homeRoot h1'), await page.eval(`document.querySelector('#monthPick .m-long').textContent`), 'Home is of the month chosen');
    await open();
    const year = await app.text('.mp-year b');
    const step = await page.eval(`document.querySelector('.mp-year button:not([disabled])')?.dataset.step ?? ''`);
    if (step !== '') {
      await page.click(`[data-step="${step}"]`);
      assert.notEqual(await app.text('.mp-year b'), year);
      assert.equal(await page.eval(`document.getElementById('monthDialog').contains(document.activeElement)`), true, 'the keyboard stays in the picker');
    }
    await page.click('.mp-now');
    await app.settled();
    assert.equal(await page.eval(`document.getElementById('monthPick').value`), now);
    await open();
    await page.press('Escape');
    await page.waitFor(`!document.getElementById('monthDialog').open`);
    assert.equal(await page.eval('document.activeElement.id'), 'monthPick');
  }
}));

test('on a phone the theme and the currency are in More: the switch changes the theme and stays open, the currency opens its setting', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(PHONE.width, PHONE.height);
  await app.open('home');
  await page.click('#moreToggle');
  await page.waitFor('!document.getElementById("moreSheet").hidden');
  await assertSound(page, 'The More sheet', { heading: false });
  const theme = () => page.eval(`[document.documentElement.dataset.theme, document.getElementById('moreTheme').getAttribute('aria-checked')]`);
  const was = await theme();
  await page.click('#moreTheme');
  const now = await theme();
  assert.notEqual(now[0], was[0]);
  assert.equal(now[1], String(now[0] === 'dark'));
  assert.equal(await page.eval('document.getElementById("moreSheet").hidden'), false, 'the sheet stays');
  await page.click('#moreTheme');
  assert.deepEqual(await theme(), was);
  assert.equal(await app.text('#moreCcyText'), 'GBP');
  await page.click('#moreCcy');
  await app.says('#setSheet', 'Show amounts in');
  assert.equal(await page.eval('document.getElementById("moreSheet").hidden'), true);
}));
