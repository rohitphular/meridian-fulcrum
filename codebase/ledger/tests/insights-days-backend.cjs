// Version 0.41, server side: view_insights over a period of days. The four
// short periods (the last 7 days, last week, the last 30 days, last month):
// which days each covers at a week start, a month end and a year change, how
// it is cut into days or weeks, and every figure checked against a
// calculation made here from the list of transactions, each at its own day's
// rate.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

// ── The book ──────────────────────────────────────────────────────────────────

// Gold rates: units of each currency per gram on a day. £1 is 105, then 120,
// then 115 rupees.
const RATES = [
  ['2026-10-01', 72, 7560],
  ['2026-11-20', 71, 8520],
  ['2026-12-10', 71, 8165],
];
const TODAY = '2026-12-23';   // a Wednesday

// name → [subtype, currency, opening balance]
const ACCOUNTS = {
  bank: ['current', 'GBP', 1000],
  hdfc: ['savings', 'INR', 100000],
  card: ['credit-card', 'GBP', -200],
};
const KINDS = { 'monthly-pay': 'income', groceries: 'spending', 'eating-out': 'spending', electronics: 'spending', 'interest-charged': 'spending', 'debt-repayment': 'transfer' };

// [subcategory, from, to, amount, when, payee, who for]
const T = [
  ['monthly-pay', null, 'bank', 2000, '2026-11-01T09:00', 'Acme'],            // a Sunday: a week of one day
  ['groceries', 'bank', null, 200, '2026-11-07T18:00', 'Tesco'],
  ['groceries', 'hdfc', null, 3000, '2026-11-10T12:00', 'Big Bazaar'],         // at 105: £28.57
  ['groceries', 'hdfc', null, 3000, '2026-11-22T12:00', 'Big Bazaar'],         // at 120: £25.00
  ['interest-charged', 'card', null, 8.5, '2026-11-30T10:00'],                 // a Monday, the month's last day
  ['monthly-pay', null, 'bank', 2200, '2026-12-01T09:00', 'Acme'],
  ['groceries', 'bank', null, 90.4, '2026-12-03T18:00', 'Tesco'],
  ['eating-out', 'card', null, 145, '2026-12-11T20:00', 'Dishoom'],
  ['groceries', 'hdfc', null, 4000, '2026-12-12T12:00', 'Big Bazaar'],         // at 115: £34.78
  ['debt-repayment', 'bank', 'card', 100, '2026-12-14T10:00'],                 // a Monday
  ['electronics', 'bank', null, 399, '2026-12-19T16:00', 'Currys', ['aryan']],
  ['interest-charged', 'card', null, 7.77, '2026-12-20T23:30'],                // a Sunday, late
  ['groceries', 'bank', null, 12, '2026-12-23T08:00', 'Tesco'],                // today
];

// ── The calculation made here ─────────────────────────────────────────────────

const pence = n => Math.round(n * 100 + (n < 0 ? -1e-7 : 1e-7)) / 100;
const rateOn = day => RATES.filter(([on]) => on <= day).at(-1);
const inGbp = (amount, name, day) => (ACCOUNTS[name][1] === 'GBP' ? amount : amount * rateOn(day)[1] / rateOn(day)[2]);
const sum = list => pence(list.reduce((total, n) => total + n, 0));
const dayOf = row => row[4].slice(0, 10);
const worth = row => pence(inGbp(row[3], row[1] ?? row[2], dayOf(row)));
const within = (from, to) => T.filter(row => dayOf(row) >= from && dayOf(row) <= to);
const income = (from, to) => sum(within(from, to).filter(row => KINDS[row[0]] === 'income').map(worth));
const spending = (from, to) => sum(within(from, to).filter(row => KINDS[row[0]] === 'spending').map(worth));
const balance = (name, on) => pence(ACCOUNTS[name][2] + T.filter(row => dayOf(row) <= on).reduce((total, row) => total + (row[2] === name ? row[3] : 0) - (row[1] === name ? row[3] : 0), 0));
const netWorth = on => sum(Object.keys(ACCOUNTS).map(name => pence(inGbp(balance(name, on), name, on))));
const owed = on => pence(-balance('card', on));
const money = n => n.toFixed(2);
const pounds = n => (n < 0 ? '\u2212' : '') + '\u00a3' + Math.abs(n).toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const plus = (day, count) => new Date(Date.parse(day + 'T00:00:00Z') + count * 86400000).toISOString().slice(0, 10);
const daysOf = (from, to) => { const days = []; for (let day = from; day <= to; day = plus(day, 1)) days.push(day); return days; };
// A piece's first and last day, from its key.
const ends = key => (key.length === 10 ? [key, key] : key.split('/'));

