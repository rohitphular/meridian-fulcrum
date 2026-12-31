// Version 0.32, server side: an account is reconciled against its statement.
// view_reconcile sets the form up, preview_reconcile compares and writes
// nothing, save_reconciliation records it and only when the two are equal.
// The Accounts row then says so, and says when it has stopped being true.
// Everything here is invented.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { API, gasRuntime } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');   // a Monday; London is on GMT
const ID = '3f2b8c1e-5a47-4d0b-9c6e-0123456789ab';
const OTHER = '9a1b2c3d-4e5f-4a6b-8c7d-ba9876543210';
const SECRET = 'stand-in-job-secret-0123456789abcdef';

const saved = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
const objects = (runtime, name) => {
  const sheet = runtime.sheets.find(entry => entry.name === name);
  if (sheet === undefined) return [];
  const [headers, ...rows] = sheet.rows;
  return rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]])));
};
const snapshot = runtime => JSON.stringify(runtime.sheets.map(sheet => [sheet.name, sheet.rows]));
const mark = runtime => ({ sheets: snapshot(runtime), version: runtime.ctx.dataVersion_(), writes: JSON.stringify(runtime.sheets.map(sheet => sheet.writes)) });
// Refused with this code and a sentence; no tab, no cell and no data version changed.
function refused(runtime, response, before, code) {
  assert.equal(response.ok, false, JSON.stringify(response).slice(0, 300));
  assert.equal(response.error, code, response.message);
  assert.ok(response.message.length > 0 && !/[a-z]_[a-z]/.test(response.message), response.message);
  assert.equal(snapshot(runtime), before.sheets);
  assert.equal(runtime.ctx.dataVersion_(), before.version);
  return response;
}

// A current account, a credit card, a rupee account, an investment and a
// closed account. On the current account:
//   opening 1,000.00 · 5 Oct −50.00 · 31 Oct 23:30 +2,000.00 · 1 Nov 00:10 −100.00
//   15 Nov −200.00 to the card · 30 Nov −12.40 · 10 Dec −37.60
function world() {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock, properties: { LEDGER_JOB_SECRET: SECRET } });
  const post = body => { clock.now += 1000; return runtime.post(body); };
  saved(post({ action: 'seed_lookups' }));
  const account = fields => saved(post({ action: 'create_account', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100',
    tracking_from: '2026-07-24', opening_balance: '0', ...fields })).id;
  const ids = {
    bank: account({ name: 'Monzo', opening_balance: '1000' }),
    card: account({ name: 'Barclaycard', subtype_key: 'credit-card', opening_balance: '-400' }),
    rupees: account({ name: 'HDFC', currency_code: 'INR', opening_balance: '50000' }),
    fund: account({ name: 'ISA', subtype_key: 'stocks-shares', opening_balance: '100' }),
    old: account({ name: 'Old Pot', subtype_key: 'savings' }),
  };
  saved(post({ action: 'close_account', id: ids.old, updated_at: objects(runtime, 'accounts').find(row => row.id === ids.old).updated_at }));
  const add = fields => saved(post({ action: 'create_transaction', ...fields }));
  const tx = {
    shop: add({ subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '50', occurred_at: '2026-10-05T12:00', payee_name: 'Tesco', description: 'weekly shop' }),
    pay: add({ subcategory_key: 'monthly-pay', to_account_id: ids.bank, to_amount: '2000', occurred_at: '2026-10-31T23:30', payee_name: 'Acme Works' }),
    midnight: add({ subcategory_key: 'eating-out', from_account_id: ids.bank, from_amount: '100', occurred_at: '2026-11-01T00:10', description: 'late supper' }),
    card: add({ subcategory_key: 'debt-repayment', from_account_id: ids.bank, from_amount: '200', to_account_id: ids.card, to_amount: '200', occurred_at: '2026-11-15T10:00' }),
    odd: add({ subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '12.40', occurred_at: '2026-11-30T18:00', payee_name: 'Corner Shop' }),
    december: add({ subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '37.60', occurred_at: '2026-12-10T12:00', payee_name: 'Tesco' }),
    dosa: add({ subcategory_key: 'eating-out', from_account_id: ids.rupees, from_amount: '1100', occurred_at: '2026-11-02T20:00' }),
  };
  const preview = (fields = {}) => post({ action: 'preview_reconcile', account_id: ids.bank, statement_date: '2026-11-30', statement_balance: '2637.60', ...fields });
  const save = (fields = {}) => post({ action: 'save_reconciliation', account_id: ids.bank, statement_date: '2026-11-30', statement_balance: '2637.60', ...fields });
  const rows = () => objects(runtime, 'reconciliations').filter(row => row.id !== '');
  const shown = id => saved(runtime.get({ action: 'view_accounts' })).groups.flatMap(group => group.accounts).find(row => row.id === id);
  const edit = (made, fields) => {
    const now = objects(runtime, 'transactions').find(row => row.id === made.id);
    return saved(post({ action: 'update_transaction', id: made.id, expected_updated_at: runtime.ctx.isoText_(now.updated_at), subcategory_key: now.subcategory_key,
      from_account_id: now.from_account_id, from_amount: String(now.from_amount), to_account_id: now.to_account_id, to_amount: String(now.to_amount),
      occurred_at: runtime.ctx.wallTimeText_(now.occurred_at).slice(0, 16), description: now.description, ...fields }));
  };
  const remove = made => { const now = objects(runtime, 'transactions').find(row => row.id === made.id); return saved(post({ action: 'delete_transaction', id: made.id, expected_updated_at: runtime.ctx.isoText_(now.updated_at) })); };
  return { runtime, clock, post, ids, tx, add, preview, save, rows, shown, edit, remove };
}

