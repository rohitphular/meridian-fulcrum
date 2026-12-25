// Version 0.31, browser side: Insights draws what view_insights sends and
// works nothing out. Every word, figure, tone and bar position on the screen
// is the server's; every chart says its figures again in words and has them
// as a table; nothing a person typed reaches the page unescaped.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const { stubDom } = require('./support/stub-dom.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));
const settle = async (turns = 12) => { for (let n = 0; n < turns; n++) await new Promise(resolve => setImmediate(resolve)); };

// A seeded server on 23 December 2026 with (unless empty) four months of
// income and spending, a card, a loan and a payee whose name has markup in it.
function server({ empty = false } = {}) {
  const clock = { now: Date.parse('2026-12-23T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  post({ action: 'seed_lookups' });
  const add = fields => post({ action: 'create_account', institution: '', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields }).id;
  const ids = { bank: add({ name: 'Lloyds', subtype_key: 'current', opening_balance: '5000' }), card: add({ name: 'Card', subtype_key: 'credit-card', opening_balance: '-300' }) };
  const tx = fields => post({ action: 'create_transaction', ...fields });
  if (!empty) {
    for (const [month, pay, food] of [['2026-09', '2000', '310'], ['2026-10', '2000', '280.50'], ['2026-11', '2100', '330'], ['2026-12', '2100', '455']]) {
      tx({ subcategory_key: 'monthly-pay', to_account_id: ids.bank, to_amount: pay, occurred_at: month + '-01T09:00', payee_name: 'Acme' });
      tx({ subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: food, occurred_at: month + '-05T18:00', payee_name: 'Tesco <b>Extra</b>' });
      tx({ subcategory_key: 'interest-charged', from_account_id: ids.card, from_amount: '6', occurred_at: month + '-20T10:00' });
    }
    tx({ subcategory_key: 'flights', from_account_id: ids.bank, from_amount: '2600', occurred_at: '2026-10-11T09:00', payee_name: 'Air India', beneficiaries: ['reena'] });
  }
  return { runtime, ids, post, view: (span = '') => runtime.get({ action: 'view_insights', ...(span === '' ? {} : { span }) }).data };
}
const text = html => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const screen = data => ({ status: 'ok', data, message: '', span: '' });
const count = (html, piece) => html.split(piece).length - 1;
const cardHtml = (html, key) => html.split(`<section class="card ins" data-card="${key}">`)[1].split('</section>')[0];

test('the api has viewInsights: a GET carrying the period, or nothing for the server\u2019s own', async () => {
  const { LedgerAPI } = await load('app/core/api.js');
  const realFetch = globalThis.fetch;
  const seen = [];
  try {
    globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
    LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 60000).toISOString() });
    globalThis.fetch = async (url, options) => { seen.push({ url, options }); return { ok: true, json: async () => ({ ok: true, data: {} }) }; };
    const query = () => Object.fromEntries(new URL(seen.at(-1).url).searchParams);
    await LedgerAPI.viewInsights('12m');
    assert.deepEqual([seen.at(-1).options.method, query()], ['GET', { action: 'view_insights', span: '12m', token: 'tok' }]);
    await LedgerAPI.viewInsights('');
    assert.deepEqual(query(), { action: 'view_insights', token: 'tok' });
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
  assert.deepEqual(keys, ['home', 'transactions', 'accounts', 'budget', 'debts', 'recurring', 'goals', 'insights', 'payees', 'categories', 'settings']);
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

test('the page from a real answer: the title and its line, the periods, and one card per question in the server\u2019s order', async () => {
  const { insightsPage, insightsReadable } = await load('app/sections/insights.js');
  const data = server().view();
  assert.equal(insightsReadable(data), true);
  const html = insightsPage(screen(data));
  assert.ok(html.startsWith('<div class="ph"><h1>Insights</h1><p class="sub">Sep 2026 to Dec 2026, in GBP. December is up to today, 23 Dec.</p></div>'));
  // The periods are the server's list; the one it used is pressed.
  assert.ok(html.includes('<div class="tools ins-tools"><div class="tools-l"><div class="chips ins-spans" role="group" aria-label="Period">'
    + '<button type="button" data-span="7d" aria-pressed="false">Last 7 days</button><button type="button" data-span="last_week" aria-pressed="false">Last week</button>'
    + '<button type="button" data-span="30d" aria-pressed="false">Last 30 days</button><button type="button" data-span="last_month" aria-pressed="false">Last month</button>'
    + '<button type="button" data-span="6m" aria-pressed="true">Last 6 months</button>'
    + '<button type="button" data-span="12m" aria-pressed="false">Last 12 months</button><button type="button" data-span="year" aria-pressed="false">This year</button></div></div></div>'));
  assert.ok(html.includes('<p class="hint ins-note">Records start in September 2026, so 4 months are shown.</p>'));
  assert.deepEqual([...html.matchAll(/<section class="card ins" data-card="(\w+)"><h2>([^<]+)<\/h2>/g)].map(match => [match[1], match[2]]), data.cards.map(card => [card.key, card.title]));
  assert.equal(data.cards.length, 6);
  const words = text(html);
  for (const card of data.cards) {
    for (const line of card.lines) assert.ok(words.includes(text(`<p>${line.text.replace(/&/g, '&amp;')}</p>`)), line.text);
    if (card.sub !== '') assert.ok(html.includes(`<p class="sub">${card.sub.replace(/&/g, '&amp;').replace(/'/g, '&#39;')}</p>`), card.sub);
  }
  // A period is the only thing to press, and the figures open under each chart.
  assert.equal(count(html, '<button'), 7);   // the four periods of days joined the three of months in 0.41
  assert.equal(/class="primary"/.test(html), false);
});

test('a chart is drawn from the server\u2019s positions and tones, and says every column in words', async () => {
  const { insightsPage } = await load('app/sections/insights.js');
  const data = server().view();
  const html = insightsPage(screen(data));
  const earning = cardHtml(html, 'earning');
  const chart = data.cards[0].charts[0];
  assert.ok(earning.includes('<div class="scroll ins-scroll" tabindex="0" role="region" aria-label="Income, spending and what was left over, month by month"><div class="ins-chart" role="list" style="--n:3">'));
  for (const column of chart.columns) {
    const bars = column.bars.map(bar => `<span class="ins-slot"><i class="ins-bar ins-t-${bar.tone}" style="bottom:${bar.from}%;height:${bar.size}%"></i></span>`).join('');
    assert.ok(earning.includes(`<div class="ins-col" role="listitem" title="${column.text}"><div class="ins-plot" aria-hidden="true">${bars}<u style="bottom:${chart.zero}%"></u></div>`
      + `<span class="ins-x" aria-hidden="true">${column.label}<small>${column.year}</small></span><span class="vh">${column.text}</span></div>`), column.month);
  }
  assert.equal(chart.columns[1].text, 'October 2026: Income \u00a32,000, Spending \u00a32,887, Left over \u2212\u00a3887');
  assert.ok(earning.includes('class="ins-bar ins-t-neg"'), 'a month that was short is in the warning tone the server sent');
  // The legend names each tone in words, with its total.
  assert.ok(earning.includes('<div class="legend ins-legend"><span><i class="ins-t-teal"></i>Income <b>\u00a38,200</b></span><span><i class="ins-t-ember"></i>Spending <b>'));
  // Spending by group: one bar per month, as long and as divided as the server says.
  const groups = cardHtml(html, 'groups');
  const stack = data.cards[1].stack;
  assert.ok(groups.includes('<div class="ins-stack" role="list" aria-label="Spending by category, month by month">'));
  for (const row of stack.rows) {
    const segments = row.segments.map(part => `<i class="ins-t-${part.tone}" style="flex:${part.percent}" title="${part.label} ${part.text}"></i>`).join('');
    assert.ok(groups.includes(`<div class="ins-srow" role="listitem"><span class="ins-sl" aria-hidden="true">${row.label}</span><div class="ins-sbar" aria-hidden="true"><div class="alloc" style="width:${row.percent}%">${segments}</div></div>`
      + `<span class="ins-sv" aria-hidden="true">${row.total_text}</span><span class="vh">${row.text}</span></div>`), row.month);
  }
  assert.ok(groups.includes('<span><i class="ins-t-ember"></i>Travel <b>\u00a32,600</b> 65%</span>'));
});

test('every chart has its figures as text: each column in words, and a table that opens under it', async () => {
  const { insightsPage } = await load('app/sections/insights.js');
  const data = server().view();
  const html = insightsPage(screen(data));
  let charts = 0;
  for (const card of data.cards) {
    const part = cardHtml(html, card.key);
    const drawn = card.charts.length + (card.stack === null ? 0 : 1);
    charts += drawn;
    assert.equal(count(part, 'class="scroll ins-scroll"') + count(part, 'class="ins-stack"'), drawn, card.key);
    // A card that draws a chart has the same figures in a table.
    if (drawn > 0) assert.ok(card.tables.length > 0 && count(part, '<details class="ins-fig"><summary>Show the figures</summary>') === card.tables.length, card.key);
    for (const chart of card.charts) for (const column of chart.columns) assert.ok(part.includes(`<span class="vh">${column.text}</span>`), column.text);
    for (const table of card.tables) {
      assert.ok(part.includes(`<div class="scroll" tabindex="0" role="region" aria-label="${table.caption}"><table><caption class="vh">${table.caption}</caption><thead><tr><th scope="col">${table.head[0]}</th>`), table.caption);
      for (const row of table.rows) assert.ok(part.includes(`<tr><th scope="row">${row.label}</th>${row.cells.map(cell => `<td class="n ${cell.tone}">${cell.text}</td>`).join('')}</tr>`), row.label);
    }
  }
  assert.equal(charts, 5);   // earning, groups, worth, and two for debt
  // The picture itself is hidden from a screen reader; the words are not.
  assert.equal(count(html, '<div class="ins-plot" aria-hidden="true">'), count(html, '<div class="ins-col'));
  assert.equal(count(html, '<span class="vh">'), data.cards.flatMap(card => card.charts).flatMap(chart => chart.columns).length + data.cards[1].stack.rows.length);
});

test('the lists: a sentence or a name, a bar only when the server sends its length, the amount and its share', async () => {
  const { insightsPage } = await load('app/sections/insights.js');
  const data = server().view();
  const html = insightsPage(screen(data));
  const changes = cardHtml(html, 'changes');
  assert.ok(changes.includes('<h3 class="ins-h">More than usual</h3>') && changes.includes('<h3 class="ins-h">Less than usual</h3>'));
  assert.ok(text(changes).includes('Food \u00a3455, \u00a3148 more than your usual \u00a3307 +\u00a3148'));
  assert.ok(text(changes).includes('Nothing on Travel so far, against your usual \u00a3867 \u2212\u00a3867'));
  assert.equal(changes.includes('class="bar"'), false);
  const people = cardHtml(html, 'people');
  const [payees, who] = data.cards[3].lists;
  for (const row of payees.rows.concat(who.rows)) assert.ok(people.includes(`<div class="bar"><i style="width:${row.percent}%"></i></div></div><div class="amt">${row.amount_text}<small>${row.share_text.replace('<', '&lt;')}</small></div></div>`), row.text);
  // A share too small to round to one is said as less than one, not as nothing.
  assert.deepEqual([payees.rows.at(-1).text, payees.rows.at(-1).share_text], ['No payee recorded', '<1%']);
  assert.ok(text(people).includes('Top payees Air India \u00a32,600 65%'));
  assert.ok(text(people).includes('Who it was for Reena \u00a32,600 65%'));
  // A list with nothing in it says so in the server's words.
  const none = insightsPage(screen({ ...data, cards: [{ ...data.cards[2], lists: [{ ...data.cards[2].lists[0], rows: [] }] }] }));
  assert.ok(none.includes('<p class="mut ins-none">Nothing is running above its usual level.</p>'));
});

test('nothing a person typed reaches the page unescaped, wherever the server puts it', async () => {
  const { insightsPage } = await load('app/sections/insights.js');
  const data = server().view();
  // The payee's own name, from a real answer.
  const html = insightsPage(screen(data));
  assert.ok(html.includes('Tesco &lt;b&gt;Extra&lt;/b&gt;'));
  assert.equal(html.includes('<b>Extra</b>'), false);
  // And every string of the answer replaced by markup: none of it is ever a tag or closes an attribute.
  const EVIL = '"><img src=x onerror="alert(1)">\'';
  const soak = node => (typeof node === 'string' ? EVIL : Array.isArray(node) ? node.map(soak) : node !== null && typeof node === 'object' ? Object.fromEntries(Object.entries(node).map(([key, value]) => [key, soak(value)])) : node);
  for (const answer of [soak(data), soak(server({ empty: true }).view())]) {
    const soaked = insightsPage(screen(answer));
    assert.equal(soaked.includes('<img'), false);
    assert.equal(/onerror="|'/.test(soaked), false);
    assert.equal(soaked.includes(EVIL.slice(0, 6)), false);
    assert.ok(soaked.includes('&quot;&gt;&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&#39;'));
  }
  const source = read('app/sections/insights.js');
  // Every ${…} that is not a piece built by this file goes through esc().
  for (const match of source.matchAll(/\$\{([^{}]+)\}/g)) {
    const inner = match[1].trim();
    if (/^(esc\(|icon\(|chip\(|button\(|message\(|emptyState\(|insightsPage\(|_\w+\(|\w+\.map\(|columns|rows|bars|segments|options|head|body|chart\.series\.length|d\.cards\.map\(insightCard\))/.test(inner)) continue;
    assert.ok(/esc\(/.test(inner) || /^\w+(\.\w+)* === (''|true|null|0) \?/.test(inner) || /^column\.gap === true \?/.test(inner) || /^row\.gap === true \?/.test(inner) || /^option\.selected === true$/.test(inner), 'not escaped: ' + inner);
  }
  assert.equal(/getElementById/.test(source), false);
});

test('Insights has no rules of its own: other words, tones and numbers from the server are drawn as they are', async () => {
  const { insightsPage } = await load('app/sections/insights.js');
  const data = JSON.parse(JSON.stringify(server().view()));
  data.title = 'Trends'; data.span_label = 'Zeitraum';
  data.spans = [{ value: 'q', label: 'This quarter', selected: false }, { value: 'all', label: 'Everything', selected: true }];
  const chart = data.cards[0].charts[0];
  chart.zero = '12.50'; chart.series.push({ key: 'x', label: 'X', tone: 'zzz' });
  chart.columns[0].bars[0] = { key: 'income', label: 'Income', amount: '1.00', text: 'one', tone: 'zzz', from: '12.50', size: '77.70' };
  chart.columns[0].text = 'The server said this'; chart.columns[0].label = 'Sept'; chart.columns[0].year = 'MMXXVI';
  data.cards[0].tables[0].toggle_label = 'Zahlen zeigen';
  data.cards[0].tables[0].rows[0].cells[0] = { text: 'elf', tone: 'neg' };
  data.cards[1].stack.rows[0].segments[0] = { key: 'k', label: 'Anything', tone: 'qqq', text: 'much', percent: '3.21' };
  data.cards[1].stack.rows[0].percent = '45.60';
  const html = insightsPage(screen(data));
  assert.ok(html.startsWith('<div class="ph"><h1>Trends</h1>'));
  assert.ok(html.includes('<div class="chips ins-spans" role="group" aria-label="Zeitraum"><button type="button" data-span="q" aria-pressed="false">This quarter</button><button type="button" data-span="all" aria-pressed="true">Everything</button></div>'));
  assert.ok(html.includes('<div class="ins-chart" role="list" style="--n:4"><div class="ins-col" role="listitem" title="The server said this"><div class="ins-plot" aria-hidden="true"><span class="ins-slot"><i class="ins-bar ins-t-zzz" style="bottom:12.50%;height:77.70%"></i></span>'));
  assert.ok(html.includes('<u style="bottom:12.50%"></u></div><span class="ins-x" aria-hidden="true">Sept<small>MMXXVI</small></span><span class="vh">The server said this</span>'));
  assert.ok(html.includes('<summary>Zahlen zeigen</summary>') && html.includes('<td class="n neg">elf</td>'));
  assert.ok(html.includes('<div class="alloc" style="width:45.60%"><i class="ins-t-qqq" style="flex:3.21" title="Anything much"></i>'));
  // Nothing is counted, added, compared or formatted in the browser, and no period, word or sign of money is written in it.
  const source = read('app/sections/insights.js').replace(/\/\/.*$/gm, '');
  assert.equal(/Math\.|\.reduce\(|toFixed|parseFloat|parseInt|Number\(|\.sort\(|\.filter\(|Intl\.|toLocale/.test(source), false);
  assert.equal(/'6m'|'12m'|'year'|Last \d+ months|\u00a3|teal|ember|amber|slate/.test(source), false);
  assert.equal(/[<>]=?\s*\d|\d\s*[<>]/.test(source.replace(/=>/g, '').replace(/<\/?\w[^`]*?>/g, '')), false, 'no figure is compared');
});

test('a month with no figures is a marked gap that says so, with no bars; a card that needs more history says which', async () => {
  const { insightsPage } = await load('app/sections/insights.js');
  const data = JSON.parse(JSON.stringify(server().view()));
  const chart = data.cards[0].charts[0];
  chart.columns[1] = { month: '2026-10', label: 'Oct', year: '', gap: true, gap_text: 'No figures', text: 'October 2026: No figures', bars: [] };
  data.cards[1].stack.rows[1] = { month: '2026-10', label: 'Oct 2026', gap: true, gap_text: 'No figures', text: 'October 2026: No figures', total_text: '', percent: '0.00', segments: [] };
  data.notes = [{ tone: 'warn', text: 'No figures for Oct 2026.' }, { tone: '', text: 'From the report.' }];
  data.cards[2] = { ...data.cards[2], needs_text: 'Not enough history yet.', sub: '', lists: [] };
  const html = insightsPage(screen(data));
  assert.ok(html.includes('<div class="ins-col gap" role="listitem" title="October 2026: No figures"><div class="ins-plot" aria-hidden="true"><span class="ins-gap">No figures</span></div>'
    + '<span class="ins-x" aria-hidden="true">Oct<small></small></span><span class="vh">October 2026: No figures</span></div>'));
  assert.ok(html.includes('<div class="ins-srow gap" role="listitem"><span class="ins-sl" aria-hidden="true">Oct 2026</span><div class="ins-sbar" aria-hidden="true"><span class="ins-gap">No figures</span></div>'
    + '<span class="ins-sv" aria-hidden="true"></span><span class="vh">October 2026: No figures</span></div>'));
  assert.ok(html.includes('<div class="msg warn" role="status">') && text(html).includes('No figures for Oct 2026.'));
  assert.ok(html.includes('<p class="hint ins-note">From the report.</p>'));
  assert.ok(cardHtml(html, 'changes').includes('<p class="mut ins-needs">Not enough history yet.</p>'));
  assert.equal(cardHtml(html, 'changes').includes('ins-list'), false);
});

test('an empty book: the server\u2019s sentence with its icon and the way to add a transaction, and no cards', async () => {
  const { insightsPage, insightsReadable } = await load('app/sections/insights.js');
  const data = server({ empty: true }).view();
  assert.equal(insightsReadable(data), true);
  const html = insightsPage(screen(data));
  assert.ok(html.includes('<div class="card"><div class="empty">') && text(html).includes('Nothing to show yet. Trends appear here once transactions are recorded.'));
  assert.ok(html.includes('<button type="button" id="insAdd" class="primary">') && text(html).includes('New transaction'));
  assert.equal(html.includes('class="card ins"'), false);
  assert.ok(html.includes('data-span="6m" aria-pressed="true"'));
});

test('loading, a failure with Try again, and an answer that cannot be read', async () => {
  const { insightsPage, insightsReadable } = await load('app/sections/insights.js');
  assert.ok(text(insightsPage({ status: 'loading', data: null, message: '', span: '' })).includes('Loading the trends'));
  const failed = insightsPage({ status: 'failed', data: null, message: 'Something <went> wrong.', span: '' });
  assert.ok(failed.includes('Something &lt;went&gt; wrong.') && failed.includes('id="insRetry" class="primary"'));
  const data = server().view();
  for (const broken of [null, {}, { ...data, cards: null }, { ...data, spans: 'x' }, { ...data, notes: null }, { ...data, empty: undefined }, { ...data, sub: undefined }, { ...data, title: 7 }]) assert.equal(insightsReadable(broken), false);
});

test('choosing another period asks the server again with it; the pressed one asks for nothing; the choice survives a reload', async () => {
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
    const [{ state }, { LedgerAPI }, { renderInsights }] = await Promise.all([load('app/core/state.js'), load('app/core/api.js'), load('app/sections/insights.js')]);
    LedgerAPI.onBusy(() => {}, () => {});
    LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 3600000).toISOString(), meta: {} });
    LedgerAPI.forget();
    Object.assign(state, { locked: false, section: 'insights' });
    state.insights = { status: 'idle', data: null, message: '', span: '' };
    renderInsights(dom.mount);
    await settle();
    assert.deepEqual(seen, [{ action: 'view_insights' }]);
    assert.equal(state.insights.status, 'ok');
    assert.ok(dom.mount.innerHTML.includes('data-span="6m" aria-pressed="true"'));
    const press = (span, pressed) => {
      const button = { id: '', dataset: { span }, getAttribute: name => (name === 'aria-pressed' ? pressed : null) };
      for (const fn of dom.document.getElementById('insRoot').listeners.click.slice()) fn({ target: { closest: () => button } });
    };
    press('6m', 'true');
    await settle();
    assert.equal(seen.length, 1, 'the period on screen is not asked for again');
    press('12m', 'false');
    await settle();
    assert.deepEqual(seen.at(-1), { action: 'view_insights', span: '12m' });
    assert.deepEqual([state.insights.status, state.insights.span, state.insights.data.span], ['ok', '12m', '12m']);
    assert.ok(dom.mount.innerHTML.includes('data-span="12m" aria-pressed="true"'));
    // Everything the server sent is forgotten on a change; the period chosen is not.
    main.forgetData(state);
    assert.deepEqual(state.insights, { status: 'idle', data: null, message: '', span: '12m' });
    // An answer for a period that is no longer wanted is dropped.
    main.refreshViews(state);
    assert.equal(state.insights.span, '12m');
  } finally {
    globalThis.fetch = realFetch;
    globalThis.document = realDocument;
    const { LedgerAPI } = await load('app/core/api.js');
    LedgerAPI.setSession(null);
  }
});

test('Insights is asked for again after every change, is drawn through the guarded draw, and the app remembers its answers like any view', () => {
  const main = read('app/main.js');
  const body = event => main.split(`addEventListener('${event}'`)[1].split('});')[0];
  assert.ok(body('lg:reload').includes("state.insights = { ...state.insights, status: 'idle', data: null, message: '' };"));
  assert.match(main, /const VIEWS = \[[^\]]*'insights'[^\]]*\];/);
  assert.ok(read('app/core/state.js').includes("insights: { status: 'idle', data: null, message: '', span: '' },"));
  const source = read('app/sections/insights.js');
  assert.ok(source.includes("if (state.insights.status === 'idle') _load();"));
  assert.ok(source.includes('LedgerAPI.viewInsights(state.insights.span)') && source.includes('if (ticket !== _ticket) return;'));
  assert.ok(source.includes("if (state.section === 'insights' && _mount !== null) draw('insights', renderInsights, _mount);"));
  // innerHTML first, then the events; one listener on the root.
  assert.ok(source.indexOf('mount.innerHTML =') < source.indexOf('_attachEvents();'));
  assert.equal(source.split('addEventListener(').length - 1, 1);
  // A view_* action: core/api.js remembers it by its action and its period.
  assert.ok(read('app/core/api.js').includes("viewInsights: span => _get(_filled({ action: 'view_insights', span })),"));
});

test('every tone the server can send is a design token with a fill of its own, and the card keeps to the page\u2019s rules', () => {
  const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css'));
  const tokens = read('_shared/style-tokens.css');
  const data = server().view('12m');
  const sent = new Set();
  const walk = node => {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (node === null || typeof node !== 'object') return;
    if (typeof node.tone === 'string' && ('from' in node || 'percent' in node && 'label' in node && 'key' in node && !('icon' in node) || 'share_text' in node && !('icon' in node))) sent.add(node.tone);
    Object.values(node).forEach(walk);
  };
  walk(data.cards.map(card => [card.legend, card.charts, card.stack]));
  const backend = read('api/insights-core.gs') + '\n' + read('api/insights-cards.gs');
  for (const tone of [...backend.matchAll(/tone: '([a-z]+)'/g)].map(match => match[1]).concat(['ember', 'slate', 'amber', 'teal', 'ink', 'neg']).filter(tone => !['warn', 'mut'].includes(tone))) sent.add(tone);
  assert.ok(sent.size >= 6, [...sent].join(' '));
  for (const tone of sent) {
    assert.ok(css.includes(`.ins-t-${tone}{background:var(--${tone})}`), tone);
    assert.match(tokens, new RegExp(`--${tone}:\\s+#[0-9A-Fa-f]{6}`), tone);
  }
  const own = css.slice(css.indexOf('/* insights (0.31)'));
  // No colour of its own: tokens only. Text is ink or muted.
  assert.equal(/#[0-9A-Fa-f]{3,8}\b|rgb\(/.test(own), false);
  assert.deepEqual([...new Set([...own.matchAll(/(?<![-\w])color:var\(--([\w-]+)\)/g)].map(match => match[1]))].sort(), ['ink', 'muted']);
  // A chart wider than its card scrolls inside it; the line that opens the figures is 44px tall.
  assert.ok(css.includes('.scroll{overflow-x:auto;-webkit-overflow-scrolling:touch}'));
  assert.ok(own.includes('.ins-chart{display:flex;gap:4px;align-items:stretch;min-width:max-content}'));
  assert.ok(own.includes('.ins-fig summary{cursor:pointer;font-weight:600;padding:10px 0;line-height:24px}'));
  assert.ok(css.includes('.chips button{min-height:44px;'));
});
