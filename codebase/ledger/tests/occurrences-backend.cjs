// Version 0.42, server side: one expected occurrence and the transaction that
// paid it. A transaction that is already in the book (typed, or imported from
// a statement) stands for the occurrence it matches, so Confirm is not offered
// to save it a second time; one that only might be it is pointed at; an
// occurrence can be skipped and expected again; and "Needs attention" says
// exactly what Recurring shows. Everything here is invented.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { API, gasRuntime } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');   // a Monday; London is on GMT
const MONTH = '2026-12';

const saved = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
const objects = (runtime, name) => {
  const sheet = runtime.sheets.find(entry => entry.name === name);
  if (sheet === undefined) return [];
  const [headers, ...rows] = sheet.rows;
  return rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]])));
};

// A bank account, a savings pot and a credit card; rent on the 1st from
// December unless a test says otherwise.
function world() {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock });
  const post = body => { clock.now += 1000; return runtime.post(body); };
  saved(post({ action: 'seed_lookups' }));
  const account = fields => saved(post({ action: 'create_account', institution: '', subtype_key: 'savings', currency_code: 'GBP', ownership_percent: '100',
    tracking_from: '2026-07-24', opening_balance: '0', ...fields })).id;
  const ids = {
    bank: account({ name: 'Monzo', subtype_key: 'current', opening_balance: '5000' }),
    pot: account({ name: 'Pot', opening_balance: '500' }),
    card: account({ name: 'Barclaycard', subtype_key: 'credit-card', opening_balance: '-900' }),
  };
  const recurring = fields => saved(post({ action: 'create_recurring', name: 'Rent', amount: '1000', subcategory_key: 'rent', from_account_id: ids.bank, frequency: 'monthly',
    day_of_month: '1', start_on: '2026-12-01', ...fields })).id;
  const add = fields => saved(post({ action: 'create_transaction', subcategory_key: 'rent', from_account_id: ids.bank, from_amount: '1000', occurred_at: '2026-12-01T09:00', ...fields }));
  const remove = made => { const now = objects(runtime, 'transactions').find(row => row.id === made.id); return saved(post({ action: 'delete_transaction', id: made.id, expected_updated_at: runtime.ctx.isoText_(now.updated_at) })); };
  const view = (month = MONTH) => saved(runtime.get({ action: 'view_recurring', month }));
  const row = (id, month = MONTH) => view(month).rows.find(entry => entry.id === id);
  const figures = (month = MONTH) => Object.fromEntries(view(month).figures.map(figure => [figure.key, figure.amount]));
  const attention = () => saved(runtime.get({ action: 'view_attention' }));
  const snapshot = () => JSON.stringify(runtime.sheets.map(sheet => [sheet.name, sheet.rows]));
  // Refused with this code and a sentence of its own, and nothing written.
  const refused = (body, code) => {
    const before = snapshot();
    const response = post(body);
    assert.deepEqual([response.ok, response.error], [false, code], JSON.stringify(response));
    assert.ok(response.message.length > 0 && !response.message.includes('_'), response.message);
    assert.equal(snapshot(), before, code);
    return response;
  };
  return { runtime, clock, post, ids, recurring, add, remove, view, row, figures, attention, refused };
}

// ── B01: a transaction that is already there ──────────────────────────────────

