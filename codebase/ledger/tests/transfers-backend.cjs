// Task 07, server side: transfers and adjustments. One row with two accounts
// and two amounts; balances move on both; none of it is income or spending.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');   // a Monday; London is on GMT

// The lookups seeded, rates for December (₹115 to the pound), and the accounts
// of the brief's table: a bank at £1,000, a card at −£683, a loan at −£1,594,
// a second bank account in pounds and one in rupees.
function setup() {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  const sheet = runtime.ctx.ratesSheet_();
  const headers = sheet.rows[0];
  [['2026-12-01', 'GBP', 68.42], ['2026-12-01', 'INR', 7868.30]].forEach(([rate_on, currency_code, rate]) => {
    const row = { rate_on, currency_code, rate, source: 'script', id: 'x', created_at: 'x', updated_at: 'x', deleted_at: '' };
    sheet.rows.push(headers.map(h => row[h] ?? ''));
  });
  runtime.ctx.bumpDataVersion_();
  const ids = {
    bank:    add(runtime, { name: 'Lloyds', opening_balance: '1000' }),
    savings: add(runtime, { name: 'Marcus', subtype_key: 'savings', opening_balance: '250' }),
    rupees:  add(runtime, { name: 'HDFC', subtype_key: 'savings', currency_code: 'INR', opening_balance: '0' }),
    card:    add(runtime, { name: 'Barclaycard', subtype_key: 'credit-card', opening_balance: '-683' }),
    loan:    add(runtime, { name: 'Lendable', subtype_key: 'personal-loan', opening_balance: '-1594' }),
    shares:  add(runtime, { name: 'Trading212', subtype_key: 'stocks-shares', opening_balance: '5000' }),
  };
  return { runtime, clock, ids };
}
function add(runtime, fields) {
  const response = runtime.post({ action: 'create_account', name: 'Account', institution: '', subtype_key: 'current', currency_code: 'GBP',
    ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields });
  assert.equal(response.ok, true, JSON.stringify(response));
  return response.data.id;
}
const tab = (runtime, name) => runtime.sheets.find(sheet => sheet.name === name);
const objects = (runtime, name) => {
  const [headers, ...rows] = tab(runtime, name).rows;
  return rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]])));
};
// The tab is made by the first save; until then nothing is stored.
const stored = runtime => (tab(runtime, 'transactions') === undefined ? [] : objects(runtime, 'transactions'));
const balance = (runtime, id) => runtime.ctx.balanceOf_(objects(runtime, 'accounts').find(row => row.id === id));
const tx = fields => ({ action: 'create_transaction', occurred_at: '2026-12-20T18:30', ...fields });
// A transfer: one amount for both sides unless `received` says otherwise.
const move = (key, from, to, amount, received) => tx({ subcategory_key: key, from_account_id: from, from_amount: amount, to_account_id: to, to_amount: received ?? amount });
const saved = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
const netWorth = runtime => runtime.get({ action: 'view_accounts' }).data.net_worth.amount;
// Refused with this code and a sentence, and nothing written.
function refused(runtime, body, code) {
  const before = stored(runtime).length;
  const version = runtime.ctx.dataVersion_();
  const response = runtime.post(body);
  assert.equal(response.ok, false, JSON.stringify(response));
  assert.equal(response.error, code);
  assert.ok(response.message.length > 0 && !response.message.includes('_'), response.message);
  assert.equal(stored(runtime).length, before);
  assert.equal(runtime.ctx.dataVersion_(), version);
}

test('debt repayment bank → card, 100: the bank falls, the card owes less, and it is one row', () => {
  const { runtime, ids } = setup();
  const data = saved(runtime.post(move('debt-repayment', ids.bank, ids.card, '100')));
  assert.deepEqual([balance(runtime, ids.bank), balance(runtime, ids.card)], [900, -583]);
  assert.deepEqual(data.balances.map(b => [b.name, b.balance_text]), [['Lloyds', '£900.00'], ['Barclaycard', '−£583.00']]);
  assert.equal(data.message, 'Saved. Lloyds is now £900.00. Barclaycard is now −£583.00.');
  assert.deepEqual(data.warnings, []);
  const rows = stored(runtime);
  assert.equal(rows.length, 1);   // never a pair of rows
  assert.deepEqual([rows[0].subcategory_key, rows[0].from_account_id, rows[0].from_amount, rows[0].to_account_id, rows[0].to_amount],
    ['debt-repayment', ids.bank, 100, ids.card, 100]);
});

