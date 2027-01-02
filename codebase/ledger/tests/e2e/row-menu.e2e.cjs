// The menu of a row, in a real browser (0.89): on every list, at both sizes, it floats over the page and nothing under
// it moves; it opens upwards where there is no room; it can be used with the keyboard alone; it goes on a choice, a
// press elsewhere and Escape; and a question is asked in the same box.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, openGroups, assertSound, openMenu, PHONE, DESKTOP } = require('./support/harness.cjs');

let app;
before(async () => { app = await start(); await app.signIn(); });
after(() => app?.stop());

const LISTS = ['transactions', 'accounts', 'debts', 'owed', 'recurring', 'payees', 'beneficiaries', 'projects', 'categories'];
const BOX = '#view .row-acts[data-floating]';
const gone = why => app.page.waitFor(`document.querySelector('${BOX}') === null`, { message: 'the menu to go: ' + why });
const tops = () => app.page.eval(`[...document.querySelectorAll('#view .row.tap, #view .card')].map(n => Math.round(n.getBoundingClientRect().top + scrollY)).join()`);
// (A row in a list that is folded shut has a place on the page too, and cannot be seen or pressed.)
const own = n => `(() => { const rows = [...document.querySelectorAll('#view .row.tap')].filter(r => r.checkVisibility()), row = rows.at(${n}); return row.closest('.row-w')?.querySelector('.more-b') ?? row; })()`;
const box = () => app.page.eval(`(() => { const b = document.querySelector('${BOX}').getBoundingClientRect(), own = document.querySelector('#view [aria-expanded="true"].more-b, #view .row.tap[aria-expanded="true"]').getBoundingClientRect(), dock = document.querySelector('.dock').getBoundingClientRect();
  return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, rowTop: own.top, rowBottom: own.bottom, foot: dock.height > 0 ? dock.top : innerHeight, width: document.documentElement.clientWidth }; })()`);

for (const [size, tag] of [[DESKTOP, 'desktop'], [PHONE, 'phone']]) {
  test(`on every list the menu floats, moves nothing and stays in sight, on a ${tag}`, attempt(() => app, async () => {
    const page = app.page;
    await page.setViewport(size.width, size.height);
    for (const key of LISTS) {
      await app.open(key); await app.settled();
      await openGroups(page); await app.settled();
      const before = await tops();
      await openMenu(page, '#view');
      assert.equal(await tops(), before, `${key}: something moved`);
      assert.equal(await page.eval(`document.querySelector('${BOX}').matches(':popover-open')`), true, key);
      const words = await page.eval(`[...document.querySelectorAll('${BOX} button')].map(n => n.textContent.trim())`);
      assert.ok(words.length > 0 && words.every(word => /^\S+$/.test(word)), `${key}: one word each: ${words.join(' | ')}`);
      assert.ok(await page.eval(`[...document.querySelectorAll('${BOX} button')].every(n => n.querySelector('.ic') !== null)`), `${key}: an icon each`);
      await assertSound(page, `${key}, its menu open`);
      await page.press('Escape'); await gone(key + ', Escape');
      assert.equal(await page.eval(`document.activeElement === ${own(0)}`), true, `${key}: the keyboard is back on what opened it`);
      // The last row, as low as it can be seen: just above the bar at the foot of a phone.
      await page.eval(`(() => { const row = ${own(-1)}, dock = document.querySelector('.dock').getBoundingClientRect(), foot = dock.height > 0 ? dock.top : innerHeight;
        window.scrollBy({ top: row.getBoundingClientRect().bottom - foot + 6, behavior: 'instant' }); })()`);
      await app.idle(); await page.eval(`${own(-1)}.click()`);
      await page.waitFor(`document.querySelector('${BOX}') !== null`, { message: key + ': the last menu' });
      const at = await box();
      assert.ok(at.top >= 0 && at.bottom <= at.foot && at.left >= 0 && at.right <= at.width, `${key}, the last row: ${JSON.stringify(at)}`);
      await page.press('Escape'); await gone(key + ', the last row');
    }
  }));
}

