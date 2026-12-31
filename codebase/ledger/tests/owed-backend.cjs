// 0.85, server side: Owed to you. What someone has to pay back, partial
// paybacks, and that the books do not move. Every name and figure is invented.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const seedEmpty = require('./support/stand-in-seed-empty.cjs');

const plain = value => JSON.parse(JSON.stringify(value));

function world() {
  const clock = { now: Date.parse('2026-12-15T10:00:00Z') };
  const runtime = gasRuntime({ clock });
  seedEmpty(runtime);
  const post = (action, fields = {}) => { clock.now += 1000; return plain(runtime.post({ action, ...fields })); };
  const ok = (action, fields) => { const answer = post(action, fields); assert.equal(answer.ok, true, JSON.stringify(answer)); return answer.data; };
  const view = (params = {}) => { const answer = plain(runtime.get({ action: 'view_owed', ...params })); assert.equal(answer.ok, true, JSON.stringify(answer)); return answer.data; };
  const bank = ok('create_account', { name: 'Bank', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '1000' }).id;
  const owe = fields => ok('create_owed', { person: 'Mina', reason: 'Dinner', amount: '84', currency_code: 'GBP', owed_on: '2026-12-01', transaction_id: '', request_id: randomUUID(), ...fields }).id;
  const all = data => [...data.people.flatMap(one => one.items), ...data.settled];
  const item = id => all(view()).find(one => one.id === id);
  return { runtime, clock, post, ok, view, bank, owe, item };
}

test('people, what each owes and since when; partial paybacks; the last one settles it', () => {
  const w = world();
  assert.deepEqual([w.view().people, w.view().figures, w.view().sub], [[], [], '']);
  const dinner = w.owe(), cab = w.owe({ person: 'mina', reason: 'Cab', amount: '16', owed_on: '2026-12-10' });
  w.owe({ person: 'Arun', reason: '', amount: '30.50', owed_on: '2026-11-15' });
  const first = w.view();
  // Longest owed first; one person however the name was typed.
  assert.deepEqual(first.people.map(one => [one.name, one.total_text, one.items.map(i => i.title)]), [['Arun', '\u00a330.50', ['Since 15 Nov 2026']], ['Mina', '\u00a3100.00', ['Dinner', 'Cab']]]);
  assert.deepEqual(first.figures.map(f => [f.text, f.note]), [['\u00a3130.50', ''], ['30 days', 'Arun']]);
  assert.match(w.ok('repay_owed', { id: dinner, amount: '40', paid_on: '2026-12-05', request_id: randomUUID() }).message, /^Saved\. Mina still owes \u00a344\.00 of it\.$/);
  assert.deepEqual([w.item(dinner).amount_text, w.item(dinner).line, w.item(dinner).paid.map(p => [p.text, p.date_text])], ['\u00a344.00', '1 Dec 2026 \u00b7 \u00a340.00 of \u00a384.00 paid back', [['\u00a340.00', '5 Dec 2026']]]);
  const over = w.post('repay_owed', { id: dinner, amount: '44.01', paid_on: '2026-12-06', request_id: randomUUID() });
  assert.deepEqual([over.error, over.message], ['owed_too_much', 'Only \u00a344.00 is still owed. Enter that or less.']);
  assert.equal(w.ok('repay_owed', { id: dinner, amount: '44', paid_on: '2026-12-06', request_id: randomUUID() }).message, 'Mina has paid it all back.');
  const after = w.view();
  assert.deepEqual([after.settled.map(one => [one.title, one.line, one.amount_text]), after.people[1].total_text], [[['Mina', 'Dinner \u00b7 paid back 6 Dec 2026', '\u00a384.00']], '\u00a316.00']);
  assert.deepEqual(after.settled[0].actions.map(a => a.key), ['delete']);
  assert.ok(cab);
});

test('nothing in the books moves: Home, the accounts, the transactions and the forecast answer the same', () => {
  const w = world();
  w.ok('create_transaction', { subcategory_key: 'groceries', from_account_id: w.bank, from_amount: '84', occurred_at: '2026-12-01T19:00' });
  const books = () => JSON.stringify(['view_home', 'view_accounts', 'view_forecast', 'view_explore'].map(action => plain(w.runtime.get({ action, month: '2026-12' })).data));
  const before = books();
  const id = w.owe();
  w.ok('repay_owed', { id, amount: '10', paid_on: '2026-12-02', request_id: randomUUID() });
  assert.equal(books(), before);
});

test('from a payment: the amount, the day and the words are filled in; a second one starts from what is left; deleting the payment leaves what is owed', () => {
  const w = world();
  const tx = w.ok('create_transaction', { subcategory_key: 'groceries', from_account_id: w.bank, from_amount: '84', occurred_at: '2026-12-12T19:00', payee_name: 'Olive Grove' }).id;
  const list = plain(w.runtime.get({ action: 'view_transactions', month: '2026-12' })).data;
  assert.deepEqual(list.days.flatMap(d => d.rows)[0].actions.map(a => a.key), ['repeat', 'owed']);
  const start = w.view({ transaction_id: tx }).form.start;
  assert.deepEqual(start.values, { person: '', reason: 'Olive Grove', amount: '84.00', currency_code: 'GBP', owed_on: '2026-12-12', transaction_id: tx });
  assert.equal(start.note, 'From a payment of \u00a384.00 to Olive Grove on 12 Dec 2026.');
  const id = w.owe({ ...start.values, person: 'Mina', amount: '30' });
  const again = w.view({ transaction_id: tx }).form.start;
  assert.deepEqual([again.values.amount, again.note.endsWith('Owed on it already: \u00a330.00 by Mina.')], ['54.00', true]);
  assert.equal(w.item(id).source, start.note);
  const row = w.runtime.ctx.findTransaction_(tx);
  w.ok('delete_transaction', { id: tx, expected_updated_at: w.runtime.ctx.isoText_(row.updated_at) });
  assert.deepEqual([w.item(id).source, w.item(id).amount_text], ['', '\u00a330.00']);
  // It can still be changed, and it keeps the pointer.
  w.ok('update_owed', { id, expected_updated_at: w.item(id).updated_at, ...w.item(id).values, reason: 'Lunch' });
  assert.equal(w.item(id).title, 'Lunch');
  assert.equal(w.view({ transaction_id: tx }).form.start, null);
  assert.equal(w.view({ transaction_id: 'nope' }).form.start, null);
});