test('debt repayment bank → bank is refused: the To side must be a debt', () => {
  const { runtime, ids } = setup();
  refused(runtime, move('debt-repayment', ids.bank, ids.savings, '100'), 'to_account_ineligible');
});

test('debt repayment card → bank is refused: the From side must be a bank account', () => {
  const { runtime, ids } = setup();
  refused(runtime, move('debt-repayment', ids.card, ids.bank, '100'), 'from_account_ineligible');
});

test('borrowing loan → bank, 600: the loan is more negative and the bank is up', () => {
  const { runtime, ids } = setup();
  saved(runtime.post(move('borrowing', ids.loan, ids.bank, '600')));
  assert.deepEqual([balance(runtime, ids.loan), balance(runtime, ids.bank)], [-2194, 1600]);
});

test('refinance new loan → old loan: one owes more, the other less, and no bank account moves', () => {
  const { runtime, ids } = setup();
  const fresh = add(runtime, { name: 'Zopa', subtype_key: 'personal-loan' });
  saved(runtime.post(move('refinance', fresh, ids.loan, '1594')));
  assert.deepEqual([balance(runtime, fresh), balance(runtime, ids.loan), balance(runtime, ids.bank), balance(runtime, ids.savings)], [-1594, 0, 1000, 250]);
});

test('move money GBP → INR with one amount only is refused', () => {
  const { runtime, ids } = setup();
  refused(runtime, tx({ subcategory_key: 'move-money', from_account_id: ids.bank, from_amount: '500', to_account_id: ids.rupees }), 'amount_invalid');
  refused(runtime, tx({ subcategory_key: 'move-money', from_account_id: ids.bank, to_account_id: ids.rupees, to_amount: '57500' }), 'amount_invalid');
  refused(runtime, move('move-money', ids.bank, ids.rupees, '500', '0'), 'amount_invalid');
});

test('move money GBP → INR, 500 and 57,500: saved exactly as entered, and no rate is stored anywhere', () => {
  const { runtime, ids } = setup();
  const rates = objects(runtime, 'exchange_rates').length;
  const data = saved(runtime.post(move('move-money', ids.bank, ids.rupees, '500', '57,500')));
  assert.deepEqual([balance(runtime, ids.bank), balance(runtime, ids.rupees)], [500, 57500]);
  assert.deepEqual([data.transaction.from_amount, data.transaction.to_amount], ['500.00', '57500.00']);
  assert.equal(data.message, 'Saved. Lloyds is now £500.00. HDFC is now ₹57,500.00.');
  const [row] = stored(runtime);
  assert.deepEqual([row.from_amount, row.to_amount], [500, 57500]);
  // 57,500 / 500 is 115, and 115 is written nowhere: not on the row, not as a new rate.
  assert.equal(Object.keys(row).some(column => /rate/.test(column)), false);
  assert.equal(Object.values(row).includes(115), false);
  assert.equal(objects(runtime, 'exchange_rates').length, rates);
  // An amount that no rate would give is kept all the same: the amounts are facts.
  saved(runtime.post(move('move-money', ids.bank, ids.rupees, '1', '999')));
  assert.equal(balance(runtime, ids.rupees), 58499);
});

test('move money GBP → GBP with 100 and 101 is refused', () => {
  const { runtime, ids } = setup();
  refused(runtime, move('move-money', ids.bank, ids.savings, '100', '101'), 'amounts_differ');
  saved(runtime.post(move('move-money', ids.bank, ids.savings, '100', '100.00')));
});

test('From and To the same account is refused', () => {
  const { runtime, ids } = setup();
  refused(runtime, move('move-money', ids.bank, ids.bank, '100'), 'same_account');
  refused(runtime, move('refinance', ids.loan, ids.loan, '100'), 'same_account');
});

