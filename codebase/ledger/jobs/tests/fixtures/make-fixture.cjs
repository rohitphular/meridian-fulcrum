// Writes tests/fixtures/ledger-sheet.json: the sheet exactly as the real
// Apps Script files write it, at five moments, with the balances the sheet
// reports at each. The Python tests pull these snapshots; they never start
// node. Run from the repository root after a change to a tab's columns:
//   node codebase/ledger/jobs/tests/fixtures/make-fixture.cjs
// All names and amounts are invented.
const fs = require('node:fs');
const path = require('node:path');
const { gasRuntime } = require(path.resolve(__dirname, '../../../tests/support/gas-runtime.cjs'));

const clock = { now: Date.parse('2026-11-19T12:00:00Z') };
const runtime = gasRuntime({ clock });
const post = body => {
  clock.now += 1000;
  const response = runtime.post(body);
  if (response.ok !== true) throw new Error(`${body.action} refused: ${response.error}`);
  return response.data;
};
const get = params => {
  const response = runtime.get(params);
  if (response.ok !== true) throw new Error(`${params.action} refused: ${response.error}`);
  return response.data;
};

post({ action: 'seed_lookups' });
const rates = runtime.ctx.ratesSheet_();
[['2026-07-01', 'GBP', 68.42], ['2026-07-01', 'INR', 7868.3], ['2026-11-15', 'INR', 8210.40123456]].forEach(([rate_on, currency_code, rate]) => {
  clock.now += 1000;
  runtime.ctx.appendObject_(rates, runtime.ctx.stampCreate_({ rate_on, currency_code, rate, source: 'script' }));
});
runtime.ctx.bumpDataVersion_();
post({ action: 'update_setting', key: 'home_timezone', value: 'Europe/London' });

const account = fields => post({ action: 'create_account', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields }).id;
// A project (0.61) named by an account and by a transaction: one row in `projects`.
const project = post({ action: 'create_project', name: 'Flat works', type_key: 'property', starts_on: '2026-09-01', notes: 'New windows', request_id: '2d7e9a4c-6b1f-4c3a-8d52-9e0f1a2b3c4d' }).id;
const ids = {
  bank: account({ name: 'Northern Current', institution: 'Northern Bank', opening_balance: '1234.50' }),
  rupees: account({ name: 'Rupee Savings', subtype_key: 'savings', currency_code: 'INR', opening_balance: '35200' }),
  card: account({ name: 'Blue Card', subtype_key: 'credit-card', opening_balance: '-463.20', terms: { interest_rate: '29.9', credit_limit: '500', statement_day: '12' } }),
  property: account({ name: 'Flat', subtype_key: 'property', currency_code: 'INR', ownership_percent: '50', opening_balance: '9000000', project_id: project }),
};
post({ action: 'create_valuation', account_id: ids.property, valued_on: '2026-09-01', value: '12500000', note: 'estimate' });

const add = fields => post({ action: 'create_transaction', ...fields }).id;
const tx = {
  salary: add({ subcategory_key: 'monthly-pay', to_account_id: ids.bank, to_amount: '6400', occurred_at: '2026-11-01T09:00', payee_name: 'Acme Works', description: 'Salary' }),
  groceries: add({ subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '54.20', occurred_at: '2026-11-03T18:30', payee_name: 'Corner Shop', description: 'Weekly shop', project_id: project }),
  express: add({ subcategory_key: 'groceries', from_account_id: ids.card, from_amount: '23.10', occurred_at: '2026-11-03T19:10', payee_name: 'Corner Shop Express', beneficiaries: ['rohit', 'reena'] }),
  dinner: add({ subcategory_key: 'eating-out', from_account_id: ids.card, from_amount: '31', occurred_at: '2026-11-05T20:00', description: '=not a formula' }),
  // Two currencies: pounds leave, rupees arrive.
  transfer: add({ subcategory_key: 'move-money', from_account_id: ids.bank, from_amount: '500', to_account_id: ids.rupees, to_amount: '52750.55', occurred_at: '2026-11-06T10:00' }),
  repayment: add({ subcategory_key: 'debt-repayment', from_account_id: ids.bank, from_amount: '200', to_account_id: ids.card, to_amount: '200', occurred_at: '2026-11-07T10:00' }),
  adjustment: add({ subcategory_key: 'balance-decrease', from_account_id: ids.bank, from_amount: '0.07', occurred_at: '2026-11-08T10:00', description: 'Rounding' }),
};
post({ action: 'create_recurring', name: 'Weekly shop', subcategory_key: 'groceries', from_account_id: ids.bank, amount: '60', frequency: 'monthly', day_of_month: '3', start_on: '2026-11-01', payee_name: 'Corner Shop Express' });
post({ action: 'set_budget', subcategory_key: 'groceries', amount: '250', month: '2026-11' });
post({ action: 'set_budget', subcategory_key: 'groceries', amount: '300', month: '2026-12' });