// The balance of an account at the end of a day, worked out here from the
// cells of the sheet and nothing of the app's: where it opened, plus what
// arrived, minus what left, for every row not deleted and dated on or before the day.
function balanceAt(runtime, id, day) {
  const account = objects(runtime, 'accounts').find(row => row.id === id);
  let pence = Math.round(Number(account.opening_balance) * 100);
  for (const row of objects(runtime, 'transactions')) {
    if (row.deleted_at !== '' && row.deleted_at !== undefined && String(row.deleted_at) !== '') continue;
    const on = (row.occurred_at instanceof Date ? row.occurred_at.toISOString() : String(row.occurred_at)).slice(0, 10);
    if (on > day) continue;
    if (row.to_account_id === id) pence += Math.round(Number(row.to_amount) * 100);
    if (row.from_account_id === id) pence -= Math.round(Number(row.from_amount) * 100);
  }
  return (pence / 100).toFixed(2);
}

test('Ledger\u2019s balance at the end of a date is the opening balance and every transaction up to and including that day, for any day and either side of midnight', () => {
  const w = world();
  const expected = { '2026-07-24': '1000.00', '2026-10-04': '1000.00', '2026-10-05': '950.00', '2026-10-30': '950.00', '2026-10-31': '2950.00', '2026-11-01': '2850.00',
    '2026-11-15': '2650.00', '2026-11-29': '2650.00', '2026-11-30': '2637.60', '2026-12-09': '2637.60', '2026-12-10': '2600.00', '2026-12-21': '2600.00' };
  for (const [day, balance] of Object.entries(expected)) {
    const data = saved(w.preview({ statement_date: day, statement_balance: '0' }));
    assert.equal(data.ledger_balance, balance, day);
    assert.equal(data.ledger_balance, balanceAt(w.runtime, w.ids.bank, day), day);
  }
  // The other side of a transfer, on a debt, and an account in another currency.
  for (const [id, day] of [[w.ids.card, '2026-11-14'], [w.ids.card, '2026-11-15'], [w.ids.rupees, '2026-11-01'], [w.ids.rupees, '2026-11-02']]) {
    assert.equal(saved(w.preview({ account_id: id, statement_date: day, statement_balance: '0' })).ledger_balance, balanceAt(w.runtime, id, day), id + ' ' + day);
  }
  assert.equal(saved(w.preview({ account_id: w.ids.card, statement_date: '2026-11-15', statement_balance: '0' })).ledger_balance, '-200.00');
  // Today's is the balance the Accounts screen shows.
  assert.equal(w.shown(w.ids.bank).balance, saved(w.preview({ statement_date: '2026-12-21', statement_balance: '0' })).ledger_balance);
});

test('the comparison says matches, higher or lower in a sentence, with the three figures and what to do about a difference', () => {
  const w = world();
  const same = saved(w.preview());
  assert.deepEqual([same.matches, same.can_save, same.tone, same.difference, same.hint], [true, true, 'ok', '0.00', '']);
  assert.equal(same.status_text, 'Ledger matches the statement: \u00a32,637.60 on 30 Nov 2026.');
  assert.deepEqual(same.facts, [{ label: 'Ledger on 30 Nov 2026', text: '\u00a32,637.60', tone: '' }, { label: 'Statement', text: '\u00a32,637.60', tone: '' }, { label: 'Difference', text: '\u00a30.00', tone: '' }]);
  assert.deepEqual([same.links, same.save_label, same.replace], [[], 'Record as reconciled', null]);

  const higher = saved(w.preview({ statement_balance: '2625.20' }));
  assert.deepEqual([higher.matches, higher.can_save, higher.tone, higher.difference], [false, false, 'warn', '12.40']);
  assert.equal(higher.status_text, 'Ledger is \u00a312.40 higher than the statement on 30 Nov 2026.');
  assert.deepEqual(higher.facts[2], { label: 'Difference', text: '+\u00a312.40', tone: 'warn' });
  assert.match(higher.hint, /a transaction missing from Ledger, one entered twice, or a wrong amount/);
  // No balancing adjustment is offered: only the ways to correct the transactions.
  assert.deepEqual(higher.links, [{ label: 'New transaction', icon: 'plus', section: 'add' }, { label: 'Import statement', icon: 'upload', section: 'import' }]);
  assert.equal(/adjust/i.test(JSON.stringify(higher)), false);

  const lower = saved(w.preview({ statement_balance: '2,650.00' }));
  assert.deepEqual([lower.matches, lower.can_save, lower.difference], [false, false, '-12.40']);
  assert.equal(lower.status_text, 'Ledger is \u00a312.40 lower than the statement on 30 Nov 2026.');
  assert.deepEqual(lower.facts[2], { label: 'Difference', text: '\u2212\u00a312.40', tone: 'warn' });

  // A debt is a negative number; typed without the minus, the server says so.
  const debt = saved(w.preview({ account_id: w.ids.card, statement_balance: '200' }));
  assert.equal(debt.status_text, 'Ledger is \u00a3400.00 lower than the statement on 30 Nov 2026.');
  assert.match(debt.hint, /A debt is held as a negative number here/);
  const owed = saved(w.preview({ account_id: w.ids.card, statement_balance: '-200' }));
  assert.deepEqual([owed.matches, owed.status_text], [true, 'Ledger matches the statement: \u2212\u00a3200.00 on 30 Nov 2026.']);
  assert.equal(/A debt is held/.test(saved(w.preview({ statement_balance: '1' })).hint), false);
});

