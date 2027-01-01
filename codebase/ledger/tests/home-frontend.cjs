// Task 11, browser side: Home draws what view_home sends and works nothing
// out. It is the first section, a month screen, and is loaded again after
// every change and every change of month.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));

// A seeded server with a bank account, a card and a loan, and a small month.
function server({ empty = false } = {}) {
  const clock = { now: Date.parse('2026-12-21T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  runtime.post({ action: 'seed_lookups' });
  const add = fields => runtime.post({ action: 'create_account', institution: '', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields }).data.id;
  const ids = { bank: add({ name: 'Example Bank', subtype_key: 'current', opening_balance: '1000' }), card: add({ name: 'Barclaycard', subtype_key: 'credit-card', opening_balance: '-683' }),
    loan: add({ name: 'Lendable', subtype_key: 'personal-loan', opening_balance: '-1594' }) };
  const post = body => { clock.now += 1000; const response = runtime.post({ action: 'create_transaction', occurred_at: '2026-12-10T12:00', ...body }); assert.equal(response.ok, true, JSON.stringify(response)); };
  if (!empty) {
    post({ subcategory_key: 'monthly-pay', to_account_id: ids.bank, to_amount: '2000' });
    post({ subcategory_key: 'rent', from_account_id: ids.bank, from_amount: '900' });
    post({ subcategory_key: 'takeaway-delivery', from_account_id: ids.bank, from_amount: '100', description: '<b>x</b>' });
    // To the loan: a repayment to a card is not Debt repaid since version 0.24 (count-once-frontend.cjs).
    post({ subcategory_key: 'debt-repayment', from_account_id: ids.bank, from_amount: '250', to_account_id: ids.loan, to_amount: '250' });
    post({ subcategory_key: 'borrowing', from_account_id: ids.loan, from_amount: '600', to_account_id: ids.bank, to_amount: '600' });
  }
  return { runtime, ids, post, home: () => runtime.get({ action: 'view_home', month: '2026-12' }).data };
}
const text = html => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('the api has viewHome: a GET carrying the month, or nothing for this month', async () => {
  const { LedgerAPI } = await load('app/core/api.js');
  const realFetch = globalThis.fetch;
  const seen = [];
  try {
    globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
    LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 60000).toISOString() });
    globalThis.fetch = async (url, options) => { seen.push({ url, options }); return { ok: true, json: async () => ({ ok: true, data: {} }) }; };
    const query = () => Object.fromEntries(new URL(seen.at(-1).url).searchParams);
    await LedgerAPI.viewHome('2026-11');
    assert.deepEqual([seen.at(-1).options.method, query()], ['GET', { action: 'view_home', month: '2026-11', token: 'tok' }]);
    await LedgerAPI.viewHome('');
    assert.deepEqual(query(), { action: 'view_home', token: 'tok' });
  } finally {
    globalThis.fetch = realFetch;
    LedgerAPI.setSession(null);
  }
});

test('Home is the first section and the default, a month screen, with an icon that exists; the phone dock is Home, Transactions, the shortcut to the form, Accounts and More', async () => {
  const { hasIcon } = await load('_shared/icons.js');
  const { dockLayout } = await load('_shared/utils.js');
  const { dockKeys } = await load('app/sections/forms.js');
  const { SECTIONS } = await load('app/sections/sections.js');
  assert.deepEqual(SECTIONS.map(section => section.key), ['home', 'alerts', 'transactions', 'accounts', 'budget', 'debts', 'owed', 'recurring', 'forecast', 'goals', 'insights', 'explore', 'payees', 'beneficiaries', 'projects', 'categories', 'settings']);
  const first = SECTIONS[0];
  assert.deepEqual([first.label, first.month, hasIcon(first.icon), typeof first.render], ['Home', true, true, 'function']);
  assert.deepEqual(dockLayout(dockKeys(SECTIONS.map(section => section.key))), { main: ['home', 'transactions', 'add', 'accounts'], rest: ['alerts', 'budget', 'debts', 'owed', 'recurring', 'forecast', 'goals', 'insights', 'explore', 'payees', 'beneficiaries', 'projects', 'categories', 'settings'], raised: true });
  // With nothing remembered, or a section that no longer exists, the app opens on the first one.
  assert.ok(read('app/core/nav.js').includes('const asked = _byKey(key) ?? SECTIONS[0];'));
});

