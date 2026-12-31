// Insights, browser side (0.45): ONE insight at a time. The page draws what
// view_insight sends and works nothing out: every name in the dropdown, every
// period, sentence, figure and row is the server's; a chart is drawn from the
// numbers it sent and says each mark again in words; the table under it has
// the same figures and sorts by the server's keys; a drill, a tab and a
// tooltip ask the server nothing; nothing a person typed reaches the page
// unescaped.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const { stubDom } = require('./support/stub-dom.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));
// What the app keeps on the device, for this file: the view and the period chosen are kept there.
const KEPT = new Map();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: key => (KEPT.has(key) ? KEPT.get(key) : null), setItem: (key, value) => { KEPT.set(key, String(value)); }, removeItem: key => { KEPT.delete(key); } } });
const settle = async (turns = 12) => { for (let n = 0; n < turns; n++) await new Promise(resolve => setImmediate(resolve)); };

// A seeded server on 23 December 2026 with (unless empty) four months of
// income and spending, a card and a payee whose name has markup in it.
function server({ empty = false } = {}) {
  const clock = { now: Date.parse('2026-12-23T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  post({ action: 'seed_lookups' });
  const add = fields => post({ action: 'create_account', institution: '', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields }).id;
  const ids = { bank: add({ name: 'Example Bank', subtype_key: 'current', opening_balance: '5000' }), card: add({ name: 'Card', subtype_key: 'credit-card', opening_balance: '-300' }) };
  const tx = fields => post({ action: 'create_transaction', ...fields });
  if (!empty) {
    for (const [month, pay, food] of [['2026-09', '2000', '310'], ['2026-10', '2000', '280.50'], ['2026-11', '2100', '330'], ['2026-12', '2100', '455']]) {
      tx({ subcategory_key: 'monthly-pay', to_account_id: ids.bank, to_amount: pay, occurred_at: month + '-01T09:00', payee_name: 'Acme' });
      tx({ subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: food, occurred_at: month + '-05T18:00', payee_name: 'Tesco <b>Extra</b>' });
      tx({ subcategory_key: 'interest-charged', from_account_id: ids.card, from_amount: '6', occurred_at: month + '-20T10:00' });
    }
    tx({ subcategory_key: 'flights', from_account_id: ids.bank, from_amount: '2600', occurred_at: '2026-10-11T09:00', payee_name: 'Air India', beneficiaries: ['reena'] });
  }
  const view = (name = '', span = '') => runtime.get({ action: 'view_insight', ...(name === '' ? {} : { view: name }), ...(span === '' ? {} : { span }) }).data;
  return { runtime, ids, post, view };
}
const text = html => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const screen = (data, more = {}) => ({ status: 'ok', data, message: '', span: '', view: '', tab: '', path: [], selected: '', sort: null, ...more });
const count = (html, piece) => html.split(piece).length - 1;
const VIEWS = ['categories', 'flow', 'year', 'split', 'beneficiaries', 'payees', 'worth', 'debt', 'changes'];

test('the api has viewInsight: a GET carrying the insight and the period, or neither for the server\u2019s own', async () => {
  const { LedgerAPI } = await load('app/core/api.js');
  const realFetch = globalThis.fetch;
  const seen = [];
  try {
    globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
    LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 60000).toISOString() });
    globalThis.fetch = async (url, options) => { seen.push({ url, options }); return { ok: true, json: async () => ({ ok: true, data: {} }) }; };
    const query = () => Object.fromEntries(new URL(seen.at(-1).url).searchParams);
    await LedgerAPI.viewInsight('debt', '12m');
    assert.deepEqual([seen.at(-1).options.method, query()], ['GET', { action: 'view_insight', view: 'debt', span: '12m', token: 'tok' }]);
    await LedgerAPI.viewInsight('', '');
    assert.deepEqual(query(), { action: 'view_insight', token: 'tok' });
  } finally {
    globalThis.fetch = realFetch;
    LedgerAPI.setSession(null);
  }
});

