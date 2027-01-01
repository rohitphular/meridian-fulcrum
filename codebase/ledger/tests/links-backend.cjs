// Links between what was recorded and what it was recorded for (0.93, api/app-links.gs). Every name and figure is invented.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const seedEmpty = require('./support/stand-in-seed-empty.cjs');

function world() {
  const clock = { now: Date.parse('2026-12-20T10:00:00Z') };
  const runtime = gasRuntime({ clock });
  seedEmpty(runtime);
  const ok = (action, fields) => { clock.now += 1000; const answer = JSON.parse(JSON.stringify(runtime.post({ action, ...fields }))); assert.equal(answer.ok, true, JSON.stringify([action, answer])); return answer.data; };
  const get = (action, more = {}) => JSON.parse(JSON.stringify(runtime.get({ action, ...more }).data));
  const bank = ok('create_account', { name: 'Bank', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '5000' }).id;
  const spend = (amount, on, more = {}) => ok('create_transaction', { subcategory_key: 'groceries', from_account_id: bank, from_amount: String(amount), occurred_at: on + 'T09:00', ...more }).id;
  ok('create_beneficiary', { beneficiary_value: 'Mina', request_id: '11111111-1111-4111-8111-111111111111' });
  // The list a link opens, asked for as the page asks (core/places.js, core/api.js).
  const list = go => {
    const [section, all, how, ...rest] = go.split(':'), value = rest.join(':');
    assert.deepEqual([section, all], ['transactions', 'all']);
    return get('view_all_transactions', { [{ group: 'group', for: 'beneficiary', sub: 'subcategory_key' }[how]]: value });
  };
  const ids = data => data.days.flatMap(day => day.rows.map(row => row.id));
  return { runtime, ok, get, bank, spend, list, ids };
}
const linkOf = (row, key) => (row.actions.find(one => one.key === key) ?? (row.links ?? []).find(one => one.key === key))?.go;

test('a payee\u2019s list is every month, adds up to its row, and holds what was merged into it', () => {
  const w = world();
  const old = w.spend(12.5, '2026-09-03', { payee_name: 'Corner Shop' }), now = w.spend(30, '2026-12-04', { payee_name: 'Corner Shop' });
  const other = w.spend(7.5, '2026-10-04', { payee_name: 'The Corner' });
  w.spend(99, '2026-12-05', { payee_name: 'Somebody Else' });
  const payee = name => w.get('view_payees').rows.find(row => row.name === name);
  let shown = w.list(linkOf(payee('Corner Shop'), 'transactions'));
  assert.deepEqual([w.ids(shown), shown.totals.spending.text, shown.filter.group_value, shown.span], [[now, old], '\u00a343', 'Corner Shop', 'all']);
  assert.equal(Number(shown.totals.spending.amount), 42.5);
  w.ok('merge_payee', { from_id: payee('The Corner').id, into_id: payee('Corner Shop').id, expected_updated_at: payee('The Corner').updated_at });
  shown = w.list(linkOf(payee('Corner Shop'), 'transactions'));
  assert.deepEqual([w.ids(shown), Number(shown.totals.spending.amount), payee('Corner Shop').spent], [[now, other, old], 50, '50.00']);
  // Retired, it still has both links and its list.
  w.ok('retire_payee', { id: payee('Corner Shop').id, expected_updated_at: payee('Corner Shop').updated_at });
  assert.equal(w.ids(w.list(linkOf(payee('Corner Shop'), 'transactions'))).length, 3);
  assert.equal(linkOf(payee('Corner Shop'), 'explore'), 'explore:spending/sub/all/payee=' + payee('Corner Shop').id);
});

test('a beneficiary\u2019s list counts a shared transaction whole and says their part, which is the figure on their row', () => {
  const w = world();
  w.ok('create_beneficiary', { beneficiary_value: 'Arun', request_id: '33333333-3333-4333-8333-333333333333' });
  w.spend(40, '2026-10-02', { beneficiaries: ['mina', 'arun'] });
  const mina = w.get('view_beneficiaries').rows.find(row => row.beneficiary_key === 'mina');
  const shown = w.list(linkOf(mina, 'transactions'));
  assert.equal(mina.spent, '20.00');
  assert.equal(shown.summary, '1 transaction \u00b7 in \u00a30 \u00b7 out \u00a340 \u00b7 \u00a320 for Mina');
});

test('a project and a category the same; nothing recorded says so; Explore is not offered where it has nothing to measure', () => {
  const w = world();
  const id = w.ok('create_project', { name: 'Harbour Flat', type_key: 'property', request_id: '22222222-2222-4222-8222-222222222222' }).id;
  const project = () => w.get('view_projects').rows.find(row => row.id === id);
  let shown = w.list(linkOf(project(), 'transactions'));
  assert.deepEqual([shown.count, shown.empty_text], [0, 'Nothing under Harbour Flat in any month.']);
  w.spend(15, '2026-08-02', { project_id: id });
  shown = w.list(linkOf(project(), 'transactions'));
  assert.deepEqual([shown.count, Number(shown.totals.spending.amount)], [1, 15]);
  const rows = w.get('view_categories').rows, sub = key => rows.find(row => row.subcategory_key === key);
  assert.equal(w.list(linkOf(sub('groceries'), 'transactions')).count, 1);
  assert.deepEqual(['groceries', 'monthly-pay', 'move-money', 'balance-increase'].map(key => linkOf(sub(key), 'explore')), ['explore:spending/payee/all/sub=groceries', 'explore:in/payee/all/sub=monthly-pay', undefined, undefined]);
  // Every place Explore is sent to is one it knows: what it narrows to comes back.
  for (const go of [linkOf(project(), 'explore'), linkOf(sub('groceries'), 'explore')]) {
    const [measure, by, span, filter] = go.slice('explore:'.length).split('/'), [dim, value] = filter.split('=');
    const data = w.get('view_explore', { measure, by, span, [dim]: value });
    assert.deepEqual([data.filters.map(one => one.key), data.filters[0].value], [[dim], value]);
  }
});

test('a transaction names its payee, category, beneficiary and project, each with the place of its own row', () => {
  const w = world();
  const id = w.ok('create_project', { name: 'Harbour Flat', type_key: 'property', request_id: '22222222-2222-4222-8222-222222222222' }).id;
  w.spend(15, '2026-12-02', { project_id: id, payee_name: 'Corner Shop', beneficiaries: ['mina'] });
  w.ok('create_transaction', { subcategory_key: 'monthly-pay', to_account_id: w.bank, to_amount: '10', occurred_at: '2026-12-01T09:00' });
  const rows = w.get('view_transactions', { month: '2026-12' }).days.flatMap(day => day.rows);
  const payee = w.get('view_payees').rows[0].id;
  assert.deepEqual(rows[0].links.map(one => [one.label, one.go]), [['Payee', 'payees:find:' + payee], ['Category', 'categories:find::groceries'], ['Beneficiary', 'beneficiaries:find:mina'], ['Project', 'projects:find:' + id]]);
  assert.deepEqual(rows[1].links.map(one => one.go), ['categories:find:income:monthly-pay']);
});
