// Version 0.55, in a real browser on the sample book: Payees shows one thing at
// a time and its form is the shared whole-card form; Categories is three
// levels that cannot be mistaken for one another; the Kind of a new
// transaction runs the width of its form. What every screen shares (the page
// head, the trail, the toolbar) is held by consistency.e2e.cjs.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, openGroups, assertSound, TODAY, PHONE } = require('./support/harness.cjs');
const { importSamples } = require('./support/samples-import.cjs');

const WIDE = { width: 1800, height: 1000 };
const DESK = { width: 1280, height: 800 };
let app;

before(async () => {
  app = await start({ seed: 'empty', width: WIDE.width, height: WIDE.height });
  await app.signIn();
  await importSamples(app, TODAY);
});
after(async () => { if (app) await app.stop(); });

const go = async link => {
  await app.page.eval(`document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: ${JSON.stringify(link)}, exact: true } }))`);
  await app.settled();
};
const size = async to => { await app.page.setViewport(to.width, to.height); await app.settled(); };
// The box of what `selector` finds, measured from the body's edges; null when it is not drawn. Runs in the page.
const BOX = `(selector => { const view = document.getElementById('view').getBoundingClientRect(); const node = document.querySelector(selector); if (node === null) return null; const r = node.getBoundingClientRect();
  return r.width === 0 ? null : { left: Math.round(r.left - view.left), right: Math.round(view.right - r.right), width: Math.round(r.width), height: Math.round(r.height), top: Math.round(r.top) }; })`;
const box = selector => app.page.eval(`${BOX}(${JSON.stringify(selector)})`);
const over = () => app.page.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth');

// ── Payees ────────────────────────────────────────────────────────────────────

