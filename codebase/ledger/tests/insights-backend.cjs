// Version 0.31, server side: view_insights. One book over August to December
// 2026 in two currencies whose rate moves, with today fixed at 23 December;
// every card's figures are checked against a calculation made here from the
// list of transactions, not from the server's own functions. Then the months
// that have left the sheet: read from the reports, or marked as a gap.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

// ── The book ──────────────────────────────────────────────────────────────────

// Gold rates: units of each currency per gram on a day. £1 is 100, 110, 105,
// 120 and then 115 rupees.
const RATES = [
  ['2026-07-01', 70, 7000],
  ['2026-08-15', 70, 7700],
  ['2026-10-01', 72, 7560],
  ['2026-11-20', 71, 8520],
  ['2026-12-10', 71, 8165],
];
const TODAY = '2026-12-23';
const MONTHS = ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];
const END = { '2026-08': '2026-08-31', '2026-09': '2026-09-30', '2026-10': '2026-10-31', '2026-11': '2026-11-30', '2026-12': TODAY };

// name → [subtype, currency, opening balance, your share]
const ACCOUNTS = {
  bank:  ['current', 'GBP', 1000, 100],
  hdfc:  ['savings', 'INR', 100000, 100],
  joint: ['savings', 'INR', 40000, 50],
  card:  ['credit-card', 'GBP', -200, 100],
  loan:  ['personal-loan', 'GBP', -5000, 100],
  isa:   ['stocks-shares', 'GBP', 3000, 100],
};
const DEBTS = ['card', 'loan'];
const VALUATIONS = [['2026-09-30', 3400], ['2026-11-30', 3650]];   // of the ISA

// subcategory → [kind, category group]
const KINDS = {
  'monthly-pay': ['income', ''], 'rent-received': ['income', ''],
  groceries: ['spending', 'Food'], 'eating-out': ['spending', 'Food'], flights: ['spending', 'Travel'], gym: ['spending', 'Health'],
  clothing: ['spending', 'Shopping'], electronics: ['spending', 'Shopping'], 'interest-charged': ['spending', 'Cost of debt'],
  'debt-repayment': ['transfer', ''], borrowing: ['transfer', ''], invest: ['transfer', ''], 'investment-withdrawal': ['transfer', ''],
};

// [subcategory, from, to, amount (in the currency of the account it leaves, or arrives in), when, payee, who for]
const T = [
  ['monthly-pay', null, 'bank', 2000, '2026-08-01T09:00', 'Acme'],
  ['groceries', 'bank', null, 150.25, '2026-08-05T18:00', 'Tesco', ['rohit', 'reena']],
  ['eating-out', 'card', null, 40, '2026-08-10T20:00', 'Dishoom'],
  ['debt-repayment', 'bank', 'card', 100, '2026-08-15T10:00'],
  ['debt-repayment', 'bank', 'loan', 200, '2026-08-16T10:00'],
  ['invest', 'bank', 'isa', 300, '2026-08-17T10:00'],
  ['groceries', 'hdfc', null, 5000, '2026-08-20T12:00', 'Big Bazaar'],
  ['interest-charged', 'card', null, 12.34, '2026-08-28T10:00'],

  ['monthly-pay', null, 'bank', 2000, '2026-09-01T09:00', 'Acme'],
  ['rent-received', null, 'hdfc', 20000, '2026-09-03T09:00', 'Tenant'],
  ['groceries', 'bank', null, 180.1, '2026-09-06T18:00', 'Tesco'],
  ['eating-out', 'card', null, 60, '2026-09-12T20:00', 'Dishoom'],
  ['debt-repayment', 'bank', 'loan', 200, '2026-09-16T10:00'],
  ['flights', 'bank', null, 420, '2026-09-20T08:00', 'Air India', ['reena']],
  ['interest-charged', 'card', null, 10.01, '2026-09-28T10:00'],

  ['monthly-pay', null, 'bank', 2100, '2026-10-01T09:00', 'Acme'],
  ['groceries', 'bank', null, 120, '2026-10-04T18:00', 'Tesco'],
  ['gym', 'bank', null, 30, '2026-10-05T07:00'],
  ['groceries', 'hdfc', null, 7000, '2026-10-12T12:00', 'Big Bazaar'],
  ['eating-out', 'card', null, 25.5, '2026-10-15T20:00', 'Dishoom'],
  ['debt-repayment', 'bank', 'card', 150, '2026-10-15T21:00'],
  ['debt-repayment', 'bank', 'loan', 200, '2026-10-16T10:00'],
  ['interest-charged', 'card', null, 9.99, '2026-10-28T10:00'],

  ['monthly-pay', null, 'bank', 2100, '2026-11-01T09:00', 'Acme'],
  ['groceries', 'bank', null, 200, '2026-11-07T18:00', 'Tesco'],
  ['eating-out', 'card', null, 80, '2026-11-14T20:00', 'Dishoom'],
  ['debt-repayment', 'bank', 'loan', 200, '2026-11-16T10:00'],
  ['clothing', 'bank', null, 95.99, '2026-11-21T15:00', 'M&S'],
  ['groceries', 'hdfc', null, 3000, '2026-11-22T12:00', 'Big Bazaar'],
  ['borrowing', 'loan', 'bank', 500, '2026-11-25T10:00'],
  ['interest-charged', 'card', null, 8.5, '2026-11-28T10:00'],

  ['monthly-pay', null, 'bank', 2200, '2026-12-01T09:00', 'Acme'],
  ['groceries', 'bank', null, 90.4, '2026-12-03T18:00', 'Tesco'],
  ['eating-out', 'card', null, 145, '2026-12-11T20:00', 'Dishoom'],
  ['groceries', 'hdfc', null, 4000, '2026-12-12T12:00', 'Big Bazaar'],
  ['debt-repayment', 'bank', 'loan', 200, '2026-12-16T10:00'],
  ['investment-withdrawal', 'isa', 'bank', 100, '2026-12-18T10:00'],
  ['electronics', 'bank', null, 399, '2026-12-19T16:00', 'Currys', ['aryan']],
  ['interest-charged', 'card', null, 7.77, '2026-12-20T10:00'],
];

// ── The calculation made here ─────────────────────────────────────────────────

const pence = n => Math.round(n * 100 + (n < 0 ? -1e-7 : 1e-7)) / 100;
const rateOn = day => RATES.filter(([on]) => on <= day).at(-1);
// An amount of an account's currency in pounds, at the rate on the day.
const inGbp = (amount, name, day) => (ACCOUNTS[name][1] === 'GBP' ? amount : amount * rateOn(day)[1] / rateOn(day)[2]);
const pounds = n => (n < 0 ? '\u2212' : '') + '\u00a3' + Math.abs(n).toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const sum = list => pence(list.reduce((total, n) => total + n, 0));
const day = row => row[4].slice(0, 10);
const inMonth = month => T.filter(row => row[4].startsWith(month));
const kind = row => KINDS[row[0]][0];
// What a spending or income row is worth in pounds, to the penny.
const worth = row => pence(inGbp(row[3], row[1] ?? row[2], day(row)));

