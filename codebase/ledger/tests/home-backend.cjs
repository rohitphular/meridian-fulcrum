// Task 11, server side: view_home. One fixture month with every kind of entry,
// and every figure on the screen asserted against a hand calculation.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime, API } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');   // a Monday; London is on GMT
const MONTH = '2026-11';                           // the fixture month; December is "next month"

// Rates in grams of gold: ₹37,000 on a November day is £321.74.
const GBP = 68.42, INR = 7868.30;

// The lookups seeded, rates from 1 November, a bank account, a savings
// account, one in rupees, a card, a loan and an investment.
function setup({ rates = true } = {}) {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  if (rates) {
    const sheet = runtime.ctx.ratesSheet_();
    const headers = sheet.rows[0];
    [['2026-11-01', 'GBP', GBP], ['2026-11-01', 'INR', INR]].forEach(([rate_on, currency_code, rate]) => {
      const row = { rate_on, currency_code, rate, source: 'script', id: 'x', created_at: 'x', updated_at: 'x', deleted_at: '' };
      sheet.rows.push(headers.map(h => row[h] ?? ''));
    });
    runtime.ctx.bumpDataVersion_();
  }
  const ids = {
    bank:    add(runtime, { name: 'Example Bank', opening_balance: '5000' }),
    savings: add(runtime, { name: 'Marcus', subtype_key: 'savings', opening_balance: '250' }),
    rupees:  add(runtime, { name: 'HDFC', subtype_key: 'savings', currency_code: 'INR', opening_balance: '0' }),
    card:    add(runtime, { name: 'Barclaycard', subtype_key: 'credit-card', opening_balance: '-683' }),
    loan:    add(runtime, { name: 'Lendable', subtype_key: 'personal-loan', opening_balance: '-1594' }),
    shares:  add(runtime, { name: 'Trading212', subtype_key: 'stocks-shares', opening_balance: '5000' }),
  };
  const post = body => { clock.now += 1000; return runtime.post(body); };
  return { runtime, clock, ids, post };
}
function add(runtime, fields) {
  const response = runtime.post({ action: 'create_account', name: 'Account', institution: '', subtype_key: 'current', currency_code: 'GBP',
    ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields });
  assert.equal(response.ok, true, JSON.stringify(response));
  return response.data.id;
}
const tab = (runtime, name) => runtime.sheets.find(sheet => sheet.name === name);
const saved = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
const home = (runtime, month = MONTH) => saved(runtime.get({ action: 'view_home', month }));
const on = (day, time = '12:00') => `${MONTH}-${day}T${time}`;
const income = (ids, key, amount, day, to = ids.bank) => ({ action: 'create_transaction', subcategory_key: key, to_account_id: to, to_amount: amount, occurred_at: on(day) });
const spend = (ids, key, amount, day, fields = {}) => ({ action: 'create_transaction', subcategory_key: key, from_account_id: ids.bank, from_amount: amount, occurred_at: on(day), ...fields });
const move = (key, from, to, amount, day) => ({ action: 'create_transaction', subcategory_key: key, from_account_id: from, from_amount: amount, to_account_id: to, to_amount: amount, occurred_at: on(day) });
const pence = text => Math.round(Number(text) * 100);
const tile = (data, key) => data.tiles.find(t => t.key === key);
const part = (data, key) => data.bar.parts.find(p => p.key === key);

// The brief's fixture month.
function fixture() {
  const s = setup();
  const { ids, post } = s;
  saved(post(income(ids, 'monthly-pay', '6400', '01')));
  saved(post(income(ids, 'rent-received', '37000', '05', ids.rupees)));
  saved(post(spend(ids, 'groceries', '250', '06')));
  saved(post(spend(ids, 'takeaway-delivery', '120', '07')));
  saved(post(spend(ids, 'rent', '1000', '02')));
  // To the loan: a repayment to a card is not Debt repaid since version 0.24 (count-once-backend.cjs).
  saved(post(move('debt-repayment', ids.bank, ids.loan, '500', '10')));
  saved(post(move('invest', ids.bank, ids.shares, '300', '11')));
  saved(post(move('investment-withdrawal', ids.shares, ids.bank, '100', '12')));
  saved(post(move('borrowing', ids.loan, ids.bank, '600', '13')));
  saved(post(move('move-money', ids.bank, ids.savings, '1000', '14')));
  const gone = saved(post(spend(ids, 'groceries', '999', '15'))).transaction;
  saved(post({ action: 'delete_transaction', id: gone.id, expected_updated_at: gone.updated_at }));
  // Ten minutes into the next month.
  saved(post(spend(ids, 'groceries', '50', '01', { occurred_at: '2026-12-01T00:10' })));
  return s;
}