test('an adjustment takes exactly one account: a second is refused', () => {
  const { runtime, ids } = setup();
  refused(runtime, move('balance-increase', ids.savings, ids.bank, '5'), 'from_account_not_allowed');
  refused(runtime, move('balance-decrease', ids.bank, ids.savings, '5'), 'to_account_not_allowed');
  refused(runtime, tx({ subcategory_key: 'balance-increase' }), 'to_account_required');
  refused(runtime, tx({ subcategory_key: 'balance-decrease' }), 'from_account_required');
});

test('an adjustment increasing a bank balance by 12.34 raises it by 12.34; one decreasing lowers it', () => {
  const { runtime, ids } = setup();
  const data = saved(runtime.post(tx({ subcategory_key: 'balance-increase', to_account_id: ids.bank, to_amount: '12.34' })));
  assert.equal(balance(runtime, ids.bank), 1012.34);
  assert.equal(data.message, 'Saved. Lloyds is now £1,012.34.');
  saved(runtime.post(tx({ subcategory_key: 'balance-decrease', from_account_id: ids.bank, from_amount: '2.34' })));
  assert.equal(balance(runtime, ids.bank), 1010);
  // Any account may be corrected: a debt, an investment.
  saved(runtime.post(tx({ subcategory_key: 'balance-decrease', from_account_id: ids.card, from_amount: '7' })));
  saved(runtime.post(tx({ subcategory_key: 'balance-increase', to_account_id: ids.shares, to_amount: '1' })));
  assert.deepEqual([balance(runtime, ids.card), balance(runtime, ids.shares)], [-690, 5001]);
});

test('a repayment that takes a debt above zero is saved, with a warning', () => {
  const { runtime, ids } = setup();
  const data = saved(runtime.post(move('debt-repayment', ids.bank, ids.card, '700')));
  assert.equal(balance(runtime, ids.card), 17);
  assert.deepEqual(data.warnings, ['liability_above_zero']);
  assert.ok(data.warning_text.length > 0 && !data.warning_text.includes('_'));
  assert.equal(stored(runtime).length, 1);
});

test('month totals: salary 6,400, groceries 200, repayment 500, borrowing 600 → income 6,400, spending 200', () => {
  const { runtime, ids } = setup();
  saved(runtime.post(tx({ subcategory_key: 'monthly-pay', to_account_id: ids.bank, to_amount: '6400' })));
  saved(runtime.post(tx({ subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '200' })));
  saved(runtime.post(move('debt-repayment', ids.bank, ids.loan, '500')));
  saved(runtime.post(move('borrowing', ids.loan, ids.bank, '600')));
  saved(runtime.post(tx({ subcategory_key: 'balance-increase', to_account_id: ids.bank, to_amount: '50' })));
  saved(runtime.post(tx({ subcategory_key: 'balance-decrease', from_account_id: ids.bank, from_amount: '30' })));
  const data = saved(runtime.get({ action: 'view_transactions', month: '2026-12' }));
  assert.equal(data.count, 6);
  assert.deepEqual(data.totals, { income: { amount: '6400.00', text: '£6,400' }, spending: { amount: '200.00', text: '£200' } });
  assert.equal(data.summary, '6 transactions · in £6,400 · out £200');
  assert.deepEqual(data.days.map(day => day.spent_text), ['spent £200.00']);   // the day's figure leaves them out too
});