test('Payees shows one thing at a time: Show lists the server\u2019s views, the list has the essentials, a sum is a whole-width view of its own', attempt(() => app, async () => {
  const page = app.page;
  await size(WIDE);
  await go('payees');
  const show = await page.eval(`(() => { const s = document.getElementById('payShow'); return { label: document.querySelector('label[for="payShow"] span').textContent, value: s.value, options: [...s.options].map(o => o.textContent.replace(/ \\(\\d+\\)$/, '')) }; })()`);
  assert.deepEqual(show, { label: 'Show', value: 'all', options: ['All payees', 'By type', 'By place', 'Online and in person', 'Not set up'] });
  // The list: four columns of words, nothing over it but the toolbar, no card of sums beside or above it.
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('#payList .rt-head [role="columnheader"], #payList .rt-head .rt-sort')].map(n => n.textContent.trim().replace(/,.*$/, '')).filter((w, i, all) => w !== '' && all.indexOf(w) === i)`), ['Payee', 'Type', 'Last used', 'Spent']);
  assert.equal(await page.eval(`document.querySelectorAll('#view .pay-cards, #view .pay-split, #view .pay-view').length`), 0);
  const list = await box('#payList');
  assert.ok(list.left <= 2 && list.right <= 2, JSON.stringify(list));
  // The rest of a payee is in its opened row, as the server's label and words.
  await page.eval(`document.querySelector('#payList .row.tap').click()`);
  await app.idle();
  const facts = await page.eval(`[...document.querySelectorAll('#payList .row-facts dt')].map(n => n.textContent.trim())`);
  assert.ok(facts.includes('Used') && facts.includes('Last used'), facts.join());
  await assertSound(page, 'Payees, a row opened');
  await page.press('Escape');
  await app.idle();

  // Each sum: the list is gone, the bars and the table of the same figures stand side by side across the body.
  for (const key of ['type', 'place', 'channel']) {
    await page.choose('#payShow', key);
    await app.settled();
    const now = await page.eval(`(() => ({ rows: document.querySelectorAll('#payList .row.tap').length, cards: document.querySelectorAll('#view .pay-view > .card').length, bars: document.querySelectorAll('#payChart svg').length, lines: document.querySelectorAll('#payTable tbody tr').length,
      finding: document.querySelector('#view .ins-headline')?.textContent ?? '', search: document.getElementById('payQ') !== null }))()`);
    assert.deepEqual([now.rows, now.cards, now.bars, now.search], [0, 2, 1, false], key);
    assert.ok(now.lines >= 1 && now.finding.length > 10, key + ': ' + JSON.stringify(now));
    const view = await box('#view .pay-view');
    assert.ok(view.left <= 2 && view.right <= 2, `${key}: ${JSON.stringify(view)}`);
    assert.equal(await over(), 0, key);
    await assertSound(page, 'Payees, ' + key);
  }
  // What was chosen is kept while the app is open: another screen and back is the same view. Its link opens it too.
  await app.open('home');
  await app.open('payees');
  await app.settled();
  assert.equal(await page.eval(`document.getElementById('payShow').value`), 'channel');
  await go('payees:place');
  assert.equal(await page.eval(`document.getElementById('payShow').value`), 'place');
  // "Not set up" is the list again, narrowed to the payees with no type, with a line that says so.
  await page.choose('#payShow', 'unset');
  await page.waitFor(`document.querySelectorAll('#payList .row.tap').length > 0`, { message: 'the payees with no type to be listed' });
  await app.settled();
  const unset = await page.eval(`(() => ({ rows: [...document.querySelectorAll('#payList .row.tap')].length, all: Number((document.getElementById('payShow').selectedOptions[0].textContent.match(/\\((\\d+)\\)$/) ?? [0, -1])[1]) }))()`);
  assert.equal(unset.rows, unset.all, JSON.stringify(unset));
  await go('payees');
  assert.equal(await page.eval(`document.getElementById('payShow').value`), 'all');
}));

test('the payee form is the whole card: the body\u2019s width from 1100px, its fields four across under the server\u2019s group names, one column on a phone', attempt(() => app, async () => {
  const page = app.page;
  const columns = () => page.eval(`new Set([...document.querySelectorAll('#payForm .form > .field:not(.form-end)')].map(n => Math.round(n.getBoundingClientRect().left))).size`);
  for (const [to, most] of [[WIDE, 4], [DESK, 4], [{ width: 1100, height: 800 }, 4], [PHONE, 1]]) {
    await size(to);
    await go('payees:new');
    await page.locate('#payName');
    const form = await box('#payForm');
    assert.ok(form.left <= 2 && form.right <= 2, `${to.width}px: ${JSON.stringify(form)}`);
    assert.equal(await page.eval(`document.getElementById('payForm').matches('form.card.form-card')`), true);
    const got = await columns();
    assert.ok(to === PHONE ? got === 1 : got >= 3 && got <= most, `${to.width}px: the fields stand in ${got} columns`);
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('#payForm .form-g')].map(n => n.textContent.trim())`), ['Who it is', 'Type and place', 'What it is tied to']);
    assert.equal(await page.eval(`document.querySelectorAll('#payList .row, #payShow').length`), 0, 'the list is not drawn under the form');
    assert.equal(await over(), 0, `${to.width}px`);
    await assertSound(page, `New payee at ${to.width}px`);
    await page.press('Escape');
    await app.settled();
    assert.equal(await page.eval(`document.getElementById('payForm') === null`), true, 'Escape leaves the form');
  }
  // Saved, the payee is in the list and the screen is the list again.
  await size(WIDE);
  await go('payees:new');
  await page.click('#payName');
  await page.type('Zebra Crossing Cafe');
  await page.click('#paySave');
  await page.waitFor(`document.getElementById('payForm') === null`, { message: 'the form to close once the payee is saved' });
  await app.settled();
  await openGroups(page);
  assert.equal(await page.eval(`[...document.querySelectorAll('#payList .row.tap')].some(row => row.textContent.includes('Zebra Crossing Cafe'))`), true);
  // Edit is the same form on the same page, with the payee's name in the trail's last place.
  await page.eval(`[...document.querySelectorAll('#payList .row.tap')].find(row => row.textContent.includes('Zebra Crossing Cafe')).closest('.row-w').querySelector('.more-b').click()`);
  await app.idle();
  await page.click('#payList [data-act="edit"]');
  await app.settled();
  assert.equal(await page.eval(`document.getElementById('payForm').matches('form.card.form-card') && document.getElementById('payName').value`), 'Zebra Crossing Cafe');
  assert.equal(await page.eval(`document.querySelector('#view .ph nav[aria-label="Breadcrumb"] li a').textContent`), 'Payees');
  const edit = await box('#payForm');
  assert.ok(edit.left <= 2 && edit.right <= 2, JSON.stringify(edit));
  await page.press('Escape');
  await app.settled();
}));

// ── Categories ────────────────────────────────────────────────────────────────