test('the list to compare: the account\u2019s transactions up to the statement date, oldest first, each with the balance after it', () => {
  const w = world();
  const data = saved(w.preview());
  assert.deepEqual(data.start, { label: 'Opening balance on 24 Jul 2026', balance_text: '\u00a31,000.00' });
  assert.deepEqual(data.rows.map(row => [row.date, row.title, row.amount_text, row.balance_text, row.tone]), [
    ['2026-10-05', 'Tesco', '\u2212\u00a350.00', '\u00a3950.00', ''],
    ['2026-10-31', 'Acme Works', '+\u00a32,000.00', '\u00a32,950.00', 'pos'],
    ['2026-11-01', 'late supper', '\u2212\u00a3100.00', '\u00a32,850.00', ''],
    ['2026-11-15', 'Debt repayment', '\u2212\u00a3200.00', '\u00a32,650.00', ''],
    ['2026-11-30', 'Corner Shop', '\u2212\u00a312.40', '\u00a32,637.60', ''],
  ]);
  assert.equal(data.rows[0].line, '5 Oct \u00b7 Groceries \u00b7 weekly shop');
  assert.deepEqual(data.end, { label: 'Ledger on 30 Nov 2026', balance_text: '\u00a32,637.60' });
  assert.deepEqual([data.count, data.truncated_text, data.list_title], [5, '', 'Transactions to compare']);
  // The last row's balance is Ledger's balance: the list adds up.
  assert.equal(data.rows[data.rows.length - 1].balance_text, data.end.balance_text);
  // The card sees the transfer arrive.
  assert.deepEqual(saved(w.preview({ account_id: w.ids.card, statement_balance: '-200' })).rows.map(row => [row.amount_text, row.balance_text]), [['+\u00a3200.00', '\u2212\u00a3200.00']]);
  // A deleted transaction is not in it.
  w.remove(w.tx.odd);
  assert.equal(saved(w.preview()).rows.some(row => row.title === 'Corner Shop'), false);
  // Nothing in the period is a sentence.
  const none = saved(w.preview({ statement_date: '2026-08-31', statement_balance: '1000' }));
  assert.deepEqual([none.rows, none.empty_text, none.matches], [[], 'No transactions on this account in that period.', true]);
});

test('after a reconciliation the list starts the day after it, from the balance on that day', () => {
  const w = world();
  saved(w.save({ statement_date: '2026-10-31', statement_balance: '2950' }));
  const data = saved(w.preview());
  assert.deepEqual(data.start, { label: 'Balance on 31 Oct 2026, the last reconciliation before this one', balance_text: '\u00a32,950.00' });
  assert.deepEqual(data.rows.map(row => row.date), ['2026-11-01', '2026-11-15', '2026-11-30']);
  assert.equal(data.previous_text, 'Last reconciled to 31 Oct 2026 at \u00a32,950.00.');
  assert.equal(data.rows[2].balance_text, '\u00a32,637.60');
});