test('the fixture month: income, spending, essential and discretionary, debt repaid, invested, borrowed and left over', () => {
  const { runtime } = fixture();
  const d = home(runtime);
  assert.deepEqual([d.month, d.title, d.display_currency, d.note], [MONTH, 'November 2026', 'GBP', '']);
  assert.deepEqual([tile(d, 'income').amount, tile(d, 'income').text, tile(d, 'income').label], ['6721.74', '£6,722', 'Income']);
  assert.deepEqual([tile(d, 'spending').amount, tile(d, 'spending').text], ['1370.00', '£1,370']);
  assert.deepEqual([d.essential.amount, d.discretionary.amount], ['1250.00', '120.00']);
  assert.deepEqual([tile(d, 'debt').amount, tile(d, 'debt').label], ['500.00', 'Debt repaid']);
  assert.deepEqual([tile(d, 'invest').amount, tile(d, 'invest').label], ['200.00', 'Invested']);
  assert.deepEqual(d.tiles.map(t => t.key), ['income', 'spending', 'debt', 'invest']);
  assert.deepEqual([d.borrowed.amount, d.borrowed.warning, d.borrowed.title], ['600.00', true, '£600 was borrowed this month.']);
  assert.ok(d.borrowed.detail.length > 20);
  assert.deepEqual([d.left_over.amount, d.left_over.text, d.left_over.label], ['4651.74', '£4,652', 'Left over']);
  assert.deepEqual([d.left_over.status, d.left_over.status_text, d.left_over.tone, d.left_over.status_icon], ['surplus', 'Surplus', 'pos', 'check']);
  // Borrowed is in no figure: 6,721.74 − 1,370 − 500 − 200, and nothing more.
  assert.equal(pence(d.left_over.amount), pence(tile(d, 'income').amount) - pence(tile(d, 'spending').amount) - pence(tile(d, 'debt').amount) - pence(tile(d, 'invest').amount));
  assert.deepEqual(d.where.split.map(piece => piece.text).join(''), 'Of £1,370 spent, £1,250 was essential and £120 discretionary.');
  assert.deepEqual(d.where.split.filter(piece => piece.strong).map(piece => piece.text), ['£1,250', '£120']);
});

test('where it went: Housing, Debt repaid, Food, Invested in that order, with shares of income and bar widths; move-money has no row', () => {
  const { runtime } = fixture();
  const rows = home(runtime).where.rows;
  assert.deepEqual(rows.map(row => [row.label, row.amount]), [['Housing', '1000.00'], ['Debt repaid', '500.00'], ['Food', '370.00'], ['Invested', '200.00']]);
  assert.deepEqual(rows.map(row => row.text), ['£1,000', '£500', '£370', '£200']);
  // Rent is 1,000 of 6,721.74: 14.9%, shown as 15%.
  assert.deepEqual(rows.map(row => row.share_text), ['15% of income', '7% of income', '6% of income', '3% of income']);
  assert.deepEqual(rows.map(row => row.bar), ['100.00', '50.00', '37.00', '20.00']);
  assert.deepEqual(rows.map(row => [row.tone, row.badge]), [['spending', ''], ['transfer', 'transfer'], ['spending', ''], ['transfer', 'transfer']]);
  assert.deepEqual(rows.map(row => row.icon), ['home', 'card', 'food', 'chart']);
  assert.equal(JSON.stringify(rows).toLowerCase().includes('move'), false);
});

