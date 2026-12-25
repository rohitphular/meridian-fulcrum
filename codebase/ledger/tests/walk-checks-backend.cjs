// Version 0.42, server side: what a walk through the app with a real month of
// data found wrong. A budget category's two halves are on one basis; the
// set-target row knows the target a subcategory has; a savings rate is not
// given when it would mean nothing; an amount has a ceiling a slip of the
// keyboard cannot pass; an empty When and a missing second amount are refused
// in sentences that say what is missing; a statement row whose category needs
// another account is not counted as ready; and retiring a payee a recurring
// transaction names says so first. Everything here is invented.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');   // a Monday; London is on GMT
const MONTH = '2026-12';

const saved = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
const objects = (runtime, name) => {
  const sheet = runtime.sheets.find(entry => entry.name === name);
  if (sheet === undefined) return [];
  const [headers, ...rows] = sheet.rows;
  return rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]])));
};

function world() {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock });
  const post = body => { clock.now += 1000; return runtime.post(body); };
  saved(post({ action: 'seed_lookups' }));
  const account = fields => saved(post({ action: 'create_account', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100',
    tracking_from: '2026-07-24', opening_balance: '5000', ...fields })).id;
  const ids = {
    bank: account({ name: 'Monzo' }),
    card: account({ name: 'Barclaycard', subtype_key: 'credit-card', opening_balance: '-900' }),
    rupees: account({ name: 'HDFC', subtype_key: 'savings', currency_code: 'INR', opening_balance: '90000' }),
  };
  const spend = (key, amount, fields = {}) => saved(post({ action: 'create_transaction', subcategory_key: key, from_account_id: ids.bank, from_amount: amount, occurred_at: '2026-12-10T12:00', ...fields }));
  const earn = (amount, fields = {}) => saved(post({ action: 'create_transaction', subcategory_key: 'monthly-pay', to_account_id: ids.bank, to_amount: amount, occurred_at: '2026-12-01T09:00', ...fields }));
  const target = (key, amount, month = MONTH) => saved(post({ action: 'set_budget', subcategory_key: key, amount, month }));
  const budget = (month = MONTH) => saved(runtime.get({ action: 'view_budget', month }));
  // What is stored: every row of every tab (a refusal may make an empty tab, never a row).
  const snapshot = () => JSON.stringify(runtime.sheets.filter(sheet => sheet.rows.length > 1).map(sheet => [sheet.name, sheet.rows]));
  const refused = (body, code) => {
    const before = snapshot();
    const response = post(body);
    assert.deepEqual([response.ok, response.error], [false, code], JSON.stringify(response));
    assert.equal(snapshot(), before, code);
    return response;
  };
  return { runtime, clock, post, ids, spend, earn, target, budget, refused };
}

// ── B03: a category line on one basis ─────────────────────────────────────────

test('a category with targets on some subcategories: spent, target, left and the bar are all of the targeted ones, and the rest is said in a sentence of its own', () => {
  const w = world();
  w.target('groceries', '300');
  w.spend('groceries', '120');
  w.spend('eating-out', '80');
  w.spend('coffee-snacks', '10.50');
  const food = w.budget().groups.find(group => group.key === 'food');
  // £120 of £300, £180 left: the three agree with each other.
  assert.deepEqual([food.spent, food.spent_text, food.target, food.of_text, food.left, food.left_text, food.over, food.bar_percent], ['120.00', '\u00a3120.00', '300.00', 'of \u00a3300.00', '180.00', '\u00a3180.00 left', false, '40.00']);
  assert.equal(Number(food.target) - Number(food.spent), Number(food.left));
  // What was spent where no target is set is not hidden: it is its own sentence, with the whole.
  assert.deepEqual([food.rest, food.total, food.total_text], ['90.50', '210.50', '\u00a3210.50']);
  assert.equal(food.rest_text, 'Another \u00a390.50 was spent here on subcategories with no target: \u00a3210.50 in all.');
  // Its subcategories still show what each one spent.
  assert.deepEqual(food.rows.map(row => [row.key, row.spent]), [['groceries', '120.00'], ['eating-out', '80.00'], ['coffee-snacks', '10.50']]);
  // The month's spending is still everything.
  assert.equal(w.budget().spending.amount, '210.50');
});