const tree = () => app.page.eval(`(() => {
  const text = n => (n === null ? '' : n.textContent.trim());
  return {
    types: [...document.querySelectorAll('#catKinds button')].map(b => ({ key: b.dataset.kind, on: b.getAttribute('aria-pressed') === 'true', count: Number(text(b.querySelector('.seg-n'))) })),
    heads: [...document.querySelectorAll('#catList .cat-type-h')].map(text),
    groups: [...document.querySelectorAll('#catList .cat-group')].map(g => ({ name: text(g.querySelector('.cat-n')), open: g.querySelector('.cat-fold').getAttribute('aria-expanded') === 'true', count: Number(text(g.querySelector('.cat-c'))),
      rows: g.querySelectorAll('.cat-subs .row.tap').length, badge: text(g.querySelector('.cat-fold .badge')) })),
    fold: text(document.getElementById('catFold')),
  };
})()`);

test('Categories is three levels: one type at a time with what it holds, its categories as headings with their count and badge, their subcategories set in under them', attempt(() => app, async () => {
  const page = app.page;
  await size(WIDE);
  await go('categories');
  let now = await tree();
  assert.deepEqual(now.types.map(type => type.key), ['income', 'spending', 'transfer', 'adjustment']);
  assert.deepEqual(now.types.filter(type => type.on).map(type => type.key), ['spending'], 'it opens on spending');
  for (const type of now.types) {
    await page.click(`#catKinds [data-kind="${type.key}"]`);
    await app.settled();
    // They start folded (1.1): what each holds is a press away, or all of it with the button.
    now = await tree();
    assert.ok(now.groups.every(group => !group.open && group.rows === 0) && now.fold === 'Expand all', type.key + ' folded: ' + JSON.stringify(now.groups));
    await page.click('#catFold');
    await app.settled();
    now = await tree();
    assert.deepEqual(now.types.filter(one => one.on).map(one => one.key), [type.key]);
    assert.deepEqual(now.heads, [], 'one type: no heading of a type over the list');
    assert.ok(now.groups.length >= 1 && now.groups.every(group => group.open && group.rows === group.count && group.count >= 1), type.key + ': ' + JSON.stringify(now.groups));
    assert.equal(now.groups.reduce((n, group) => n + group.rows, 0), type.count, type.key + ': the type says how many it holds');
    // Essential or discretionary is said of spending alone.
    assert.equal(now.groups.some(group => group.badge !== ''), type.key === 'spending', type.key);
  }
  // The three levels are drawn three ways: a category's name is heavier and larger than a subcategory's, which is set in from it.
  await page.click('#catKinds [data-kind="spending"]');
  await app.settled();
  const weight = await page.eval(`(() => { const g = document.querySelector('#catList .cat-group'); const n = getComputedStyle(g.querySelector('.cat-n')), t = getComputedStyle(g.querySelector('.cat-subs .row .t'));
    return { head: [parseFloat(n.fontSize), Number(n.fontWeight)], row: [parseFloat(t.fontSize), Number(t.fontWeight)], inset: Math.round(g.querySelector('.cat-subs .row .t').getBoundingClientRect().left - g.querySelector('.cat-n').getBoundingClientRect().left),
      level: g.querySelector('.cat-h').tagName, rail: parseFloat(getComputedStyle(g.querySelector('.cat-subs')).borderLeftWidth) }; })()`);
  assert.ok(weight.head[0] > weight.row[0] && weight.head[1] > weight.row[1], JSON.stringify(weight));
  assert.ok(weight.rail >= 2 && weight.level === 'H2', JSON.stringify(weight));
  await assertSound(page, 'Categories, spending');

  // One category folds; the button folds and unfolds them all, and says which it will do.
  assert.equal((await tree()).fold, 'Collapse all');
  await page.click('#catList .cat-fold');
  await app.idle();
  now = await tree();
  assert.deepEqual([now.groups[0].open, now.groups[0].rows, now.groups[1].open, now.fold], [false, 0, true, 'Expand all']);
  await page.click('#catFold');
  await app.idle();
  now = await tree();
  assert.ok(now.groups.every(group => group.open) && now.fold === 'Collapse all', JSON.stringify(now.fold));
  await page.click('#catFold');
  await app.idle();
  now = await tree();
  assert.ok(now.groups.every(group => !group.open && group.rows === 0) && now.fold === 'Expand all', JSON.stringify(now.fold));
  await assertSound(page, 'Categories, collapsed');
  // By keyboard too: the heading is a button.
  await page.eval(`document.querySelector('#catList .cat-fold').focus()`);
  await page.press('Enter');
  await app.idle();
  now = await tree();
  assert.deepEqual([now.groups[0].open, now.groups[0].rows > 0, await page.eval(`document.activeElement.matches('.cat-fold')`)], [true, true, true]);
  await page.click('#catFold');
  await app.idle();
  assert.ok((await tree()).groups.every(group => group.open));

  // The search looks in every type and at every level: what is found stands under its type and its category.
  await page.click('#catQ');
  await page.type('refund');
  await app.settled();
  now = await tree();
  assert.ok(now.heads.length >= 1 && now.heads.includes('Income'), now.heads.join());
  assert.ok(now.groups.length >= 1 && now.groups.every(group => group.open && group.rows >= 1), JSON.stringify(now.groups));
  assert.match(await page.eval(`document.querySelector('#view .ph .sub').textContent`), /found in every type/);
  await assertSound(page, 'Categories, searching');
  await page.click('#catQ');
  for (let n = 0; n < 6; n++) await page.press('Backspace');
  await app.settled();
  assert.deepEqual((await tree()).heads, []);
  await go('categories');
}));

