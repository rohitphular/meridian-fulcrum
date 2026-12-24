// The gaps the count-once rule (0.24) left, server side:
//   1. an investment whose latest valuation is deleted in the sheet is valued
//      from the one before it, with what moved after that before the cut-off;
//   2. Debts' Monthly repayments leaves card repayments out, and says so;
//   4. a recurring card repayment is left out of commitments only as far as
//      recurring spending on that card covers it, on Recurring and in Budget's
//      planned surplus;
//   5. every sentence names the kinds of account by their labels in the
//      lookups ("credit card", "buy now pay later"), never the word "cards".
// (Gap 3, earlier months' report rows, needed no change: the Reports step of a
// sync rebuilds every month from the full history. jobs/tests/integration/
// test_reports.py holds that.)
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');
const GBP = 68.42, INR = 7868.30;   // grams of gold; £1 is ₹115

function setup() {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  const sheet = runtime.ctx.ratesSheet_();
  [['2026-06-01', 'GBP', GBP], ['2026-06-01', 'INR', INR]].forEach(([rate_on, currency_code, rate]) => {
    const row = { rate_on, currency_code, rate, source: 'script', id: 'x', created_at: 'x', updated_at: 'x', deleted_at: '' };
    sheet.rows.push(sheet.rows[0].map(h => row[h] ?? ''));
  });
  runtime.ctx.bumpDataVersion_();
  const post = body => { clock.now += 1000; return runtime.post(body); };
  const ok = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const get = params => ok(runtime.get(params));
  const account = fields => ok(post({ action: 'create_account', name: 'Account', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-06-01', opening_balance: '0', ...fields })).id;
  const recurring = (name, key, fields, amount, more = {}) => ok(post({ action: 'create_recurring', name, subcategory_key: key, ...fields, amount, frequency: 'monthly', day_of_month: '15', start_on: '2026-11-01', ...more }));
  const cell = (tab, find, column, value) => {
    const found = runtime.sheets.find(entry => entry.name === tab), head = found.rows[0];
    found.rows.slice(1).filter(row => find(name => row[head.indexOf(name)])).forEach(row => { row[head.indexOf(column)] = value; });
    runtime.ctx.bumpDataVersion_();
  };
  return { runtime, clock, post, ok, get, account, recurring, cell };
}
function debtsBook() {
  const s = setup();
  const ids = {
    bank:  s.account({ name: 'Lloyds', opening_balance: '5000' }),
    card:  s.account({ name: 'Barclaycard', subtype_key: 'credit-card', opening_balance: '-900' }),
    other: s.account({ name: 'Amex', subtype_key: 'credit-card', opening_balance: '-100' }),
    later: s.account({ name: 'Klarna', subtype_key: 'bnpl', opening_balance: '-150' }),
    loan:  s.account({ name: 'Lendable', subtype_key: 'personal-loan', opening_balance: '-1594' }),
  };
  return { ...s, ids };
}
const figureOf = (view, key) => view.figures.find(entry => entry.key === key);

// ── 1. A deleted latest valuation ─────────────────────────────────────────────

test('when the latest valuation is deleted in the sheet, the one before it values the account with what moved after it, from the report, without a sync', () => {
  const s = setup();
  const bank = s.account({ name: 'Lloyds', opening_balance: '10000' }), shares = s.account({ name: 'ISA', subtype_key: 'stocks-shares' });
  s.ok(s.post({ action: 'create_valuation', account_id: shares, valued_on: '2026-06-30', value: '4000', note: '' }));
  s.ok(s.post({ action: 'create_valuation', account_id: shares, valued_on: '2026-07-31', value: '5000', note: '' }));
  s.ok(s.post({ action: 'create_transaction', subcategory_key: 'invest', from_account_id: bank, from_amount: '250', to_account_id: shares, to_amount: '250', occurred_at: '2026-10-02T10:00' }));
  // The job has pruned up to 1 September. July's 500 and August's 400 into the ISA are only in its checkpoint.
  const checkpoints = s.runtime.ctx.checkpointsSheet_();
  [[bank, 9100], [shares, 900]].forEach(([account_id, balance], index) => {
    const row = { account_id, checkpoint_on: '2026-09-01', balance, id: '00000000-0000-4000-9000-00000000000' + index, created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z', deleted_at: '' };
    checkpoints.rows.push(checkpoints.rows[0].map(h => row[h] ?? ''));
  });
  const carry = entry => {
    const reports = s.runtime.ctx.reportsSheet_();
    reports.rows.length = 1;
    const row = { report_key: 'valuation-carry', period: 'all', generated_at: '2026-12-21T11:00:00.000Z', payload: JSON.stringify({ display_currency: 'GBP', cutoff: '2026-09-01', accounts: { [shares]: entry } }),
      id: '00000000-0000-4000-a000-000000000001', created_at: 'x', updated_at: 'x', deleted_at: '' };
    reports.rows.push(reports.rows[0].map(h => row[h] ?? ''));
    s.runtime.ctx.bumpDataVersion_();
  };
  const value = () => s.get({ action: 'view_accounts' }).groups.flatMap(group => group.accounts).find(row => row.id === shares).value;
  const worth = () => s.get({ action: 'view_home' }).net_worth.amount;
  carry({ valued_on: '2026-07-31', moved: '400.00', earlier: { '2026-06-30': '900.00' } });
  assert.deepEqual([value(), worth()], ['5650.00', '14500.00']);   // 5,000 + 400 + 250; the bank holds 8,850

  // Deleted by hand: the valuation of 30 June is the latest again. 4,000 + 900 that moved before the cut-off + 250 after it.
  const remove = on => s.cell('account_valuations', at => at('account_id') === shares && s.runtime.ctx.dayText_(at('valued_on')) === on, 'deleted_at', '2026-12-21T12:00:00.000Z');
  remove('2026-07-31');
  assert.deepEqual([value(), worth()], ['5150.00', '14000.00']);
  // The accounts' own total says the same.
  assert.equal(s.get({ action: 'view_accounts' }).net_worth.amount, '14000.00');

  // A report from before this was carried has nothing for 30 June: only what the sheet holds counts, as before.
  carry({ valued_on: '2026-07-31', moved: '400.00' });
  assert.equal(value(), '4250.00');
  // A figure that is not money, or an `earlier` that is not a list by day, is not used.
  carry({ valued_on: '2026-07-31', moved: '400.00', earlier: { '2026-06-30': 'lots' } });
  assert.equal(value(), '4250.00');
  carry({ valued_on: '2026-07-31', moved: '400.00', earlier: ['900.00'] });
  assert.equal(value(), '4250.00');
  // With every valuation deleted the account is its balance: the checkpoint and the sheet's rows.
  carry({ valued_on: '2026-07-31', moved: '400.00', earlier: { '2026-06-30': '900.00' } });
  remove('2026-06-30');
  assert.equal(value(), '1150.00');
});

// ── 2. Debts: Monthly repayments ──────────────────────────────────────────────

test('Debts: Monthly repayments leaves out what goes to cards and buy now pay later, the note says how much, and each debt still shows its own repayment', () => {
  const s = debtsBook();
  s.recurring('Pay', 'monthly-pay', { to_account_id: s.ids.bank }, '2000');
  s.recurring('Loan', 'debt-repayment', { from_account_id: s.ids.bank, to_account_id: s.ids.loan }, '200', { end_on: '2027-09-15' });
  let view = s.get({ action: 'view_debts' });
  assert.deepEqual([figureOf(view, 'monthly').amount, figureOf(view, 'monthly').note], ['200.00', '10% of expected income']);

  s.recurring('Card', 'debt-repayment', { from_account_id: s.ids.bank, to_account_id: s.ids.card }, '300');
  view = s.get({ action: 'view_debts' });
  assert.deepEqual([figureOf(view, 'monthly').amount, figureOf(view, 'monthly').text], ['200.00', '£200']);
  assert.equal(figureOf(view, 'monthly').note, '10% of expected income; £300 to credit card accounts is not counted: what is bought on them is already Spending');
  assert.equal(view.debts.find(debt => debt.name === 'Barclaycard').line, '£300 a month');

  s.recurring('Klarna', 'debt-repayment', { from_account_id: s.ids.bank, to_account_id: s.ids.later }, '50', { end_on: '2027-03-15' });
  view = s.get({ action: 'view_debts' });
  assert.equal(figureOf(view, 'monthly').note, '10% of expected income; £350 to credit card and buy now pay later accounts is not counted: what is bought on them is already Spending');
  // Still to pay is every payment to the end of a debt, whatever kind it is.
  assert.equal(figureOf(view, 'to_pay').amount, (200 * 9 + 50 * 3).toFixed(2));
  // The timeline steps the same total down: a card's end takes nothing off it, and says why.
  assert.deepEqual(view.timeline.rows.map(row => [row.name, row.frees, row.remaining, row.text]), [
    ['Klarna', '50.00', '200.00', 'its £50 a month is not in Monthly repayments \u2192 repayments stay at £200'],
    ['Lendable', '200.00', '0.00', 'frees £200 a month \u2192 repayments fall to £0'],
  ]);
});

test('Debts: with no expected income the note is only about the cards, and with no card repayment only about income', () => {
  const s = debtsBook();
  s.recurring('Card', 'debt-repayment', { from_account_id: s.ids.bank, to_account_id: s.ids.card }, '300');
  let view = s.get({ action: 'view_debts' });
  assert.deepEqual([figureOf(view, 'monthly').amount, figureOf(view, 'monthly').note], ['0.00', '£300 to credit card accounts is not counted: what is bought on them is already Spending']);
  // A card repayment that has not started is no part of anything monthly.
  const t = debtsBook();
  t.recurring('Card', 'debt-repayment', { from_account_id: t.ids.bank, to_account_id: t.ids.card }, '300', { start_on: '2027-02-01' });
  view = t.get({ action: 'view_debts' });
  assert.deepEqual([figureOf(view, 'monthly').amount, figureOf(view, 'monthly').note], ['0.00', '']);
});

// ── 4. Recurring and planned surplus ──────────────────────────────────────────

test('Recurring: a card repayment with no recurring spending on the card is a commitment, so Left after commitments no longer reads high', () => {
  const s = debtsBook();
  const view = () => s.get({ action: 'view_recurring', month: '2026-12' });
  const shown = () => { const v = view(); return [figureOf(v, 'commitments').amount, figureOf(v, 'left').amount, figureOf(v, 'commitments').note]; };
  s.recurring('Pay', 'monthly-pay', { to_account_id: s.ids.bank }, '2000');
  s.recurring('Rent', 'rent', { from_account_id: s.ids.bank }, '800');
  s.recurring('Card', 'debt-repayment', { from_account_id: s.ids.bank, to_account_id: s.ids.card }, '300');
  // Nothing planned is bought on the card: the £300 leaves the bank for things no recurring transaction expects.
  assert.deepEqual(shown(), ['1100.00', '900.00', 'bills and debt repayments']);

  // £120 of recurring spending on that card is already a commitment: that much of the repayment is not a second one.
  s.recurring('Gym', 'gym', { from_account_id: s.ids.card }, '120');
  assert.deepEqual(shown(), ['1100.00', '900.00', 'bills and debt repayments; £120 to credit card accounts is already counted as bills']);
  // Spending on another card covers nothing of this one, and a card with spending and no repayment is just a bill.
  s.recurring('Phone', 'mobile-phone', { from_account_id: s.ids.other }, '40');
  assert.deepEqual(shown(), ['1140.00', '860.00', 'bills and debt repayments; £120 to credit card accounts is already counted as bills']);
  // More bought on the card than is repaid: the whole repayment is covered, and no more than it.
  s.recurring('Streaming', 'streaming', { from_account_id: s.ids.card }, '400');
  assert.deepEqual(shown(), ['1360.00', '640.00', 'bills and debt repayments; £300 to credit card accounts is already counted as bills']);
  // Buy now pay later is the same, and the note names both kinds.
  s.recurring('Sofa', 'household-goods', { from_account_id: s.ids.later }, '50');
  s.recurring('Klarna', 'debt-repayment', { from_account_id: s.ids.bank, to_account_id: s.ids.later }, '80');
  assert.deepEqual(shown(), ['1440.00', '560.00', 'bills and debt repayments; £350 to credit card and buy now pay later accounts is already counted as bills']);
  // Budget's planned surplus has the same commitments, to the penny.
  const planned = s.get({ action: 'view_budget', month: '2026-12' }).planned;
  assert.deepEqual([planned.income, planned.commitments, planned.cards, planned.cards_counted, planned.amount], ['2000.00', '1440.00', '350.00', '30.00', '560.00']);
  assert.equal(planned.note, '£350 of repayments to credit card and buy now pay later accounts is not a commitment here: the recurring spending on them already is. '
    + '£30 of repayments to buy now pay later accounts is a commitment: no recurring spending on them covers it.');
});

test('Recurring: the cover is worked out in the display currency, card by card, for a card and a repayment in another currency', () => {
  const s = debtsBook();
  const rupees = s.account({ name: 'HDFC', subtype_key: 'savings', currency_code: 'INR', opening_balance: '500000' });
  const icici = s.account({ name: 'ICICI Card', subtype_key: 'credit-card', currency_code: 'INR' });
  s.recurring('Pay', 'monthly-pay', { to_account_id: s.ids.bank }, '2000');
  s.recurring('Tiffin', 'groceries', { from_account_id: icici }, '2300');                                    // ₹2,300 is £20
  s.recurring('Rupee card', 'debt-repayment', { from_account_id: rupees, to_account_id: icici }, '11500');   // ₹11,500 is £100
  const view = s.get({ action: 'view_recurring', month: '2026-12' });
  assert.deepEqual([figureOf(view, 'commitments').amount, figureOf(view, 'left').amount], ['100.00', '1900.00']);
  assert.equal(figureOf(view, 'commitments').note, 'bills and debt repayments; £20 to credit card accounts is already counted as bills');
});

test('Budget: a card repayment that is a commitment pays for what the targets plan, so that much of the targets is not counted a second time, and the note says what was assumed', () => {
  const s = debtsBook();
  const planned = () => s.get({ action: 'view_budget', month: '2026-12' }).planned;
  const set = (key, amount) => s.ok(s.post({ action: 'set_budget', subcategory_key: key, amount, month: '2026-11' }));
  s.recurring('Pay', 'monthly-pay', { to_account_id: s.ids.bank }, '2000');
  s.recurring('Rent', 'rent', { from_account_id: s.ids.bank }, '800');
  s.recurring('Card', 'debt-repayment', { from_account_id: s.ids.bank, to_account_id: s.ids.card }, '300');
  // No target: the repayment is all that is known to leave the bank.
  let p = planned();
  assert.deepEqual([p.commitments, p.cards, p.cards_counted, p.targets_on_cards, p.targets, p.amount, p.text], ['1100.00', '0.00', '300.00', '0.00', '0.00', '900.00', '£900']);
  assert.equal(p.note, '£300 of repayments to credit card accounts is a commitment: no recurring spending on them covers it.');
  assert.equal(p.line, 'Expected income £2,000 \u2212 commitments £1,100. No target applies to December 2026 yet.');

  // Targets smaller than the repayment: the repayment already pays for all of them.
  set('groceries', '100');
  p = planned();
  assert.deepEqual([p.commitments, p.targets_on_cards, p.targets, p.amount], ['1100.00', '100.00', '0.00', '900.00']);
  assert.equal(p.note, '£300 of repayments to credit card accounts is a commitment, and £100 of the targets is taken to be bought on them, so it is not counted a second time.');
  // Targets larger than the repayment: only the rest of them is counted on top. 2,000 − 1,100 − (450 − 300).
  set('clothing', '350');
  p = planned();
  assert.deepEqual([p.commitments, p.targets_on_cards, p.targets, p.amount], ['1100.00', '300.00', '150.00', '750.00']);
  assert.equal(p.line, 'Expected income £2,000 \u2212 commitments £1,100 \u2212 targets £150.');
  assert.equal(p.note, '£300 of repayments to credit card accounts is a commitment, and £300 of the targets is taken to be bought on them, so it is not counted a second time.');
  // Never more than the plan's own parts: income − commitments − targets is the figure shown.
  assert.equal(Math.round(Number(p.amount) * 100), Math.round(Number(p.income) * 100) - Math.round(Number(p.commitments) * 100) - Math.round(Number(p.targets) * 100));

  // A loan repayment is a commitment as it always was, and takes nothing off the targets.
  const t = debtsBook();
  t.recurring('Pay', 'monthly-pay', { to_account_id: t.ids.bank }, '2000');
  t.recurring('Loan', 'debt-repayment', { from_account_id: t.ids.bank, to_account_id: t.ids.loan }, '300');
  t.ok(t.post({ action: 'set_budget', subcategory_key: 'groceries', amount: '100', month: '2026-11' }));
  p = t.get({ action: 'view_budget', month: '2026-12' }).planned;
  assert.deepEqual([p.commitments, p.cards, p.cards_counted, p.targets_on_cards, p.targets, p.amount, p.note], ['300.00', '0.00', '0.00', '0.00', '100.00', '1600.00', '']);
});

// ── 5. The words ──────────────────────────────────────────────────────────────

test('the sentences name the kinds of account by the labels in the sheet, in list order: no screen says "cards" for buy now pay later', () => {
  const s = debtsBook();
  const pay = (to, amount) => s.ok(s.post({ action: 'create_transaction', subcategory_key: 'debt-repayment', from_account_id: s.ids.bank, from_amount: amount, to_account_id: to, to_amount: amount, occurred_at: '2026-12-10T12:00' }));
  const note = () => s.get({ action: 'view_home', month: '2026-12' }).cards_paid.note;
  pay(s.ids.later, '40');
  assert.equal(note(), '£40 paid to buy now pay later accounts is not counted here: what was bought on them is already in Spending.');
  pay(s.ids.card, '60');
  assert.equal(note(), '£100 paid to credit card and buy now pay later accounts is not counted here: what was bought on them is already in Spending.');
  assert.equal(s.runtime.ctx.subtypeWords_({}), '');
  assert.equal(s.runtime.ctx.subtypeWords_({ bnpl: true, 'credit-card': true, 'personal-loan': true }), 'credit card, personal loan and buy now pay later accounts');
  // The label is edited in the sheet: every sentence follows it.
  s.cell('account_types', at => at('subtype_key') === 'bnpl', 'subtype_value', 'Pay in 3');
  assert.equal(note(), '£100 paid to credit card and pay in 3 accounts is not counted here: what was bought on them is already in Spending.');
  s.recurring('Klarna', 'debt-repayment', { from_account_id: s.ids.bank, to_account_id: s.ids.later }, '80');
  s.recurring('Pay', 'monthly-pay', { to_account_id: s.ids.bank }, '2000');
  assert.equal(figureOf(s.get({ action: 'view_debts' }), 'monthly').note, '0% of expected income; £80 to pay in 3 accounts is not counted: what is bought on them is already Spending');
  assert.equal(s.get({ action: 'view_budget', month: '2026-12' }).planned.note, '£80 of repayments to pay in 3 accounts is a commitment: no recurring spending on them covers it.');
  // No file of the server names a kind of account in a sentence about repayments.
  const fs = require('node:fs'), path = require('node:path');
  for (const file of ['home-core.gs', 'recurring-core.gs', 'recurring-view.gs', 'budgets-core.gs', 'debts-core.gs']) {
    const source = fs.readFileSync(path.join(__dirname, '..', 'api', file), 'utf8').split('\n').filter(line => !line.trim().startsWith('//')).join('\n');
    assert.equal(/'[^'\n]*\b(to|on) (the )?cards\b[^'\n]*'/.test(source), false, file);
    assert.equal(/credit-card|bnpl/.test(source), false, file);
  }
});