test('with every spent subcategory targeted, or with no target at all, there is no second sentence and the line is as it was', () => {
  const w = world();
  w.spend('groceries', '120');
  w.spend('eating-out', '80');
  let food = w.budget().groups.find(group => group.key === 'food');
  assert.deepEqual([food.has_target, food.spent, food.total, food.rest, food.rest_text, food.left_text], [false, '200.00', '200.00', '0.00', '', '']);
  w.target('groceries', '300');
  w.target('eating-out', '50');
  food = w.budget().groups.find(group => group.key === 'food');
  assert.deepEqual([food.spent, food.target, food.total, food.rest, food.rest_text, food.over], ['200.00', '350.00', '200.00', '0.00', '', false]);
  assert.equal(food.left_text, '\u00a3150.00 left');
  // Over on its targets: said as over, on the same basis.
  w.spend('eating-out', '200');
  w.spend('coffee-snacks', '5');
  food = w.budget().groups.find(group => group.key === 'food');
  assert.deepEqual([food.spent, food.target, food.over, food.left_text, food.rest_text], ['400.00', '350.00', true, '\u00a350.00 over', 'Another \u00a35.00 was spent here on subcategories with no target: \u00a3405.00 in all.']);
});

// ── B14: the target a subcategory has now ─────────────────────────────────────

test('the set-target row is told every target of the month on screen, as the amount to show: whole pounds bare, pennies to two places, none for a subcategory without one', () => {
  const w = world();
  assert.deepEqual(w.budget().form.targets, {});
  w.target('groceries', '300');
  w.target('eating-out', '45.5');
  w.target('takeaway-delivery', '0');
  assert.deepEqual(w.budget().form.targets, { groceries: '300', 'eating-out': '45.50', 'takeaway-delivery': '0' });
  // It is the month's own: a target that starts in December is not November's.
  assert.deepEqual(w.budget('2026-11').form.targets, {});
  assert.deepEqual(w.budget('2027-01').form.targets, { groceries: '300', 'eating-out': '45.50', 'takeaway-delivery': '0' });
  // Removed, it goes.
  w.target('eating-out', '');
  assert.deepEqual(Object.keys(w.budget().form.targets).sort(), ['groceries', 'takeaway-delivery']);
  // What is sent can be sent straight back.
  for (const [key, amount] of Object.entries(w.budget().form.targets)) w.target(key, amount);
  assert.deepEqual(w.budget().form.targets, { groceries: '300', 'takeaway-delivery': '0' });
});

// ── B07: a savings rate that means something ──────────────────────────────────

test('a savings rate is given only when there was income and no more than twice it was spent: otherwise the sentence says why there is none', () => {
  const rate = (income, spending) => {
    const w = world();
    if (income !== '') w.earn(income);
    w.spend('groceries', spending);
    const card = saved(w.runtime.get({ action: 'view_insights' })).cards.find(entry => entry.key === 'earning');
    return { line: card.lines[1].text, cell: card.tables[0].rows.at(-1).cells.at(-1).text };
  };
  assert.deepEqual(rate('1000', '400'), { line: 'You kept 60% of your income: \u00a3600 more came in than was spent.', cell: '60%' });
  // More was spent than came in, within reason: the rate still says something.
  assert.deepEqual(rate('1000', '1500'), { line: 'You spent \u00a3500 more than came in: a savings rate of \u221250%.', cell: '\u221250%' });
  assert.equal(rate('1000', '2000').cell, '\u2212100%');
  // £10 of income against £3,000 of spending: no "−29900%".
  const tiny = rate('10', '3000');
  assert.deepEqual(tiny, { line: 'You spent \u00a32,990 more than came in. With so little income in the period, a savings rate would mean nothing.', cell: '\u2013' });
  assert.equal(/\d%/.test(tiny.line), false);
  assert.equal(rate('', '300').line, 'No income was recorded, so there is no savings rate.');
  const ctx = world().runtime.ctx;
  assert.deepEqual([ctx.savingsRate_(1000, 2000), ctx.savingsRate_(1000, 2000.01), ctx.savingsRate_(0, 5), ctx.savingsRate_(100, 0)], ['\u2212100%', '', '', '100%']);
});

// ── B08: a ceiling ────────────────────────────────────────────────────────────

test('an amount of ten thousand million or more is refused wherever money is typed, with a sentence that says the limit; one penny under is taken', () => {
  const w = world();
  const tx = amount => ({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: w.ids.bank, from_amount: amount, occurred_at: '2026-12-10T12:00' });
  for (const amount of ['99999999999', '10000000000', '10,000,000,000.00', '\u00a399,999,999,999']) {
    assert.equal(w.refused(tx(amount), 'amount_too_large').message, 'That amount is too large. Enter less than 10,000,000,000.');
  }
  w.refused({ action: 'set_budget', subcategory_key: 'groceries', amount: '99999999999', month: MONTH }, 'amount_too_large');
  w.refused({ action: 'create_recurring', name: 'Rent', subcategory_key: 'rent', from_account_id: w.ids.bank, amount: '99999999999', frequency: 'monthly', day_of_month: '1', start_on: '2026-12-01' }, 'amount_too_large');
  w.refused({ action: 'create_account', name: 'Big', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '99999999999' }, 'amount_too_large');
  assert.equal(objects(w.runtime, 'transactions').length, 0);
  saved(w.post(tx('9999999999.99')));
  assert.equal(objects(w.runtime, 'transactions')[0].from_amount, 9999999999.99);
});

