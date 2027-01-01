// The debt plan (0.91, api/plan-*.gs): every debt in one plan, month by month. Every name and figure is invented; the
// months and the interest expected are worked out here by hand, never by the code under test.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const seedEmpty = require('./support/stand-in-seed-empty.cjs');

// On the first of the month unless said: all of the month's interest and repayments are still to come.
function world(day = '2026-12-01') {
  const clock = { now: Date.parse(day + 'T10:00:00Z') };
  const runtime = gasRuntime({ clock });
  seedEmpty(runtime);
  const post = (action, fields) => { clock.now += 1000; return JSON.parse(JSON.stringify(runtime.post({ action, ...fields }))); };
  const ok = (action, fields) => { const answer = post(action, fields); assert.equal(answer.ok, true, JSON.stringify([action, fields, answer])); return answer.data; };
  const account = (name, owed, rate, more = {}) => ok('create_account', { name, institution: '', subtype_key: 'personal-loan', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: String(-owed), ...(rate === null ? {} : { terms: { interest_rate: String(rate) } }), ...more }).id;
  const bank = account('Bank', -5000, null, { subtype_key: 'current' });
  const pays = (to, amount, more = {}) => ok('create_recurring', { name: 'Repay ' + to.slice(0, 6), subcategory_key: 'debt-repayment', from_account_id: bank, to_account_id: to, amount: String(amount), frequency: 'monthly', day_of_month: '5', start_on: '2026-08-01', ...more }).id;
  const set = (change, value, id) => ok('save_debt_plan', { change, value, ...(id === undefined ? {} : { id }) });
  const plan = () => runtime.get({ action: 'view_debts' }).data.plan;
  return { runtime, clock, post, ok, account, bank, pays, set, plan };
}
const ends = plan => plan.rows.map(row => [row.name, row.when]);
const figure = (plan, key) => { const one = plan.figures.find(f => f.key === key); return one === undefined ? null : [one.text, one.note]; };
const choice = (plan, key) => plan.order.options.find(one => one.value === key)?.label;

test('one plan: the extra goes to the first, a cleared debt hands its repayment on, and the figures are those of the whole', () => {
  const w = world();
  w.pays(w.account('Card', 1000, 12), 200); w.pays(w.account('Loan', 500, 0), 100);
  // No extra. Card: 810, 618.10, 424.28, 228.52, then 30.81 with the Loan's 100 handed on from April's end: cleared in May; interest 31.12.
  let plan = w.plan();
  assert.deepEqual([figure(plan, 'free'), figure(plan, 'interest'), figure(plan, 'saved')], [['May 2027', 'in 5 months'], ['\u00a331', ''], null]);
  assert.deepEqual(ends(plan), [['Card', 'May 2027'], ['Loan', 'Apr 2027']]);
  // £100 extra to Card: 710, 417.10, 121.27, and 122.48 clears it in March; what is over (77.52 + 100) clears the Loan's last 100. Interest 22.48.
  w.set('extra', '100');
  plan = w.plan();
  assert.deepEqual([figure(plan, 'free'), figure(plan, 'interest'), figure(plan, 'saved')], [['Mar 2027', 'in 3 months'], ['\u00a322', ''], ['\u00a39', '2 months sooner']]);
  assert.deepEqual([ends(plan), plan.advice, plan.extra.value], [[['Card', 'Mar 2027'], ['Loan', 'Mar 2027']], 'This month, pay \u00a3100 extra to Card.', '100.00'].map((v, i) => (i === 2 ? plan.extra.value : v)));
  assert.match(plan.extra.value, /^100(\.00)?$/);
});

test('a debt whose first repayment is next month is paid from then, not "no repayment" (36)', () => {
  const w = world();
  w.pays(w.account('New loan', 300, 0), 100, { start_on: '2027-01-05' });
  const plan = w.plan();
  assert.deepEqual([ends(plan), plan.rows[0].line], [[['New loan', 'Mar 2027']], '\u00a3300 owed \u00b7 no interest \u00b7 \u00a3100 a month from Jan 2027']);
});