test('Safe to spend is the first card, in the server’s words; none from a server that sends none or on another month (0.90)', async () => {
  const { homePage, safeCard } = await load('app/sections/home.js');
  const { runtime, home } = server(), safe = home().safe;
  const html = homePage({ status: 'ok', data: home(), message: '' });
  assert.ok(html.indexOf('home-safe') > 0 && html.indexOf('home-safe') < html.indexOf('home-top'));
  assert.ok(text(safeCard(safe)).startsWith(`Safe to spend ${safe.text} ${safe.line} In Example Bank`), text(safeCard(safe)));
  assert.ok(safeCard(safe).includes('data-go="recurring">Open Recurring'), 'no pay is set up: where to add it');
  assert.equal(safeCard(null) + safeCard(undefined) + safeCard({ text: 1 }), '');
  assert.ok(!homePage({ status: 'ok', data: runtime.get({ action: 'view_home', month: '2026-11' }).data, message: '' }).includes('home-safe'));
  assert.ok(safeCard({ ...safe, title: '<b>', line: '<i>', note: '<u>' }).includes('&lt;b&gt;'));
});

test('debt progress stands beside Safe to spend, in the server\u2019s words; none without a debt or from an older server (0.92)', async () => {
  const { homePage, debtCard } = await load('app/sections/home.js');
  const { home } = server(), debt = home().debt, html = homePage({ status: 'ok', data: home(), message: '' });
  assert.ok(html.includes('<div class="home-now"><section class="card home-safe"') && html.indexOf('home-debt') < html.indexOf('home-top'));
  assert.ok(text(debtCard(debt)).startsWith(`${debt.title} ${debt.text} ${debt.line} ${debt.bar.text}`), text(debtCard(debt)));
  assert.equal(debtCard(null) + debtCard(undefined) + debtCard({ text: 'x' }), '');
  assert.ok(debtCard({ ...debt, advice: '<b>', bar: null }).includes('&lt;b&gt;') && !debtCard({ ...debt, bar: null }).includes('class="bar"'));
});

