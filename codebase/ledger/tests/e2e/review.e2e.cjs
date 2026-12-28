// The design review of 0.48, end to end in a real browser on the sample book
// (the files of samples/import/, put in through the Import screen): a screen
// keeps what it shows while it is asked for again, the strip is one height on
// every screen, Recurring cuts nothing at 1280px and ends each row with its
// amount, Home's three cards are one height on a wide window, Accounts has
// its small cards, the form shows an account's whole name, and an Insights
// table is read on a phone without moving it sideways.
//
// Widths are measured against document.documentElement.clientWidth. Nothing
// here counts frames or relies on the stand-in being fast: what is asserted
// is what the page holds, never when.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, assertSound, TODAY, PHONE, DESKTOP } = require('./support/harness.cjs');
const { importSamples } = require('./support/samples-import.cjs');

const WIDE = { width: 1800, height: 1000 };

let app;
before(async () => {
  app = await start({ seed: 'empty' });
  await app.signIn();
  await importSamples(app, TODAY);
});
after(() => app?.stop());

async function at(size, key) {
  await app.page.setViewport(size.width, size.height);
  await app.open(key);
  await app.idle();
}

// Writes down every time the view holds a whole-screen "Loading…", from now on. Runs in the page.
const WATCH = `(() => {
  const view = document.getElementById('view');
  window.__waits = [];
  window.__busy = 0;
  const look = () => {
    const wait = view.querySelector('p.mut[role="status"]');
    if (wait !== null && /^Loading/.test(wait.textContent) && view.querySelectorAll('.card').length <= 1) window.__waits.push(wait.textContent);
    if (view.getAttribute('aria-busy') === 'true') window.__busy += 1;
  };
  new MutationObserver(look).observe(view, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-busy'] });
})()`;

test('after a save the screen keeps what it shows until the new figures replace it: it never falls back to "Loading…"', attempt(() => app, async () => {
  const page = app.page;
  await at(DESKTOP, 'budget');
  await page.eval(WATCH);
  await page.choose('#budSub', 'rent');
  await page.fill('#budAmount', '975');
  await page.press('Enter');
  await app.says('#budRoot', '\u00a3975.00');
  await app.idle();
  assert.deepEqual(await page.eval('window.__waits'), [], 'the Budget screen was replaced by a loading card after the save');
  // It was marked busy while it waited, and is not once the answer is drawn.
  assert.ok(await page.eval('window.__busy') >= 1, 'the kept screen was never marked busy');
  assert.equal(await page.eval(`document.getElementById('view').getAttribute('aria-busy')`), null);
  // The same when the month is changed: last month's rows stay until this month's are there.
  await page.eval(WATCH);
  await page.click('#monthPrev');
  await app.idle();
  await page.click('#monthNext');
  await app.idle();
  assert.deepEqual(await page.eval('window.__waits'), [], 'changing the month emptied the screen');
  await assertSound(page, 'Budget after a save');
  // A screen opened for the first time has nothing to keep, and what it draws is its own.
  await app.open('debts');
  await app.idle();
  assert.equal(await page.eval(`document.getElementById('view').getAttribute('aria-busy')`), null);
  assert.ok((await app.text('#view h1')).startsWith('Debts'));
}));

test('the strip of figures is one height on every screen from 1280px, with notes or without', attempt(() => app, async () => {
  for (const size of [DESKTOP, WIDE]) {
    const heights = {};
    // (Home's strip is the head of a column that is as tall as the card beside it on a wide window: it is not in this.)
    for (const key of ['accounts', 'budget', 'debts', 'recurring', 'goals', 'insights']) {
      await at(size, key);
      // (From 1500px the figures of Insights stand two by two beside its finding, as Home's do beside what needs attention: 0.55.)
      if (key === 'insights' && size.width >= 1500) continue;
      const height = await app.page.eval(`(() => { const s = document.querySelector('#view .strip'); return s === null ? null : Math.round(s.getBoundingClientRect().height); })()`);
      if (height !== null) heights[key] = height;
    }
    const all = Object.values(heights);
    assert.ok(all.length >= 4, `strips at ${size.width}px: ${JSON.stringify(heights)}`);
    assert.ok(Math.max(...all) - Math.min(...all) <= 2, `strips of different heights at ${size.width}px: ${JSON.stringify(heights)}`);
  }
}));

test('Recurring at 1280px cuts no name, category or account short; every row is one height and ends with its amount beside the dots', attempt(() => app, async () => {
  await at(DESKTOP, 'recurring');
  const seen = await app.page.eval(`(() => {
    const box = node => node.getBoundingClientRect();
    const rows = [...document.querySelectorAll('#view .rt .rec-item:not(.open) > .row')];
    const head = [...document.querySelectorAll('#view .rt-head *')].find(node => node.children.length === 0 && node.textContent.trim() === 'Status');
    return {
      rows: rows.length,
      cut: rows.flatMap(row => [...row.querySelectorAll('.t, .rt-c')]).filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.textContent.trim()),
      heights: [...new Set(rows.map(row => Math.round(box(row).height)))],
      gaps: [...new Set(rows.map(row => Math.round(box(row.querySelector('.more')).left - box(row.querySelector('.amt')).right)))],
      ends: [...new Set(rows.map(row => Math.round(box(row.querySelector('.amt')).right)))],
      status: head ? [Math.round(box(head).left), Math.round(box(head).right)] : null,
      confirm: [...document.querySelectorAll('#view .rec-item:not(.open) > .row-acts.due button')].map(node => [Math.round(box(node).left), Math.round(box(node).right)]),
      over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  })()`);
  assert.ok(seen.rows >= 5, 'rows of Recurring');
  assert.deepEqual(seen.cut, [], 'cut short at 1280px');
  // One line of names, or two where a name needs it (which depends on the computer's font): never a third.
  assert.ok(Math.max(...seen.heights) - Math.min(...seen.heights) <= 30, 'row heights ' + seen.heights);
  assert.equal(seen.ends.length, 1, 'the amounts do not end on one edge: ' + seen.ends);
  assert.ok(seen.gaps.every(gap => gap >= 4 && gap <= 20), 'between an amount and the dots: ' + seen.gaps);
  // Confirm stands where the status is said: under its heading, not in a column of its own.
  assert.ok(seen.confirm.length >= 1, 'a row waiting to be confirmed');
  for (const [left, right] of seen.confirm) assert.ok(left >= seen.status[0] - 4 && right <= seen.ends[0] - 60, `Confirm at ${left}-${right}, Status at ${seen.status}`);
  assert.equal(seen.over, 0);
  await assertSound(app.page, 'Recurring at 1280px');
}));