test('the five orders, each with its date and interest; family only once a debt is of that type; moving one makes the order the user\u2019s own', () => {
  const w = world();
  const a = w.account('Dear', 900, 30), b = w.account('Quick', 400, 10), c = w.account('Small', 100, 5);
  w.pays(a, 50); w.pays(b, 200);
  const names = order => { w.set('order', order); return w.plan().rows.map(row => row.name); };
  assert.deepEqual(w.plan().order.options.map(one => one.value), ['rate', 'cash', 'size', 'mine']);
  const aunt = w.account('Aunt', 250, null, { subtype_key: 'family-loan' });
  assert.deepEqual(w.plan().order.options.map(one => one.value), ['rate', 'cash', 'size', 'family', 'mine']);
  assert.deepEqual([names('rate'), names('cash'), names('size'), names('family')], [
    ['Dear', 'Quick', 'Small', 'Aunt'], ['Quick', 'Dear', 'Small', 'Aunt'], ['Small', 'Aunt', 'Quick', 'Dear'], ['Aunt', 'Dear', 'Quick', 'Small']]);
  w.set('order', 'size'); w.set('move', 'first', a); w.set('move', 'down', c);
  let plan = w.plan();
  assert.deepEqual([plan.order.value, plan.rows.map(row => row.name)], ['mine', ['Dear', 'Aunt', 'Small', 'Quick']]);
  assert.deepEqual(plan.rows.map(row => row.actions.map(one => one.key.slice(5)).join()), ['down,by,out', 'first,up,down,by,out', 'first,up,down,by,out', 'first,up,by,out']);
  // One that is new since goes last; the order that was chosen before is still there to choose.
  w.account('Newer', 50, 99);
  assert.deepEqual(w.plan().rows.map(row => row.name), ['Dear', 'Aunt', 'Small', 'Quick', 'Newer']);
  assert.deepEqual([w.post('save_debt_plan', { change: 'move', value: 'up', id: a }).error, w.post('save_debt_plan', { change: 'move', value: 'up', id: 'nobody' }).error], ['plan_invalid', 'account_not_found']);
  assert.match(choice(w.plan(), 'rate'), /^Highest interest \u00b7 \w{3} \d{4} \u00b7 \u00a3\d+$/);
  assert.ok(aunt && b);
});

test('a date: the same is set aside each month whatever the order; one that cannot be met says so', () => {
  const w = world();
  const card = w.account('Card', 1000, 12), tax = w.account('Tax', 600, null);
  w.pays(card, 20);
  w.set('extra', '250'); w.set('by', '2027-02', tax);
  let plan = w.plan();
  // 600 over December, January and February is 200 a month; the other 50 goes to the first in the order.
  assert.deepEqual([plan.advice, plan.rows[1].when, plan.rows[1].by_text, plan.rows[1].tone], ['This month, pay \u00a3200 to Tax and \u00a350 to Card, on top of the repayments.', 'Feb 2027', 'By Feb 2027', 'info']);
  w.set('extra', '100');
  plan = w.plan();
  assert.deepEqual([plan.rows[1].by_text, plan.rows[1].tone], ['Not by Feb 2027', 'danger']);
  assert.ok(plan.warnings[0].startsWith('Not cleared by the date given: Tax.'));
  w.set('by', '', tax);
  assert.deepEqual([w.plan().rows[1].by, w.plan().warnings], ['', []]);
  for (const bad of ['2026-11', '2032-01', 'soon']) assert.equal(w.post('save_debt_plan', { change: 'by', value: bad, id: tax }).error, 'plan_invalid', bad);
});

test('two dates at once: the earlier first, and both are met when the money is enough', () => {
  const w = world();
  const x = w.account('X', 300, null), y = w.account('Y', 300, null);
  w.set('extra', '200'); w.set('by', '2027-02', y); w.set('by', '2027-01', x);
  // 150 and 50, 150 and 50, then 200.
  assert.deepEqual([Object.fromEntries(ends(w.plan())), w.plan().warnings], [{ X: 'Jan 2027', Y: 'Feb 2027' }, []]);
  w.set('extra', '190');
  assert.deepEqual(w.plan().rows.filter(row => row.tone === 'danger').map(row => row.name), ['Y']);
});

test('what is left out is paid by its own repayments, hands nothing on and is still listed; a mortgage starts out', () => {
  const w = world();
  const home = w.account('Home', 100000, 4, { subtype_key: 'mortgage' }), card = w.account('Card', 500, 0), zip = w.account('Zip', 100, 0);
  w.pays(home, 900); w.pays(card, 100); w.pays(zip, 100);
  assert.deepEqual([ends(w.plan()), w.plan().out.rows.map(row => row.name)], [[['Zip', 'Dec 2026'], ['Card', 'Feb 2027']], ['Home']]);
  w.set('out', true, zip);
  let plan = w.plan();
  assert.deepEqual([ends(plan), plan.out.rows.map(row => [row.name, row.when, row.actions[0].key])], [[['Card', 'Apr 2027']], [['Home', 'Left out', 'plan-in'], ['Zip', 'Left out', 'plan-in']]]);
  w.set('out', false, zip); w.set('out', false, home);
  assert.equal(w.plan().out.rows.length, 0);
  assert.ok(w.plan().rows.find(row => row.name === 'Home').when > '');
});

test('never cleared: no date is made up, and the extra that clears it is said against none', () => {
  const w = world();
  w.pays(w.account('Card', 2000, 36), 50);   // £60 of interest a month
  let plan = w.plan();
  assert.deepEqual([figure(plan, 'free'), figure(plan, 'interest'), plan.rows[0].when, choice(plan, 'rate')], [['No date yet', 'what is paid is not enough'], null, 'Never', 'Highest interest \u00b7 no date']);
  assert.ok(plan.warnings[0].includes('never clears Card'));
  w.set('extra', '500');
  plan = w.plan();
  assert.deepEqual([figure(plan, 'saved'), plan.warnings], [['No date', 'it is never all cleared'], []]);
});