test('the deleted spend and next month\'s spend are in no figure, and next month has only its own', () => {
  const { runtime } = fixture();
  const text = JSON.stringify(home(runtime));
  assert.equal(/999|2,369|1,420|1420/.test(text), false);
  const december = home(runtime, '2026-12');
  assert.deepEqual([tile(december, 'spending').amount, tile(december, 'income').amount, december.left_over.amount, december.count], ['50.00', '0.00', '-50.00', 1]);
  assert.deepEqual(december.where.rows.map(row => [row.label, row.amount]), [['Food', '50.00']]);
});

test('the bar: four parts with percentages of what was used and kept, adding up to 100', () => {
  const { runtime } = fixture();
  const bar = home(runtime).bar;
  assert.equal(bar.show, true);
  assert.deepEqual(bar.parts.map(p => [p.key, p.label, p.amount, p.show]), [['spending', 'Spending', '1370.00', true], ['debt', 'Debt repaid', '500.00', true], ['invest', 'Invested', '200.00', true], ['left', 'Left over', '4651.74', true]]);
  // 1,370 of 6,721.74 is 20.38%.
  assert.deepEqual(bar.parts.map(p => p.percent), ['20.38', '7.44', '2.98', '69.20']);
  assert.ok(Math.abs(bar.parts.reduce((sum, p) => sum + Number(p.percent), 0) - 100) < 0.05);
  assert.ok(bar.label.length > 10);
});

test('net worth is every active account today, as the Accounts screen adds it up, whichever month is shown', () => {
  const { runtime, ids, post } = fixture();
  const accounts = saved(runtime.get({ action: 'view_accounts' }));
  const d = home(runtime);
  assert.deepEqual([d.net_worth.amount, d.net_worth.text, d.net_worth.label], [accounts.net_worth.amount, accounts.net_worth.text, 'Net worth']);
  // By hand: bank 5000+6400−250−120−1000−500−300+100+600−1000−50 = 8880; savings 1250; card −683;
  // loan −1694; shares 5200; ₹37,000 at today's rate is £321.74.
  assert.equal(d.net_worth.amount, (8880 + 1250 - 683 - 1694 + 5200 + 321.74).toFixed(2));
  assert.equal(home(runtime, '2026-10').net_worth.amount, d.net_worth.amount);
  // A closed account is not in it.
  const savings = accounts.groups.flatMap(group => group.accounts).find(account => account.id === ids.savings);
  saved(post(move('move-money', ids.savings, ids.bank, '1250', '20')));
  const row = saved(runtime.get({ action: 'view_accounts' })).groups.flatMap(group => group.accounts).find(account => account.id === ids.savings);
  assert.ok(savings !== undefined && row !== undefined);
  saved(post({ action: 'close_account', id: ids.savings, updated_at: row.updated_at }));
  assert.equal(home(runtime).net_worth.amount, d.net_worth.amount);   // 1,250 moved to the bank first: nothing lost
});

test('a month with no income: shares are empty, never NaN or Infinity, and the month is short', () => {
  const { runtime, ids, post } = setup();
  saved(post(spend(ids, 'groceries', '80', '03')));
  saved(post(move('debt-repayment', ids.bank, ids.loan, '20', '04')));
  const d = home(runtime);
  assert.deepEqual(d.where.rows.map(row => [row.label, row.share_text, row.bar]), [['Food', '', '100.00'], ['Debt repaid', '', '25.00']]);
  assert.equal(/NaN|Infinity|null/.test(JSON.stringify({ ...d, safe: undefined, debt: undefined, quotes: undefined })), false);
  assert.deepEqual([d.left_over.amount, d.left_over.text, d.left_over.status, d.left_over.status_text, d.left_over.tone, d.left_over.status_icon], ['-100.00', '−£100', 'short', 'Short this month', 'neg', 'alert']);
  // Nothing is left, so the two uses fill the bar and Left over has no segment.
  assert.deepEqual(d.bar.parts.map(p => [p.key, p.show, p.percent]), [['spending', true, '80.00'], ['debt', true, '20.00'], ['invest', false, '0.00'], ['left', false, '0.00']]);
  assert.equal(part(d, 'left').text, '−£100');
  assert.deepEqual([d.borrowed.warning, d.borrowed.title, d.borrowed.detail], [false, '', '']);
});

