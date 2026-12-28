// 0.56, server side: every figure on Home names the place that shows what it
// is made of, and the list behind it adds up to it. Debt repaid is the one that
// does not by itself, and the list says why. And the months beside each figure.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const saved = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
const pence = text => Math.round(Number(text) * 100);

// Three months: income, spending of both kinds, a loan with interest added to it, a card paid, money invested and some back.
function book({ months = ['2026-10', '2026-11', '2026-12'], now = '2026-12-21T12:00:00Z' } = {}) {
  const clock = { now: Date.parse(now) };
  const runtime = gasRuntime({ clock });
  const post = body => { clock.now += 1000; return saved(runtime.post(body)); };
  post({ action: 'seed_lookups' });
  const add = fields => post({ action: 'create_account', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields }).id;
  const ids = { bank: add({ name: 'Bank', opening_balance: '9000' }), card: add({ name: 'Card', subtype_key: 'credit-card', opening_balance: '-300' }), loan: add({ name: 'Loan', subtype_key: 'personal-loan', opening_balance: '-2000' }), isa: add({ name: 'ISA', subtype_key: 'stocks-shares', opening_balance: '1000' }), pot: add({ name: 'Pot', subtype_key: 'savings' }) };
  months.forEach((month, i) => {
    const row = (subcategory_key, from, to, amount, day) => post({ action: 'create_transaction', subcategory_key, occurred_at: `${month}-${day}T09:00`, ...(from ? { from_account_id: ids[from], from_amount: amount } : {}), ...(to ? { to_account_id: ids[to], to_amount: amount } : {}) });
    row('monthly-pay', '', 'bank', String(2000 + i * 100), '01');
    row('rent', 'bank', '', '900', '02');
    row('groceries', 'card', '', '120.50', '03');
    row('takeaway-delivery', 'bank', '', '31.25', '04');
    row('interest-charged', 'loan', '', '39.30', '05');
    row('debt-repayment', 'bank', 'loan', '215', '06');
    row('debt-repayment', 'bank', 'card', '150', '07');
    row('invest', 'bank', 'isa', '200', '08');
    if (i === 1) row('investment-withdrawal', 'isa', 'bank', '50', '09');
    row('move-money', 'bank', 'pot', '1', '10');
  });
  const get = params => saved(runtime.get(params));
  // What a link of Home opens, as app/core/places.js reads it.
  const follow = (go, month) => {
    const [section, how, ...rest] = go.split(':');
    assert.equal(section, 'transactions', go);
    return get({ action: 'view_transactions', month, [how]: rest.join(':') });
  };
  return { runtime, ids, post, get, follow, home: month => get({ action: 'view_home', month }) };
}

// What the rows of a list add up to, from what each row says.
const sum = data => data.days.flatMap(day => day.rows).reduce((total, row) => total + pence(row.amount_text.replace(/[^\d.]/g, '')), 0);

test('every figure on Home opens the transactions it is made of, and they add up to it, in every month', () => {
  const w = book();
  let checked = 0;
  for (const month of ['2026-10', '2026-11', '2026-12']) {
    const home = w.home(month);
    const figures = [
      ...home.tiles.filter(tile => tile.key !== 'debt').map(tile => [tile.go, tile.amount]),
      ...home.where.rows.filter(row => row.key !== 'debt-repayment').map(row => [row.go, row.amount]),
      ...home.bar.parts.filter(part => ['spending', 'invest'].includes(part.key)).map(part => [part.go, part.amount]),
      [home.where.split[1].go, home.essential.amount], [home.where.split[3].go, home.discretionary.amount],
    ];
    for (const [go, amount] of figures) {
      const data = w.follow(go, month);
      assert.ok(data.count > 0, go);
      const back = go.endsWith(':invest') && month === '2026-11' ? 2 * 5000 : 0;   // money that came back is taken off, not added
      assert.equal(sum(data) - back, pence(amount), `${month} ${go}`);
      assert.equal(data.group_note, '', go);
      checked++;
    }
  }
  assert.ok(checked >= 30, String(checked));
});

test('Debt repaid opens the repayments to the loan, without the card\u2019s, and says why Home shows less', () => {
  const w = book();
  const home = w.home('2026-12');
  const tile = home.tiles.find(one => one.key === 'debt');
  assert.deepEqual([tile.go, tile.amount], ['transactions:group:debt', '175.70']);
  assert.equal(home.where.rows.find(row => row.key === 'debt-repayment').go, tile.go);
  const data = w.follow(tile.go, '2026-12');
  assert.deepEqual([data.count, data.summary, data.filter.group, data.filter.group_value], [1, '1 transaction \u00b7 \u00a3215 repaid', 'debt', 'Debt repaid']);
  assert.equal(data.group_note, '\u00a3215.00 was repaid. \u00a339.30 of it paid interest and fees already counted in Spending, so Home shows \u00a3176 as Debt repaid. \u00a3150 paid to credit card accounts is left out: what was bought on them is already in Spending.');
  // Narrowed further it is not that figure any more: nothing is explained.
  assert.equal(w.get({ action: 'view_transactions', month: '2026-12', group: 'debt', q: 'loan' }).group_note, '');
});

