// Review round 5, the rules and the words, server side.
//   R5-1  a goal paced by a monthly schedule counts a payment still to come this month as this month's
//   R5-2  a debt with more than one schedule does not say one count of payments beside their sum
//   R5-3  a share of 0 is refused on create, update and import; a row that already has 0 is still read
//   R5-4  Insights does not say "You kept 9%" beside a Left over below zero
//   R5-6  a tab the book cannot be read without, gone from a sheet that has rows elsewhere, is said first under the bell
//   R5-7  Home's sentence about interest already in Spending is a line of `how`, behind the disclosure
// Everything here is invented.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const { world } = require('./support/sample-world.cjs');

const DAY = day => Date.parse(`2026-12-${day}T12:00:00Z`);

// A book with the lists, the rates, a bank account and a loan; `today` is the day of December 2026.
function book(today = '15') {
  const clock = { now: DAY(today) };
  const runtime = gasRuntime({ clock });
  const send = body => { clock.now += 1000; return runtime.post(body); };
  const ok = answer => { assert.equal(answer.ok, true, JSON.stringify(answer).slice(0, 300)); return answer.data; };
  const post = body => ok(send(body));
  post({ action: 'seed_lookups' });
  const rates = runtime.ctx.ratesSheet_();
  for (const [currency_code, rate] of [['GBP', 68.42], ['INR', 7868.3]]) runtime.ctx.appendObject_(rates, runtime.ctx.stampCreate_({ rate_on: '2026-07-01', currency_code, rate, source: 'script' }));
  runtime.ctx.bumpDataVersion_();
  const account = fields => post({ action: 'create_account', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields }).id;
  const get = params => ok(runtime.get(params));
  const snapshot = () => JSON.stringify(runtime.sheets.map(sheet => [sheet.name, sheet.rows]));
  const refused = (body, code) => {
    const before = snapshot();
    const answer = send(body);
    assert.deepEqual([answer.ok, answer.error], [false, code], JSON.stringify(answer).slice(0, 300));
    assert.equal(snapshot(), before, 'a refused request writes nothing');
    return answer;
  };
  const ids = { bank: account({ name: 'Bank', opening_balance: '20000' }) };
  return { runtime, clock, send, post, ok, get, account, ids, refused, snapshot };
}

// ── R5-1 ──────────────────────────────────────────────────────────────────────

// A loan that owes 900, repaid 150 on the 20th of every month, and a goal to pay it off.
function loanGoal(today, { owed = '900', target_on } = {}) {
  const b = book(today);
  b.ids.loan = b.account({ name: 'Car loan', subtype_key: 'personal-loan', opening_balance: '-' + owed });
  b.schedule = b.post({ action: 'create_recurring', name: 'Loan repayment', subcategory_key: 'debt-repayment', from_account_id: b.ids.bank, to_account_id: b.ids.loan, amount: '150', frequency: 'monthly', day_of_month: '20', start_on: '2026-08-01' });
  b.post({ action: 'create_goal', name: 'Loan gone', kind: 'pay-off', account_id: b.ids.loan, ...(target_on === undefined ? {} : { target_on }) });
  b.goal = () => b.get({ action: 'view_goals' }).goals[0];
  b.fact = label => b.goal().facts.find(fact => fact.label === label)?.text;
  return b;
}

test('R5-1 on the 15th, with 150 due on the 20th and not yet paid, the projection counts December: May 2027, not June', () => {
  const b = loanGoal('15');
  assert.equal(900 / 150, 6);   // December, January, February, March, April, May
  assert.deepEqual([b.goal().pace, b.goal().pace_source, b.goal().status_text], ['150.00', 'schedule', 'At \u00a3150 a month you reach it in May 2027.']);
  assert.equal(b.fact('At this pace'), 'May 2027');
});

test('R5-1 a payment due today and not yet made is still this month\u2019s; once its day has passed unpaid the count starts next month', () => {
  assert.equal(loanGoal('20').goal().status_text, 'At \u00a3150 a month you reach it in May 2027.');
  // The 21st: the day has gone by and nothing was paid, so six payments from January end in June.
  assert.equal(loanGoal('21').goal().status_text, 'At \u00a3150 a month you reach it in Jun 2027.');
});

