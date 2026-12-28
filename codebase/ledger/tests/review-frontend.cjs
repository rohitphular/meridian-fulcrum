// Version 0.48, browser side: what the design review changed in how a screen
// is drawn. A screen that is asked for again keeps what it shows; Import,
// Reconcile, Transactions and Categories take their words from the server;
// Accounts draws the server's small cards; and the layout rules the review
// added are in the stylesheet once.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));
const NASTY = '<img src=x onerror=1> & "q"';
const system = read('app/style/ledger-system.css').replace(/\/\*[\s\S]*?\*\//g, '');
const insights = read('app/style/ledger-insights.css').replace(/\/\*[\s\S]*?\*\//g, '');

// The least of an element the mount needs: what it holds, what was set on it, and who listens.
function fakeView() {
  const attributes = {}, listeners = {};
  return {
    innerHTML: '', dataset: {}, attributes, listeners,
    get firstElementChild() { return this.innerHTML === '' ? null : {}; },
    setAttribute(name, value) { attributes[name] = String(value); },
    getAttribute(name) { return attributes[name] ?? null; },
    removeAttribute(name) { delete attributes[name]; },
    hasAttribute(name) { return name in attributes; },
    addEventListener(type, fn, capture) { (listeners[type] ??= []).push({ fn, capture }); },
    querySelectorAll() { return []; }, querySelector() { return null; }, contains() { return false; },
  };
}

const WAIT = '<div id="budRoot"><div class="ph"><h1>Budget</h1></div><div class="card"><p class="mut" role="status">Loading the budget…</p></div></div>';
const PAGE = '<div id="budRoot"><div class="ph"><h1>Budget</h1></div><div class="card">Rent £950.00</div><div class="card">Food</div></div>';

test('a screen asked for again keeps what it shows, marked busy, until the fresh answer replaces it; a first visit still says Loading', async () => {
  const [{ state }, paint] = await Promise.all([load('app/core/state.js'), load('app/core/paint.js')]);
  const view = fakeView();
  const mount = paint.viewMount(view);
  state.locked = false;
  state.section = 'budget';
  // The first time there is nothing to keep: the screen says it is loading.
  mount.innerHTML = WAIT;
  assert.equal(view.innerHTML, WAIT);
  assert.equal(view.getAttribute('aria-busy'), null);
  mount.innerHTML = PAGE;
  assert.equal(view.innerHTML, PAGE);
  // After a save the section draws its loading state: what is on screen stays, and is marked.
  mount.innerHTML = WAIT;
  assert.equal(view.innerHTML, PAGE);
  assert.equal(view.getAttribute('aria-busy'), 'true');
  // Asked twice before the answer: still kept.
  mount.innerHTML = WAIT;
  assert.equal(view.innerHTML, PAGE);
  // The answer replaces it in place and the mark goes.
  const fresh = PAGE.replace('£950.00', '£975.00');
  mount.innerHTML = fresh;
  assert.equal(view.innerHTML, fresh);
  assert.equal(view.getAttribute('aria-busy'), null);

  // Another section's loading state is never drawn over this one's content as if it were its own.
  state.section = 'debts';
  const other = WAIT.replace('budRoot', 'debtRoot');
  mount.innerHTML = other;
  assert.equal(view.innerHTML, other);
  assert.equal(view.getAttribute('aria-busy'), null);
  // A screen that failed is not kept while it is tried again: it says Loading.
  mount.innerHTML = '<div class="ph"><h1>Debts</h1></div><div class="card"><div class="msg err" role="alert">No.</div><button id="debtRetry">Try again</button></div>';
  mount.innerHTML = other;
  assert.equal(view.innerHTML, other);
  // A part of a screen that is loading (a card of Settings) is the screen itself, not a wait: it is drawn.
  state.section = 'settings';
  const settings = '<div class="card">Connection</div><div class="card"><p class="mut" role="status">Loading settings…</p></div><div class="card">Sync</div>';
  mount.innerHTML = settings;
  mount.innerHTML = settings.replace('Connection', 'Connected');
  assert.equal(view.innerHTML, settings.replace('Connection', 'Connected'));
  // Nothing is kept, and nothing drawn, while the app is locked.
  state.locked = true;
  mount.innerHTML = WAIT;
  assert.equal(view.innerHTML, settings.replace('Connection', 'Connected'));
  state.locked = false;
});

test('what is kept answers no press and no key until it is replaced, except Tab, which still leaves the screen', async () => {
  const [{ state }, paint] = await Promise.all([load('app/core/state.js'), load('app/core/paint.js')]);
  const view = fakeView();
  const mount = paint.viewMount(view);
  state.locked = false;
  state.section = 'budget';
  const press = (type, more = {}) => {
    const event = { type, stopped: false, prevented: false, stopImmediatePropagation() { this.stopped = true; }, preventDefault() { this.prevented = true; }, ...more };
    for (const { fn } of view.listeners[type]) fn(event);
    return [event.stopped, event.prevented];
  };
  for (const type of ['click', 'keydown', 'input', 'change', 'submit', 'pointerdown']) assert.ok(view.listeners[type].every(entry => entry.capture === true), type + ' is heard before the section hears it');
  mount.innerHTML = PAGE;
  assert.deepEqual(press('click'), [false, false]);
  mount.innerHTML = WAIT;
  assert.deepEqual(press('click'), [true, true]);
  assert.deepEqual(press('keydown', { key: 'Enter' }), [true, true]);
  assert.deepEqual(press('keydown', { key: 'Tab' }), [false, false]);
  assert.deepEqual(press('submit'), [true, true]);
  mount.innerHTML = PAGE;
  assert.deepEqual(press('click'), [false, false]);
  assert.deepEqual(press('keydown', { key: 'Enter' }), [false, false]);
  // Dimmed, and not to be pressed, by the stylesheet; nothing moves for someone who asked for less motion.
  assert.match(system, /#view\[aria-busy="true"\]>\*\{opacity:\.55;pointer-events:none\}/);
});

test('Import and Reconcile: the title, the server\u2019s line of facts and its disclosure; an older server keeps its sentence', () => {
  for (const file of ['import', 'reconcile']) {
    const source = read(`app/sections/${file}.js`);
    assert.ok(/typeof \w+\.summary === 'string' \? pageHead\([^)]*\.summary, '', trail\) \+ disclosure\(\w+\.how\) : pageHead\([^)]*\.intro, '', trail\)/.test(source), file);   // with the trail above it (0.55)
    // No screen writes the label or the sentence itself.
    assert.equal(/About this|Nothing is saved|agrees with the statement/.test(source), false, file);
  }
});

test('Transactions has no loose paragraph under its list, and Categories writes none of the words of its fold', () => {
  const tx = read('app/sections/transactions.js');
  assert.ok(tx.includes('disclosure(d.how)'));
  assert.equal(/tx-conv|converted_note/.test(tx), false);
  const cat = read('app/sections/categories.js');
  for (const words of ['Account groups', 'A category names a group', '<th>Group</th>', 'Kinds of account', 'Your accounts']) assert.equal(cat.includes(words), false, words);
  assert.ok(cat.includes('fold.columns.map(label => `<th>${esc(label)}</th>`)'));
  assert.ok(cat.includes('${esc(fold.title)}') && cat.includes("${esc(fold.text ?? '')}"));
});

test('the small card of measures is one shared piece: Budget and Accounts draw the server\u2019s rows with it, escaped', async () => {
  const { meterCard } = await load('_shared/components.js');
  const html = meterCard({ title: 'What you own', rows: [{ label: 'Cash & Bank', bar: { percent: '66.66', tone: 'share', label: 'Cash & Bank: 67% of what you own' }, text: '£6,000', small: '67%' }] });
  assert.equal(html, '<div class="card"><div class="card-h"><h2>What you own</h2></div><div class="list meters"><div class="row"><div class="body"><div class="t">Cash &amp; Bank</div>'
    + '<div class="bar" role="img" aria-label="Cash &amp; Bank: 67% of what you own"><i class="share" style="width:66.66%"></i></div></div><div class="amt">£6,000<small>67%</small></div></div></div></div>');
  assert.equal(meterCard({ title: NASTY, rows: [{ label: NASTY, bar: null, text: NASTY, small: NASTY }] }).includes('<img'), false);
  for (const none of [null, undefined, 'x', {}, { title: 'T', rows: [] }]) assert.equal(meterCard(none), '');
  assert.ok(read('app/sections/accounts.js').includes('side.map(meterCard)'));
  assert.equal((await load('app/sections/budget.js')).meterCard, meterCard);
  // Accounts writes none of the cards' words.
  assert.equal(/What you own|Held in|What you owe/.test(read('app/sections/accounts.js')), false);
});

test('the layout rules of the review are in the stylesheet, each once', () => {
  for (const rule of [
    // One strip height from 720px, with a note or without.
    '.strip{min-height:82px}', '.strip:not(:has(small))>.strip-i{align-items:center}',
    // Home: what needs attention is as tall as the cards beside it.
    '.home-grid:not(.solo) .home-a{grid-row:1/span 4;grid-template-rows:subgrid}',
    // Goals: an opened card grows alone.
    '.goals:has(.row[aria-expanded="true"]){align-items:start}',
    // The form: an account is read whole, and an open list of categories holds no gap open.
    '.add-form .field.wide:has(>#addPick[aria-expanded="true"]){grid-row:span 5}',
    // Recurring: the amount ends the row; Confirm stands where the status is said.
    '.rt.rt-recurring .rec-item>.row>.amt{margin-right:0}',
    '.rt.rt-recurring .rec-item:not(.open):has(>.row-acts.due)>.row>.body>.rt-c:last-child>.badge{visibility:hidden}',
    // Accounts: its small cards have a column of their own on a wide window.
    '.acc-two:has(>.acc-side){grid-template-columns:minmax(0,1fr) minmax(300px,380px)}',
  ]) assert.equal(system.split(rule).length - 1, 1, rule);
  // A figure written beside a point is never run through by the line: it is drawn on a halo of the card's colour.
  assert.match(insights, /\.ch-dl\{[^}]*paint-order:stroke;stroke:var\(--panel\);stroke-width:4px/);
  // On a phone a table's cells give up room before the table needs moving sideways.
  assert.match(insights, /@media\(max-width:719px\)\{\s*\.ins-table tbody th,\.ins-table tfoot th\{padding:10px 4px;min-width:64px/);
});
