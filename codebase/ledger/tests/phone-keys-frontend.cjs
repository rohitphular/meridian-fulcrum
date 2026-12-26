// Review round 3 (0.50), browser side: a phone, and a keyboard.
//   R3-1  what has the keyboard is scrolled clear of the bar at the top and of the dock
//   R3-2  a message never takes the keyboard away with it
//   R3-3  the fold of everything that recurs is as the page shows it when a row in it is opened
//   R3-4  Export's choices give the keyboard back to a button that is on screen
//   R3-5  a question asked inside a form or a row takes the keyboard
//   R3-6  a phone on its side: the side bar clear of the notch, the bar at the top out of the way
//   R3-7  a heading that sorts says which way in words
//   R3-8  a search field has the keyboard's Search key
// The page itself is driven in tests/e2e/phone.e2e.cjs and keys.e2e.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { stubDom } = require('./support/stub-dom.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));
const NASTY = '<b>"x"</b> & $1';

test('a message that goes by itself waits while the keyboard is on it, and takes the keyboard nowhere but back when it goes', async () => {
  const dom = stubDom();
  globalThis.document = dom.document;
  const { showMsg, hideMsg } = await load('_shared/ui.js');
  const banner = dom.document.getElementById('msgBanner'), close = dom.document.getElementById('msgClose');
  const focused = [];
  const main = { focus: () => { focused.push('main'); } };
  dom.document.querySelector = selector => (selector === 'main[tabindex]' ? main : null);
  const realSet = globalThis.setTimeout, realClear = globalThis.clearTimeout;
  const timers = [];
  globalThis.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
  globalThis.clearTimeout = () => {};
  const on = node => { dom.document.activeElement = node; banner.contains = other => other === close && node === close; };
  try {
    // A plain "Saved." is wired like one with a button: it waits while it is in hand.
    showMsg('Saved.');
    assert.equal(timers.at(-1).ms, 4500);
    for (const type of ['focusin', 'pointerenter', 'focusout', 'pointerleave']) assert.equal(banner.listeners[type].length, 1, type);
    banner.classList.remove('hidden');
    // Its time is up while the keyboard is on Dismiss: it stays.
    on(close);
    timers.at(-1).fn();
    assert.equal(banner.classList.contains('hidden'), false, 'it stays while the keyboard is on it');
    assert.deepEqual(focused, []);
    // The keyboard leaves: it goes its usual time after that.
    const count = timers.length;
    on(null);
    for (const fn of banner.listeners.focusout) fn();
    assert.deepEqual([timers.length, timers.at(-1).ms], [count + 1, 4500]);
    timers.at(-1).fn();
    assert.equal(banner.classList.contains('hidden'), true);
    assert.deepEqual(focused, [], 'nothing takes the keyboard when it was not on the message');
    // Dismiss pressed with the keyboard on it: the main region takes the keyboard, not the top of the document.
    showMsg('Saved.');
    banner.classList.remove('hidden');
    on(close);
    hideMsg();
    assert.deepEqual([banner.classList.contains('hidden'), focused], [true, ['main']]);
    // A warning stays until it is dismissed: no timer is set for it, and letting go of it starts none.
    const before = timers.length;
    showMsg('Not saved.', 'warn');
    for (const fn of banner.listeners.focusout) fn();
    assert.equal(timers.length, before);
    on(null);
    hideMsg();
  } finally {
    globalThis.setTimeout = realSet;
    globalThis.clearTimeout = realClear;
  }
});

test('a heading that sorts says which way in the server\u2019s words, to a screen reader as well; without the words it is drawn as before', async () => {
  const { recordHead } = await load('_shared/records.js');
  const columns = [{ key: 'payee', label: 'Payee', sort: true }, { key: 'type', label: 'Type', sort: true }, { key: 'total', label: 'Total', numeric: true, sort: true }];
  const words = { label: 'Sort by', up: 'ascending', down: 'descending' };
  const buttons = html => [...html.matchAll(/<button[^>]*class="rt-sort"[^>]*>[\s\S]*?<\/button>/g)].map(found => found[0]);
  const none = buttons(recordHead({ columns, sort_words: words }));
  assert.equal(none.length, 3);
  for (const button of none) { assert.match(button, /aria-pressed="false" title="Sort by (Payee|Type|Total)"/); assert.equal(button.includes('class="vh"'), false); }
  const [, , down] = buttons(recordHead({ columns, sort_words: words }, { sort: { key: 'total', dir: 'down' } }));
  assert.match(down, /aria-pressed="true" title="Sort by Total">Total<span class="vh">, descending<\/span><i class="rt-arrow down" aria-hidden="true"><\/i>/);
  const [up] = buttons(recordHead({ columns, sort_words: words }, { sort: { key: 'payee', dir: 'up' } }));
  assert.match(up, /<span class="vh">, ascending<\/span><i class="rt-arrow up"/);
  // A server that sends no words, or words that are not words: the button alone, and nothing invented here.
  for (const sort_words of [undefined, null, 7, {}, { label: 3, up: null, down: [] }]) {
    const html = recordHead({ columns, sort_words }, { sort: { key: 'total', dir: 'down' } });
    assert.equal(html.includes('title='), false);
    assert.equal(html.includes('class="vh"'), false);
    assert.match(html, /aria-pressed="true"/);
  }
  // The words are the server's, so they are escaped.
  const nasty = recordHead({ columns, sort_words: { label: NASTY, up: NASTY, down: NASTY } }, { sort: { key: 'payee', dir: 'up' } });
  assert.equal(nasty.includes('<b>'), false);
  assert.ok(nasty.includes('&lt;b&gt;'));
  const source = read('_shared/records.js');
  for (const word of ['ascending', 'descending', 'Sort by']) assert.equal(source.includes(word), false, `records.js holds no word of its own: ${word}`);
});