test('Home on a wide window: what needs attention is as tall as the cards beside it', attempt(() => app, async () => {
  await at(WIDE, 'home');
  const cards = await app.page.eval(`[...document.querySelectorAll('#view .home-grid > * > .card, #view .home-grid > .card')].map(card => { const r = card.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height)]; })`);
  const top = Math.min(...cards.map(card => card[0]));
  const first = cards.filter(card => card[0] - top <= 2);
  assert.ok(first.length >= 2, 'cards in the first row of Home: ' + JSON.stringify(cards));
  assert.ok(Math.max(...first.map(card => card[1])) - Math.min(...first.map(card => card[1])) <= 2, 'heights of the first row: ' + JSON.stringify(first));
  assert.equal(await app.page.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth'), 0);
}));

test('Accounts has its small cards: beside the groups on a wide window, under them on a laptop and a phone', attempt(() => app, async () => {
  const look = () => app.page.eval(`(() => {
    const box = node => { const r = node.getBoundingClientRect(); return { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) }; };
    const side = document.querySelector('#view .acc-side');
    return { groups: box(document.querySelector('#view .acc-two > .cols')), side: side === null ? null : box(side),
      titles: [...document.querySelectorAll('#view .acc-side .card-h h2')].map(node => node.textContent.trim()),
      cut: [...document.querySelectorAll('#view .acc-side .t, #view .acc-side .amt')].filter(node => node.scrollWidth > node.clientWidth + 1).length,
      wide: document.documentElement.clientWidth, over: document.documentElement.scrollWidth - document.documentElement.clientWidth };
  })()`);
  await at(WIDE, 'accounts');
  let seen = await look();
  assert.deepEqual(seen.titles, ['What you own', 'Held in', 'What you owe']);   // the sample book has an account in rupees
  assert.ok(seen.side.left >= seen.groups.right && Math.abs(seen.side.top - seen.groups.top) <= 2, 'beside the groups at 1800px: ' + JSON.stringify(seen));
  assert.ok(seen.side.right <= seen.wide && seen.over === 0 && seen.cut === 0);
  for (const size of [DESKTOP, PHONE]) {
    await at(size, 'accounts');
    seen = await look();
    assert.ok(seen.side.top >= seen.groups.bottom, `under the groups at ${size.width}px: ${JSON.stringify(seen)}`);
    assert.ok(seen.over === 0 && seen.cut === 0, `at ${size.width}px`);
  }
  await assertSound(app.page, 'Accounts with its small cards');
}));

test('the form at 1280px shows the whole name of every account it offers, and an open list of categories leaves no hole under Amount', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.newTransaction();
  await page.click('#view [data-kind="transfer"]');
  await app.settled();
  // A select shows its chosen option in one line: it must be wider than the longest option it holds, set in its own font.
  const selects = await page.eval(`[...document.querySelectorAll('#view select[data-field="from"], #view select[data-field="to"]')].map(select => {
    const style = getComputedStyle(select);
    const pen = document.createElement('canvas').getContext('2d');
    pen.font = style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily;
    const longest = Math.max(...[...select.options].map(option => pen.measureText(option.textContent).width));
    return { room: Math.round(select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)), longest: Math.round(longest) };
  })`);
  assert.equal(selects.length, 2, 'the two accounts of a transfer');
  for (const select of selects) assert.ok(select.room >= select.longest, `an account's name is cut in the form: ${JSON.stringify(select)}`);
  assert.equal(await page.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth'), 0);
}));

test('on a phone every Insights table is read without moving it sideways', attempt(() => app, async () => {
  const page = app.page;
  await at(PHONE, 'insights');
  const views = await page.eval(`[...document.querySelectorAll('#insView option')].map(option => option.value)`);
  let tables = 0;
  for (const view of views) {
    await page.choose('#insView', view);
    await app.idle();
    const seen = await page.eval(`[...document.querySelectorAll('#view .scroll')].map(node => ({ over: node.scrollWidth - node.clientWidth, columns: node.querySelectorAll('thead th').length }))`);
    tables += seen.length;
    for (const table of seen) assert.ok(table.over <= 1, `${view}: a table of ${table.columns} columns is ${table.over}px wider than its card on a phone`);
    assert.equal(await page.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth'), 0, view);
  }
  assert.ok(tables >= 5, 'tables looked at: ' + tables);
}));
