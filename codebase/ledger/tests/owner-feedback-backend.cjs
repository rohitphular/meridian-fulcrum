// Version 0.39, server side (owner feedback): the form a transaction is added
// in is part of Transactions.
//   1. view_transactions lists New transaction first, as the screen's primary
//      button, for a month with rows and for one with none; it is never folded.
//   2. The add form's second save ("Save and add another") is the server's word.
//   3. Home, Insights and Reconcile offer the same thing in the same words.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const read = file => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
const NOON = Date.parse('2026-12-15T12:00:00Z');

function setup() {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  const post = body => { clock.now += 1000; return runtime.post(body); };
  const ok = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const get = params => ok(runtime.get(params));
  return { runtime, post, ok, get };
}

test('view_transactions leads with New transaction, the primary button that opens the form; it is never among the folded ones', () => {
  const s = setup();
  const empty = s.get({ action: 'view_transactions', month: '2026-12' });
  assert.deepEqual(empty.actions[0], { key: 'new', label: 'New transaction', icon: 'plus', section: 'add', primary: true });
  assert.deepEqual(empty.actions.filter(action => action.primary === true).map(action => action.key), ['new']);
  assert.equal(empty.actions_menu.keys.includes('new'), false);

  const bank = s.ok(s.post({ action: 'create_account', name: 'Example Bank', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '500' }));
  s.ok(s.post({ action: 'create_transaction', subcategory_key: 'groceries', occurred_at: '2026-12-02T10:00', from_account_id: bank.id, from_amount: '30' }));
  const month = s.get({ action: 'view_transactions', month: '2026-12' });
  assert.deepEqual(month.actions.map(action => [action.key, action.primary === true]), [['new', true], ['import', false], ['export', false], ['select', false], ['deleted', false]]);
  assert.equal(month.actions_menu.keys.includes('new'), false);
  // Narrowed to nothing, it is still there: the list is empty, the month is not.
  const none = s.get({ action: 'view_transactions', month: '2026-12', q: 'nothing matches this' });
  assert.equal(none.actions[0].key, 'new');
});

test('a saved transaction says which month it is in, so the list can show it', () => {
  const s = setup();
  const bank = s.ok(s.post({ action: 'create_account', name: 'Example Bank', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '500' }));
  const saved = s.ok(s.post({ action: 'create_transaction', subcategory_key: 'groceries', occurred_at: '2026-11-28T09:30', from_account_id: bank.id, from_amount: '12.50' }));
  assert.equal(saved.month, '2026-11');
  assert.equal(typeof saved.message, 'string');
  assert.ok(s.get({ action: 'view_transactions', month: saved.month }).days.some(day => day.rows.some(row => row.id === saved.id)));
});

test('the form\u2019s second save is the server\u2019s word, and every screen that offers a new transaction says New transaction', () => {
  const s = setup();
  assert.equal(s.get({ action: 'get_options' }).add_form.save_more_label, 'Save and add another');
  // (This book has no account yet: since 0.52 Home then offers the account a transaction needs first. round5-speed-backend.cjs has both.)
  assert.equal(s.get({ action: 'view_home', month: '2026-12' }).bar.add_label, 'New account');
  assert.equal(s.get({ action: 'view_insights' }).add_label, 'New transaction');
  // One constant, used by all of them; "Add transaction" is only what the form's own button says (0.72).
  assert.match(read('api/transactions-schema.gs'), /const NEW_TRANSACTION_TITLE = 'New transaction';/);
  for (const file of fs.readdirSync(path.resolve(__dirname, '../api')).filter(name => name.endsWith('.gs') && name !== 'transactions-form.gs')) assert.equal(read('api/' + file).includes('Add transaction'), false, file);
  for (const file of ['api/transactions-view.gs', 'api/home-core.gs', 'api/insights-core.gs', 'api/reconcile-schema.gs']) assert.ok(read(file).includes('NEW_TRANSACTION_TITLE'), file);
});

test('the version is 0.47, in the backend, the page and the worker', () => {
  assert.equal(gasRuntime().get({ action: 'ping' }).data.version, '0.73');
  assert.match(read('api/app-config.gs'), /^const APP_VERSION {5}= '0\.73';$/m);
  assert.match(read('app/index.html'), /var LEDGER_VERSION = '0\.73';/);
  assert.match(read('app/sw.js'), /const VERSION = '0\.73';/);
});