test('the stylesheet keeps what has the keyboard clear of the bars, the side bar clear of the notch, and a sheet inside the window', () => {
  const css = read('app/style/ledger-system.css').replace(/\/\*[\s\S]*?\*\//g, '');
  // R3-1: the page scrolls a focused control clear of the bar at the top, and of the dock where there is one.
  assert.ok(css.includes('html{scroll-padding-top:calc(75px + var(--sat))}'));
  assert.ok(css.includes('@media(max-width:719px){html{scroll-padding-bottom:calc(var(--dock) + var(--sab) + 12px)}}'));
  // R3-6: a short window lets the bar scroll away; the side bar takes the notch's inset, and the page beside it does not take it again.
  assert.match(css, /@media\(max-height:480px\)\{\.top\{position:static\}/);
  assert.ok(css.includes('.side{width:calc(236px + var(--sal));padding-left:calc(12px + var(--sal))}'));
  assert.ok(css.includes('.side{width:calc(76px + var(--sal));padding-left:calc(10px + var(--sal))}'));
  assert.match(css, /@media\(min-width:720px\)\{[^@]*\.top,\.wrap\{padding-left:16px\}\}/);
  // The sheet and the lists over the page scroll inside themselves.
  assert.ok(css.includes('.sheet-in{max-height:100dvh;overflow-y:auto;overscroll-behavior:contain}'));
  assert.ok(css.includes('dialog.outbox{overscroll-behavior:contain}'));
  // The page says it reaches under the notch, and the tokens read the insets.
  assert.match(read('app/index.html'), /<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">/);
  const tokens = read('_shared/style-tokens.css');
  for (const side of ['top', 'bottom', 'left', 'right']) assert.ok(tokens.includes(`env(safe-area-inset-${side}, 0px)`), side);
  // No rule sets a field under 16px on a phone that zooms: the one smaller month is below 320px.
  assert.match(css, /@media\(max-width:319px\)\{[^@]*\.monthbox select\{font-size:var\(--text-md\)\}\}/);
});

test('every search field has the keyboard\u2019s Search key, and every amount the keyboard with a decimal point', () => {
  const files = ['app/sections/transactions.js', 'app/sections/payees.js', 'app/sections/categories.js', 'app/sections/add-form.js'];
  for (const file of files) {
    const fields = read(file).match(/<input[^>]*type="search"[^>]*>/g) ?? [];
    assert.equal(fields.length, 1, file);
    assert.match(fields[0], /autocomplete="off" enterkeyhint="search"/, file);
  }
  for (const [file, id] of [['app/sections/add-form.js', 'addAmount'], ['app/sections/add-form.js', 'addAmount2'], ['app/sections/recurring.js', 'recAmount'], ['app/sections/budget.js', 'budAmount']]) {
    assert.match(read(file), new RegExp(`<input id="${id}"[^>]*inputmode="decimal"`), id);
  }
});

test('a question asked in a form or a row takes the keyboard, and Escape or its "no" gives it back to the button that asked', () => {
  // The answer that changes nothing has the keyboard when the question opens; it hands it back when pressed.
  assert.ok(read('app/sections/accounts.js').includes("_repaint(); el(a.form.closing ? 'accCloseNo' : 'accClose')?.focus({ preventScroll: true }); return; }"));
  assert.ok(read('app/sections/recurring.js').includes("_repaint(); el(r.form.stopping ? 'recStopNo' : 'recStop')?.focus({ preventScroll: true }); return; }"));
  assert.ok(read('app/sections/goals.js').includes("button[data-act=\"${act === ask ? ask + '-no' : ask}\"]"));
  const nav = read('app/core/nav.js');
  assert.ok(nav.includes("a.form.closing = false; focusNext('#accClose'); return true;"));
  assert.ok(nav.includes("r.form.stopping = false; focusNext('#recStop'); return true;"));
  // R3-3: the fold is read from the page before anything is drawn again.
  assert.ok(read('app/sections/recurring.js').includes("if (typeof el('recAll')?.open === 'boolean') state.recurring.allOpen = el('recAll').open;"));
  // R3-4: Export put away looks for a button that is on screen.
  assert.ok(read('app/sections/transactions.js').includes("_exportWas ? 'button[data-export], button[data-more]' : 'button[data-more]'"));
});