test('preview_reconcile writes nothing: no tab, no cell, no data version; it is a signed-in POST that is not one of the actions that change data', () => {
  const w = world();
  saved(w.runtime.get({ action: 'view_accounts' }));
  const before = mark(w.runtime);
  assert.equal(w.runtime.sheets.some(sheet => sheet.name === 'reconciliations'), false);
  saved(w.preview());
  saved(w.preview({ statement_balance: '1' }));
  saved(w.runtime.get({ action: 'view_reconcile', account_id: w.ids.bank }));
  saved(w.runtime.get({ action: 'view_accounts' }));
  assert.deepEqual(mark(w.runtime), before);
  assert.equal(w.runtime.sheets.some(sheet => sheet.name === 'reconciliations'), false);
  assert.deepEqual(Object.keys(w.runtime.ctx.postReads_()), ['preview_import', 'preview_import_file', 'preview_reconcile', 'preview_bulk', 'preview_payoff']);
  assert.equal('preview_reconcile' in w.runtime.ctx.postActions_(), false);
  assert.equal(typeof w.runtime.ctx.postActions_().save_reconciliation, 'function');
  assert.equal(typeof w.runtime.ctx.getActions_().view_reconcile, 'function');
  // Nobody compares, records or opens the form without a session.
  const out = gasRuntime({ clock: { now: NOON }, signedIn: false });
  for (const action of ['preview_reconcile', 'save_reconciliation']) assert.equal(out.post({ action, account_id: w.ids.bank, statement_date: '2026-11-30', statement_balance: '1' }).ok, false);
  assert.equal(out.get({ action: 'view_reconcile', account_id: w.ids.bank }).ok, false);
  assert.equal(out.sheets.some(sheet => sheet.name === 'reconciliations'), false);
});

