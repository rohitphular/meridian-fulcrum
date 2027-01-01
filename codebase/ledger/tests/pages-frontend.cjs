// Version 0.55: one page head on every screen. The trail above a title, the
// row of segments and the dropdown of the toolbar are each ONE shared
// function; where a screen is (its trail, its link, the tab's name) is worked
// out in one place from the state; and what Payees and Categories show, one
// thing at a time, is what the server lists. Nothing here is a layout: that
// is looked at in the browser (tests/e2e/consistency.e2e.cjs).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));
const WHEN = '2026-12-20T18:30';

// A seeded server with one account and three payees: one with a type, two with none.
function server() {
  const clock = { now: Date.parse('2026-12-21T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  runtime.post({ action: 'seed_lookups' });
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const bank = post({ action: 'create_account', name: 'Example Bank', subtype_key: 'current', institution: '', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '1000' }).id;
  for (const [payee, amount] of [['Tesco', '10'], ['Shell', '30'], ['Boots', '5']]) post({ action: 'create_transaction', subcategory_key: 'groceries', occurred_at: WHEN, from_account_id: bank, from_amount: amount, payee_name: payee });
  const get = (action, more = {}) => { const response = runtime.get({ action, ...more }); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  return { runtime, post, get };
}

// ── The shared pieces ─────────────────────────────────────────────────────────

test('the trail is one function: a nav named Breadcrumb, a list, every entry but the last a link to its place, the last the page itself', async () => {
  const { crumbs, pageHead } = await load('_shared/components.js');
  const out = crumbs([{ label: 'Accounts', go: 'accounts' }, { label: 'Everyday Current', go: 'accounts:open:a1' }, { label: 'Reconcile', go: '' }]);
  assert.equal(out, '<nav class="crumbs" aria-label="Breadcrumb"><ol><li><a href="#view" data-crumb="accounts">Accounts</a></li>'
    + '<li><a href="#view" data-crumb="accounts:open:a1">Everyday Current</a></li><li aria-current="page">Reconcile</li></ol></nav>');
  // A screen at the top level has none: one entry, no entries and anything that is not a list draw nothing.
  for (const none of [[], [{ label: 'Payees', go: 'payees' }], null, undefined, 'payees', [{ label: '' }, { label: 'x' }]]) assert.equal(crumbs(none), '');
  // An entry with no label is left out; every word and every link is escaped.
  assert.equal(crumbs([{ label: 'A', go: 'a' }, null, { go: 'b' }, { label: 'B' }]), '<nav class="crumbs" aria-label="Breadcrumb"><ol><li><a href="#view" data-crumb="a">A</a></li><li aria-current="page">B</li></ol></nav>');
  const unsafe = crumbs([{ label: '<b>&"', go: '"><i>' }, { label: '<script>' }]);
  assert.ok(!/<b>|<i>|<script>/.test(unsafe) && unsafe.includes('&lt;b&gt;&amp;&quot;') && unsafe.includes('data-crumb="&quot;&gt;&lt;i&gt;"') && unsafe.includes('&lt;script&gt;'));

  // The page head puts it above the one h1, with or without actions; with no trail the head is as it always was.
  const trail = [{ label: 'Settings', go: 'settings' }, { label: 'Rates' }];
  assert.equal(pageHead('Rates', '', '', trail, { id: 'setTitle' }), `<div class="ph">${crumbs(trail)}<h1 id="setTitle" tabindex="-1">Rates</h1></div>`);
  assert.equal(pageHead('New payee', 'A hint', '<button>x</button>', [{ label: 'Payees', go: 'payees' }, { label: 'New payee' }]),
    `<div class="ph ph-row"><div class="ph-t">${crumbs([{ label: 'Payees', go: 'payees' }, { label: 'New payee' }])}<h1>New payee</h1><p class="sub">A hint</p></div><div class="ph-acts"><button>x</button></div></div>`);
  assert.equal(pageHead('Payees', 'All of them'), '<div class="ph"><h1>Payees</h1><p class="sub">All of them</p></div>');
  for (const head of [pageHead('A', '', '', trail), pageHead('A'), pageHead('A', 's', '<i></i>', trail)]) assert.equal(head.match(/<h1/g).length, 1);
});

test('a row of segments is one function: a group with a name, one button a choice, the chosen one pressed, the icon, the count and the hint when the server sends them', async () => {
  const { segmented } = await load('_shared/components.js');
  const options = [{ key: 'spending', label: 'Spending', icon: 'out', hint: 'Money you paid out', count: '45' }, { key: 'income', label: 'Income' }];
  const out = segmented(options, { value: 'income', name: 'kind', labelledBy: 'kindLabel', id: 'kinds', className: 'kinds' });
  assert.ok(out.startsWith('<div class="seg segs kinds" id="kinds" role="group" aria-labelledby="kindLabel">'));
  const buttons = out.match(/<button[\s\S]*?<\/button>/g);
  assert.equal(buttons.length, 2);
  assert.ok(buttons[0].startsWith('<button type="button" data-kind="spending" aria-pressed="false"><svg'), buttons[0]);
  assert.ok(buttons[0].includes('<span class="seg-l">Spending <i class="seg-n">45</i></span><small class="seg-h">Money you paid out</small>'));
  assert.equal(buttons[1], '<button type="button" data-kind="income" aria-pressed="true"><span class="seg-l">Income</span></button>');
  // Named by a word of its own when no element says what is chosen; nothing pressed when the value is none of them.
  const plain = segmented(options, { label: 'Type' });
  assert.ok(plain.startsWith('<div class="seg segs" role="group" aria-label="Type">') && plain.includes('data-seg="spending"') && !plain.includes('aria-pressed="true"'));
  // Nothing to choose from draws nothing; what is not an option is left out; words are escaped.
  for (const none of [[], null, undefined, [null, 'x', { key: 1, label: 'x' }, { key: 'x' }]]) assert.equal(segmented(none), '');
  const unsafe = segmented([{ key: '"><b>', label: '<i>', hint: '<u>', count: '<s>' }]);
  assert.ok(!/<b>|<i>(?! class)|<u>|<s>/.test(unsafe.replace(/<i class="seg-n">/g, '')), unsafe);
});

test('a dropdown of the toolbar is one function: its word before it in the label that names it, the options the server lists, the one chosen selected', async () => {
  const { picker } = await load('_shared/components.js');
  const options = [{ value: 'all', label: 'All payees' }, { value: 'type', label: 'By type' }];
  assert.equal(picker('payShow', 'Show', options, 'type'),
    '<label class="pick-l" for="payShow"><span>Show</span><select id="payShow"><option value="all">All payees</option><option value="type" selected>By type</option></select></label>');
  assert.ok(picker('insSpan', 'Period', options, '', { className: 'ins-span' }).startsWith('<label class="pick-l ins-span" for="insSpan"><span>Period</span><select id="insSpan"><option value="all">'));
  assert.equal(picker('x', 'Show', null), '<label class="pick-l" for="x"><span>Show</span><select id="x"></select></label>');
  const unsafe = picker('x', '<b>', [{ value: '"><i>', label: '<u>' }]);
  assert.ok(!/<b>|<i>|<u>/.test(unsafe));
});

test('every screen takes these three from the one place: no screen writes a trail, a row of segments or a Show dropdown by hand', () => {
  const files = fs.readdirSync(path.join(ROOT, 'app/sections')).filter(name => name.endsWith('.js'));
  for (const name of files) {
    const source = read('app/sections/' + name).replace(/^\s*\/\/.*$/gm, '');
    assert.ok(!/class="crumbs|aria-label="Breadcrumb"|data-crumb=/.test(source), name + ' writes a trail of its own');
    assert.ok(!/class="pick-l/.test(source), name + ' writes a dropdown label of its own');
    assert.ok(!/class="seg[ "]/.test(source), name + ' writes a row of segments of its own');
    assert.ok(!/<h1/.test(source), name + ' writes a title of its own');
  }
  const ui = read('app/core/ui.js');
  for (const name of ['pageHead', 'crumbs', 'segmented', 'picker', 'toolbar']) assert.match(ui, new RegExp(`\\b${name}\\b`), name);
  // The trail's links are followed by the page's one listener, which opens the place exactly as written.
  const main = read('app/main.js');
  assert.ok(main.includes('a[data-crumb]') && main.includes("const key = applyPlace(state, e.detail.section, { exact: e.detail.exact === true });"));
});

// ── Where a screen is ─────────────────────────────────────────────────────────

test('a trail starts at the section and is empty at the top level; the tab is named place first', async () => {
  const { trailOf, trailFrom, trailTitle, insightPlace } = await load('app/core/trail.js');
  assert.deepEqual(trailOf('payees', [], 'Payees'), []);
  assert.deepEqual(trailOf('payees', [{ label: '' }, null, 'x'], 'Payees'), []);
  assert.deepEqual(trailOf('payees', [{ label: 'By type' }], 'Payees'), [{ label: 'Payees', go: 'payees' }, { label: 'By type', go: '' }]);
  assert.deepEqual(trailOf('accounts', [{ label: 'Everyday Current', go: 'accounts:open:a1' }, { label: 'Reconcile' }], 'Accounts'),
    [{ label: 'Accounts', go: 'accounts' }, { label: 'Everyday Current', go: 'accounts:open:a1' }, { label: 'Reconcile', go: '' }]);
  // A screen reached from another: under a section of Settings the section is named as view_settings names it.
  const s = { settings: { data: { sections: [{ key: 'data', label: 'Data' }] } } };
  assert.deepEqual(trailFrom('settings:data', 'Import', s).map(one => [one.label, one.go]).slice(1), [['Data', 'settings:data'], ['Import', '']]);
  assert.deepEqual(trailFrom('settings:gone', 'Import', s).map(one => one.label).slice(1), ['Import']);
  assert.equal(trailFrom('accounts', 'Import accounts', s).length, 2);
  assert.deepEqual(trailFrom('', 'Import', s), []);
  assert.deepEqual(trailFrom(null, 'Import', s), []);

  assert.equal(trailTitle(['Settings', 'Rates']), 'Rates \u00b7 Settings');
  assert.equal(trailTitle(['Accounts', 'Everyday Current', ' Reconcile ']), 'Reconcile \u00b7 Everyday Current \u00b7 Accounts');
  for (const none of [[], ['Payees'], ['Payees', ''], null, undefined]) assert.equal(trailTitle(none), '');

  assert.equal(insightPlace('', ''), 'insights');
  assert.equal(insightPlace('debt'), 'insights:debt');
  assert.equal(insightPlace('beneficiaries', 'spent', ['Rohit', 'Food & drink/Out']), 'insights:beneficiaries/spent/Rohit/Food%20%26%20drink%2FOut');
});

test('Back from a list a link had narrowed is the list before it, and a list that was left is as it was (0.97)', async () => {
  const { placeOf } = await load('app/core/trail.js');
  const { applyPlace } = await load('app/core/places.js');
  const s = { section: 'transactions', came: '', transactions: { kind: '', group: '', sub: '', who: '', span: '', via: false, status: 'ok', data: {} }, payees: { view: '', open: null, q: '' } };
  const month = placeOf(s), link = 'transactions:all:group:payee:p1';
  applyPlace(s, link);
  assert.deepEqual([placeOf(s), s.transactions.span, s.transactions.group], [link, 'all', 'payee:p1']);
  Object.assign(s.transactions, { status: 'ok', open: 't1' });
  applyPlace(s, link, { exact: true });
  assert.deepEqual([s.transactions.status, s.transactions.open], ['ok', 't1']);
  // The crumb above a form is not Back: it returns to the list as it was.
  applyPlace(s, 'transactions', { exact: true });
  assert.deepEqual([placeOf(s), s.transactions.group, s.transactions.status], [link, 'payee:p1', 'ok']);
  applyPlace(s, month, { exact: true, back: true });
  assert.deepEqual([placeOf(s), s.transactions.span, s.transactions.group, s.transactions.status], ['transactions', '', '', 'idle']);
});

test('Explore opened from the menu is whole again when a link had narrowed it, and as it was left when it had not (0.97)', async () => {
  const { fromNav } = await load('app/core/trail.js');
  const { applyPlace } = await load('app/core/places.js');
  const s = { came: '', explore: { measure: '', by: '', span: '', filters: [] } };
  applyPlace(s, 'explore:cost/group/all/project=p1');
  assert.equal(s.explore.filters.length, 1);
  fromNav(s, 'explore');
  assert.deepEqual([s.explore.filters, s.explore.span], [[], '']);
  applyPlace(s, 'explore:cost/group/all/project=p1', { exact: true });
  fromNav(s, 'explore');
  assert.equal(s.explore.filters.length, 1);
});

test('the place of a state is the link that opens it again, and opening that link moves a state to the same place', async () => {
  const { placeOf } = await load('app/core/trail.js');
  const { applyPlace } = await load('app/core/places.js');
  const blank = () => ({ section: 'home', insights: { view: 'debt', span: '', tab: '', path: [] }, payees: { view: '', open: null, status: 'ready', data: {} }, categories: { kind: '', open: 'x' },
    accounts: { open: null }, beneficiaries: { open: null }, reconcile: { account: '' }, settings: { data: null }, setNav: { key: '', open: false }, transactions: {} });
  for (const [link, section] of [['payees:type', 'payees'], ['payees', 'payees'], ['categories:income', 'categories'], ['categories', 'categories'], ['budget', 'budget']]) {
    const s = blank();
    s.section = applyPlace(s, link, { exact: true });
    assert.equal(s.section, section, link);
    assert.equal(placeOf(s), link, link);
  }
  // The first view of Payees is the screen itself: 'payees:all' is 'payees'.
  let s = blank();
  s.section = applyPlace(s, 'payees:all');
  assert.equal(placeOf(s), 'payees');
  // A link to the section alone leaves it where it was, unless the place is taken exactly (a crumb, the history).
  s = blank();
  Object.assign(s.payees, { view: 'place' });
  s.categories.kind = 'transfer';
  applyPlace(s, 'payees'); applyPlace(s, 'categories');
  assert.deepEqual([s.payees.view, s.categories.kind], ['place', 'transfer']);
  applyPlace(s, 'payees', { exact: true }); applyPlace(s, 'categories', { exact: true });
  assert.deepEqual([s.payees.view, s.categories.kind, s.categories.open], ['', '', null]);
  // The view of payees with no type is the server's narrowing: the list is asked for again on the way in and on the way out.
  s = blank();
  applyPlace(s, 'payees:type');
  assert.equal(s.payees.status, 'ready');
  applyPlace(s, 'payees:unset');
  assert.deepEqual([s.payees.view, s.payees.status, s.payees.data], ['unset', 'idle', null]);
  Object.assign(s.payees, { status: 'ready', data: {} });
  applyPlace(s, 'payees:type');
  assert.deepEqual([s.payees.view, s.payees.status], ['type', 'idle']);
  // The form of a new payee, one payee opened, one account, one beneficiary.
  s = blank();
  assert.equal(applyPlace(s, 'payees:new'), 'payees');
  assert.equal(s.payees.wantNew, true);
  applyPlace(s, 'payees:open:p1'); applyPlace(s, 'accounts:open:a1'); applyPlace(s, 'beneficiaries:open:reena');
  assert.deepEqual([s.payees.open, s.accounts.open, s.beneficiaries.open], ['p1', 'a1', 'reena']);
  // A place inside a view of Insights: the tab and the nodes opened under it, each read back as it was written.
  s = blank();
  assert.equal(applyPlace(s, 'insights:debt/owed/Food%20%26%20drink%2FOut/Groceries'), 'insights');
  assert.deepEqual([s.insights.view, s.insights.tab, s.insights.path], ['debt', 'owed', ['Food & drink/Out', 'Groceries']]);
  s.section = 'insights';
  assert.equal(placeOf(s), 'insights:debt/owed/Food%20%26%20drink%2FOut/Groceries');
});

// ── Payees: one thing at a time ───────────────────────────────────────────────

test('view_payees lists what Show can show, the first of them the list; each sum is a view with its finding, its bars and its table', () => {
  const s = server();
  const data = s.get('view_payees');
  assert.deepEqual([data.title, data.show.label, data.show.default_view, data.show.unset_view], ['Payees', 'Show', 'all', 'unset']);
  assert.deepEqual(data.show.options.map(one => one.label), ['All payees', 'By type', 'By place', 'Online and in person', 'Not set up (3)']);   // how many there are to set up is said in the choice
  assert.deepEqual(data.show.options.map(one => one.value), data.views.map(view => view.key));
  assert.deepEqual(data.views.map(view => view.label), ['All payees', 'By type', 'By place', 'Online and in person', 'Not set up']);   // the trail and the title name the view without its count
  assert.deepEqual(data.views.filter(view => view.kind === 'list').map(view => view.key), ['all', 'unset']);
  for (const view of data.views.filter(one => one.kind === 'breakdown')) {
    assert.ok(typeof view.title === 'string' && view.title !== '' && typeof view.headline === 'string' && view.headline !== '', view.key);
    assert.deepEqual([view.chart.kind, view.chart.label, view.table.caption], ['hbar', view.title, view.title], view.key);
    assert.ok(view.table.columns.length >= 3 && view.table.rows.length >= 1 && view.table.rows.every(row => row.cells.length === view.table.columns.length), view.key);
    // Money is formatted by the server: the bars and the cells carry words, and the screen adds nothing up.
    assert.ok(view.chart.items.every(item => typeof item.text === 'string' && item.text.startsWith('\u00a3')), view.key);
  }
  const type = data.views.find(view => view.key === 'type');
  assert.equal(type.headline, 'Most was spent with payees of type Not set: \u00a345 (100%).');
  // The list shows the essentials; the rest of a payee is in its opened row, as label and words.
  for (const row of data.rows) {
    assert.ok(Array.isArray(row.facts) && row.facts.length >= 1 && row.facts.every(fact => typeof fact.label === 'string' && fact.label !== '' && typeof fact.text === 'string'), row.name);
    assert.deepEqual(row.facts.slice(0, 2).map(fact => fact.label), ['Used', 'Last used']);
  }
  // "Not set up" is the list narrowed by the server to the payees with no type.
  assert.equal(s.get('view_payees', { unset_only: 'true' }).rows.length, 3);
  const tesco = data.rows.find(row => row.name === 'Tesco');
  s.post({ action: 'update_payee', id: tesco.id, expected_updated_at: tesco.updated_at, ...tesco.form, payee_type_key: data.types.find(type => type.value !== '').value });
  assert.deepEqual(s.get('view_payees', { unset_only: 'true' }).rows.map(row => row.name).sort(), ['Boots', 'Shell']);
  assert.equal(s.get('view_payees').rows.length, 3);
});

test('the words of the payee form are the server\u2019s, new and edit alike: its groups, its labels, its title and its buttons', async () => {
  const data = server().get('view_payees');
  assert.deepEqual(Object.keys(data.form_words.groups), ['identity', 'place', 'links']);
  for (const word of [...Object.values(data.form_words.groups), data.form_words.name_label, data.form_words.type_label, data.form_words.channel_label, data.form_words.area_label]) assert.ok(typeof word === 'string' && word !== '');
  assert.deepEqual([data.form_words.edit.title, data.form_words.edit.save_label, data.form_words.edit.cancel_label], ['Edit payee', 'Save changes', 'Cancel']);
  assert.ok(typeof data.add.title === 'string' && data.add.title !== '' && typeof data.add.save_label === 'string');
  const { formWords } = await load('app/sections/payees-form.js');
  assert.equal(formWords(data, true), data.add);
  assert.equal(formWords(data, false), data.form_words.edit);
  assert.deepEqual(formWords({}, false), {});
  // The form is the shared whole-card form, and holds no word of its own.
  const source = read('app/sections/payees-form.js');
  assert.ok(source.includes('form-card') && source.includes('form-g'));
  assert.ok(!/'(Name|Type|Channel|Area|Save|Cancel|New payee|Edit payee)'/.test(source), 'the form writes a word of its own');
});

test('the screen shows the view Show names and falls back to the first; only the first is the top of Payees', async () => {
  const { viewOf, isFirstView } = await load('app/sections/payees-views.js');
  const data = server().get('view_payees');
  assert.equal(viewOf(data, 'place').key, 'place');
  for (const first of ['', 'all', 'nothing', undefined]) assert.equal(viewOf(data, first).key, 'all');
  assert.equal(viewOf({}, 'type'), null);
  assert.equal(viewOf({ views: [null, { key: 1 }, { key: 'a', label: 'A' }] }, 'zz').key, 'a');
  assert.deepEqual(data.views.map(view => isFirstView(data, view)), [true, false, false, false, false]);
  assert.equal(isFirstView(data, null), true);
});

// ── Categories: three levels ──────────────────────────────────────────────────

test('view_categories says the three levels apart: the types with what each holds, the categories with their icon, count and badge, the words of the screen', () => {
  const data = server().get('view_categories');
  assert.deepEqual([data.title, data.show.label, data.show.default_type], ['Categories', 'Type', 'spending']);
  assert.deepEqual(data.types.map(type => type.kind_key), data.kinds.map(kind => kind.kind_key));
  for (const type of data.types) {
    const rows = data.rows.filter(row => row.kind_key === type.kind_key);
    const heads = data.categories.filter(one => one.kind_key === type.kind_key);
    assert.equal(type.count_text, String(rows.length), type.kind_key);
    assert.equal(heads.length, new Set(rows.map(row => row.category_key)).size, type.kind_key);
    assert.match(type.summary, new RegExp(`^${rows.length} subcategor(y|ies) in ${heads.length} categor(y|ies)$`), type.kind_key);
    assert.ok(typeof type.hint === 'string' && type.hint !== '' && typeof type.icon === 'string' && type.icon !== '', type.kind_key);
  }
  for (const head of data.categories) {
    const rows = data.rows.filter(row => row.category_key === head.category_key && row.kind_key === head.kind_key);
    assert.equal(head.count_text, String(rows.length), head.category_key);
    assert.equal(head.count_label, rows.length === 1 ? '1 subcategory' : `${rows.length} subcategories`, head.category_key);
    assert.ok(typeof head.icon === 'string' && head.icon !== '', head.category_key);
    assert.ok(head.badge === null || (typeof head.badge.label === 'string' && head.badge.label !== ''), head.category_key);
  }
  // Only spending is essential or discretionary: no other type has a badge.
  assert.ok(data.categories.some(head => head.badge !== null));
  assert.ok(data.categories.filter(head => head.kind_key !== 'spending').every(head => head.badge === null));
  assert.deepEqual(Object.keys(data.words), ['search_label', 'expand_label', 'collapse_label', 'empty_text', 'no_match_text', 'found_text']);
  // The legend is the server's: what a type is, what a category is, what a subcategory is, before the rest.
  assert.match(data.how.lines[0], /^A type says which way money moves: Income \(money that came in\), Spending \(money you paid out\)/);
  assert.match(data.how.lines[1], /^A category is a heading/);
  assert.match(data.how.lines[2], /subcategor/i);
});

test('the list is the type shown, as categories with their subcategories under them; a search looks in every type', async () => {
  const { typesOf, firstType, shownType, categoryTree } = await load('app/sections/categories.js');
  const data = server().get('view_categories');
  assert.equal(firstType(data), 'spending');
  assert.equal(shownType(data, '').kind_key, 'spending');
  assert.equal(shownType(data, 'income').kind_key, 'income');
  assert.equal(shownType(data, 'no-such').kind_key, 'spending');
  assert.deepEqual(typesOf(data).map(type => type.kind_key), data.types.map(type => type.kind_key));
  // A server that sends no types is read from its kinds, and opens on the first of them.
  const old = { kinds: data.kinds, rows: data.rows };
  assert.deepEqual(typesOf(old).map(type => type.kind_key), data.kinds.map(kind => kind.kind_key));
  assert.equal(firstType(old), data.kinds[0].kind_key);
  assert.equal(shownType({ kinds: [], rows: [] }, ''), null);

  const income = categoryTree(data, 'income', '');
  assert.deepEqual([income.searching, income.tree.length, income.tree[0].type.kind_key], [false, 1, 'income']);
  assert.equal(income.shown, data.rows.filter(row => row.kind_key === 'income').length);
  assert.deepEqual(income.tree[0].groups.map(group => group.category.category_key), data.categories.filter(head => head.kind_key === 'income').map(head => head.category_key));
  for (const group of income.tree[0].groups) {
    assert.equal(group.category, data.categories.find(head => head.category_key === group.category.category_key));
    assert.equal(String(group.rows.length), group.category.count_text);
    assert.ok(group.rows.every(row => row.category_key === group.category.category_key));
  }
  // Searching: every type that has a match, whichever is shown, each row still under its category.
  const found = categoryTree(data, 'income', 'groceries');
  assert.equal(found.searching, true);
  assert.ok(found.shown >= 1 && found.tree.some(branch => branch.type.kind_key === 'spending'));
  assert.ok(found.tree.every(branch => branch.groups.every(group => group.rows.length >= 1)));
  assert.equal(found.tree.reduce((n, branch) => n + branch.groups.reduce((m, group) => m + group.rows.length, 0), 0), found.shown);
  assert.deepEqual(categoryTree(data, 'income', 'zzzz-nothing'), { searching: true, shown: 0, tree: [] });
  // Without the server's headings a category is still named, from its rows.
  const bare = categoryTree(old, 'income', '');
  assert.deepEqual(bare.tree[0].groups.map(group => group.category.category_value), income.tree[0].groups.map(group => group.category.category_value));
});

test('the changed views read the tabs they always did, and the new files are loaded by the page', () => {
  const plans = read('api/app-read.gs');
  assert.match(plans, /view_categories:\s+kept\(lists\.concat\(\[ACCOUNTS_SHEET\]\)\)/);
  assert.match(plans, /view_payees:\s+kept\(book\)/);
  const index = read('app/index.html');
  for (const file of ['core/places.js', 'core/trail.js', 'sections/payees-form.js', 'sections/payees-views.js']) assert.ok(index.includes(file), file + ' is not in LEDGER_MODULES');
  assert.ok(index.includes('style/ledger-pages.css'));
  for (const file of ['app/core/trail.js', 'app/core/places.js', 'app/sections/payees.js', 'app/sections/payees-form.js', 'app/sections/payees-views.js', 'app/sections/categories.js', 'app/style/ledger-pages.css',
    'api/payees-views.gs', 'api/lookups-tree.gs', '_shared/components.js']) assert.ok(read(file).split('\n').length <= 500, file + ' is over 500 lines');
});

test('each sum of Payees says what it covers once the sheet is a window, in words of its own', () => {
  const source = read('api/payees-view.gs');
  assert.ok(source.includes("const cardsNote = coversOf('The three summaries cover');"));
  assert.ok(source.includes("payeeViews_(cards, counts, unsetCount, coversOf('These figures cover'));"));
  // While the sheet holds every month nothing is said.
  const data = server().get('view_payees');
  assert.deepEqual([data.cards_note, ...data.views.filter(view => view.kind === 'breakdown').map(view => view.note)], ['', '', '', '']);
});

test('the name in the trail of a goal or a recurring one leads to it, opened in its list (0.58)', async () => {
  const { applyPlace } = await load('app/core/places.js');
  const s = { goals: { open: null }, recurring: { open: null, allOpen: false }, settings: {} };
  assert.equal(applyPlace(s, 'goals:open:g-1', { exact: true }), 'goals');
  assert.equal(applyPlace(s, 'recurring:open:r-1', { exact: true }), 'recurring');
  assert.deepEqual([s.goals.open, s.recurring.open, s.recurring.allOpen], ['g-1', 'all:r-1', true]);
});