// ── The server ────────────────────────────────────────────────────────────────

function book({ rows = T, now = TODAY + 'T12:00:00Z' } = {}) {
  const clock = { now: Date.parse(now) };
  const runtime = gasRuntime({ clock });
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  post({ action: 'seed_lookups' });
  const sheet = runtime.ctx.ratesSheet_();
  RATES.forEach(([rate_on, gbp, inr], n) => {
    [['GBP', gbp], ['INR', inr]].forEach(([currency_code, rate], m) => {
      const row = { rate_on, currency_code, rate, source: 'script', id: '00000000-0000-4000-8000-' + String(n * 2 + m).padStart(12, '0'), created_at: rate_on + 'T00:00:00.000Z', updated_at: rate_on + 'T00:00:00.000Z', deleted_at: '' };
      sheet.rows.push(sheet.rows[0].map(header => row[header] ?? ''));
    });
  });
  runtime.ctx.bumpDataVersion_();
  const ids = {};
  for (const [name, [subtype_key, currency_code, opening]] of Object.entries(ACCOUNTS)) {
    ids[name] = post({ action: 'create_account', name, institution: '', subtype_key, currency_code, ownership_percent: '100', tracking_from: '2026-10-01', opening_balance: String(opening) }).id;
  }
  for (const [sub, from, to, amount, at, payee, who] of rows) {
    post({ action: 'create_transaction', subcategory_key: sub, occurred_at: at,
      ...(from === null ? {} : { from_account_id: ids[from], from_amount: String(amount) }),
      ...(to === null ? {} : { to_account_id: ids[to], to_amount: String(amount) }),
      ...(payee === undefined ? {} : { payee_name: payee }), ...(who === undefined ? {} : { beneficiaries: who }) });
  }
  const insights = (span = '') => { const response = runtime.get({ action: 'view_insights', ...(span === '' ? {} : { span }) }); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  return { runtime, clock, post, ids, insights };
}

const cardOf = (data, key) => data.cards.find(card => card.key === key);
// The pieces a period was cut into: the net worth chart always has them all.
const keysOf = data => cardOf(data, 'worth').charts[0].columns.map(column => column.month);
const barOf = (chart, key, name) => chart.columns.find(column => column.month === key).bars.find(entry => entry.key === name);

let shared = null;
const world = () => (shared ??= book());
const SHORT = ['7d', 'last_week', '30d', 'last_month'];

// Every figure of a short period against the calculation made here.
function checkFigures(data, keys) {
  const earning = cardOf(data, 'earning').charts[0], net = cardOf(data, 'worth').charts[0], debt = cardOf(data, 'debt').charts;
  for (const key of keys) {
    const [from, to] = ends(key);
    assert.equal(barOf(earning, key, 'income').amount, money(income(from, to)), key + ' income');
    assert.equal(barOf(earning, key, 'spending').amount, money(spending(from, to)), key + ' spending');
    assert.equal(barOf(net, key, 'net').amount, money(netWorth(to)), key + ' net worth');
    assert.equal(barOf(debt[0], key, 'owed').amount, money(owed(to)), key + ' owed');
  }
  const [first] = ends(keys[0]), [, last] = ends(keys.at(-1));
  const table = cardOf(data, 'earning').tables[0];
  assert.deepEqual(table.rows.at(-1).cells.slice(0, 2).map(cell => cell.text), [pounds(income(first, last)), pounds(spending(first, last))]);
  // The pieces add up to the period: nothing counted twice, nothing dropped.
  assert.equal(sum(keys.map(key => spending(...ends(key)))), spending(first, last));
}

// ── Which days ────────────────────────────────────────────────────────────────

test('the periods offered: the four short ones first, then the three of months, and six months still the default', () => {
  const data = world().insights();
  assert.deepEqual(data.spans.map(option => [option.value, option.label]), [
    ['7d', 'Last 7 days'], ['last_week', 'Last week'], ['30d', 'Last 30 days'], ['last_month', 'Last month'],
    ['6m', 'Last 6 months'], ['12m', 'Last 12 months'], ['year', 'This year'],
  ]);
  assert.equal(data.span, '6m');
  for (const span of SHORT) {
    const other = world().insights(span);
    assert.equal(other.span, span);
    assert.deepEqual(other.spans.filter(option => option.selected).map(option => option.value), [span]);
    // The same six questions, in the same order.
    assert.deepEqual(other.cards.map(card => card.key), ['earning', 'groups', 'changes', 'people', 'worth', 'debt']);
  }
  for (const span of ['7D', 'last-week', 'lastweek', '30', 'toString']) assert.equal(world().insights(span).span, '6m', span);
});

test('the first and last day of each period: at a week start and end, a month end, a leap day and over the new year', () => {
  const { ctx } = world().runtime;
  const spans = Object.fromEntries(ctx.insightSpans_().map(span => [span.value, span]));
  const days = (span, today) => { const range = ctx.insightDays_(spans[span], today); return [range.from, range.to]; };
  // Last week is the calendar week before this one, Monday to Sunday,
  // whichever day of this week today is.
  assert.deepEqual(days('last_week', '2026-12-23'), ['2026-12-14', '2026-12-20']);   // a Wednesday
  assert.deepEqual(days('last_week', '2026-12-21'), ['2026-12-14', '2026-12-20']);   // a Monday: the week that ended yesterday
  assert.deepEqual(days('last_week', '2026-12-20'), ['2026-12-07', '2026-12-13']);   // a Sunday: this week is not over
  assert.deepEqual(days('last_week', '2027-01-01'), ['2026-12-21', '2026-12-27']);   // a Friday: wholly in the old year
  assert.deepEqual(days('last_week', '2027-01-06'), ['2026-12-28', '2027-01-03']);   // a week across the new year
  assert.deepEqual(days('last_week', '2028-03-06'), ['2028-02-28', '2028-03-05']);   // across a leap day
  // Seven and thirty days, today the last of them.
  assert.deepEqual(days('7d', '2026-12-23'), ['2026-12-17', '2026-12-23']);
  assert.deepEqual(days('7d', '2027-01-03'), ['2026-12-28', '2027-01-03']);
  assert.deepEqual(days('7d', '2026-03-03'), ['2026-02-25', '2026-03-03']);
  assert.deepEqual(days('7d', '2028-03-03'), ['2028-02-26', '2028-03-03']);          // a leap year
  assert.deepEqual(days('30d', '2026-12-23'), ['2026-11-24', '2026-12-23']);
  assert.deepEqual(days('30d', '2027-01-15'), ['2026-12-17', '2027-01-15']);
  assert.deepEqual(days('30d', '2026-03-31'), ['2026-03-02', '2026-03-31']);
  // Last month is the calendar month before this one, whole.
  assert.deepEqual(days('last_month', '2026-12-23'), ['2026-11-01', '2026-11-30']);
  assert.deepEqual(days('last_month', '2026-12-01'), ['2026-11-01', '2026-11-30']);
  assert.deepEqual(days('last_month', '2026-12-31'), ['2026-11-01', '2026-11-30']);
  assert.deepEqual(days('last_month', '2027-01-15'), ['2026-12-01', '2026-12-31']);
  assert.deepEqual(days('last_month', '2026-03-31'), ['2026-02-01', '2026-02-28']);
  assert.deepEqual(days('last_month', '2028-03-31'), ['2028-02-01', '2028-02-29']);
  for (const span of ['7d', 'last_week']) assert.equal(ctx.insightPieces_(spans[span], '2026-12-23').length, 7, span);
  assert.equal(daysOf(...days('30d', '2026-12-23')).length, 30);
});

test('seven days are drawn day by day; thirty days and a month week by week, Monday to Sunday, the first and last week cut to the period', () => {
  const { ctx } = world().runtime;
  const spans = Object.fromEntries(ctx.insightSpans_().map(span => [span.value, span]));
  assert.deepEqual(Array.from(ctx.insightPieces_(spans['7d'], '2027-01-02')), daysOf('2026-12-27', '2027-01-02'));
  assert.deepEqual(Array.from(ctx.insightPieces_(spans['30d'], '2026-12-23')),
    ['2026-11-24/2026-11-29', '2026-11-30/2026-12-06', '2026-12-07/2026-12-13', '2026-12-14/2026-12-20', '2026-12-21/2026-12-23']);
  // November 2026 starts on a Sunday and ends on a Monday: a week of one day at each end.
  assert.deepEqual(Array.from(ctx.insightPieces_(spans.last_month, '2026-12-23')),
    ['2026-11-01', '2026-11-02/2026-11-08', '2026-11-09/2026-11-15', '2026-11-16/2026-11-22', '2026-11-23/2026-11-29', '2026-11-30']);
  // February 2027 is four whole weeks, Monday 1st to Sunday 28th.
  assert.deepEqual(Array.from(ctx.insightPieces_(spans.last_month, '2027-03-10')),
    ['2027-02-01/2027-02-07', '2027-02-08/2027-02-14', '2027-02-15/2027-02-21', '2027-02-22/2027-02-28']);
  // Thirty days over the new year: every day is in exactly one piece.
  const pieces = Array.from(ctx.insightPieces_(spans['30d'], '2027-01-15'));
  assert.deepEqual(pieces.flatMap(key => daysOf(...ends(key))), daysOf('2026-12-17', '2027-01-15'));
  assert.equal(pieces[2], '2026-12-28/2027-01-03');
});

// ── The figures ───────────────────────────────────────────────────────────────

test('the last 7 days: one column a day, each day\u2019s income, spending, net worth and debt as worked out here', () => {
  const data = world().insights('7d');
  const keys = daysOf('2026-12-17', '2026-12-23');
  assert.deepEqual(keysOf(data), keys);
  assert.equal(data.sub, '17 Dec to 23 Dec 2026, in GBP, day by day. Today, 23 Dec, is not over.');
  assert.deepEqual(data.notes, []);
  checkFigures(data, keys);
  const earning = cardOf(data, 'earning');
  const column = earning.charts[0].columns.find(entry => entry.month === '2026-12-19');
  // Under a column: the weekday, then the date. In words: the day in full.
  assert.deepEqual([column.label, column.year, column.gap], ['Sat', '19 Dec', false]);
  assert.equal(column.text, 'Sat 19 Dec 2026: Income \u00a30, Spending \u00a3399, Left over \u2212\u00a3399');
  assert.equal(earning.charts[0].label, 'Income, spending and what was left over, day by day');
  assert.equal(earning.lines[0].text, 'Over 7 days: income \u00a30, spending ' + pounds(spending(keys[0], TODAY)) + ', left over ' + pounds(-spending(keys[0], TODAY)) + '.');
  assert.deepEqual(earning.tables[0].head, ['Day', 'Income', 'Spending', 'Left over', 'Savings rate']);
  assert.deepEqual(earning.tables[0].rows.map(row => row.label), ['Thu 17 Dec', 'Fri 18 Dec', 'Sat 19 Dec', 'Sun 20 Dec', 'Mon 21 Dec', 'Tue 22 Dec', 'Wed 23 Dec', 'Total']);
  // A transaction late on Sunday is Sunday's, and today's is in today's column.
  assert.equal(barOf(earning.charts[0], '2026-12-20', 'spending').amount, '7.77');
  assert.equal(barOf(earning.charts[0], '2026-12-23', 'spending').amount, '12.00');
});

test('last week: Monday to Sunday of the week before, a repayment to a card not taken off Left over', () => {
  const data = world().insights('last_week');
  const keys = daysOf('2026-12-14', '2026-12-20');
  assert.deepEqual(keysOf(data), keys);
  // The week is over, so nothing says today is unfinished.
  assert.equal(data.sub, '14 Dec to 20 Dec 2026, in GBP, day by day.');
  checkFigures(data, keys);
  const earning = cardOf(data, 'earning');
  assert.deepEqual(earning.charts[0].columns.map(column => column.label), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
  assert.equal(earning.lines[0].text, 'Over 7 days: income \u00a30, spending \u00a3407, left over \u2212\u00a3407.');
  assert.ok(earning.lines.some(line => line.text.startsWith('\u00a3100 paid to ')), JSON.stringify(earning.lines));
  // Today's transaction is not in last week.
  assert.equal(cardOf(data, 'people').sub, '\u00a3407 spent in 14 Dec to 20 Dec 2026.');
});

test('the last 30 days: week by week, a rupee amount at the rate of its own day', () => {
  const data = world().insights('30d');
  const keys = ['2026-11-24/2026-11-29', '2026-11-30/2026-12-06', '2026-12-07/2026-12-13', '2026-12-14/2026-12-20', '2026-12-21/2026-12-23'];
  assert.deepEqual(keysOf(data), keys);
  assert.equal(data.sub, '24 Nov to 23 Dec 2026, in GBP, week by week (Monday to Sunday). Today, 23 Dec, is not over.');
  checkFigures(data, keys);
  const chart = cardOf(data, 'earning').charts[0];
  // 145 on the card and 4,000 rupees at 115 to the pound.
  assert.equal(barOf(chart, keys[2], 'spending').amount, money(145 + 34.78));
  const column = chart.columns.find(entry => entry.month === keys[1]);
  assert.deepEqual([column.label, column.year], ['30 Nov', 'to 6 Dec']);
  assert.equal(column.text, '30 Nov to 6 Dec 2026: Income \u00a32,200, Spending \u00a399, Left over \u00a32,101');
  assert.equal(cardOf(data, 'earning').lines[0].text.startsWith('Over the 30 days from 24 Nov to 23 Dec 2026: income \u00a32,200, '), true);
  assert.deepEqual(cardOf(data, 'earning').tables[0].head.slice(0, 1), ['Week']);
  assert.deepEqual(cardOf(data, 'groups').stack.rows.map(row => row.label), ['24 Nov to 29 Nov', '30 Nov to 6 Dec', '7 Dec to 13 Dec', '14 Dec to 20 Dec', '21 Dec to 23 Dec']);
});

test('last month: the weeks of the calendar month add up, to the penny, to that month in the six-month view', () => {
  const data = world().insights('last_month');
  const keys = ['2026-11-01', '2026-11-02/2026-11-08', '2026-11-09/2026-11-15', '2026-11-16/2026-11-22', '2026-11-23/2026-11-29', '2026-11-30'];
  assert.deepEqual(keysOf(data), keys);
  assert.equal(data.sub, '1 Nov to 30 Nov 2026, in GBP, week by week (Monday to Sunday).');
  checkFigures(data, keys);
  const chart = cardOf(data, 'earning').charts[0];
  // The same 3,000 rupees twice: £28.57 at 105 on the 10th, £25.00 at 120 on the 22nd.
  assert.equal(barOf(chart, keys[2], 'spending').amount, '28.57');
  assert.equal(barOf(chart, keys[3], 'spending').amount, '25.00');
  // The month's first day is a Sunday and its last a Monday: each a column of its own.
  assert.equal(barOf(chart, '2026-11-01', 'income').amount, '2000.00');
  assert.equal(barOf(chart, '2026-11-30', 'spending').amount, '8.50');
  const month = world().insights('6m');
  const monthly = cardOf(month, 'earning').charts[0];
  for (const name of ['income', 'spending', 'left']) {
    assert.equal(money(sum(keys.map(key => Number(barOf(chart, key, name).amount)))), barOf(monthly, '2026-11', name).amount, name);
  }
  // The month's closing net worth and debt are the six-month view's own.
  assert.equal(barOf(cardOf(data, 'worth').charts[0], '2026-11-30', 'net').amount, barOf(cardOf(month, 'worth').charts[0], '2026-11', 'net').amount);
  assert.equal(barOf(cardOf(data, 'debt').charts[0], '2026-11-30', 'owed').amount, barOf(cardOf(month, 'debt').charts[0], '2026-11', 'owed').amount);
});

// ── What each card does with a short period ───────────────────────────────────

test('net worth and debt over days are measured from the evening before the period began, and the parts add up', () => {
  const data = world().insights('last_month');
  const before = netWorth('2026-10-31'), after = netWorth('2026-11-30');
  const worthCard = cardOf(data, 'worth');
  assert.equal(worthCard.sub, 'What you owned minus what you owed at the end of each week, at that day\u2019s exchange rate.');
  assert.equal(worthCard.needs_text, '');
  assert.equal(worthCard.lines[0].text, 'Net worth rose by ' + pounds(pence(after - before)) + ' between 31 Oct and 30 Nov, to ' + pounds(after) + '.');
  // Saving is the whole month's income less its spending, the first day's pay included.
  const saved = pence(income('2026-11-01', '2026-11-30') - spending('2026-11-01', '2026-11-30'));
  assert.ok(worthCard.lines[1].text.startsWith('+' + pounds(saved) + ' from saving (income minus spending since 31 Oct), and '), worthCard.lines[1].text);
  // The first row of the table is against the evening before, not a dash.
  assert.equal(worthCard.tables[0].rows[0].cells[1].text, '+' + pounds(pence(netWorth('2026-11-01') - before)));
  assert.deepEqual(worthCard.tables[0].head, ['Week', 'Net worth', 'Change']);
  const debt = cardOf(data, 'debt');
  assert.equal(debt.lines[0].text, 'You owe ' + pounds(owed('2026-11-30')) + ', ' + pounds(pence(owed('2026-11-30') - owed('2026-10-31'))) + ' more than on 31 Oct.');
  assert.equal(debt.lines[1].text, 'Interest and fees came to \u00a39 over the 30 days from 1 Nov to 30 Nov 2026.');
  assert.deepEqual(debt.charts.map(chart => chart.label), ['What was owed at the end of each week', 'Interest and fees in each week']);
  // Today's column closes at today's figures: the six-month view's own.
  const week = world().insights('7d'), months = world().insights('6m');
  assert.equal(barOf(cardOf(week, 'worth').charts[0], TODAY, 'net').amount, barOf(cardOf(months, 'worth').charts[0], '2026-12', 'net').amount);
  assert.equal(cardOf(week, 'worth').lines[0].text, 'Net worth fell by ' + pounds(pence(netWorth('2026-12-16') - netWorth(TODAY))) + ' between 16 Dec and today, 23 Dec, to ' + pounds(netWorth(TODAY)) + '.');
});

test('"What changed this month?" compares months: over days it says so plainly and draws nothing', () => {
  for (const span of SHORT) {
    const card = cardOf(world().insights(span), 'changes');
    assert.equal(card.needs_text, 'This compares a month with the average of the months before it, so it needs a period of months. Choose Last 6 months, Last 12 months or This year to see it.', span);
    assert.deepEqual([card.lists, card.charts, card.tables, card.lines, card.stack], [[], [], [], [], null], span);
  }
  // Over months it is what it was.
  assert.notEqual(cardOf(world().insights('6m'), 'changes').needs_text.startsWith('This compares a month'), true);
});

test('payees, people and categories cover exactly the days of the period', () => {
  const data = world().insights('7d');
  const people = cardOf(data, 'people');
  const total = spending('2026-12-17', TODAY);
  assert.equal(people.sub, pounds(total) + ' spent in 17 Dec to 23 Dec 2026.');
  assert.deepEqual(people.lists[0].rows.map(row => [row.label, row.amount_text]), [['Currys', '\u00a3399'], ['Tesco', '\u00a312'], ['No payee recorded', '\u00a38']]);
  assert.deepEqual(people.lists[1].rows.map(row => row.amount_text), ['\u00a3399', '\u00a320']);
  const groups = cardOf(data, 'groups');
  assert.equal(groups.sub, 'Spending by category. Each bar is one day, as long as its spending against the largest day.');
  assert.equal(groups.stack.label, 'Spending by category, day by day');
  assert.equal(groups.stack.rows.length, 7);
  assert.deepEqual(groups.tables[0].head, ['Day', 'Shopping', 'Food', 'Cost of debt', 'Total']);
  // A day with no spending is a bar of no length, not a gap: it is in the sheet.
  assert.deepEqual([groups.stack.rows[0].gap, groups.stack.rows[0].percent, groups.stack.rows[0].total_text], [false, '0.00', '\u00a30']);
});

test('a period in which nothing was recorded says so in place of a chart of nothing; net worth is still drawn', () => {
  const w = book({ now: '2027-02-20T12:00:00Z' });
  const data = w.insights('7d');
  assert.equal(data.empty, false);
  assert.equal(data.sub, '14 Feb to 20 Feb 2027, in GBP, day by day. Today, 20 Feb, is not over.');
  const earning = cardOf(data, 'earning');
  assert.equal(earning.needs_text, 'Nothing was recorded in 14 Feb to 20 Feb 2027.');
  assert.deepEqual([earning.charts, earning.tables, earning.lines, earning.legend], [[], [], [], []]);
  assert.equal(cardOf(data, 'groups').needs_text, 'No spending has been recorded in these days.');
  assert.equal(cardOf(data, 'groups').stack, null);
  assert.equal(cardOf(data, 'people').needs_text, 'No spending has been recorded in 14 Feb to 20 Feb 2027.');
  const worthCard = cardOf(data, 'worth');
  assert.equal(worthCard.charts[0].columns.length, 7);
  assert.equal(worthCard.lines[0].text, 'Net worth is the same as at 13 Feb: ' + pounds(netWorth('2027-02-20')) + '.');
  // Last month, January, likewise; over months the card is as it always was.
  assert.equal(cardOf(w.insights('last_month'), 'earning').needs_text, 'Nothing was recorded in 1 Jan to 31 Jan 2027.');
  assert.equal(cardOf(w.insights('6m'), 'earning').needs_text, '');
});

test('over the new year: the days, the weeks and last month are the old year\u2019s, named with both years', () => {
  const w = book({ now: '2027-01-02T12:00:00Z' });   // a Saturday
  const week = w.insights('7d');
  assert.deepEqual(keysOf(week), daysOf('2026-12-27', '2027-01-02'));
  assert.equal(week.sub, '27 Dec 2026 to 2 Jan 2027, in GBP, day by day. Today, 2 Jan, is not over.');
  assert.deepEqual(keysOf(w.insights('last_week')), daysOf('2026-12-21', '2026-12-27'));
  const month = w.insights('last_month');
  assert.deepEqual(keysOf(month), ['2026-12-01/2026-12-06', '2026-12-07/2026-12-13', '2026-12-14/2026-12-20', '2026-12-21/2026-12-27', '2026-12-28/2026-12-31']);
  assert.equal(month.sub, '1 Dec to 31 Dec 2026, in GBP, week by week (Monday to Sunday).');
  checkFigures(month, keysOf(month));
  const thirty = w.insights('30d');
  assert.equal(keysOf(thirty).at(-1), '2026-12-28/2027-01-02');
  assert.equal(thirty.sub, '4 Dec 2026 to 2 Jan 2027, in GBP, week by week (Monday to Sunday). Today, 2 Jan, is not over.');
  checkFigures(thirty, keysOf(thirty));
});

test('today is the book\u2019s own day: late on Sunday in London it is already Monday in India, and last week moves on', () => {
  const w = book();
  w.clock.now = Date.parse('2026-12-20T20:00:00Z');
  w.post({ action: 'update_setting', key: 'home_timezone', value: 'Europe/London' });
  assert.deepEqual(keysOf(w.insights('last_week')), daysOf('2026-12-07', '2026-12-13'));
  assert.equal(keysOf(w.insights('7d')).at(-1), '2026-12-20');
  w.post({ action: 'update_setting', key: 'home_timezone', value: 'Asia/Kolkata' });
  assert.deepEqual(keysOf(w.insights('last_week')), daysOf('2026-12-14', '2026-12-20'));
  assert.equal(keysOf(w.insights('7d')).at(-1), '2026-12-21');
});

test('a new sheet shows the empty state for a short period too, and asking for one writes nothing', () => {
  const w = book({ rows: [] });
  for (const span of SHORT) {
    const data = w.insights(span);
    assert.deepEqual([data.empty, data.cards, data.sub, data.span], [true, [], '', span]);
  }
  const full = world();
  const before = JSON.stringify(full.runtime.ctx.readTransactions_());
  SHORT.forEach(span => full.insights(span));
  assert.equal(JSON.stringify(full.runtime.ctx.readTransactions_()), before);
});

test('a period with only a repayment to a card has no income, spending or left over: the card says so and draws no empty chart', () => {
  const w = book({ rows: [T[0], ['debt-repayment', 'bank', 'card', 100, '2026-12-21T10:00']] });
  const data = w.insights('7d');
  const earning = cardOf(data, 'earning');
  assert.equal(earning.needs_text, 'No income or spending was recorded in 17 Dec to 23 Dec 2026.');
  assert.deepEqual([earning.charts, earning.tables, earning.legend], [[], [], []]);
  // What did happen is still said.
  assert.equal(earning.lines.length, 1);
  assert.ok(earning.lines[0].text.startsWith('\u00a3100 paid to '), earning.lines[0].text);
  // Debt: what is owed is drawn day by day; with no interest or fees there is a sentence and no second chart.
  const debt = cardOf(data, 'debt');
  assert.deepEqual(debt.charts.map(chart => chart.title), ['Total owed']);
  assert.equal(debt.lines[1].text, 'No interest or fees were recorded in these days.');
  assert.equal(debt.lines[0].text, 'You owe \u00a3100, \u00a3100 less than on 16 Dec.');
  // Over months the same book draws both charts, as it always did.
  assert.deepEqual(cardOf(w.insights('6m'), 'debt').charts.map(chart => chart.title), ['Total owed', 'Cost of debt']);
  assert.equal(cardOf(w.insights('6m'), 'earning').charts.length, 1);
});

test('a period that begins before the records is measured from what they begin with, never from nothing (1.16)', () => {
  // Tracked from 1 October; on 6 October the last 7 and 30 days begin in September.
  const w = book({ rows: [['groceries', 'bank', null, 200, '2026-10-01T18:00', 'Tesco']], now: '2026-10-06T12:00:00Z' });
  const start = sum(Object.entries(ACCOUNTS).map(([name, [, , opening]]) => pence(inGbp(opening, name, '2026-10-01')))), now = pence(netWorth('2026-10-06') - 200);
  for (const span of ['30d', '7d']) {
    const card = cardOf(w.insights(span), 'worth'), change = pence(now - start);
    const words = change === 0 ? 'Net worth is the same as at 1 Oct, when your records begin: ' + pounds(now) + '.'
      : 'Net worth ' + (change > 0 ? 'rose' : 'fell') + ' by ' + pounds(Math.abs(change)) + ' between 1 Oct, when your records begin, and today, 6 Oct, to ' + pounds(now) + '.';
    assert.equal(card.lines[0].text, words);
    assert.ok(card.charts[0].columns[0].gap, 'the days before are no figure, not zero');
    const first = card.tables[0].rows.find(row => row.cells[0].text !== 'No figure');
    assert.notEqual(first.cells[1].text, '\u2013', 'the first figure is compared with the start');
    assert.equal(w.insights(span).notes.some(note => /No net worth for/.test(note.text)), false);
    const view = w.runtime.get({ action: 'view_insight', view: 'worth', span });
    assert.equal(view.data.nodes.worth.headline, words);
    assert.ok(JSON.stringify(view.data.nodes.worth.stats).includes('Since 1 Oct'));
  }
});
