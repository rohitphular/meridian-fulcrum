// Factory reset (0.73), server side: the button's own checks, in their order;
// what goes and what stays; the mark for the local job; and that the same
// request sent twice, or a cut, does no harm. (jobs/tests/integration/
// test_factory_reset.py has the database's half.)
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const WORDS = 'CLEAR ALL LEDGER DATA', PIN = '9135', MARK = 'LEDGER_FACTORY_RESET';
const ID = '6f1c1a52-0d5e-4d0c-9d3b-2f5a4c1e7a10', OTHER = '6f1c1a52-0d5e-4d0c-9d3b-2f5a4c1e7a11';

function book() {
  const clock = { now: Date.parse('2026-12-21T12:00:00Z') };
  const runtime = gasRuntime({ clock, properties: { LEDGER_JOB_SECRET: 'stand-in-job-secret-0123456789abcdef', MERIDIAN_FULCRUM_PIN: PIN } });
  const post = body => { clock.now += 1000; return runtime.post(body); };
  const ok = answer => { assert.equal(answer.ok, true, JSON.stringify(answer)); return answer.data; };
  ok(post({ action: 'seed_lookups' }));
  const bank = ok(post({ action: 'create_account', name: 'Northern Current', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-08-01', opening_balance: '500' })).id;
  const spend = { action: 'create_transaction', subcategory_key: 'groceries', from_account_id: bank, from_amount: '12.50', occurred_at: '2026-12-05T10:00', payee_name: 'Corner Shop', beneficiaries: ['rohit'] };
  ok(post(spend));
  const rows = name => (runtime.sheets.find(sheet => sheet.name === name)?.rows.length ?? 1) - 1;
  const press = (fields = {}) => post({ action: 'factory_reset', confirm: WORDS, reset_id: ID, pin: PIN, ip: '203.0.113.9', ...fields });
  return { runtime, post, ok, spend, rows, press, get: params => runtime.get(params), mark: () => runtime.props.store?.[MARK] ?? runtime.props.store?.get?.(MARK) };
}

test('the button clears the sheet, keeps the settings, seeds the lists and leaves the mark', () => {
  const b = book();
  b.ok(b.post({ action: 'update_setting', key: 'display_currency', value: 'INR' }));
  assert.equal(b.ok(b.press()).already_done, false);
  for (const name of ['transactions', 'transaction_beneficiaries', 'accounts', 'payees']) assert.equal(b.rows(name), 0, name);
  assert.ok(b.rows('categories') > 0 && b.rows('beneficiaries') > 0 && b.rows('settings') > 0);
  assert.deepEqual(b.ok(b.get({ action: 'check_reset' })), { id: ID, state: 'cleared' });
  assert.match(b.ok(b.get({ action: 'view_settings' })).reset.state_text, /database will be cleared at the next sync/);
});

test('wrong words, a wrong PIN, no id or no session clear nothing', () => {
  const b = book();
  for (const [fields, error] of [[{ confirm: 'clear all ledger data' }, 'reset_not_confirmed'], [{ confirm: undefined }, 'reset_not_confirmed'], [{ pin: '0000' }, 'reset_pin_wrong'], [{ pin: undefined }, 'reset_pin_wrong'],
    [{ reset_id: '' }, 'request_id_invalid'], [{ token: 'nobody' }, 'auth']]) {
    const answer = b.press(fields);
    assert.deepEqual([answer.ok, answer.error], [false, error]);
    assert.ok(answer.message.length > 10);
    assert.deepEqual([b.rows('transactions'), b.rows('accounts'), b.mark()], [1, 1, undefined], error);
  }
});

test('a wrong PIN counts as a failed sign-in, and a locked address is refused before the PIN is looked at', () => {
  const b = book();
  let last;
  for (let i = 0; i < 12; i++) { last = b.press({ pin: '0000' }); if (last.error !== 'reset_pin_wrong') break; }
  assert.ok(['locked', 'too_many_attempts'].includes(last.error), last.error);
  assert.equal(b.press().ok, false, 'the right PIN does not help now');
  assert.equal(b.rows('transactions'), 1);
});

test('the same request sent again is answered as done, and what was entered since stays', () => {
  const b = book();
  b.ok(b.press());
  b.ok(b.post({ action: 'create_account', name: 'New one', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-12-01', opening_balance: '1' }));
  assert.equal(b.ok(b.press({ pin: '' })).already_done, true);
  assert.equal(b.rows('accounts'), 1);
});

test('a transaction that waited on another device is refused: its account is gone, and no payee is made for it', () => {
  const b = book();
  b.ok(b.press());
  assert.equal(b.post(b.spend).ok, false);
  assert.deepEqual([b.rows('transactions'), b.rows('payees')], [0, 0]);
});

test('the box says what goes with its counts, and holds no PIN or answer of its own', () => {
  const b = book();
  const ask = b.ok(b.get({ action: 'view_reset' }));
  assert.deepEqual(Array.from(ask.goes).slice(0, 3), ['1 transaction', '1 account', '1 payee']);
  assert.equal(ask.phrase, WORDS);
  assert.ok(ask.notes.join(' ').includes('since the last sync is in no backup'));
});

test('only the local job may take the mark away, and only for the reset it names', () => {
  const b = book();
  b.ok(b.press());
  assert.equal(b.post({ action: 'finish_reset', reset_id: ID }).ok, false, 'without the job\u2019s secret');
  const done = id => b.ok(b.post({ action: 'finish_reset', reset_id: id, job_secret: 'stand-in-job-secret-0123456789abcdef' })).finished;
  assert.deepEqual([done(OTHER), done(ID), done(ID)], [false, true, false]);
  assert.deepEqual(b.ok(b.get({ action: 'check_reset' })), { id: '', state: '' });
});

test('the PIN is never logged', () => {
  const b = book();
  b.press({ pin: '7770001' }); b.press();
  const said = JSON.stringify(b.runtime.logs ?? []);
  assert.equal(said.includes('7770001') || said.includes(PIN), false);
});
