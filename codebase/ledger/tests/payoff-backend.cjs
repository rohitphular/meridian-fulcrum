// 0.84, server side: preview_payoff. What paying more each month does to each
// debt and which to pay first. Every name and figure is invented; the expected
// months and interest are worked out here, by hand or by the closed formula,
// never by the code under test.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const seedEmpty = require('./support/stand-in-seed-empty.cjs');

function world() {
  const clock = { now: Date.parse('2026-12-15T10:00:00Z') };
  const runtime = gasRuntime({ clock });
  seedEmpty(runtime);
  const ok = (action, fields) => { clock.now += 1000; const answer = JSON.parse(JSON.stringify(runtime.post({ action, ...fields }))); assert.equal(answer.ok, true, JSON.stringify(answer)); return answer.data; };
  const account = fields => ok('create_account', { institution: '', subtype_key: 'personal-loan', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields }).id;
  const bank = account({ name: 'Bank', subtype_key: 'current', opening_balance: '5000' });
  const pay = (to, amount, fields = {}) => ok('create_recurring', { name: 'Repay ' + to.slice(0, 4), subcategory_key: 'debt-repayment', from_account_id: bank, to_account_id: to, amount, frequency: 'monthly', day_of_month: '1', start_on: '2026-08-01', ...fields });
  const plan = extra => ok('preview_payoff', { extra });
  return { runtime, ok, account, pay, plan, bank };
}
const row = (data, name) => data.rows.find(one => one.name === name);

test('interest once a month and then the repayment: the date, the interest, the months and the money saved', () => {
  const w = world();
  // £1,000 at 12%: 1% a month. At £510: 1010-510=500; 505-510 clears: 2 months, £15 of interest.
  // At £1,010: one month, £10 of interest.
  const loan = w.account({ name: 'Loan', opening_balance: '-1000', terms: { interest_rate: '12' } });
  w.pay(loan, '510');
  const one = row(w.plan('500'), 'Loan');
  assert.deepEqual([one.lines[0], one.lines[1]], ['Now: \u00a3510 a month clears it in Feb 2027, about \u00a315 in interest.', 'With the extra: \u00a31,010 a month clears it in Jan 2027, about \u00a310 in interest.']);
  assert.deepEqual([one.amount, one.months_sooner, one.amount_text, one.amount_note, one.first], ['5.00', '1', '\u00a35', 'saved \u00b7 1 month sooner', true]);
});

test('a long loan agrees with the formula for a loan of level payments', () => {
  const w = world();
  const loan = w.account({ name: 'Mortgage', subtype_key: 'mortgage', opening_balance: '-200000', terms: { interest_rate: '4.5' } });
  w.pay(loan, '1200');
  const r = 0.045 / 12, months = payment => Math.ceil(-Math.log(1 - 200000 * r / payment) / Math.log(1 + r));
  const one = row(w.plan('300'), 'Mortgage');
  assert.equal(Number(one.months_sooner), months(1200) - months(1500));
  const exact = payment => { const n = -Math.log(1 - 200000 * r / payment) / Math.log(1 + r); return n * payment - 200000; };
  assert.ok(Math.abs(Number(one.amount) - (exact(1200) - exact(1500))) < 5, one.amount);
});

test('highest rate first, each debt alone; no rate, no repayment, and a repayment under its interest each say so', () => {
  const w = world();
  const card = w.account({ name: 'Card', subtype_key: 'credit-card', opening_balance: '-2000', terms: { interest_rate: '36' } });   // 3%: £60 a month
  const family = w.account({ name: 'Family', opening_balance: '-1000' });
  w.account({ name: 'Idle', opening_balance: '-500', terms: { interest_rate: '12' } });
  w.account({ name: 'Cleared', opening_balance: '0', terms: { interest_rate: '99' } });
  w.pay(card, '50'); w.pay(family, '100');
  const data = w.plan('5');
  assert.deepEqual(data.rows.map(one => [one.name, one.first]), [['Card', true], ['Idle', false], ['Family', false]]);
  assert.equal(data.advice, 'Pay Card first: at 36% every pound there saves the most each month. When it is cleared, put its repayment on the next one down.');
  assert.deepEqual([row(data, 'Card').lines[0], row(data, 'Card').lines[1], row(data, 'Card').amount_note], ['Now: \u00a350 a month does not cover the interest, so it is never cleared.', 'With the extra: \u00a355 a month still does not cover the interest.', 'never cleared']);
  const more = w.plan('100');
  assert.deepEqual([row(more, 'Idle').lines[0], row(more, 'Idle').amount_text, row(more, 'Idle').amount_note], ['Now: no monthly repayment.', 'Jun 2027', 'cleared']);   // 500 at 1%: 405, 309.05, 212.14, 114.26, 15.40, then done: 6 months
  assert.equal(row(more, 'Card').amount_note, 'cleared');
  // No rate: 10 months at £100, 5 at £200, and no interest is claimed.
  assert.deepEqual([row(more, 'Family').lines[0], row(more, 'Family').amount_text, row(more, 'Family').amount_note, row(more, 'Family').lines[2]],
    ['Now: \u00a3100 a month clears it in Oct 2027.', '5 months', 'sooner', 'No interest rate is entered for it, so no interest is counted.']);
});

