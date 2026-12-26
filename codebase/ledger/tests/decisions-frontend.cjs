// Version 0.38, browser side.
//   1. Transactions on a narrow screen keeps one action in sight and folds the
//      rest under one button. Which ones, and the button's words, are the
//      server's (`actions_menu`); the stylesheet decides by the width.
//   2. A tap that lands while the screen is drawn again is not lost
//      (`initPress` in core/paint.js).
//   3. Home draws the server's sentence about loan interest counted once.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { stubDom } = require('./support/stub-dom.cjs');
const { sectionSource } = require('./support/section-source.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));

const ACTIONS = [{ key: 'import', label: 'Import statement', icon: 'doc', section: 'import' },
  { key: 'export', label: 'Export', icon: 'download', export: { title: 'Export', hint: 'A file.', cancel_label: 'Cancel', choices: [{ scope: 'list', label: 'What this list shows' }] } },
  { key: 'select', label: 'Select', icon: 'check', mode: 'select' }, { key: 'deleted', label: 'Recently deleted', icon: 'trash', view: 'deleted' }];
const MENU = { label: 'More <actions>', icon: 'more', keys: ['export', 'deleted', 'import'] };

// ── 1. The folded actions ─────────────────────────────────────────────────────

test('the server\u2019s folded actions are marked and its button comes after them; the order and every other button are as before', async () => {
  stubDom();
  const { screenActions } = await load('app/sections/transactions.js');
  const html = screenActions({ actions: ACTIONS, actions_menu: MENU });
  assert.match(html, /^<div class="ctl tx-act"><button type="button" class="tx-sec" data-go="import"><svg/);
  assert.ok(html.includes('<button type="button" class="tx-sec" data-export="export" aria-expanded="false">'));
  assert.match(html, /<button type="button" data-mode="select"><svg/);      // the one that stays in sight
  assert.ok(html.includes('<button type="button" class="tx-sec" data-view="deleted">'));
  // The button is the server's words, escaped, after the actions, and says whether they are shown.
  assert.match(html, /<button type="button" class="tx-more-btn" data-more="actions" aria-expanded="false"><svg[\s\S]*?More &lt;actions&gt;<\/button><\/div>$/);
  assert.deepEqual(['data-go', 'data-export', 'data-mode', 'data-view', 'data-more'].map(name => html.indexOf(name)).slice().sort((a, b) => a - b), ['data-go', 'data-export', 'data-mode', 'data-view', 'data-more'].map(name => html.indexOf(name)));

  const open = screenActions({ actions: ACTIONS, actions_menu: MENU }, false, true);
  assert.match(open, /^<div class="ctl tx-act open">/);
  assert.ok(open.includes('data-more="actions" aria-expanded="true"'));
});

test('nothing is folded unless the server says so, and never fewer than two or all of them', async () => {
  stubDom();
  const { screenActions } = await load('app/sections/transactions.js');
  const plain = screenActions({ actions: ACTIONS });
  for (const menu of [undefined, null, 'More', {}, { label: 'More', icon: 'more' }, { label: 'More', icon: 'more', keys: ['export'] }, { label: 'More', icon: 'more', keys: ['nothing', 'here'] },
    { label: 'More', icon: 'more', keys: ACTIONS.map(action => action.key) }, { label: 7, icon: 'more', keys: ['export', 'deleted'] }]) {
    assert.equal(screenActions({ actions: ACTIONS, actions_menu: menu }), plain, JSON.stringify(menu));
  }
  assert.equal(/tx-sec|tx-more-btn|data-more/.test(plain), false);
});

test('the section holds no list of its own: which actions fold and the button\u2019s word are not written in the page', () => {
  const source = sectionSource('transactions');
  assert.equal(/['"`>]More['"`<]/.test(source), false);
  assert.equal(/keys: \[/.test(source), false);
  assert.ok(source.includes('screenActions(d, t.exporting === true, t.more === true)'));
  // The button shows and puts away; choosing a folded action puts them away; Escape does too, like any layer.
  assert.ok(source.includes('if (b !== null && b.dataset.more !== undefined) { _showMore(state.transactions.more !== true); return; }'));
  assert.ok(source.includes("const target = el('txRoot').querySelector(open ? '.tx-act > .tx-sec' : 'button[data-more]');"));
});

test('Escape puts the folded actions away before anything else of the list, and a reload closes them', async () => {
  stubDom();
  const { closeLayer } = await load('app/core/nav.js');
  const s = { moreOpen: false, section: 'transactions', transactions: { deleting: null, exporting: false, more: true }, selection: { on: false, ids: [], form: null }, deleted: { open: false } };
  assert.equal(closeLayer(s), 'section');
  assert.equal(s.transactions.more, false);
  assert.equal(closeLayer(s), null);
  assert.ok(read('app/core/state.js').includes("exporting: false, more: false, focusNew: false }"));
  assert.ok(sectionSource('transactions').includes("status: 'loading', data: null, message: '', open: null, deleting: null, more: false };"));
});

test('the stylesheet folds only on a phone, shows the folded ones one to a line, and leaves a wide screen as it was', () => {
  const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css'));
  assert.ok(css.includes('.tx-more-btn{display:none}'));
  assert.ok(css.includes('@media(max-width:719px){.tx-more-btn{display:inline-flex}.tx-act>.tx-sec{display:none}.tx-act.open>.tx-sec{display:inline-flex;order:1;flex:1 1 100%;justify-content:flex-start}}'));
  // Every button is at least 44px tall: the folded ones are ordinary buttons.
  assert.match(css, /\nbutton\{[^}]*min-height:44px/);
});

// ── 2. A press the screen was drawn again under ───────────────────────────────

function pressRig() {
  const listeners = {};
  let under = null;
  const doc = {
    addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn); },
    removeEventListener: (type, fn) => { listeners[type] = (listeners[type] ?? []).filter(other => other !== fn); },
    elementFromPoint: () => under,
  };
  const fire = (type, event) => (listeners[type] ?? []).slice().forEach(fn => fn(event));
  const control = (fields = {}) => {
    const node = { tagName: 'BUTTON', id: '', dataset: { act: 'edit', id: '7' }, textContent: 'Edit', disabled: false, isConnected: true, clicks: 0,
      getAttribute: () => null, closest() { return this; }, click() { this.clicks++; }, ...fields };
    return node;
  };
  return { doc, fire, control, put: node => { under = node; }, wait: () => new Promise(resolve => setTimeout(resolve, 120)) };
}

test('a control that was replaced by one just like it between the press and the release is clicked', async () => {
  const { initPress } = await load('app/core/paint.js');
  const rig = pressRig();
  initPress(rig.doc);
  const old = rig.control(), fresh = rig.control();
  rig.fire('pointerdown', { target: old, button: 0 });
  old.isConnected = false;            // the screen was drawn again
  rig.put(fresh);
  rig.fire('pointerup', { clientX: 10, clientY: 10 });
  assert.equal(fresh.clicks, 0);      // the browser is given a moment to send the click itself
  await rig.wait();
  assert.deepEqual([fresh.clicks, old.clicks], [1, 0]);
});

test('nothing is clicked when the control is still there, when another control is in its place, or when the browser sent the click itself', async () => {
  const { initPress } = await load('app/core/paint.js');
  const rig = pressRig();
  initPress(rig.doc);

  // Still in the page: an ordinary tap, the browser's own click.
  const kept = rig.control();
  rig.put(kept);
  rig.fire('pointerdown', { target: kept, button: 0 });
  rig.fire('pointerup', { clientX: 10, clientY: 10 });
  await rig.wait();
  assert.equal(kept.clicks, 0);

  // Replaced by something else: other words, another row, a disabled twin, or nothing at all.
  for (const other of [rig.control({ textContent: 'Delete' }), rig.control({ dataset: { act: 'edit', id: '8' } }), rig.control({ disabled: true }), null]) {
    const old = rig.control();
    rig.fire('pointerdown', { target: old, button: 0 });
    old.isConnected = false;
    rig.put(other);
    rig.fire('pointerup', { clientX: 10, clientY: 10 });
    await rig.wait();
    if (other !== null) assert.equal(other.clicks, 0, other.textContent);
  }

  // The browser clicked the new control itself: no second click.
  const old = rig.control(), fresh = rig.control();
  rig.fire('pointerdown', { target: old, button: 0 });
  old.isConnected = false;
  rig.put(fresh);
  rig.fire('pointerup', { clientX: 10, clientY: 10 });
  rig.fire('click', { isTrusted: true, target: fresh });
  await rig.wait();
  assert.equal(fresh.clicks, 0);

  // A press that was cancelled (the finger scrolled), the right button, a second finger: nothing.
  for (const down of [{ button: 2 }, { button: 0, isPrimary: false }, { button: 0, cancel: true }]) {
    const gone = rig.control(), twin = rig.control();
    rig.fire('pointerdown', { target: gone, ...down });
    if (down.cancel) rig.fire('pointercancel', {});
    gone.isConnected = false;
    rig.put(twin);
    rig.fire('pointerup', { clientX: 10, clientY: 10 });
    await rig.wait();
    assert.equal(twin.clicks, 0, JSON.stringify(down));
  }
});

test('the page starts it once, for the whole document', () => {
  const main = read('app/main.js');
  assert.ok(main.includes("import { nameSections, initPress } from './core/paint.js';"));
  assert.equal(main.split('initPress();').length, 2);
});

// ── 3. Home ───────────────────────────────────────────────────────────────────

test('Home draws the server\u2019s sentence about interest already in Spending, escaped, and nothing when there is none', async () => {
  stubDom();
  const { cardsNote } = await load('app/sections/home.js');
  assert.equal(cardsNote({ amount: '100.00', text: '£100', show: true, note: '£100 <of> the repayments' }), '<p class="sub home-cards">£100 &lt;of&gt; the repayments</p>');
  assert.deepEqual([cardsNote({ show: false, note: '' }), cardsNote(undefined), cardsNote(null)], ['', '', '']);
  // Since review round 5 it is a line of `how`, behind the disclosure under the tiles (round5-rules-frontend.cjs).
  assert.ok(read('app/sections/home.js').includes("+ cardsNote(d.cards_paid)\n    + cardsNote(d.rounding)\n    + disclosure(d.how, { className: 'home-how' })\n"));
});

test('the page, the worker and the backend are version 0.47', () => {
  assert.match(read('app/index.html'), /var LEDGER_VERSION = '0\.52';/);
  assert.match(read('app/sw.js'), /const VERSION = '0\.52';/);
  assert.match(read('api/app-config.gs'), /const APP_VERSION {5}= '0\.52';/);
});
