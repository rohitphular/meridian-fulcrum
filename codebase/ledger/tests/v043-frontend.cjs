// Version 0.43, the page's side: what the review and the walkthrough of 0.42
// left open. Escape closes an open row and the form; the keyboard goes
// somewhere sensible after a save; Undo is one Tab away; a list over the page
// keeps Tab inside it; Transactions is read in columns on a wide window and
// shows what is waiting to be sent; an import's reason is under its row on a
// phone; every font size is one of the type scale. The page draws what the
// server sends and decides nothing.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { stubDom } = require('./support/stub-dom.cjs');
const { sectionSource } = require('./support/section-source.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));
const sheets = ['app/style/ledger.css', 'app/style/ledger-additions.css', 'app/style/ledger-system.css'];
const css = sheets.map(read).join('');
const tokens = read('_shared/style-tokens.css');

// ── Transactions in columns ───────────────────────────────────────────────────

const COLUMNS = [{ key: 'what', label: 'Payee or description' }, { key: 'category', label: 'Category' }, { key: 'account', label: 'Account' }, { key: 'amount', label: 'Amount' }];

test('the words over the columns are the server\u2019s, in its order; a server that sends none gets no header and a plain row', async () => {
  stubDom();
  const { columnHead, listColumns, rowCells, amountNotes } = await load('app/sections/transactions-cells.js');
  assert.equal(columnHead({ columns: COLUMNS }),
    '<div class="rt-head" aria-hidden="true"><span class="rt-head-b"><span>Payee or description</span><span>Category</span><span>Account</span></span><span class="rt-head-a"><span>Amount</span></span></div>');   // the shared table of records since 0.46
  assert.ok(columnHead({ columns: COLUMNS }, true).startsWith('<div class="rt-head pick"'));
  for (const none of [{}, { columns: null }, { columns: [] }, { columns: [{ key: 'what' }] }, { columns: [{ key: 'what', label: 'One' }] }]) assert.equal(columnHead(none), '', JSON.stringify(none));
  assert.deepEqual(listColumns({ columns: 'no' }), []);

  const row = { cells: { what: 'Corner <Grocer>', detail: 'Weekly & more', category: 'Groceries', account: 'Everyday' }, small_text: '', converted_text: '\u2248 \u00a310.60' };
  assert.equal(rowCells(row, COLUMNS), '<div class="m rt-d">Weekly &amp; more</div><div class="rt-c">Groceries</div><div class="rt-c">Everyday</div>');
  assert.equal(rowCells(row, COLUMNS, 'span'), '<span class="m rt-d">Weekly &amp; more</span><span class="rt-c">Groceries</span><span class="rt-c">Everyday</span>');
  assert.equal(rowCells({ cells: null }, COLUMNS), '');
  assert.equal(rowCells(row, []), '');
  // Under the amount: what arrived in the other currency, then about what it was in the display currency.
  assert.equal(amountNotes(row), '<small>\u2248 \u00a310.60</small>');
  assert.equal(amountNotes({ small_text: 'arrived \u20b91,000', converted_text: '' }), '<small>arrived \u20b91,000</small>');
  assert.equal(amountNotes({ small_text: '' }), '');
});

test('the list holds no column name, and the stylesheet alone decides by the window\u2019s width whether a row is read across or stacked', () => {
  const source = sectionSource('transactions');
  for (const word of ['Category', 'Account<', 'Amount<', 'Payee or description', 'Totals are in']) assert.equal(source.includes(word), false, word);
  assert.ok(source.includes("el('txList').classList.toggle('rt', columns !== '');"));
  // (The sentence about another currency is behind the disclosure since 0.48: the server's `how`.)
  assert.ok(source.includes('{ how: d.how }'));
  assert.equal(source.includes('tx-conv'), false);
  assert.equal(/innerWidth|matchMedia/.test(source), false);
  // Out of sight below 1280px; a grid from there.
  // (The table of records every list shares since 0.46; Transactions keeps the widths it had.)
  assert.ok(css.includes('\n.rt-head,.rt-d,.rt-c{display:none}\n'));
  const wide = css.slice(css.indexOf('@media(min-width:1280px){\n  .rt{'));
  assert.ok(wide.startsWith('@media(min-width:1280px){\n  .rt{--rt-grid:minmax(0,2.2fr) minmax(0,1.1fr) minmax(0,1.5fr);--rt-end:168px;'));
  assert.ok(wide.includes('.rt .rt-head-a,.rt .row>.amt{flex:0 0 var(--rt-end);max-width:none;text-align:right}'));
});

// ── What is waiting to be sent ────────────────────────────────────────────────

test('a transaction saved offline is a row of the list, marked as waiting and as it was typed; nothing waiting draws nothing', async () => {
  stubDom();
  const { waitingListRow, waitingBlock } = await load('app/sections/transactions-waiting.js');
  const { WORDS } = await load('app/core/offline.js');
  const entry = { body: { request_id: 'r-1', from_amount: '12.50', description: 'Lunch <b>', payee_name: 'Cafe', occurred_at: '2026-12-15T12:30' }, refused: '' };
  const html = waitingListRow(entry);
  assert.ok(html.startsWith('<div class="row tap tx-wait" data-waiting="r-1" role="button" tabindex="0"'), html);
  assert.ok(html.includes('<div class="t">Lunch &lt;b&gt;</div>') && html.includes('<div class="amt">12.50</div>') && html.includes('2026-12-15 12:30'));
  assert.ok(html.includes(`<span class="badge b-warning">${WORDS.waiting}</span>`));
  assert.ok(waitingListRow({ ...entry, refused: 'No.' }).includes('<span class="badge b-danger">'));
  assert.equal(waitingBlock([]), '');
  const block = waitingBlock([entry, { ...entry, body: { ...entry.body, request_id: 'r-2' } }]);
  assert.ok(block.startsWith('<div class="card tx-waiting" id="txWaiting">') && block.includes('data-waiting="r-2"') && block.includes(`2 ${WORDS.pill}`));
  // The page formats no money and looks no name up for them.
  const source = read('app/sections/transactions-waiting.js');
  assert.equal(/toFixed|Intl\.|toLocaleString/.test(source), false);
});

test('Edit on a device that says it is offline says so on the list instead of opening a screen that cannot load', () => {
  const source = read('app/sections/transactions.js');
  assert.ok(/if \(offline\(\)\) \{ showMsg\(WORDS\.edit_offline, 'warn'\); return; \}/.test(source), 'the guard is before the form is opened');
  const words = read('app/core/offline.js');
  assert.ok(/edit_offline: '[^']*offline[^']*'/.test(words));
});

// ── Keyboard ──────────────────────────────────────────────────────────────────

test('Tab stays inside a list that is open over the page: from its last control to its first, and back', async () => {
  globalThis.document = stubDom().document;
  const { trapTab } = await load('_shared/ui.js');
  const made = name => ({ name, hidden: false, getClientRects: () => [1], focused: 0, focus() { this.focused++; } });
  const first = made('first'), middle = made('middle'), last = made('last');
  let handler = null;
  const dialog = { addEventListener: (type, fn) => { if (type === 'keydown') handler = fn; }, querySelectorAll: () => [first, middle, last], contains: node => [first, middle, last].includes(node) };
  trapTab(dialog);
  const press = (active, shiftKey = false) => { globalThis.document.activeElement = active; const e = { key: 'Tab', shiftKey, stopped: false, preventDefault() { this.stopped = true; } }; handler(e); return e.stopped; };
  assert.equal(press(last), true);
  assert.equal(first.focused, 1);
  assert.equal(press(first, true), true);
  assert.equal(last.focused, 1);
  // In the middle the browser moves the focus itself.
  assert.equal(press(middle), false);
  assert.equal(press(middle, true), false);
  // From outside (the dialog itself, the address bar): back in.
  assert.equal(press(dialog), true);
  assert.equal(first.focused, 2);
  // Both lists over the page use it.
  assert.ok(read('app/core/attention.js').includes('trapTab('));
  assert.ok(read('app/core/offline.js').includes('trapTab('));
});

test('a save says where the keyboard goes, and the first draw that has it gives it the focus; a later draw gives it back only if a draw took it away', async () => {
  globalThis.document = stubDom().document;
  const { focusNext, takeFocus, byAttr } = await load('app/core/paint.js');
  assert.equal(byAttr('data-open', 'a"b'), '[data-open="a\\"b"]');
  const node = { tabIndex: 0, disabled: false, focused: 0, hasAttribute: () => true, setAttribute() {}, focus() { this.focused++; globalThis.document.activeElement = this; } };
  const other = { tabIndex: 0 };
  let has = false;
  const root = { querySelector: selector => (has && selector === '#saved' ? node : null), contains: n => n === node || n === other };
  globalThis.document.activeElement = globalThis.document.body;
  assert.equal(takeFocus(root), false, 'nothing was asked for');
  focusNext(['#gone', '#saved']);
  assert.equal(takeFocus(root), false, 'the loading state does not have it: the wish is kept');
  has = true;
  assert.equal(takeFocus(root), true);
  assert.equal(node.focused, 1);
  // A second draw replaced the control: the focus fell to the page, and comes back.
  globalThis.document.activeElement = globalThis.document.body;
  assert.equal(takeFocus(root), true);
  assert.equal(node.focused, 2);
  // The user has moved on inside the screen: it is left alone.
  globalThis.document.activeElement = other;
  assert.equal(takeFocus(root), false);
  assert.equal(node.focused, 2);
  // Somewhere outside the screen (the navigation): never taken from there.
  focusNext('#saved');
  globalThis.document.activeElement = { contains: () => false };
  assert.equal(takeFocus(root), false);
  assert.equal(node.focused, 2);
});

test('each save that used to leave the keyboard on the page names where it goes; Escape closes an open row and the form', () => {
  const wishes = {
    'app/sections/budget.js': "focusNext('#budAmount');",
    'app/sections/insights.js': "_choose({ span: e.target.value }, '#insSpan');",   // the period is a dropdown since 0.46: the keyboard stays on it
    'app/sections/payees.js': "focusNext('.row.tap' + byAttr('data-open', id));",
    'app/sections/settings.js': "focusNext('#setNav ' + byAttr('data-set', state.setNav.key));",
    'app/sections/beneficiaries.js': "'.row.tap' + byAttr('data-open', key)",   // a screen of its own since 0.54
    'app/core/nav.js': "focusNext('#txRoot button[data-mode]');",
    'app/sections/recurring.js': "focusNext('.row.tap' + byAttr('data-open', id + ':' + date));",
  };
  for (const [file, call] of Object.entries(wishes)) assert.ok(read(file).includes(call), file);
  const nav = read('app/core/nav.js');
  assert.ok(nav.includes('export function closeRow(s)'));
  assert.ok(/e\.key !== 'Escape' \|\| e\.defaultPrevented/.test(nav));
  assert.ok(nav.includes("state.section === 'add' ? el('addCancel') ?? el('addBack') : null"), 'Escape leaves the form the way its own buttons do, so an unsaved draft is asked about as before');
  // Undo is the next Tab stop while its toast is up.
  const ui = read('_shared/ui.js');
  assert.ok(ui.includes('_wireTab') && ui.includes('msgAction'));
});

// ── Recurring: Not this one, Show Transactions ────────────────────────────────

test('Recurring sends Not this one as the server names it, offers the server\u2019s Undo, and Show Transactions opens that row in its month', () => {
  const source = read('app/sections/recurring.js').replace(/^\s*\/\/.*$/gm, '');   // (its comments may name them)
  assert.ok(source.includes("const _OCCURRENCE = ['skip', 'unskip', 'unlink'];"));
  assert.equal(source.includes('Unlink'), false, 'the label is the server\u2019s');
  assert.equal(source.includes('Transactions'), false);
  assert.ok(source.includes('openNext: show.open'));
  const api = read('app/core/api.js');
  assert.ok(/unlinkRecurring:\s+\(id, date\) => _post\(\{ action: 'unlink_recurring', id, date \}\)/.test(api));
  assert.ok(/rematchRecurring:\s+\(id, transactionId\) => _post\(\{ action: 'rematch_recurring', id, transaction_id: transactionId \}\)/.test(api));
  assert.ok(/lg:reload/.test(source));
});

// ── Import: the reason under its row ──────────────────────────────────────────

test('an import preview carries each row\u2019s reason twice in the markup, and the stylesheet shows the column on a wide window and the line under the row on a narrow one', () => {
  const source = read('app/sections/import-table.js');
  assert.ok(source.includes('<td class="imp-why">${esc(row.reason)}</td>'));
  assert.ok(source.includes('`<tr class="imp-${esc(row.status)} imp-under"><td colspan="${span}"><span class="imp-reason">${esc(row.reason)}</span></td></tr>`'));
  assert.ok(source.includes("row.reason === '' ? ''"), 'a row with nothing to say gets no line');
  assert.ok(css.includes('.imp-table tr.imp-under{display:none}'));
  const narrow = css.slice(css.indexOf('@media(max-width:719px){\n  .imp-table th:nth-child(3)'));
  assert.ok(narrow.startsWith('@media(max-width:719px){\n  .imp-table th:nth-child(3),.imp-table td.imp-why{display:none}\n  .imp-table tr.imp-under{display:table-row}'));
  assert.ok(narrow.includes('.imp-reason{display:block;position:sticky;left:0;'));
});

// ── Small things ──────────────────────────────────────────────────────────────

test('a group of categories is one block that a column never parts; a long Recurring line takes a second line on a phone, as on every list (round 5)', () => {
  assert.ok(read('app/sections/categories.js').includes('`<div class="card cat-group${open ?'));   // a card of its own since 0.55
  assert.ok(read('app/style/ledger-pages.css').includes('.cat-groups>.card.cat-group{break-inside:avoid;'));
  assert.equal(css.includes('.rec-list .rec-item:not(.open) .row .m{white-space:nowrap'), false);
  assert.ok(read('app/style/ledger-system.css').includes('.row .m:not(.rt-d){white-space:normal;overflow-wrap:anywhere}'));
  assert.ok(css.includes('.kvt tr:has(button.link)>*{vertical-align:middle}'));
});

test('the app opens on the current month: no month is kept on the device (0.67)', () => {
  const source = read('app/core/months.js');
  assert.equal(/store\.(set|get)\(/.test(source), false);
  assert.ok(source.includes('store.remove(KEPT_ONCE)'), 'what an older version kept is taken away');
});

test('Home\u2019s legend shows the server\u2019s share beside each part, and an account group\u2019s heading the server\u2019s count', () => {
  assert.ok(read('app/sections/home.js').includes('share_text'));
  assert.ok(read('app/sections/accounts-list.js').includes('count_text: group.count_text'));
  assert.equal(/Math\.round\([^)]*100/.test(read('app/sections/home.js')), false, 'no share is worked out on the page');
});

// ── The type scale ────────────────────────────────────────────────────────────

test('every font size in both stylesheets is one of the type scale; no size is a number of its own', () => {
  const scale = [...tokens.matchAll(/--text-([a-z0-9]+):\s*([\d.]+)px;/g)].map(match => [match[1], Number(match[2])]);
  assert.deepEqual(scale.map(([name]) => name), ['2xs', 'xs', 'sm', 'base', 'md', 'lg', 'xl', '2xl', '3xl', '4xl', '5xl', '6xl', '7xl', '8xl', '9xl']);
  assert.deepEqual(scale.map(([, px]) => px), [11, 12, 12.5, 13, 14, 15, 16, 18, 20, 22, 24, 26, 30, 34, 40]);
  for (const file of sheets) {
    const sheet = read(file);
    const sizes = [...sheet.matchAll(/font-size:([^;}]+)/g)].map(match => match[1].trim());
    assert.ok(sizes.length > (file.endsWith('ledger-system.css') ? 3 : 10), file);   // the shared sheet sets most sizes through `font:`
    // 0 hides the words of a button that is only its icon; inherit and 1em follow the parent.
    for (const size of sizes) assert.ok(/^var\(--text-[a-z0-9]+\)$/.test(size) || ['0', 'inherit', '1em'].includes(size), `${file}: font-size:${size}`);
    const shorthand = [...sheet.matchAll(/font:([^;}]+)/g)].map(match => match[1]);
    for (const value of shorthand) assert.equal(/(^|\s)[\d.]+px/.test(value), false, `${file}: font:${value}`);
    for (const used of sheet.matchAll(/var\(--text-([a-z0-9]+)\)/g)) assert.ok(scale.some(([name]) => name === used[1]), `${file}: --text-${used[1]} is not in the scale`);
  }
  // No token is left that nothing uses.
  for (const [name] of scale) assert.ok(css.includes(`var(--text-${name})`) || tokens.includes(`var(--text-${name})`), `--text-${name} is used`);
});

test('no file of the app or of its API is over 500 lines, except the one that was before 0.43', () => {
  const over = [];
  for (const dir of ['app', 'app/core', 'app/sections', 'app/style', '_shared', 'api']) {
    for (const file of fs.readdirSync(path.join(ROOT, dir))) {
      if (!/\.(js|gs|css|html)$/.test(file)) continue;
      if (read(path.join(dir, file)).split('\n').length - 1 > 500) over.push(dir + '/' + file);
    }
  }
  assert.deepEqual(over.sort(), ['app/sections/add.js']);
});
