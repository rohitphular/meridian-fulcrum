// Version 0.41, server side (owner feedback): what the one page head, the
// summary strip and the kind marker are drawn from.
//   1. Every row of Transactions and every recurring transaction says its
//      kind in words and names the kind's icon.
//   2. Accounts names its main button, its line under the title, and an icon
//      for each type of account.
//   3. Goals counts its goals by state for the strip.
//   4. Icons: no two categories, payee types or account subtypes that mean
//      different things share one; a sheet seeded before 0.41 is read with
//      the new ones; every way into Import has the same icon.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const NOON = Date.parse('2026-12-15T12:00:00Z');

function setup() {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  const ok = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const post = body => { clock.now += 1000; return ok(runtime.post(body)); };
  const get = params => ok(runtime.get(params));
  const account = (name, subtype_key, opening = '500') => post({ action: 'create_account', name, institution: '', subtype_key, currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: opening }).id;
  return { runtime, clock, post, get, account };
}

// ── 1. The kind of a row ──────────────────────────────────────────────────────

test('every row of Transactions says its kind in the server\u2019s words and names the kind\u2019s icon: four kinds, four icons', () => {
  const s = setup();
  const bank = s.account('Example Bank', 'current'), card = s.account('Card', 'credit-card', '-100');
  s.post({ action: 'create_transaction', subcategory_key: 'monthly-pay', occurred_at: '2026-12-01T09:00', to_account_id: bank, to_amount: '2000' });
  s.post({ action: 'create_transaction', subcategory_key: 'groceries', occurred_at: '2026-12-02T10:00', from_account_id: bank, from_amount: '30' });
  s.post({ action: 'create_transaction', subcategory_key: 'debt-repayment', occurred_at: '2026-12-03T10:00', from_account_id: bank, from_amount: '50', to_account_id: card, to_amount: '50' });
  const rows = s.get({ action: 'view_transactions', month: '2026-12' }).days.flatMap(day => day.rows);
  assert.deepEqual(rows.map(row => [row.kind_key, row.kind_value, row.kind_icon]).sort(), [['income', 'Income', 'in'], ['spending', 'Spending', 'out'], ['transfer', 'Transfer', 'swap']]);
  // The kind's icon is beside the category's own, never in place of it.
  for (const row of rows) assert.ok(row.icon !== '' && row.icon !== row.kind_icon, JSON.stringify(row));
  const { ctx } = s.runtime;
  assert.deepEqual({ ...ctx.kindIcons_() }, { income: 'in', spending: 'out', transfer: 'swap', adjustment: 'adjust' });
  // The kinds are the lookup's: every kind a category can have has an icon, and no two share one.
  const kinds = [...new Set(Object.values(ctx.categoryIndex_()).map(category => String(category.kind_key)))].sort();
  assert.deepEqual(kinds, Object.keys(ctx.kindIcons_()).sort());
  assert.equal(new Set(Object.values(ctx.kindIcons_())).size, 4);
  // A row whose category has gone has no marker rather than a wrong one.
  assert.deepEqual({ ...ctx.kindMark_(null) }, { kind_value: '', kind_icon: '' });
  assert.deepEqual({ ...ctx.kindMark_({ kind_key: 'nope', kind_value: 'Nope' }) }, { kind_value: '', kind_icon: '' });
});

test('the recently deleted rows and the recurring transactions carry the same marker', () => {
  const s = setup();
  const bank = s.account('Example Bank', 'current');
  const spent = s.post({ action: 'create_transaction', subcategory_key: 'groceries', occurred_at: '2026-12-02T10:00', from_account_id: bank, from_amount: '30' });
  s.post({ action: 'delete_transaction', id: spent.id, expected_updated_at: spent.transaction.updated_at });
  const gone = s.get({ action: 'view_deleted_transactions' }).rows[0];
  assert.deepEqual([gone.kind_key, gone.kind_value, gone.kind_icon], ['spending', 'Spending', 'out']);
  s.post({ action: 'create_recurring', name: 'Salary', subcategory_key: 'monthly-pay', amount: '2000', frequency: 'monthly', day_of_month: '1', start_on: '2026-12-01', end_on: '', to_account_id: bank });
  const item = s.get({ action: 'view_recurring', month: '2026-12' }).all.items[0];
  assert.deepEqual([item.kind_key, item.kind_value, item.kind_icon], ['income', 'Income', 'in']);
});

// ── 2. Accounts ───────────────────────────────────────────────────────────────

test('Accounts names its main button, says its line only when there is an account to tap, and gives each type an icon', () => {
  const s = setup();
  const empty = s.get({ action: 'view_accounts' });
  assert.deepEqual({ ...empty.add_action }, { key: 'add', label: 'New account', icon: 'plus', primary: true });
  assert.equal(empty.sub, '');
  assert.deepEqual(empty.groups.map(group => [group.type_value, group.type_icon]), [['Cash & Bank', 'bank'], ['Investments', 'pie'], ['Liabilities', 'down']]);
  s.account('Example Bank', 'current');
  assert.equal(s.get({ action: 'view_accounts' }).sub, '1 account');   // one line of facts (0.46)
  // A type nobody has named an icon for still gets one.
  assert.equal(s.runtime.ctx.accountTypeIcon_('something-new'), 'wallet');
});

// ── 3. Goals ──────────────────────────────────────────────────────────────────