function figures(month) {
  const rows = inMonth(month);
  const income = sum(rows.filter(row => kind(row) === 'income').map(worth));
  const spending = sum(rows.filter(row => kind(row) === 'spending').map(worth));
  const repaid = sum(rows.filter(row => row[0] === 'debt-repayment' && row[2] !== 'card').map(row => row[3]));
  const cards = sum(rows.filter(row => row[0] === 'debt-repayment' && row[2] === 'card').map(row => row[3]));
  const invested = pence(sum(rows.filter(row => row[0] === 'invest').map(row => row[3])) - sum(rows.filter(row => row[0] === 'investment-withdrawal').map(row => row[3])));
  const groups = {};
  for (const row of rows.filter(row => kind(row) === 'spending')) groups[KINDS[row[0]][1]] = pence((groups[KINDS[row[0]][1]] ?? 0) + worth(row));
  return { income, spending, repaid, cards, invested, left: pence(income - spending - repaid - invested), groups };
}

// An account's own balance at the end of a day.
function balance(name, on) {
  let total = ACCOUNTS[name][2];
  for (const row of T) {
    if (day(row) > on) continue;
    if (row[2] === name) total += row[3];
    if (row[1] === name) total -= row[3];
  }
  return pence(total);
}
// What it is worth: for the ISA its latest valuation by then, plus what moved after it.
function value(name, on) {
  const valued = name === 'isa' ? VALUATIONS.filter(([when]) => when <= on).at(-1) : undefined;
  if (valued === undefined) return balance(name, on);
  let total = valued[1];
  for (const row of T) {
    if (day(row) <= valued[0] || day(row) > on) continue;
    if (row[2] === name) total += row[3];
    if (row[1] === name) total -= row[3];
  }
  return pence(total);
}
const netWorth = on => sum(Object.keys(ACCOUNTS).map(name => pence(inGbp(value(name, on) * ACCOUNTS[name][3] / 100, name, on))));
const owed = on => sum(DEBTS.map(name => pence(-balance(name, on))));

// ── The server ────────────────────────────────────────────────────────────────