test('this month counts only what is still to come: repayments recorded or skipped, and the extra already paid', () => {
  const w = world();
  const card = w.account('Card', 1000, 0), loan = w.account('Loan', 1000, 0), home = w.account('Home', 5000, 0, { subtype_key: 'mortgage' });
  const due = w.pays(card, 100);
  w.set('extra', '300');
  const repay = (to, amount, more = {}) => w.ok('create_transaction', { subcategory_key: 'debt-repayment', from_account_id: w.bank, from_amount: String(amount), to_account_id: to, to_amount: String(amount), occurred_at: '2026-12-01T09:00', ...more });
  repay(card, 100, { recurring_id: due });
  assert.equal(w.plan().advice, 'This month, pay \u00a3300 extra to Card.', 'the repayment itself is no extra');
  repay(home, 900);
  assert.equal(w.plan().advice, 'This month, pay \u00a3300 extra to Card.', 'nor is what goes to a debt outside the plan');
  repay(card, 120);
  assert.equal(w.plan().advice, '\u00a3120 of this month\u2019s extra is paid. Pay \u00a3180 extra to Card.');
  // 780 owed: 180 more this month, then 400 a month: 600, 200, 0.
  assert.equal(w.plan().rows.find(row => row.name === 'Card').when, 'Feb 2027');
  repay(loan, 180);
  assert.equal(w.plan().advice, 'This month\u2019s extra is paid: \u00a3300. Card is next.');
});

test('a debt cleared this month by the extra leaves the plan, and the extra still counts as paid', () => {
  const w = world();
  const small = w.account('Small', 50, 0); w.account('Card', 500, 20);
  w.set('extra', '50');
  w.ok('create_transaction', { subcategory_key: 'debt-repayment', from_account_id: w.bank, from_amount: '50', to_account_id: small, to_amount: '50', occurred_at: '2026-12-01T09:00' });
  assert.deepEqual([w.plan().rows.map(row => row.name), w.plan().advice], [['Card'], 'This month\u2019s extra is paid: \u00a350. Card is next.']);
});

test('part of a month has part of its interest', () => {
  const w = world('2026-12-31');
  w.account('Card', 3100, 120);   // 10% a month: £310 in a whole month, £10 in its last day
  w.set('extra', '5000');
  assert.equal(figure(w.plan(), 'interest')[0], '\u00a310');
});

test('another currency is one pot at today\u2019s rate; the extra stays in the currency it was typed in', () => {
  const w = world();
  const rate = w.runtime.ctx.convert_(1, 'GBP', 'INR', '2026-12-01');
  w.account('Rupees', 50000, 0, { currency_code: 'INR' }); w.account('Loan', 10, 0);
  w.set('extra', '100');
  let plan = w.plan();
  const row = plan.rows.find(one => one.name === 'Rupees'), pounds = 50000 / rate;
  assert.equal(row.line, `\u20b950,000 owed (\u00a3${Math.round(pounds)}) \u00b7 no interest \u00b7 no repayment`);
  // £100 a month on both together, this month included.
  const months = Math.ceil((pounds + 10) / 100) - 1;
  assert.equal(figure(plan, 'free')[1], `in ${months} months`);
  // The extra is kept in the currency it was typed in.
  w.ok('update_setting', { key: 'display_currency', value: 'INR' });
  assert.equal(Math.round(Number(w.plan().extra.value)), Math.round(100 * rate));
});

test('a schedule that ends before the debt does goes on, unless another takes over; what is kept that is not readable means nothing', () => {
  const w = world();
  const a = w.account('Long', 500, 0), b = w.account('Steps', 500, 0);
  w.pays(a, 100, { end_on: '2027-01-31' });
  w.pays(b, 100, { end_on: '2027-01-31' }); w.pays(b, 150, { start_on: '2027-02-01' });
  // Long: 5 months. Steps: 100, 100, 150, 150 (in March).
  assert.deepEqual(Object.fromEntries(ends(w.plan())), { Long: 'Apr 2027', Steps: 'Mar 2027' });
  assert.equal(w.post('update_setting', { key: 'debt_plan', value: '{}' }).error, 'setting_unknown');
  assert.ok(!w.runtime.get({ action: 'view_settings' }).data.settings.some(row => row.key === 'debt_plan'));
  for (const bad of [{ change: 'order', value: 'luck' }, { change: 'what' }, { change: 'out', value: 'yes', id: a }]) assert.equal(w.post('save_debt_plan', bad).error, 'plan_invalid', JSON.stringify(bad));
  for (const [bad, error] of [['-5', 'amount_invalid'], ['lots', 'amount_invalid'], ['1.234', 'amount_decimals']]) assert.equal(w.post('save_debt_plan', { change: 'extra', value: bad }).error, error, bad);
  assert.equal(w.runtime.anon.post({ action: 'save_debt_plan', change: 'extra', value: '5' }).error, 'auth');
});

test('nothing owed, no plan', () => {
  const w = world();
  assert.equal(w.plan(), null);
});