test('R5-1 once this month\u2019s payment is made it is in the balance, so the count starts next month and the month it ends in does not move', () => {
  const b = loanGoal('15');
  // Confirmed from Recurring: the transaction carries the schedule's id.
  b.post({ action: 'create_transaction', subcategory_key: 'debt-repayment', from_account_id: b.ids.bank, from_amount: '150', to_account_id: b.ids.loan, to_amount: '150', occurred_at: '2026-12-14T09:00', recurring_id: b.schedule.id });
  assert.deepEqual([b.goal().needed, b.goal().status_text], ['750.00', 'At \u00a3150 a month you reach it in May 2027.']);   // 750 over January to May
  // Typed in without Confirm: a repayment between the same accounts this month may be it (Confirm would ask),
  // so it is not counted a second time as still to come, whatever its day and amount.
  for (const [amount, left] of [['150', '750.00'], ['149', '751.00']]) {
    const typed = loanGoal('15');
    typed.post({ action: 'create_transaction', subcategory_key: 'debt-repayment', from_account_id: typed.ids.bank, from_amount: amount, to_account_id: typed.ids.loan, to_amount: amount, occurred_at: '2026-12-03T09:00' });
    assert.equal(typed.goal().needed, left);
    assert.equal(typed.fact('At this pace'), amount === '150' ? 'May 2027' : 'Jun 2027');   // 751 over January onwards: six payments
  }
});

test('R5-1 a payment still to come that alone pays the debt off is reached this month; a skipped one is not counted', () => {
  assert.equal(loanGoal('15', { owed: '120' }).goal().status_text, 'At \u00a3150 a month you reach it in Dec 2026.');
  const b = loanGoal('15');
  b.post({ action: 'skip_recurring', id: b.schedule.id, date: '2026-12-20' });
  assert.equal(b.goal().status_text, 'At \u00a3150 a month you reach it in Jun 2027.');
});

test('R5-1 with a date, what is needed each month is counted the same way: after this month\u2019s payment, over the months that follow', () => {
  // 900 owed, 150 still to come in December, then five months to May: 750 / 5 = 150.
  const onTime = loanGoal('15', { target_on: '2027-05-31' });
  assert.deepEqual([onTime.goal().state, onTime.goal().status_text], ['on_track', 'On track: your schedule repays \u00a3150 a month and you need \u00a3150.']);
  // A month sooner needs more than the schedule pays, and the month the schedule gets there is the one above.
  const early = loanGoal('15', { target_on: '2027-04-30' });
  assert.deepEqual([early.goal().state, early.goal().status_text], ['behind', 'Behind: your schedule repays \u00a3150 a month and you need \u00a3187.50; at this pace you reach it in May 2027.']);
});

// ── R5-2 ──────────────────────────────────────────────────────────────────────

test('R5-2 one schedule keeps its line; two say their sum across two schedules and when the last ends, never one count of payments', () => {
  const b = book('15');
  b.ids.loan = b.account({ name: 'Car loan', subtype_key: 'personal-loan', opening_balance: '-8000' });
  const debt = () => b.get({ action: 'view_debts' }).debts.find(row => row.id === b.ids.loan);
  const recur = fields => b.post({ action: 'create_recurring', subcategory_key: 'debt-repayment', from_account_id: b.ids.bank, to_account_id: b.ids.loan, frequency: 'monthly', start_on: '2026-08-01', ...fields });
  recur({ name: 'Standing order', amount: '150', day_of_month: '20', end_on: '2028-12-20' });
  // 20 Dec 2026 to 20 Dec 2028: 25 payments.
  assert.deepEqual([debt().line, debt().more], ['\u00a3150 a month \u00b7 25 payments left \u00b7 ends Dec 2028', 'Still to pay \u00a33,750']);
  recur({ name: 'Top-up', amount: '115', day_of_month: '1', end_on: '2028-03-01' });
  // 1 Jan 2027 to 1 Mar 2028: 15 payments of 115.
  const two = debt();
  assert.deepEqual([two.monthly, two.payments_left, two.still_to_pay], ['265.00', '40', '5475.00']);
  assert.equal(25 * 150 + 15 * 115, 5475);
  assert.notEqual(40 * 265, 5475);   // why "£265 a month · 40 payments left" was not true
  assert.equal(two.line, '\u00a3265 a month across 2 schedules \u00b7 the last ends Dec 2028');
  assert.equal(two.more, 'Still to pay \u00a35,475 over 40 payments');
  assert.doesNotMatch(two.line, /payments left/);
});