// Paid on the 31st: until then the month is below zero, and that is not being short (1.19).
test('while this month\u2019s pay is still to come, Left over says so in place of short', () => {
  const { runtime, ids, post } = setup();
  saved(post({ ...spend(ids, 'groceries', '80', '03'), occurred_at: '2026-12-03T12:00' }));
  const left = () => { const d = home(runtime, '2026-12').left_over; return [d.text, d.tone, d.status, d.status_text, d.status_icon]; };
  const pay = more => saved(post({ action: 'create_recurring', name: 'Pay', frequency: 'monthly', start_on: '2026-12-01', end_on: '', subcategory_key: 'monthly-pay', to_account_id: ids.bank, amount: '2500', day_of_month: '31', ...more }));
  assert.deepEqual(left(), ['\u2212\u00a380', 'neg', 'short', 'Short this month', 'alert'], 'no pay is expected');
  pay();
  assert.deepEqual(left(), ['\u2212\u00a380', '', 'waiting', '\u00a32,500 pay to come on 31 Dec', 'calendar']);
  assert.match(JSON.stringify(home(runtime, '2026-12').left_over.info), /Pay and bills still to come are not in it/);
  // Pay that will not cover it leaves the month short.
  const big = saved(post({ ...spend(ids, 'groceries', '2500', '03'), occurred_at: '2026-12-03T13:00' })).transaction;
  assert.deepEqual(left().slice(1), ['neg', 'short', 'Short this month', 'alert']);
  saved(post({ action: 'delete_transaction', id: big.id, expected_updated_at: big.updated_at }));
  assert.equal(left()[2], 'waiting');
  // More left than gone is a surplus, pay or none.
  saved(post({ action: 'create_transaction', subcategory_key: 'monthly-pay', to_account_id: ids.bank, to_amount: '90', occurred_at: '2026-12-04T09:00' }));
  assert.equal(left()[2], 'surplus');
});

test('a month with nothing in it: zeros, no rows, no warning, and a sentence inviting the first entry', () => {
  const { runtime, ids, post } = setup();
  const d = home(runtime);
  assert.deepEqual(d.tiles.map(t => [t.amount, t.text]), [['0.00', '£0'], ['0.00', '£0'], ['0.00', '£0'], ['0.00', '£0']]);
  assert.deepEqual([d.left_over.amount, d.left_over.text, d.left_over.status, d.left_over.status_text, d.left_over.tone], ['0.00', '£0', '', '', '']);
  assert.deepEqual([d.count, d.bar.show, d.where.rows.length, d.where.split.length, d.borrowed.warning], [0, false, 0, 0, false]);
  assert.equal(d.bar.empty_text, 'Nothing recorded in November 2026 yet. Add the first transaction to see where the money goes.');
  assert.equal(d.bar.add_label, 'New transaction');
  assert.equal(/NaN|Infinity/.test(JSON.stringify(d)), false);
  // Only money moved between own accounts: still nothing to show, said differently.
  saved(post(move('move-money', ids.bank, ids.savings, '10', '03')));
  const moved = home(runtime);
  assert.deepEqual([moved.count, moved.bar.show, moved.where.rows.length], [1, false, 0]);
  assert.ok(moved.bar.empty_text.startsWith('No income, spending'));
});

test('borrowing alone raises the warning and changes no other figure; refinance, investment-move and adjustments appear nowhere', () => {
  const { runtime, ids, post } = setup();
  saved(post(income(ids, 'monthly-pay', '1000', '01')));
  const before = home(runtime);
  saved(post(move('borrowing', ids.loan, ids.bank, '600', '02')));
  saved(post(move('refinance', ids.loan, ids.card, '70', '03')));
  saved(post(move('move-money', ids.bank, ids.savings, '40', '04')));
  const adjustment = Object.values(runtime.ctx.categoryIndex_()).find(row => row.kind_key === 'adjustment' && row.to_scope_key !== '');
  saved(post({ action: 'create_transaction', subcategory_key: adjustment.subcategory_key, to_account_id: ids.bank, to_amount: '33', occurred_at: on('05') }));
  const d = home(runtime);
  assert.deepEqual(d.tiles, before.tiles);
  assert.deepEqual([d.left_over, d.where, d.bar.parts], [before.left_over, before.where, before.bar.parts]);
  assert.deepEqual([d.borrowed.amount, d.borrowed.warning], ['600.00', true]);
  assert.equal(d.left_over.amount, '1000.00');
});