test('Categories on a phone: the types two by two, each category whole within the screen, its badge under its name when there is no room beside it', attempt(() => app, async () => {
  const page = app.page;
  await size(PHONE);
  await go('categories');
  assert.equal(await over(), 0);
  const types = await page.eval(`[...document.querySelectorAll('#catKinds button')].map(b => { const r = b.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.height)]; })`);
  assert.deepEqual([new Set(types.map(one => one[0])).size, new Set(types.map(one => one[1])).size], [2, 2], JSON.stringify(types));
  assert.ok(types.every(one => one[2] >= 44), JSON.stringify(types));
  // No name is broken inside a word: each stands on whole lines within its card.
  const names = await page.eval(`[...document.querySelectorAll('#catList .cat-group')].map(g => { const n = g.querySelector('.cat-n'), box = g.getBoundingClientRect(), r = n.getBoundingClientRect(); const pen = document.createElement('canvas').getContext('2d'); const s = getComputedStyle(n);
    pen.font = s.fontWeight + ' ' + s.fontSize + ' ' + s.fontFamily; const longest = Math.max(...n.textContent.split(' ').map(word => pen.measureText(word).width));
    return { name: n.textContent, fits: r.width + 4 >= longest, inside: r.left >= box.left && r.right <= box.right + 1 }; })`);
  assert.deepEqual(names.filter(one => !one.fits || !one.inside), []);
  await assertSound(page, 'Categories on a phone');
  await size(WIDE);
}));

// ── New transaction ───────────────────────────────────────────────────────────

test('the Kind of a new transaction runs the width of its form: equal segments, each with its icon, its name and what it means', attempt(() => app, async () => {
  const page = app.page;
  for (const to of [WIDE, DESK, PHONE]) {
    await size(to);
    await go('transactions');
    await app.newTransaction();
    const kind = await page.eval(`(() => { const form = document.querySelector('#addForm .form') ?? document.getElementById('addForm'); const seg = document.querySelector('#addForm .seg.kinds'); const f = form.getBoundingClientRect(), s = seg.getBoundingClientRect(), cs = getComputedStyle(form);
      return { gap: [Math.round(s.left - f.left - parseFloat(cs.paddingLeft)), Math.round(f.right - parseFloat(cs.paddingRight) - s.right)], group: seg.getAttribute('role'), named: document.getElementById(seg.getAttribute('aria-labelledby'))?.textContent ?? '',
        segments: [...seg.querySelectorAll('button')].map(b => ({ width: Math.round(b.getBoundingClientRect().width), icon: b.querySelector('svg') !== null, label: b.querySelector('.seg-l').textContent.trim(), hint: b.querySelector('.seg-h')?.textContent.trim() ?? '',
          hintSeen: (b.querySelector('.seg-h')?.getBoundingClientRect().width ?? 0) > 0 })) }; })()`);
    const where = `${to.width}px: ${JSON.stringify(kind)}`;
    assert.ok(kind.gap[0] <= 2 && kind.gap[1] <= 2, where);
    assert.deepEqual([kind.group, kind.named], ['group', 'Kind'], where);
    assert.deepEqual(kind.segments.map(one => one.label), ['Spending', 'Income', 'Transfer', 'Adjustment'], where);
    assert.ok(Math.max(...kind.segments.map(one => one.width)) - Math.min(...kind.segments.map(one => one.width)) <= 2, where);
    assert.ok(kind.segments.every(one => one.icon && one.hint !== ''), where);
    // What a kind means is read under its name where there is room for it (not on a phone, where four stand in 343px).
    if (to !== PHONE) assert.ok(kind.segments.every(one => one.hintSeen), where);
    assert.equal(await over(), 0, where);
    await assertSound(page, `New transaction at ${to.width}px`);
    await page.press('Escape');
    await app.settled();
  }
  await size(WIDE);
}));
