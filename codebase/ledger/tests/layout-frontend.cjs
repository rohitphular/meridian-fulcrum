// Version 0.41, browser side (owner feedback): one head on every screen.
//   1. The title row: the h1 and its line, with the screen's main button on
//      the same row, straight after the title in the page.
//   2. One toolbar row: what narrows the list from the left, what else can be
//      done from the right.
//   3. One summary strip: the screen's figures in a single line.
//   4. An empty list is one compact line with the action beside the words.
//   5. A row says what kind of transaction it is, beside its category's icon.
//   6. One icon set: one grid, one stroke, three sizes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { sectionSource } = require('./support/section-source.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));
const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css'));
const NASTY = '<img src=x onerror=alert(1)> & "Caf\u00e9"';
const SAFE = '&lt;img src=x onerror=alert(1)&gt; &amp; &quot;Caf\u00e9&quot;';
const sourceOf = name => (name === 'transactions' ? sectionSource('transactions') : read(`app/sections/${name}.js`));

// ── 1. The title row ──────────────────────────────────────────────────────────

test('a head with nothing to start is the title alone, as it always was; with actions they share its row, after the title', async () => {
  const { pageHead } = await load('_shared/components.js');
  assert.equal(pageHead('Debts'), '<div class="ph"><h1>Debts</h1></div>');
  assert.equal(pageHead('Debts', 'What you owe.'), '<div class="ph"><h1>Debts</h1><p class="sub">What you owe.</p></div>');
  assert.equal(pageHead('Goals', 'Line', '<button>New</button>'), '<div class="ph ph-row"><div class="ph-t"><h1>Goals</h1><p class="sub">Line</p></div><div class="ph-acts"><button>New</button></div></div>');
  // One h1, and the title and its line are escaped.
  const head = pageHead(NASTY, NASTY, '<button>x</button>');
  assert.equal(head.split(SAFE).length - 1, 2);
  assert.equal(head.match(/<h1>/g).length, 1);
  assert.ok(head.indexOf('<h1>') < head.indexOf('ph-acts'));
});

test('every screen with a main button puts it in the title row, first, so the keyboard reaches it straight after the title', () => {
  const heads = {
    transactions: "pageHead('Transactions', ' ', primaryAction(d))",
    accounts: "button(add.label, { id: 'accAdd', iconName: add.icon, variant: 'primary' }) + importButton(a.data.import_action)",
    recurring: "button(d.add_label, { id: 'recAdd', iconName: 'plus', variant: 'primary' }) + importButton(d.import_action)",
    goals: "pageHead(d.title, d.sub, forming ? '' : button(d.add_label, { id: 'goalAdd', iconName: 'plus', variant: 'primary' }))",
    payees: "button(d.add.label, { id: 'payNew', iconName: 'plus', variant: 'primary' }) + importButton(d.import_action)",
  };
  for (const [name, use] of Object.entries(heads)) assert.ok(sourceOf(name).includes(use), name);
  // No screen keeps a row of its own for its main button.
  for (const gone of ['.acc-add', '.goal-add', '.pay-act', '.tx-act>.primary']) assert.equal(css.includes(gone + '{'), false, gone);
  for (const name of ['accounts', 'recurring', 'goals', 'payees', 'transactions']) assert.equal(/class="ctl (acc-add|goal-add|pay-act)"/.test(sourceOf(name)), false, name);
  // The main button's words are the server's: Accounts asks for them since 0.41.
  assert.match(read('api/accounts-view.gs'), /add_action:\s+\{ key: 'add', label: 'New account', icon: 'plus', primary: true \}/);
});

