// Version 0.94: Year in review, a view of Insights. Everything here is
// invented: a bank account, a card and a loan, from July 2025.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const saved = response => { assert.equal(response.ok, true, JSON.stringify(response).slice(0, 400)); return response.data; };
const strip = node => Object.fromEntries(node.stats.map(stat => [stat.label, [stat.text, stat.note]]));

function world(today) {
  const runtime = gasRuntime({ clock: { now: Date.parse(today + 'T12:00:00Z') } });
  const post = body => saved(runtime.post(body));
  post({ action: 'seed_lookups' });
  const account = fields => post({ action: 'create_account', institution: '', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2025-07-01', ...fields }).id;
  const bank = account({ name: 'Harbour Bank', subtype_key: 'current', opening_balance: '1000' }), loan = account({ name: 'Car loan', subtype_key: 'personal-loan', opening_balance: '-3000' });
  const tx = (subcategory_key, day, fields) => post({ action: 'create_transaction', subcategory_key, occurred_at: day + 'T10:00', ...fields });
  const month = (m, { pay = 2000, food = 500, repaid = 200, interest = 20 } = {}) => {
    tx('monthly-pay', m + '-01', { to_account_id: bank, to_amount: String(pay) });
    tx('groceries', m + '-02', { from_account_id: bank, from_amount: String(food) });
    tx('interest-charged', m + '-03', { from_account_id: loan, from_amount: String(interest) });
    tx('debt-repayment', m + '-04', { from_account_id: bank, to_account_id: loan, from_amount: String(repaid), to_amount: String(repaid) });
  };
  const view = (span = '', name = 'year') => saved(runtime.get({ action: 'view_insight', view: name, span }));
  return { runtime, post, tx, bank, loan, month, view };
}

test('the first year is measured from its first month end: opening balances are no gain, and interest and borrowing take away from what was cleared', () => {
  const w = world('2025-12-20');
  for (const m of ['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12']) w.month(m);
  w.tx('borrowing', '2025-10-10', { from_account_id: w.loan, to_account_id: w.bank, from_amount: '100', to_amount: '100' });
  const data = w.view(), node = data.nodes.year;
  assert.deepEqual([data.span, data.spans.length, data.spans[0].label, node.title], ['y2025', 1, '2025 so far', '2025 so far in review']);
  // Six months: 6 × 2,000 in; 6 × (500 + 20) spent. From the end of July, five months: 5 × (200 − 20) − 100 borrowed = 800 less owed;
  // net worth 5 × (2,000 − 520) = 7,400 (borrowing changes neither).
  assert.deepEqual(strip(node), { Income: ['£12,000', ''], Spending: ['£3,120', 'Most on Food, 96%'], 'Debt cleared': ['£800', 'Since the end of Jul 2025'], 'Interest and fees': ['£120', 'Counted in Spending'], 'Net worth': ['+£7,400', 'Since the end of Jul 2025'] });
  assert.equal(node.headline, 'In 2025 £12,000 came in and £3,120 was spent, so you kept £8,880. Net worth rose £7,400 and you owe £800 less.');
  assert.deepEqual([node.table.rows.length, node.table.rows[0].drill, typeof data.nodes['year/2025-07'].headline], [6, 'year/2025-07', 'string']);
});

test('in January it opens on the year just ended, whole; this year can be chosen and is measured from the end of December', () => {
  const w = world('2027-01-10');
  w.month('2025-12'); w.month('2026-03'); w.month('2026-11', { repaid: 50, interest: 70 });
  w.month('2027-01', { pay: 100, food: 300, repaid: 0.5, interest: 30 });
  const data = w.view(), node = data.nodes.year;
  assert.deepEqual([data.span, data.spans.map(span => span.label)], ['y2026', ['2027 so far', '2026', '2025']]);
  assert.equal(data.sub, 'Jan 2026 to Dec 2026, in GBP.');
  // 4,000 in; 520 + 570 spent. Owed: −180 and +20 = 160 less. Net worth 4,000 − 1,090 = 2,910.
  assert.deepEqual(strip(node), { Income: ['£4,000', ''], Spending: ['£1,090', 'Most on Food, 92%'], 'Debt cleared': ['£160', 'Since the end of Dec 2025'], 'Interest and fees': ['£90', 'Counted in Spending'], 'Net worth': ['+£2,910', 'Since the end of Dec 2025'] });
  assert.equal(node.table.rows.length, 12);
  const now = w.view('y2027').nodes.year;
  assert.deepEqual([strip(now)['Debt added'], strip(now)['Net worth']], [['£30', 'Since the end of Dec 2026'], ['\u2212£230', 'Since the end of Dec 2026']]);
  assert.equal(now.headline, 'In 2027 £100 came in and £330 was spent, £230 more than came in. Net worth fell £230 and you owe £30 more.');
  // December: the year itself is the first choice again.
  assert.equal(world('2027-02-01').view().span, 'y2027');
});

test('a period of another view is answered with a year, and a year that is over can be chosen for every view', () => {
  const w = world('2027-01-10');
  w.month('2026-03'); w.month('2027-01');
  assert.equal(w.view('6m').span, 'y2026');
  assert.equal(w.view('y1999').span, 'y2026');
  const food = w.view('y2026', 'categories');
  assert.deepEqual([food.span, food.spans.at(-1).label, food.spans.at(-2).label, food.nodes.categories.stats[0].text], ['y2026', '2026', 'This year', '£520']);
  assert.equal(w.view('y2027', 'categories').span, '6m', 'this year is "This year" there');
  for (const name of ['flow', 'split', 'beneficiaries', 'payees', 'worth', 'debt', 'changes']) assert.equal(w.view('y2026', name).span, 'y2026', name);
});

test('a year with one month end says it needs two; an empty book says how to start', () => {
  const w = world('2026-12-20');
  w.month('2026-12');
  assert.deepEqual(strip(w.view().nodes.year)['Net worth'], ['\u2013', 'Needs two month ends']);
  assert.equal(world('2026-12-20').view().empty, true);
});