test('Insights is a section after Recurring, under More on a phone, not a month screen, with an icon of its own that exists', async () => {
  const { hasIcon, ICONS } = await load('_shared/icons.js');
  const { dockLayout } = await load('_shared/utils.js');
  const { dockKeys } = await load('app/sections/forms.js');
  const { SECTIONS } = await load('app/sections/sections.js');
  const keys = SECTIONS.map(section => section.key);
  assert.deepEqual(keys, ['home', 'alerts', 'transactions', 'accounts', 'budget', 'debts', 'owed', 'recurring', 'forecast', 'goals', 'insights', 'explore', 'payees', 'beneficiaries', 'projects', 'categories', 'settings']);
  const entry = SECTIONS.find(section => section.key === 'insights');
  assert.deepEqual([entry.label, entry.icon, entry.month, entry.sheetOnly, hasIcon(entry.icon), typeof entry.render], ['Insights', 'bars', undefined, undefined, true, 'function']);
  assert.equal(SECTIONS.filter(section => section.icon === entry.icon).length, 1);
  // Drawn like the others: paths only, no fill or colour of its own.
  assert.match(ICONS.bars, /^(<path d="[^"]+"\/>)+$/);
  const dock = dockLayout(dockKeys(keys));   // the dock also holds the shortcut to the form (0.39)
  assert.deepEqual(dock.main, ['home', 'transactions', 'add', 'accounts']);
  assert.ok(dock.rest.includes('insights'));
  // The page lists the module, so a release fetches it.
  assert.ok(read('app/index.html').includes("'sections/insights.js'"));
});

test('the page is one insight: the title and its line, a dropdown of the server\u2019s insights, its periods, then one finding, its figures, one chart and one table', async () => {
  const { insightsPage, insightsReadable } = await load('app/sections/insights.js');
  const data = server().view();
  assert.equal(insightsReadable(data), true);
  const html = insightsPage(screen(data));
  assert.ok(html.startsWith('<div class="ph'), html.slice(0, 80));
  assert.ok(text(html).startsWith('Insights Sep 2026 to Dec 2026, in GBP. December is up to today, 23 Dec. Show Spending by category Income and spending over time Year in review Where the money went By beneficiary Top payees Net worth over time Debt What changed Period Last 7 days Last week Last 30 days Last month Last 6 months Last 12 months This year'));
  // The dropdown: the server's list, in its order, with its choice chosen and its own label.
  assert.deepEqual([...html.split('<select id="insView">')[1].split('</select>')[0].matchAll(/<option value="([a-z]+)"( selected)?>/g)].map(match => [match[1], match[2] !== undefined]), VIEWS.map(key => [key, key === 'categories']));
  assert.ok(html.includes('<label class="pick-l" for="insView"><span>Show</span><select id="insView">'));   // the toolbar's own dropdown (0.55)
  // The period is a second dropdown beside the first (0.46): the server's list, in its order, with its choice chosen and its own label.
  assert.ok(html.includes('<label class="pick-l pick-s" for="insSpan"><span>Period</span><select id="insSpan">') && html.includes('<option value="6m" selected>Last 6 months</option>'));
  assert.deepEqual([...html.split('<select id="insSpan">')[1].split('</select>')[0].matchAll(/<option value="(\w+)"( selected)?>/g)].map(match => [match[1], match[2] !== undefined]), data.spans.map(span => [span.value, span.value === '6m']));
  assert.equal(html.includes('ins-spans'), false);
  // One of each, in reading order: the finding, the figures, the chart, the table.
  assert.deepEqual([count(html, 'id="insTitle"'), count(html, '<dl class="strip ins-strip"'), count(html, 'class="card ins-chart"'), count(html, 'id="insChart"'), count(html, 'class="card ins-figs"'), count(html, '<table')], [1, 1, 1, 1, 1, 1]);
  const order = ['id="insTitle"', '<dl class="strip ins-strip"', 'class="card ins-chart"', 'class="card ins-figs"'].map(piece => html.indexOf(piece));
  assert.deepEqual(order, order.slice().sort((a, b) => a - b));
  assert.ok(html.includes('<h2 id="insTitle" class="ins-headline" tabindex="-1">\u00a34,000 spent over 4 months, most of it on Travel (65%).</h2>'));
  assert.ok(text(html).includes('What the money was spent on.') && text(html).includes('Spent \u00a34,000 Largest \u00a32,600 Travel \u00b7 65% Categories 3 A day on average \u00a335'));
  assert.ok(html.includes('<h3 class="ins-h">The figures</h3>'));
  // A breakdown has its table beside it on a wide window; a chart over time has it underneath.
  assert.ok(html.includes('<div class="ins-main ins-beside">'));
  assert.ok(insightsPage(screen(server().view('flow'))).includes('<div class="ins-main ins-over">'));
  // A list of transactions is mostly words: under its chart too. Five columns beside a chart share the width evenly.
  const leaf = server().view('flow');
  assert.ok(insightsPage(screen(leaf, { path: ['flow/2026-10', 'flow/2026-10/travel'] })).includes('<div class="ins-main ins-over">'));
  assert.ok(insightsPage(screen(leaf, { path: ['flow/2026-10'] })).includes('<div class="ins-main ins-beside">'));
  // Every view draws, from its own answer, and says something different.
  const findings = new Set();
  for (const key of VIEWS) {
    const page = insightsPage(screen(server().view(key, 'last_month')));
    assert.deepEqual([count(page, 'id="insTitle"'), count(page, `<option value="${key}" selected>`)], [1, 1], key);
    findings.add(page.match(/<h2 id="insTitle"[^>]*>([^<]+)</)[1]);
  }
  assert.equal(findings.size, VIEWS.length);
});

test('the chart is drawn from the server\u2019s numbers at the width it is given, and every mark says its figures in words', async () => {
  const { chartSvg, markOf, currentNode } = await load('app/sections/insights.js');
  const flow = server().view('flow');
  const node = currentNode(screen(flow)).node;
  const svg = chartSvg(node.chart, { width: 900, prefix: flow.words.axis_prefix });
  assert.ok(svg.startsWith('<svg class="ch ch-xy" width="900" height="380"') && svg.includes('aria-label="' + node.chart.label));
  assert.equal(count(svg, '<g class="ch-mark'), 4);
  assert.ok(svg.includes('aria-label="October 2026: Income \u00a32,000, Spending \u00a32,887, Left over \u2212\u00a3887, Savings rate \u221244%. Select to see what the spending was."'), svg.match(/aria-label="October[^"]*"/)?.[0]);
  assert.ok(svg.includes('>\u00a32k</text>') && svg.includes('>\u2212\u00a31k</text>'), 'the axis is written with the server\u2019s sign');
  // A phone gets a shorter chart; a breakdown is as tall as its rows; a donut is a ring.
  assert.ok(chartSvg(node.chart, { width: 311, prefix: '\u00a3' }).includes('height="260"'));
  const bars = chartSvg(server().view('categories').nodes.categories.chart, { width: 600 });
  assert.ok(bars.includes('class="ch ch-hbar"') && count(bars, '<g class="ch-mark') === 3 && bars.includes('data-drill="categories/travel"'));
  assert.ok(chartSvg(server().view('split').nodes.split.chart, { width: 280 }).includes('class="ch ch-donut" width="280" height="240"'));
  // A mark by its key, whatever the chart.
  assert.equal(markOf(node.chart, '2026-10').drill, 'flow/2026-10');
  assert.equal(markOf(server().view('split').nodes.split.chart, 'essential').label, 'Essential');
  assert.deepEqual([markOf(node.chart, 'nope'), markOf(null, 'x')], [null, null]);
});

test('the table is the chart in text: the server\u2019s rows and totals, a heading that sorts, and the row of the chosen mark marked', async () => {
  const { insightTable, sortRows, nextSort } = await load('app/sections/insights-table.js');
  const { icon } = await load('_shared/icons.js');
  const data = server().view('categories');
  const table = data.nodes.categories.table;
  const html = insightTable(table, { words: data.words });
  assert.ok(html.startsWith('<div class="scroll" tabindex="0" role="region" aria-label="Spending by category"><table class="ins-table"><caption class="vh">Spending by category</caption>'));
  assert.equal(text(html), 'Spending by category Category Spent Share Count Travel \u00a32,600 65% 1 Food \u00a31,376 34% 4 Cost of debt \u00a324 <1% 4 Total \u00a34,000 100% 9'.replace('<1%', '&lt;1%'));
  // The column sorted by says so; each heading is a button that sorts.
  assert.deepEqual([...html.matchAll(/<th scope="col"( class="n")? aria-sort="(\w+)"><button type="button" class="ins-sort" data-sort="(\d)" title="([^"]+)">/g)].map(match => match.slice(1)),
    [[undefined, 'none', '0', 'Sort by Category'], [' class="n"', 'descending', '1', 'Sort by Spent'], [' class="n"', 'none', '2', 'Sort by Share'], [' class="n"', 'none', '3', 'Sort by Count']]);
  assert.equal(count(html, 'class="ins-arrow down"'), 1);
  // A row that opens something has a button, so the keyboard reaches it; the total opens nothing.
  assert.ok(html.includes(`<tr data-row="travel" data-mark="travel" data-drill="categories/travel" class=" drill"><th scope="row"><div class="ins-name">${icon(table.rows[0].icon)}<button type="button" class="link ins-open" data-drill="categories/travel">Travel</button></div></th><td class="n ">\u00a32,600</td>`));
  assert.equal(count(html, 'class="link ins-open"'), 3);
  assert.ok(html.includes('<tfoot><tr><th scope="row"><div class="ins-name"><span>Total</span></div></th>'));
  assert.ok(insightTable(table, { selected: 'food', words: data.words }).includes('<tr data-row="food" data-mark="food" data-drill="categories/food" class="sel drill">'));
  // Sorting uses the server's keys, never the words on screen: £24 is less than £1,376.
  const keys = (column, dir) => sortRows(table.rows, column, dir).map(row => row.key);
  assert.deepEqual([keys(1, 'up'), keys(1, 'down'), keys(0, 'up'), keys(3, 'down')], [['cost-of-debt', 'food', 'travel'], ['travel', 'food', 'cost-of-debt'], ['cost-of-debt', 'food', 'travel'], ['food', 'cost-of-debt', 'travel']]);
  assert.deepEqual(table.rows.map(row => row.key), ['travel', 'food', 'cost-of-debt'], 'what was sent is not put in another order');
  // Nothing to sort by goes last either way; ties keep the order sent.
  const rows = [['a', null], ['b', 2], ['c', null], ['d', 1], ['e', 2]].map(([key, sort]) => ({ key, cells: [{ sort: key }, { sort }] }));
  assert.deepEqual([sortRows(rows, 1, 'up').map(row => row.key).join(''), sortRows(rows, 1, 'down').map(row => row.key).join('')], ['dbeac', 'bedac']);
  // A click on the sorted column turns it round; on another, figures start largest first and names A to Z.
  assert.deepEqual([nextSort(table, table.sort, 1), nextSort(table, table.sort, 2), nextSort(table, table.sort, 0), nextSort(table, { column: 0, dir: 'up' }, 0), nextSort(table, null, 3)],
    [{ column: 1, dir: 'up' }, { column: 2, dir: 'down' }, { column: 0, dir: 'up' }, { column: 0, dir: 'down' }, { column: 3, dir: 'down' }]);
  const turned = insightTable(table, { sort: { column: 1, dir: 'up' }, words: data.words });
  assert.ok(turned.includes('aria-sort="ascending"') && turned.indexOf('data-row="cost-of-debt"') < turned.indexOf('data-row="travel"'));
  // A list cut short says so in the server's words.
  assert.ok(insightTable({ ...table, more_text: 'The 200 most recent are listed.' }).includes('<p class="hint ins-more">The 200 most recent are listed.</p>'));
  assert.equal(insightTable(null), '');
});

test('a drill and a tab are places in the answer already here: a breadcrumb back, the node\u2019s own finding, and nothing asked of the server', async () => {
  const { insightBody, currentNode } = await load('app/sections/insights.js');
  const data = server().view('categories');
  const at = screen(data, { path: ['categories/food', 'categories/food/groceries'] });
  assert.deepEqual([currentNode(at).tab, currentNode(at).node.id], ['categories', 'categories/food/groceries']);
  const html = insightBody(at);
  // The way back is the page's own trail (0.55), above a title that is the place itself: every level is a link to a place of its own.
  const { insightsPage, insightTrail } = await load('app/sections/insights.js');
  assert.equal(html.includes('ins-crumbs'), false);
  assert.deepEqual(insightTrail(at), [{ label: 'Insights', go: 'insights:categories' }, { label: 'Spending by category', go: 'insights:categories' },
    { label: 'Food', go: 'insights:categories/categories/categories%2Ffood' }, { label: 'Groceries', go: 'insights:categories/categories/categories%2Ffood/categories%2Ffood%2Fgroceries' }]);
  const whole = insightsPage(at);
  assert.ok(whole.includes('<li aria-current="page">Groceries</li></ol></nav><h1>Groceries</h1>'));
  // The view the screen opens on, with nothing opened under it, is the top: no trail, and the screen's own title.
  assert.deepEqual(insightTrail(screen(data)), []);
  assert.ok(insightsPage(screen(data)).includes('<h1>Insights</h1>'));
  // Another view is a place below it.
  const debt = server().view('debt');
  assert.deepEqual(insightTrail(screen(debt)).map(one => one.label), ['Insights', 'Debt']);
  assert.ok(html.includes('>4 transactions on Groceries came to \u00a31,376, \u00a3344 each on average.</h2>'));
  assert.ok(html.includes('data-node="categories/food/groceries"') && text(html).includes('5 Dec 2026 Tesco <b>Extra</b> Groceries Groceries \u00a3455.00'.replace('<b>', '&lt;b&gt;').replace('</b>', '&lt;/b&gt;')));
  // The view's own line is for the view; a level down has the crumbs instead.
  assert.equal(html.includes('ins-desc'), false);
  // A node the answer no longer has (another period came) is dropped with everything under it.
  assert.equal(currentNode(screen(data, { path: ['categories/food', 'gone', 'categories/food/groceries'] })).node.id, 'categories/food');
  assert.equal(currentNode(screen(data, { tab: 'gone' })).node.id, 'categories');
  // Tabs: two ways of cutting the same view, each its own node.
  const split = server().view('split');
  const first = insightBody(screen(split));
  assert.deepEqual([...first.matchAll(/data-tab="([^"]+)" aria-pressed="(\w+)">([^<]+)</g)].map(match => match.slice(1)), [['split', 'true', 'Essential or not'], ['split/who', 'false', 'Who it was for']]);
  const who = insightBody(screen(split, { tab: 'split/who' }));
  assert.ok(who.includes('data-tab="split/who" aria-pressed="true"') && who.includes('>Most of the \u00a34,000 spent from Sep 2026 to Dec 2026 was for Reena: \u00a32,600 (65%).</h2>'));
  // The donut has its names beside it, for the eye only: the table says them to a screen reader.
  assert.ok(who.includes('<ul class="ch-keys" aria-hidden="true"><li class="ch-key drill" data-key="reena">'));
  // No request is made for any of it.
  const source = read('app/sections/insights.js');
  assert.equal(count(source, 'LedgerAPI.'), 1);
});

test('nothing a person typed reaches the page unescaped, wherever the server puts it', async () => {
  const { insightsPage, chartSvg } = await load('app/sections/insights.js');
  const { donutLegend } = await load('app/core/charts-bars.js');
  const { tipHtml } = await load('app/core/charts-tip.js');
  const data = server().view('payees');
  const payee = data.nodes.payees.chart.items[1];
  assert.equal(payee.label, 'Tesco <b>Extra</b>');
  const pieces = [insightsPage(screen(data)), insightsPage(screen(data, { path: [payee.drill] })), chartSvg(data.nodes.payees.chart, { width: 700 }), chartSvg(data.nodes.payees.chart, { width: 300 }),
    chartSvg(data.nodes[payee.drill].chart, { width: 700 }), tipHtml(payee.tip), donutLegend({ slices: [payee] })];
  for (const piece of pieces) {
    assert.equal(piece.includes('<b>Extra'), false);
    assert.ok(piece.includes('Tesco &lt;b&gt;') || !piece.includes('Tesco'), piece.slice(0, 200));
  }
  assert.ok(pieces.slice(0, 3).every(piece => piece.includes('Tesco &lt;b&gt;Extra&lt;/b&gt;')));
  // Words from anywhere in an answer are escaped alike: a hostile server gets no markup in.
  const evil = '"><img src=x onerror=alert(1)>';
  const twisted = JSON.parse(JSON.stringify(data).split('Top payees').join(evil.replace(/"/g, '\\"')).split('Air India').join(evil.replace(/"/g, '\\"')));
  const page = insightsPage(screen(twisted)) + chartSvg(twisted.nodes.payees.chart, { width: 700 });
  assert.equal(page.includes('<img'), false);
  assert.ok(page.includes('&quot;&gt;&lt;img'));
});

test('Insights has no rules of its own: other insights, words, periods and numbers from the server are drawn as they are', async () => {
  const { insightsPage, insightBody } = await load('app/sections/insights.js');
  const data = server().view('categories');
  const other = JSON.parse(JSON.stringify(data));
  other.title = 'Trends'; other.view_label = 'Look at'; other.span_label = 'Over';
  other.views = [{ key: 'zebra', label: 'Stripes by herd', icon: 'flag', description: 'A view nobody wrote the page for.', selected: true }];
  other.spans = [{ value: '3w', label: 'Three weeks', selected: true }];
  other.words.table_title = 'In numbers';
  const node = other.nodes.categories;
  Object.assign(node, { headline: 'Seven herds, 91 stripes.', stats: [{ label: 'Herds', text: '7', note: 'all counted', tone: 'neg' }] });
  node.chart.items = [{ key: 'h1', label: 'North herd', value: 91, text: '91 stripes', note: '', slot: 4, drill: '', tip: { title: 'North herd', rows: [], hint: '' } }];
  node.table = { caption: 'Herds', columns: [{ label: 'Herd', numeric: false }, { label: 'Stripes', numeric: true }], rows: [{ key: 'h1', mark: 'h1', drill: '', slot: 4, cells: [{ text: 'North herd', sort: 'North herd', tone: '' }, { text: '91', sort: 91, tone: 'pos' }] }], foot: null, sort: { column: 1, dir: 'down' }, more_text: '' };
  const html = insightsPage(screen(other));
  assert.ok(text(html).startsWith('Trends') && html.includes('<label class="pick-l" for="insView"><span>Look at</span>') && html.includes('<label class="pick-l pick-s" for="insSpan"><span>Over</span>'));
  assert.ok(html.includes('<option value="zebra" selected>Stripes by herd</option>') && html.includes('<option value="3w" selected>Three weeks</option>'));
  assert.ok(html.includes('>Seven herds, 91 stripes.</h2>') && html.includes('A view nobody wrote the page for.') && html.includes('<b class="neg">7</b><small>all counted</small>'));
  assert.ok(html.includes('<h3 class="ins-h">In numbers</h3>') && html.includes('<i class="ch-sw ch-s4"></i><span>North herd</span>') && html.includes('<td class="n pos">91</td>'));
  // No name of a view, a period or a tab is written in the page's own files.
  const own = read('app/sections/insights.js') + read('app/sections/insights-table.js') + ['scale', 'bars', 'xy', 'tip'].map(name => read(`app/core/charts-${name}.js`)).join('');
  for (const word of ["'categories'", "'flow'", "'split'", "'payees'", "'worth'", "'debt'", "'changes'", "'6m'", "'12m'", "'last_month'", 'Net worth', 'Spending by', 'Essential', '\u00a3'])
    assert.equal(own.replace(/^\s*\/\/.*$/gm, '').includes(word), false, word);
  // No sums either: nothing is added up or turned into money here.
  assert.equal(/\.reduce\(|toLocaleString|toFixed\(2\)|Intl\./.test(read('app/sections/insights.js') + read('app/sections/insights-table.js')), false);
  // A node with no chart says why in the server's words, and offers what the server offers.
  const none = server().view('changes');
  const bare = insightBody(screen(none));
  assert.ok(text(bare).includes('Nothing to compare with yet.') && /<button type="button" data-span="last_month">.*?Last month<\/button>/.test(bare) && /<button type="button" data-span="30d">.*?Last 30 days<\/button>/.test(bare), bare.slice(bare.indexOf('data-span') - 60, bare.indexOf('data-span') + 200));
  assert.deepEqual([count(bare, 'id="insChart"'), count(bare, '<table')], [0, 0]);
});

test('an empty book: the server\u2019s sentence with its icon and the way to add a transaction; the dropdown and the periods are still there', async () => {
  const { insightsPage, insightsReadable } = await load('app/sections/insights.js');
  const data = server({ empty: true }).view('worth');
  assert.equal(insightsReadable(data), true);
  const html = insightsPage(screen(data));
  assert.ok(html.includes('<div class="card"><div class="empty">') && text(html).includes('Nothing to show yet.'));
  assert.ok(html.includes('<button type="button" id="insAdd" class="primary">') && text(html).includes('New transaction'));
  assert.deepEqual([count(html, 'id="insBody"'), count(html, 'id="insChart"'), count(html, '<option value="worth" selected>'), count(html.split('<select id="insView">')[1].split('</select>')[0], '<option ')], [0, 0, 1, 9]);
  assert.ok(html.includes('<option value="6m" selected>'));
});

test('loading, a failure with Try again, and an answer that cannot be read; the two controls stay while another choice is on its way', async () => {
  const { insightsPage, insightsReadable, keptChoice } = await load('app/sections/insights.js');
  const base = { data: null, message: '', span: '', view: '', tab: '', path: [], selected: '', sort: null };
  assert.ok(text(insightsPage({ ...base, status: 'loading' })).includes('Loading'));
  const failed = insightsPage({ ...base, status: 'failed', message: 'Something <went> wrong.' });
  assert.ok(failed.includes('Something &lt;went&gt; wrong.') && failed.includes('id="insRetry" class="primary"'));
  const data = server().view();
  for (const broken of [null, {}, { ...data, nodes: null }, { ...data, views: 'x' }, { ...data, spans: null }, { ...data, notes: null }, { ...data, empty: undefined }, { ...data, sub: undefined }, { ...data, title: 7 }, { ...data, words: null },
    { ...data, root: 'gone' }, { ...data, nodes: { ...data.nodes, bad: { id: 'bad' } } }]) assert.equal(insightsReadable(broken), false);
  // While "Debt over 12 months" is on its way, the dropdown already says Debt and the pressed period is 12 months.
  const lists = { views: data.views, spans: data.spans, view_label: data.view_label, span_label: data.span_label };
  const waiting = insightsPage({ ...base, status: 'loading', lists, view: 'debt', span: '12m' });
  assert.ok(waiting.includes('<option value="debt" selected>') && waiting.includes('<option value="12m" selected>') && count(waiting, ' selected>') === 2 && waiting.includes('role="status"'));
  // What is kept on the device is two names and nothing else; anything odd is forgotten.
  assert.deepEqual([keptChoice('{"view":"debt","span":"12m"}'), keptChoice('{"view":"<x>","span":7}'), keptChoice('nonsense'), keptChoice(null), keptChoice('[]')],
    [{ view: 'debt', span: '12m' }, { view: '', span: '' }, { view: '', span: '' }, { view: '', span: '' }, { view: '', span: '' }]);
});

test('choosing an insight or a period asks the server once, with both; a drill, a tab and a sort ask nothing; the choice survives a reload', async () => {
  const s = server();
  const main = await load('app/main.js');
  const dom = stubDom([...read('app/index.html').matchAll(/ id="([\w-]+)"/g)].map(match => match[1]));
  const realFetch = globalThis.fetch, realDocument = globalThis.document;
  globalThis.document = dom.document;
  globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, userAgent: 'test' }, configurable: true });
  const seen = [];
  globalThis.fetch = async url => {
    const query = Object.fromEntries(new URL(url).searchParams);
    delete query.token;
    seen.push(query);
    return { ok: true, json: async () => JSON.parse(JSON.stringify(s.runtime.get(query))) };
  };
  try {
    const [{ state }, { LedgerAPI }, { renderInsights, openInsight }] = await Promise.all([load('app/core/state.js'), load('app/core/api.js'), load('app/sections/insights.js')]);
    LedgerAPI.onBusy(() => {}, () => {});
    LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 3600000).toISOString(), meta: {} });
    LedgerAPI.forget();
    Object.assign(state, { locked: false, section: 'insights' });
    const fresh = () => ({ status: 'idle', data: null, message: '', span: '', view: '', tab: '', path: [], selected: '', sort: null });
    state.insights = fresh();
    renderInsights(dom.mount);
    await settle();
    assert.deepEqual(seen, [{ action: 'view_insight' }]);
    assert.deepEqual([state.insights.status, state.insights.data.view, state.insights.data.span], ['ok', 'categories', '6m']);
    const root = () => dom.document.getElementById('insRoot');
    const click = (dataset, pressed = 'false', id = '') => {
      const button = { id, dataset, getAttribute: name => (name === 'aria-pressed' ? pressed : null) };
      for (const fn of root().listeners.click.slice()) fn({ target: { closest: selector => (selector === 'button' ? button : null) } });
    };
    const choose = (value, id = 'insView') => { for (const fn of root().listeners.change.slice()) fn({ target: { id, value } }); };
    // The period on screen is not asked for again: not from the dropdown, and not from a button that offers it.
    choose('6m', 'insSpan');
    click({ span: '6m' });
    await settle();
    assert.equal(seen.length, 1);
    // Another insight: one request, carrying it.
    choose('flow');
    assert.ok(dom.mount.innerHTML.includes('<option value="flow" selected>') && dom.mount.innerHTML.includes('role="status"'), 'the dropdown shows what was asked for while it loads');
    await settle();
    assert.deepEqual(seen.at(-1), { action: 'view_insight', view: 'flow' });
    assert.ok(dom.mount.innerHTML.includes('You kept 51% of your income over 4 months'));
    // Another period: one request, carrying both.
    choose('12m', 'insSpan');
    await settle();
    assert.deepEqual([seen.length, seen.at(-1)], [3, { action: 'view_insight', view: 'flow', span: '12m' }]);
    assert.ok(dom.mount.innerHTML.includes('<option value="12m" selected>'));
    assert.equal([...KEPT.entries()].find(([key]) => key.includes('insights'))?.[1], '{"view":"flow","span":"12m"}');
    // A drill, the way back, a sort: all from the answer in hand.
    const before = seen.length;
    click({ drill: 'flow/2026-10' });
    assert.deepEqual(state.insights.path, ['flow/2026-10']);
    assert.ok(dom.mount.innerHTML.includes('was spent in October 2026') && dom.mount.innerHTML.includes('<li aria-current="page">Oct 2026</li>'));
    click({ drill: 'flow/2026-10/travel' });
    assert.deepEqual(state.insights.path, ['flow/2026-10', 'flow/2026-10/travel']);
    click({ drill: 'nowhere' });
    assert.equal(state.insights.path.length, 2, 'a node that is not in the answer opens nothing');
    click({ up: '1' });
    assert.deepEqual(state.insights.path, ['flow/2026-10']);
    click({ sort: '0' });
    assert.deepEqual(state.insights.sort, { column: 0, dir: 'up' });
    click({ up: '0' });
    assert.deepEqual([state.insights.path, state.insights.sort], [[], null]);
    assert.equal(seen.length, before, 'none of it asked the server anything');
    // The same insight and period again is answered from memory (core/api.js remembers a view_* by what was asked).
    choose('categories');
    await settle();
    choose('flow');
    await settle();
    assert.equal(seen.filter(query => query.view === 'flow' && query.span === '12m').length, 1);
    // Everything the server sent is forgotten on a change; what was chosen is not.
    main.forgetData(state);
    assert.deepEqual([state.insights.status, state.insights.data, state.insights.view, state.insights.span], ['idle', null, 'flow', '12m']);
    // A reload: a new page reads the two names back and asks for them first.
    state.insights = fresh();
    LedgerAPI.forget();
    renderInsights(dom.mount);
    await settle();
    assert.deepEqual(seen.at(-1), { action: 'view_insight', view: 'flow', span: '12m' });
    // Opened by name from another screen.
    openInsight(state, 'debt', '30d');
    assert.deepEqual([state.insights.status, state.insights.view, state.insights.span, state.insights.path], ['idle', 'debt', '30d', []]);
    openInsight(state, '<bad>', '');
    assert.equal(state.insights.view, 'debt');
  } finally {
    globalThis.fetch = realFetch;
    globalThis.document = realDocument;
    const { LedgerAPI } = await load('app/core/api.js');
    LedgerAPI.setSession(null);
  }
});

test('Insights is asked for again after every change, is drawn through the guarded draw, and Escape goes up one level before it leaves', () => {
  const main = read('app/main.js');
  const body = event => main.split(`addEventListener('${event}'`)[1].split('});')[0];
  assert.ok(body('lg:reload').includes("state.insights = { ...state.insights, status: 'idle', data: null, message: '' };"));
  assert.match(main, /const VIEWS = \[[^\]]*'insights'[^\]]*\];/);
  assert.ok(read('app/core/places.js').includes("if (view !== s.insights.view || (span !== '' && span !== s.insights.span)) openInsight(s, view, span);"));
  assert.ok(read('app/core/state.js').includes("insights: { status: 'idle', data: null, message: '', span: '', view: '', tab: '', path: [], selected: '', sort: null },"));
  const source = read('app/sections/insights.js');
  assert.ok(source.includes("if (s.status === 'idle') _load();"));
  assert.ok(source.includes('LedgerAPI.viewInsight(state.insights.view, state.insights.span)') && source.includes('if (ticket !== _ticket) return;'));
  assert.ok(source.includes("if (state.section === 'insights' && _mount !== null) draw('insights', renderInsights, _mount);"));
  // innerHTML first, then the events; no handler written into the markup.
  assert.ok(source.indexOf('mount.innerHTML =') < source.indexOf('_attachEvents();'));
  assert.equal(/ on[a-z]+="/.test(source), false);
  // A view_* action: core/api.js remembers it by what was asked.
  assert.ok(read('app/core/api.js').includes("viewInsight: (view, span) => _get(_filled({ action: 'view_insight', view, span })),"));
  // Escape (and Back) climb out of a drill one level at a time (core/nav.js).
  const nav = read('app/core/nav.js');
  assert.match(nav, /insights: s => \{\s*const i = s\.insights;/);
  // (A level of a drill is a place with a history entry of its own since 0.55, not a layer: Back walks them, Escape goes up.)
  assert.ok(nav.includes('const _UPS = {') && nav.includes('export function goUp(s)'));
  // No hover is needed for anything: a tap marks, shows the figures and then opens.
  assert.ok(read('app/core/charts-tip.js').includes("e.pointerType === 'touch'") && source.includes('(!touch || s.selected === key)'));
});

test('the screen keeps to the page\u2019s rules: one stylesheet of its own from tokens, tap targets, a phone that never scrolls sideways, less motion when asked', () => {
  const css = read('app/style/ledger-insights.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = selector => { const at = css.indexOf(selector + '{'); assert.ok(at !== -1, selector); return css.slice(at + selector.length + 1, css.indexOf('}', at)); };
  // The old cards are gone from the other sheets.
  assert.equal(/\.ins-(col|plot|slot|bar|stack|srow|grid|fig|legend|t-)/.test(read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css')), false);
  assert.ok(rule('.ins-sort').includes('min-height:44px') && rule('.ch-key').includes('min-height:44px') );
  assert.ok(rule('.ins-table button.ins-open').includes('min-height:44px') && read('app/style/ledger-pages.css').includes('.crumbs a{display:inline-flex;align-items:center;justify-content:center;min-height:44px;min-width:44px;'));
  // The chart can never be wider than its card, and is at least 220px tall.
  assert.ok(rule('.ch-host').includes('overflow:hidden') && rule('.ch-host').includes('min-height:220px') && rule('.ch').includes('max-width:100%'));
  assert.ok(rule('.ins-main').includes('grid-template-columns:minmax(0,1fr)') && rule('.ins-main>.card').includes('min-width:0'));
  // Side by side only from 1280px.
  assert.ok(css.includes('@media(min-width:1280px){.ins-main.ins-beside{grid-template-columns:minmax(50%,1fr) minmax(40%,max-content)}}'));
  assert.ok(css.includes('@media(prefers-reduced-motion:reduce){') && css.includes('animation:none'));
  // Red is for a warning or a figure below nothing only; ember for nothing here but its palette place.
  assert.equal(count(css, 'var(--neg)'), 0);
  assert.equal(count(css, 'var(--ember)'), 1);
  // The tooltip never takes the pointer, so it cannot sit between a finger and a mark.
  assert.ok(rule('.ch-tip').includes('pointer-events:none'));
});
