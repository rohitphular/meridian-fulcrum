// Version 0.46, browser side: the pieces every screen is drawn from. One
// strip of figures, one disclosure, one badge, one card header, one bar and
// one table of records. Each draws what the server sends and nothing else,
// and escapes every word it is given.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));
const NASTY = '<img src=x onerror=1> & "q"';
const SAFE = '&lt;img src=x onerror=1&gt; &amp; &quot;q&quot;';
const css = read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css');
const SECTIONS = fs.readdirSync(path.join(ROOT, 'app/sections')).filter(name => name.endsWith('.js')).map(name => 'app/sections/' + name).concat(['app/core/attention.js']);

test('the strip: a label, a figure and at most one note for each; the first leads', async () => {
  const { statStrip } = await load('_shared/components.js');
  const html = statStrip([{ label: 'Owed', text: '£7,522' }, { label: 'Monthly', text: '£215', note: '7% of expected income', tone: 'neg' }], { className: 'x' });
  assert.equal(html, '<dl class="strip x"><div class="strip-i lead"><div><dt>Owed</dt><dd><b>£7,522</b></dd></div></div>'
    + '<div class="strip-i"><div><dt>Monthly</dt><dd><b class="neg">£215</b><small>7% of expected income</small></dd></div></div></dl>');
  // One note, never two: of a list, the first that says something.
  assert.equal(statStrip([{ label: 'A', text: '1', note: ['', 'one', 'two'] }]).split('<small>').length - 1, 1);
  assert.equal(statStrip([{ label: 'A', text: '1', note: '' }]).includes('<small>'), false);
  // A figure the server has not sent yet draws its label only.
  assert.equal(statStrip([{ label: 'A' }]), '<dl class="strip"><div class="strip-i lead"><div><dt>A</dt><dd></dd></div></div></dl>');
  for (const none of [[], null, undefined, 'x']) assert.equal(statStrip(none), '');
  assert.equal(statStrip([{ label: NASTY, text: NASTY, note: NASTY, tone: NASTY }]).includes('<img'), false);
});