test('a transaction with the same category, account and amount within three days of the day stands for the occurrence: recorded, no Confirm, and said in the server\u2019s words', () => {
  const w = world();
  const id = w.recurring();
  let row = w.row(id);
  assert.deepEqual([row.status, row.badge, row.small_text, row.confirm !== null, row.transaction_id, row.note], ['due', null, 'expected', true, '', '']);
  // Typed or imported the ordinary way: it carries no recurring_id.
  const paid = w.add({ occurred_at: '2026-12-03T10:00' });
  assert.equal(objects(w.runtime, 'transactions')[0].recurring_id, '');
  row = w.row(id);
  assert.deepEqual([row.status, row.badge, row.confirm, row.transaction_id, row.acts], ['done', { label: 'recorded', tone: 'positive' }, null, paid.id, [{ key: 'unlink', label: 'Unlink', icon: 'x' }]]);   // its way out, since 0.43
  assert.equal(row.small_text, 'actual \u00a31,000.00');
  assert.equal(row.note, 'Recorded on 3 Dec 2026 without Confirm: a transaction on the same account for the same amount. If that was something else, press Unlink.');
  // Nothing was written to make it so: the transaction still carries no id.
  assert.equal(objects(w.runtime, 'transactions')[0].recurring_id, '');
  // Deleted, it is due again.
  w.remove(paid);
  assert.deepEqual([w.row(id).status, w.row(id).confirm !== null], ['due', true]);
});

