// 1.15: the seven tabs nothing reads are removed once, by name, and only while they hold what they held.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { gasRuntime, Sheet } = require('./support/gas-runtime.cjs');

const AGREED = { dummy: 0, computed_insights: 0, rates: 4, subscriptions: 18, old_categories: 94, old_transactions: 164, old_accounts: 19 };
const made = (name, rows) => new Sheet(name, [['date', 'what'], ...Array.from({ length: rows }, (_, i) => ['2025-01-01', `row ${i + 1}`])]);
const names = runtime => runtime.sheets.map(sheet => sheet.name);
const change = (runtime, value = 'Europe/London') => assert.equal(runtime.post({ action: 'update_setting', key: 'home_timezone', value }).ok, true);

test('the seven are removed by the first change, and no other tab is touched', () => {
  const others = [made('old_budgets', 3), made('my notes', 2), made('rates_2', 4)];
  const runtime = gasRuntime({ sheets: [...Object.entries(AGREED).map(([name, rows]) => made(name, rows)), ...others] });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  for (const name of Object.keys(AGREED)) assert.equal(names(runtime).includes(name), false, name);
  for (const sheet of others) assert.ok(names(runtime).includes(sheet.name) && sheet.rows.length > 2, sheet.name);
  for (const name of ['categories', 'account_types', 'currencies']) assert.ok(names(runtime).includes(name), name);
  // No tab Ledger uses is among them.
  runtime.ctx.newExecution_('write');
  const used = runtime.ctx.orderedTabs_().map(tab => tab.name).concat(['older_transactions', 'audit_access', 'client_errors']);
  assert.equal(used.some(name => name in AGREED), false);
});

test('a tab whose rows have changed since stays, and so does one made later under the same name', () => {
  const runtime = gasRuntime({ sheets: [made('rates', 5), made('subscriptions', 17), made('dummy', 1), made('old_accounts', 19)] });
  change(runtime);
  assert.deepEqual(names(runtime).filter(name => name in AGREED), ['rates', 'subscriptions', 'dummy']);
  assert.ok(runtime.logs.includes('removeOldTabs_: removed=old_accounts kept=dummy,rates,subscriptions'));
  runtime.sheets.push(made('old_accounts', 19), made('computed_insights', 0));
  change(runtime, 'Asia/Kolkata');
  assert.ok(names(runtime).includes('old_accounts') && names(runtime).includes('computed_insights'));
});

test('a read removes nothing', () => {
  const runtime = gasRuntime({ sheets: [made('dummy', 0)] });
  assert.equal(runtime.get({ action: 'view_months' }).ok, true);
  assert.deepEqual(names(runtime), ['dummy']);
});