test('R5-2 a second schedule that is not monthly, or has not started, is not in the monthly figure and is not said to be', () => {
  const b = book('15');
  b.ids.loan = b.account({ name: 'Car loan', subtype_key: 'personal-loan', opening_balance: '-8000' });
  const recur = fields => b.post({ action: 'create_recurring', subcategory_key: 'debt-repayment', from_account_id: b.ids.bank, to_account_id: b.ids.loan, start_on: '2026-08-01', ...fields });
  recur({ name: 'Standing order', amount: '150', frequency: 'monthly', day_of_month: '20' });
  recur({ name: 'Yearly lump', amount: '500', frequency: 'yearly', day_of_month: '1', month_of_year: '3' });
  assert.equal(b.get({ action: 'view_debts' }).debts.find(row => row.id === b.ids.loan).line, '\u00a3150 a month \u00b7 2 schedules');
});

// ── R5-3 ──────────────────────────────────────────────────────────────────────

test('R5-3 a share of 0 is refused on create and on update, with a sentence, and nothing is written; just above 0 and 100 are taken', () => {
  const b = book('15');
  const fields = { action: 'create_account', name: 'Joint', institution: '', subtype_key: 'savings', currency_code: 'GBP', tracking_from: '2026-07-24', opening_balance: '10' };
  for (const share of ['0', '0.0', '-1', '100.01', 'none']) {
    assert.equal(b.refused({ ...fields, ownership_percent: share }, 'account_ownership_invalid').message, 'Your share is a number above 0, up to 100.');
  }
  const made = b.post({ ...fields, ownership_percent: '0.01' });
  b.post({ ...fields, name: 'Whole', ownership_percent: '100' });
  b.post({ ...fields, name: 'Empty means all', ownership_percent: '' });
  const stamp = () => { const tab = b.runtime.sheets.find(sheet => sheet.name === 'accounts'); const row = tab.rows.find(one => one[tab.rows[0].indexOf('id')] === made.id); return b.runtime.ctx.isoText_(row[tab.rows[0].indexOf('updated_at')]); };
  const change = { action: 'update_account', id: made.id, name: 'Joint', institution: '', subtype_key: 'savings', currency_code: 'GBP', tracking_from: '2026-07-24', opening_balance: '10' };
  b.refused({ ...change, updated_at: stamp(), ownership_percent: '0' }, 'account_ownership_invalid');
  b.post({ ...change, updated_at: stamp(), ownership_percent: '50' });
  // The form says the rule before it is broken.
  assert.match(JSON.stringify([b.get({ action: 'view_accounts' }), b.get({ action: 'get_options' })]), /"ownership_hint":"100 unless jointly owned or owed\. Above 0, up to 100\."/);
});