test('the rule is exact: another amount, account or category, or a day more than three away, is not the occurrence', () => {
  const w = world();
  const id = w.recurring({ day_of_month: '10' });
  const not = fields => { const made = w.add({ occurred_at: '2026-12-10T09:00', ...fields }); const status = w.row(id).status; w.remove(made); return status; };
  assert.equal(not({ from_amount: '1000.01' }), 'due');
  assert.equal(not({ from_account_id: w.ids.pot }), 'due');
  assert.equal(not({ subcategory_key: 'groceries' }), 'due');
  assert.equal(not({ occurred_at: '2026-12-06T23:59' }), 'due');    // four days before
  assert.equal(not({ occurred_at: '2026-12-14T00:00' }), 'due');    // four days after
  assert.equal(not({ occurred_at: '2026-12-07T00:00' }), 'done');   // three before
  assert.equal(not({ occurred_at: '2026-12-13T23:59' }), 'done');   // three after
  // A transfer has to match both of its accounts.
  const move = w.recurring({ name: 'To the pot', subcategory_key: 'move-money', to_account_id: w.ids.pot, amount: '50', day_of_month: '10' });
  const sent = fields => saved(w.post({ action: 'create_transaction', subcategory_key: 'move-money', from_account_id: w.ids.bank, to_account_id: w.ids.pot, from_amount: '50', to_amount: '50', occurred_at: '2026-12-10T09:00', ...fields }));
  const isa = saved(w.post({ action: 'create_account', name: 'ISA', institution: '', subtype_key: 'savings', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0' })).id;
  const wrong = sent({ to_account_id: isa });
  assert.equal(w.row(move).status, 'due');
  w.remove(wrong);
  sent({});
  assert.equal(w.row(move).badge.label, 'recorded');
});

test('one transaction stands for one occurrence: two payments for two weeks, and one payment never covers two', () => {
  const w = world();
  // Every Friday from 1 December: the 4th, 11th and 18th have passed.
  const id = w.recurring({ name: 'Cleaner', amount: '40', frequency: 'weekly', day_of_week: '5', subcategory_key: 'groceries' });
  const states = () => w.view().rows.filter(row => row.id === id).map(row => [row.date, row.status]);
  assert.deepEqual(states().slice(0, 3), [['2026-12-04', 'due'], ['2026-12-11', 'due'], ['2026-12-18', 'due']]);
  // Paid on the Monday between two Fridays: it is three days from each, and stands for the earlier one alone.
  w.add({ subcategory_key: 'groceries', from_amount: '40', occurred_at: '2026-12-07T10:00' });
  assert.deepEqual(states().slice(0, 3), [['2026-12-04', 'done'], ['2026-12-11', 'due'], ['2026-12-18', 'due']]);
  w.add({ subcategory_key: 'groceries', from_amount: '40', occurred_at: '2026-12-11T10:00' });
  assert.deepEqual(states().slice(0, 3), [['2026-12-04', 'done'], ['2026-12-11', 'done'], ['2026-12-18', 'due']]);
  // Two items for the same thing on the same day: one payment is one of them, never both.
  const other = world();
  const a = other.recurring({ name: 'Rent A' }), b = other.recurring({ name: 'Rent B' });
  other.add({});
  assert.deepEqual([other.row(a).status, other.row(b).status].sort(), ['done', 'due']);
});

test('a recorded occurrence cannot be confirmed again: saving a second transaction for it is refused, and the amount is locked as it is after a confirmation', () => {
  const w = world();
  const id = w.recurring();
  w.add({ occurred_at: '2026-12-02T10:00' });
  const again = w.refused({ action: 'create_transaction', subcategory_key: 'rent', from_account_id: w.ids.bank, from_amount: '1000', occurred_at: '2026-12-05T09:00', recurring_id: id }, 'recurring_already_confirmed');
  assert.match(again.message, /^Rent is already recorded for that month: the transaction of 2 Dec 2026 matches it\./);
  assert.equal(objects(w.runtime, 'transactions').length, 1);
  // The amount it was matched on cannot be changed underneath it.
  const item = w.view().all.items.find(entry => entry.id === id);
  assert.equal(item.amount_locked, true);
  assert.equal(item.locked_reason, 'It has been confirmed by a transaction recorded for it, so the amount stays. For a new amount, stop this one and add another.');
  w.refused({ action: 'update_recurring', id, expected_updated_at: item.updated_at, name: 'Rent', subcategory_key: 'rent', from_account_id: w.ids.bank, amount: '1100',
    frequency: 'monthly', day_of_month: '1', start_on: '2026-12-01' }, 'recurring_amount_locked');
});

test('a transaction that only might be it: Confirm is still offered, with the server\u2019s sentence and "It is this one" for the form', () => {
  const w = world();
  const id = w.recurring();
  // The rent went up this month: same category and account, another amount, in the same month.
  const paid = w.add({ from_amount: '1025', occurred_at: '2026-12-09T10:00' });
  const row = w.row(id);
  assert.deepEqual([row.status, row.confirm !== null], ['due', true]);
  assert.equal(row.note, 'A transaction of \u00a31,025.00 on 9 Dec 2026 may already be this one. Confirm shows it.');
  assert.deepEqual(row.confirm.prefill.possible, { transaction_id: paid.id, label: 'It is this one',
    text: 'A transaction of \u00a31,025.00 on Wed 9 Dec 2026 is already recorded for Rent on the same account. If that was Rent, do not save a second one: press \u201cIt is this one\u201d.' });
  assert.equal(row.confirm.prefill.date, '2026-12-01');
  // A transaction in another month, or one that already confirms something, is never pointed at.
  const other = world();
  const rent = other.recurring({ start_on: '2026-11-01' });
  other.add({ from_amount: '1025', occurred_at: '2026-11-09T10:00' });
  assert.equal(other.row(rent).confirm.prefill.possible, null);
});

test('link_recurring ties the transaction that is there to the occurrence: it gains the id, nothing new is saved, and the occurrence is confirmed', () => {
  const w = world();
  const id = w.recurring();
  const paid = w.add({ from_amount: '1025', occurred_at: '2026-12-09T10:00' });
  const version = w.runtime.ctx.dataVersion_();
  const data = saved(w.post({ action: 'link_recurring', id, date: '2026-12-01', transaction_id: paid.id }));
  assert.equal(data.message, 'Rent is confirmed for 1 Dec 2026 by the transaction of 9 Dec 2026. Nothing new was saved.');
  assert.ok(w.runtime.ctx.dataVersion_() > version);
  const rows = objects(w.runtime, 'transactions');
  assert.deepEqual([rows.length, rows[0].recurring_id, rows[0].from_amount], [1, id, 1025]);
  const row = w.row(id);
  assert.deepEqual([row.status, row.badge, row.small_text, row.confirm], ['done', { label: 'done', tone: 'positive' }, 'actual \u00a31,025.00', null]);
  assert.deepEqual(w.attention().items.map(item => item.kind), ['rise'], 'dearer than the 1,000 expected, and nothing is due (0.86)');
});

test('link_recurring refuses what it cannot tie: an unknown transaction or day, one from another month, one that confirms something already', () => {
  const w = world();
  const id = w.recurring({ start_on: '2026-11-01' });
  const november = w.add({ from_amount: '990', occurred_at: '2026-11-03T10:00' });
  const december = w.add({ from_amount: '1025', occurred_at: '2026-12-09T10:00' });
  const link = fields => ({ action: 'link_recurring', id, date: '2026-12-01', transaction_id: december.id, ...fields });
  w.refused(link({ transaction_id: 'no-such-id' }), 'transaction_not_found');
  w.refused(link({ id: 'no-such-id' }), 'recurring_not_found');
  w.refused(link({ date: '2026-12-02' }), 'recurring_occurrence_invalid');
  w.refused(link({ date: 'yesterday' }), 'recurring_occurrence_invalid');
  w.refused(link({ transaction_id: november.id }), 'recurring_link_period');
  w.refused(link({ transaction_id: w.add({ subcategory_key: 'groceries', from_amount: '9', occurred_at: '2026-12-10T10:00' }).id }), 'recurring_subcategory_mismatch');
  saved(w.post(link({ date: '2026-11-01', transaction_id: november.id })));
  w.refused(link({ date: '2026-11-01', transaction_id: november.id }), 'recurring_link_taken');
  // Skipped: it has to be expected again first.
  saved(w.post({ action: 'skip_recurring', id, date: '2026-12-01' }));
  w.refused(link({}), 'recurring_already_skipped');
  assert.equal(w.runtime.anon.post(link({})).error, 'auth');
  assert.equal(w.runtime.get(link({})).error, 'unknown_action');
});

// ── B01: Skip ─────────────────────────────────────────────────────────────────

test('skip_recurring leaves one occurrence out: its row says skipped, nothing asks for it, and Expect again brings it back', () => {
  const w = world();
  const id = w.recurring({ start_on: '2026-11-01' });
  assert.deepEqual(w.row(id).acts, [{ key: 'skip', label: 'Skip', icon: 'skip' }]);
  const version = w.runtime.ctx.dataVersion_();
  const data = saved(w.post({ action: 'skip_recurring', id, date: '2026-12-01' }));
  assert.equal(data.message, 'Skipped Rent for 1 Dec 2026. It is left out of what December 2026 expects.');
  assert.deepEqual([data.undo.label, typeof data.undo.seconds], ['Undo', 'number']);
  assert.ok(w.runtime.ctx.dataVersion_() > version);
  assert.equal(objects(w.runtime, 'transactions').length, 0);
  let row = w.row(id);
  assert.deepEqual([row.status, row.badge, row.small_text, row.confirm, row.acts], ['skipped', { label: 'skipped', tone: 'neutral' }, 'not expected', null, [{ key: 'unskip', label: 'Unskip', icon: 'undo' }]]);
  assert.equal(row.note, 'Skipped: it is not expected this time and is left out of the figures above.');
  // Only that one: November's is still due.
  assert.equal(w.row(id, '2026-11').status, 'due');
  // A second skip of the same day, and a day it never falls on, are refused.
  w.refused({ action: 'skip_recurring', id, date: '2026-12-01' }, 'recurring_already_skipped');
  w.refused({ action: 'skip_recurring', id, date: '2026-12-15' }, 'recurring_occurrence_invalid');
  w.refused({ action: 'skip_recurring', id: 'nope', date: '2026-12-01' }, 'recurring_not_found');
  w.refused({ action: 'unskip_recurring', id, date: '2026-11-01' }, 'recurring_not_skipped');
  // Expected again.
  const back = saved(w.post({ action: 'unskip_recurring', id, date: '2026-12-01' }));
  assert.equal(back.message, 'Rent is expected again for 1 Dec 2026.');
  row = w.row(id);
  assert.deepEqual([row.status, row.confirm !== null], ['due', true]);
  // Two skips are kept side by side and taken away one at a time.
  saved(w.post({ action: 'skip_recurring', id, date: '2026-12-01' }));
  saved(w.post({ action: 'skip_recurring', id, date: '2026-11-01' }));
  assert.deepEqual([w.row(id).status, w.row(id, '2026-11').status], ['skipped', 'skipped']);
  saved(w.post({ action: 'unskip_recurring', id, date: '2026-12-01' }));
  assert.deepEqual([w.row(id).status, w.row(id, '2026-11').status], ['due', 'skipped']);
});

test('an occurrence that is confirmed or recorded cannot be skipped, and a skipped one cannot be confirmed until it is expected again', () => {
  const w = world();
  const id = w.recurring();
  const paid = w.add({});
  w.refused({ action: 'skip_recurring', id, date: '2026-12-01' }, 'recurring_occurrence_done');
  w.remove(paid);
  w.add({ recurring_id: id });
  w.refused({ action: 'skip_recurring', id, date: '2026-12-01' }, 'recurring_occurrence_done');
  for (const action of ['skip_recurring', 'unskip_recurring']) {
    assert.equal(w.runtime.anon.post({ action, id, date: '2026-12-01' }).error, 'auth');
    assert.equal(w.runtime.get({ action, id, date: '2026-12-01' }).error, 'unknown_action');
  }
});

test('a skipped occurrence is left out of Expected income, Commitments and Left after commitments, and the page says how many were', () => {
  const w = world();
  const rent = w.recurring();
  const pay = w.recurring({ name: 'Pay', subcategory_key: 'monthly-pay', from_account_id: '', to_account_id: w.ids.bank, amount: '2500', day_of_month: '24' });
  assert.deepEqual(w.figures(), { income: '2500.00', commitments: '1000.00', left: '1500.00' });
  assert.equal(w.view().sub, '2 expected \u00b7 1 to confirm');   // one line of facts (0.46)
  saved(w.post({ action: 'skip_recurring', id: rent, date: '2026-12-01' }));
  assert.deepEqual(w.figures(), { income: '2500.00', commitments: '0.00', left: '2500.00' });
  assert.equal(w.view().sub, '1 expected \u00b7 1 skipped');
  assert.ok(w.view().how.lines.includes('1 skipped in December 2026 is left out of the figures.'));   // the sentence is behind the disclosure
  saved(w.post({ action: 'skip_recurring', id: pay, date: '2026-12-24' }));
  assert.deepEqual(w.figures(), { income: '0.00', commitments: '0.00', left: '0.00' });
  assert.equal(w.view().sub, '0 expected \u00b7 2 skipped');
  assert.ok(w.view().how.lines.includes('2 skipped in December 2026 are left out of the figures.'));
  // Another month is untouched.
  assert.deepEqual(w.figures('2027-01'), { income: '2500.00', commitments: '1000.00', left: '1500.00' });
  assert.equal(w.view('2027-01').sub, '2 expected');
});

test('a skip is a row of its own: taken back it is deleted, skipped again there is a new one, and editing the item keeps it', () => {
  const w = world();
  const id = w.recurring();
  const skips = () => objects(w.runtime, 'recurring_skips').map(row => [row.recurring_id, w.runtime.ctx.dayText_(row.skipped_on), row.deleted_at === '']);
  saved(w.post({ action: 'skip_recurring', id, date: '2026-12-01' }));
  assert.deepEqual(skips(), [[id, '2026-12-01', true]]);
  saved(w.post({ action: 'unskip_recurring', id, date: '2026-12-01' }));
  assert.deepEqual([skips(), w.row(id).status], [[[id, '2026-12-01', false]], 'due']);
  saved(w.post({ action: 'skip_recurring', id, date: '2026-12-01' }));
  assert.deepEqual(skips(), [[id, '2026-12-01', false], [id, '2026-12-01', true]]);
  const item = w.view().all.items.find(entry => entry.id === id);
  saved(w.post({ action: 'update_recurring', id, expected_updated_at: item.updated_at, name: 'Rent, flat', subcategory_key: 'rent', from_account_id: w.ids.bank, amount: '1000',
    frequency: 'monthly', day_of_month: '1', start_on: '2026-12-01' }));
  assert.deepEqual([w.row(id).name, w.row(id).status], ['Rent, flat', 'skipped']);
});

test('a tab from before 1.11 loses its two packed columns with the next change, and keeps one that still holds something', () => {
  for (const filled of [false, true]) {
    const w = world();
    const id = w.recurring();
    const sheet = w.runtime.sheets.find(entry => entry.name === 'recurring_transactions');
    const at = sheet.rows[0].indexOf('recorded_on');
    sheet.rows.forEach((row, n) => row.splice(at, 0, n === 0 ? 'skipped_on' : filled ? '2026-12-01' : '', n === 0 ? 'not_matched' : ''));
    w.runtime.ctx.bumpDataVersion_();
    const before = objects(w.runtime, 'recurring_transactions')[0];
    saved(w.post({ action: 'update_recurring', id, expected_updated_at: w.runtime.ctx.isoText_(before.updated_at), name: 'Rent, flat', subcategory_key: 'rent', from_account_id: w.ids.bank,
      amount: '1000', frequency: 'monthly', day_of_month: '1', start_on: '2026-12-01', project_id: '' }));
    assert.deepEqual(['skipped_on', 'not_matched'].map(name => sheet.rows[0].includes(name)), [filled, false]);
    const { skipped_on, not_matched, name, updated_at, ...rest } = before;
    const after = objects(w.runtime, 'recurring_transactions')[0];
    for (const column of Object.keys(rest)) assert.deepEqual(after[column], rest[column], column);
    assert.equal(after.name, 'Rent, flat');
  }
});

// ── B02: what needs attention ─────────────────────────────────────────────────

test('Needs attention lists only what Recurring still offers Confirm on: a recorded or skipped occurrence is not in it', () => {
  const w = world();
  const id = w.recurring({ day_of_month: '19' });
  assert.deepEqual(w.attention().items.map(item => item.text), ['Rent \u00a31,000 was due 2 days ago and is not confirmed.']);
  // It was paid and imported: nothing is waiting.
  const paid = w.add({ occurred_at: '2026-12-19T08:00' });
  assert.deepEqual([w.attention().count, w.attention().groups], [0, []]);
  w.remove(paid);
  assert.equal(w.attention().count, 1);
  // Skipped: not news either, and back when it is expected again.
  saved(w.post({ action: 'skip_recurring', id, date: '2026-12-19' }));
  assert.equal(w.attention().count, 0);
  saved(w.post({ action: 'unskip_recurring', id, date: '2026-12-19' }));
  assert.equal(w.attention().count, 1);
  // What is due in the coming week follows the same rule: paid two days early, it is not listed.
  const soon = w.recurring({ name: 'Gym', amount: '30', day_of_month: '23', subcategory_key: 'groceries' });
  assert.equal(w.attention().items.some(item => item.text === 'Gym \u00a330 is due in 2 days.'), true);
  w.add({ subcategory_key: 'groceries', from_amount: '30', occurred_at: '2026-12-21T09:00' });
  assert.equal(w.attention().items.some(item => item.text.startsWith('Gym')), false);
  assert.equal(w.row(soon).badge.label, 'recorded');
});

test('one item for one recurring transaction, and its sentence says how many are waiting: the count is the number of things, not of days', () => {
  const w = world();
  // Monthly from September: October, November and December are within reach (September is history), none confirmed.
  const id = w.recurring({ day_of_month: '5', start_on: '2026-10-01' });
  let data = w.attention();
  assert.deepEqual([data.count, data.count_text], [1, '1 thing needs attention']);
  assert.deepEqual(data.items.map(item => [item.kind, item.waiting, item.text]), [['overdue', 2, 'Rent \u00a31,000 is not confirmed 2 times: it was last due 16 days ago, and first 46 days ago.']]);
  // It leads to the latest of them.
  assert.deepEqual([data.items[0].month, data.items[0].open], ['2026-12', id + ':2026-12-05']);
  // One confirmed: one left, in the plain sentence.
  w.add({ occurred_at: '2026-12-05T09:00', recurring_id: id });
  data = w.attention();
  assert.deepEqual(data.items.map(item => [item.waiting, item.text]), [[1, 'Rent \u00a31,000 was due 46 days ago and is not confirmed.']]);
  // Every item on the list is a row Recurring shows as due, with Confirm.
  for (const item of data.items) {
    const row = saved(w.runtime.get({ action: 'view_recurring', month: item.month })).rows.find(entry => entry.key === item.open);
    assert.deepEqual([row.status, row.confirm !== null], ['due', true], item.text);
  }
});

test('a recurring transaction that was stopped expects nothing after its last day, and one that is switched off expects nothing at all', () => {
  const w = world();
  const id = w.recurring({ name: 'Gym', amount: '30', day_of_month: '23', subcategory_key: 'groceries' });
  assert.deepEqual(w.attention().items.map(item => item.text), ['Gym \u00a330 is due in 2 days.']);
  const item = w.view().all.items.find(entry => entry.id === id);
  saved(w.post({ action: 'stop_recurring', id, expected_updated_at: item.updated_at }));
  assert.equal(w.attention().count, 0);
  assert.equal(w.view().rows.some(row => row.id === id), false);
  // Switched off in the sheet: nothing, however overdue.
  const off = w.recurring({ day_of_month: '5' });
  assert.equal(w.attention().count, 1);
  const sheet = w.runtime.sheets.find(entry => entry.name === 'recurring_transactions');
  const at = sheet.rows.findIndex(row => row[sheet.rows[0].indexOf('id')] === off);
  sheet.rows[at][sheet.rows[0].indexOf('is_active')] = false;
  w.runtime.ctx.bumpDataVersion_();
  assert.equal(w.attention().count, 0);
});

test('the list is called Alerts in the drawer and on its screen alike, and says what it holds', () => {
  const w = world();
  w.recurring({ day_of_month: '19' });
  const data = w.attention();
  assert.deepEqual([data.title, data.summary, data.open_label], ['Alerts', '1 overdue', 'Open Alerts']);
});

// ── The rules live in the server's files ──────────────────────────────────────

test('the router knows the three new actions and every new refusal has a sentence; nothing about an amount is logged', () => {
  const w = world();
  const id = w.recurring();
  for (const code of ['recurring_occurrence_invalid', 'recurring_occurrence_done', 'recurring_already_skipped', 'recurring_not_skipped', 'recurring_link_taken', 'recurring_link_period']) {
    const sentence = w.runtime.ctx.errorMessage_(code);
    assert.ok(sentence.length > 20 && !sentence.includes('_') && sentence !== w.runtime.ctx.errorMessage_('no_such_code_at_all'), code);
  }
  const paid = w.add({ from_amount: '1025', occurred_at: '2026-12-09T10:00' });
  saved(w.post({ action: 'link_recurring', id, date: '2026-12-01', transaction_id: paid.id }));
  assert.equal(w.runtime.logs.some(line => /1025|1,025/.test(line.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ''))), false);
  // The recurring files still write no transaction: tying one is the transactions file's work.
  for (const file of ['recurring-core.gs', 'recurring-view.gs']) assert.equal(/transactionsSheet_\(|createTransaction_\(/.test(fs.readFileSync(path.join(API, file), 'utf8')), false, file);
  assert.ok(fs.readFileSync(path.join(API, 'transactions-core.gs'), 'utf8').includes('function linkRecurring_(body)'));
});
