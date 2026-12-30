// Task 15, server side: check_balances (the balances the local sync job
// compares with Postgres) and the sync card's words in view_settings.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

function setup() {
  const clock = { now: Date.parse('2026-11-19T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const account = fields => post({ action: 'create_account', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields }).id;
  const ids = {
    bank: account({ name: 'Bank', opening_balance: '1234.50' }),
    rupees: account({ name: 'Rupees', subtype_key: 'savings', currency_code: 'INR', opening_balance: '35200' }),
    card: account({ name: 'Card', subtype_key: 'credit-card', opening_balance: '-463.20' }),
  };
  const balances = () => Object.fromEntries(runtime.get({ action: 'check_balances' }).data.balances.map(entry => [entry.account_id, entry.balance]));
  return { runtime, post, ids, balances };
}

test('check_balances returns every account\u2019s balance as an exact decimal string, never a number', () => {
  const { runtime, ids, balances } = setup();
  const response = runtime.get({ action: 'check_balances' });
  assert.equal(response.ok, true);
  assert.deepEqual(Object.keys(response.data), ['balances']);
  assert.deepEqual(response.data.balances.map(entry => Object.keys(entry)), [['account_id', 'balance'], ['account_id', 'balance'], ['account_id', 'balance']]);
  for (const entry of response.data.balances) {
    assert.equal(typeof entry.balance, 'string');
    assert.match(entry.balance, /^-?\d+\.\d{2}$/);
  }
  assert.deepEqual(balances(), { [ids.bank]: '1234.50', [ids.rupees]: '35200.00', [ids.card]: '-463.20' });
});

test('the balances follow every kind of entry to the penny: spending, a two-currency transfer, a repayment, an edit and a delete', () => {
  const { runtime, post, ids, balances } = setup();
  // Amounts that do not add up exactly as binary floats.
  post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '0.10', occurred_at: '2026-11-03T10:00' });
  post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '0.20', occurred_at: '2026-11-03T11:00' });
  const dinner = post({ action: 'create_transaction', subcategory_key: 'eating-out', from_account_id: ids.card, from_amount: '31', occurred_at: '2026-11-05T20:00' }).id;
  post({ action: 'create_transaction', subcategory_key: 'move-money', from_account_id: ids.bank, from_amount: '500', to_account_id: ids.rupees, to_amount: '52750.55', occurred_at: '2026-11-06T10:00' });
  post({ action: 'create_transaction', subcategory_key: 'debt-repayment', from_account_id: ids.bank, from_amount: '200', to_account_id: ids.card, to_amount: '200', occurred_at: '2026-11-07T10:00' });
  assert.deepEqual(balances(), { [ids.bank]: '534.20', [ids.rupees]: '87950.55', [ids.card]: '-294.20' });
  const row = runtime.ctx.findTransaction_(dinner);
  post({ action: 'delete_transaction', id: dinner, expected_updated_at: runtime.ctx.isoText_(row.updated_at) });
  assert.equal(balances()[ids.card], '-263.20');
});

test('a closed account is still reported; a deleted one is not', () => {
  const { runtime, post, ids, balances } = setup();
  const empty = post({ action: 'create_account', name: 'Old', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0' });
  post({ action: 'close_account', id: empty.id, updated_at: runtime.ctx.isoText_(runtime.ctx.findAccount_(runtime.ctx.readAccounts_(), empty.id).updated_at) });
  assert.equal(balances()[empty.id], '0.00');
  const sheet = runtime.sheets.find(tab => tab.name === 'accounts');
  const at = name => sheet.rows[0].indexOf(name);
  sheet.rows.find(cells => cells[at('id')] === ids.card)[at('deleted_at')] = '2026-11-19T12:30:00.000Z';
  runtime.ctx.bumpDataVersion_();
  assert.deepEqual(Object.keys(balances()).sort(), [ids.bank, ids.rupees, empty.id].sort());
});

test('check_balances needs a session, changes nothing and has no accounts to report on an empty sheet', () => {
  const { runtime } = setup();
  assert.equal(runtime.anon.get({ action: 'check_balances' }).error, 'auth');
  // The first read makes the transactions tab, as every screen that reads it does.
  runtime.get({ action: 'check_balances' });
  const before = runtime.sheets.map(sheet => sheet.writes).join();
  const version = runtime.get({ action: 'ping' }).data.data_version;
  runtime.get({ action: 'check_balances' });
  assert.equal(runtime.sheets.map(sheet => sheet.writes).join(), before);
  assert.equal(runtime.get({ action: 'ping' }).data.data_version, version);
  const fresh = gasRuntime();
  fresh.post({ action: 'seed_lookups' });
  assert.deepEqual(fresh.get({ action: 'check_balances' }).data, { balances: [] });
});

test('view_settings carries the sync card: both modes\u2019 words, the sheet\u2019s count of live transactions, and what the buttons say', () => {
  const { runtime, post, ids } = setup();
  const card = () => runtime.get({ action: 'view_settings' }).data.sync;
  assert.deepEqual(card().rows, [{ label: 'Sheet holds from', text: 'The start: nothing has left it yet' }, { label: 'Transactions in the sheet', text: '0' }, { label: 'Frozen', text: 'Nothing yet' }, { label: 'Reports', text: 'None yet. All-time figures appear after the first sync.' }]);
  const first = post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '5', occurred_at: '2026-11-03T10:00' }).id;
  post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '6', occurred_at: '2026-11-03T11:00' });
  assert.equal(card().rows[1].text, '2');
  post({ action: 'delete_transaction', id: first, expected_updated_at: runtime.ctx.isoText_(runtime.ctx.findTransaction_(first).updated_at) });
  const sync = card();
  assert.equal(sync.rows[1].text, '1');
  assert.deepEqual([sync.title, sync.mode_label, sync.button, sync.retry], ['Sync', 'Running as', 'Sync now', 'Try again']);
  assert.deepEqual(Object.keys(sync.modes), ['phone', 'local']);
  assert.deepEqual([sync.modes.phone.label, sync.modes.phone.icon, sync.modes.local.label, sync.modes.local.icon], ['Online', 'phone', 'Local', 'db']);
  assert.match(sync.modes.phone.text, /GitHub Pages/);
  assert.match(sync.modes.phone.note, /Sync runs from your machine/);
  assert.match(sync.modes.local.text, /Entries still go to the sheet/);
  assert.match(sync.unavailable_text, /Sync is unavailable/);
  for (const text of [sync.running_text, sync.checking_text]) assert.ok(text.length > 0);
});

test('the version is 0.18 or later and the new action has a place in the router', () => {
  const { runtime } = setup();
  const [major, minor] = runtime.get({ action: 'ping' }).data.version.split('.').map(Number);
  assert.ok(major > 0 || minor >= 18);
  assert.equal(typeof runtime.ctx.getActions_().check_balances, 'function');
  assert.equal(Object.prototype.hasOwnProperty.call(runtime.ctx.postActions_(), 'check_balances'), false);
});