test('a share too small to round to 1% reads <1%, never 0%', () => {
  const { runtime, ids, post } = setup();
  saved(post(income(ids, 'monthly-pay', '10000', '01')));
  saved(post(spend(ids, 'groceries', '40', '02')));
  saved(post(spend(ids, 'rent', '50', '03')));
  assert.deepEqual(home(runtime).where.rows.map(row => [row.label, row.share_text]), [['Housing', '1% of income'], ['Food', '<1% of income']]);
});

test('more withdrawn than invested: Invested is negative, has no row and no bar segment, and raises what is left over', () => {
  const { runtime, ids, post } = setup();
  saved(post(income(ids, 'monthly-pay', '1000', '01')));
  saved(post(move('invest', ids.bank, ids.shares, '50', '02')));
  saved(post(move('investment-withdrawal', ids.shares, ids.bank, '200', '03')));
  const d = home(runtime);
  assert.deepEqual([tile(d, 'invest').amount, tile(d, 'invest').text, d.left_over.amount], ['-150.00', '−£150', '1150.00']);
  assert.deepEqual(d.where.rows, []);
  assert.deepEqual([part(d, 'invest').show, part(d, 'invest').percent, part(d, 'left').percent], [false, '0.00', '100.00']);
});

test('display currency INR: every figure converts at each transaction\'s own rate, and left over is still income less the three uses', () => {
  const { runtime } = fixture();
  saved(runtime.post({ action: 'update_setting', key: 'display_currency', value: 'INR' }));
  const d = home(runtime);
  const rupees = pounds => Number((pounds * INR / GBP).toFixed(2));
  assert.equal(d.display_currency, 'INR');
  assert.equal(tile(d, 'income').amount, (rupees(6400) + 37000).toFixed(2));
  assert.equal(tile(d, 'spending').amount, (rupees(250) + rupees(120) + rupees(1000)).toFixed(2));
  assert.equal(tile(d, 'debt').amount, rupees(500).toFixed(2));
  assert.equal(tile(d, 'invest').amount, (rupees(300) - rupees(100)).toFixed(2));
  assert.equal(d.borrowed.amount, rupees(600).toFixed(2));
  assert.equal(d.essential.amount, (rupees(250) + rupees(1000)).toFixed(2));
  assert.equal(d.discretionary.amount, rupees(120).toFixed(2));
  assert.equal(pence(d.left_over.amount), pence(tile(d, 'income').amount) - pence(tile(d, 'spending').amount) - pence(tile(d, 'debt').amount) - pence(tile(d, 'invest').amount));
  // Rupees are grouped the Indian way and carry their symbol.
  assert.equal(tile(d, 'income').text, '₹7,73,000');
  assert.ok(d.borrowed.title.startsWith('₹69,000 was borrowed'));
  assert.deepEqual(d.where.rows.map(row => row.label), ['Housing', 'Debt repaid', 'Food', 'Invested']);
  assert.equal(d.where.rows[0].share_text, '15% of income');
  assert.equal(d.net_worth.amount, saved(runtime.get({ action: 'view_accounts' })).net_worth.amount);
});

test('the categories add up to Spending exactly, and essential plus discretionary too, in a converted currency', () => {
  const { runtime, ids, post } = setup();
  saved(runtime.post({ action: 'update_setting', key: 'display_currency', value: 'INR' }));
  ['0.01', '0.03', '9.99', '1.11', '7.77'].forEach((amount, index) => saved(post(spend(ids, ['groceries', 'takeaway-delivery', 'rent', 'electricity', 'eating-out'][index], amount, '0' + (index + 2)))));
  const d = home(runtime);
  const sum = list => list.reduce((total, text) => total + pence(text), 0);
  assert.equal(sum(d.where.rows.map(row => row.amount)), pence(tile(d, 'spending').amount));
  assert.equal(pence(d.essential.amount) + pence(d.discretionary.amount), pence(tile(d, 'spending').amount));
});