test('the page from a real answer: the month as title, left over and net worth, the bar and legend, four tiles, the warning, and where it went', async () => {
  const { homePage, homeReadable } = await load('app/sections/home.js');
  const data = server().home();
  assert.equal(homeReadable(data), true);
  const html = homePage({ status: 'ok', data, message: '' });
  assert.ok(html.startsWith('<div class="ph"><h1>December 2026</h1></div>'));
  // Left over leads, large and teal when there is a surplus; net worth beside it in ink.
  assert.ok(html.includes('<button type="button" class="lk hero-main" data-go="insights:flow"><span class="eyebrow">Left over</span><b class="big pos">£750</b><span class="pill pos">'));
  assert.ok(html.includes('Surplus</span>'));
  assert.ok(/<button type="button" class="lk hero-side" data-go="accounts"><span class="eyebrow">Net worth<\/span><b>[^<]+<\/b><small>all accounts, today<\/small>/.test(html));
  // The bar: one segment per part the server marks, sized by the server's percentage.
  const segments = [...html.matchAll(/<i class="a-([a-z]+)" style="flex:([0-9.]+)" data-go="[^"]+"><\/i>/g)].map(m => [m[1], m[2]]);
  assert.deepEqual(segments, data.bar.parts.filter(part => part.show).map(part => [part.key, part.percent]));   // Invested is nothing: no segment
  assert.deepEqual(segments.map(s => s[1]), ['50.00', '12.50', '37.50']);
  assert.ok(html.includes(`<div class="alloc" role="img" aria-label="${data.bar.label}">`));
  assert.ok(text(html).includes('Spending 50% Debt repaid 13% Invested 0% Left over 38%'));
  // Four figures, each with its icon, the month before in words, and income in teal (0.56); this book has one month, so no columns.
  assert.equal((html.match(/<div class="card home-tiles">/g) ?? []).length, 1);
  assert.equal((html.match(/<small>First month<\/small>/g) ?? []).length, 4);
  assert.equal(html.includes('class="ht-m"'), false);
  const tiles = [...html.matchAll(/<span class="ht-l">([^<]+)<\/span><b class="([a-z]*)">([^<]+)<\/b>/g)].map(m => [m[1], m[2] ?? '', m[3]]);
  assert.deepEqual(tiles, [['Income', 'pos', '£2,000'], ['Spending', '', '£1,000'], ['Debt repaid', '', '£250'], ['Invested', '', '£0']]);
  assert.ok(html.includes('<div class="msg warn" role="status">') && html.includes('<b>£600 was borrowed this month.</b>'));
  // Where it went: the sentence, then rows with icon, name, bar, amount and share.
  assert.ok(html.includes('<div class="card-h"><h2>Where it went</h2></div><p class="sub home-split">Of £1,000 spent, <a href="#" class="in" data-go="transactions:group:essential">£900</a> was essential and <a href="#" class="in" data-go="transactions:group:discretionary">£100</a> discretionary.</p>'));
  const rows = [...html.matchAll(/<div class="row tap" role="button" tabindex="0" data-go="[^"]+"><span class="chip ([a-z]*)">[\s\S]*?<div class="t">([^<]+?)(?: <span class="badge b-info">transfer<\/span>)?<\/div><div class="bar"><i class="b-([a-z]+)" style="width:([0-9.]+)%"><\/i><\/div><\/div><div class="amt">([^<]+)<small>([^<]+)<\/small><\/div><\/div>/g)].map(m => m.slice(1));
  assert.deepEqual(rows, [['spending', 'Housing', 'spending', '100.00', '£900', '45% of income'], ['transfer', 'Debt repaid', 'transfer', '27.78', '£250', '13% of income'], ['spending', 'Food', 'spending', '11.11', '£100', '5% of income']]);
  assert.equal((html.match(/badge b-info/g) ?? []).length, 1);
});

test('a short month is red with its pill; an empty month shows zeros, the invitation and a way to add, never an empty card', async () => {
  const { homePage, homeReadable } = await load('app/sections/home.js');
  const short = server({ empty: true });
  short.post({ subcategory_key: 'groceries', from_account_id: short.ids.bank, from_amount: '40' });
  let html = homePage({ status: 'ok', data: short.home(), message: '' });
  assert.ok(html.includes('<b class="big neg">−£40</b><span class="pill neg">') && html.includes('Short this month</span>'));
  assert.equal(html.includes('of income'), false);
  assert.equal(/NaN|Infinity|undefined/.test(html), false);
  assert.equal(html.includes('msg warn'), false);

  const data = server({ empty: true }).home();
  assert.equal(homeReadable(data), true);
  html = homePage({ status: 'ok', data, message: '' });
  assert.ok(html.includes('<b class="big ">£0</b>') && !html.includes('class="pill'));
  assert.equal((html.match(/<div class="ht k-/g) ?? []).length, 4);
  assert.equal((html.match(/>£0</g) ?? []).length, 5);   // left over and the four tiles; net worth is what the accounts hold
  assert.ok(html.includes('<p class="mut home-none">Nothing recorded in December 2026 yet. Add the first transaction to see where the money goes.</p>'));
  // (The button names the screen it opens, as the server says: 0.52.)
  assert.ok(/<button type="button" id="homeAdd" class="primary" data-go="add">[\s\S]*?New transaction<\/button>/.test(html));
  assert.equal(/class="alloc"|class="legend"|Where it went|undefined/.test(html), false);
});

test('loading, a failure with Try again, a note, and an answer the app cannot read', async () => {
  const { homePage, homeReadable } = await load('app/sections/home.js');
  assert.ok(homePage({ status: 'loading', data: null, message: '' }).includes('role="status">Loading the month…'));
  const failed = homePage({ status: 'failed', data: null, message: 'Something <went> wrong.' });
  assert.ok(failed.includes('Something &lt;went&gt; wrong.') && failed.includes('id="homeRetry"'));
  const data = server().home();
  data.note = 'No rate for <INR>.';
  assert.ok(homePage({ status: 'ok', data, message: '' }).includes('<div class="msg warn" role="status">') && homePage({ status: 'ok', data, message: '' }).includes('No rate for &lt;INR&gt;.'));
  for (const broken of [null, {}, { ...data, tiles: null }, { ...data, where: { rows: [] } }, { ...data, left_over: null }, { ...data, bar: {} }]) assert.equal(homeReadable(broken), false);
});

test('every value from the server is escaped, and the section holds no words, lists or sums of its own', () => {
  const source = read('app/sections/home.js');
  // Each ${…} that carries a server field goes through esc(), or only chooses between two pieces of markup.
  for (const field of ['left.label', 'left.text', 'left.tone', 'left.status_text', 'worth.label', 'worth.text', 'worth.note', 'bar.label', 'bar.empty_text',
    'part.key', 'part.percent', 'part.label', 'part.text', 'd.borrowed.title', 'd.borrowed.detail', 'where.title', 'piece.text',
    'row.label', 'row.tone', 'row.bar', 'row.text', 'row.share_text']) {
    const uses = [...source.matchAll(new RegExp('\\$\\{([^}]*\\b' + field.replace(/\./g, '\\.') + '\\b[^}]*)\\}', 'g'))];
    assert.ok(uses.length > 0, field);
    for (const match of uses) assert.ok(match[1].includes('esc(') || /^(chip|cardHead|badge)\(/.test(match[1]) || /===|\?/.test(match[1]), `${field}: ${match[0]}`);   // chip(), cardHead() and badge() escape what they are given
  }
  // The shared pieces escape what they are given.
  assert.ok(source.includes('pageHead(d.title)') && source.includes("warning(d.note, d.note_link)") && source.includes('button(bar.add_label,'));
  assert.ok(source.includes('chip(row.icon, row.tone)') && source.includes('icon(left.status_icon)'));
  // The words on the screen are the server's.
  const code = source.replace(/^\s*\/\/.*$/gm, '');
  for (const word of ['Left over', 'Net worth', 'Surplus', 'Short', 'Income', 'Spending', 'Debt repaid', 'Invested', 'was borrowed', 'Where it went', 'essential', 'of income', 'Nothing recorded', 'Add transaction', 'New transaction', 'transfer', 'GBP', '£'])
    assert.equal(code.includes(word), false, word);
  // No arithmetic, formatting, sorting or comparing of amounts.
  assert.equal(/toFixed|toLocaleString|parseFloat|parseInt|Number\(|Intl\.|Math\.|\.sort\(|\.reduce\(|\.filter\(| [<>]=? |[^=!]==[^=]| [*\/] /.test(code), false);
  assert.equal(/fetch\(|getElementById|loadAll/.test(source), false);
  // innerHTML first, events after; one listener on the root.
  assert.ok(/mount\.innerHTML = `<div id="homeRoot">\$\{homePage\(state\.home, shownAttention\(\)\)\}<\/div>`;\s*_attachEvents\(\);/.test(source));
  assert.ok(source.includes("LedgerAPI.viewHome(state.month ?? '')"));
  assert.ok(source.includes('if (ticket !== _ticket) return;'));
  assert.ok(source.includes("new CustomEvent('lg:open', { detail: { section: b.dataset.go || 'add' } })"));
});

test('Home is asked for again after every change and every change of month', () => {
  const main = read('app/main.js');
  for (const event of ['lg:reload', 'lg:month']) {
    const body = main.split(`addEventListener('${event}'`)[1].split('});')[0];
    assert.ok(body.includes("state.home = { status: 'idle', data: null, message: '' };"), event);
  }
  assert.ok(read('app/core/state.js').includes("home: { status: 'idle', data: null, message: '' },"));
  assert.ok(read('app/sections/home.js').includes("if (state.home.status === 'idle') _load();"));
});

test('the styles Home uses exist, in the app\'s own colours', () => {
  const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css') + read('app/style/ledger-pages.css'));
  for (const rule of ['.hero{', '.hero-top{', '.big{', '.pill{', '.pill.neg{', '.alloc{', '.a-spending{', '.a-debt{', '.a-invest{', '.a-left{', '.legend{', '.home-tiles{', '.ht-m{', '.bar i.b-transfer{', '.home-none{', '.home-split{', '.home-where .amt{'])
    assert.ok(css.includes(rule), rule);
  const home = css.split('/* home:')[1];
  assert.equal(/#[0-9a-fA-F]{3,6}\b|rgb\(/.test(home), false);
});