test('the keyboard alone: arrows through the menu, a question, No back to what asked, and Yes', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.open('transactions'); await app.settled();
  const focused = () => page.eval(`document.activeElement.textContent.trim()`);
  await page.eval(`${own(0)}.focus()`);
  await page.press('Enter');
  await page.waitFor(`document.querySelector('${BOX}') !== null`);
  await page.press('ArrowDown'); assert.equal(await focused(), 'Edit');
  await page.press('ArrowUp'); assert.equal(await focused(), 'Delete', 'round from the first to the last');
  await page.press('Enter');
  await app.says(BOX, 'Delete this transaction?');
  assert.equal(await focused(), 'Keep', 'the question takes the keyboard, on the answer that changes nothing');
  await assertSound(page, 'Delete, asked in the menu');
  await page.press('Enter');
  await page.waitFor(`document.activeElement.dataset.act === 'delete'`, { message: 'the keyboard back on Delete' });
  await page.press('Escape'); await gone('Escape after the question');
  // Edit, then Cancel: the keyboard is on the list again, not at the top of the page.
  await page.press('Enter'); await page.press('ArrowDown'); await page.press('Enter');
  await page.locate('#addCancel'); await page.click('#addCancel'); await app.settled();
  assert.equal(await page.eval(`document.querySelector('${BOX}') === null`), true, 'no menu is open after a form');
}));

test('a press elsewhere, another row, another screen and a choice each put the menu away', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.open('payees'); await app.settled();
  await openMenu(page, '#payList'); await page.click('#view h1'); await gone('a press on the heading');
  // Over details that are open: they stay.
  await page.eval(`document.querySelector('#payList .row.tap').click()`);
  await page.waitFor(`document.querySelector('#payList .row-facts') !== null`);
  await openMenu(page, '#payList'); await page.click('#view h1'); await gone('over details');
  assert.equal(await page.eval(`document.querySelector('#payList .row-facts') !== null`), true);
  await openMenu(page, '#payList'); await page.eval(`${own(1)}.click()`); await app.settled();
  assert.equal(await page.eval(`document.querySelectorAll('${BOX}').length`), 1, 'one menu at a time');
  // Merge chooses in the same box, and is left by Escape one step at a time.
  await page.click(`${BOX} [data-act="merge"]`); await page.locate('#payInto');
  await assertSound(page, 'Merge, in the menu');
  await page.press('Escape'); await page.waitFor(`document.getElementById('payInto') === null`);
  await openMenu(page, '#payList');
  await app.open('accounts'); await app.settled(); await app.open('payees'); await app.settled();
  await gone('another screen');
  await app.open('accounts'); await app.settled();
  await openMenu(page, '#accRoot'); await page.click(`${BOX} [data-act="transactions"]`); await app.settled();
  await gone('a choice');
  assert.equal(await page.eval(`document.querySelector('#view h1').textContent.trim()`), 'Transactions');
}));

// A cancelled form gives the keyboard back to its row without moving the page, so the row can be out of sight.
test('a menu opened by the keyboard on a row out of sight brings the row with it, and stays', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(DESKTOP.width, 420);
  await app.open('categories'); await app.settled();
  await page.eval(`(() => { const row = ${own(-1)}; scrollTo(0, 0); row.focus({ preventScroll: true }); })()`);
  await page.press('Enter');
  await page.locate(BOX);
  await app.settled();
  const now = await page.eval(`(() => { const b = document.querySelector('${BOX}')?.getBoundingClientRect(), r = document.activeElement.getBoundingClientRect(); return b === undefined ? null : [b.top >= 0, b.bottom <= innerHeight, r.top >= 0, r.bottom <= innerHeight]; })()`);
  assert.deepEqual(now, [true, true, true, true]);
  await page.setViewport(DESKTOP.width, DESKTOP.height);
}));