test('an amount with no rate on its day is left out with a note instead of failing the screen', () => {
  const { runtime, ids, post } = setup({ rates: false });
  saved(post(income(ids, 'monthly-pay', '900', '01')));
  saved(post(income(ids, 'rent-received', '37000', '05', ids.rupees)));
  const d = home(runtime);
  assert.equal(tile(d, 'income').amount, '900.00');
  assert.ok(d.note.includes('INR') && !d.note.includes('GBP'));
});

test('view_home is never stale: a cell changed by hand in the sheet shows at once, and so does a change of day or currency', () => {
  const { runtime, ids, post, clock } = fixture();
  const sheet = tab(runtime, 'transactions');
  const first = home(runtime);
  assert.deepEqual(home(runtime), first);
  // Since 0.47 the answer is kept, under the versions of the tabs it was made from: one entry so far.
  assert.equal([...runtime.cache.store.keys()].filter(key => key.includes('view_home')).length, 1);
  // An amount edited straight in the sheet moves no data version: the next answer has it all the same.
  const before = tile(first, 'spending').amount;
  const at = sheet.rows[0].indexOf('from_amount'), kind = sheet.rows[0].indexOf('subcategory_key');
  const row = sheet.rows.findIndex((cells, index) => index > 0 && cells[kind] === 'groceries');
  sheet.rows[row][at] = Number(sheet.rows[row][at]) + 5;
  runtime.ctx.forgetTransactions_();   // a new execution reads the sheet again
  assert.equal(pence(tile(home(runtime), 'spending').amount), pence(before) + 500);
  sheet.rows[row][at] = Number(sheet.rows[row][at]) - 5;
  runtime.ctx.forgetTransactions_();
  // A change through the app moves the figures too.
  saved(post(spend(ids, 'groceries', '10', '16')));
  assert.equal(tile(home(runtime), 'spending').amount, '1380.00');
  saved(runtime.post({ action: 'update_setting', key: 'display_currency', value: 'INR' }));
  assert.equal(home(runtime).display_currency, 'INR');
  // Net worth is as of today: tomorrow it is worked out for tomorrow.
  clock.now += 86400000;
  assert.equal(runtime.ctx.viewHome_({ month: MONTH }).ok, true);   // the handler itself: the session has run out by then
  // (That an answer kept yesterday is not given today is shown in tests/cache-backend.cjs.)
});

test('no month, or one that is not a month, means this month', () => {
  const { runtime } = fixture();
  for (const month of [undefined, '', '2026-13', 'November', '2026-11-01']) {
    const d = saved(runtime.get({ action: 'view_home', ...(month === undefined ? {} : { month }) }));
    assert.deepEqual([d.month, d.title], ['2026-12', 'December 2026'], String(month));
  }
});

test('the router knows view_home as a GET behind sign-in, conversion stays in convert_, and the version is task 11 or later', () => {
  const { runtime } = fixture();
  const [major, minor] = runtime.get({ action: 'ping' }).data.version.split('.').map(Number);
  assert.ok(major > 0 || minor >= 11);
  assert.equal(runtime.post({ action: 'view_home', month: MONTH }).error, 'unknown_action');
  assert.equal(runtime.anon.get({ action: 'view_home', month: MONTH }).error, 'auth');
  const version = runtime.ctx.dataVersion_();
  home(runtime);
  assert.equal(runtime.ctx.dataVersion_(), version);
  const source = fs.readFileSync(path.join(API, 'home-core.gs'), 'utf8');
  assert.ok(source.includes('convert_(') && source.includes('netWorthContribution_('));
  assert.equal(/rateOn_\(|getSheetByName|UrlFetchApp/.test(source), false);
  // No amount reaches the log.
  // Ids are random and may hold these digits by chance, so they are taken out first.
  assert.equal(runtime.logs.some(line => /6721|4651|1370/.test(line.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ''))), false);
});
