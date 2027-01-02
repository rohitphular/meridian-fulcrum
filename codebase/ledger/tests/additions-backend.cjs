// Version 0.20, server side: four things that were left out.
//   1. Planned surplus on Budget.
//   2. All-time figures after a prune: every payee, the Payees summaries, the
//      merge count, "retired, not removed", and the lock on a recurring amount.
//   3. Net worth by month on Home, and all-time totals by beneficiary on Budget.
//   4. restore_data: the sheet's tabs written again from what the job sends.
// Today is fixed at 19 November 2026. Until a report exists every screen
// answers as it did before. Refusals are tested first within each part.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-11-19T12:00:00Z');
const MONTH = '2026-11';
const SECRET = 'test-job-secret-0123456789abcdef';
const CUTOFF = '2026-08-01';
const AT = '2026-11-19T12:30:00.000Z';
// Rates in grams of gold: £1 is ₹115 at these, to the penny.
const GBP = 68.42, INR = 7868.30;

function base({ rates = true, properties = { LEDGER_JOB_SECRET: SECRET } } = {}) {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock, properties });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  if (rates) {
    const sheet = runtime.ctx.ratesSheet_();
    [['2026-06-01', 'GBP', GBP], ['2026-06-01', 'INR', INR]].forEach(([rate_on, currency_code, rate], i) => {
      const row = { rate_on, currency_code, rate, source: 'script', id: '00000000-0000-4000-8000-00000000000' + i, created_at: '2026-06-01T00:00:00.000Z', updated_at: '2026-06-01T00:00:00.000Z', deleted_at: '' };
      sheet.rows.push(sheet.rows[0].map(h => row[h] ?? ''));
    });
    runtime.ctx.bumpDataVersion_();
  }
  const send = body => { clock.now += 1000; return runtime.post(body); };
  const post = body => { const response = send(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const account = fields => post({ action: 'create_account', name: 'Account', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-06-01', opening_balance: '0', ...fields }).id;
  let token = null;
  const get = params => runtime.get(token === null ? params : { ...params, token });
  const view = (action, more = {}) => { const response = get({ action, ...more }); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const moveTo = iso => { clock.now = Date.parse(iso); token = runtime.ctx.createSession_().token; };
  const tab = name => runtime.sheets.find(sheet => sheet.name === name);
  const objects = name => { const sheet = tab(name); if (!sheet) return []; const [headers, ...rows] = sheet.rows; return rows.filter(row => row.some(cell => cell !== '')).map(row => Object.fromEntries(headers.map((header, i) => [header, row[i]]))); };
  const job = body => { clock.now += 1000; return runtime.post({ job_secret: SECRET, ...body }); };
  const snapshot = () => JSON.stringify(runtime.sheets.filter(sheet => sheet.name !== 'audit_access').map(sheet => [sheet.name, sheet.rows]));
  return { runtime, clock, send, post, account, get, view, moveTo, tab, objects, job, snapshot };
}

// ── 1. Planned surplus ───────────────────────────────────────────────────────

function plan(options = {}) {
  const s = base(options);
  const ids = {
    bank: s.account({ name: 'Example Bank', opening_balance: '5000' }),
    rupees: s.account({ name: 'HDFC', subtype_key: 'savings', currency_code: 'INR', opening_balance: '500000' }),
    loan: s.account({ name: 'Lendable', subtype_key: 'personal-loan', opening_balance: '-1594', terms: { interest_rate: '12.9', end_on: '2027-06-01' } }),
  };
  const recurring = fields => s.post({ action: 'create_recurring', name: 'Recurring', subcategory_key: 'rent', amount: '1000', frequency: 'monthly', day_of_month: '1', start_on: '2026-08-01', end_on: '', ...fields });
  const salary = (fields = {}) => recurring({ name: 'Salary', subcategory_key: 'monthly-pay', to_account_id: ids.bank, amount: '6400', day_of_month: '24', ...fields });
  const rent = (fields = {}) => recurring({ name: 'Rent', from_account_id: ids.bank, ...fields });
  const repayment = (fields = {}) => recurring({ name: 'Loan', subcategory_key: 'debt-repayment', from_account_id: ids.bank, to_account_id: ids.loan, amount: '500', ...fields });
  const target = (key, amount, month = MONTH) => s.post({ action: 'set_budget', subcategory_key: key, amount, month });
  const planned = (month = MONTH) => s.view('view_budget', { month }).planned;
  const figures = (month = MONTH) => Object.fromEntries(s.view('view_recurring', { month }).figures.map(figure => [figure.key, figure.amount]));
  return { ...s, ids, recurring, salary, rent, repayment, target, planned, figures };
}

test('planned surplus is one subtraction: expected income less the budget, bills included, less the debt repayments', () => {
  const p = plan();
  p.salary(); p.rent(); p.repayment();
  p.target('groceries', '250'); p.target('eating-out', '80'); p.target('takeaway-delivery', '0');
  const planned = p.planned();
  // The rent has no target, so its bill is what is planned for it: 6,400 − (1,000 + 250 + 80 + 0) − 500 = 4,570.
  assert.deepEqual([planned.show, planned.has_figure, planned.title, planned.amount, planned.text, planned.tone], [true, true, 'Planned surplus', '4570.00', '£4,570', 'pos']);
  assert.deepEqual([planned.income, planned.budget, planned.targets, planned.bills, planned.debts], ['6400.00', '1330.00', '330.00', '1000.00', '500.00']);
  assert.equal(planned.line, 'Expected income £6,400 − budget £1,330 − debt repayments £500 = £4,570.');
  assert.equal(planned.note, '');
  // Income and commitments are the very figures Recurring shows for the month.
  const figures = p.figures();
  assert.deepEqual([planned.income, planned.commitments], [figures.income, figures.commitments]);
  assert.equal(Number(planned.amount), Number(figures.left) - 330);
  // The strip is that sum, and the list under it adds up to it: the bill with no target has a line, and the debts are the last of it.
  const data = p.view('view_budget', { month: MONTH });
  assert.deepEqual(data.figures.map(one => [one.label, one.text, one.note]), [['Income', '£6,400', 'expected in November'], ['− Budget', '£1,330', 'bills included'], ['− Debt repayments', '£500', 'from Recurring'], ['= Planned surplus', '£4,570', 'left at the end']]);
  assert.deepEqual(data.groups.map(group => [group.name, group.target]), [['Housing', '1000.00'], ['Food', '330.00'], ['Debt repayments', '500.00']]);
  assert.deepEqual(data.groups[0].rows.map(row => [row.name, row.target, row.cells.detail]), [['Rent', '1000.00', 'Bill £1,000.00 on the 1st · no target set']]);
  assert.deepEqual(data.groups[2].rows.map(row => [row.name, row.target, row.end_text, row.cells.detail]), [['Lendable', '500.00', '£500 to pay', 'on the 1st']]);
  assert.equal(data.sub, '4 subcategories · 3 targets');
});

test('a target covers the bills in it; bills that are more than it count in full, and the screen says so', () => {
  const p = plan();
  p.salary(); p.rent();
  p.target('rent', '1200'); p.target('groceries', '250');
  let planned = p.planned();
  // 6,400 − (1,200 + 250): the 1,000 that recurs is inside the 1,200.
  assert.deepEqual([planned.amount, planned.budget, planned.bills, planned.commitments], ['4950.00', '1450.00', '1000.00', '1000.00']);
  // A second one inside its target changes nothing.
  p.recurring({ name: 'Shop', subcategory_key: 'groceries', from_account_id: p.ids.bank, amount: '200', day_of_month: '5' });
  assert.deepEqual([p.planned().amount, p.planned().budget, p.view('view_budget', { month: MONTH }).plan_note], ['4950.00', '1450.00', '']);
  // Two more make 420 of it: the 420 is counted, not the 250.
  p.recurring({ name: 'Veg box', subcategory_key: 'groceries', from_account_id: p.ids.bank, amount: '220', day_of_month: '9' });
  const data = p.view('view_budget', { month: MONTH });
  assert.deepEqual([data.planned.amount, data.planned.budget, data.planned.targets], ['4780.00', '1620.00', '1450.00']);
  assert.equal(data.plan_note, 'Groceries: bills of £420 are more than your £250 target, so £420 is counted.');
  const row = data.groups.flatMap(group => group.rows).find(one => one.key === 'groceries');
  assert.deepEqual([row.target, row.left, row.cells.detail], ['420.00', '420.00', '2 bills, £420.00 · your target is £250.00']);
  // What is set is still what was typed, for the form and for a copy.
  assert.equal(data.form.targets.groceries, '250');
  assert.match(data.figures.find(one => one.key === 'budget').info.lines[1], /more than their target/);
  // More than one is named in one sentence; a month that is over has no warning.
  p.target('rent', '900');
  assert.equal(p.view('view_budget', { month: MONTH }).plan_note, 'Bills are more than your target for Rent and Groceries, so the bills are counted.');
  p.moveTo('2026-12-10T12:00:00Z');
  assert.equal(p.view('view_budget', { month: MONTH }).plan_note, '');
});

test('the debts end the list: what is paid, what is left, and the extra; none of it is spending', () => {
  const p = plan();
  p.salary(); p.target('groceries', '250');
  const loan = p.repayment({ day_of_month: '5' });
  p.post({ action: 'save_debt_plan', change: 'extra', value: '300' });
  const view = () => p.view('view_budget', { month: MONTH }), debts = data => data.groups.at(-1);
  let data = view();
  assert.deepEqual([data.planned.debts, data.planned.extra, data.planned.amount], ['800.00', '300.00', '5350.00']);
  assert.deepEqual([data.figures[2].text, data.figures[2].note], ['£800', '£300 extra included']);
  assert.deepEqual(debts(data).rows.map(row => [row.name, row.target, row.spent, row.left]), [['Lendable', '500.00', '0.00', '500.00'], ['Extra for debts', '300.00', '0.00', '300.00']]);
  p.post({ action: 'create_transaction', subcategory_key: 'debt-repayment', from_account_id: p.ids.bank, from_amount: '500', to_account_id: p.ids.loan, to_amount: '500', occurred_at: '2026-11-05T09:00', recurring_id: loan.id });
  data = view();
  assert.deepEqual([debts(data).target, debts(data).spent, debts(data).left, debts(data).end_text], ['800.00', '500.00', '300.00', '£300 to pay']);
  assert.deepEqual(debts(data).rows.map(row => [row.name, row.spent, row.end_text, row.bar.percent]), [['Lendable', '500.00', 'paid', '100.00'], ['Extra for debts', '0.00', '£300 to pay', '0.00']]);
  // Spending, its two parts, the people and the budget spent know nothing of it.
  assert.deepEqual([data.spending.amount, data.split.rows, data.beneficiaries.rows, data.progress.rows[1].small], ['0.00', [], [], '£0.00 of £250.00']);
});

test('a repayment recorded without its link is paid here as it is in Forecast, whatever its amount; a second payment to the debt is not it', () => {
  for (const [amount, day, paid, toPay] of [['500', '18', '500.00', 'paid'], ['480', '19', '480.00', 'paid'], ['60', '03', '0.00', '£500 to pay']]) {
    const p = plan();
    p.salary(); p.repayment({ day_of_month: '18' });
    p.post({ action: 'create_transaction', subcategory_key: 'debt-repayment', from_account_id: p.ids.bank, from_amount: amount, to_account_id: p.ids.loan, to_amount: amount, occurred_at: `2026-11-${day}T09:00` });
    const row = p.view('view_budget', { month: MONTH }).groups.at(-1).rows[0];
    assert.deepEqual([row.target, row.spent, row.end_text], ['500.00', paid, toPay], amount);
  }
});

test('with income expected and no target yet the bills are the budget', () => {
  const p = plan();
  p.salary(); p.rent();
  const planned = p.planned();
  assert.deepEqual([planned.show, planned.has_figure, planned.amount, planned.budget, planned.targets], [true, true, '5400.00', '1000.00', '0.00']);
  assert.equal(planned.line, 'Expected income £6,400 − budget £1,000 = £5,400.');
  assert.equal(planned.amount, p.figures().left);
  // Nothing owed and nothing repaid: no figure and no line for debts.
  const data = p.view('view_budget', { month: MONTH });
  assert.deepEqual([data.figures.map(one => one.key), data.groups.map(group => group.key)], [['income', 'budget', 'planned'], ['housing']]);
  // Pay alone: the strip says where to start.
  const q = plan(); q.salary();
  assert.deepEqual([q.view('view_budget', { month: MONTH }).figures[1].text, q.view('view_budget', { month: MONTH }).figures[1].note], ['£0', 'set the first target above']);
});

test('with no expected income there is no figure, only a sentence that points to Recurring', () => {
  const p = plan();
  p.rent(); p.target('groceries', '250');
  const planned = p.planned();
  assert.deepEqual([planned.show, planned.has_figure, planned.amount, planned.text, planned.tone], [true, false, '', '', '']);
  assert.equal(planned.line, 'No income is expected in November 2026, so there is no planned surplus yet. Add your pay on Recurring.');
  assert.equal(planned.note, '');
  // Targets alone, with nothing recurring at all: the same.
  const q = plan();
  q.target('groceries', '250');
  assert.deepEqual([q.planned().show, q.planned().has_figure], [true, false]);
});

test('with nothing planned at all the card is not shown, and the rest of Budget is as it was', () => {
  const p = plan();
  const data = p.view('view_budget', { month: MONTH });
  assert.deepEqual([data.planned.show, data.planned.has_figure, data.planned.text], [false, false, '']);
  assert.deepEqual([data.title, data.groups, data.beneficiaries.rows], ['Budget', [], []]);
});

test('a plan that does not cover itself is negative and red; one that leaves something is green, one that leaves nothing is neither', () => {
  const p = plan();
  p.salary({ amount: '900' }); p.rent(); p.target('groceries', '250');
  const planned = p.planned();
  assert.deepEqual([planned.amount, planned.text, planned.tone], ['-350.00', '−£350', 'neg']);
  const q = plan();
  q.salary({ amount: '1250' }); q.rent(); q.target('groceries', '250');
  assert.deepEqual([q.planned().amount, q.planned().tone], ['0.00', '']);
});

test('the month decides: a target or a recurring transaction that does not reach the month is left out', () => {
  const p = plan();
  p.salary(); p.rent({ start_on: '2026-12-01' }); p.target('groceries', '250', '2026-12');
  // November: the rent has not started and the target does not apply yet.
  assert.deepEqual([p.planned().amount, p.planned().commitments, p.planned().budget], ['6400.00', '0.00', '0.00']);
  const december = p.planned('2026-12');
  assert.deepEqual([december.amount, december.commitments, december.budget], ['5150.00', '1000.00', '1250.00']);
  assert.deepEqual([december.income, december.commitments], [p.figures('2026-12').income, p.figures('2026-12').commitments]);
});

test('rupees are converted at the latest rate on or before today, exactly as Recurring has them, and no fixed rate can be set', () => {
  const p = plan();
  p.salary();
  p.recurring({ name: 'India rent', subcategory_key: 'rent', from_account_id: p.ids.rupees, amount: '23000' });
  const before = p.planned();
  const today = (23000 * GBP / INR);
  assert.equal(before.commitments, (Math.round(today * 100) / 100).toFixed(2));
  assert.equal(before.commitments, p.figures().commitments);
  assert.equal(before.note, '');
  // No fixed rate is used anywhere: the old planning rate setting is refused.
  assert.equal(p.runtime.post({ action: 'update_setting', key: 'planning_rate_GBP_INR', value: '115' }).error, 'setting_unknown');
  const after = p.planned();
  assert.deepEqual([after.commitments, after.amount, after.note], [before.commitments, before.amount, '']);
  assert.equal(after.commitments, p.figures().commitments);
});

test('a currency with no rate is left out and named in the screen\u2019s note, as everywhere else on Budget', () => {
  const p = plan({ rates: false });
  p.salary();
  p.recurring({ name: 'India rent', from_account_id: p.ids.rupees, amount: '23000' });
  const data = p.view('view_budget', { month: MONTH });
  assert.deepEqual([data.planned.amount, data.planned.commitments], ['6400.00', '0.00']);
  assert.match(data.note, /no exchange rate for INR/);
});

test('one that was switched off counts only in a month where it was confirmed, as on Recurring', () => {
  const p = plan();
  p.salary();
  const rent = p.rent();
  p.post({ action: 'create_transaction', subcategory_key: 'rent', from_account_id: p.ids.bank, from_amount: '1000', occurred_at: '2026-11-01T09:00', recurring_id: rent.id });
  const item = p.view('view_recurring', { month: MONTH }).all.items.find(entry => entry.id === rent.id);
  p.post({ action: 'stop_recurring', id: rent.id, expected_updated_at: item.updated_at });
  assert.deepEqual([p.planned().commitments, p.planned('2026-12').commitments], [p.figures().commitments, p.figures('2026-12').commitments]);
});

// ── 2. All-time figures after a prune ────────────────────────────────────────

// June and July are the months a sync moves out. Old Cafe and Acme Works are
// used only in July; Corner Shop in July and November; the rent recurs from
// June and was confirmed once, in July.
function pruned() {
  const s = base();
  const ids = { bank: s.account({ name: 'Bank', opening_balance: '1000' }), card: s.account({ name: 'Card', subtype_key: 'credit-card', opening_balance: '-400' }) };
  const add = fields => s.post({ action: 'create_transaction', ...fields });
  const spend = (key, amount, at, payee, more = {}) => add({ subcategory_key: key, from_account_id: ids.bank, from_amount: amount, occurred_at: at, payee_name: payee, ...more });
  const recurring = fields => s.post({ action: 'create_recurring', name: 'Rent', subcategory_key: 'rent', amount: '1000', frequency: 'monthly', day_of_month: '1', start_on: '2026-06-01', end_on: '', from_account_id: ids.bank, ...fields }).id;
  const rec = { rent: recurring({}), gym: recurring({ name: 'Gym', subcategory_key: 'gym', amount: '30' }), later: recurring({ name: 'Later', subcategory_key: 'gym', amount: '20', start_on: '2026-09-01' }) };
  const tx = {
    pay: add({ subcategory_key: 'monthly-pay', to_account_id: ids.bank, to_amount: '2100', occurred_at: '2026-07-01T09:00', payee_name: 'Acme Works' }),
    rent: spend('rent', '1000', '2026-07-01T10:00', 'Landlord', { recurring_id: rec.rent }),
    julyShop: spend('groceries', '80.10', '2026-07-05T18:30', 'Corner Shop', { beneficiaries: ['rohit', 'reena'] }),
    julyShop2: spend('groceries', '19.95', '2026-07-19T18:30', 'Corner Shop'),
    cafe: spend('eating-out', '12', '2026-07-06T20:00', 'Old Cafe'),
    novShop: spend('groceries', '54.20', '2026-11-03T18:30', 'Corner Shop'),
  };
  const payee = name => s.objects('payees').find(row => row.name === name && row.deleted_at === '');
  const rows = () => Object.fromEntries(s.view('view_payees').rows.map(row => [row.name, row]));
  // What a sync does to the sheet: checkpoints at the cut-off, then the prune.
  const prune = () => {
    const iso = value => s.runtime.ctx.isoText_(value);
    const old = s.objects('transactions').filter(row => String(row.occurred_at).slice(0, 10) < CUTOFF);
    const bank = 1000 + 2100 - 1000 - 80.10 - 19.95 - 12;
    assert.equal(s.job({ action: 'write_checkpoints', checkpoint_on: CUTOFF, checkpoints: [{ account_id: ids.bank, balance: bank.toFixed(2) }, { account_id: ids.card, balance: '-400.00' }] }).ok, true);
    const gone = new Set(old.map(row => row.id));
    const proof = name => row => [row.id, { updated_at: iso(row.updated_at), values: Object.fromEntries(Object.entries(s.runtime.ctx.prunedColumnKinds_()[name]).map(([column, kind]) => [column, s.runtime.ctx.proofText_(row[column], kind)])) }];
    const answer = s.job({ action: 'prune_before', cutoff: CUTOFF, rows: {
      transactions: Object.fromEntries(old.map(proof('transactions'))),
      transaction_beneficiaries: Object.fromEntries(s.objects('transaction_beneficiaries').filter(row => gone.has(row.transaction_id)).map(proof('transaction_beneficiaries'))),
      exchange_rates: {},
    } });
    assert.equal(answer.ok, true, JSON.stringify(answer));
  };
  // payee-totals as the job writes it from the full history: each payee over all time, then before the cut-off.
  const COLUMNS = ['id', 'name', 'used', 'spent', 'received', 'first_on', 'last_on', 'used_before', 'spent_before', 'received_before'];
  const line = (name, used, spent, received, first, last, usedBefore, spentBefore, receivedBefore) => [payee(name).id, name, used, spent, received, first, last, usedBefore, spentBefore, receivedBefore];
  const lines = () => [
    line('Landlord', 1, '1000.00', '0.00', '2026-07-01', '2026-07-01', 1, '1000.00', '0.00'),
    line('Corner Shop', 3, '154.25', '0.00', '2026-07-05', '2026-11-03', 2, '100.05', '0.00'),
    line('Old Cafe', 1, '12.00', '0.00', '2026-07-06', '2026-07-06', 1, '12.00', '0.00'),
    line('Acme Works', 1, '0.00', '2100.00', '2026-07-01', '2026-07-01', 1, '0.00', '2100.00'),
  ];
  const totals = (more = {}) => ({ report_key: 'payee-totals', period: 'all', payload: {
    display_currency: 'GBP', currency: 'GBP', cutoff: CUTOFF, columns: COLUMNS, pages: 1, rows: lines(),
    total: { payees: 4, used: 6, spent: '1166.25', received: '2100.00' }, missing_rates: [], ...more } });
  const uses = (rowsUsed = [[rec.rent, 1]], cutoff = CUTOFF) => ({ report_key: 'recurring-use', period: 'all', payload: { display_currency: 'GBP', cutoff, columns: ['id', 'used'], rows: rowsUsed } });
  const write = (list, at = AT) => { const answer = s.job({ action: 'write_reports', generated_at: at, reports: list }); assert.equal(answer.ok, true, JSON.stringify(answer)); return answer; };
  return { ...s, ids, rec, tx, payee, rows, prune, lines, line, totals, uses, write, spend, COLUMNS };
}
const figures = row => [row.used, row.spent, row.received];
const allTime = row => (row.all_time === null ? null : [row.all_time.used, row.all_time.spent, row.all_time.received]);

test('a further page of a report is taken, and nothing else that is not a month or `all`', () => {
  const p = pruned();
  const page = period => ({ report_key: 'payee-totals', period, payload: { display_currency: 'GBP', rows: [] } });
  assert.equal(p.job({ action: 'write_reports', generated_at: AT, reports: [p.totals({ pages: 3 }), page('all-2'), page('all-3'), page('all-12')] }).ok, true);
  assert.deepEqual(p.objects('reports').map(row => row.period), ['all', 'all-2', 'all-3', 'all-12']);
  assert.equal(p.view('view_report', { report_key: 'payee-totals', period: 'all-2' }).payload.display_currency, 'GBP');
  const before = p.snapshot();
  ['all-1', 'all-0', 'all-', 'all-02', 'all-x', 'all-1000', 'All-2', 'all2', '2026-13'].forEach(period => {
    assert.equal(p.job({ action: 'write_reports', generated_at: AT, reports: [page(period)] }).error, 'reports_invalid', period);
  });
  assert.equal(p.job({ action: 'write_reports', generated_at: AT, reports: [page('all-2'), page('all-2')] }).error, 'reports_invalid');
  assert.equal(p.snapshot(), before);
});

test('after a prune each payee\u2019s all-time figures are what the sheet showed before it', () => {
  const p = pruned();
  const before = p.rows();
  assert.deepEqual(figures(before['Corner Shop']), [3, '154.25', '0.00']);
  p.prune();
  p.write([p.totals(), p.uses()]);
  const after = p.rows();
  // The sheet's own totals are its window; all time is the figure from before the prune.
  assert.deepEqual(figures(after['Corner Shop']), [1, '54.20', '0.00']);
  for (const name of ['Corner Shop', 'Old Cafe', 'Acme Works', 'Landlord']) assert.deepEqual(allTime(after[name]), figures(before[name]), name);
  assert.deepEqual([after['Corner Shop'].all_time.first_on, after['Corner Shop'].all_time.last_on, after['Corner Shop'].all_time.amount_text], ['2026-07-05', '2026-11-03', 'all time £154.25']);
  assert.deepEqual([after['Old Cafe'].all_time.first_on, after['Old Cafe'].all_time.last_on], ['2026-07-06', '2026-07-06']);
  assert.match(after['Old Cafe'].line, /nothing in the sheet · all time: used once, first 6 Jul 2026/);
});

test('the three Payees summaries cover all time after a prune: the same cards the sheet showed before it', () => {
  const p = pruned();
  // Types, a place and a channel, so that the three cards each have more than one line.
  const edit = (name, fields) => { const row = p.rows()[name]; p.post({ action: 'update_payee', id: row.id, expected_updated_at: row.updated_at, ...row.form, ...fields }); };
  const options = p.view('view_payees');
  const type = options.types.find(entry => entry.value !== '').value, channel = options.channels.find(entry => entry.value !== '').value;
  edit('Corner Shop', { payee_type_key: type, area: 'Leeds', channel });
  edit('Old Cafe', { area: 'York' });
  const before = p.view('view_payees');
  assert.equal(before.cards_note, '');
  assert.ok(before.cards.every(card => card.rows.length > 1), JSON.stringify(before.cards));
  p.prune();
  // Pruned, and no report yet: the cards are the window's, and say so.
  const between = p.view('view_payees');
  assert.equal(between.cards_note, 'The three summaries cover the months in the sheet.');
  assert.notDeepEqual(between.cards, before.cards);
  p.write([p.totals(), p.uses()]);
  const after = p.view('view_payees');
  assert.deepEqual(after.cards, before.cards);
  assert.equal(after.cards_note, 'The three summaries cover all time.');
  assert.equal(after.summary.split(' \u00b7 ')[0] + '. ' + after.covers_text, '4 payees. Totals cover the months in the sheet; all-time totals come from the report generated 19 Nov 2026.');
});

test('a transaction added after the report counts in the all-time figures and the summaries at once', () => {
  const p = pruned();
  p.prune();
  p.write([p.totals(), p.uses()]);
  const before = p.view('view_payees');
  p.spend('eating-out', '10', '2026-11-18T13:00', 'Old Cafe');
  p.spend('groceries', '5.80', '2026-11-18T14:00', 'Corner Shop');
  const after = p.view('view_payees');
  const rows = Object.fromEntries(after.rows.map(row => [row.name, row]));
  assert.deepEqual(allTime(rows['Old Cafe']), [2, '22.00', '0.00']);
  assert.deepEqual([rows['Old Cafe'].all_time.first_on, rows['Old Cafe'].all_time.last_on], ['2026-07-06', '2026-11-18']);
  assert.deepEqual(allTime(rows['Corner Shop']), [4, '160.05', '0.00']);
  const total = view => view.cards[0].rows.reduce((sum, row) => sum + Number(row.amount), 0);
  assert.equal(Math.round((total(after) - total(before)) * 100), 1580);
  // Deleted again: it leaves the all-time figure as it leaves the sheet's.
  const added = p.objects('transactions').find(row => row.from_amount === 10 && row.deleted_at === '');
  p.post({ action: 'delete_transaction', id: added.id, expected_updated_at: p.runtime.ctx.isoText_(added.updated_at) });
  assert.deepEqual(allTime(p.rows()['Old Cafe']), [1, '12.00', '0.00']);
});

test('Beneficiaries and Debts: what was recorded after the report counts in their all-time figures at once, as on Payees', () => {
  const p = pruned();
  p.prune();
  // As the job writes them: £80.10 was shared, the rest was Rohit's own; £54.20 is still in the sheet. £20 of interest was before the cut-off.
  const person = (key, spent, before) => ({ key, name: key, relationship: '', spent, by_year: { 2026: spent }, ...(before === undefined ? {} : { spent_before: before }) });
  const persons = (rows, cutoff = CUTOFF) => ({ report_key: 'beneficiary-totals', period: 'all', payload: { display_currency: 'GBP', currency: 'GBP', cutoff, total: '1166.25', missing_rates: [], rows } });
  const debt = (more = {}, cutoff = CUTOFF) => ({ report_key: 'debt-cost', period: 'all', payload: { display_currency: 'GBP', cutoff, missing_rates: [], rows: [{ id: p.ids.card, name: 'Card', currency: 'GBP', borrowed: '0.00', repaid: '0.00', interest_and_fees: '20.00', ...more }] } });
  const exact = [person('rohit', '1126.20', '1072.00'), person('reena', '40.05', '40.05')];
  const said = () => Object.fromEntries(p.view('view_beneficiaries').rows.map(row => [row.beneficiary_key, row.small_text]));
  const card = () => p.view('view_debts').debts.find(row => row.name === 'Card');
  p.write([p.totals(), p.uses(), persons(exact), debt({ interest_before: '20.00' })]);
  assert.deepEqual([said().rohit, said().reena, said().aryan], ['all time \u00a31,126.20', 'all time \u00a340.05', '']);
  assert.equal(card().cost, '20.00');
  p.spend('groceries', '10', '2026-11-18T13:00', 'Corner Shop', { beneficiaries: ['rohit', 'reena'] });
  p.spend('interest-charged', '7', '2026-11-18T14:00', '', { from_account_id: p.ids.card });
  assert.deepEqual([said().rohit, said().reena], ['all time \u00a31,138.20', 'all time \u00a345.05']);
  assert.deepEqual([card().cost, card().cost_source], ['27.00', 'report']);
  assert.match(card().more, /so far \u00a327 \(all time\)$/);
  assert.match(p.view('view_debts').report.note, /covers all time/);
  // A person with nothing before the sheet's months has no second figure: it would be the same one.
  p.write([p.totals(), p.uses(), persons([person('rohit', '54.20', '0.00')]), debt({ interest_before: '20.00' })]);
  assert.equal(said().rohit, '');
  // A report of an older job, or made at another cut-off, is as it was written.
  for (const list of [[persons([person('rohit', '1126.20')]), debt()], [persons(exact, '2026-06-01'), debt({ interest_before: '20.00' }, '2026-06-01')]]) {
    p.write([p.totals(), p.uses(), ...list]);
    assert.equal(said().rohit, 'all time \u00a31,126');
    assert.equal(card().cost, '20.00');
  }
});

test('a payee beyond the first two hundred has its all-time figures: the report runs over as many rows as it takes', () => {
  const p = pruned();
  p.prune();
  const filler = Array.from({ length: 250 }, (_, i) => ['00000000-0000-4000-9000-' + String(i).padStart(12, '0'), 'Payee ' + i, 1, (9000 - i).toFixed(2), '0.00', '2026-01-01', '2026-01-01', 1, (9000 - i).toFixed(2), '0.00']);
  const mine = p.lines();
  // Old Cafe is on the second page, far below the two hundredth line.
  const second = { report_key: 'payee-totals', period: 'all-2', payload: { display_currency: 'GBP', currency: 'GBP', page: 2, rows: filler.slice(200).concat(mine.slice(2)) } };
  p.write([p.totals({ pages: 2, rows: mine.slice(0, 2).concat(filler.slice(0, 200)) }), second, p.uses()]);
  const rows = p.rows();
  assert.deepEqual(allTime(rows['Old Cafe']), [1, '12.00', '0.00']);
  assert.deepEqual(allTime(rows['Acme Works']), [1, '0.00', '2100.00']);
  assert.deepEqual(allTime(rows['Corner Shop']), [3, '154.25', '0.00']);
  // And so it is retired, never removed.
  const retired = p.post({ action: 'retire_payee', id: rows['Old Cafe'].id, expected_updated_at: rows['Old Cafe'].updated_at });
  assert.deepEqual([retired.removed, retired.message], [false, 'Old Cafe retired. Its history stays.']);
});

test('a report with a page missing is not read at all: part of a list would pass for the whole of it', () => {
  const p = pruned();
  p.prune();
  p.write([p.totals({ pages: 2, rows: p.lines().slice(0, 2) }), p.uses()]);
  const view = p.view('view_payees');
  assert.equal(view.summary.split(' \u00b7 ')[0] + '. ' + view.covers_text, '4 payees. Totals cover the months in the sheet.');
  assert.deepEqual([view.report.exists, view.report.note, view.cards_note], [false, 'All-time totals appear after the next sync.', 'The three summaries cover the months in the sheet.']);
  assert.ok(view.rows.every(row => row.all_time === null));
  // A second page from another run is no better.
  p.write([p.totals({ pages: 2, rows: p.lines().slice(0, 2) })]);
  const sheet = p.tab('reports');
  const row = sheet.rows[0].map(header => ({ report_key: 'payee-totals', period: 'all-2', generated_at: '2026-11-01T00:00:00.000Z', payload: JSON.stringify({ display_currency: 'GBP', rows: p.lines().slice(2) }), id: 'x', created_at: AT, updated_at: AT, deleted_at: '' })[header] ?? '');
  sheet.rows.push(row);
  p.runtime.ctx.bumpDataVersion_();
  assert.equal(p.view('view_payees').report.exists, false);
  // Nothing can be shown about what left the sheet, so nobody is removed.
  const cafe = p.rows()['Old Cafe'];
  assert.deepEqual(cafe.actions.map(action => action.label), ['Edit', 'Merge', 'Transactions', 'Explore', 'Retire']);
  assert.equal(p.post({ action: 'retire_payee', id: cafe.id, expected_updated_at: cafe.updated_at }).removed, false);
});

test('retired, not removed, holds for every payee with history; one that was never used is still removed', () => {
  const p = pruned();
  // Used once, in November, and that transaction is deleted: never used at all.
  const once = p.spend('eating-out', '3', '2026-11-12T09:00', 'Passing Stall');
  p.post({ action: 'delete_transaction', id: once.id, expected_updated_at: once.transaction.updated_at });
  p.prune();
  p.write([p.totals(), p.uses()]);
  const rows = p.rows();
  assert.deepEqual(rows['Old Cafe'].actions.map(action => action.label), ['Edit', 'Merge', 'Transactions', 'Explore', 'Retire']);
  assert.deepEqual(rows['Passing Stall'].actions.map(action => action.label), ['Edit', 'Merge', 'Transactions', 'Explore', 'Remove']);
  assert.equal(rows['Passing Stall'].retire.ask, 'Remove Passing Stall? It was never used.');
  const removed = p.post({ action: 'retire_payee', id: rows['Passing Stall'].id, expected_updated_at: rows['Passing Stall'].updated_at });
  assert.deepEqual([removed.removed, removed.message], [true, 'Passing Stall removed.']);
  const kept = p.post({ action: 'retire_payee', id: rows['Old Cafe'].id, expected_updated_at: rows['Old Cafe'].updated_at });
  assert.equal(kept.removed, false);
  assert.deepEqual([p.payee('Old Cafe').is_active, p.payee('Old Cafe').deleted_at], [false, '']);
});

test('with a cut-off and no report made at it, a payee is retired and never removed', () => {
  const p = pruned();
  const once = p.spend('eating-out', '3', '2026-11-12T09:00', 'Passing Stall');
  p.post({ action: 'delete_transaction', id: once.id, expected_updated_at: once.transaction.updated_at });
  p.prune();
  // No report at all.
  assert.deepEqual(p.rows()['Passing Stall'].actions.map(action => action.label), ['Edit', 'Merge', 'Transactions', 'Explore', 'Retire']);
  // A report from before the cut-off moved: it cannot say what the last prune took.
  p.write([p.totals({ cutoff: '2026-07-01' })]);
  const stale = p.rows();
  assert.deepEqual(stale['Passing Stall'].actions.map(action => action.label), ['Edit', 'Merge', 'Transactions', 'Explore', 'Retire']);
  // It is still shown, as of the day it was made.
  assert.deepEqual(allTime(stale['Corner Shop']), [3, '154.25', '0.00']);
  assert.equal(p.post({ action: 'retire_payee', id: stale['Passing Stall'].id, expected_updated_at: stale['Passing Stall'].updated_at }).removed, false);
  assert.equal(p.payee('Passing Stall').is_active, false);
});

test('before any cut-off nothing changes: the sheet\u2019s own figures are all-time and no report is read', () => {
  const p = pruned();
  const before = p.view('view_payees');
  p.write([p.totals({ rows: [p.line('Old Cafe', 99, '9999.00', '0.00', '2020-01-01', '2026-07-06', 98, '9987.00', '0.00')] }), p.uses([[p.rec.gym, 4]], '')]);
  const after = p.view('view_payees');
  assert.equal(after.summary.split(' \u00b7 ')[0] + '. ' + after.covers_text, '4 payees. Totals cover everything recorded.');
  assert.deepEqual([after.cards, after.cards_note, after.rows.map(row => row.all_time), after.rows.map(row => row.merge)], [before.cards, '', before.rows.map(() => null), before.rows.map(row => row.merge)]);
  // Never confirmed, and nothing has left the sheet: not locked, whatever a report says.
  const gym = p.view('view_recurring', { month: MONTH }).all.items.find(item => item.id === p.rec.gym);
  assert.equal(gym.amount_locked, false);
});

test('the merge dialog counts every transaction of the payee, the ones only Postgres holds included', () => {
  const p = pruned();
  const before = p.rows();
  assert.equal(before['Old Cafe'].merge.label, 'Merge 1 transaction');
  assert.equal(before['Corner Shop'].merge.label, 'Merge 3 transactions');
  p.prune();
  p.write([p.totals(), p.uses()]);
  const after = p.rows();
  // The same counts as before the prune.
  assert.equal(after['Old Cafe'].merge.label, before['Old Cafe'].merge.label);
  assert.equal(after['Corner Shop'].merge.label, before['Corner Shop'].merge.label);
  assert.equal(after['Corner Shop'].merge.note, '3 transactions will move to the payee you choose: 1 in the sheet now, and 2 no longer in the sheet at the next sync. Corner Shop is removed. This cannot be undone.');
  assert.equal(after['Old Cafe'].merge.note, '1 transaction will move to the payee you choose: 0 in the sheet now, and 1 no longer in the sheet at the next sync. Old Cafe is removed. This cannot be undone.');

  const merged = p.post({ action: 'merge_payee', from_id: after['Corner Shop'].id, into_id: after['Old Cafe'].id, expected_updated_at: after['Corner Shop'].updated_at });
  assert.deepEqual([merged.moved, merged.older], [1, 2]);
  assert.equal(merged.message, 'Merged Corner Shop into Old Cafe: 1 transaction moved. 2 older transactions no longer in the sheet follow at the next sync.');
  // The history follows the merge at once: Old Cafe is now both payees, over all time.
  const cafe = p.rows()['Old Cafe'];
  assert.deepEqual([figures(cafe), allTime(cafe)], [[1, '54.20', '0.00'], [4, '166.25', '0.00']]);
  assert.deepEqual([cafe.all_time.first_on, cafe.all_time.last_on, cafe.merge.label], ['2026-07-05', '2026-11-03', 'Merge 4 transactions']);
});

test('the amount of a recurring transaction stays locked when the transactions that confirmed it have left the sheet', () => {
  const p = pruned();
  const item = id => p.view('view_recurring', { month: MONTH }).all.items.find(entry => entry.id === id);
  const change = (id, amount) => { const row = p.objects('recurring_transactions').find(entry => entry.id === id); const it = item(id);
    return p.send({ action: 'update_recurring', id, expected_updated_at: it.updated_at, name: row.name, subcategory_key: row.subcategory_key, amount, frequency: row.frequency,
      day_of_month: String(row.day_of_month), day_of_week: '', month_of_year: '', start_on: row.start_on, end_on: '', from_account_id: row.from_account_id, to_account_id: '', payee_name: '' }); };
  assert.deepEqual([item(p.rec.rent).amount_locked, item(p.rec.gym).amount_locked], [true, false]);
  p.prune();
  p.write([p.totals(), p.uses()]);
  // The confirming transaction is gone from the sheet; the report remembers it.
  assert.equal(p.objects('transactions').filter(row => row.recurring_id === p.rec.rent).length, 0);
  assert.deepEqual([item(p.rec.rent).amount_locked, item(p.rec.gym).amount_locked, item(p.rec.later).amount_locked], [true, false, false]);
  assert.match(item(p.rec.rent).locked_reason, /stop this one and add another/);
  const refused = change(p.rec.rent, '1100');
  assert.deepEqual([refused.ok, refused.error], [false, 'recurring_amount_locked']);
  assert.equal(p.objects('recurring_transactions').find(row => row.id === p.rec.rent).amount, 1000);
  // One that was never confirmed may still change.
  assert.equal(change(p.rec.gym, '35').ok, true);
  assert.equal(p.objects('recurring_transactions').find(row => row.id === p.rec.gym).amount, 35);
});

test('with a cut-off and no recurring-use report made at it, one that started before the cut-off is locked', () => {
  const p = pruned();
  const locked = () => Object.fromEntries(p.view('view_recurring', { month: MONTH }).all.items.map(entry => [entry.name, entry.amount_locked]));
  p.prune();
  // No report: it cannot be shown that Gym was never confirmed. Later began after the cut-off, so the sheet holds all it ever had.
  assert.deepEqual(locked(), { Rent: true, Gym: true, Later: false });
  p.write([p.totals(), p.uses([[p.rec.rent, 1]], '2026-07-01')]);
  assert.deepEqual(locked(), { Rent: true, Gym: true, Later: false });
  p.write([p.totals(), p.uses()]);
  assert.deepEqual(locked(), { Rent: true, Gym: false, Later: false });
  // A confirmation in the sheet locks whatever the report says.
  p.spend('gym', '20', '2026-11-02T08:00', '', { recurring_id: p.rec.later });
  assert.deepEqual(locked(), { Rent: true, Gym: false, Later: true });
});

// ── 3. The two reports no screen read ────────────────────────────────────────

const worth = (month, asOf, owned, owed, more = {}) => ({ report_key: 'net-worth', period: month, payload: { display_currency: 'GBP', currency: 'GBP', month, as_of: asOf, owned, owed, net_worth: (Number(owned) - Number(owed)).toFixed(2), missing_rates: [], ...more } });
const people = (more = {}) => ({ report_key: 'beneficiary-totals', period: 'all', payload: { display_currency: 'GBP', currency: 'GBP', total: '400.00', missing_rates: [], rows: [
  { key: 'rohit', name: 'Rohit', relationship: 'self', spent: '250.00', by_year: { 2025: '100.00', 2026: '150.00' } },
  { key: 'reena', name: 'Reena', relationship: 'spouse', spent: '148.00', by_year: { 2026: '148.00' } },
  { key: 'gone', name: 'Old Friend', relationship: '', spent: '2.00', by_year: { 2025: '2.00' } },
], ...more } });

test('Home has no net worth by month until a report exists, and is otherwise exactly as it was', () => {
  const p = pruned();
  const home = p.view('view_home', { month: MONTH });
  assert.deepEqual(home.worth_by_month, { show: false, title: 'Net worth by month', sub: '', label: '', old: false, old_text: '', note: '', rows: [] });
  // Reports of other kinds do not make it appear.
  p.write([p.totals(), people()]);
  assert.equal(p.view('view_home', { month: MONTH }).worth_by_month.show, false);
});

test('net worth by month is the report as written: newest first, the bar against the largest, the change from the month before in words', () => {
  const p = pruned();
  p.write([worth('2026-08', '2026-08-31', '2000.00', '400.00'), worth('2026-09', '2026-09-30', '2400.00', '400.00'), worth('2026-10', '2026-10-31', '2400.00', '400.00'),
    worth('2026-11', '2026-11-19', '1200.00', '400.00'), worth('2026-07', '2026-07-31', '300.00', '500.00')]);
  const card = p.view('view_home', { month: MONTH }).worth_by_month;
  assert.deepEqual([card.show, card.title, card.old, card.note], [true, 'Net worth by month', false, '']);
  assert.equal(card.sub, 'What you owned minus what you owed at each month end, from the report generated 19 Nov 2026, 12:30.');
  assert.deepEqual(card.rows.map(row => [row.month, row.label, row.amount, row.text, row.percent, row.negative, row.change, row.change_text]), [
    ['2026-11', 'Nov 2026, to 19 Nov', '800.00', '£800', '40.00', false, '-1200.00', '−£1,200 from Oct'],
    ['2026-10', 'Oct 2026', '2000.00', '£2,000', '100.00', false, '0.00', 'Same as Sep'],
    ['2026-09', 'Sep 2026', '2000.00', '£2,000', '100.00', false, '400.00', '+£400 from Aug'],
    ['2026-08', 'Aug 2026', '1600.00', '£1,600', '80.00', false, '1800.00', '+£1,800 from Jul'],
    ['2026-07', 'Jul 2026', '-200.00', '−£200', '10.00', true, '', 'First month recorded'],
  ]);
  assert.deepEqual([card.rows[0].owned_text, card.rows[0].owed_text], ['£1,200', '£400']);
  // The same card whichever month of the sheet is open; nothing else on Home moved.
  assert.deepEqual(p.view('view_home', { month: '2026-10' }).worth_by_month, card);
});

test('net worth by month says when the report is old, in another currency, or was made without a rate', () => {
  const p = pruned();
  p.write([worth('2026-10', '2026-10-31', '2400.00', '400.00', { missing_rates: ['INR'] }), worth('2026-11', '2026-11-19', '1200.00', '400.00')]);
  assert.equal(p.view('view_home', { month: MONTH }).worth_by_month.rows[1].change_text, 'First month recorded · no rate for INR');
  p.post({ action: 'update_setting', key: 'display_currency', value: 'INR' });
  const rupees = p.view('view_home', { month: MONTH }).worth_by_month;
  assert.match(rupees.note, /GBP/);
  assert.equal(rupees.rows[0].text, '£800');
  p.moveTo('2026-11-28T12:00:00Z');
  const old = p.view('view_home', { month: MONTH }).worth_by_month;
  assert.deepEqual([old.old, old.old_text], [true, 'This report is more than 7 days old. Sync from your machine to bring it up to date.']);
});

test('a net-worth row that cannot be read is left out, and a report with none shows nothing', () => {
  const p = pruned();
  p.write([{ report_key: 'net-worth', period: '2026-10', payload: { display_currency: 'GBP', net_worth: 'lots' } }, { report_key: 'net-worth', period: 'all', payload: { display_currency: 'GBP', net_worth: '5.00' } }]);
  assert.equal(p.view('view_home', { month: MONTH }).worth_by_month.show, false);
  p.write([{ report_key: 'net-worth', period: '2026-10', payload: { display_currency: 'GBP', net_worth: 'lots' } }, worth('2026-11', '2026-11-19', '1200.00', '400.00')]);
  assert.deepEqual(p.view('view_home', { month: MONTH }).worth_by_month.rows.map(row => [row.month, row.percent, row.change_text]), [['2026-11', '100.00', 'First month recorded']]);
});

test('Budget\u2019s By beneficiary card has no all-time list until a report exists', () => {
  const p = pruned();
  const card = p.view('view_budget', { month: MONTH }).beneficiaries;
  assert.deepEqual(card.all_time, { show: false, title: 'All time', sub: '', old: false, old_text: '', note: '', empty_text: '', rows: [] });
  p.write([p.totals(), worth('2026-11', '2026-11-19', '1200.00', '400.00')]);
  assert.equal(p.view('view_budget', { month: MONTH }).beneficiaries.all_time.show, false);
});

test('all-time totals by beneficiary are the report as written, largest first, under the month\u2019s own list', () => {
  const p = pruned();
  const month = p.view('view_budget', { month: MONTH }).beneficiaries;
  p.write([people()]);
  const card = p.view('view_budget', { month: MONTH }).beneficiaries;
  // The month's list is untouched.
  assert.deepEqual([card.rows, card.note, card.split_text], [month.rows, month.note, month.split_text]);
  const all = card.all_time;
  assert.deepEqual([all.show, all.title, all.old, all.note], [true, 'All time', false, '']);
  assert.equal(all.sub, 'Everything recorded up to the last sync, from the report generated 19 Nov 2026, 12:30.');
  assert.deepEqual(all.rows.map(row => [row.key, row.name, row.line, row.amount, row.text, row.percent, row.percent_text]), [
    ['rohit', 'Rohit', 'Self · 2026 £150 · 2025 £100', '250.00', '£250', '62.50', '63%'],
    ['reena', 'Reena', 'Spouse', '148.00', '£148', '37.00', '37%'],
    // No longer in the list of beneficiaries: the report's own name for it. One year only: no year is named.
    ['gone', 'Old Friend', 'Relationship not set', '2.00', '£2', '0.50', '<1%'],
  ]);
  // A name changed since: the name in use now.
  const row = p.objects('beneficiaries').find(entry => entry.beneficiary_key === 'reena');
  const sheet = p.tab('beneficiaries');
  sheet.rows.find(cells => cells[sheet.rows[0].indexOf('beneficiary_key')] === 'reena')[sheet.rows[0].indexOf('beneficiary_value')] = 'Reena P';
  p.runtime.ctx.bumpDataVersion_();
  assert.ok(row !== undefined);
  assert.equal(p.view('view_budget', { month: MONTH }).beneficiaries.all_time.rows[1].name, 'Reena P');
});

test('the all-time list says when nothing was spent, when the report is old and when it is in another currency', () => {
  const p = pruned();
  p.write([people({ rows: [], total: '0.00' })]);
  const none = p.view('view_budget', { month: MONTH }).beneficiaries.all_time;
  assert.deepEqual([none.show, none.rows, none.empty_text], [true, [], 'No spending had been recorded when the report was made.']);
  p.write([people()]);
  p.post({ action: 'update_setting', key: 'display_currency', value: 'INR' });
  const rupees = p.view('view_budget', { month: MONTH }).beneficiaries.all_time;
  assert.match(rupees.note, /GBP/);
  assert.equal(rupees.rows[0].text, '£250');
  p.moveTo('2026-11-28T12:00:00Z');
  assert.equal(p.view('view_budget', { month: MONTH }).beneficiaries.all_time.old, true);
});

// ── 4. restore_data ──────────────────────────────────────────────────────────

const WORDS = 'RESTORE LEDGER SHEET';
const ALLOWED = 'LEDGER_RESTORE_ALLOWED';
const DATA_TABS = ['account_type_groups', 'scopes', 'category_kinds', 'category_groups', 'account_types', 'account_scopes', 'categories', 'currencies', 'beneficiaries', 'exchange_rates', 'settings', 'projects', 'accounts', 'account_terms', 'account_valuations',
  'account_checkpoints', 'reconciliations', 'goals', 'payees', 'recurring_transactions', 'recurring_skips', 'budgets', 'transactions', 'transaction_beneficiaries',
  'recurring_exclusions', 'owed', 'owed_repayments'];

// A pruned sheet with reports, and the request the job would send to write it again: every tab as
// its columns and its rows, each cell as the sheet holds it.
function lost() {
  const p = pruned();
  p.post({ action: 'set_budget', subcategory_key: 'groceries', amount: '250', month: MONTH });
  p.post({ action: 'update_setting', key: 'home_timezone', value: 'Europe/London' });
  p.spend('eating-out', '4.50', '2026-11-12T09:00', '=HYPERLINK("https://example.test","x")', { note: '+44 20 7946 0000' });
  // The bank account agreed with its statement that day (0.32): a row in `reconciliations` to lose and get back.
  assert.equal(p.runtime.post({ action: 'save_reconciliation', account_id: p.ids.bank, statement_date: '2026-11-12', statement_balance: '1929.25' }).ok, true);
  p.prune();
  p.write([p.totals(), p.uses(), worth('2026-11', '2026-11-19', '1200.00', '400.00'), people()]);
  // Every tab exists, as it does in a sheet that has been used.
  p.runtime.ctx.restoreTabs_().forEach(entry => entry.sheet());
  const iso = value => p.runtime.ctx.isoText_(value);
  const body = () => {
    const tabs = {};
    DATA_TABS.forEach(name => { const [columns, ...rows] = p.tab(name).rows; tabs[name] = { columns: columns.slice(), rows: rows.map(row => columns.map((_, i) => row[i] ?? '')) }; });
    const reports = p.objects('reports');
    return { action: 'restore_data', confirm: WORDS, cutoff: CUTOFF, tabs, reports: reports.map(row => ({ report_key: row.report_key, period: row.period, payload: JSON.parse(row.payload) })), reports_generated_at: iso(reports[0].generated_at) };
  };
  const wipe = (names = DATA_TABS.concat('reports')) => { names.forEach(name => { p.tab(name).rows.length = 1; }); p.runtime.ctx.bumpDataVersion_(); };
  const allow = (value = 'yes') => p.runtime.props.store.set(ALLOWED, value);
  const cells = () => Object.fromEntries(DATA_TABS.map(name => [name, p.tab(name).rows]));
  const reportsHeld = () => p.objects('reports').map(row => [row.report_key, row.period, iso(row.generated_at), JSON.parse(row.payload)]);
  const balances = () => p.view('check_balances').balances;
  return { ...p, body, wipe, allow, cells, reportsHeld, balances };
}
const copy = value => JSON.parse(JSON.stringify(value));

// Refused with this code and a sentence, with no cell changed and the switch left as it was.
function unrestored(l, body, code, { job = true } = {}) {
  const before = l.snapshot(), switched = l.runtime.props.store.get(ALLOWED);
  const response = job ? l.job(body) : l.send(body);
  assert.deepEqual([response.ok, response.error], [false, code], JSON.stringify(response).slice(0, 300));
  assert.ok(response.message.length > 0 && !/[a-z]_[a-z]/.test(DATA_TABS.reduce((text, name) => text.split(name).join(''), response.message.replace(ALLOWED, ''))), response.message);
  assert.equal(l.snapshot(), before);
  assert.equal(l.runtime.props.store.get(ALLOWED), switched);
  return response;
}

test('restore_data is the local job\u2019s alone: the app, with a session and the words, is refused', () => {
  const l = lost();
  const body = l.body();
  l.wipe(); l.allow();
  unrestored(l, body, 'job_only', { job: false });
  unrestored(l, { ...body, job_secret: 'not-the-secret-0123456789abcdef' }, 'job_only');
  assert.equal(l.runtime.anon.post({ ...body, job_secret: SECRET }).ok, false);
  assert.equal(l.runtime.get({ action: 'restore_data' }).error, 'unknown_action');
  const unset = base({ properties: {} });
  assert.equal(unset.send({ action: 'restore_data', confirm: WORDS, job_secret: SECRET }).error, 'job_not_setup');
});

test('restore_data is refused without the exact words, and while the Script Property is not exactly yes', () => {
  const l = lost();
  const body = l.body();
  l.wipe(); l.allow();
  for (const confirm of [undefined, '', 'yes', 'restore ledger sheet', WORDS + ' ', 'CLEAR ALL LEDGER DATA', 1, null]) unrestored(l, { ...body, confirm }, 'restore_not_confirmed');
  l.runtime.props.store.delete(ALLOWED);
  const off = unrestored(l, body, 'restore_not_allowed');
  assert.match(off.message, /LEDGER_RESTORE_ALLOWED to yes/);
  for (const value of ['YES', 'true', 'yes ', '1']) { l.allow(value); unrestored(l, body, 'restore_not_allowed'); }
  // The reset's switch is not this one.
  l.runtime.props.store.delete(ALLOWED);
  l.runtime.props.store.set('LEDGER_RESET_ALLOWED', 'yes');
  unrestored(l, body, 'restore_not_allowed');
});

test('restore_data refuses rows that are not what a restore may write, with nothing written', () => {
  const l = lost();
  const good = l.body();
  l.wipe(); l.allow();
  const bad = change => { const body = copy(good); change(body); return body; };
  const first = (body, name) => body.tabs[name].rows[0];
  const at = (body, name, column) => body.tabs[name].columns.indexOf(column);
  const cases = {
    'no tabs': body => { delete body.tabs; },
    'a tab missing': body => { delete body.tabs.payees; },
    'a tab that is not the ledger\u2019s': body => { body.tabs.audit_access = { columns: ['id', 'created_at', 'updated_at', 'deleted_at'], rows: [] }; },
    'reports sent as a tab': body => { delete body.tabs.budgets; body.tabs.reports = { columns: ['id', 'created_at', 'updated_at', 'deleted_at'], rows: [] }; },
    'a column the tab does not have': body => { body.tabs.payees.columns[0] = 'nickname'; },
    'a column twice': body => { body.tabs.payees.columns[1] = body.tabs.payees.columns[0]; },
    'no id column': body => { const tab = body.tabs.payees; const i = tab.columns.indexOf('id'); tab.columns.splice(i, 1); tab.rows.forEach(row => row.splice(i, 1)); },
    'no updated_at column': body => { const tab = body.tabs.payees; const i = tab.columns.indexOf('updated_at'); tab.columns.splice(i, 1); tab.rows.forEach(row => row.splice(i, 1)); },
    'a row with a cell too few': body => { first(body, 'payees').pop(); },
    'a cell that is a list': body => { first(body, 'payees')[0] = ['x']; },
    'a cell that is null': body => { first(body, 'payees')[0] = null; },
    'a row with no id': body => { first(body, 'payees')[at(body, 'payees', 'id')] = ''; },
    'the same id twice': body => { body.tabs.payees.rows[1][at(body, 'payees', 'id')] = first(body, 'payees')[at(body, 'payees', 'id')]; },
    'a row with no updated_at': body => { first(body, 'accounts')[at(body, 'accounts', 'updated_at')] = ''; },
    'rows that are not lists': body => { body.tabs.payees.rows = 'all of them'; },
    'a cut-off that is not a first of the month': body => { body.cutoff = '2026-08-02'; },
    'a cut-off that is not a day': body => { body.cutoff = 'August'; },
    'no cut-off, with checkpoints': body => { body.cutoff = ''; },
    'a cut-off, with no checkpoints': body => { body.tabs.account_checkpoints.rows = []; },
    'a checkpoint at another date': body => { first(body, 'account_checkpoints')[at(body, 'account_checkpoints', 'checkpoint_on')] = '2026-07-01'; },
    'a transaction from before the cut-off': body => { first(body, 'transactions')[at(body, 'transactions', 'occurred_at')] = '2026-07-31T23:59:00'; },
    'a beneficiary row of a transaction that is not sent': body => { body.tabs.transactions.rows = body.tabs.transactions.rows.filter(row => row[at(body, 'transactions', 'id')] !== first(body, 'transaction_beneficiaries')[at(body, 'transaction_beneficiaries', 'transaction_id')]); },
    'reports that are not a list': body => { body.reports = {}; },
    'a report with a period that is not one': body => { body.reports[0].period = 'forever'; },
    'reports with no time': body => { body.reports_generated_at = ''; },
  };
  for (const [what, change] of Object.entries(cases)) {
    const response = l.job(bad(change));
    assert.deepEqual([response.ok, response.error, what], [false, 'restore_invalid', what], JSON.stringify(response).slice(0, 200));
    assert.ok(DATA_TABS.concat('reports').every(name => l.tab(name).rows.length === 1), what);
    assert.equal(l.runtime.props.store.get(ALLOWED), 'yes');
  }
  // The request that was right all along is still taken.
  assert.equal(l.job(good).ok, true);
});

test('restore_data never writes over a tab that holds rows: one tab in the way refuses the whole request and is named', () => {
  const l = lost();
  const body = l.body();
  l.allow();
  // A sheet in use: every tab holds rows that are not the rows sent (one was changed since).
  const stamps = l.tab('payees').rows[0].indexOf('updated_at');
  l.tab('payees').rows[1][stamps] = '2026-11-19T13:00:00.000Z';
  const sheet = l.tab('reports');
  sheet.rows[1][sheet.rows[0].indexOf('generated_at')] = '2026-11-01T00:00:00.000Z';
  const response = unrestored(l, body, 'restore_not_empty');
  assert.equal(response.message, 'Nothing was written. A restore only fills empty tabs, and these hold rows: payees, reports. Delete every row under the header in each of them (or delete the tabs), then run the restore again.');
  // Everything lost but one tab, whichever it is.
  for (const kept of ['transactions', 'settings', 'categories', 'account_checkpoints', 'exchange_rates']) {
    const m = lost();
    const sent = m.body();
    m.wipe(DATA_TABS.concat('reports').filter(name => name !== kept));
    const column = m.tab(kept).rows[0].indexOf('updated_at');
    m.tab(kept).rows[1][column] = '2026-11-19T13:00:00.000Z';
    m.allow();
    assert.match(unrestored(m, sent, 'restore_not_empty').message, new RegExp('these hold rows: ' + kept + '\\.'));
  }
  // One more row than was sent, or one fewer, is not the same tab either.
  const n = lost();
  const sent = n.body();
  n.wipe(DATA_TABS.concat('reports').filter(name => name !== 'payees'));
  n.tab('payees').rows.pop();
  n.allow();
  unrestored(n, sent, 'restore_not_empty');
});

test('a lost sheet comes back cell for cell, with every id and time it had, and every balance as it was', () => {
  for (const drop of [false, true]) {
    const l = lost();
    const body = l.body(), cells = copy(l.cells()), reports = l.reportsHeld(), balances = l.balances();
    const screens = () => [l.view('view_home', { month: MONTH }), l.view('view_budget', { month: MONTH }), l.view('view_payees'), l.view('view_accounts'), l.view('view_recurring', { month: MONTH }), l.view('view_transactions', { month: MONTH })];
    const before = copy(screens());
    const version = l.runtime.ctx.dataVersion_();
    if (drop) { for (const name of DATA_TABS.concat('reports')) l.runtime.sheets.splice(l.runtime.sheets.findIndex(sheet => sheet.name === name), 1); l.runtime.ctx.bumpDataVersion_(); }
    else l.wipe();
    l.allow();
    const formulas = l.runtime.sheets.reduce((sum, sheet) => sum + sheet.formulas, 0);
    const response = l.job(body);
    assert.equal(response.ok, true, JSON.stringify(response));
    assert.deepEqual(response.data.skipped, []);
    assert.deepEqual(response.data.cutoff, CUTOFF);
    assert.deepEqual(response.data.written, { ...Object.fromEntries(DATA_TABS.map(name => [name, cells[name].length - 1])), reports: reports.length });
    assert.deepEqual(copy(l.cells()), cells);
    assert.deepEqual(l.reportsHeld(), reports);
    assert.deepEqual(l.balances(), balances);
    // Every screen reads as it did, and none of them from a cache of the empty sheet.
    assert.deepEqual(copy(screens()), before);
    assert.ok(l.runtime.ctx.dataVersion_() !== version);
    // What a person typed went back as text: nothing became a formula.
    assert.equal(l.runtime.sheets.reduce((sum, sheet) => sum + sheet.formulas, 0), formulas);
    assert.ok(l.objects('payees').some(row => row.name === '=HYPERLINK("https://example.test","x")'));
    // The switch is used up: the same request again is refused.
    assert.equal(l.runtime.props.store.has(ALLOWED), false);
    unrestored(l, body, 'restore_not_allowed');
  }
});

test('a restore that stops part-way leaves whole tabs and the switch on, and the same request finishes it', () => {
  const l = lost();
  const body = l.body(), cells = copy(l.cells()), reports = l.reportsHeld(), balances = l.balances();
  l.wipe(); l.allow();
  // The write to payees fails once, as when Apps Script stops a request.
  const sheet = l.tab('payees');
  const real = sheet.getRange.bind(sheet);
  let left = 1;
  sheet.getRange = (...args) => { const range = real(...args); const write = range.setValues; range.setValues = values => { if (left > 0) { left--; throw new Error('stopped'); } return write(values); }; return range; };
  const stopped = l.job(body);
  assert.equal(stopped.ok, false);
  assert.equal(l.runtime.props.store.get(ALLOWED), 'yes');
  const part = l.cells();
  // In the order written: everything before payees is whole, payees and everything after are empty.
  const order = Array.from(l.runtime.ctx.restoreTabs_(), entry => entry.name);
  order.forEach((name, i) => assert.deepEqual(copy(part[name]), i < order.indexOf('payees') ? cells[name] : [cells[name][0]], name));
  assert.equal(l.tab('reports').rows.length, 1);

  const again = l.job(body);
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.deepEqual(copy(again.data.skipped), order.slice(0, order.indexOf('payees')).filter(name => cells[name].length > 1));
  assert.deepEqual(copy(l.cells()), cells);
  assert.deepEqual(l.reportsHeld(), reports);
  assert.deepEqual(l.balances(), balances);
  assert.equal(l.runtime.props.store.has(ALLOWED), false);
});

test('a sheet that was never pruned is restored whole, with no cut-off and no checkpoints', () => {
  const p = pruned();
  p.runtime.ctx.restoreTabs_().forEach(entry => entry.sheet());
  const tabs = {};
  DATA_TABS.forEach(name => { const [columns, ...rows] = p.tab(name).rows; tabs[name] = { columns: columns.slice(), rows: rows.map(row => columns.map((_, i) => row[i] ?? '')) }; });
  const cells = copy(Object.fromEntries(DATA_TABS.map(name => [name, p.tab(name).rows])));
  const balances = p.view('check_balances').balances;
  DATA_TABS.forEach(name => { p.tab(name).rows.length = 1; });
  p.runtime.ctx.bumpDataVersion_();
  p.runtime.props.store.set(ALLOWED, 'yes');
  const response = p.job({ action: 'restore_data', confirm: WORDS, cutoff: '', tabs, reports: [], reports_generated_at: '' });
  assert.equal(response.ok, true, JSON.stringify(response));
  assert.deepEqual([response.data.cutoff, response.data.written.reports, response.data.written.transactions], ['', 0, 6]);
  assert.deepEqual(copy(Object.fromEntries(DATA_TABS.map(name => [name, p.tab(name).rows]))), cells);
  assert.deepEqual(p.view('check_balances').balances, balances);
  assert.equal(p.view('view_payees').summary.split(' \u00b7 ')[0] + '. ' + p.view('view_payees').covers_text, '4 payees. Totals cover everything recorded.');
});

test('the restore\u2019s tabs are every tab the job copies, in an order where a row comes after what it points at', () => {
  const { runtime } = base();
  const names = Array.from(runtime.ctx.restoreTabs_(), entry => entry.name);
  assert.deepEqual(names.slice().sort(), DATA_TABS.slice().sort());
  const before = (a, b) => assert.ok(names.indexOf(a) < names.indexOf(b), a + ' before ' + b);
  before('projects', 'accounts'); before('currencies', 'projects'); before('accounts', 'account_terms'); before('accounts', 'account_checkpoints'); before('accounts', 'transactions'); before('payees', 'transactions');
  before('transactions', 'transaction_beneficiaries'); before('categories', 'transactions'); before('recurring_transactions', 'transactions');
  assert.ok(!names.includes('audit_access') && !names.includes('reports'));
  const config = require('node:fs').readFileSync(require('node:path').resolve(__dirname, '../api/app-config.gs'), 'utf8');
  assert.match(config, /const RESTORE_ALLOWED_PROPERTY = 'LEDGER_RESTORE_ALLOWED';/);
  assert.match(config, /const RESTORE_ALLOWED_VALUE {4}= 'yes';/);
  assert.match(config, /const RESTORE_CONFIRM_TEXT {5}= 'RESTORE LEDGER SHEET';/);
  assert.match(config, /const APP_VERSION {5}= '1\.20';/);
});