test('with no rate anywhere it says so; a debt in another currency gets the extra at today\u2019s rate', () => {
  const w = world();
  const rupees = w.account({ name: 'Home loan', currency_code: 'INR', opening_balance: '-100000' });
  const to = w.runtime.ctx.convert_(100, 'GBP', 'INR', '2026-12-15');
  const data = w.plan('100');
  assert.match(data.advice, /^No debt has an interest rate/);
  assert.equal(row(data, 'Home loan').lines[1].includes('\u20b9' + Math.floor(to).toLocaleString('en-IN')), true, row(data, 'Home loan').lines[1]);
  assert.ok(rupees);
});

test('a schedule that ends well before or after the debt is cleared is said, and the two dates are not mixed', () => {
  const w = world();
  const short = w.account({ name: 'Short', opening_balance: '-1000' }), long = w.account({ name: 'Long', opening_balance: '-300' }), even = w.account({ name: 'Even', opening_balance: '-300' });
  w.account({ name: 'x', opening_balance: '-1', terms: { interest_rate: '1' } });
  w.pay(short, '100', { end_on: '2027-03-01' }); w.pay(long, '100', { end_on: '2028-03-01' }); w.pay(even, '100', { end_on: '2027-03-01' });
  const notes = Object.fromEntries(w.plan('10').rows.map(one => [one.name, one.lines[2] ?? '']));
  assert.match(notes.Short, /No interest rate/);
  assert.match(notes.Even, /No interest rate/);
  const rated = world();
  const a = rated.account({ name: 'Short', opening_balance: '-1000', terms: { interest_rate: '6' } }), b = rated.account({ name: 'Long', opening_balance: '-300', terms: { interest_rate: '6' } }), c = rated.account({ name: 'Even', opening_balance: '-290', terms: { interest_rate: '6' } });
  rated.pay(a, '100', { end_on: '2027-03-01' }); rated.pay(b, '100', { end_on: '2028-03-01' }); rated.pay(c, '100', { end_on: '2027-03-01' });
  const said = Object.fromEntries(rated.plan('10').rows.map(one => [one.name, one.lines[2] ?? '']));
  assert.equal(said.Short, 'Its schedule ends in Mar 2027, before it is cleared at 6%.');
  assert.match(said.Long, /^Its schedule runs to Mar 2028, longer than 6% needs\./);
  assert.equal(said.Even, '');
});

test('nothing, zero, a minus, letters and three decimals are refused in words; nothing is written; signed out it is not answered', () => {
  const w = world();
  w.account({ name: 'Loan', opening_balance: '-1000', terms: { interest_rate: '12' } });
  const version = w.runtime.ctx.dataVersion_?.();
  for (const [extra, error] of [['', 'amount_invalid'], [undefined, 'amount_invalid'], ['0', 'amount_invalid'], ['-5', 'amount_invalid'], ['abc', 'amount_invalid'], ['1.234', 'amount_decimals'], ['99999999999', 'amount_too_large']]) {
    const answer = w.runtime.post({ action: 'preview_payoff', extra });
    assert.equal(answer.error, error, String(extra));
    assert.notEqual(answer.message, '');
  }
  w.plan('\u00a350');
  assert.equal(w.runtime.ctx.dataVersion_?.(), version);
  assert.equal(w.runtime.anon.post({ action: 'preview_payoff', extra: '50' }).error, 'auth');
});

test('Debts asks for the extra only while something is owed', () => {
  const w = world();
  const view = () => JSON.parse(JSON.stringify(w.runtime.get({ action: 'view_debts', month: '2026-12' }))).data;
  assert.equal(view().planner, null);
  w.account({ name: 'Loan', opening_balance: '-1000' });
  assert.equal(view().planner.label, 'Extra each month (GBP)');
});