test('the title row is one line on a wide window, wraps rather than overflows, and stacks on a phone', () => {
  assert.ok(css.includes('.ph.ph-row{display:flex;align-items:center;justify-content:space-between;gap:8px 16px;flex-wrap:wrap;margin-bottom:12px}'));
  assert.ok(css.includes('.ph-t{flex:1 1 260px;min-width:0}'));
  assert.ok(css.includes('.ph-acts{display:flex;gap:8px;align-items:center;justify-content:flex-end;flex-wrap:wrap;flex:0 1 auto;min-width:0}'));
  assert.ok(css.includes('@media(max-width:479px){.ph-t{flex-basis:100%}.ph-acts{flex:1 1 100%;justify-content:flex-start}'));
  // The plain head is untouched; under it Debts has the one strip like every other screen (0.46), and still no toolbar.
  assert.ok(css.includes('\n.ph{margin-bottom:18px}\n'));
  assert.ok(read('app/sections/debts.js').includes('pageHead(') && !/toolbar\(/.test(read('app/sections/debts.js')) && read('app/sections/debts.js').includes("statStrip(d.figures, { className: 'debt-figures' })"));
});

// ── 2. The toolbar ────────────────────────────────────────────────────────────

test('the toolbar is one row: a left side, a right side, either may be missing, and nothing at all when both are', async () => {
  const { toolbar } = await load('_shared/components.js');
  assert.equal(toolbar('', ''), '');
  assert.equal(toolbar('<i>l</i>', '<i>r</i>'), '<div class="tools"><div class="tools-l"><i>l</i></div><div class="tools-r"><i>r</i></div></div>');
  assert.equal(toolbar('<i>l</i>'), '<div class="tools"><div class="tools-l"><i>l</i></div></div>');
  assert.equal(toolbar('', '<i>r</i>', { id: 'x', className: 'tx-filter' }), '<div class="tools tx-filter" id="x"><div class="tools-r"><i>r</i></div></div>');
  assert.equal(toolbar('<i>l</i>', '', { className: '"><b>' }).includes('<b>'), false);
  assert.ok(css.includes('.tools{display:flex;align-items:center;justify-content:space-between;gap:8px 12px;flex-wrap:wrap;margin-bottom:12px}'));
  // The search takes the spare width, up to a readable length; the right side never pushes the page sideways.
  assert.ok(css.includes('.tools .search{flex:1 1 180px;max-width:520px}'));
  assert.match(css, /\.tools-r\{[^}]*flex-wrap:wrap[^}]*min-width:0/);
});

test('each screen that narrows its list does it in the toolbar: Transactions, Payees, Categories, Budget and Insights', () => {
  const tx = sectionSource('transactions');
  // The kind and the search from the left; Import, Export, Select and Recently deleted from the right.
  assert.match(tx, /toolbar\(`<select id="txKind"[\s\S]*?<div class="search">[\s\S]*?screenActions\(d, t\.exporting === true, t\.more === true\), \{ className: 'tx-filter' \}\)/);
  assert.ok(tx.includes('+ exportPanel(d, t.exporting === true)'));
  // Categories (0.55): the types are a row of segments in the toolbar, one at a time; then the search, the fold of every category right.
  assert.match(read('app/sections/categories.js'), /segmented\(typesOf\(d\)[\s\S]*?id: 'catKinds'[\s\S]*?toolbar\(types \+ `<div class="search">\$\{icon\('search'\)\}<input id="catQ"[\s\S]*?`<button type="button" id="catFold"[\s\S]*?\{ className: 'cat-tools' \}\)/);
  assert.equal(read('app/sections/categories.js').includes('search full'), false);
  assert.match(read('app/sections/payees.js'), /picker\('payShow', d\.show\.label, d\.show\.options, view\.key\)[\s\S]*?toolbar\(show \+ search, '', \{ className: 'pay-filter' \}\)/);   // Show, then the search (0.55)
  assert.match(read('app/sections/budget.js'), /toolbar\(`<select id="budSub"[\s\S]*?variant: 'primary' \}\)\s*, '', \{ className: 'bud-set' \}\)/);
  // Insights: which insight, then over which period, two dropdowns side by side (0.46) and nothing else.
  assert.match(read('app/sections/insights.js'), /toolbar\(picker\('insView'[\s\S]*?picker\('insSpan'[\s\S]*?\{ className: 'ins-tools' \}\)/);   // the shared dropdown of a toolbar (0.55)
  assert.ok(read('app/style/ledger-insights.css').includes('.tools.ins-tools{justify-content:flex-start}'));
});

// ── 3. The summary strip ──────────────────────────────────────────────────────

test('the strip is a list of labelled figures in one line: the first leads, every word is escaped, an empty list draws nothing', async () => {
  const { statStrip } = await load('_shared/components.js');
  for (const none of [[], null, undefined, 'x', [null, 3]]) assert.equal(statStrip(none), '');
  const html = statStrip([{ label: 'Net worth today', text: '\u00a3105,324' }, { label: 'Cash & Bank', text: '\u00a39,382', icon: 'wallet' }, { label: 'Owed', text: '\u2212\u00a34,058', tone: 'neg', note: 'two debts' }], { label: 'Totals', className: 'acc-strip' });
  assert.ok(html.startsWith('<dl class="strip acc-strip" aria-label="Totals"><div class="strip-i lead"><div><dt>Net worth today</dt><dd><b>\u00a3105,324</b></dd></div></div>'));
  assert.match(html, /<div class="strip-i"><svg class="ic"[\s\S]*?<\/svg><div><dt>Cash &amp; Bank<\/dt><dd><b>\u00a39,382<\/b><\/dd><\/div><\/div>/);
  assert.ok(html.endsWith('<div class="strip-i"><div><dt>Owed</dt><dd><b class="neg">\u2212\u00a34,058</b><small>two debts</small></dd></div></div></dl>'));
  assert.equal(html.match(/strip-i lead/g).length, 1);
  // A figure with no value is its label and its note; a figure has one note at most (0.46): of several, the first that says something.
  assert.equal(statStrip([{ label: 'Planned surplus', text: '', note: ['', 'One.', 'Two.'] }], { className: 'one' }),
    '<dl class="strip one"><div class="strip-i lead"><div><dt>Planned surplus</dt><dd><small>One.</small></dd></div></div></dl>');
  const nasty = statStrip([{ label: NASTY, text: NASTY, tone: NASTY, note: NASTY }], { label: NASTY });
  assert.equal(nasty.includes('<img'), false);
  assert.equal(nasty.split(SAFE).length - 1, 5);
});

