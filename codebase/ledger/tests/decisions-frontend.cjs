// Version 0.38, browser side.
//   1. The buttons over the Transactions list are the server's, in its order;
//      the stylesheet shows a phone Select alone, as an icon (0.74).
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
  { key: 'select', label: 'Select', icon: 'check', mode: 'select' }];

// ── 1. The buttons over the list ─────────────────────────────────────────────

test('the buttons over the list are the server\u2019s actions, in its order, with no menu of the page\u2019s own', async () => {
  stubDom();
  const { screenActions } = await load('app/sections/transactions.js');
  const html = screenActions({ actions: ACTIONS });
  assert.match(html, /^<div class="ctl tx-act"><button type="button" data-go="import"><svg[\s\S]*?<button type="button" data-export="export" aria-expanded="false"><svg[\s\S]*?<button type="button" data-mode="select"><svg[\s\S]*?<\/button><\/div>$/);
  assert.equal(html.match(/<button/g).length, 3);
  assert.equal(/tx-menu|tx-more-btn|data-more/.test(html + sectionSource('transactions') + read('app/style/ledger.css') + read('app/style/ledger-phone.css')), false);
});

test('on a phone Select is an icon in the title row, 44px, and Import and Export are not there', () => {
  const phone = read('app/style/ledger-phone.css');
  assert.ok(phone.includes('.tx-act>button{width:44px;padding:0;font-size:0;') && phone.includes('[data-go^="import"],[data-export],#txExport,#setImport{display:none!important}'));
  assert.match(read('app/style/ledger.css') + read('app/style/ledger-system.css'), /\nbutton\{[^}]*min-height:44px/);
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
  assert.match(read('app/index.html'), /var LEDGER_VERSION = '1\.19';/);
  assert.match(read('app/sw.js'), /const VERSION = '1\.19';/);
  assert.match(read('api/app-config.gs'), /const APP_VERSION {5}= '1\.19';/);
});