test('changing it: never under what came back, never another currency then; a stale copy is refused', () => {
  const w = world();
  const id = w.owe();
  w.ok('repay_owed', { id, amount: '40', paid_on: '2026-12-05', request_id: randomUUID() });
  const send = changes => w.post('update_owed', { id, expected_updated_at: w.item(id).updated_at, ...w.item(id).values, ...changes });
  assert.deepEqual([send({ amount: '39.99' }).error, send({ currency_code: 'INR' }).error, send({ amount: '40' }).ok], ['owed_amount_low', 'owed_currency_fixed', true]);
  assert.equal(w.view().settled.length, 1);
  assert.equal(w.post('update_owed', { id, expected_updated_at: '2026-01-01T00:00:00.000Z', ...w.item(id).values }).error, 'stale_write');
});

test('what is refused, in words; the same save sent twice is one row; signed out nothing answers', () => {
  const w = world();
  const good = { person: 'Mina', reason: '', amount: '5', currency_code: 'GBP', owed_on: '2026-12-01', transaction_id: '' };
  for (const [changes, error] of [[{ person: ' ' }, 'owed_person_required'], [{ person: 'x'.repeat(81) }, 'text_too_long'], [{ amount: '' }, 'amount_invalid'], [{ amount: '0' }, 'amount_invalid'], [{ amount: '-1' }, 'amount_invalid'], [{ amount: '1.234' }, 'amount_decimals'],
    [{ currency_code: 'XAU' }, 'account_currency_invalid'], [{ currency_code: '' }, 'account_currency_invalid'], [{ owed_on: '' }, 'owed_date_invalid'], [{ owed_on: '2026-12-16' }, 'owed_date_invalid'], [{ owed_on: '2026-02-30' }, 'owed_date_invalid'], [{ transaction_id: randomUUID() }, 'transaction_not_found']]) {
    const answer = w.post('create_owed', { ...good, ...changes, request_id: randomUUID() });
    assert.equal(answer.error, error, JSON.stringify(changes));
    assert.ok(answer.message.length > 5);
  }
  assert.equal(w.view().people.length, 0);
  const request_id = randomUUID();
  const one = w.ok('create_owed', { ...good, request_id }), two = w.ok('create_owed', { ...good, request_id });
  assert.deepEqual([two.id, two.already_saved, w.view().people[0].items.length], [one.id, true, 1]);
  const back = randomUUID();
  w.ok('repay_owed', { id: one.id, amount: '2', paid_on: '2026-12-02', request_id: back });
  assert.equal(w.ok('repay_owed', { id: one.id, amount: '2', paid_on: '2026-12-02', request_id: back }).already_saved, true);
  assert.equal(w.item(one.id).amount_text, '\u00a33.00');
  assert.equal(w.post('repay_owed', { id: 'nope', amount: '2', paid_on: '2026-12-02' }).error, 'owed_not_found');
  assert.equal(w.runtime.anon.post({ action: 'create_owed', ...good }).error, 'auth');
});

test('deleting what is owed hides its paybacks and Undo brings both; a payback deleted counts no more, and comes back only while there is room', () => {
  const w = world();
  const id = w.owe();
  const paid = w.ok('repay_owed', { id, amount: '80', paid_on: '2026-12-05', request_id: randomUUID() });
  w.ok('delete_owed', { id, expected_updated_at: w.item(id).updated_at });
  assert.deepEqual([w.view().people, w.view().settled], [[], []]);
  w.ok('restore_owed', { id });
  assert.equal(w.item(id).amount_text, '\u00a34.00');
  w.ok('delete_owed', { id: paid.id, expected_updated_at: w.item(id).paid[0].updated_at });
  assert.equal(w.item(id).amount_text, '\u00a384.00');
  w.ok('repay_owed', { id, amount: '10', paid_on: '2026-12-06', request_id: randomUUID() });
  assert.equal(w.post('restore_owed', { id: paid.id }).error, 'owed_too_much');
  assert.equal(w.post('restore_owed', { id }).error, 'owed_not_found');
});

test('amounts in two currencies are added in the main one at today\u2019s rate, and shown apart for the person', () => {
  const w = world();
  w.owe({ amount: '100' }); w.owe({ amount: '1150', currency_code: 'INR' });
  const data = w.view(), rupees = Math.round(w.runtime.ctx.convert_(1150, 'INR', 'GBP', '2026-12-15') * 100) / 100;
  assert.deepEqual([data.people[0].total_text, data.figures[0].text], ['\u00a3100.00 + \u20b91,150.00', '\u00a3' + (100 + rupees).toFixed(2)]);
});