const snapshots = {};
let previous = {};
function snap(name) {
  const tabs = {};
  runtime.sheets.forEach(sheet => {
    if (sheet.name === 'audit_access') return;
    const grid = JSON.stringify(sheet.rows);
    if (previous[sheet.name] !== grid) tabs[sheet.name] = sheet.rows;
    previous[sheet.name] = grid;
  });
  // Only the tabs that changed since the snapshot before; the loader fills in the rest.
  snapshots[name] = JSON.parse(JSON.stringify({ tabs, balances: get({ action: 'check_balances' }).balances }));
}
const edit = (id, changes) => {
  const form = get({ action: 'get_transaction', id });
  const row = runtime.ctx.findTransaction_(id);
  post({ action: 'update_transaction', id, expected_updated_at: runtime.ctx.isoText_(row.updated_at), subcategory_key: row.subcategory_key,
    from_account_id: row.from_account_id, from_amount: String(row.from_amount), to_account_id: row.to_account_id, to_amount: String(row.to_amount),
    occurred_at: form.occurred_at, description: row.description, ...changes });
};

// The checkpoints tab exists from the first sync on; it is made here, empty, so its columns are in the fixture.
runtime.ctx.checkpointsSheet_();
// The current account agreed with its statement on 8 November (0.32): one row in `reconciliations`.
// 1,234.50 + 6,400.00 − 54.20 − 500.00 − 200.00 − 0.07.
post({ action: 'save_reconciliation', account_id: ids.bank, statement_date: '2026-11-08', statement_balance: '6880.23', request_id: '5b0e6c1a-2f4d-4c8e-9a71-0c2d3e4f5a6b' });
// A goal on the rupee account (0.33): one row in `goals`.
post({ action: 'create_goal', name: 'Diwali trip', kind: 'save', account_id: ids.rupees, target_amount: '250000', start_amount: '35200', target_on: '2027-10-15', request_id: '7c1f8d2b-3a5e-4d9f-8b62-1d3e4f5a6b7c' });

// Someone owes for the dinner, and paid some of it back (0.85): a row in `owed` and one in `owed_repayments`.
const owed = post({ action: 'create_owed', person: 'Mina', reason: 'Dinner', amount: '24.50', currency_code: 'GBP', owed_on: '2026-11-08', transaction_id: tx.dinner, request_id: '9d2f7e3c-4b6f-4e0a-9c73-2e4f5a6b7c8d' });
post({ action: 'repay_owed', id: owed.id, amount: '10', paid_on: '2026-11-09', request_id: 'ad3f8e4c-5b7f-4f1a-8d74-3f5a6b7c8d9e' });

// A day one recurring transaction is skipped on, and a transaction said not to be it (1.11): a row in each of their tabs.
const item = runtime.ctx.readRecurring_()[0];
runtime.ctx.appendObject_(runtime.ctx.recurringSkipsSheet_(), runtime.ctx.stampCreate_({ recurring_id: item.id, skipped_on: '2029-01-01' }));
runtime.ctx.appendObject_(runtime.ctx.recurringExclusionsSheet_(), runtime.ctx.stampCreate_({ recurring_id: item.id, transaction_id: tx.dinner }));

snap('base');
edit(tx.groceries, { from_amount: '60.00' });
snap('amount_changed');
post({ action: 'delete_transaction', id: tx.dinner, expected_updated_at: runtime.ctx.isoText_(runtime.ctx.findTransaction_(tx.dinner).updated_at) });
snap('deleted');
edit(tx.groceries, { beneficiaries: ['rohit', 'reena', 'aryan'] });
snap('split_changed');
const payees = runtime.ctx.readPayees_().map(row => ({ id: String(row.id), name: String(row.name), updated_at: runtime.ctx.isoText_(row.updated_at) }));
const payee = name => payees.find(row => row.name === name);
post({ action: 'merge_payee', from_id: payee('Corner Shop Express').id, into_id: payee('Corner Shop').id, expected_updated_at: payee('Corner Shop Express').updated_at });
snap('merged');

const out = { timezone: 'Europe/London', ids: { ...ids, tx, project, payee_merged: payee('Corner Shop Express').id, payee_kept: payee('Corner Shop').id }, snapshots };
fs.writeFileSync(path.join(__dirname, 'ledger-sheet.json'), JSON.stringify(out, null, 1) + '\n');
console.log('wrote ledger-sheet.json: ' + Object.keys(snapshots).map(name => name + '=' + Object.keys(snapshots[name].tabs).length + ' tabs').join(' '));