test('table-driven: all 7 transfer and 2 adjustment subcategories save with eligible accounts and fail with an ineligible one', () => {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock });
  runtime.post({ action: 'seed_lookups' });
  const options = runtime.get({ action: 'get_options' }).data;
  const members = Object.fromEntries(options.account_scopes.map(scope => [scope.scope_key, scope.subtype_keys]));
  const all = options.account_types.map(type => type.subtype_key);
  // Two accounts of every subtype, so a subcategory with the same group on both sides has two to use.
  const first = {}, second = {};
  for (const type of options.account_types) {
    first[type.subtype_key] = add(runtime, { name: 'First ' + type.subtype_value, subtype_key: type.subtype_key });
    second[type.subtype_key] = add(runtime, { name: 'Second ' + type.subtype_value, subtype_key: type.subtype_key });
  }
  const rows = options.categories.filter(row => row.kind_key === 'transfer' || row.kind_key === 'adjustment');
  assert.deepEqual(rows.filter(row => row.kind_key === 'transfer').map(row => row.subcategory_key),
    ['move-money', 'debt-repayment', 'borrowing', 'refinance', 'invest', 'investment-withdrawal', 'investment-move']);
  assert.deepEqual(rows.filter(row => row.kind_key === 'adjustment').map(row => row.subcategory_key), ['balance-increase', 'balance-decrease']);
  let count = 0;
  for (const row of rows) {
    const sides = ['from', 'to'].filter(side => row[side + '_scope_key'] !== '');
    assert.equal(sides.length, row.kind_key === 'transfer' ? 2 : 1, row.subcategory_key);
    for (const side of sides) {
      const scope = members[row[side + '_scope_key']];
      assert.ok(Array.isArray(scope) && scope.length > 0, row.subcategory_key);
      const other = sides.find(name => name !== side);
      for (const subtype of all) {
        const body = tx({ subcategory_key: row.subcategory_key, [side + '_account_id']: first[subtype], [side + '_amount']: '1' });
        // The other side, when there is one, is always an eligible account that is not this one.
        if (other !== undefined) { body[other + '_account_id'] = second[members[row[other + '_scope_key']][0]]; body[other + '_amount'] = '1'; }
        if (scope.includes(subtype)) { saved(runtime.post(body)); count++; }
        else refused(runtime, body, side + '_account_ineligible');
      }
    }
    // A transfer with one side missing, and an adjustment with one side too many.
    if (row.kind_key === 'transfer') {
      refused(runtime, tx({ subcategory_key: row.subcategory_key, from_account_id: first[members[row.from_scope_key][0]], from_amount: '1' }), 'to_account_required');
      refused(runtime, tx({ subcategory_key: row.subcategory_key, to_account_id: first[members[row.to_scope_key][0]], to_amount: '1' }), 'from_account_required');
    } else {
      const unused = sides[0] === 'to' ? 'from' : 'to';
      refused(runtime, tx({ subcategory_key: row.subcategory_key, [sides[0] + '_account_id']: first.current, [sides[0] + '_amount']: '1', [unused + '_account_id']: second.current, [unused + '_amount']: '1' }), unused + '_account_not_allowed');
    }
  }
  assert.equal(stored(runtime).length, count);
  assert.equal(count > 40, true);
});

test('net worth is the same before and after a transfer between two of your own accounts', () => {
  const { runtime, ids } = setup();
  const before = netWorth(runtime);
  saved(runtime.post(move('move-money', ids.bank, ids.savings, '300')));
  assert.equal(netWorth(runtime), before);
  saved(runtime.post(move('debt-repayment', ids.bank, ids.card, '100')));   // repaying a debt moves it neither
  saved(runtime.post(move('borrowing', ids.loan, ids.bank, '600')));        // nor does borrowing
  saved(runtime.post(move('invest', ids.savings, ids.shares, '50')));
  assert.equal(netWorth(runtime), before);
  // An adjustment is the one that does change it.
  saved(runtime.post(tx({ subcategory_key: 'balance-increase', to_account_id: ids.bank, to_amount: '10' })));
  assert.equal(Number(netWorth(runtime)) - Number(before), 10);
});