test('a group: its chip, its total, its empty words; one the server does not know narrows nothing; the export has the same rows', () => {
  const w = book();
  const food = w.follow('transactions:group:category:food', '2026-12');
  assert.deepEqual([food.count, food.summary, food.filter.group, food.filter.group_value, food.filtered], [2, '2 transactions \u00b7 out \u00a3152', 'category:food', 'Food', true]);
  assert.match(w.follow('transactions:group:invest', '2026-11').summary, /^2 transactions \u00b7 \u00a3150 invested$/);
  const all = w.get({ action: 'view_transactions', month: '2026-12' });
  for (const group of ['nonsense', 'category:', 'category:nope', '__proto__', 'category:__proto__']) {
    const data = w.get({ action: 'view_transactions', month: '2026-12', group });
    assert.deepEqual([data.count, data.filter.group, data.filtered], [all.count, '', false], group);
  }
  assert.equal(w.get({ action: 'view_transactions', month: '2026-09', group: 'category:food' }).empty_text, 'Nothing under Food in September 2026.');
  assert.equal(w.get({ action: 'view_transactions', month: '2026-09', kind: 'income' }).empty_text, 'Nothing under Income in September 2026.');
  const file = JSON.stringify(w.get({ action: 'export_transactions', scope: 'list', month: '2026-12', group: 'category:food' }));
  for (const row of food.days.flatMap(day => day.rows)) assert.ok(file.includes(row.id));
  for (const row of all.days.flatMap(day => day.rows).filter(one => !food.days.flatMap(day => day.rows).some(other => other.id === one.id))) assert.equal(file.includes(row.id), false);
});

test('the months beside a figure: the shown one and the two before it, each what Home shows for that month; the longest is the whole height', () => {
  const w = book();
  const tiles = w.home('2026-12').tiles;
  const own = Object.fromEntries(['2026-10', '2026-11', '2026-12'].map(month => [month, w.home(month).tiles]));
  for (const tile of tiles) {
    assert.deepEqual(tile.months.map(one => [one.month, one.label, one.name, one.current]), [['2026-10', 'Oct', 'October 2026', false], ['2026-11', 'Nov', 'November 2026', false], ['2026-12', 'Dec', 'December 2026', true]]);
    for (const one of tile.months) assert.equal(one.amount, own[one.month].find(other => other.key === tile.key).amount, tile.key + one.month);
    assert.equal(Math.max(...tile.months.map(one => Number(one.percent))), 100);
    assert.equal(tile.before_text, 'Nov ' + tile.months[1].text);
  }
  assert.deepEqual(tiles.map(tile => tile.icon), ['in', 'out', 'card', 'chart']);
  // The first month of the book has none before it: the months after it fill the row, never one still to come.
  assert.deepEqual(own['2026-10'][0].months.map(one => one.month), ['2026-10', '2026-11', '2026-12']);
  assert.equal(own['2026-10'][0].before_text, 'First month');
  assert.deepEqual(own['2026-11'][0].months.map(one => one.month), ['2026-10', '2026-11', '2026-12']);
});

test('a book of one month has no columns, and an empty one no NaN; a month between two with nothing in it is a column of nothing', () => {
  const one = book({ months: ['2026-12'] }).home('2026-12').tiles;
  assert.deepEqual(one.map(tile => [tile.months, tile.before_text]), [[[], 'First month'], [[], 'First month'], [[], 'First month'], [[], 'First month']]);
  const gap = book({ months: ['2026-10', '2026-12'] }).home('2026-12').tiles[0];
  assert.deepEqual(gap.months.map(month => [month.month, month.percent]), [['2026-10', '95.24'], ['2026-11', '0.00'], ['2026-12', '100.00']]);
  assert.equal(gap.before_text, 'Nov \u00a30');
  assert.equal(/NaN|Infinity|undefined/.test(JSON.stringify(book({ months: [] }).home('2026-12'))), false);
});

test('where everything else leads: Left over to income and spending over time, net worth to the accounts', () => {
  const home = book().home('2026-12');
  assert.deepEqual([home.left_over.go, home.net_worth.go, home.bar.parts.map(part => part.go)], ['insights:flow', 'accounts', ['transactions:kind:spending', 'transactions:group:debt', 'transactions:group:invest', 'insights:flow']]);
});
