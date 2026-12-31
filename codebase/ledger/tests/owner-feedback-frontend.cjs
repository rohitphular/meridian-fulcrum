// Version 0.39, browser side (owner feedback).
//   1. A section's body is as wide as the window: the page has no width cap and
//      is not centred. A form keeps a readable width (--form) from the left
//      edge; card grids gain columns.
//   2. The form a transaction is added in is part of Transactions: not a
//      section, opened by the server's primary action; the dock of a phone
//      keeps its raised + as a shortcut. Save shows the list; the form's second
//      save keeps the form.
//   3. A dropdown's arrow is the stylesheet's: in the middle of the field's
//      height, the same distance from the edge as the words, with room kept
//      for it.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { stubDom } = require('./support/stub-dom.cjs');
const { sectionSource } = require('./support/section-source.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));
const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css'));
const tokens = read('_shared/style-tokens.css');
// Every declaration block of a selector, outside any @media, in file order.
const rules = selector => css.split('\n').filter(line => line.startsWith(selector + '{')).map(line => line.slice(selector.length + 1, line.indexOf('}')));

// ── 1. Full-width bodies ──────────────────────────────────────────────────────

test('the page body has no width cap and is not centred; only its padding stands beside it', () => {
  assert.deepEqual(rules('.wrap'), ['padding:14px max(16px,var(--sar)) 48px max(16px,var(--sal))']);
  assert.equal(/\.wrap\{[^}]*(max-width|margin)/.test(css), false);
  assert.equal(/\.main\{[^}]*max-width/.test(css), false);
  assert.equal(/#view\{[^}]*max-width/.test(css), false);
});

test('a form keeps a readable width from the left edge: one token, used by every form, and none is centred', () => {
  assert.ok(css.includes(':root{--form:680px}'));
  assert.deepEqual(rules('.addwrap'), ['max-width:var(--form)']);
  assert.deepEqual(rules('.narrow'), ['max-width:var(--form)']);
  assert.ok(css.includes('.acc-form,.pay-new,.tx-bulk,.tx-exp,.pay-edit,.imp-edit{max-width:var(--form)}'));
  for (const selector of ['.addwrap', '.narrow', '.acc-form', '.pay-new', '.tx-bulk', '.tx-exp', '.pay-edit', '.imp-edit']) {
    assert.equal(new RegExp(selector.replace('.', '\\.') + '\\{[^}]*margin:[^;}]*auto').test(css), false, selector);
  }
  // 0.44: from 1100px a form that is a whole card spans the body, four fields across; the small questions keep --form.
  assert.ok(css.includes('@media(min-width:1100px){\n.addwrap,.acc-form{max-width:none}\n.add-form .form,.acc-form .form{grid-template-columns:repeat(4,minmax(0,1fr));align-items:start}\n.add-form .field.wide,.acc-form .field.wide{grid-column:span 2}'));
});

test('lists and card grids use the width: account groups and settings gain columns, Budget\u2019s rows are not held to a line of prose', async () => {
  assert.ok(css.includes('.cols{display:grid;gap:14px;grid-template-columns:repeat(auto-fill,minmax(min(420px,100%),1fr));align-items:start;margin-bottom:14px}'));
  assert.ok(css.includes('.set-cols{columns:440px;column-gap:14px}'));
  assert.ok(css.includes('.set-cols>*{break-inside:avoid}'));
  assert.equal(/\.bud(\.[\w-]+)*(>[.\w-]+)*\{[^}]*max-width:\d+ch/.test(css), false);   // one table of records since 0.46: nothing holds a row to a line of prose
  // min(…,100%) keeps one column from being wider than a phone.
  assert.equal(/minmax\(4\d\dpx,1fr\)/.test(css.slice(css.indexOf(':root{--form:680px}'))), false);
  assert.ok(read('app/sections/accounts.js').includes('<div class="cols">'));
  assert.ok(read('app/sections/settings.js').includes('<div class="set-cols" id="setRoot">'));
  assert.equal(read('app/sections/settings.js').includes('class="narrow" id="setRoot"'), false);
});

// ── 2. New transaction, inside Transactions ───────────────────────────────────

test('the navigation lists no form: Add is not a section; it is a form of Transactions, and the dock\u2019s one shortcut', async () => {
  stubDom();
  const { SECTIONS } = await load('app/sections/sections.js');
  const { FORMS, dockKeys } = await load('app/sections/forms.js');
  const { dockLayout } = await load('_shared/utils.js');
  assert.equal(SECTIONS.some(section => section.key === 'add' || /add|new transaction/i.test(section.label)), false);
  const add = FORMS.find(form => form.key === 'add');
  assert.deepEqual({ ...add, render: typeof add.render }, { key: 'add', label: 'New transaction', dockLabel: 'New', icon: 'plus', render: 'function', parent: 'transactions', home: 'transactions', dock: true, sheetOnly: true, headingTitle: true });
  assert.deepEqual(FORMS.filter(form => form.dock === true).map(form => form.key), ['add']);

  const keys = SECTIONS.map(section => section.key);
  assert.deepEqual(dockKeys(keys).slice(0, 4), ['home', 'transactions', 'add', 'accounts']);
  assert.equal(dockKeys(keys).length, keys.length + 1);
  assert.deepEqual(keys.slice(0, 4), ['home', 'alerts', 'transactions', 'accounts'], 'the list handed in is not changed');
  // The dock of a phone: Home, Transactions, the raised +, Accounts, More.
  const dock = dockLayout(dockKeys(keys));
  assert.deepEqual(dock.main, ['home', 'transactions', 'add', 'accounts']);
  assert.equal(dock.raised, true);
  assert.equal(dock.rest.includes('add'), false);
  // Alerts, second in the side bar, is the first thing in the More sheet (0.56): the bell is always in sight.
  assert.deepEqual(dock.rest, ['alerts', ...keys.slice(4)]);
});

test('the side bar and the More sheet are drawn from the sections only; the dock adds the shortcut, which is never the current section', () => {
  const nav = read('app/core/nav.js');
  assert.ok(nav.includes('dockLayout(dockKeys(SECTIONS.map(s => s.key)))'));
  assert.ok(nav.includes('section.dock === true'));
  // A form remembered as the section from before 0.39 opens as its section, not as a form with nothing behind it.
  assert.ok(nav.includes("const section = first && asked.parent !== undefined ? _byKey(asked.parent) ?? SECTIONS[0] : asked;"));
  // The form's own h1 is what the tab and the announcer say.
  assert.ok(nav.includes('_heading(section) ?? section.label'));
});

test('Transactions draws the server\u2019s primary action as its primary button, first, and holds no button of its own for it', async () => {
  stubDom();
  const { screenActions, primaryAction } = await load('app/sections/transactions.js');
  const actions = [{ key: 'new', label: 'New <transaction>', icon: 'plus', section: 'add', primary: true }, { key: 'import', label: 'Import statement', icon: 'doc', section: 'import' },
    { key: 'select', label: 'Select', icon: 'check', mode: 'select' }, { key: 'deleted', label: 'Recently deleted', icon: 'trash', view: 'deleted' }];
  const html = screenActions({ actions, actions_menu: { label: 'More', icon: 'more', keys: ['deleted', 'import'] } });
  // Since 0.41 the primary button stands in the title row, right after the
  // heading, and the other actions are the right-hand side of the toolbar.
  const main = primaryAction({ actions, actions_menu: { label: 'More', icon: 'more', keys: ['deleted', 'import'] } });
  assert.match(main, /^<button type="button" class="primary" data-go="add"><svg[\s\S]*?New &lt;transaction&gt;<\/button>$/);
  assert.match(html, /^<div class="ctl tx-act"><button type="button" data-mode="select"><svg[\s\S]*?<\/button><div class="tx-menu"><button type="button" data-go="import">/);
  assert.equal((main + html).match(/class="primary"/g).length, 1);
  // Without the server's word there is no such button: the page has none of its own.
  assert.equal(primaryAction({ actions: actions.slice(1) }), '');
  assert.equal(screenActions({ actions: actions.slice(1) }).includes('class="primary"'), false);
  const source = sectionSource('transactions');
  assert.equal(/['"`>](New|Add) transaction|txAdd|txNew/.test(source), false);
  assert.ok(source.includes("pageHead('Transactions', ' ', primaryAction(d), trailFromHome(state, 'transactions', 'Transactions'))"));
  // On a wide window it shares the title's row, at the right; on a phone it has a line of its own under the title.
  assert.ok(css.includes('.ph.ph-row{display:flex;align-items:center;justify-content:space-between;'));
  assert.ok(css.includes('@media(max-width:479px){.ph-t{flex-basis:100%}.ph-acts{flex:1 1 100%;justify-content:flex-start}.ph-acts>button{flex:1 1 auto}'));
});

test('the form says what it is, has a way back, and offers the server\u2019s second save for a new entry only', () => {
  const form = read('app/sections/add-form.js');
  assert.ok(form.includes("export const NEW_TITLE = 'New transaction'"));
  assert.ok(form.includes("const title = e === null ? NEW_TITLE : 'Edit transaction';"));
  assert.ok(form.includes("const more = e === null && c === null && typeof form.save_more_label === 'string' && form.save_more_label !== ''"));
  assert.ok(form.includes('`<button type="button" id="addSaveMore"${off}>${icon(\'plus\')}${esc(form.save_more_label)}</button>`'));
  assert.equal(form.includes('Save and add another'), false, 'the words are the server\u2019s');
  assert.ok(form.includes("button('Back to Transactions', { id: 'addCancel', iconName: 'left' })"));
  assert.ok(form.includes("(c !== null ? '' : button('Cancel', { id: 'addCancel', iconName: 'x' }))"));
});

test('Save shows the list with the entry in sight and the keyboard on New transaction; Save and add another keeps the form', async () => {
  const add = read('app/sections/add.js');
  assert.ok(add.includes('async function _save(more = false)'));
  assert.ok(add.includes("if (b.id === 'addSaveMore') { if (!b.disabled) { _capture(); _save(true); } return; }"));
  const save = add.slice(add.indexOf('async function _save(more = false)'));
  const stay = save.indexOf('if (more)'), leave = save.indexOf('_leaveEdit(true)');
  assert.ok(stay > 0 && leave > stay);
  // The month is the server's, and nothing narrows the list.
  assert.ok(save.includes("if (typeof response.data.month === 'string' && /^\\d{4}-\\d{2}$/.test(response.data.month)) state.month = response.data.month;"));
  for (const key of ['kind', 'q', 'sub', 'who']) assert.match(save.slice(stay, leave), new RegExp(`\\b${key}\\b`), key);
  // Leaving the form asks for the focus, tells the list to load again, and takes the form's place in the history.
  const leaveEdit = add.slice(add.indexOf('function _leaveEdit('), add.indexOf('function _leaveEdit(') + 900);
  assert.ok(leaveEdit.includes('state.transactions.focusNew = true;'));
  assert.ok(leaveEdit.includes("history.replaceState({ lg: 'transactions' }, '')"));
  assert.ok(leaveEdit.includes("document.dispatchEvent(new CustomEvent('lg:reload'));"));
  assert.equal(/loadAll\(/.test(add), false);

  const list = read('app/sections/transactions.js');
  assert.ok(list.includes("if (state.transactions.focusNew === true && state.transactions.status !== 'idle' && state.transactions.status !== 'loading') {"));
  assert.ok(list.includes("const own = el('txRoot').querySelector('.ph-acts > button.primary'), again = own?.getClientRects"));
  assert.ok(list.includes('if (again !== null) again.focus({ preventScroll: true });'));
  stubDom();
  const { state } = await load('app/core/state.js');
  assert.equal(state.transactions.focusNew, false);
  // Gone to another section instead, the list does not take the focus the next time it is opened.
  assert.ok(read('app/main.js').includes("document.addEventListener('lg:leave', e => { if (e.detail.section === 'transactions') state.transactions.focusNew = false; });"));
});

// ── 3. The dropdown's arrow ───────────────────────────────────────────────────

test('a dropdown\u2019s arrow is the stylesheet\u2019s: centred in the height, as far from the edge as the words are, with room kept for it', () => {
  const [select] = rules('select').filter(rule => rule.includes('appearance'));
  const declared = Object.fromEntries(select.split(';').map(part => { const at = part.indexOf(':'); return [part.slice(0, at), part.slice(at + 1)]; }));
  assert.deepEqual(declared, {
    '--select-inset': '12px', '--select-arrow': '12px',
    '-webkit-appearance': 'none', appearance: 'none',                       // the browser's own arrow, which sat against the border, is gone
    'background-image': 'var(--chevron)', 'background-repeat': 'no-repeat',
    'background-position': 'right var(--select-inset) center',              // the middle of the height, one inset from the edge
    'background-size': 'var(--select-arrow) var(--select-arrow)',
    'padding-inline-end': 'calc(var(--select-inset)*2 + var(--select-arrow))',   // the words stop one inset before the arrow
    'text-overflow': 'ellipsis', 'white-space': 'nowrap', overflow: 'hidden',
  });
  // The inset is the field's own padding, so the arrow is as far from the right edge as the words are from the left.
  assert.ok(css.includes('select,input,textarea{background:var(--panel);border:1px solid var(--field-edge);border-radius:10px;padding:9px 12px;width:100%;min-height:44px}'));
  // The rule comes after the one that sets every field's background and padding, and no later rule for every dropdown undoes it.
  assert.ok(css.indexOf('select{--select-inset') > css.indexOf('select,input,textarea{background:var(--panel)'));
  const later = css.slice(css.indexOf('select{--select-inset') + 10);
  assert.equal(/(^|\n|,|\})select(,[^{]*)?\{[^}]*(background(-image|-position)?:|padding(-right|-inline-end)?:|appearance:)/.test(later.replace('[dir="rtl"] select{background-position:left var(--select-inset) center}', '')), false);
  // Right to left, it is on the other side (the padding already follows the direction).
  assert.ok(css.includes('[dir="rtl"] select{background-position:left var(--select-inset) center}'));
  assert.equal(/select\{[^}]*padding-right/.test(css), false);
});

test('the arrow is drawn in each theme\u2019s muted colour', () => {
  const found = [...tokens.matchAll(/--chevron:\s+url\("data:image\/svg\+xml,([^"]+)"\)/g)].map(match => match[1]);
  assert.equal(found.length, 2);
  assert.deepEqual(found.map(svg => svg.match(/stroke='(%23[0-9A-F]{6})'/)[1]), ['%23566173', '%2398A3B4']);
  for (const svg of found) {
    assert.ok(svg.includes("viewBox='0 0 12 12'"));
    assert.equal(/[<>#]/.test(svg), false, 'safe inside url()');
  }
  // The two colours are the themes' own muted inks.
  for (const hex of ['#566173', '#98A3B4']) assert.ok(tokens.toUpperCase().includes(hex.toUpperCase() + ';'), hex);
  // (The month in the header is a button that opens the picker since 0.57, with the app's own chevron.)
  // No section draws an arrow of its own or gives a dropdown its own padding.
  for (const file of fs.readdirSync(path.join(ROOT, 'app/sections'))) assert.equal(/<select[^>]*style=/.test(read('app/sections/' + file)), false, file);
});