// ── B09: When ─────────────────────────────────────────────────────────────────

test('a transaction with no When is refused with a sentence that asks for it, and the add form is given that sentence to show without sending', () => {
  const w = world();
  for (const when of ['', '   ', undefined, null]) {
    const response = w.refused({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: w.ids.bank, from_amount: '5', occurred_at: when }, 'occurred_at_required');
    assert.equal(response.message, 'Enter when it happened.');
  }
  assert.equal(saved(w.runtime.get({ action: 'get_options' })).add_form.when_required_text, 'Enter when it happened.');
  // A When that is there and cannot be read keeps the sentence it had.
  const unreadable = w.refused({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: w.ids.bank, from_amount: '5', occurred_at: 'yesterday' }, 'occurred_at_invalid');
  assert.notEqual(unreadable.message, 'Enter when it happened.');
  // An edit is held to the same.
  const made = w.spend('groceries', '5').transaction;
  w.refused({ action: 'update_transaction', id: made.id, expected_updated_at: made.updated_at, subcategory_key: 'groceries', from_account_id: w.ids.bank, from_amount: '5', occurred_at: '' }, 'occurred_at_required');
});

// ── B10: the second amount ────────────────────────────────────────────────────

test('money between two currencies with one amount missing: the refusal names the account and the currency that is missing', () => {
  const w = world();
  const move = fields => ({ action: 'create_transaction', subcategory_key: 'move-money', from_account_id: w.ids.bank, to_account_id: w.ids.rupees, occurred_at: '2026-12-10T12:00', ...fields });
  assert.equal(w.refused(move({ from_amount: '500' }), 'to_amount_required').message, 'Enter the amount that arrived in HDFC as well, in INR: the two accounts hold different currencies.');
  assert.equal(w.refused(move({ from_amount: '500', to_amount: '  ' }), 'to_amount_required').message, 'Enter the amount that arrived in HDFC as well, in INR: the two accounts hold different currencies.');
  assert.equal(w.refused(move({ to_amount: '57500' }), 'from_amount_required').message, 'Enter the amount that left Monzo as well, in GBP: the two accounts hold different currencies.');
  // Neither amount, or one that is not a number, is the plain refusal it was.
  w.refused(move({}), 'amount_invalid');
  w.refused(move({ from_amount: '500', to_amount: 'lots' }), 'amount_invalid');
  // Each code has a sentence of its own for a caller that sets none.
  for (const code of ['from_amount_required', 'to_amount_required', 'occurred_at_required']) assert.ok(w.runtime.ctx.errorMessage_(code).length > 10 && !w.runtime.ctx.errorMessage_(code).includes('_'), code);
  // Both there: saved.
  saved(w.post(move({ from_amount: '500', to_amount: '57500' })));
  // One currency: the page sends the one amount for both sides, and the refusal for a missing one is the plain one.
  const isa = saved(w.post({ action: 'create_account', name: 'ISA', institution: '', subtype_key: 'savings', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0' })).id;
  saved(w.post(move({ to_account_id: isa, from_amount: '20', to_amount: '20' })));
  w.refused(move({ to_account_id: isa, from_amount: '20' }), 'amount_invalid');
});

// ── B11: a statement row that needs its other account ─────────────────────────

test('a statement row whose suggested category moves money to another account is not ready: it is counted apart, left unticked, and ticked by the screen once the account is chosen', () => {
  const w = world();
  // A card repayment typed once, with the bank's own wording: the next statement's line is recognised.
  saved(w.post({ action: 'create_transaction', subcategory_key: 'debt-repayment', from_account_id: w.ids.bank, to_account_id: w.ids.card, from_amount: '50', to_amount: '50', occurred_at: '2026-11-05T09:00', description: 'BARCLAYCARD PAYMENT' }));
  w.spend('groceries', '12', { occurred_at: '2026-11-06T09:00', description: 'CORNER GROCER' });
  const text = 'Date,Description,Amount\n01/12/2026,BARCLAYCARD PAYMENT,-75.00\n02/12/2026,CORNER GROCER,-14.20\n03/12/2026,SOMETHING NEW,-5.00\n';
  const data = saved(w.post({ action: 'preview_import', account_id: w.ids.bank, text }));
  assert.deepEqual(data.counts, { ready: 1, uncategorised: 1, unpaired: 1, duplicate: 0, invalid: 0 });
  assert.equal(data.summary, '3 rows in this file for Monzo: 1 ready to import, 1 needs a category, 1 needs its other account.');
  assert.equal(data.other_required_text, 'Choose the other account to import this row.');
  assert.deepEqual(data.rows.map(row => [row.subcategory_key, row.selected, row.tick_with_category, row.other_account_id]),
    [['debt-repayment', false, true, ''], ['groceries', true, false, ''], ['', false, true, '']]);
  // Its category does ask for another account, in the list the screen draws from.
  assert.notEqual(data.categories.out.find(entry => entry.value === 'debt-repayment').other, null);
  assert.equal(data.categories.out.find(entry => entry.value === 'groceries').other, null);
  // Two of them: the words agree.
  const two = saved(w.post({ action: 'preview_import', account_id: w.ids.bank, text: text + '09/12/2026,BARCLAYCARD PAYMENT,-80.00\n' }));
  assert.equal(two.summary, '4 rows in this file for Monzo: 1 ready to import, 1 needs a category, 2 need their other account.');
});

// ── B22: retiring a payee a recurring transaction names ───────────────────────

test('retiring a payee that a recurring transaction still names says so in the question; Confirm then starts with the hint that saving brings the payee back', () => {
  const w = world();
  w.spend('rent', '1000', { occurred_at: '2026-11-01T09:00', payee_name: 'OakHill Lettings' });
  w.spend('groceries', '9', { occurred_at: '2026-11-02T09:00', payee_name: 'Corner Grocer' });
  const payee = name => saved(w.runtime.get({ action: 'view_payees' })).rows.find(row => row.name === name);
  const plain = 'Retire Corner Grocer? It stops being suggested when you add a transaction; its history stays.';
  assert.equal(payee('Corner Grocer').retire.ask, plain);
  assert.equal(payee('OakHill Lettings').retire.ask, plain.replace('Corner Grocer', 'OakHill Lettings'));
  const rent = saved(w.post({ action: 'create_recurring', name: 'Rent', amount: '1000', subcategory_key: 'rent', from_account_id: w.ids.bank, frequency: 'monthly', day_of_month: '19', start_on: '2026-12-01', payee_name: 'OakHill Lettings' })).id;
  assert.equal(payee('OakHill Lettings').retire.ask, 'Retire OakHill Lettings? It stops being suggested when you add a transaction; its history stays. '
    + '1 recurring transaction still names it, and confirming that brings it back: change the payee on Recurring first if it should stay retired.');
  saved(w.post({ action: 'create_recurring', name: 'Service charge', amount: '90', subcategory_key: 'rent', from_account_id: w.ids.bank, frequency: 'monthly', day_of_month: '20', start_on: '2026-12-01', payee_name: 'OakHill Lettings' }));
  assert.ok(payee('OakHill Lettings').retire.ask.endsWith('2 recurring transactions still name it, and confirming one of those brings it back: change the payee on Recurring first if it should stay retired.'));
  assert.equal(payee('Corner Grocer').retire.ask, plain);
  // Before it is retired the Confirm form has nothing to warn of.
  const prefill = () => saved(w.runtime.get({ action: 'view_recurring', month: MONTH })).rows.find(row => row.id === rent).confirm.prefill;
  assert.deepEqual([prefill().payee_name, prefill().payee_hint], ['OakHill Lettings', '']);
  const row = payee('OakHill Lettings');
  saved(w.post({ action: 'retire_payee', id: row.id, expected_updated_at: row.updated_at }));
  assert.deepEqual([prefill().payee_name, prefill().payee_hint], ['OakHill Lettings', 'Existing payee: OakHill Lettings \u00b7 last used for Rent \u00b7 retired; saving brings it back']);
  // The same words the form shows when the name is typed.
  assert.equal(prefill().payee_hint, saved(w.runtime.get({ action: 'match_payee', name: 'OakHill Lettings' })).hint);
});

// ── W09: the example in the payee field ───────────────────────────────────────

test('the example shown in an empty payee field is an invented name, the same one the sample files use, and no real shop', () => {
  const w = world();
  const form = saved(w.runtime.get({ action: 'get_options' })).add_form;
  const placeholders = [...new Set(form.categories.flatMap(category => (category.payee === null || category.payee === undefined ? [] : [category.payee.placeholder])))];
  assert.ok(placeholders.includes('Corner Grocer'));
  for (const text of placeholders) assert.equal(/tesco|sainsbury|asda|aldi|lidl|waitrose|amazon/i.test(text), false, text);
});