test('R5-3 an imported account with a share of 0 is refused row by row; a row already in the sheet with 0 is still read', () => {
  const b = book('15');
  const text = 'Name,Type,Group,Currency,Tracking from,Opening balance,Your share (%)\n'
    + 'Nothing Mine,Savings,,GBP,2026-11-01,100,0\n'
    + 'Half Mine,Savings,,GBP,2026-11-01,100,50\n';
  const seen = b.post({ action: 'preview_import_file', type: 'accounts', text });
  assert.deepEqual(seen.rows.slice().sort((a, c) => a.n - c.n).map(row => [row.status, row.reason]), [['refused', 'Your share is a number above 0, up to 100.'], ['ok', '']]);
  b.post({ action: 'commit_import_file', type: 'accounts', text, preview_id: seen.preview_id, request_id: crypto.randomUUID() });
  const names = () => b.get({ action: 'view_accounts' }).groups.flatMap(group => group.accounts).map(account => account.name);
  assert.deepEqual([names().includes('Half Mine'), names().includes('Nothing Mine')], [true, false]);
  assert.match(JSON.stringify(b.get({ action: 'view_import' })), /Above 0, up to 100\. Empty means 100\./);

  // By hand in the sheet: the readers are as they were, and no screen breaks.
  const tab = b.runtime.sheets.find(sheet => sheet.name === 'accounts');
  tab.rows[1][tab.rows[0].indexOf('ownership_percent')] = 0;
  b.runtime.ctx.bumpDataVersion_();
  for (const action of ['view_accounts', 'view_home', 'view_debts', 'view_goals', 'view_attention', 'view_insights']) {
    const answer = b.runtime.get({ action });
    assert.equal(answer.ok, true, action);
    assert.doesNotMatch(JSON.stringify(answer), /NaN|undefined/, action);
  }
});

// ── R5-4 ──────────────────────────────────────────────────────────────────────

// 1,000 came in and `spent` went out in December; `repaid` went to a loan.
function month({ spent, repaid }) {
  const b = book('15');
  b.ids.loan = b.account({ name: 'Car loan', subtype_key: 'personal-loan', opening_balance: '-5000' });
  const add = fields => b.post({ action: 'create_transaction', occurred_at: '2026-12-10T12:00', ...fields });
  add({ subcategory_key: 'monthly-pay', to_account_id: b.ids.bank, to_amount: '1000' });
  add({ subcategory_key: 'groceries', from_account_id: b.ids.bank, from_amount: spent });
  if (repaid !== '0') add({ subcategory_key: 'debt-repayment', from_account_id: b.ids.bank, from_amount: repaid, to_account_id: b.ids.loan, to_amount: repaid });
  const card = () => b.get({ action: 'view_insights', span: '6m' }).cards.find(one => one.key === 'earning');
  const flow = () => b.get({ action: 'view_insight', view: 'flow', span: '6m' }).nodes.flow;
  return { b, card, flow };
}

test('R5-4 more came in than was spent, yet Left over is below zero: one sentence says both, and no figure moves', () => {
  const m = month({ spent: '910', repaid: '429' });
  const card = m.card();
  assert.deepEqual(Object.fromEntries(card.legend.map(entry => [entry.key, entry.text])), { income: '\u00a31,000', spending: '\u00a3910', left: '\u2212\u00a3339' });
  assert.equal(1000 - 910 - 429, -339);
  assert.equal(card.lines[1].text, 'Spending took 91% of your income; after debt repayments and investing you were \u00a3339 short.');
  assert.doesNotMatch(JSON.stringify(card.lines), /You kept/);
  const flow = m.flow();
  assert.match(flow.headline, /^Spending took 91% of your income, and after debt repayments and investing you were \u00a3339 short over .+: \u00a31,000 came in and \u00a3910 was spent\.$/);
  assert.doesNotMatch(flow.headline, /You kept/);
  // The strip beside it is unchanged: the rate is still (income − spending) ÷ income, and 91% + 9% is the whole.
  assert.deepEqual(flow.stats.map(stat => [stat.label, stat.text]), [['Income', '\u00a31,000'], ['Spending', '\u00a3910'], ['Left over', '\u2212\u00a3339'], ['Savings rate', '9%']]);
});

test('R5-4 with Left over at or above zero, and when more was spent than came in, the sentences are the ones they were', () => {
  const kept = month({ spent: '910', repaid: '90' });
  assert.equal(kept.card().lines[1].text, 'You kept 9% of your income: \u00a390 more came in than was spent.');
  assert.match(kept.flow().headline, /^You kept 9% of your income over /);
  const over = month({ spent: '1200', repaid: '0' });
  assert.equal(over.card().lines[1].text, 'You spent \u00a3200 more than came in: a savings rate of \u221220%.');
  assert.match(over.flow().headline, /^You spent \u00a3200 more than came in over /);
});