// (Home's four figures stand beside their months since 0.56: a card of its own, tilesCard in home.js.)
test('every screen with summary figures draws them with the one strip, and none keeps tiles of its own', () => {
  for (const [file, call] of [['debts', "statStrip(d.figures, { className: 'debt-figures' })"], ['recurring', "statStrip(d.figures, { className: 'rec-figures' })"],
    ['goals', "statStrip(d.figures, { className: 'goal-strip' })"], ['budget', "statStrip(d.figures, { className: 'bud-figures' })"], ['accounts', "{ className: 'acc-strip' })"], ['insights', "className: 'ins-strip' })"]]) {
    assert.ok(read(`app/sections/${file}.js`).includes(call), file);
  }
  for (const file of SECTIONS) assert.equal(/class="stat"|class="grid home-tiles"|class="eyebrow">\$\{esc\((tile|figure)\./.test(read(file)), false, file);
});

test('the disclosure: the server\u2019s label over its sentences, shut until asked for; nothing to say draws nothing', async () => {
  const { disclosure } = await load('_shared/components.js');
  assert.equal(disclosure({ label: 'How this is worked out', lines: ['One.', '', 'Two.'] }, { id: 'how' }),
    '<details class="how" id="how"><summary>How this is worked out</summary><div class="how-b"><p>One.</p><p>Two.</p></div></details>');
  assert.equal(disclosure({ label: 'L', lines: ['x'] }).includes(' open'), false);
  for (const none of [null, undefined, 'x', {}, { label: 'L' }, { label: 'L', lines: [] }, { label: 'L', lines: ['', 3, null] }, { lines: ['x'] }, { label: '', lines: ['x'] }]) assert.equal(disclosure(none), '');
  assert.equal(disclosure({ label: NASTY, lines: [NASTY] }), `<details class="how"><summary>${SAFE}</summary><div class="how-b"><p>${SAFE}</p></div></details>`);
  // The label is the server's: no screen writes it.
  for (const file of SECTIONS) assert.equal(/How this is worked out|About this/.test(read(file)), false, file);
  // It looks the same wherever it stands: one rule each.
  for (const rule of ['\n.how{', '.how summary{', '.how-b{']) assert.equal(css.split(rule).length - 1, 1, rule);
});

test('the badge: one shape, five tones; a tone the set does not have is neutral, and an old tone word reads as one of the five', async () => {
  const { badge, badges, BADGE_TONES } = await load('_shared/components.js');
  assert.deepEqual(BADGE_TONES, ['neutral', 'positive', 'warning', 'danger', 'info']);
  for (const tone of BADGE_TONES) assert.equal(badge('Due', tone), `<span class="badge b-${tone}">Due</span>`);
  assert.equal(badge('Plain'), '<span class="badge b-neutral">Plain</span>');
  for (const odd of ['', 'purple', '"><x', null, undefined, 3]) assert.equal(badge('x', odd), '<span class="badge b-neutral">x</span>');
  assert.deepEqual(['ok', 'done', 'income', 'warn', 'neg', 'transfer'].map(tone => badge('x', tone).match(/b-(\w+)/)[1]), ['positive', 'positive', 'positive', 'warning', 'danger', 'info']);
  for (const none of ['', null, undefined, 3]) assert.equal(badge(none, 'info'), '');
  assert.equal(badge(NASTY, 'info'), `<span class="badge b-info">${SAFE}</span>`);
  assert.equal(badges([{ label: 'A', tone: 'info' }, null, { label: 'B' }, { label: '' }]), '<span class="badge b-info">A</span><span class="badge b-neutral">B</span>');
  for (const none of [null, undefined, 'x', {}]) assert.equal(badges(none), '');
  // One size and one radius: the shape is written once, and a tone only colours it.
  assert.equal(css.split('\n.badge{').length - 1, 1);
  const shape = css.split('\n.badge{')[1].split('}')[0];
  assert.match(shape, /font:600 var\(--text-2xs\)\/1\.5 var\(--grotesk\);padding:1px 8px;border-radius:99px/);
  for (const tone of BADGE_TONES.slice(1)) assert.equal(/font|padding|radius/.test(css.split(`.badge.b-${tone}{`)[1].split('}')[0]), false, tone);
  assert.equal(/\.badge\.(income|spending|transfer|warn|done|ok|rate)\{/.test(css), false);
  // No screen writes a badge by hand.
  for (const file of SECTIONS) assert.equal(/class="badge/.test(read(file)), false, file);
});

test('the card header: the title at the left, one meta or one action at the right', async () => {
  const { cardHead, card } = await load('_shared/components.js');
  assert.equal(cardHead('Cash & Bank'), '<div class="card-h"><h2>Cash &amp; Bank</h2></div>');
  assert.equal(cardHead('Ends', { meta: 'to Sep 2029' }), '<div class="card-h"><h2>Ends</h2><span class="card-m">to Sep 2029</span></div>');
  assert.equal(cardHead('Goals', { actionHtml: '<button>All</button>' }), '<div class="card-h"><h2>Goals</h2><button>All</button></div>');
  assert.match(cardHead('Bank', { iconName: 'wallet', level: 3, id: 'bank' }), /^<div class="card-h"><svg class="ic"[\s\S]*?<\/svg><h3 id="bank">Bank<\/h3><\/div>$/);
  assert.equal(cardHead(NASTY, { meta: NASTY }), `<div class="card-h"><h2>${SAFE}</h2><span class="card-m">${SAFE}</span></div>`);
  // A plain card's title is the same header.
  assert.equal(card('Connection', '<p>x</p>'), '<div class="card"><div class="card-h"><h2>Connection</h2></div><p>x</p></div>');
  assert.equal(card('', '<p>x</p>'), '<div class="card"><p>x</p></div>');
  for (const rule of ['.card-h{', '.card-m{']) assert.equal(css.split(rule).length - 1, 1, rule);
  // No screen writes a card's title by hand (a form's title is the form's own).
  for (const file of SECTIONS) {
    const source = read(file);
    assert.equal(/class="card[^"]*"[^>]*><h2>|class="hg-head"|<div class="head">/.test(source), false, file);
  }
});

test('the bar: as wide as the server says, in its tone, named for a screen reader, with a line across it where the server puts one', async () => {
  const { progressBar } = await load('_shared/components.js');
  assert.equal(progressBar({ percent: '72.00', tone: '', label: 'Share spent', mark: '63.33' }), '<div class="bar" role="img" aria-label="Share spent"><i style="width:72.00%"></i><u style="left:63.33%"></u></div>');
  for (const tone of ['over', 'warn', 'share']) assert.ok(progressBar({ percent: '5', tone }).includes(`<i class="${tone}" style="width:5%">`), tone);
  for (const tone of ['', 'ok', '"><x', undefined]) assert.ok(progressBar({ percent: '5', tone }).includes('<i style="width:5%">'));
  assert.equal(progressBar({ percent: '5' }), '<div class="bar" aria-hidden="true"><i style="width:5%"></i></div>');
  for (const none of [null, undefined, 'x', 3]) assert.equal(progressBar(none), '');
  assert.equal(progressBar({ percent: NASTY, label: NASTY, mark: NASTY }).includes('<img'), false);
  for (const rule of ['.bar i{', '.bar i.over{', '.bar i.warn{', '.bar i.share{', '.bar u{']) assert.ok(css.includes(rule), rule);
});

const COLUMNS = [{ key: 'date', label: 'Date', kind: 'lead' }, { key: 'name', label: 'Name', sort: true }, { key: 'type', label: 'Type', sort: true }, { key: 'used', label: 'Used', numeric: true, sort: true },
  { key: 'total', label: 'Total', numeric: true, sort: true }, { key: 'actions', label: 'Actions', kind: 'actions' }];

test('the table of records: the server\u2019s columns in its order, its cells by key, a badge where a cell has a tone', async () => {
  const { listColumns, columnParts, recordHead, recordCells } = await load('_shared/records.js');
  assert.deepEqual(listColumns({ columns: COLUMNS }), COLUMNS);
  for (const none of [null, undefined, {}, { columns: 'x' }, { columns: [{ key: 'a' }] }, { columns: [null] }]) assert.deepEqual(listColumns(none), []);
  const parts = columnParts(COLUMNS);
  assert.deepEqual([parts.lead.key, parts.actions.key, parts.main.map(c => c.key), parts.between.map(c => c.key)], ['date', 'actions', ['name', 'type', 'used', 'total'], ['type', 'used']]);
  // Plain headings are words for the eye only; a heading that sorts is a button, so the row is not hidden from a screen reader.
  const plain = recordHead({ columns: COLUMNS.map(({ sort, ...column }) => column) });
  assert.equal(plain, '<div class="rt-head has-lead" aria-hidden="true"><span class="rt-head-l">Date</span><span class="rt-head-b"><span>Name</span><span>Type</span><span class="n">Used</span></span>'
    + '<span class="rt-head-a"><span class="n">Total</span></span><span class="rt-head-x"><span class="vh">Actions</span></span></div>');
  const sorted = recordHead({ columns: COLUMNS }, { sort: { key: 'used', dir: 'up' } });
  assert.equal(sorted.includes('aria-hidden="true"><span'), false);
  assert.ok(sorted.includes('<button type="button" class="rt-sort" data-sort="name" aria-pressed="false">Name<i class="rt-arrow" aria-hidden="true"></i></button>'));
  assert.ok(sorted.includes('<span class="n"><button type="button" class="rt-sort" data-sort="used" aria-pressed="true">Used<i class="rt-arrow up" aria-hidden="true"></i></button></span>'));
  assert.ok(recordHead({ columns: COLUMNS }, { tick: true }).startsWith('<div class="rt-head pick has-lead">'));
  // Fewer than a first and a last column: no header, and a row is its title and line.
  for (const few of [{}, { columns: [] }, { columns: [COLUMNS[1]] }, { columns: [COLUMNS[0], COLUMNS[1], COLUMNS[5]] }]) { assert.equal(recordHead(few), ''); assert.equal(recordCells({ cells: { detail: 'x' } }, listColumns(few)), ''); }
  const row = { cells: { detail: 'Supermarket', type: { text: 'Retired', tone: 'neutral' }, used: '12', total: 'never drawn here' } };
  assert.equal(recordCells(row, COLUMNS), '<div class="m rt-d">Supermarket</div><div class="rt-c"><span class="badge b-neutral">Retired</span></div><div class="rt-c n">12</div>');
  assert.equal(recordCells({ cells: {} }, COLUMNS, 'span'), '<span class="m rt-d"></span><span class="rt-c"></span><span class="rt-c n"></span>');
  assert.equal(recordCells({}, COLUMNS), '');
  assert.equal(recordCells({ cells: { detail: NASTY, type: NASTY, used: { text: NASTY, tone: 'info' } } }, COLUMNS).includes('<img'), false);
  assert.equal(recordHead({ columns: [{ key: 'a', label: NASTY, sort: true }, { key: NASTY, label: NASTY, sort: true }, { key: 'x', label: NASTY, kind: 'actions' }] }).includes('<img'), false);
});

test('sorting: by the server\u2019s own sort values, ties in the order sent, a row with nothing to sort by last either way', async () => {
  const { sortRecords, nextSort } = await load('_shared/records.js');
  const rows = [{ id: 'a', sort: { used: 2, name: 'tesco' } }, { id: 'b', sort: { used: 10, name: 'Aldi' } }, { id: 'c', sort: { used: null, name: 'boots' } }, { id: 'd', sort: { used: 2, name: 'Zara' } }, { id: 'e' }];
  const ids = sort => sortRecords(rows, sort).map(row => row.id).join('');
  assert.equal(ids(null), 'abcde');
  assert.equal(ids({ key: 'used', dir: 'down' }), 'badce');
  assert.equal(ids({ key: 'used', dir: 'up' }), 'adbce');
  assert.equal(ids({ key: 'name', dir: 'up' }), 'bcade');
  assert.equal(ids({ key: 'name', dir: 'down' }), 'dacbe');
  assert.equal(ids({ key: 'nothing', dir: 'up' }), 'abcde');
  assert.equal(rows.map(row => row.id).join(''), 'abcde', 'the list it was given is left as it was');
  // A first press: largest first for figures, A to Z for words; a second press turns it round.
  assert.deepEqual([nextSort(COLUMNS, null, 'used'), nextSort(COLUMNS, null, 'name'), nextSort(COLUMNS, { key: 'used', dir: 'down' }, 'used'), nextSort(COLUMNS, { key: 'used', dir: 'up' }, 'used'), nextSort(COLUMNS, { key: 'used', dir: 'up' }, 'name')],
    [{ key: 'used', dir: 'down' }, { key: 'name', dir: 'up' }, { key: 'used', dir: 'up' }, { key: 'used', dir: 'down' }, { key: 'name', dir: 'up' }]);
});

test('one density and one table in the stylesheet: two row heights as tokens, headings out of sight below 1280px, each list only its own columns', () => {
  const system = read('app/style/ledger-system.css');
  assert.match(system, /--row-h:64px;[^}]*--row-pad:11px;[^}]*--row-h-compact:44px;[^}]*--row-pad-compact:6px/);
  assert.ok(system.includes('\n.row{min-height:var(--row-h);padding:var(--row-pad) 2px}\n.row.compact,.compact>.row{min-height:var(--row-h-compact);padding:var(--row-pad-compact) 2px}\n'));
  assert.ok(system.includes('\n.rt-head,.rt-d,.rt-c{display:none}\n'));
  assert.equal(system.split('@media(min-width:1280px){\n  .rt{').length - 1, 1);
  for (const list of ['payees', 'recurring', 'budget']) {
    assert.match(system, new RegExp(`\\.rt\\.rt-${list}\\{--rt-grid:`), list);
    assert.ok(read(`app/sections/${list === 'recurring' ? 'recurring-list' : list}.js`).includes(`rt rt-${list}`), list);
  }
  // The Transactions list is the same table, with the widths it had.
  assert.ok(read('app/sections/transactions.js').includes("classList.toggle('rt', columns !== '')"));
  assert.equal(/tx-columns|tx-cols|\.tx-c\b|\.tx-d\b/.test(css), false);
  // The sheet is linked after the two it builds on and is kept for offline use.
  const index = read('app/index.html');
  assert.ok(index.indexOf('style/ledger-additions.css') < index.indexOf('style/ledger-system.css'));
  assert.ok(index.includes("'../_shared/records.js'"));
});

test('the one action rule: a row that opens says so with the three dots, and only Confirm stands beside a row without a tap', () => {
  for (const file of ['payees', 'recurring-list', 'accounts', 'goals', 'categories']) assert.ok(read(`app/sections/${file}.js`).includes('<span class="more">${icon(\'more\')}</span>'), file);
  const recurring = read('app/sections/recurring-list.js');
  assert.ok(recurring.includes("const all = menu ? occurrenceActs(row) + show +") && recurring.includes('due = row.confirm !== null;') && recurring.includes('(!due ? \'\' : `<div class="row-acts due">${button(row.confirm.label,'));
  assert.match(css, /\.row>\.more\{/);
});

test('Insights: the period is a dropdown beside the first, and how the keyboard moves in a chart is said to a screen reader only', () => {
  const source = read('app/sections/insights.js');
  assert.ok(source.includes("picker('insSpan', lists.span_label, lists.spans, chosenSpan, { className: 'pick-s' })"));   // the toolbar's own dropdown (0.55)
  assert.equal(/ins-spans|aria-pressed="\$\{span\.value/.test(source), false);
  assert.ok(source.includes("if (e.target.id === 'insSpan' && e.target.value !== _spanNow()) _choose({ span: e.target.value }, '#insSpan');"));
  assert.ok(source.includes('<p class="vh" id="insKeys">${esc(words.keys_hint)}</p>') && source.includes("host.querySelector('svg')?.setAttribute('aria-describedby', 'insKeys');"));
  assert.equal(source.includes('ins-keys'), false);
  const sheet = read('app/style/ledger-insights.css');
  assert.ok(sheet.includes('.tools.ins-tools{justify-content:flex-start}'));
  assert.equal(/ins-spans|ins-keys/.test(sheet), false);
  assert.match(css, /\.vh\{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset\(50%\)\}/);
});

test('Settings says the authenticator code is off in plain ink, in the server\u2019s word, with nothing that asks for it to be turned on', () => {
  // Since 0.53 the row is the server's whole (view_settings' card_words.about.rows), among the technical details of About: the page has no word for it.
  const source = read('app/sections/settings-cards.js');
  assert.equal(/Authenticator|Not enforced|totp_enabled|Required at sign-in/.test(source), false);
  const line = source.split('\n').find(text => text.includes('w.rows'));
  assert.ok(line.includes('.map(row => [row.label, esc(row.text)])'));
  assert.equal(/neg|warn|hint|button|link/.test(line), false);
  const words = read('api/settings-sections.gs');
  assert.ok(words.includes("{ label: 'Authenticator code', text: versions_().totp ? 'Required at sign-in' : 'Off' },"));
});