// Until 1.17 "Yes, remove" stood in the middle and "Keep" at the left; the square behind the dots stuck out of the row, and the menu lay over its foot.
const ASKING = `[...document.querySelectorAll('${BOX} button')].find(n => ['delete', 'remove', 'retire', 'close'].includes(n.dataset.act))`;
for (const [size, tag] of [[DESKTOP, 'desktop'], [PHONE, 'phone']]) {
  test(`what a menu asks has its answers in one line down the left, clear of the dots it came from, on a ${tag}`, attempt(() => app, async () => {
    const page = app.page;
    await page.setViewport(size.width, size.height);
    const asked = [];
    for (const key of LISTS) {
      await app.open(key); await app.settled();
      await openGroups(page); await app.settled();
      await openMenu(page, '#view');
      // The first row may be one nothing can be taken from (yourself, in Beneficiaries): then the last.
      if (await page.eval(`${ASKING} === undefined`)) { await page.press('Escape'); await gone(key); await page.eval(`${own(-1)}.click()`); await page.waitFor(`document.querySelector('${BOX}') !== null`); }
      const seen = await page.eval(`(() => { const box = document.querySelector('${BOX}').getBoundingClientRect(), dots = document.querySelector('#view .more-b[aria-expanded="true"]'); if (dots === null) return null;
        const r = dots.getBoundingClientRect(), row = dots.closest('.row-w').getBoundingClientRect(), in8 = parseFloat(getComputedStyle(dots, '::before').top); return { square: r.width - 2 * in8, out: r.right - in8 - row.right, over: box.top > r.top ? r.bottom - in8 - box.top : box.bottom - r.top - in8 }; })()`);
      if (seen !== null) assert.ok(Math.abs(seen.square - 28) <= 1 && seen.out <= 0.5 && seen.over <= 0.5, `${key}: ${JSON.stringify(seen)}`);
      const press = await page.eval(`(() => { const b = ${ASKING}; b?.click(); return b?.textContent.trim() ?? ''; })()`);
      if (press !== '') {
        await app.settled();
        const at = await page.eval(`[...document.querySelectorAll('${BOX} > button')].map(n => ({ word: n.textContent.trim(), left: Math.round(n.querySelector('.ic').getBoundingClientRect().left) }))`);
        if (process.env.SHOTS) await page.screenshot(`${process.env.SHOTS}/m18-${tag}-${key}.png`);
        if (at.length > 1) { asked.push(key); assert.equal(new Set(at.map(one => one.left)).size, 1, `${key}: ${JSON.stringify(at)}`); await assertSound(page, `${key}, asked`); }
      }
    }
    for (const key of ['transactions', 'owed', 'payees', 'beneficiaries', 'projects']) assert.ok(asked.includes(key), asked.join());
  }));
}

// Until 1.17 the page behind the sheet stayed inert after it: nothing on it could be pressed until it was loaded again.
test('on a phone, More pressed over a question opens its sheet, and the page after it can be used', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(PHONE.width, PHONE.height);
  const now = () => page.eval(`({ inert: document.querySelector('.main').inert, sheet: !document.getElementById('moreSheet').hidden, box: document.querySelector('${BOX}') !== null })`);
  for (const key of LISTS) {
    await app.open(key); await app.settled();
    await openGroups(page); await app.settled();
    await page.eval(`${own(-1)}.click()`);
    await page.waitFor(`document.querySelector('${BOX}') !== null`);
    await page.eval(`${ASKING}?.click()`); await app.settled();
    await page.click('#moreToggle');
    assert.deepEqual(await now(), { inert: true, sheet: true, box: false }, `${key}: the sheet`);
    await page.click('#moreToggle');
    assert.deepEqual(await now(), { inert: false, sheet: false, box: false }, `${key}: the page after it`);
  }
}));