// ── R5-6 ──────────────────────────────────────────────────────────────────────

const sheetItems = w => { const answer = w.get('view_attention'); assert.equal(answer.ok, true); return answer.data.items.filter(item => item.kind === 'sheet'); };
const drop = (w, name) => { const at = w.runtime.sheets.findIndex(sheet => sheet.name === name); assert.notEqual(at, -1, name); w.runtime.sheets.splice(at, 1); w.wipe(); };
const RESTORE = 'Restore it from the sheet\u2019s version history (File, Version history) before you record anything new, or give the tab its name back if it was renamed.';

test('R5-6 the transactions tab gone from a book that has rows elsewhere is said first, under the bell and on Alerts, and the read writes nothing', () => {
  const w = world();
  assert.deepEqual(sheetItems(w), []);
  const quiet = w.get('view_attention').data.count;
  drop(w, 'transactions');
  const before = JSON.stringify(w.runtime.sheets.map(sheet => [sheet.name, sheet.rows]));
  const data = w.get('view_attention').data;
  assert.deepEqual([data.items[0].key, data.items[0].kind, data.items[0].tone, data.items[0].section, data.items[0].text],
    ['sheet:missing:transactions', 'sheet', 'warn', 'transactions', 'The transactions tab is missing from the sheet, so every screen reads as if nothing had been recorded. ' + RESTORE]);
  assert.equal(sheetItems(w).length, 1);
  assert.ok(data.count >= 1, String(quiet));
  // It is the first thing under Alerts; every other screen still answers.
  assert.deepEqual([data.groups[0].key, data.groups[0].at], ['fix', [0]]);
  for (const action of ['view_home', 'view_transactions', 'view_accounts', 'view_insights']) assert.equal(w.get(action).ok, true, action);
  assert.equal(JSON.stringify(w.runtime.sheets.map(sheet => [sheet.name, sheet.rows])), before, 'nothing was made, written or repaired');
  assert.equal(w.runtime.sheets.some(sheet => sheet.name === 'transactions'), false);
});

test('R5-6 the accounts tab or the categories tab gone is said the same way, alone: the rows that name what was in it are not listed as faults', () => {
  const accounts = world();
  drop(accounts, 'accounts');
  assert.deepEqual(sheetItems(accounts).map(item => item.text), ['The accounts tab is missing from the sheet, so every screen reads as if there were no accounts. ' + RESTORE]);
  const categories = world();
  drop(categories, 'categories');
  assert.deepEqual(sheetItems(categories).map(item => [item.key, item.section, item.text]),
    [['sheet:missing:categories', 'categories', 'The categories tab is missing from the sheet, so no transaction has a category and the totals leave them all out. ' + RESTORE]]);
  const both = world();
  drop(both, 'accounts');
  drop(both, 'transactions');
  assert.deepEqual(sheetItems(both).map(item => item.key), ['sheet:missing:accounts', 'sheet:missing:transactions']);
});

test('0.58 the settings tab gone: said once a change has found it in the sheet, whatever has moved the versions since, and over when a setting is saved', () => {
  const b = book();
  const said = () => b.get({ action: 'view_attention' }).items.filter(item => item.kind === 'sheet');
  // No setting was ever changed, so there is no tab, and that is in order.
  assert.equal(b.runtime.sheets.some(sheet => sheet.name === 'settings'), false);
  assert.deepEqual(said(), []);
  b.post({ action: 'update_setting', key: 'display_currency', value: 'INR' });
  assert.deepEqual(said(), []);
  b.runtime.sheets.splice(b.runtime.sheets.findIndex(sheet => sheet.name === 'settings'), 1);
  b.runtime.ctx.bumpDataVersion_();
  const [item, ...more] = said();
  assert.deepEqual([item.key, item.section, more.length], ['sheet:missing:settings', 'settings', 0]);
  assert.match(item.text, /^The settings tab is missing from the sheet, so every setting, the main currency and the home timezone among them, is back at its first value\. Restore it/);
  b.post({ action: 'update_setting', key: 'display_currency', value: 'INR' });
  assert.deepEqual(said(), []);
});

