// 0.74: Show Transactions on an account. The action is the server's, on every
// open and closed account; the list it opens is Transactions narrowed to what
// moved money in or out of that account. Every name is invented.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const seedEmpty = require('./support/stand-in-seed-empty.cjs');

const plain = value => JSON.parse(JSON.stringify(value));

function book() {
  const clock = { now: Date.parse('2026-12-15T10:00:00Z') };
  const runtime = gasRuntime({ clock });
  seedEmpty(runtime);
  const ok = (action, fields) => { clock.now += 1000; const answer = plain(runtime.post({ action, ...fields })); assert.equal(answer.ok, true, `${action}: ${JSON.stringify(answer)}`); return answer.data; };
  const ask = (action, params = {}) => plain(runtime.get({ action, ...params }));
  const get = (action, params) => { const answer = ask(action, params); assert.equal(answer.ok, true, JSON.stringify(answer)); return answer.data; };
  const account = (name, more = {}) => ok('create_account', { name, institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...more }).id;
  const add = (subcategory_key, from, to, amount, more = {}) => ok('create_transaction', { subcategory_key, ...(from === null ? {} : { from_account_id: from, from_amount: amount }), ...(to === null ? {} : { to_account_id: to, to_amount: amount }), occurred_at: '2026-12-10T10:00', ...more });
  const list = (id, more = {}) => get('view_transactions', { month: '2026-12', group: 'account:' + id, ...more });
  return { runtime, ok, ask, get, account, add, list };
}
const ids = view => view.days.flatMap(day => day.rows).map(row => row.id).sort();

test('the list of an account holds what left it and what reached it, transfers once each, and nothing of another account', () => {
  const b = book();
  const bank = b.account('Everyday'), pot = b.account('Pot'), card = b.account('Blue card', { subtype_key: 'credit-card' });
  const pay = b.add('monthly-pay', null, bank, '1000'), shop = b.add('groceries', bank, null, '40'), moved = b.add('move-money', bank, pot, '200'), other = b.add('groceries', card, null, '7');
  const all = b.list(bank);
  assert.deepEqual(ids(all), [pay.id, shop.id, moved.id].sort());
  assert.equal(all.count, 3);
  assert.match(all.summary, /3 transactions \u00b7 in \u00a31,000 \u00b7 out \u00a3240/);
  assert.deepEqual(ids(b.list(pot)), [moved.id]);
  assert.match(b.list(pot).summary, /in \u00a3200 \u00b7 out \u00a30/);
  assert.deepEqual(ids(b.list(card)), [other.id]);
  // Narrowed further, and another month.
  assert.deepEqual(ids(b.list(bank, { kind: 'transfer' })), [moved.id]);
  assert.equal(b.list(bank, { month: '2026-11' }).count, 0);
  // Gone is gone.
  b.ok('delete_transaction', { id: shop.id, expected_updated_at: shop.transaction.updated_at });
  assert.deepEqual(ids(b.list(bank)), [pay.id, moved.id].sort());
});

test('an account in another currency is added up in its own; one the server does not know narrows nothing', () => {
  const b = book();
  const rupees = b.account('Rupee saver', { currency_code: 'INR', subtype_key: 'savings' });
  b.add('groceries', rupees, null, '900');
  assert.match(b.list(rupees).summary, /in \u20b90 \u00b7 out \u20b9900/);
  const none = b.list('00000000-0000-4000-8000-000000000000');
  assert.equal(none.count, 1);
  assert.equal(none.filter.group === null || none.filter.group === '' || none.filter.group === undefined, true);
});

test('every open account offers Show Transactions, and so does a closed one, whose list can still be read', () => {
  const b = book();
  const bank = b.account('Everyday'), old = b.account('Old pot');
  const put = b.add('move-money', bank, old, '5');
  b.add('move-money', old, bank, '5');
  const row = b.get('view_accounts').groups.flatMap(group => group.accounts).find(one => one.id === old);
  b.ok('close_account', { id: old, updated_at: row.updated_at });
  const view = b.get('view_accounts');
  assert.deepEqual(view.actions.find(action => action.key === 'transactions'), { key: 'transactions', label: 'Show Transactions', icon: 'list', section: 'transactions:group:account:' });
  for (const one of view.groups.flatMap(group => group.accounts)) assert.ok(one.actions.includes('transactions'), one.name);
  assert.deepEqual(view.closed.actions, ['transactions']);
  assert.equal(b.list(old).count, 2);
  assert.ok(ids(b.list(old)).includes(put.id));
});