test('every refusal has its own code and sentence, from the comparison and from the save alike, and writes nothing', () => {
  const w = world();
  saved(w.post({ action: 'write_checkpoints', job_secret: SECRET, checkpoint_on: '2026-09-01',
    checkpoints: Object.values(w.ids).map(id => ({ account_id: id, balance: balanceAt(w.runtime, id, '2026-08-31') })) }));
  const late = saved(w.post({ action: 'create_account', name: 'New', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-11-10', opening_balance: '5' })).id;
  const cases = [
    [{ account_id: '' }, 'account_not_found', /./],
    [{ account_id: OTHER }, 'account_not_found', /./],
    [{ account_id: w.ids.old }, 'account_closed', /^Old Pot is closed, so it can no longer be reconciled\.$/],
    [{ account_id: w.ids.fund }, 'reconcile_account_valued', /^ISA is known by its valuations, not by a statement balance\./],
    [{ statement_date: '' }, 'reconcile_date_invalid', /^Enter the date the statement closes on\.$/],
    [{ statement_date: '30/11/2026' }, 'reconcile_date_invalid', /./],
    [{ statement_date: '2026-11-31' }, 'reconcile_date_invalid', /./],
    [{ statement_date: '1026-11-30' }, 'date_out_of_range', /./],
    [{ statement_date: '2026-12-22' }, 'reconcile_date_future', /^A statement cannot close in the future\. Enter a date up to today\.$/],
    [{ account_id: late, statement_date: '2026-11-09' }, 'reconcile_before_tracking', /^New is tracked from 10 Nov 2026\. Enter a statement date on or after that day, or move Tracking from back on Accounts\.$/],
    [{ statement_date: '2026-08-31' }, 'reconcile_frozen', /^History before 1 Sep 2026 is frozen: it has left the sheet, so a statement that closes before then cannot be compared\. Enter a date on or after 1 Sep 2026\.$/],
    [{ statement_balance: '' }, 'reconcile_balance_invalid', /^Enter the closing balance the statement shows\.$/],
    [{ statement_balance: '   ' }, 'reconcile_balance_invalid', /./],
    [{ statement_balance: 'about 2600' }, 'reconcile_balance_invalid', /^Enter a number like 12\.50/],
    [{ statement_balance: '2.637,60' }, 'reconcile_balance_invalid', /^Enter a number like 12\.50/],
    [{ statement_balance: '2637.605' }, 'amount_decimals', /./],
    [{ statement_balance: '1000000000000' }, 'amount_too_large', /./],
  ];
  const before = mark(w.runtime);
  for (const [fields, code, sentence] of cases) {
    for (const send of [w.preview, w.save]) {
      const response = refused(w.runtime, send(fields), before, code);
      assert.match(response.message, sentence, JSON.stringify(fields));
    }
  }
  // The first day that is not frozen, and the account's first tracked day, are taken.
  assert.equal(saved(w.preview({ statement_date: '2026-09-01', statement_balance: '1000' })).matches, true);
  assert.equal(saved(w.preview({ account_id: late, statement_date: '2026-11-10', statement_balance: '5' })).matches, true);
  // A save's id must be one the app makes.
  refused(w.runtime, w.save({ request_id: 'again' }), before, 'request_id_invalid');
  // Every code the feature can answer with has a sentence of its own in the router.
  for (const code of ['reconcile_account_valued', 'reconcile_date_invalid', 'reconcile_date_future', 'reconcile_before_tracking', 'reconcile_frozen', 'reconcile_balance_invalid',
    'reconcile_before_previous', 'reconcile_not_matching']) {
    const sentence = w.runtime.ctx.errorMessage_(code);
    assert.ok(sentence.length > 20 && !/[a-z]_[a-z]/.test(sentence) && sentence !== w.runtime.ctx.errorMessage_('no_such_code_at_all'), code);
  }
});

test('a save records the reconciliation only when Ledger equals the statement, working it out again itself', () => {
  const w = world();
  const before = mark(w.runtime);
  // Whatever the screen believed: the server compares again and refuses, in a sentence.
  const off = refused(w.runtime, w.save({ statement_balance: '2625.20' }), before, 'reconcile_not_matching');
  assert.equal(off.message, 'Ledger is \u00a312.40 higher than the statement on 30 Nov 2026. Nothing was recorded: correct the transactions, then compare again.');
  assert.equal(w.rows().length, 0);

  const data = saved(w.save({ request_id: ID }));
  assert.equal(data.message, 'Monzo is reconciled to 30 Nov 2026 at \u00a32,637.60.');
  assert.deepEqual([data.account_id, data.statement_date, data.already_saved], [w.ids.bank, '2026-11-30', undefined]);
  const [row] = w.rows();
  assert.deepEqual([row.id, row.account_id, row.statement_date, row.statement_balance, row.currency_code, row.request_id, row.deleted_at],
    [data.id, w.ids.bank, '2026-11-30', 2637.6, 'GBP', ID, '']);
  assert.ok(row.created_at !== '' && w.runtime.ctx.isoText_(row.created_at) === w.runtime.ctx.isoText_(row.updated_at));
  assert.deepEqual(Array.from(w.runtime.sheets.find(sheet => sheet.name === 'reconciliations').rows[0]),
    ['account_id', 'statement_date', 'statement_balance', 'currency_code', 'request_id', 'id', 'created_at', 'updated_at', 'deleted_at']);
  assert.ok(w.runtime.ctx.dataVersion_() !== before.version);

  // It matched when it was compared, and a transaction changed before it was recorded: refused.
  const v = world();
  assert.equal(saved(v.preview()).can_save, true);
  v.edit(v.tx.odd, { from_amount: '20' });
  const stale = v.save({ request_id: ID });
  assert.deepEqual([stale.ok, stale.error], [false, 'reconcile_not_matching']);
  assert.equal(stale.message, 'Ledger is \u00a37.60 lower than the statement on 30 Nov 2026. Nothing was recorded: correct the transactions, then compare again.');
  assert.equal(v.rows().length, 0);
});

test('the same save sent twice is one row: the second is answered with what the first recorded', () => {
  const w = world();
  const first = saved(w.save({ request_id: ID }));
  const after = mark(w.runtime);
  const again = saved(w.save({ request_id: ID }));
  assert.deepEqual([again.id, again.already_saved, again.statement_date], [first.id, true, '2026-11-30']);
  assert.equal(again.message, 'Already recorded: Monzo is reconciled to 30 Nov 2026 at \u00a32,637.60.');
  assert.equal(snapshot(w.runtime), after.sheets);
  assert.equal(w.rows().length, 1);
  // Even when Ledger has moved on since: the first answer is the answer.
  w.edit(w.tx.odd, { from_amount: '20' });
  const cells = snapshot(w.runtime);
  assert.equal(saved(w.save({ request_id: ID.toUpperCase() })).already_saved, true);
  assert.equal(snapshot(w.runtime), cells);
  // Another id is another save, held to every check.
  assert.equal(w.save({ request_id: OTHER }).error, 'reconcile_not_matching');
});

test('reconciliations are in order: a later one is a new row, the same date corrects the latest, an earlier one needs the server\u2019s offer to replace', () => {
  const w = world();
  const october = saved(w.save({ statement_date: '2026-10-31', statement_balance: '2950' }));
  const november = saved(w.save());
  assert.deepEqual(w.rows().map(row => [row.id, row.statement_date]), [[october.id, '2026-10-31'], [november.id, '2026-11-30']]);

  // The same date again, after a correction: the latest row is corrected in place.
  w.edit(w.tx.odd, { from_amount: '20' });
  const corrected = saved(w.save({ statement_balance: '2630' }));
  assert.equal(corrected.id, november.id);
  const latest = w.rows().find(row => row.id === november.id);
  assert.deepEqual([w.rows().length, latest.statement_balance], [2, 2630]);
  assert.ok(w.runtime.ctx.isoText_(latest.updated_at) > w.runtime.ctx.isoText_(latest.created_at));

  // Earlier than the latest: the comparison offers to replace it, and the save is refused until that is chosen.
  const offer = saved(w.preview({ statement_date: '2026-11-15', statement_balance: '2650' }));
  assert.deepEqual([offer.matches, offer.replace.label], [true, 'Replace the reconciliation to 30 Nov 2026']);
  assert.ok(offer.replace.hint.length > 0);
  const before = mark(w.runtime);
  const unchosen = refused(w.runtime, w.save({ statement_date: '2026-11-15', statement_balance: '2650' }), before, 'reconcile_before_previous');
  assert.match(unchosen.message, /^Monzo is already reconciled to 30 Nov 2026, which is later\. Tick \u201cReplace the reconciliation to 30 Nov 2026\u201d/);
  for (const replace of ['true', 1, 'yes', null]) refused(w.runtime, w.save({ statement_date: '2026-11-15', statement_balance: '2650', replace }), before, 'reconcile_before_previous');
  const replaced = saved(w.save({ statement_date: '2026-11-15', statement_balance: '2650', replace: true }));
  assert.equal(replaced.id, november.id);
  assert.deepEqual(w.rows().map(row => [row.id, row.statement_date, row.statement_balance]), [[october.id, '2026-10-31', 2950], [november.id, '2026-11-15', 2650]]);
  assert.equal(w.shown(w.ids.bank).reconcile.text, 'Reconciled to 15 Nov 2026');

  // Only the latest can be replaced: on or before the one before it is refused, chosen or not, by both actions.
  const held = mark(w.runtime);
  for (const day of ['2026-10-31', '2026-10-05']) {
    for (const send of [w.preview, w.save]) {
      const response = refused(w.runtime, send({ statement_date: day, statement_balance: '950', replace: true }), held, 'reconcile_before_previous');
      assert.equal(response.message, 'Monzo is already reconciled to 31 Oct 2026 and to 15 Nov 2026. Only the latest can be replaced: enter a date after 31 Oct 2026.');
    }
  }
  // Another account's reconciliations are its own: nothing of the bank's orders the card's.
  assert.equal(saved(w.save({ account_id: w.ids.card, statement_date: '2026-10-31', statement_balance: '-400' })).statement_date, '2026-10-31');
});

test('the Accounts row says Reconciled to the date; a transaction on or before it that is changed, deleted or added makes it say how far out it is', () => {
  const w = world();
  assert.equal(w.shown(w.ids.bank).reconcile, null);
  saved(w.save());
  assert.deepEqual(w.shown(w.ids.bank).reconcile, { tone: '', text: 'Reconciled to 30 Nov 2026' });
  assert.equal(w.shown(w.ids.card).reconcile, null);

  // After the statement date nothing it covers has changed.
  w.add({ subcategory_key: 'groceries', from_account_id: w.ids.bank, from_amount: '5', occurred_at: '2026-12-15T12:00' });
  w.edit(w.tx.december, { from_amount: '40' });
  assert.deepEqual(w.shown(w.ids.bank).reconcile, { tone: '', text: 'Reconciled to 30 Nov 2026' });

  // An edit on the day itself. Nothing is blocked: it is saved, and the row says so.
  w.edit(w.tx.odd, { from_amount: '24.80' });
  assert.deepEqual(w.shown(w.ids.bank).reconcile, { tone: 'warn', text: 'No longer matches its 30 Nov statement: \u00a312.40 out' });
  // The form for that account says it too.
  assert.deepEqual(saved(w.runtime.get({ action: 'view_reconcile', account_id: w.ids.bank })).notes[1], { tone: 'warn', text: 'No longer matches its 30 Nov statement: \u00a312.40 out.' });
  w.edit(w.tx.odd, { from_amount: '12.40' });
  assert.equal(w.shown(w.ids.bank).reconcile.tone, '');

  // A deletion, then a new transaction dated before it.
  w.remove(w.tx.shop);
  assert.equal(w.shown(w.ids.bank).reconcile.text, 'No longer matches its 30 Nov statement: \u00a350.00 out');
  const back = w.add({ subcategory_key: 'groceries', from_account_id: w.ids.bank, from_amount: '50', occurred_at: '2026-11-30T23:59' });
  assert.equal(w.shown(w.ids.bank).reconcile.text, 'Reconciled to 30 Nov 2026');
  w.add({ subcategory_key: 'monthly-pay', to_account_id: w.ids.bank, to_amount: '1000.01', occurred_at: '2026-08-01T09:00' });
  assert.equal(w.shown(w.ids.bank).reconcile.text, 'No longer matches its 30 Nov statement: \u00a31,000.01 out');
  assert.ok(back.id.length > 0);
  // Reconciling again to the same date, with the statement as it now reads, puts it right.
  saved(w.save({ statement_balance: '3637.61' }));
  assert.deepEqual(w.shown(w.ids.bank).reconcile, { tone: '', text: 'Reconciled to 30 Nov 2026' });
  // Moving the opening balance moves every balance after it.
  const account = objects(w.runtime, 'accounts').find(row => row.id === w.ids.card);
  saved(w.save({ account_id: w.ids.card, statement_balance: '-200' }));
  assert.equal(w.shown(w.ids.card).reconcile.text, 'Reconciled to 30 Nov 2026');
  assert.ok(account.updated_at !== '');
});

test('Reconcile is offered on open bank, cash and debt accounts only: never on a valued account, never on a closed one', () => {
  const w = world();
  const view = saved(w.runtime.get({ action: 'view_accounts' }));
  assert.deepEqual(view.actions.find(action => action.key === 'reconcile'), { key: 'reconcile', label: 'Reconcile', icon: 'scales', section: 'reconcile' });
  const rows = Object.fromEntries(view.groups.flatMap(group => group.accounts).map(row => [row.id, row]));
  assert.deepEqual([rows[w.ids.bank].actions, rows[w.ids.card].actions, rows[w.ids.rupees].actions, rows[w.ids.fund].actions],
    [['edit', 'reconcile', 'transactions'], ['edit', 'reconcile', 'transactions'], ['edit', 'reconcile', 'transactions'], ['edit', 'valuation', 'transactions']]);
  assert.equal(rows[w.ids.fund].reconcile, null);
  // A closed account has no row to act from, and the server refuses it whoever asks.
  assert.equal(rows[w.ids.old], undefined);
  for (const [id, code] of [[w.ids.fund, 'reconcile_account_valued'], [w.ids.old, 'account_closed'], [OTHER, 'account_not_found']]) {
    assert.equal(w.runtime.get({ action: 'view_reconcile', account_id: id }).error, code);
    assert.equal(w.preview({ account_id: id }).error, code);
    assert.equal(w.save({ account_id: id }).error, code);
  }
  assert.equal(w.rows().length, 0);
  // An account that was reconciled and is then closed is reconciled no more.
  const spare = saved(w.post({ action: 'create_account', name: 'Spare', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0' })).id;
  saved(w.save({ account_id: spare, statement_balance: '0' }));
  saved(w.post({ action: 'close_account', id: spare, updated_at: objects(w.runtime, 'accounts').find(row => row.id === spare).updated_at }));
  assert.equal(w.save({ account_id: spare, statement_date: '2026-12-01', statement_balance: '0' }).error, 'account_closed');
  assert.equal(w.rows().length, 1);
});

test('an account is reconciled in its own currency: nothing is converted, with or without exchange rates', () => {
  const w = world();
  const data = saved(w.preview({ account_id: w.ids.rupees, statement_balance: '48,900.00' }));
  assert.deepEqual([data.matches, data.ledger_balance, data.account.currency_code], [true, '48900.00', 'INR']);
  assert.match(data.status_text, /^Ledger matches the statement: \u20b948,900\.00 on 30 Nov 2026\.$/);
  const made = saved(w.save({ account_id: w.ids.rupees, statement_balance: '48900' }));
  const row = w.rows().find(entry => entry.id === made.id);
  assert.deepEqual([row.currency_code, row.statement_balance], ['INR', 48900]);
  // The display currency plays no part.
  saved(w.post({ action: 'update_setting', key: 'display_currency', value: 'INR' }));
  assert.equal(saved(w.preview()).status_text, 'Ledger matches the statement: \u00a32,637.60 on 30 Nov 2026.');
});

test('the form is the server\u2019s: its words, the date it starts on, the days it takes, and the sign a debt is entered with', () => {
  const w = world();
  const data = saved(w.runtime.get({ action: 'view_reconcile', account_id: w.ids.bank }));
  assert.deepEqual([data.title, data.account, data.check_label, data.again_label], ['Reconcile', { id: w.ids.bank, name: 'Monzo', currency_code: 'GBP' }, 'Compare', 'Reconcile another date']);
  assert.match(data.intro, /^Check that Monzo in Ledger agrees with the statement/);
  // The last month that has ended; from the account's first tracked day to today.
  assert.deepEqual(data.date, { label: 'Statement closing date', value: '2026-11-30', earliest_on: '2026-07-24', latest_on: '2026-12-21' });
  assert.deepEqual(data.balance, { label: 'Closing balance (GBP)', hint: 'The balance the statement ends on, in GBP.' });
  assert.deepEqual([data.notes, data.back], [[{ tone: '', text: 'Not reconciled yet.' }], { label: 'Back to Accounts', section: 'accounts' }]);
  const debt = saved(w.runtime.get({ action: 'view_reconcile', account_id: w.ids.card }));
  assert.equal(debt.balance.hint, 'The balance the statement ends on, in GBP. For a debt, enter what you owed as a negative number: \u22121510.');
  assert.equal(saved(w.runtime.get({ action: 'view_reconcile', account_id: w.ids.rupees })).balance.label, 'Closing balance (INR)');
  // Once the last month is reconciled, the next statement to check is today's.
  saved(w.save());
  const next = saved(w.runtime.get({ action: 'view_reconcile', account_id: w.ids.bank }));
  assert.deepEqual([next.date.value, next.notes], ['2026-12-21', [{ tone: '', text: 'Last reconciled to 30 Nov 2026 at \u00a32,637.60.' }]]);
  // An account tracked from this month cannot have last month's statement.
  const late = saved(w.post({ action: 'create_account', name: 'New', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-12-05', opening_balance: '5' })).id;
  assert.deepEqual(saved(w.runtime.get({ action: 'view_reconcile', account_id: late })).date, { label: 'Statement closing date', value: '2026-12-21', earliest_on: '2026-12-05', latest_on: '2026-12-21' });
  // A name with a $ in it is only a name.
  const odd = saved(w.post({ action: 'create_account', name: 'Cash $& $1', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '5' })).id;
  assert.match(saved(w.runtime.get({ action: 'view_reconcile', account_id: odd })).intro, /^Check that Cash \$& \$1 in Ledger/);
});

test('after a sync has moved history out: balances start from the checkpoint, and a reconciliation in frozen history stays as it was recorded', () => {
  const w = world();
  // Reconciled in September, before any sync.
  const early = w.add({ subcategory_key: 'groceries', from_account_id: w.ids.bank, from_amount: '25', occurred_at: '2026-08-20T12:00' });
  saved(w.save({ statement_date: '2026-08-31', statement_balance: '975' }));
  assert.equal(w.shown(w.ids.bank).reconcile.text, 'Reconciled to 31 Aug 2026');
  // The sync: checkpoints at 1 September, and August leaves the sheet.
  saved(w.post({ action: 'write_checkpoints', job_secret: SECRET, checkpoint_on: '2026-09-01',
    checkpoints: Object.values(w.ids).map(id => ({ account_id: id, balance: balanceAt(w.runtime, id, '2026-08-31') })) }));
  const sheet = w.runtime.sheets.find(entry => entry.name === 'transactions');
  const idAt = sheet.rows[0].indexOf('id');
  sheet.rows.splice(sheet.rows.findIndex(row => row[idAt] === early.id), 1);
  w.runtime.ctx.bumpDataVersion_();
  w.runtime.ctx.newExecution_();
  // What can no longer be worked out is not called a mismatch.
  assert.deepEqual(w.shown(w.ids.bank).reconcile, { tone: '', text: 'Reconciled to 31 Aug 2026' });
  // Later dates are worked out from the checkpoint, and agree with the whole history.
  const data = saved(w.preview());
  assert.deepEqual([data.ledger_balance, data.matches], ['2612.60', false]);
  assert.equal(saved(w.preview({ statement_balance: '2612.60' })).matches, true);
  assert.deepEqual(data.start, { label: 'Balance brought forward to 1 Sep 2026', balance_text: '\u00a3975.00' });
  assert.equal(data.rows[0].date, '2026-10-05');
  // A statement that closes in frozen history is refused; the next one is recorded as ever.
  assert.equal(w.save({ statement_date: '2026-08-31', statement_balance: '975' }).error, 'reconcile_frozen');
  saved(w.save({ statement_balance: '2612.60' }));
  assert.equal(w.shown(w.ids.bank).reconcile.text, 'Reconciled to 30 Nov 2026');
  assert.equal(w.rows().length, 2);
});

test('a long history is listed from its end, and the sentence says how much is shown', () => {
  const w = world();
  const sheet = w.runtime.sheets.find(entry => entry.name === 'transactions');
  const headers = sheet.rows[0], model = sheet.rows.find(row => row[headers.indexOf('id')] === w.tx.shop.id);
  for (let n = 0; n < 420; n++) {
    const row = model.slice();
    row[headers.indexOf('id')] = 'bulk-' + n;
    row[headers.indexOf('from_amount')] = 1;
    row[headers.indexOf('occurred_at')] = '2026-09-10T10:00:00';
    sheet.rows.push(row);
  }
  w.runtime.ctx.bumpDataVersion_();
  w.runtime.ctx.newExecution_();
  const data = saved(w.preview({ statement_balance: '2217.60' }));
  assert.deepEqual([data.matches, data.count, data.rows.length], [true, 425, 400]);
  assert.equal(data.truncated_text, 'Showing the last 400 of 425, the ones nearest 30 Nov 2026.');
  assert.equal(data.rows[data.rows.length - 1].balance_text, '\u00a32,217.60');
});

test('reset_data empties the tab; the log never holds a balance, a name or a date of a statement', () => {
  const w = world();
  w.runtime.logs.length = 0;
  saved(w.preview());
  saved(w.preview({ statement_balance: '2625.20' }));
  saved(w.save({ request_id: ID }));
  saved(w.save({ request_id: ID }));
  w.save({ statement_date: '2026-12-10', statement_balance: '1' });
  const lines = w.runtime.logs.filter(entry => /Reconcil/.test(entry));
  assert.ok(lines.length >= 5, lines.join('\n'));
  assert.equal(w.runtime.logs.some(entry => /2637|2625|2,637|12\.40|Monzo|\u00a3/.test(entry)), false, w.runtime.logs.join('\n'));
  // Going live: the tab is one of the data tabs a reset empties.
  w.runtime.props.store.set('LEDGER_RESET_ALLOWED', 'yes');
  assert.equal(w.rows().length, 1);
  const data = saved(w.post({ action: 'reset_data', confirm: 'CLEAR ALL LEDGER DATA' }));
  assert.equal(data.emptied.reconciliations, 1);
  assert.equal(w.runtime.sheets.find(sheet => sheet.name === 'reconciliations').rows.length, 1);
  // The schema is written once, and no rule about it lives in the page.
  const schema = fs.readFileSync(path.join(API, 'reconcile-schema.gs'), 'utf8');
  assert.match(schema, /const RECONCILIATION_COLUMNS = \['account_id', 'statement_date', 'statement_balance', 'currency_code', 'request_id'\];/);
  assert.match(fs.readFileSync(path.join(API, 'app-config.gs'), 'utf8'), /const RECONCILIATIONS_SHEET {5}= 'reconciliations';/);
});
