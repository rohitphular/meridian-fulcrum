// The order of the columns (1.14): the id first, the three times last, the same in a tab and in its table.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { gasRuntime, Sheet } = require('./support/gas-runtime.cjs');

const PROPERTY = 'LEDGER_COLUMN_ORDER', MARK = '1.14';
const TIMES = ['created_at', 'updated_at', 'deleted_at'];
const plain = value => JSON.parse(JSON.stringify(value));
const ok = answer => { assert.equal(answer.ok, true, JSON.stringify(answer)); return answer.data; };
const clock = () => ({ now: Date.parse('2026-12-21T12:00:00Z') });
const setting = (runtime, value) => runtime.post({ action: 'update_setting', key: 'home_timezone', value: value ?? 'Europe/London' });
const tab = (runtime, name) => runtime.sheets.find(sheet => sheet.name === name);
const byHeader = sheet => sheet.rows.slice(1).map(row => Object.fromEntries(sheet.rows[0].map((name, at) => [name, row[at] ?? ''])));

// A book with rows in it, and its tabs as they stood before 1.14: the id and the times after everything else, the rest turned round.
function book() {
  const runtime = gasRuntime({ clock: clock() });
  ok(runtime.post({ action: 'seed_lookups' }));
  ok(setting(runtime));
  const bank = ok(runtime.post({ action: 'create_account', name: '007', institution: 'Example', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '100', terms: {} })).id;
  ok(runtime.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: bank, from_amount: '12.50', occurred_at: '2026-12-20T10:00', payee_name: '1e5', description: '=1+1' }));
  ok(runtime.post({ action: 'set_budget', subcategory_key: 'groceries', amount: '250', month: '2026-12' }));
  for (const sheet of runtime.sheets) {
    if (sheet.name === 'audit_access') continue;
    const last = ['id', ...TIMES];
    const order = sheet.rows[0].filter(name => !last.includes(name)).reverse().concat(last).map(name => sheet.rows[0].indexOf(name));
    sheet.rows = sheet.rows.map(row => order.map(at => row[at] ?? ''));
  }
  runtime.props.store.delete(PROPERTY);
  return runtime;
}

test('every tab is put in order once, by moving whole columns: each value stays under its header, and the screens say the same', () => {
  const runtime = book();
  const before = Object.fromEntries(runtime.sheets.map(sheet => [sheet.name, byHeader(sheet)]));
  const home = plain(ok(runtime.get({ action: 'view_home', month: '2026-12' })));
  const wrong = ok(runtime.get({ action: 'check_columns' })).wrong;
  assert.ok(wrong.length >= 10, 'the check names the tabs that are out of order');
  ok(setting(runtime));
  const changed = new Set(['settings', 'audit_access']);
  for (const sheet of runtime.sheets) {
    if (changed.has(sheet.name)) continue;
    assert.deepEqual([sheet.rows[0][0], ...sheet.rows[0].slice(-3)], ['id', ...TIMES], sheet.name);
    assert.deepEqual(byHeader(sheet).map(row => Object.entries(row).sort()), before[sheet.name].map(row => Object.entries(row).sort()), sheet.name);
    assert.equal(sheet.formulas ?? 0, 0, 'no cell was typed again');
  }
  const check = ok(runtime.get({ action: 'check_columns' }));
  assert.deepEqual([check.wrong, check.checked > 10], [[], true]);
  assert.equal(runtime.props.store.get(PROPERTY), MARK);
  assert.deepEqual(plain(ok(runtime.get({ action: 'view_home', month: '2026-12' }))), home);
  // No tab was made for it.
  assert.deepEqual(runtime.sheets.map(sheet => sheet.name).sort(), Object.keys(before).sort());
});

test('once every tab is in order, a change opens only the tabs it needs', () => {
  const runtime = book();
  ok(setting(runtime));
  runtime.services.reset();
  ok(setting(runtime, 'Asia/Kolkata'));
  const cost = runtime.services.read();
  assert.deepEqual([cost.written, cost.sheet_lookup <= 4], [['settings'], true], JSON.stringify(cost));
});

test('a tab whose columns cannot be moved never stops a change: the rest are ordered, the check names it, and it is tried again the next day', () => {
  const runtime = book();
  const stuck = tab(runtime, 'payees');
  stuck.stuck = true;
  const was = plain(stuck.rows);
  ok(setting(runtime));
  assert.deepEqual(plain(stuck.rows), was);
  assert.equal(tab(runtime, 'accounts').rows[0][0], 'id');
  assert.ok(runtime.logs.some(line => line.startsWith('ERR orderColumns_: error=columns_not_moved sheet=payees')));
  assert.deepEqual(ok(runtime.get({ action: 'check_columns' })).wrong.map(one => one.tab), ['payees']);
  assert.equal(runtime.props.store.get(PROPERTY), MARK + ' tried 2026-12-21');
  stuck.stuck = false;
  // The same day: nothing is tried by a change that does not need the tab.
  ok(setting(runtime, 'Asia/Kolkata'));
  assert.deepEqual(plain(stuck.rows), was);
  // The mark of an earlier day is no mark.
  runtime.props.store.set(PROPERTY, MARK + ' tried 2026-12-20');
  ok(setting(runtime));
  assert.deepEqual([stuck.rows[0][0], runtime.props.store.get(PROPERTY)], ['id', MARK]);
});

test('a tab with a damaged header row does not stop a change that does not need it', () => {
  const runtime = book();
  const rows = tab(runtime, 'budgets').rows;
  rows[0][rows[0].indexOf('start_month')] = 'begins';
  ok(setting(runtime));
  assert.equal(runtime.props.store.get(PROPERTY), MARK + ' tried 2026-12-21');
  assert.deepEqual(ok(runtime.get({ action: 'check_columns' })).wrong.map(one => one.tab), ['budgets']);
});

test('a column the app does not know goes after the others, with its values', () => {
  const sheet = new Sheet('settings', [['mine', 'value', 'id', 'key', ...TIMES], ['keep', 'Europe/London', 'a', 'home_timezone', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '']]);
  const runtime = gasRuntime({ clock: clock(), sheets: [sheet] });
  ok(setting(runtime));
  assert.deepEqual(plain(sheet.rows[0]), ['id', 'key', 'value', ...TIMES, 'mine']);
  assert.equal(sheet.rows[1].at(-1), 'keep');
});

test('the tabs are declared in the order of the Postgres tables (jobs/database/tables.py and migration 0025)', () => {
  const jobs = path.resolve(__dirname, '../jobs');
  const migration = fs.readFileSync(path.join(jobs, 'migrations/0025_column_order.py'), 'utf8').split('ORDER = {')[1].split('\n}\n')[0];
  const tables = {};
  for (const [, name, text] of migration.matchAll(/^ {4}"(\w+)": ((?:"[^"]*"\s*)+),/gm)) tables[name] = ['id', ...[...text.matchAll(/"([^"]*)"/g)].map(part => part[1]).join('').split(/\s+/), ...TIMES];
  const runtime = gasRuntime({ clock: clock() });
  const { ctx } = runtime;
  ctx.newExecution_('write');
  const tabs = ctx.restoreTabs_().map(one => { one.sheet(); return one.name; });
  assert.deepEqual([...tabs].sort(), Object.keys(tables).sort());
  const declared = Object.fromEntries(tabs.map(name => [name, plain(ctx.getOrCreateSheet(name, []).getRange(1, 1, 1, tables[name].length).getValues()[0])]));
  for (const name of tabs) assert.deepEqual(declared[name], tables[name], name);
});