function book({ rows = T, accounts = ACCOUNTS, valuations = VALUATIONS, rates = RATES, now = TODAY + 'T12:00:00Z' } = {}) {
  const clock = { now: Date.parse(now) };
  const runtime = gasRuntime({ clock });
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  post({ action: 'seed_lookups' });
  const sheet = runtime.ctx.ratesSheet_();
  rates.forEach(([rate_on, gbp, inr], n) => {
    [['GBP', gbp], ['INR', inr]].forEach(([currency_code, rate], m) => {
      const row = { rate_on, currency_code, rate, source: 'script', id: '00000000-0000-4000-8000-' + String(n * 2 + m).padStart(12, '0'), created_at: rate_on + 'T00:00:00.000Z', updated_at: rate_on + 'T00:00:00.000Z', deleted_at: '' };
      sheet.rows.push(sheet.rows[0].map(header => row[header] ?? ''));
    });
  });
  runtime.ctx.bumpDataVersion_();
  const ids = {};
  for (const [name, [subtype_key, currency_code, opening, share]] of Object.entries(accounts)) {
    ids[name] = post({ action: 'create_account', name, institution: '', subtype_key, currency_code, ownership_percent: String(share), tracking_from: '2026-07-01', opening_balance: String(opening) }).id;
  }
  for (const [sub, from, to, amount, at, payee, who] of rows) {
    post({ action: 'create_transaction', subcategory_key: sub, occurred_at: at,
      ...(from === null ? {} : { from_account_id: ids[from], from_amount: String(amount) }),
      ...(to === null ? {} : { to_account_id: ids[to], to_amount: String(amount) }),
      ...(payee === undefined ? {} : { payee_name: payee }), ...(who === undefined ? {} : { beneficiaries: who }) });
  }
  if (accounts.isa !== undefined) for (const [valued_on, amount] of valuations) post({ action: 'create_valuation', account_id: ids.isa, valued_on, value: String(amount) });
  const view = (action, more = {}) => { const response = runtime.get({ action, ...more }); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const insights = (span = '') => view('view_insights', span === '' ? {} : { span });
  return { runtime, clock, post, ids, view, insights };
}

const cardOf = (data, key) => data.cards.find(card => card.key === key);
const column = (chart, month) => chart.columns.find(entry => entry.month === month);
const bar = (chart, month, key) => column(chart, month).bars.find(entry => entry.key === key);
const tableRow = (table, label) => table.rows.find(row => row.label === label).cells.map(cell => cell.text);

let shared = null;
const world = () => (shared ??= book());

// ── The period ────────────────────────────────────────────────────────────────

test('the server offers the periods and says which one it used: six months unless another is asked for, and an unknown one is the default', () => {
  const w = world();
  const data = w.insights();
  assert.equal(data.span, '6m');
  // The periods of months, after the four of days that 0.41 added (insights-days-backend.cjs).
  assert.deepEqual(data.spans.slice(-3), [{ value: '6m', label: 'Last 6 months', selected: true }, { value: '12m', label: 'Last 12 months', selected: false }, { value: 'year', label: 'This year', selected: false }]);
  assert.equal(data.spans.length, 7);
  assert.equal(data.span_label, 'Period');
  for (const span of ['12m', 'year']) {
    const other = w.insights(span);
    assert.equal(other.span, span);
    assert.deepEqual(other.spans.filter(option => option.selected).map(option => option.value), [span]);
  }
  for (const span of ['nope', 'constructor', '6M']) assert.equal(w.insights(span).span, '6m', span);
  // The cards, in the order of the questions.
  assert.deepEqual(data.cards.map(card => [card.key, card.title]), [
    ['earning', 'Am I spending less than I earn?'], ['groups', 'Where is the money going?'], ['changes', 'What changed this month?'],
    ['people', 'Who gets the money?'], ['worth', 'Is my net worth growing?'], ['debt', 'Debt'],
  ]);
  assert.equal(data.title, 'Insights');
  assert.equal(data.sub, 'Aug 2026 to Dec 2026, in GBP. December is up to today, 23 Dec.');
  assert.equal(data.empty, false);
});

test('months before the first transaction are not drawn, and the page says where the records start', () => {
  const w = world();
  // Six months back is July, a year back is January: the records start in August either way.
  for (const span of ['6m', '12m', 'year']) {
    const data = w.insights(span);
    assert.deepEqual(cardOf(data, 'earning').charts[0].columns.map(entry => entry.month), MONTHS, span);
    assert.deepEqual(data.notes, [{ tone: '', text: 'Records start in August 2026, so 5 months are shown.' }], span);
  }
});

// ── 1. Am I spending less than I earn? ────────────────────────────────────────

test('income, spending and left over for each month are the sums of that month\u2019s transactions, each at its own day\u2019s rate', () => {
  const card = cardOf(world().insights(), 'earning');
  const chart = card.charts[0];
  assert.deepEqual(chart.series, [{ key: 'income', label: 'Income', tone: 'teal' }, { key: 'spending', label: 'Spending', tone: 'ember' }, { key: 'left', label: 'Left over', tone: 'slate' }]);
  for (const month of MONTHS) {
    const expected = figures(month);
    assert.deepEqual(['income', 'spending', 'left'].map(key => bar(chart, month, key).amount), [expected.income, expected.spending, expected.left].map(n => n.toFixed(2)), month);
    assert.deepEqual(['income', 'spending', 'left'].map(key => bar(chart, month, key).text), [expected.income, expected.spending, expected.left].map(pounds), month);
  }
  // The rate moved: 5,000 rupees were £45.45 in August, 7,000 were £66.67 in October, 3,000 were £25 in November.
  assert.equal(figures('2026-08').spending, pence(150.25 + 40 + 45.45 + 12.34));
  assert.equal(figures('2026-09').income, pence(2000 + 181.82));
  assert.equal(figures('2026-11').spending, pence(200 + 80 + 95.99 + 25 + 8.5));
});

test('a repayment to a card is counted once: it is not taken off Left over, a loan repayment is, and the card says how much went to cards', () => {
  const card = cardOf(world().insights(), 'earning');
  const august = figures('2026-08');
  // £100 went to the card and £200 to the loan: only the loan's is in Left over.
  assert.deepEqual([august.cards, august.repaid], [100, 200]);
  assert.equal(bar(card.charts[0], '2026-08', 'left').amount, pence(august.income - august.spending - 200 - 300).toFixed(2));
  assert.equal(card.lines.at(-1).text, '\u00a3250 paid to credit card accounts is not taken off Left over: what was bought on them is already in Spending.');
  // Borrowed money is not income.
  assert.equal(bar(card.charts[0], '2026-11', 'income').amount, '2100.00');
});

test('the span\u2019s totals, the savings rate for the span and for each month, and the same figures as a table', () => {
  const card = cardOf(world().insights(), 'earning');
  const all = MONTHS.map(figures);
  const income = sum(all.map(f => f.income)), spending = sum(all.map(f => f.spending)), left = sum(all.map(f => f.left));
  const rate = Math.round((income - spending) / income * 100);
  assert.equal(card.lines[0].text, `Over 5 months: income ${pounds(income)}, spending ${pounds(spending)}, left over ${pounds(left)}.`);
  assert.equal(card.lines[1].text, `You kept ${rate}% of your income: ${pounds(income - spending)} more came in than was spent.`);
  assert.deepEqual(card.legend.map(entry => [entry.label, entry.tone, entry.text]), [['Income', 'teal', pounds(income)], ['Spending', 'ember', pounds(spending)], ['Left over', 'slate', pounds(left)]]);
  const table = card.tables[0];
  assert.deepEqual(table.head, ['Month', 'Income', 'Spending', 'Left over', 'Savings rate']);
  assert.equal(table.toggle_label, 'Show the figures');
  for (const month of MONTHS) {
    const f = figures(month);
    const label = { '08': 'Aug', '09': 'Sep', 10: 'Oct', 11: 'Nov', 12: 'Dec' }[month.slice(5)] + ' ' + month.slice(0, 4);
    assert.deepEqual(tableRow(table, label), [pounds(f.income), pounds(f.spending), pounds(f.left), Math.round((f.income - f.spending) / f.income * 100) + '%'], month);
  }
  assert.deepEqual(tableRow(table, 'Total'), [pounds(income), pounds(spending), pounds(left), rate + '%']);
});

test('the latest month is Home\u2019s month to the penny: income, spending, left over and net worth', () => {
  const w = world();
  const data = w.insights();
  const home = w.view('view_home', { month: '2026-12' });
  const tile = key => home.tiles.find(entry => entry.key === key).amount;
  const chart = cardOf(data, 'earning').charts[0];
  assert.equal(bar(chart, '2026-12', 'income').amount, tile('income'));
  assert.equal(bar(chart, '2026-12', 'spending').amount, tile('spending'));
  assert.equal(bar(chart, '2026-12', 'left').amount, home.left_over.amount);
  assert.equal(bar(cardOf(data, 'worth').charts[0], '2026-12', 'net').amount, home.net_worth.amount);
  // And every earlier month the sheet holds is Home's too.
  for (const month of MONTHS) {
    const then = w.view('view_home', { month });
    assert.deepEqual(['income', 'spending', 'left'].map(key => bar(chart, month, key).amount), [then.tiles[0].amount, then.tiles[1].amount, then.left_over.amount], month);
  }
});

test('where each bar sits is worked out by the server: from the zero line up, or hanging below it in the warning tone', () => {
  // One month in which more was spent than came in.
  const w = book({ rows: [['monthly-pay', null, 'bank', 100, '2026-12-01T09:00'], ['groceries', 'bank', null, 300, '2026-12-02T09:00']], accounts: { bank: ACCOUNTS.bank }, valuations: [] });
  const card = cardOf(w.insights(), 'earning');
  const chart = card.charts[0];
  // The plot runs from −200 to 300: the zero line is 40% of the way up.
  assert.equal(chart.zero, '40.00');
  assert.deepEqual(chart.columns[0].bars.map(entry => [entry.key, entry.tone, entry.from, entry.size]), [['income', 'teal', '40.00', '20.00'], ['spending', 'ember', '40.00', '60.00'], ['left', 'neg', '0.00', '40.00']]);
  assert.equal(chart.columns[0].text, 'December 2026: Income \u00a3100, Spending \u00a3300, Left over \u2212\u00a3200');
  assert.deepEqual([chart.columns[0].label, chart.columns[0].year], ['Dec', '2026']);
  // Three times the income was spent: a rate of \u2212200% would be a number about nothing, so none is given (0.42).
  assert.equal(card.lines[1].text, 'You spent \u00a3200 more than came in. With so little income in the period, a savings rate would mean nothing.');
  assert.equal(card.tables[0].rows[0].cells[2].tone, 'neg');
});

// ── 2. Where is the money going? ──────────────────────────────────────────────

test('spending by category group: each month\u2019s parts, the span\u2019s total and share per group, largest first', () => {
  const card = cardOf(world().insights(), 'groups');
  const all = MONTHS.map(figures);
  const totals = {};
  for (const f of all) for (const [group, amount] of Object.entries(f.groups)) totals[group] = pence((totals[group] ?? 0) + amount);
  const spending = sum(all.map(f => f.spending));
  const ranked = Object.entries(totals).sort((a, b) => b[1] - a[1]);
  assert.deepEqual(ranked.map(entry => entry[0]), ['Food', 'Shopping', 'Travel', 'Cost of debt', 'Health']);
  assert.deepEqual(card.legend.map(entry => [entry.label, entry.text, entry.share_text]), ranked.map(([group, amount]) => [group, pounds(amount), Math.round(amount / spending * 100) + '%']));
  // Each group has a tone of its own, and every tone is a design token.
  assert.deepEqual(card.legend.map(entry => entry.tone), ['ember', 'slate', 'amber', 'teal', 'ink']);
  assert.equal(card.lines[0].text, `${pounds(spending)} spent, most of it on Food (${Math.round(totals.Food / spending * 100)}%).`);
  const largest = Math.max(...all.map(f => f.spending));
  MONTHS.forEach((month, n) => {
    const f = all[n];
    const row = card.stack.rows.find(entry => entry.month === month);
    assert.equal(row.total_text, pounds(f.spending));
    assert.equal(row.percent, (f.spending / largest * 100).toFixed(2));
    const parts = ranked.filter(([group]) => f.groups[group] > 0);
    assert.deepEqual(row.segments.map(part => [part.label, part.text, part.percent]), parts.map(([group]) => [group, pounds(f.groups[group]), (f.groups[group] / f.spending * 100).toFixed(2)]), month);
    assert.equal(row.gap, false);
  });
  assert.equal(card.stack.rows[0].text, 'August 2026: \u00a3248 (Food \u00a3236, Cost of debt \u00a312)');
  // The table has every group and adds up.
  const table = card.tables[0];
  assert.deepEqual(table.head, ['Month', 'Food', 'Shopping', 'Travel', 'Cost of debt', 'Health', 'Total']);
  assert.deepEqual(tableRow(table, 'Total'), ranked.map(entry => pounds(entry[1])).concat([pounds(spending)]));
  assert.deepEqual(tableRow(table, 'Sep 2026'), [pounds(all[1].groups.Food), '\u00a30', '\u00a3420', '\u00a310', '\u00a30', pounds(all[1].spending)]);
});

test('more groups than are named: the largest keep their names and the rest are added up as Everything else, so the parts still add up', () => {
  const subs = ['groceries', 'rent', 'internet', 'fuel', 'alcohol', 'clothing', 'streaming', 'gym'];
  const w = book({ rows: subs.map((sub, n) => [sub, 'bank', null, 100 - n * 10, '2026-12-0' + (n + 1) + 'T09:00']), accounts: { bank: ACCOUNTS.bank }, valuations: [] });
  const card = cardOf(w.insights(), 'groups');
  assert.deepEqual(card.legend.map(entry => [entry.label, entry.text, entry.tone]), [['Food', '\u00a3100', 'ember'], ['Housing', '\u00a390', 'slate'], ['Bills', '\u00a380', 'amber'], ['Transport', '\u00a370', 'teal'], ['Alcohol & tobacco', '\u00a360', 'ink'], ['Everything else', '\u00a3120', 'muted']]);
  assert.deepEqual(card.stack.rows[0].segments.map(part => part.text), ['\u00a3100', '\u00a390', '\u00a380', '\u00a370', '\u00a360', '\u00a3120']);
  assert.equal(card.stack.rows[0].segments.reduce((total, part) => total + Number(part.percent), 0).toFixed(0), '100');
});

// ── 3. What changed this month? ───────────────────────────────────────────────

test('what changed: December against the average of the earlier months, per group, biggest first, each as a sentence', () => {
  const card = cardOf(world().insights(), 'changes');
  const earlier = MONTHS.slice(0, -1).map(figures), now = figures('2026-12');
  const usual = group => pence(earlier.reduce((total, f) => total + (f.groups[group] ?? 0), 0) / earlier.length);
  assert.equal(card.sub, 'December so far, against the average of Aug 2026 to Nov 2026. The month is not over, so a category can still catch up.');
  const [up, down] = card.lists;
  assert.deepEqual([up.title, down.title], ['More than usual', 'Less than usual']);
  // Shopping: £399 against a usual £24; Food: its own sum against its own average.
  // The difference is between the two figures as they are shown, so the sentence adds up.
  const shopping = usual('Shopping'), food = usual('Food');
  const apart = (a, b) => pounds(Math.abs(Number(a.toFixed(0)) - Number(b.toFixed(0))));
  assert.equal(shopping, 24);
  assert.deepEqual(up.rows.map(row => row.text), [
    `Shopping \u00a3399, \u00a3375 more than your usual \u00a324`,
    `Food ${pounds(now.groups.Food)}, ${apart(now.groups.Food, food)} more than your usual ${pounds(food)}`,
  ]);
  assert.deepEqual(up.rows.map(row => row.amount_text), ['+\u00a3375', '+' + apart(now.groups.Food, food)]);
  // Nothing on flights or the gym this month; interest is a little lower.
  assert.deepEqual(down.rows.map(row => row.text), [
    `Nothing on Travel so far, against your usual ${pounds(usual('Travel'))}`,
    `Nothing on Health so far, against your usual ${pounds(usual('Health'))}`,
    `Cost of debt ${pounds(now.groups['Cost of debt'])}, ${apart(usual('Cost of debt'), now.groups['Cost of debt'])} less than your usual ${pounds(usual('Cost of debt'))}`,
  ]);
  assert.equal(card.needs_text, '');
});

test('what changed needs two earlier months: with fewer the server says there is not enough history, and compares nothing', () => {
  const two = book({ rows: T.filter(row => row[4] >= '2026-11'), valuations: [] });
  const card = cardOf(two.insights(), 'changes');
  assert.equal(card.needs_text, 'Not enough history yet: this compares December with the average of at least 2 earlier months, and there is 1 so far.');
  assert.deepEqual([card.lists, card.charts, card.tables, card.lines], [[], [], [], []]);
  // With exactly two it compares.
  const three = book({ rows: T.filter(row => row[4] >= '2026-10'), valuations: [] });
  assert.equal(cardOf(three.insights(), 'changes').needs_text, '');
  assert.equal(cardOf(three.insights(), 'changes').lists.length, 2);
});

// ── 4. Who gets the money? ────────────────────────────────────────────────────

test('top payees with amount and share of all spending, and spending by the person it was for', () => {
  const card = cardOf(world().insights(), 'people');
  const spendingRows = T.filter(row => kind(row) === 'spending');
  const total = sum(spendingRows.map(worth));
  const by = {};
  for (const row of spendingRows) by[row[5] ?? ''] = pence((by[row[5] ?? ''] ?? 0) + worth(row));
  const named = Object.entries(by).filter(([name]) => name !== '').sort((a, b) => b[1] - a[1]);
  const share = amount => Math.round(amount / total * 100) + '%';
  const [payees, people] = card.lists;
  assert.equal(card.sub, `${pounds(total)} spent in Aug 2026 to Dec 2026.`);
  assert.deepEqual(payees.rows.map(row => [row.text, row.amount_text, row.share_text]),
    named.map(([name, amount]) => [name, pounds(amount), share(amount)]).concat([['No payee recorded', pounds(by['']), share(by[''])]]));
  assert.deepEqual(named.map(entry => entry[0]), ['Tesco', 'Air India', 'Currys', 'Dishoom', 'Big Bazaar', 'M&S']);
  // The longest bar is the largest payee's; the rows add up to all spending.
  assert.equal(payees.rows[0].percent, '100.00');
  assert.equal(sum(Object.values(by)), total);

  // Flights were for Reena, the electronics for Aryan, one shop was split in two; everything else was for yourself.
  const reena = pence(420 + 75.13), aryan = 399;
  const rohit = pence(total - reena - aryan);
  assert.deepEqual(people.rows.map(row => [row.text, row.amount_text, row.share_text]), [['Rohit', pounds(rohit), share(rohit)], ['Reena', pounds(reena), share(reena)], ['Aryan', pounds(aryan), share(aryan)]]);
  assert.deepEqual([payees.title, people.title], ['Top payees', 'Who it was for']);
});

test('more payees than are named are added up in one row', () => {
  const rows = Array.from({ length: 11 }, (_, n) => ['groceries', 'bank', null, 20 + n, '2026-12-0' + (n % 9 + 1) + 'T09:00', 'Shop ' + String(n + 1).padStart(2, '0')]);
  const card = cardOf(book({ rows, accounts: { bank: ACCOUNTS.bank }, valuations: [] }).insights(), 'people');
  const payees = card.lists[0].rows;
  assert.equal(payees.length, 9);
  assert.deepEqual([payees[0].text, payees[0].amount_text], ['Shop 11', '\u00a330']);
  assert.deepEqual([payees[8].text, payees[8].amount_text], ['3 other payees', '\u00a363']);
});

// ── 5. Is my net worth growing? ───────────────────────────────────────────────

test('net worth at each month end: every account\u2019s balance or valuation that day, your share of it, at that day\u2019s rate', () => {
  const card = cardOf(world().insights(), 'worth');
  const chart = card.charts[0];
  for (const month of MONTHS) assert.equal(bar(chart, month, 'net').amount, netWorth(END[month]).toFixed(2), month);
  // The ISA is its balance until it is valued, then the valuation plus what moved after it.
  assert.equal(value('isa', '2026-08-31'), 3300);
  assert.equal(value('isa', '2026-10-31'), 3400);
  assert.equal(value('isa', TODAY), 3550);
  // Half of the joint account's 40,000 rupees is yours: £181.82 at 110 to the pound, £166.67 at 120.
  assert.equal(pence(inGbp(20000, 'joint', '2026-08-31')), 181.82);
  assert.equal(pence(inGbp(20000, 'joint', '2026-11-30')), 166.67);
  const table = card.tables[0];
  assert.deepEqual(table.head, ['Month', 'Net worth', 'Change']);
  assert.deepEqual(tableRow(table, 'Aug 2026'), [pounds(netWorth('2026-08-31')), '\u2013']);
  const step = pence(netWorth('2026-09-30') - netWorth('2026-08-31'));
  assert.deepEqual(tableRow(table, 'Sep 2026'), [pounds(netWorth('2026-09-30')), (step > 0 ? '+' : '\u2212') + pounds(Math.abs(step))]);
});

test('the change in net worth over the span, split into saving and everything else, and the two parts add up to the change', () => {
  const card = cardOf(world().insights(), 'worth');
  const first = netWorth('2026-08-31'), last = netWorth(TODAY);
  const change = pence(last - first);
  assert.equal(card.lines[0].text, `Net worth rose by ${pounds(change)} between the end of Aug 2026 and today, 23 Dec, to ${pounds(last)}.`);
  // Saving is income minus spending in the months after the first month end.
  const after = MONTHS.slice(1).map(figures);
  const saved = pence(sum(after.map(f => f.income)) - sum(after.map(f => f.spending)));
  const rest = pence(change - saved);
  const signed = n => (n < 0 ? '\u2212' : '+') + pounds(Math.abs(n));
  assert.equal(card.lines[1].text, `${signed(saved)} from saving (income minus spending in Sep 2026 to Dec 2026), and ${signed(rest)} from everything else: what investments are worth, exchange rates, adjustments, accounts added, and the part of a shared account that is not yours.`);
  assert.equal(pence(saved + rest), change);
  assert.ok(rest !== 0, 'the valuations and the moving rate leave something that saving does not explain');
});

// ── 6. Debt ───────────────────────────────────────────────────────────────────

test('what was owed at each month end and the cost of debt in each month; today\u2019s figures are the Debts screen\u2019s own', () => {
  const w = world();
  const card = cardOf(w.insights(), 'debt');
  const [owedChart, costChart] = card.charts;
  assert.deepEqual([owedChart.title, costChart.title], ['Total owed', 'Cost of debt']);
  for (const month of MONTHS) {
    assert.equal(bar(owedChart, month, 'owed').amount, owed(END[month]).toFixed(2), month);
    assert.equal(bar(costChart, month, 'cost').amount, figures(month).groups['Cost of debt'].toFixed(2), month);
  }
  const debts = w.view('view_debts', { month: '2026-12' });
  const figure = key => debts.figures.find(entry => entry.key === key).amount;
  assert.equal(bar(owedChart, '2026-12', 'owed').amount, figure('owed'));
  assert.equal(bar(costChart, '2026-12', 'cost').amount, figure('cost'));
  assert.equal(bar(costChart, '2026-10', 'cost').amount, w.view('view_debts', { month: '2026-10' }).figures.find(entry => entry.key === 'cost').amount);
  const first = owed('2026-08-31'), last = owed(TODAY);
  assert.equal(card.lines[0].text, `You owe ${pounds(last)}, ${pounds(Math.abs(last - first))} ${last < first ? 'less' : 'more'} than at the end of Aug 2026.`);
  assert.equal(card.lines[1].text, `Interest and fees came to ${pounds(sum(MONTHS.map(month => figures(month).groups['Cost of debt'])))} over 5 months.`);
  assert.deepEqual(tableRow(card.tables[0], 'Dec 2026'), [pounds(last), pounds(7.77)]);
  assert.deepEqual([owedChart.series[0].tone, costChart.series[0].tone], ['slate', 'amber']);
});

// ── Empty and thin books ──────────────────────────────────────────────────────

test('a new sheet with no transactions shows the server\u2019s empty state and no cards, even with accounts in it', () => {
  const w = book({ rows: [], valuations: [] });
  const data = w.insights();
  assert.deepEqual([data.empty, data.cards, data.notes, data.sub], [true, [], [], '']);
  assert.deepEqual([data.empty_text, data.empty_icon, data.add_label], ['Nothing to show yet. Trends appear here once transactions are recorded.', 'bars', 'New transaction']);
  assert.equal(data.spans.length, 7);
});

test('one month of data shows what it can, and says which cards need more history', () => {
  const w = book({ rows: T.filter(row => row[4] >= '2026-12'), accounts: { bank: ACCOUNTS.bank, hdfc: ACCOUNTS.hdfc, card: ACCOUNTS.card, loan: ACCOUNTS.loan, isa: ACCOUNTS.isa }, valuations: [] });
  const data = w.insights();
  assert.equal(data.sub, 'Dec 2026, in GBP. December is up to today, 23 Dec.');
  assert.deepEqual(data.notes, [{ tone: '', text: 'Records start in December 2026, so 1 month is shown.' }]);
  const needs = Object.fromEntries(data.cards.map(card => [card.key, card.needs_text]));
  assert.deepEqual(needs, {
    earning: '', groups: '',
    changes: 'Not enough history yet: this compares December with the average of at least 2 earlier months, and there are none so far.',
    people: '', worth: 'The change in net worth needs two months. This is the first.', debt: '',
  });
  assert.equal(cardOf(data, 'earning').charts[0].columns.length, 1);
  assert.equal(cardOf(data, 'earning').lines[0].text.startsWith('Over 1 month: income \u00a32,200'), true);
  assert.equal(cardOf(data, 'worth').charts[0].columns.length, 1);
  assert.deepEqual(cardOf(data, 'worth').lines, []);
  assert.equal(cardOf(data, 'debt').lines[0].text.startsWith('You owe '), true);
  assert.equal(cardOf(data, 'people').lists[0].rows.length > 0, true);
});

test('a book with no debt and no spending says so in place of the charts', () => {
  const w = book({ rows: [['monthly-pay', null, 'bank', 100, '2026-12-01T09:00']], accounts: { bank: ACCOUNTS.bank }, valuations: [] });
  const data = w.insights();
  assert.equal(cardOf(data, 'debt').needs_text, 'No debt in these months: nothing was owed, and no interest or fees were recorded.');
  assert.deepEqual(cardOf(data, 'debt').charts, []);
  assert.equal(cardOf(data, 'groups').needs_text, 'No spending has been recorded in these months.');
  assert.equal(cardOf(data, 'groups').stack, null);
  assert.equal(cardOf(data, 'people').needs_text, 'No spending has been recorded in Dec 2026.');
});

test('a day with no exchange rate leaves that amount out and the page says which currency; the split of net worth is then left out', () => {
  // Spent in rupees on 3 August, when the first rate in the sheet is of 15 August.
  const w = book({ rows: T.concat([['groceries', 'hdfc', null, 900, '2026-08-03T12:00']]), rates: RATES.slice(1), valuations: [] });
  const data = w.insights('12m');
  assert.equal(data.notes.some(note => note.tone === 'warn' && note.text === 'There is no exchange rate for INR on some of these dates, so those amounts are left out. Fetch today\u2019s rates in Settings.'), true);
  assert.equal(bar(cardOf(data, 'earning').charts[0], '2026-08', 'spending').amount, figures('2026-08').spending.toFixed(2));
  assert.equal(cardOf(data, 'worth').lines[1].text, 'How much of that came from saving is left out: an exchange rate is missing, so the figures would not add up.');
});

// ── Months that have left the sheet ───────────────────────────────────────────

const SECRET = 'test-job-secret-0123456789abcdef';
const CUTOFF = '2026-08-01';
const AT = '2026-11-19T12:30:00.000Z';

// Today is 19 November 2026; six months back is June. June and July are the
// months a sync has moved out of the sheet.
function windowed() {
  const clock = { now: Date.parse('2026-11-19T12:00:00Z') };
  const runtime = gasRuntime({ clock, properties: { LEDGER_JOB_SECRET: SECRET } });
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  post({ action: 'seed_lookups' });
  const account = fields => post({ action: 'create_account', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-06-01', opening_balance: '0', ...fields }).id;
  const ids = { bank: account({ name: 'Bank', opening_balance: '1000' }), card: account({ name: 'Card', subtype_key: 'credit-card', opening_balance: '-400' }) };
  const add = fields => post({ action: 'create_transaction', ...fields });
  add({ subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '120.50', occurred_at: '2026-06-10T18:30', payee_name: 'Corner Shop' });
  add({ subcategory_key: 'monthly-pay', to_account_id: ids.bank, to_amount: '2100', occurred_at: '2026-07-01T09:00', payee_name: 'Acme Works' });
  add({ subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '92', occurred_at: '2026-07-05T18:30', payee_name: 'Corner Shop' });
  add({ subcategory_key: 'interest-charged', from_account_id: ids.card, from_amount: '15', occurred_at: '2026-07-28T10:00' });
  add({ subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '54.20', occurred_at: '2026-11-03T18:30', payee_name: 'Corner Shop' });
  add({ subcategory_key: 'interest-charged', from_account_id: ids.card, from_amount: '5', occurred_at: '2026-11-10T10:00' });
  const objects = name => { const sheet = runtime.sheets.find(entry => entry.name === name); if (!sheet) return []; const [headers, ...rows] = sheet.rows; return rows.filter(row => row.some(cell => cell !== '')).map(row => Object.fromEntries(headers.map((header, i) => [header, row[i]]))); };
  const job = body => { clock.now += 1000; const response = runtime.post({ job_secret: SECRET, ...body }); assert.equal(response.ok, true, JSON.stringify(response)); return response; };
  // What a sync does to the sheet, in its order: checkpoints, then the prune.
  const prune = () => {
    const old = objects('transactions').filter(row => String(row.occurred_at).slice(0, 10) < CUTOFF);
    job({ action: 'write_checkpoints', checkpoint_on: CUTOFF, checkpoints: [{ account_id: ids.bank, balance: (1000 - 120.5 + 2100 - 92).toFixed(2) }, { account_id: ids.card, balance: (-400 - 15).toFixed(2) }] });
    const gone = new Set(old.map(row => row.id));
    const proof = name => row => [row.id, { updated_at: runtime.ctx.isoText_(row.updated_at), values: Object.fromEntries(Object.entries(runtime.ctx.prunedColumnKinds_()[name]).map(([name2, kind2]) => [name2, runtime.ctx.proofText_(row[name2], kind2)])) }];
    job({ action: 'prune_before', cutoff: CUTOFF, rows: {
      transactions: Object.fromEntries(old.map(proof('transactions'))),
      transaction_beneficiaries: Object.fromEntries(objects('transaction_beneficiaries').filter(row => gone.has(row.transaction_id)).map(proof('transaction_beneficiaries'))),
      exchange_rates: Object.fromEntries(objects('exchange_rates').filter(row => row.rate_on < CUTOFF).map(proof('exchange_rates'))),
    } });
  };
  const monthly = (period, income, spending, left_over, categories, currency = 'GBP') => ({ report_key: 'monthly-summary', period,
    payload: { display_currency: currency, currency, month: period, count: 2, income, spending, essential: spending, discretionary: '0.00', debt_repaid: '0.00', paid_to_cards: '0.00', invested: '0.00', borrowed: '0.00', left_over, categories, missing_rates: [] } });
  const worthOf = (period, owned, owedText, currency = 'GBP') => ({ report_key: 'net-worth', period,
    payload: { display_currency: currency, currency, month: period, as_of: period + '-30', owned, owed: owedText, net_worth: (Number(owned) - Number(owedText)).toFixed(2), missing_rates: [] } });
  const june = () => monthly('2026-06', '0.00', '120.50', '-120.50', [{ key: 'food', label: 'Food', amount: '120.50' }]);
  const july = () => monthly('2026-07', '2100.00', '107.00', '1993.00', [{ key: 'food', label: 'Food', amount: '92.00' }, { key: 'cost-of-debt', label: 'Cost of debt', amount: '15.00' }]);
  const write = (reports, at = AT) => job({ action: 'write_reports', generated_at: at, reports });
  const insights = (span = '') => { const response = runtime.get({ action: 'view_insights', ...(span === '' ? {} : { span }) }); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  return { runtime, clock, ids, prune, write, monthly, worthOf, june, july, insights };
}
const WINDOW = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'];

test('before the first sync nothing has left the sheet: every month is worked out from it, and no report is needed', () => {
  const w = windowed();
  const data = w.insights();
  assert.deepEqual(data.notes, []);
  const chart = cardOf(data, 'earning').charts[0];
  assert.deepEqual(chart.columns.map(entry => [entry.month, entry.gap]), WINDOW.map(month => [month, false]));
  assert.deepEqual(['income', 'spending', 'left'].map(key => bar(chart, '2026-07', key).amount), ['2100.00', '107.00', '1993.00']);
  // A month in the sheet with nothing in it is a true zero, not a gap.
  assert.deepEqual(['income', 'spending', 'left'].map(key => bar(chart, '2026-09', key).amount), ['0.00', '0.00', '0.00']);
  assert.equal(bar(cardOf(data, 'worth').charts[0], '2026-07', 'net').amount, (1000 - 120.5 + 2100 - 92 - 400 - 15).toFixed(2));
  assert.equal(w.runtime.sheets.find(sheet => sheet.name === 'reports'), undefined, 'reading never makes the reports tab');
});

test('months that have left the sheet with no report are marked as gaps, never drawn as zero, and one sentence says so', () => {
  const w = windowed();
  w.prune();
  const data = w.insights();
  assert.deepEqual(data.notes, [{ tone: 'warn', text: 'No figures for Jun 2026 and Jul 2026: they have left the sheet and there is no report for them. They are marked as a gap, not drawn as zero. Sync from your machine to bring them back.' }]);
  const earning = cardOf(data, 'earning');
  for (const month of ['2026-06', '2026-07']) {
    const gap = column(earning.charts[0], month);
    assert.deepEqual([gap.gap, gap.bars, gap.gap_text, gap.text.endsWith(': No figures')], [true, [], 'No figures', true], month);
    assert.equal(column(cardOf(data, 'worth').charts[0], month).gap, true);
    assert.equal(cardOf(data, 'groups').stack.rows.find(row => row.month === month).gap, true);
    assert.deepEqual(cardOf(data, 'debt').charts.map(chart => column(chart, month).gap), [true, true]);
  }
  assert.deepEqual(tableRow(earning.tables[0], 'Jun 2026'), ['No figures', '', '', '']);
  // The months in the sheet are fully there, and the totals are of those months only.
  assert.equal(bar(earning.charts[0], '2026-11', 'spending').amount, '59.20');
  assert.equal(earning.lines[0].text, 'Over the 4 months with figures: income \u00a30, spending \u00a359, left over \u2212\u00a359.');
  // The balance still starts from the checkpoint, so net worth in the sheet's months is right.
  assert.equal(bar(cardOf(data, 'worth').charts[0], '2026-08', 'net').amount, (1000 - 120.5 + 2100 - 92 - 400 - 15).toFixed(2));
  assert.equal(bar(cardOf(data, 'worth').charts[0], '2026-11', 'net').amount, (1000 - 120.5 + 2100 - 92 - 400 - 15 - 54.2 - 5).toFixed(2));
  assert.equal(cardOf(data, 'worth').lines.length, 2, 'the sheet\u2019s own months have no gap between them, so the split is made');
});

test('a month that has left the sheet is read from the reports, as they were written, and the page says where it came from', () => {
  const w = windowed();
  w.prune();
  w.write([w.june(), w.july(), w.worthOf('2026-06', '879.50', '400.00'), w.worthOf('2026-07', '2887.50', '415.00')]);
  const data = w.insights();
  assert.deepEqual(data.notes, [{ tone: '', text: 'Months that have left the sheet come from the report generated 19 Nov 2026, 12:30.' }]);
  const earning = cardOf(data, 'earning');
  assert.deepEqual(earning.charts[0].columns.map(entry => entry.gap), [false, false, false, false, false, false]);
  assert.deepEqual(['income', 'spending', 'left'].map(key => bar(earning.charts[0], '2026-06', key).amount), ['0.00', '120.50', '-120.50']);
  assert.deepEqual(['income', 'spending', 'left'].map(key => bar(earning.charts[0], '2026-07', key).amount), ['2100.00', '107.00', '1993.00']);
  assert.equal(earning.lines[0].text, 'Over 6 months: income \u00a32,100, spending \u00a3287, left over \u00a31,813.');
  // The report's categories are the groups, and its cost-of-debt row is the cost of debt.
  const groups = cardOf(data, 'groups');
  assert.deepEqual(groups.stack.rows.find(row => row.month === '2026-07').segments.map(part => [part.label, part.text]), [['Food', '\u00a392'], ['Cost of debt', '\u00a315']]);
  const [owedChart, costChart] = cardOf(data, 'debt').charts;
  assert.deepEqual(['2026-06', '2026-07', '2026-11'].map(month => bar(costChart, month, 'cost').amount), ['0.00', '15.00', '5.00']);
  assert.deepEqual(['2026-06', '2026-07', '2026-11'].map(month => bar(owedChart, month, 'owed').amount), ['400.00', '415.00', '420.00']);
  // Net worth: the report's month ends, then the sheet's own.
  const worth = cardOf(data, 'worth');
  assert.deepEqual(WINDOW.map(month => bar(worth.charts[0], month, 'net').amount), ['479.50', '2472.50', '2472.50', '2472.50', '2472.50', '2413.30']);
  assert.equal(worth.lines[0].text, 'Net worth rose by \u00a31,934 between the end of Jun 2026 and today, 19 Nov, to \u00a32,413.');
  // What changed compares November with the average of all five earlier months, the report's two included.
  assert.deepEqual(cardOf(data, 'changes').lists[0].rows.map(row => row.text), ['Food \u00a354, \u00a311 more than your usual \u00a343', 'Cost of debt \u00a35, \u00a32 more than your usual \u00a33']);
  assert.deepEqual(cardOf(data, 'changes').lists[1].rows, []);
});

test('payees and people cover the months still in the sheet, and the card says that earlier months are not in them', () => {
  const w = windowed();
  w.prune();
  w.write([w.june(), w.july()]);
  const people = cardOf(w.insights(), 'people');
  assert.equal(people.sub, '\u00a359 spent in Aug 2026 to Nov 2026. Payees and people are kept month by month only while a month is in the sheet, so earlier months are not in these two lists.');
  assert.deepEqual(people.lists[0].rows.map(row => [row.text, row.amount_text, row.share_text]), [['Corner Shop', '\u00a354', '92%'], ['No payee recorded', '\u00a35', '8%']]);
});

test('a report for one month and not the next: the month between is a gap, and the split of net worth is left out', () => {
  const w = windowed();
  w.prune();
  w.write([w.june(), w.worthOf('2026-06', '879.50', '400.00'), w.worthOf('2026-07', '2887.50', '415.00')]);
  const data = w.insights();
  assert.equal(data.notes[0].text, 'No figures for Jul 2026: it has left the sheet and there is no report for it. It is marked as a gap, not drawn as zero. Sync from your machine to bring it back.');
  const chart = cardOf(data, 'earning').charts[0];
  assert.deepEqual(chart.columns.map(entry => entry.gap), [false, true, false, false, false, false]);
  // Net worth has July from its own report.
  assert.equal(column(cardOf(data, 'worth').charts[0], '2026-07').gap, false);
  assert.equal(cardOf(data, 'worth').lines[1].text, 'How much of that came from saving is left out: a month in between has no income and spending figures.');
  // And the other way round: income and spending are there, net worth is not.
  const other = windowed();
  other.prune();
  other.write([other.june(), other.july(), other.worthOf('2026-06', '879.50', '400.00')]);
  const notes = other.insights().notes.map(note => note.text);
  assert.equal(notes.includes('No net worth for Jul 2026 in the report. The next sync works it out.'), true);
  assert.equal(column(cardOf(other.insights(), 'worth').charts[0], '2026-07').gap, true);
});

test('a report made in another currency is not mixed in: its months are gaps, and the sentence says which currency it is in', () => {
  const w = windowed();
  w.prune();
  w.write([w.monthly('2026-06', '0.00', '140.00', '-140.00', [], 'EUR'), w.monthly('2026-07', '2400.00', '120.00', '2280.00', [], 'EUR')]);
  const data = w.insights();
  assert.equal(data.notes[0].text, 'No figures for Jun 2026 and Jul 2026: they have left the sheet and the report for them is in EUR, not GBP. They are marked as a gap, not drawn as zero. Sync from your machine to bring them back.');
  assert.deepEqual(cardOf(data, 'earning').charts[0].columns.slice(0, 2).map(entry => entry.gap), [true, true]);
});

test('an old report is said to be old, and months before the first report are not drawn', () => {
  const w = windowed();
  w.prune();
  w.write([w.july(), w.worthOf('2026-07', '2887.50', '415.00')]);
  // The report starts in July: June is before the records, not a gap.
  let data = w.insights();
  assert.deepEqual(cardOf(data, 'earning').charts[0].columns.map(entry => entry.month), WINDOW.slice(1));
  assert.deepEqual(data.notes.map(note => note.text), ['Months that have left the sheet come from the report generated 19 Nov 2026, 12:30.', 'Records start in July 2026, so 5 months are shown.']);
  // Nine days later the report is old.
  w.clock.now = Date.parse('2026-11-28T12:00:00Z');
  const token = w.runtime.ctx.createSession_().token;
  data = w.runtime.get({ action: 'view_insights', token }).data;
  assert.deepEqual(data.notes[0], { tone: 'warn', text: 'Months that have left the sheet come from the report generated 19 Nov 2026, 12:30. This report is more than 7 days old. Sync from your machine to bring it up to date.' });
});

// ── How it is served ──────────────────────────────────────────────────────────

test('view_insights is a GET behind sign-in that writes nothing to the sheet, is never stale, and reads each tab at most once', () => {
  const w = book();
  assert.equal(w.runtime.post({ action: 'view_insights' }).error, 'unknown_action');
  assert.equal(w.runtime.anon.get({ action: 'view_insights' }).error, 'auth');
  // A change has just been saved: nothing read before it is remembered.
  w.runtime.ctx.bumpDataVersion_();
  const tabs = w.runtime.sheets.filter(sheet => sheet.name !== 'audit_access');
  const before = Object.fromEntries(tabs.map(sheet => [sheet.name, [sheet.reads, sheet.writes]]));
  const puts = w.runtime.cache.puts.length, version = w.runtime.ctx.dataVersion_();
  const first = w.insights('12m');
  for (const sheet of tabs) {
    assert.ok(sheet.reads - before[sheet.name][0] <= 1, `${sheet.name} was read ${sheet.reads - before[sheet.name][0]} times`);
    assert.equal(sheet.writes, before[sheet.name][1], sheet.name + ' was written');
  }
  assert.deepEqual(w.runtime.sheets.filter(sheet => sheet.name !== 'audit_access').map(sheet => sheet.name).sort(), tabs.map(sheet => sheet.name).sort(), 'no tab was made');
  // Since 0.47 the answer and its tabs are kept until the next change: one entry for the answer.
  assert.equal(w.runtime.cache.puts.slice(puts).filter(put => put.key.includes('view_insights')).length, 1);
  assert.ok(w.runtime.cache.puts.slice(puts).every(put => /^lg:[qt]:/.test(put.key)));
  assert.equal(w.runtime.ctx.dataVersion_(), version);
  // A cell changed by hand in the sheet shows at the next request.
  const sheet = w.runtime.sheets.find(entry => entry.name === 'transactions');
  const amount = sheet.rows[0].indexOf('to_amount');
  const pay = sheet.rows.findIndex(row => row[amount] === 2200 || row[amount] === '2200');
  sheet.rows[pay][amount] = 2300;
  w.runtime.ctx.forgetTransactions_();
  assert.equal(bar(cardOf(w.insights('12m'), 'earning').charts[0], '2026-12', 'income').amount, '2300.00');
  assert.equal(bar(cardOf(first, 'earning').charts[0], '2026-12', 'income').amount, '2200.00');
  assert.equal(w.runtime.get({ action: 'ping' }).data.version, '0.48');
});

test('a year of months is answered well inside the time a request has, from a sheet holding its window', () => {
  // Four months of 150 transactions each, in two currencies.
  const rows = [];
  for (const month of ['2026-09', '2026-10', '2026-11', '2026-12']) {
    for (let n = 0; n < 150; n++) rows.push([n % 3 === 0 ? 'eating-out' : 'groceries', n % 2 === 0 ? 'bank' : 'hdfc', null, 5 + n, `${month}-${String(n % 20 + 1).padStart(2, '0')}T12:00`, 'Shop ' + (n % 12)]);
  }
  const w = book({ rows, valuations: [] });
  const started = process.hrtime.bigint();
  const data = w.insights('12m');
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  assert.equal(cardOf(data, 'earning').charts[0].columns.length, 4);
  assert.ok(ms < 2000, `view_insights took ${ms.toFixed(0)} ms for 600 transactions`);
  assert.ok(JSON.stringify(data).length < 60000, 'the answer stays small');
});