test('0.58 a settings tab that was there before this version is remembered by the first change of any kind that reads it', () => {
  const w = world();
  assert.equal(w.runtime.post({ action: 'update_setting', key: 'display_currency', value: 'INR' }).ok, true);
  const props = w.runtime.ctx.PropertiesService.getScriptProperties();
  const old = JSON.parse(props.getProperty('LEDGER_TAB_VERSIONS'));
  delete old.s;
  props.setProperty('LEDGER_TAB_VERSIONS', JSON.stringify(old));
  assert.equal(w.runtime.post({ action: 'create_account', name: 'Another', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-12-01', opening_balance: '0', notes: '' }).ok, true);
  drop(w, 'settings');
  assert.deepEqual(sheetItems(w).map(item => item.key), ['sheet:missing:settings']);
});

test('R5-6 a new book says nothing: no tab at all, the lists alone, or accounts with no transaction yet', () => {
  const runtime = gasRuntime({ clock: { now: DAY('15') } });
  const items = () => { const answer = runtime.get({ action: 'view_attention' }); assert.equal(answer.ok, true); return answer.data.items; };
  assert.deepEqual(items(), []);
  assert.equal(runtime.sheets.length, 0, 'the read made no tab');
  const b = book('15');   // the lists, the rates and one account: no transactions tab yet, and that is in order
  assert.equal(b.runtime.sheets.some(sheet => sheet.name === 'transactions'), false);
  assert.deepEqual(b.get({ action: 'view_attention' }).items.filter(item => item.kind === 'sheet'), []);
  // An account and something recurring, still no transaction.
  b.post({ action: 'create_recurring', name: 'Rent', subcategory_key: 'rent', from_account_id: b.ids.bank, amount: '950', frequency: 'monthly', day_of_month: '28', start_on: '2026-12-01' });
  assert.deepEqual(b.get({ action: 'view_attention' }).items.filter(item => item.kind === 'sheet'), []);
});

test('R5-6 the answer is still one the cache may keep: it looks at no tab outside its plan', () => {
  const w = world();
  drop(w, 'transactions');
  const plan = w.runtime.ctx.readPlan_('view_attention');
  assert.equal(plan.keep, true);
  for (const name of ['accounts', 'transactions', 'categories', 'transaction_beneficiaries', 'account_checkpoints', 'account_terms', 'account_valuations', 'recurring_transactions', 'goals', 'reconciliations']) {
    assert.ok(plan.tabs.includes(name), name);
  }
  w.runtime.logs.length = 0;
  assert.equal(sheetItems(w).length, 1);
  assert.equal(w.runtime.logs.some(line => /not_kept/.test(JSON.stringify(line))), false);
});

// ── R5-7 ──────────────────────────────────────────────────────────────────────

test('R5-7 the sentence about interest already in Spending is a line of Home\u2019s `how`; with none there is no line', () => {
  const b = book('15');
  b.ids.loan = b.account({ name: 'Car loan', subtype_key: 'personal-loan', opening_balance: '-5000' });
  const home = () => b.get({ action: 'view_home', month: '2026-12' });
  assert.deepEqual(home().how, { label: 'How this is worked out', lines: [] });
  b.post({ action: 'create_transaction', subcategory_key: 'interest-charged', from_account_id: b.ids.loan, from_amount: '39', occurred_at: '2026-12-05T12:00' });
  b.post({ action: 'create_transaction', subcategory_key: 'debt-repayment', from_account_id: b.ids.bank, from_amount: '150', to_account_id: b.ids.loan, to_amount: '150', occurred_at: '2026-12-10T12:00' });
  const d = home();
  const sentence = '\u00a339 of the repayments paid interest and fees that were added to the debt. That is already in Spending, so it is not in Debt repaid as well.';
  assert.deepEqual(d.how, { label: 'How this is worked out', lines: [sentence] });
  // The figure it explains is as it was.
  assert.deepEqual([d.cost_repaid.amount, d.cost_repaid.note, d.tiles.find(tile => tile.key === 'debt').amount], ['39.00', sentence, '111.00']);
});