test('Accounts, Recurring, Goals and Budget each draw the server\u2019s figures in the strip, and none keeps a tall card for them', () => {
  assert.ok(read('app/sections/accounts.js').includes("statStrip([{ label: d.net_worth.label, text: d.net_worth.text }, ...d.groups.map(g => ({ label: g.type_value, text: g.total_text, icon: g.type_icon }))], { className: 'acc-strip' })"));
  assert.ok(read('app/sections/recurring.js').includes("statStrip(d.figures, { className: 'rec-figures' })"));
  assert.ok(read('app/sections/goals.js').includes("statStrip(d.figures, { className: 'goal-strip' })"));
  assert.ok(read('app/sections/budget.js').includes("statStrip(d.figures, { className: 'bud-figures' })"));
  assert.ok(read('app/sections/debts.js').includes("statStrip(d.figures, { className: 'debt-figures' })") && read('app/sections/home.js').includes("statStrip(d.tiles, { className: 'home-tiles' })"));
  assert.equal(/class="card hero"|class="minis"|class="mini"/.test(read('app/sections/accounts.js')), false);
  assert.equal(/\.minis\{|\.mini\{/.test(css), false);
  // One row on a wide window, at most 72px tall with one line of figures; two to a row on a phone, the first across.
  assert.match(css, /\n\.strip\{display:flex;align-items:stretch;[^}]*min-height:66px\}/);
  assert.ok(css.includes('.strip-i{display:flex;align-items:center;gap:10px;flex:1 1 0;min-width:0;padding:0 16px;border-left:1px solid var(--hair)}'));
  assert.ok(css.includes('@media(max-width:719px){.strip{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));'));
  assert.ok(css.includes('.strip-i.lead,.strip.one .strip-i{grid-column:1/-1}'));
});

// ── 4. Empty lists ────────────────────────────────────────────────────────────

test('an empty list is one compact line: its icon, the server\u2019s words, and the action beside them', async () => {
  const { emptyState, button } = await load('_shared/components.js');
  assert.match(emptyState('list', 'Nothing yet.'), /^<div class="empty"><svg class="ic"[\s\S]*?<\/svg><p>Nothing yet\.<\/p><\/div>$/);
  const html = emptyState('list', NASTY, button('Add', { iconName: 'plus', data: { add: 'goal' } }));
  assert.ok(html.includes(`<p>${SAFE}</p><button type="button" data-add="goal">`));
  assert.ok(css.includes('.empty{display:flex;align-items:center;gap:8px 12px;flex-wrap:wrap;color:var(--muted);padding:4px 2px;min-height:44px}'));
  assert.equal(/\.empty\{[^}]*(padding:\s*[3-9]\dpx|text-align:center)/.test(css), false);
  // The screens that can add what is missing offer it right there, in the server's words.
  assert.ok(sectionSource('transactions').includes("emptyState('list', d.empty_text, held === '' ? primaryAction(d, '') : '')"));
  assert.ok(read('app/sections/accounts.js').includes("emptyState('wallet', d.empty_text, button(add.label, { iconName: add.icon, data: { add: 'account' } }))"));
  assert.ok(read('app/sections/recurring.js').includes("emptyState(d.empty_icon, d.empty_text, r.form === null ? button(d.add_label, { iconName: 'plus', data: { add: 'recurring' } }) : '')"));
  assert.ok(read('app/sections/goals.js').includes("emptyState(d.icon, d.empty_text, button(d.add_label, { iconName: 'plus', data: { add: 'goal' } }))"));
  assert.ok(read('app/sections/payees.js').includes("emptyState('store', d.empty_text, canAdd(d) ? button(d.add.label, { iconName: 'plus', data: { add: 'payee' } }) : '')"));
  // Each opens the same form as the main button.
  for (const [name, use] of [['accounts', "b.id === 'accAdd' || b.dataset.add !== undefined"], ['recurring', "b.id === 'recAdd' || b.dataset.add !== undefined"], ['goals', "b.id === 'goalAdd' || b.dataset.add !== undefined"], ['payees', "b.id === 'payNew' || b.dataset.add !== undefined"]]) {
    assert.ok(read(`app/sections/${name}.js`).includes(use), name);
  }
});

// ── 5. The kind of a row ──────────────────────────────────────────────────────

test('a row\u2019s tile carries its kind: the category\u2019s icon, and the kind\u2019s on its corner with the kind\u2019s name for a screen reader', async () => {
  const { kindChip, chip } = await load('_shared/components.js');
  const html = kindChip('food', { key: 'spending', label: 'Spending', icon: 'out' });
  assert.match(html, /^<span class="chip kinded spending"><svg class="ic"[\s\S]*?<\/svg><span class="kind-mark spending" role="img" aria-label="Spending" title="Spending"><svg class="ic"[\s\S]*?<\/svg><\/span><\/span>$/);
  assert.equal(html.match(/<svg/g).length, 2);
  // Without the server's word for the kind, or its icon, the tile is as it was.
  for (const mark of [null, undefined, {}, { key: 'income' }, { key: 'income', label: 'Income' }, { key: 'income', label: '', icon: 'in' }, { key: 'income', label: 'Income', icon: '' }]) {
    assert.equal(kindChip('food', mark), chip('food', typeof mark?.key === 'string' ? mark.key : ''), JSON.stringify(mark));
  }
  const nasty = kindChip('food', { key: '"><b>', label: NASTY, icon: 'out' });
  assert.equal(/<b>|<img/.test(nasty), false);
  assert.equal(nasty.split(SAFE).length - 1, 2);
});

test('Transactions (the list, a selection, Recently deleted) and Recurring draw every row through the marker, and name no kind themselves', () => {
  const tx = sectionSource('transactions');
  assert.ok(tx.includes('export const kindOf = row => ({ key: row.kind_key, label: row.kind_value, icon: row.kind_icon });'));
  assert.equal(tx.match(/kindChip\(row\.icon, /g).length, 3);
  assert.equal(/[^d]chip\(row\.icon/.test(tx), false);
  assert.ok(read('app/sections/recurring.js').includes('kindChip(item.icon, { key: item.kind_key, label: item.kind_value, icon: item.kind_icon })'));
  for (const name of ['transactions', 'recurring']) assert.equal(/'(Income|Spending|Transfer|Adjustment)'|'(in|out|swap|adjust)'/.test(sourceOf(name)), false, name);
  // The marker: a 20px disc holding a 16px icon, on the tile's corner. Spending, most rows, is quiet; the others are filled.
  assert.ok(css.includes('.chip.kinded{position:relative}'));
  assert.match(css, /\.kind-mark\{position:absolute;right:-7px;bottom:-7px;width:20px;height:20px;border-radius:50%;[^}]*background:var\(--panel\);color:var\(--ink\)/);
  assert.ok(css.includes('.kind-mark .ic{width:16px;height:16px}'));
  for (const [kind, token] of [['income', 'teal'], ['transfer', 'slate'], ['adjustment', 'amber']]) assert.ok(css.includes(`.kind-mark.${kind}{background:var(--${token});color:var(--on-${token});border-color:var(--${token})}`), kind);
  assert.equal(/\.kind-mark[^{]*\{[^}]*(ember|danger|#)/.test(css), false);
});

// ── 6. One icon set ───────────────────────────────────────────────────────────

test('one icon set: every icon on the same 24 grid, drawn as a stroke of one width, with no fill, emoji or picture', async () => {
  const source = read('_shared/icons.js');
  const { icon, hasIcon } = await load('_shared/icons.js');
  const names = [...source.matchAll(/^\s{2}'?([\w-]+)'?:\s+'(.*)',?$/gm)].map(match => [match[1], match[2]]);
  assert.ok(names.length >= 60, String(names.length));
  for (const [name, body] of names) {
    assert.equal(hasIcon(name), true, name);
    assert.match(icon(name), /^<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">/, name);
    assert.equal(/stroke-width|<image|<text|href=/.test(body), false, name);
  }
  // The stroke is the stylesheet's: one width for every icon, whatever its size.
  assert.match(css, /\.ic\{[^}]*stroke-width:1\.75[^}]*\}/);
  assert.equal(/\.ic[^{]*\{[^}]*stroke-width:(?!1\.75)/.test(css), false);
  // Three sizes only: 16, 20 and 24.
  const sizes = new Set([...css.matchAll(/\.ic\{[^}]*?width:(\d+)px/g)].map(match => match[1]));
  for (const size of sizes) assert.ok(['16', '20', '24'].includes(size), [...sizes].join(' '));
  // No emoji anywhere in what the page draws.
  const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  for (const file of fs.readdirSync(path.join(ROOT, 'app/sections')).map(name => 'app/sections/' + name).concat(['_shared/components.js', '_shared/icons.js', 'app/index.html'])) assert.equal(emoji.test(read(file)), false, file);
  for (const name of ['upload', 'coins', 'box', 'pie', 'door', 'question']) assert.equal(hasIcon(name), true, name);
});
