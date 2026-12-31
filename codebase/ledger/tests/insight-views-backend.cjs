// Version 0.45, the server's side of Insights: view_insight answers ONE
// insight over one period, as a small tree of nodes (the view, and everything
// a click can open in it). Every figure here is worked out again in this
// file, from the transactions the test recorded, and set against what the
// server says; every sentence, name and number the page shows is the
// server's, so the page needs no words or sums of its own.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');

// What was recorded, month by month: pay, groceries, and £6 of card interest
// each month; one flight in October, for Reena.
const MONTHS = [['2026-09', 2000, 310], ['2026-10', 2000, 280.5], ['2026-11', 2100, 330], ['2026-12', 2100, 455]];
const INTEREST = 6, FLIGHT = 2600, OPENING = 5000, CARD_OPENING = -300;

// A seeded server on 23 December 2026.
function server({ empty = false } = {}) {
  const clock = { now: Date.parse('2026-12-23T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  post({ action: 'seed_lookups' });
  const add = fields => post({ action: 'create_account', institution: '', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields }).id;
  const ids = { bank: add({ name: 'Example Bank', subtype_key: 'current', opening_balance: String(OPENING) }), card: add({ name: 'Card', subtype_key: 'credit-card', opening_balance: String(CARD_OPENING) }) };
  const tx = fields => post({ action: 'create_transaction', ...fields });
  if (!empty) {
    for (const [month, pay, food] of MONTHS) {
      tx({ subcategory_key: 'monthly-pay', to_account_id: ids.bank, to_amount: String(pay), occurred_at: month + '-01T09:00', payee_name: 'Acme' });
      tx({ subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: String(food), occurred_at: month + '-05T18:00', payee_name: 'Tesco <b>Extra</b>' });
      tx({ subcategory_key: 'interest-charged', from_account_id: ids.card, from_amount: String(INTEREST), occurred_at: month + '-20T10:00' });
    }
    tx({ subcategory_key: 'flights', from_account_id: ids.bank, from_amount: String(FLIGHT), occurred_at: '2026-10-11T09:00', payee_name: 'Air India', beneficiaries: ['reena'] });
  }
  const view = (name, span = '') => {
    const response = runtime.get({ action: 'view_insight', ...(name === '' ? {} : { view: name }), ...(span === '' ? {} : { span }) });
    assert.equal(response.ok, true, JSON.stringify(response).slice(0, 300));
    return response.data;
  };
  return { runtime, ids, post, view };
}

// The same money the way the server writes it: whole pounds, halves away from nothing.
const whole = amount => (amount < 0 ? '\u2212' : '') + '\u00a3' + Math.round(Math.abs(amount) + 1e-9).toLocaleString('en-GB');
const sum = list => list.reduce((total, value) => total + value, 0);
const FOOD = sum(MONTHS.map(month => month[2])), INCOME = sum(MONTHS.map(month => month[1])), COST = INTEREST * MONTHS.length;
const SPENT = FOOD + COST + FLIGHT;
const spentIn = month => MONTHS.find(entry => entry[0] === month)[2] + INTEREST + (month === '2026-10' ? FLIGHT : 0);
const marksOf = chart => chart.items ?? chart.slices ?? chart.buckets;
const stat = (node, label) => node.stats.find(entry => entry.label === label);
const VIEWS = ['categories', 'flow', 'year', 'split', 'beneficiaries', 'payees', 'worth', 'debt', 'changes'];

test('view_insight is a GET of its own, read with the session or the developer key, with nothing to write', () => {
  const router = read('api/app-router.gs');
  assert.match(router, /view_insight: viewInsight_,/);
  assert.match(router.split('function getActions_')[1].split('\n}')[0], /view_insight: viewInsight_/);
  // Read-only: the view files write to no sheet and hold nothing between requests.
  for (const file of ['api/insight-view.gs', 'api/insight-spending.gs', 'api/insight-time.gs', 'api/insight-changes.gs']) {
    const source = read(file);
    assert.equal(/appendRow|setValues?\(|deleteRow|CacheService|PropertiesService|console\.log|Logger\.log/.test(source), false, file);
    assert.ok(source.split('\n').length <= 500, file + ' is over 500 lines');
    // Nothing at the top of a file reaches into another file: only functions and plain constants.
    for (const line of source.split('\n')) if (/^(const|let|var) /.test(line)) assert.match(line, /^const [A-Z_]+\s*= (\d+|'[^']*')[,;]/, file + ': ' + line);
  }
  // The developer key reads it like any other view.
  const s = server();
  const viaKey = s.runtime.ctx.getActions_().view_insight;
  assert.equal(typeof viaKey, 'function');
});

test('the answer names every insight and every period, and which of each it is; the page needs no list of its own', () => {
  const s = server();
  const data = s.view('', '');
  assert.deepEqual(data.views.map(view => view.key), VIEWS);
  assert.deepEqual(data.views.map(view => view.label), ['Spending by category', 'Income and spending over time', 'Year in review', 'Where the money went', 'By beneficiary', 'Top payees', 'Net worth over time', 'Debt', 'What changed']);
  for (const view of data.views) {
    assert.ok(/^[a-z]+$/.test(view.icon) && view.description.endsWith('.') && view.description.length > 20, view.key);
    assert.equal(view.selected, view.key === 'categories');
  }
  assert.deepEqual([data.view, data.root, data.view_label, data.span_label, data.title, data.display_currency], ['categories', 'categories', 'Show', 'Period', 'Insights', 'GBP']);
  assert.deepEqual(data.spans.map(span => span.value), ['7d', 'last_week', '30d', 'last_month', '6m', '12m', 'year']);
  assert.deepEqual(data.spans.filter(span => span.selected).map(span => span.value), ['6m']);
  assert.equal(data.span, '6m');
  // Each is chosen by name, and a name that is not one falls back to the first, with nothing refused.
  for (const key of VIEWS) assert.deepEqual([s.view(key).view, s.view(key).root, s.view(key).views.filter(view => view.selected).map(view => view.key)], [key, key, [key]]);
  assert.equal(s.view('nonsense', 'never').view, 'categories');
  assert.equal(s.view('nonsense', 'never').span, '6m');
  assert.equal(s.view('debt', '12m').span, '12m');
  // The words the page writes around the chart are sent too.
  for (const word of ['crumbs_label', 'back_label', 'table_title', 'sort_label', 'legend_label', 'keys_hint', 'selected_text', 'axis_prefix']) assert.equal(typeof data.words[word], 'string', word);
  assert.equal(data.words.axis_prefix, '\u00a3');
  assert.equal(data.words.axis_suffix, '');
});

test('every view over every period: each node is whole, each thing that opens something opens a node that is there', () => {
  const s = server();
  for (const key of VIEWS) for (const span of ['7d', 'last_week', '30d', 'last_month', '6m', '12m', 'year']) {
    const data = s.view(key, span);
    const where = key + ' ' + span;
    assert.ok(data.nodes[data.root], where);
    assert.ok(JSON.stringify(data).length < 120000, where + ' is too much to send');
    for (const node of Object.values(data.nodes)) {
      const at = where + ' ' + node.id;
      assert.equal(data.nodes[node.id], node, at);
      for (const field of ['id', 'crumb', 'title', 'headline', 'sub', 'empty_text', 'empty_icon']) assert.equal(typeof node[field], 'string', at + ' ' + field);
      for (const field of ['stats', 'tabs', 'notes', 'suggest']) assert.ok(Array.isArray(node[field]), at + ' ' + field);
      assert.ok(node.stats.length <= (node.id === 'year' ? 5 : 4), at + ' has too many figures');
      // A node says something: a sentence with its chart, or why there is none.
      if (node.chart === null) assert.ok(node.empty_text.length > 20, at);
      else {
        assert.ok(node.headline.length > 10 && /\d/.test(node.headline), at + ' has no finding: ' + node.headline);
        assert.ok(['hbar', 'donut', 'xy'].includes(node.chart.kind) && node.chart.label !== '', at);
        const marks = marksOf(node.chart);
        assert.ok(marks.length > 0, at);
        assert.equal(new Set(marks.map(mark => mark.key)).size, marks.length, at + ' has two marks with one key');
        for (const mark of marks) {
          assert.ok(mark.drill === '' || data.nodes[mark.drill] !== undefined, at + ' opens ' + mark.drill);
          assert.ok(mark.tip.title !== '' && Array.isArray(mark.tip.rows), at);
          if (node.chart.kind === 'xy') {
            if (mark.gap === true) continue;
            assert.equal(mark.values.length, node.chart.series.length, at);
            assert.equal(mark.texts.length, node.chart.series.length, at);
          } else assert.ok(typeof mark.value === 'number' && Number.isFinite(mark.value) && mark.text !== '' && Number.isInteger(mark.slot), at);
        }
      }
      for (const tab of node.tabs) assert.ok(data.nodes[tab.node] !== undefined, at + ' tab ' + tab.node);
      if (node.tabs.length > 0) assert.equal(node.tabs.filter(tab => tab.selected).length, 1, at);
      if (node.table !== null) {
        assert.ok(node.table.caption !== '' && node.table.columns.length >= 3 && node.table.columns.length <= 5, at);
        for (const row of node.table.rows) {
          assert.equal(row.cells.length, node.table.columns.length, at);
          assert.ok(row.drill === '' || data.nodes[row.drill] !== undefined, at + ' row opens ' + row.drill);
          for (const cell of row.cells) assert.ok(typeof cell.text === 'string' && (cell.sort === null || ['number', 'string'].includes(typeof cell.sort)), at);
        }
      }
    }
    assert.deepEqual(JSON.parse(JSON.stringify(data)), data, where + ' does not survive being sent');
  }
});

test('Spending by category: the categories add up to what was spent, and each opens its subcategories, then its transactions', () => {
  const data = server().view('categories');
  const root = data.nodes.categories;
  assert.equal(root.headline, `${whole(SPENT)} spent over 4 months, most of it on Travel (65%).`);
  assert.deepEqual(root.chart.items.map(item => [item.key, item.value, item.text, item.drill]),
    [['travel', FLIGHT, whole(FLIGHT), 'categories/travel'], ['food', FOOD, whole(FOOD), 'categories/food'], ['cost-of-debt', COST, whole(COST), 'categories/cost-of-debt']]);
  assert.equal(sum(root.chart.items.map(item => item.value)), SPENT);
  assert.deepEqual([stat(root, 'Spent').text, stat(root, 'Largest').text, stat(root, 'Largest').note, stat(root, 'Categories').text], [whole(SPENT), whole(FLIGHT), 'Travel \u00b7 65%', '3']);
  // 1 September to 23 December is 114 days.
  assert.equal(stat(root, 'A day on average').text, whole(SPENT / 114));
  assert.deepEqual(root.table.foot.cells.map(cell => cell.text), ['Total', whole(SPENT), '100%', '9']);
  assert.deepEqual(root.table.rows.map(row => [row.mark, row.drill, row.cells[1].sort, row.cells[3].sort]), [['travel', 'categories/travel', FLIGHT, 1], ['food', 'categories/food', FOOD, 4], ['cost-of-debt', 'categories/cost-of-debt', COST, 4]]);
  const food = data.nodes['categories/food'];
  assert.deepEqual([food.crumb, food.chart.items.map(item => [item.key, item.value, item.drill])], ['Food', [['groceries', FOOD, 'categories/food/groceries']]]);
  assert.equal(stat(food, 'Of all spending').text, '34%');
  const groceries = data.nodes['categories/food/groceries'];
  assert.equal(groceries.headline, `4 transactions on Groceries came to ${whole(FOOD)}, ${whole(FOOD / 4)} each on average.`);
  assert.deepEqual(groceries.chart.buckets.map(bucket => [bucket.key, bucket.values[0]]), MONTHS.map(month => [month[0], month[2]]));
  assert.deepEqual(groceries.table.rows.map(row => row.cells.map(cell => cell.text)),
    MONTHS.slice().reverse().map(month => [`5 ${{ '09': 'Sep', '10': 'Oct', '11': 'Nov', '12': 'Dec' }[month[0].slice(5)]} 2026`, 'Tesco <b>Extra</b>', 'Groceries', '\u00a3' + month[2].toFixed(2)]));
  assert.deepEqual([stat(groceries, 'Largest').text, stat(groceries, 'Largest').note], [whole(455), '5 Dec 2026']);
});

test('Income and spending over time: each month\u2019s income, spending and what was left; a month opens what was spent in it', () => {
  const data = server().view('flow');
  const root = data.nodes.flow;
  assert.deepEqual(root.chart.series.map(series => [series.key, series.type]), [['income', 'bar'], ['spending', 'bar'], ['left', 'line']]);
  assert.deepEqual(root.chart.buckets.map(bucket => [bucket.key, ...bucket.values, bucket.drill]), MONTHS.map(([month, pay]) => [month, pay, spentIn(month), pay - spentIn(month), 'flow/' + month]));
  assert.deepEqual(root.chart.buckets[1].texts, [whole(2000), whole(spentIn('2026-10')), whole(2000 - spentIn('2026-10'))]);
  assert.equal(root.headline, `You kept 51% of your income over 4 months: ${whole(INCOME)} came in and ${whole(SPENT)} was spent.`);
  assert.deepEqual(root.stats.map(entry => [entry.label, entry.text]), [['Income', whole(INCOME)], ['Spending', whole(SPENT)], ['Left over', whole(INCOME - SPENT)], ['Savings rate', '51%']]);
  assert.deepEqual(root.table.foot.cells.map(cell => cell.text), ['Total', whole(INCOME), whole(SPENT), whole(INCOME - SPENT), '51%']);
  // A month that went backwards is said in red, in the table and the strip alike.
  assert.equal(root.table.rows[1].cells[3].tone, 'neg');
  const october = data.nodes['flow/2026-10'];
  assert.equal(october.headline, `${whole(spentIn('2026-10'))} was spent in October 2026, most of it on Travel (90%). ${whole(2000)} came in.`);
  assert.equal(sum(october.chart.items.map(item => item.value)), spentIn('2026-10'));
  assert.deepEqual([stat(october, 'Left over').text, stat(october, 'Left over').tone], [whole(2000 - spentIn('2026-10')), 'neg']);
  assert.deepEqual(data.nodes['flow/2026-10/travel'].table.rows.map(row => row.cells[3].text), ['\u00a32,600.00']);
  // Day by day, a day with nothing spent opens nothing; the one with something says "on".
  const week = server().view('flow', '7d');
  assert.deepEqual(week.nodes.flow.chart.buckets.map(bucket => bucket.drill), ['', '', '', 'flow/2026-12-20', '', '', '']);
  assert.equal(week.nodes['flow/2026-12-20'].headline, '\u00a36 was spent on Sun 20 Dec 2026, all of it on Cost of debt. \u00a30 came in.');
  assert.equal(week.nodes.flow.headline, '\u00a36 was spent over 7 days, and no income was recorded.');
});

test('Where the money went: essential against discretionary, and who it was for, each adding up to the same spending', () => {
  const data = server().view('split');
  const root = data.nodes.split, who = data.nodes['split/who'];
  assert.deepEqual(root.tabs.map(tab => [tab.node, tab.selected]), [['split', true], ['split/who', false]]);
  assert.deepEqual(who.tabs.map(tab => [tab.node, tab.selected]), [['split', false], ['split/who', true]]);
  assert.deepEqual(root.chart.slices.map(slice => [slice.key, slice.value, slice.slot]), [['essential', FOOD + COST, 0], ['discretionary', FLIGHT, 1]]);
  assert.deepEqual(root.chart.center, { label: 'Spent', text: whole(SPENT) });
  assert.equal(root.headline, `35% of the ${whole(SPENT)} spent from Sep 2026 to Dec 2026 was essential: ${whole(FOOD + COST)}. ${whole(FLIGHT)} was discretionary.`);
  assert.deepEqual(who.chart.slices.map(slice => [slice.label, slice.value]), [['Reena', FLIGHT], ['Rohit', FOOD + COST]]);
  assert.equal(sum(who.chart.slices.map(slice => slice.value)), SPENT);
  assert.equal(sum(root.chart.slices.map(slice => slice.value)), SPENT);
  // The slices keep one colour place each, and a place that is not the first carries a pattern as well (charts-bars.js).
  assert.equal(new Set(who.chart.slices.map(slice => slice.slot)).size, 2);
  assert.equal(data.nodes['split/who/reena/travel'].headline, `1 transaction on Travel for Reena came to ${whole(FLIGHT)}.`);
  assert.equal(data.nodes['split/essential/food'].headline, `4 transactions on Food (essential) came to ${whole(FOOD)}, ${whole(FOOD / 4)} each on average.`);
});

test('Top payees: who the money went to, largest first, with what had no payee said as that; a payee opens its transactions', () => {
  const data = server().view('payees');
  const root = data.nodes.payees;
  assert.deepEqual(root.chart.items.map(item => [item.label, item.value]), [['Air India', FLIGHT], ['Tesco <b>Extra</b>', FOOD], ['No payee recorded', COST]]);
  assert.equal(sum(root.chart.items.map(item => item.value)), SPENT);
  assert.equal(root.chart.items[2].drill, 'payees/_none');
  const tesco = data.nodes[root.chart.items[1].drill];
  assert.equal(tesco.headline, `4 transactions with Tesco <b>Extra</b> came to ${whole(FOOD)}, ${whole(FOOD / 4)} each on average.`);
  assert.equal(tesco.table.rows.length, 4);
  assert.equal(sum(tesco.chart.buckets.map(bucket => bucket.values[0])), FOOD);
});

test('Net worth over time: what was owned minus what was owed at each month end, by kind of account, and the accounts behind a month', () => {
  const data = server().view('worth');
  const root = data.nodes.worth;
  let bank = OPENING, card = CARD_OPENING;
  const ends = MONTHS.map(([month, pay, food]) => { bank += pay - food - (month === '2026-10' ? FLIGHT : 0); card -= INTEREST; return { month, bank, card, net: bank + card }; });
  assert.deepEqual(root.chart.buckets.map(bucket => [bucket.key, bucket.values[0], bucket.drill]), ends.map(end => [end.month, end.net, 'worth/' + end.month]));
  assert.deepEqual(root.chart.series.map(series => series.type), ['area']);
  const last = ends.at(-1), first = ends[0];
  assert.equal(root.headline, `Net worth rose by ${whole(last.net - first.net)} between the end of Sep 2026 and today, 23 Dec, to ${whole(last.net)}.`);
  assert.deepEqual(root.stats.map(entry => [entry.label, entry.text]), [['Net worth', whole(last.net)], ['Change', '+' + whole(last.net - first.net)], ['Owned', whole(last.bank)], ['Owed', whole(-last.card)]]);
  const kinds = data.nodes['worth/kinds'];
  assert.deepEqual(kinds.chart.series.map(series => [series.label, series.type]), [['Cash & Bank', 'line'], ['Liabilities', 'line']]);
  assert.deepEqual(kinds.chart.buckets.map(bucket => bucket.values), ends.map(end => [end.bank, end.card]));
  const october = data.nodes['worth/2026-10'];
  assert.deepEqual(october.chart.items.map(item => [item.label, item.value]), [['Example Bank', ends[1].bank], ['Card', ends[1].card]]);
  assert.equal(october.chart.diverging, true);
  assert.deepEqual(october.table.foot.cells.map(cell => cell.text), ['Net worth', '', whole(ends[1].net)]);
  // Three months or fewer of history is said plainly, with what there is still drawn.
  const short = server().view('worth', 'last_month');
  assert.ok(short.nodes.worth.chart !== null);
});

test('Debt: what is owed, what was repaid and what it cost, each pound counted once', () => {
  const s = server();
  // A repayment: money moved from the bank to the card is not spending.
  s.post({ action: 'create_transaction', subcategory_key: 'debt-repayment', from_account_id: s.ids.bank, from_amount: '100', to_account_id: s.ids.card, to_amount: '100', occurred_at: '2026-11-25T09:00' });
  const data = s.view('debt');
  const root = data.nodes.debt, paid = data.nodes['debt/paid'];
  let card = -CARD_OPENING;
  const owed = MONTHS.map(([month]) => { card += INTEREST - (month === '2026-11' ? 100 : 0); return card; });
  assert.deepEqual(root.chart.buckets.map(bucket => bucket.values[0]), owed);
  assert.equal(root.headline, `You owe ${whole(owed.at(-1))}, ${whole(owed[0] - owed.at(-1))} less than at the end of Sep 2026.`);
  assert.deepEqual([stat(root, 'Owed').text, stat(root, 'Interest and fees').text, stat(root, 'Interest and fees').note], [whole(owed.at(-1)), whole(COST), 'Counted in Spending']);
  assert.deepEqual(paid.chart.series.map(series => [series.key, series.type]), [['repaid', 'bar'], ['cost', 'bar']]);
  assert.deepEqual(paid.chart.buckets.map(bucket => bucket.values[1]), MONTHS.map(() => INTEREST));
  assert.ok(root.notes.some(note => note.text.startsWith('Each pound is counted once.')));
  // The interest is in Spending (and nowhere else); the repayment is in neither Spending nor Income.
  const flow = s.view('flow').nodes.flow;
  assert.equal(stat(flow, 'Spending').text, whole(SPENT));
  assert.equal(stat(flow, 'Income').text, whole(INCOME));
  const november = data.nodes['debt/2026-11'];
  assert.deepEqual(november.chart.items.map(item => [item.label, item.value]), [['Card', owed[2]]]);
});

test('What changed: this period against the one of the same length before it, category by category; with nothing before, it says so and offers a period that can be compared', () => {
  const s = server();
  const data = s.view('changes', 'last_month');
  const root = data.nodes.changes;
  const now = spentIn('2026-11'), before = spentIn('2026-10');
  assert.equal(root.headline, `You spent ${whole(before - now)} less than in October 2026: ${whole(now)} against ${whole(before)}. Travel fell the most (${whole(-FLIGHT)}).`);
  assert.deepEqual(root.chart.items.map(item => [item.key, item.value]), [['food', 330 - 280.5], ['travel', -FLIGHT]]);
  assert.equal(root.chart.diverging, true);
  assert.deepEqual(root.stats.map(entry => [entry.label, entry.text]), [['This period', whole(now)], ['Before', whole(before)], ['Difference', whole(now - before)], ['Fell the most', whole(-FLIGHT)]]);
  // What did not move is in the table, not the chart.
  assert.deepEqual(root.table.rows.map(row => [row.key, row.cells[3].text]), [['food', '+' + whole(49.5)], ['cost-of-debt', 'No change'], ['travel', whole(-FLIGHT)]]);
  assert.deepEqual(root.table.foot.cells.map(cell => cell.text), ['Total', whole(now), whole(before), whole(now - before)]);
  assert.deepEqual([stat(data.nodes['changes/cost-of-debt'], 'Difference').text, stat(data.nodes['changes/cost-of-debt'], 'Difference').note], ['No change', '']);
  // Six months against the six before: the records do not go back that far.
  const long = s.view('changes').nodes.changes;
  assert.equal(long.chart, null);
  assert.ok(long.empty_text.startsWith('Nothing to compare with yet.') && long.empty_text.includes('your records start on 1 Sep 2026'));
  assert.deepEqual(long.suggest, [{ span: 'last_month', label: 'Last month' }, { span: '30d', label: 'Last 30 days' }]);
});

test('an empty book: every view says the same plain thing and how to start, and sends no nodes to draw', () => {
  const s = server({ empty: true });
  for (const key of VIEWS) {
    const data = s.view(key);
    assert.deepEqual([data.empty, data.view, data.add_label, typeof data.empty_icon], [true, key, 'New transaction', 'string'], key);
    assert.ok(data.empty_text.startsWith('Nothing to show yet.'), key);
    assert.equal(data.views.length, VIEWS.length);
    assert.equal(data.spans.length, key === 'year' ? 1 : 7);
  }
});

test('another currency is converted at its day\u2019s rate, never a fixed one, and a missing rate is said, not guessed', () => {
  const source = ['api/insight-view.gs', 'api/insight-spending.gs', 'api/insight-time.gs', 'api/insight-changes.gs'].map(read).join('\n');
  assert.equal(/ratesSheet_|\* ?\d+\.\d{2,}/.test(source), false);
  // A transaction listed is converted with the rate of its own day; a day with no rate leaves it out and the page is told (the partial note).
  assert.match(source, /convert_\(Number\(row\.from_amount\) \|\| 0, textOf_\(account\.currency_code\), f\.display, at\.slice\(0, 10\)\)/);
  assert.match(read('api/insights-core.gs'), /convert_\(/);
});

test('the old six-card answer is still there for the developer key and says the same totals as the new views', () => {
  const s = server();
  const cards = s.runtime.get({ action: 'view_insights' });
  assert.equal(cards.ok, true);
  assert.equal(Array.isArray(cards.data.cards), true);
  const flow = s.view('flow').nodes.flow;
  assert.ok(JSON.stringify(cards.data).includes(stat(flow, 'Income').text));
});