test('view_transactions shows a transfer as From → To, both amounts when the currencies differ, and an adjustment with its sign', () => {
  const { runtime, clock, ids } = setup();
  const post = body => { clock.now += 1000; return saved(runtime.post(body)); };
  post(move('debt-repayment', ids.bank, ids.card, '100'));
  post({ ...move('move-money', ids.bank, ids.rupees, '500', '57500'), description: 'To India' });
  post(tx({ subcategory_key: 'balance-increase', to_account_id: ids.bank, to_amount: '12.34' }));
  post(tx({ subcategory_key: 'balance-decrease', from_account_id: ids.card, from_amount: '5' }));
  const data = saved(runtime.get({ action: 'view_transactions', month: '2026-12' }));
  const rows = data.days.flatMap(day => day.rows);
  assert.deepEqual(rows.map(row => [row.title, row.line, row.amount_text, row.small_text, row.tone, row.kind_key, row.icon]), [
    ['Balance decrease', 'Barclaycard', '−£5.00', '', '', 'adjustment', 'adjust'],
    ['Balance increase', 'Lloyds', '+£12.34', '', '', 'adjustment', 'adjust'],
    ['To India', 'Move money · Lloyds → HDFC', '£500.00', '→ ₹57,500.00', '', 'transfer', 'swap'],
    ['Debt repayment', 'Lloyds → Barclaycard', '£100.00', '', '', 'transfer', 'card'],
  ]);
  assert.deepEqual(data.totals, { income: { amount: '0.00', text: '£0' }, spending: { amount: '0.00', text: '£0' } });
  assert.deepEqual([data.note, data.days[0].spent_text], ['', '']);
});

test('get_options offers all four kinds, with what the form needs for two accounts and two currencies', () => {
  const { runtime, ids } = setup();
  const options = runtime.get({ action: 'get_options' }).data;
  const form = options.add_form;
  assert.deepEqual(form.kinds.map(kind => [kind.kind_key, kind.kind_value, kind.icon]),
    [['spending', 'Spending', 'out'], ['income', 'Income', 'in'], ['transfer', 'Transfer', 'swap'], ['adjustment', 'Adjustment', 'adjust']]);
  assert.equal(form.default_kind, 'spending');
  assert.equal(form.categories.length, options.categories.length);   // nothing filtered out
  const of = key => form.categories.find(row => row.subcategory_key === key);
  // Debt repayment: From lists only bank accounts, To only debts.
  assert.deepEqual([of('debt-repayment').from.label, of('debt-repayment').to.label], ['From', 'To']);
  assert.deepEqual(of('debt-repayment').from.account_ids.slice().sort(), [ids.bank, ids.savings, ids.rupees].sort());
  assert.deepEqual(of('debt-repayment').to.account_ids.slice().sort(), [ids.card, ids.loan].sort());
  assert.deepEqual(of('borrowing').from.account_ids.slice().sort(), [ids.card, ids.loan].sort());
  assert.deepEqual(of('invest').to.account_ids, [ids.shares]);
  // An adjustment has one account field, named by its direction, and may use any account.
  assert.deepEqual([of('balance-increase').from, of('balance-increase').to.label], [null, 'Account to increase']);
  assert.deepEqual([of('balance-decrease').to, of('balance-decrease').from.label], [null, 'Account to decrease']);
  assert.equal(of('balance-increase').to.account_ids.length, Object.keys(ids).length);
  // The line under the form, for the kinds that count as neither.
  assert.equal(of('move-money').rule_text, 'A transfer counts as neither income nor spending.');
  assert.match(of('balance-increase').rule_text, /neither income nor spending/);
  assert.deepEqual([of('groceries').rule_text, of('monthly-pay').rule_text], ['', '']);
  // Two currencies: a label for each amount, and the words for the implied rate.
  const rupees = form.accounts.find(account => account.id === ids.rupees);
  assert.deepEqual([rupees.currency_code, rupees.sent_label, rupees.received_label], ['INR', 'Amount sent (INR)', 'Amount received (INR)']);
  for (const piece of ['{from}', '{rate}', '{to}']) assert.ok(form.rate_text.includes(piece), piece);
  assert.ok(form.rate_hint.length > 0 && form.other_empty_text.length > 0);
});

test('Categories offers + Transaction on every active row, whatever its kind', () => {
  const { runtime } = setup();
  const rows = runtime.get({ action: 'view_categories' }).data.rows;
  assert.equal(rows.length, 66);
  for (const row of rows) assert.deepEqual([row.actions.includes('add'), row.actions_later], [true, []], row.subcategory_key);
});

test('the version says task 07', () => {
  assert.equal(gasRuntime().get({ action: 'ping' }).data.version, '0.7');
});