test('Goals counts its open goals, then each state in the order of the cards, then the closed ones; nothing while there is none', () => {
  const { ctx } = setup().runtime;
  assert.deepEqual(Array.from(ctx.goalFigures_([], 0)), []);
  assert.deepEqual(Array.from(ctx.goalFigures_([], 4)), []);
  const open = [{ state: 'behind', state_label: 'Behind' }, { state: 'on_track', state_label: 'On track' }, { state: 'behind', state_label: 'Behind' }];
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.goalFigures_(open, 2))), [
    { key: 'open', label: 'Open goals', text: '3', tone: '', note: '' },
    { key: 'behind', label: 'Behind', text: '2', tone: '', note: '' },
    { key: 'on_track', label: 'On track', text: '1', tone: '', note: '' },
    { key: 'closed', label: 'Closed', text: '2', tone: '', note: '' },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.goalFigures_(open.slice(1, 2), 0))).map(figure => figure.key), ['open', 'on_track']);
  const s = setup();
  assert.deepEqual(Array.from(s.get({ action: 'view_goals' }).figures), []);
});

// ── 4. Icons ──────────────────────────────────────────────────────────────────

test('every icon the server names exists in the one set, and the pairs that shared an icon no longer do', async () => {
  const { hasIcon } = await import(path.join(ROOT, '_shared/icons.js'));
  const s = setup();
  const { ctx } = s.runtime;
  const categories = Object.values(ctx.categoryIndex_());
  for (const category of categories) assert.equal(hasIcon(String(category.icon)), true, category.subcategory_key + ': ' + category.icon);
  const iconOf = key => String(categories.find(category => String(category.category_key) === key).icon);
  // Dividends and interest earned had the icon of investing; Other spending had the fallback dot.
  assert.equal(iconOf('investment-income'), 'coins');
  assert.equal(iconOf('other'), 'box');
  assert.notEqual(iconOf('investment-income'), iconOf('investing'));
  assert.equal(categories.some(category => String(category.icon) === 'dot'), false);
  // One icon per category: its subcategories share it, and the row's kind marker tells a kind from another.
  const byCategory = {};
  for (const category of categories) (byCategory[category.category_key] ??= new Set()).add(String(category.icon));
  for (const [key, icons] of Object.entries(byCategory)) assert.equal(icons.size, 1, key);
  // Among spending categories, and among income categories, no two share an icon.
  for (const kind of ['income', 'spending']) {
    const icons = [...new Set(categories.filter(category => category.kind_key === kind).map(category => category.category_key))].map(iconOf);
    assert.equal(new Set(icons).size, icons.length, kind + ': ' + icons.join(' '));
  }
  // Account subtypes: one each. Payee types: one each, and a payee with no type has its own.
  const subtypes = ctx.readLookup_('account_types').map(entry => String(entry.icon));
  assert.ok(subtypes.length >= 10);
  assert.equal(new Set(subtypes).size, subtypes.length, subtypes.join(' '));
  for (const name of subtypes) assert.equal(hasIcon(name), true, name);
  const types = ctx.payeeTypes_().map(type => type.icon);
  assert.equal(new Set(types).size, types.length, types.join(' '));
  for (const name of types) assert.equal(hasIcon(name), true, name);
  // (Since 0.68 that is the Payees screen's own, a shop: it is a payee, whatever its kind.)
  assert.match(read('api/payees-schema.gs'), /^const PAYEE_ICON = 'store';$/m);
  for (const name of ['upload', 'coins', 'box', 'pie', 'door', 'in', 'out', 'swap', 'adjust', 'wallet', 'down']) assert.equal(hasIcon(name), true, name);
});

test('a sheet seeded before 0.41 is read with the new icons, and an icon the owner chose is left alone', () => {
  const s = setup();
  const { ctx } = s.runtime;
  const sheet = ctx.lookupSheet_('categories');
  const head = sheet.rows[0], icon = head.indexOf('icon'), category = head.indexOf('category_key'), sub = head.indexOf('subcategory_key');
  const rowOf = key => sheet.rows.find(row => row[sub] === key);
  const dividends = sheet.rows.find(row => row[category] === 'investment-income'), other = sheet.rows.find(row => row[category] === 'other');
  // As 0.40 seeded them.
  dividends[icon] = 'chart'; other[icon] = 'dot';
  ctx.bumpDataVersion_();
  const read1 = ctx.categoryIndex_();
  assert.equal(String(read1[dividends[sub]].icon), 'coins');
  assert.equal(String(read1[other[sub]].icon), 'box');
  // The sheet itself is not written to by a read.
  assert.deepEqual([rowOf(dividends[sub])[icon], rowOf(other[sub])[icon]], ['chart', 'dot']);
  // Investing keeps its chart: only the old value of the two named categories is replaced.
  const investing = sheet.rows.find(row => row[category] === 'investing');
  assert.equal(String(read1[investing[sub]].icon), 'chart');
  dividends[icon] = 'gift';
  ctx.bumpDataVersion_();
  assert.equal(String(ctx.categoryIndex_()[dividends[sub]].icon), 'gift');
});

test('every way into Import has the upload icon: Transactions, Accounts, Payees, Recurring, Settings and Reconcile', () => {
  const s = setup();
  assert.equal(s.get({ action: 'view_transactions', month: '2026-12' }).actions.find(action => action.key === 'import').icon, 'upload');
  for (const action of ['view_accounts', 'view_payees']) assert.equal(s.get({ action }).import_action.icon, 'upload', action);
  assert.equal(s.get({ action: 'view_recurring', month: '2026-12' }).import_action.icon, 'upload');
  for (const file of fs.readdirSync(path.join(ROOT, 'api')).filter(name => name.endsWith('.gs'))) {
    assert.equal(/section: 'import[^']*'[^}]*icon: 'doc'|icon: 'doc'[^}]*section: 'import/.test(read('api/' + file)), false, file);
  }
});
