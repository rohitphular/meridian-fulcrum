// Version 0.34, server side: a change to many transactions at once, undoing a
// delete, and what a payee remembers. Every row of a selection is checked as
// update_transaction or delete_transaction checks one, before anything is
// written; one that fails refuses them all. A deleted transaction can be
// brought back while it could still be recorded.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');
const ID = '11111111-2222-4333-8444-555555555555';

function setup() {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  const post = body => { clock.now += 1000; return runtime.post(body); };
  const account = fields => saved(post({ action: 'create_account', name: 'Account', institution: '', subtype_key: 'current', currency_code: 'GBP',
    ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields })).id;
  const ids = {
    bank: account({ name: 'Example Bank', opening_balance: '1000' }), savings: account({ name: 'Marcus', subtype_key: 'savings' }),
    card: account({ name: 'Barclaycard', subtype_key: 'credit-card' }), shares: account({ name: 'Trading212', subtype_key: 'stocks-shares' }),
  };
  const tx = fields => saved(post({ action: 'create_transaction', occurred_at: '2026-12-20T18:30', ...fields }));
  const spend = (fields = {}) => tx({ subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '9.80', ...fields });
  const pay = (fields = {}) => tx({ subcategory_key: 'monthly-pay', to_account_id: ids.bank, to_amount: '3000', ...fields });
  const move = (key, from, to, amount = '50') => tx({ subcategory_key: key, from_account_id: from, from_amount: amount, to_account_id: to, to_amount: amount });
  saved(runtime.get({ action: 'view_transactions', month: '2026-12' }));   // every tab is there before a test starts counting
  return { runtime, clock, ids, post, tx, spend, pay, move };
}
const saved = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
const tab = (runtime, name) => runtime.sheets.find(sheet => sheet.name === name);
const objects = (runtime, name) => {
  const sheet = tab(runtime, name);
  if (sheet === undefined) return [];
  const [headers, ...rows] = sheet.rows;
  return rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]])));
};
const stored = (runtime, id) => objects(runtime, 'transactions').find(row => row.id === id);
const snapshot = runtime => JSON.stringify(runtime.sheets.map(sheet => [sheet.name, sheet.rows]));
const before = runtime => ({ sheets: snapshot(runtime), version: runtime.ctx.dataVersion_() });
// Refused with this code and a sentence; no cell and no data version changed.
function refused(runtime, response, was, code) {
  assert.equal(response.ok, false, JSON.stringify(response).slice(0, 300));
  assert.equal(response.error, code);
  assert.ok(response.message.length > 0 && !/[a-z]_[a-z]/.test(response.message), response.message);
  assert.equal(snapshot(runtime), was.sheets);
  assert.equal(runtime.ctx.dataVersion_(), was.version);
  return response;
}
const pick = (...made) => made.map(data => ({ id: data.id, expected_updated_at: data.transaction.updated_at }));
const listed = (runtime, fields = {}) => saved(runtime.get({ action: 'view_transactions', month: '2026-12', ...fields })).days.flatMap(day => day.rows);
const balance = (runtime, id) => runtime.ctx.balanceOf_(objects(runtime, 'accounts').find(row => row.id === id));

test('the list offers Select and Recently deleted, says what a selection can do, and a row offers Repeat where the form can take it', () => {
  const { runtime, ids, post, spend, move } = setup();
  let view = saved(runtime.get({ action: 'view_transactions', month: '2026-12' }));
  assert.deepEqual(view.actions.map(action => action.key), ['new', 'import', 'export', 'deleted']);   // nothing to tick yet; New transaction leads since 0.39
  const a = spend({ payee_name: 'Tesco' });
  const b = move('move-money', ids.bank, ids.savings);
  view = saved(runtime.get({ action: 'view_transactions', month: '2026-12' }));
  assert.deepEqual(view.actions.slice(3), [{ key: 'select', label: 'Select', icon: 'check', mode: 'select' }, { key: 'deleted', label: 'Recently deleted', icon: 'trash', view: 'deleted' }]);
  assert.equal(view.bulk.limit, 200);
  assert.deepEqual(view.bulk.actions.map(action => [action.key, action.label]), [['category', 'Change category'], ['payee', 'Change payee'], ['delete', 'Delete']]);
  for (const key of ['limit_text', 'count_text', 'hint', 'tick_label', 'all_label', 'clear_label', 'done_label']) assert.ok(view.bulk[key].length > 0, key);
  assert.ok(view.bulk.count_text.includes('{count}') && view.bulk.tick_label.includes('{title}'));
  for (const row of view.days.flatMap(day => day.rows)) assert.deepEqual(row.actions, [{ key: 'repeat', label: 'Repeat', icon: 'repeat' }], row.title);
  // A row on a closed account can be neither ticked nor repeated; one whose category was retired cannot be repeated.
  saved(post({ action: 'update_transaction', id: b.id, expected_updated_at: b.transaction.updated_at, subcategory_key: 'move-money', occurred_at: '2026-12-20T18:30',
    from_account_id: ids.bank, from_amount: '0.01', to_account_id: ids.savings, to_amount: '0.01' }));
  const back = saved(post({ action: 'create_transaction', occurred_at: '2026-12-20T19:00', subcategory_key: 'move-money', from_account_id: ids.savings, from_amount: '0.01', to_account_id: ids.bank, to_amount: '0.01' }));
  saved(post({ action: 'close_account', id: ids.savings, updated_at: objects(runtime, 'accounts').find(row => row.id === ids.savings).updated_at }));
  const rows = listed(runtime);
  for (const id of [b.id, back.id]) {
    const row = rows.find(entry => entry.id === id);
    assert.match(row.locked_text, /Marcus is closed/);
    assert.deepEqual(row.actions, []);
  }
  const categories = tab(runtime, 'categories');
  const active = categories.rows[0].indexOf('is_active'), key = categories.rows[0].indexOf('subcategory_key');
  categories.rows.find(row => row[key] === 'groceries')[active] = false;
  runtime.ctx.bumpDataVersion_();
  assert.deepEqual(listed(runtime).find(row => row.id === a.id).actions, []);
});

test('a category for many: every row is written in one write per column, its people and everything else untouched', () => {
  const { runtime, post, spend } = setup();
  const a = spend({ payee_name: 'Tesco', description: '=1+1', beneficiaries: [{ beneficiary_key: 'rohit', share_percent: '60' }, { beneficiary_key: 'reena', share_percent: '40' }] });
  const b = spend({ from_amount: '20', description: 'second' });
  const other = spend({ from_amount: '30', description: 'left alone' });
  const was = { a: stored(runtime, a.id), b: stored(runtime, b.id), other: JSON.stringify(stored(runtime, other.id)) };
  const sheet = tab(runtime, 'transactions'), splits = JSON.stringify(objects(runtime, 'transaction_beneficiaries'));
  const writes = sheet.writes, version = runtime.ctx.dataVersion_();
  const data = saved(post({ action: 'bulk_update_transactions', rows: pick(a, b), change: { subcategory_key: 'eating-out' }, request_id: ID }));
  assert.deepEqual([data.changed, data.message], [2, 'Changed 2 transactions to Eating out.']);
  assert.deepEqual(data.ids.sort(), [a.id, b.id].sort());
  assert.equal(sheet.writes - writes, 4, 'one write per column, however many rows');
  assert.equal(sheet.formulas, 0, 'a description that looks like a formula is still text');
  assert.equal(runtime.ctx.dataVersion_(), version + 1);
  for (const [made, old] of [[a, was.a], [b, was.b]]) {
    const now = stored(runtime, made.id);
    assert.equal(now.subcategory_key, 'eating-out');
    assert.ok(now.updated_at > old.updated_at, 'updated_at moved, so sync sees the change');
    assert.deepEqual({ ...now, subcategory_key: '', updated_at: '' }, { ...old, subcategory_key: '', updated_at: '' });
  }
  assert.equal(JSON.stringify(stored(runtime, other.id)), was.other);
  assert.equal(JSON.stringify(objects(runtime, 'transaction_beneficiaries')), splits, 'the split rows are not touched');
  assert.match(listed(runtime).find(row => row.id === a.id).who_for, /^Rohit 60%, Reena 40%$/);
  // The same request sent again (its answer was lost) changes nothing more.
  const again = before(runtime);
  const repeat = saved(post({ action: 'bulk_update_transactions', rows: pick(a, b), change: { subcategory_key: 'eating-out' }, request_id: ID }));
  assert.deepEqual([repeat.already_saved, repeat.changed, repeat.message], [true, 2, 'Already saved.']);
  assert.equal(snapshot(runtime), again.sheets);
  // Without the remembered answer the rows have moved on: refused, and still nothing is written twice.
  for (const key of [...runtime.cache.store.keys()]) if (key.startsWith('lg:req:')) runtime.cache.store.delete(key);
  const stale = refused(runtime, post({ action: 'bulk_update_transactions', rows: pick(a, b), change: { subcategory_key: 'eating-out' }, request_id: ID }), before(runtime), 'bulk_refused');
  assert.equal(stale.data.reload, true);
});

test('all or nothing: one row that fails refuses them all, and the answer says which and why', () => {
  const { runtime, ids, post, spend, pay } = setup();
  const a = spend({ payee_name: 'Tesco' }), b = spend({ from_amount: '20', description: 'lunch' }), c = spend({ from_amount: '30' }), d = spend({ from_amount: '40' }), e = spend({ from_amount: '50' });
  // b was changed somewhere else since the list was drawn.
  saved(post({ action: 'update_transaction', id: b.id, expected_updated_at: b.transaction.updated_at, subcategory_key: 'groceries', occurred_at: '2026-12-20T18:30', from_account_id: ids.bank, from_amount: '21', description: 'lunch' }));
  const was = before(runtime);
  const no = refused(runtime, post({ action: 'bulk_update_transactions', rows: pick(a, b, c), change: { subcategory_key: 'eating-out' } }), was, 'bulk_refused');
  assert.match(no.message, /^Nothing was changed, because 1 of the 3 cannot be\. lunch, 20 Dec, \u2212\u00a321\.00: This transaction was changed somewhere else\./);
  assert.deepEqual(no.data.failures.map(failure => [failure.id, failure.error]), [[b.id, 'stale_write']]);
  assert.deepEqual([no.data.failed, no.data.reload], [1, true]);
  // Each row has its own lock: a wrong updated_at on any one, an id that is not there, a deleted row.
  refused(runtime, post({ action: 'bulk_delete_transactions', rows: [...pick(a), { id: c.id, expected_updated_at: a.transaction.updated_at }] }), was, 'bulk_refused');
  const gone = refused(runtime, post({ action: 'bulk_delete_transactions', rows: [...pick(a), { id: 'no-such', expected_updated_at: 'x' }] }), was, 'bulk_refused');
  assert.match(gone.message, /^Nothing was deleted, because 1 of the 2 cannot be\. That transaction is no longer there/);
  // More than a few failures: the first three are named, the rest counted.
  const rows = [a, c, d, e].map(made => ({ id: made.id, expected_updated_at: 'old' }));
  const many = refused(runtime, post({ action: 'bulk_delete_transactions', rows }), was, 'bulk_refused');
  assert.match(many.message, /4 of the 4 cannot be\./);
  assert.match(many.message, / And 1 more\.$/);
  assert.equal(many.message.split('changed somewhere else').length, 4);
  assert.equal(many.data.failures.length, 4);
  // A spending category cannot be put on income, and the refusal says so.
  const income = pay();
  const kind = refused(runtime, post({ action: 'bulk_update_transactions', rows: pick(a, income), change: { subcategory_key: 'eating-out' } }), before(runtime), 'bulk_refused');
  assert.deepEqual(kind.data.failures.map(failure => [failure.id, failure.error]), [[income.id, 'bulk_category_kind']]);
  assert.match(kind.message, /It is income, and Eating out is a category for spending\./);
  assert.equal(kind.data.reload, false);
  // A category that is not in the lists fails every row the way update_transaction fails one.
  const unknown = refused(runtime, post({ action: 'bulk_update_transactions', rows: pick(a), change: { subcategory_key: 'no-such' } }), before(runtime), 'bulk_refused');
  assert.match(unknown.message, /^Not changed\. Tesco, 20 Dec, \u2212\u00a39\.80: Choose a category from the list\.$/);
});

test('a transfer keeps its rules: only a category whose two sides its accounts fit, and the picker lists only what fits every row', () => {
  const { runtime, ids, post, spend, pay, move } = setup();
  const a = spend(), b = spend({ from_amount: '20', from_account_id: ids.card });
  const options = data => data.field.groups.flatMap(group => group.options.map(option => option.value));
  const preview = (rows, change) => post({ action: 'preview_bulk', rows, change });
  const was = before(runtime);
  const form = saved(preview(pick(a, b), 'category'));
  assert.equal(snapshot(runtime), was.sheets);
  assert.equal(runtime.ctx.dataVersion_(), was.version, 'a preview changes nothing');
  assert.deepEqual([form.change, form.count, form.title, form.confirm_label, form.cancel_label, form.blocked_text], ['category', 2, 'Change the category of 2 transactions', 'Change 2', 'Cancel', '']);
  assert.deepEqual([form.field.type, form.field.name, form.remove], ['select', 'subcategory_key', false]);
  const spending = objects(runtime, 'categories').filter(row => row.kind_key === 'spending' && row.is_active === true).map(row => row.subcategory_key);
  assert.ok(options(form).length > 10);
  for (const key of options(form)) assert.ok(spending.includes(key), key);
  for (const group of form.field.groups) assert.ok(group.label.length > 0 && group.options.every(option => option.label.length > 0));
  // Every category offered is taken; none that is left out is.
  saved(post({ action: 'bulk_update_transactions', rows: pick(a, b), change: { subcategory_key: options(form)[options(form).length - 1] } }));

  // Bank to card is a debt repayment. It cannot become "Move money" (bank to bank) or "Invest".
  const repay = move('debt-repayment', ids.bank, ids.card), shift = move('move-money', ids.bank, ids.savings);
  assert.deepEqual(options(saved(preview(pick(repay), 'category'))), ['debt-repayment']);
  assert.deepEqual(options(saved(preview(pick(shift), 'category'))), ['move-money']);
  const both = saved(preview(pick(repay, shift), 'category'));
  assert.equal(both.field, null);
  assert.match(both.blocked_text, /No category fits every transaction selected/);
  const no = refused(runtime, post({ action: 'bulk_update_transactions', rows: pick(repay, shift), change: { subcategory_key: 'move-money' } }), before(runtime), 'bulk_refused');
  assert.deepEqual(no.data.failures.map(failure => [failure.id, failure.error]), [[repay.id, 'to_account_ineligible']]);
  // Kinds mixed: no category at all, in words.
  const income = pay();
  const mixed = saved(preview(pick(repay, income), 'category'));
  assert.equal(mixed.field, null);
  assert.match(mixed.blocked_text, /mixes kinds of transaction/);
  // The payee: only income and spending have one.
  const fresh = spend({ payee_name: 'Tesco' });
  const named = saved(preview(pick(fresh, income), 'payee'));
  assert.deepEqual([named.field.type, named.field.name, named.field.options, named.confirm_label, named.remove], ['text', 'payee_name', ['Tesco'], 'Change 2', false]);
  assert.ok(named.field.label.length > 0 && named.field.max_length > 0);
  assert.match(saved(preview(pick(fresh, shift), 'payee')).blocked_text, /Only income and spending have a payee/);
  // The question before a delete.
  const ask = saved(preview(pick(fresh, shift), 'delete'));
  assert.deepEqual([ask.title, ask.confirm_label, ask.cancel_label, ask.tone, ask.field, ask.remove], ['Delete 2 transactions?', 'Yes, delete 2', 'Keep', 'danger', null, true]);
  assert.match(ask.hint, /Recently deleted for 30 days/);
  // A selection the change itself would refuse is refused by the preview too; and what it asks for must be known.
  assert.equal(preview([{ id: fresh.id, expected_updated_at: 'old' }], 'delete').error, 'bulk_refused');
  assert.equal(preview(pick(fresh), 'rename').error, 'bulk_change_invalid');
  assert.equal(preview([], 'delete').error, 'bulk_nothing_chosen');
  assert.equal(runtime.anon.post({ action: 'preview_bulk', rows: pick(fresh), change: 'delete' }).error, 'auth');
  assert.equal(runtime.get({ action: 'preview_bulk' }).error, 'unknown_action');
});

test('a payee for many: one that is new is added once, a retired one comes back once, and a transfer in the selection refuses them all', () => {
  const { runtime, ids, post, spend, pay, move } = setup();
  const a = spend({ payee_name: 'Tesco' }), b = spend({ from_amount: '20' }), income = pay();
  spend({ payee_name: 'Tesco', from_amount: '1' });   // Tesco keeps a transaction of its own throughout
  const sheet = tab(runtime, 'transactions');
  const writes = sheet.writes;
  const data = saved(post({ action: 'bulk_update_transactions', rows: pick(a, b, income), change: { payee_name: 'Corner Shop' } }));
  assert.equal(data.message, 'Changed the payee of 3 transactions to Corner Shop. New payee \u201cCorner Shop\u201d added.');
  const payees = objects(runtime, 'payees');
  assert.deepEqual(payees.map(row => row.name).sort(), ['Corner Shop', 'Tesco']);
  const shop = payees.find(row => row.name === 'Corner Shop').id;
  for (const made of [a, b, income]) assert.equal(stored(runtime, made.id).payee_id, shop);
  assert.equal(sheet.writes - writes, 4);
  // Typed another way, it is the same payee: nothing is added.
  const now = () => listed(runtime).filter(row => [a.id, b.id].includes(row.id)).map(row => ({ id: row.id, expected_updated_at: row.updated_at }));
  saved(post({ action: 'bulk_update_transactions', rows: now(), change: { payee_name: ' TESCO ' } }));
  assert.equal(objects(runtime, 'payees').length, 2);
  // A retired payee typed by name is brought back, once.
  const tesco = objects(runtime, 'payees').find(row => row.name === 'Tesco');
  saved(post({ action: 'bulk_update_transactions', rows: now(), change: { payee_name: 'Corner Shop' } }));
  saved(post({ action: 'retire_payee', id: tesco.id, expected_updated_at: tesco.updated_at }));
  const back = saved(post({ action: 'bulk_update_transactions', rows: now(), change: { payee_name: 'tesco' } }));
  assert.match(back.message, /Tesco is back in the payee list\.$/);
  assert.equal(objects(runtime, 'payees').length, 2);
  // A transfer has no payee: the whole change is refused, in update_transaction's own words.
  const shift = move('move-money', ids.bank, ids.savings);
  const no = refused(runtime, post({ action: 'bulk_update_transactions', rows: [...now(), ...pick(shift)], change: { payee_name: 'Tesco' } }), before(runtime), 'bulk_refused');
  assert.deepEqual(no.data.failures.map(failure => [failure.id, failure.error]), [[shift.id, 'payee_not_allowed']]);
  assert.match(no.message, /A transfer or an adjustment has no payee/);
  // A name with no letter in it, and a change that names two things or nothing.
  assert.equal(post({ action: 'bulk_update_transactions', rows: now(), change: { payee_name: '!!!' } }).error, 'bulk_refused');
  for (const change of [{}, null, 'tesco', { subcategory_key: 'rent', payee_name: 'Tesco' }, { subcategory_key: '' }, { payee_name: 7 }, { subcategory_key: 'rent', extra: 1 }]) {
    refused(runtime, post({ action: 'bulk_update_transactions', rows: now(), change }), before(runtime), 'bulk_change_invalid');
  }
});

test('the rows of a request: a list of { id, expected_updated_at }, each once, at most 200', () => {
  const { runtime, post, spend } = setup();
  const a = spend();
  const was = before(runtime);
  const one = pick(a)[0];
  for (const action of ['bulk_update_transactions', 'bulk_delete_transactions']) {
    const send = rows => post({ action, rows, change: { subcategory_key: 'eating-out' } });
    for (const rows of [undefined, null, 'x', {}, [null], ['id'], [{ id: a.id }], [{ id: 7, expected_updated_at: 'x' }], [{ id: '', expected_updated_at: 'x' }], [one, one]]) refused(runtime, send(rows), was, 'bulk_rows_invalid');
    refused(runtime, send([]), was, 'bulk_nothing_chosen');
    const many = Array.from({ length: 201 }, (_, n) => ({ id: 'row-' + n, expected_updated_at: 'x' }));
    assert.match(refused(runtime, send(many), was, 'bulk_too_many').message, /at most 200 transactions/);
    assert.equal(send(many.slice(0, 200)).error, 'bulk_refused');   // 200 are taken, and checked
    assert.equal(post({ action, rows: [one], change: { subcategory_key: 'eating-out' }, request_id: 'nope' }).error, 'request_id_invalid');
    assert.equal(runtime.anon.post({ action, rows: [one] }).error, 'auth');
    assert.equal(runtime.get({ action }).error, 'unknown_action');
  }
  assert.equal(snapshot(runtime), was.sheets);
  for (const code of ['bulk_rows_invalid', 'bulk_nothing_chosen', 'bulk_too_many', 'bulk_change_invalid', 'bulk_category_kind', 'bulk_refused', 'restore_duplicate', 'restore_gone']) {
    const sentence = runtime.ctx.errorMessage_(code);
    assert.ok(/^[A-Z].*\.$/.test(sentence) && !sentence.toLowerCase().startsWith(code.replace(/_/g, ' ')), code);
  }
});

test('a row that cannot be changed alone cannot be changed in a selection: a closed account, frozen history', () => {
  const { runtime, ids, post, spend, move } = setup();
  const a = spend();
  const out = move('move-money', ids.bank, ids.savings, '5'), home = move('move-money', ids.savings, ids.bank, '5');
  saved(post({ action: 'close_account', id: ids.savings, updated_at: objects(runtime, 'accounts').find(row => row.id === ids.savings).updated_at }));
  const no = refused(runtime, post({ action: 'bulk_delete_transactions', rows: pick(a, out, home) }), before(runtime), 'bulk_refused');
  assert.deepEqual(no.data.failures.map(failure => failure.error), ['account_closed', 'account_closed']);
  assert.match(no.message, /Marcus is closed, so its transactions can no longer be changed or deleted/);
  refused(runtime, post({ action: 'bulk_update_transactions', rows: pick(out), change: { subcategory_key: 'move-money' } }), before(runtime), 'bulk_refused');
  // Frozen history: the same refusal update_transaction gives.
  const old = spend({ occurred_at: '2026-08-10T10:00' });
  const single = runtime.ctx.frozenFailure_;
  runtime.ctx.frozenFailure_ = at => (String(at).slice(0, 10) < '2026-09-01' ? { ok: false, error: 'history_frozen', message: 'History before 1 September 2026 is frozen.' } : null);
  try {
    for (const body of [{ action: 'bulk_delete_transactions' }, { action: 'bulk_update_transactions', change: { subcategory_key: 'eating-out' } }]) {
      const frozen = refused(runtime, post({ ...body, rows: pick(a, old) }), before(runtime), 'bulk_refused');
      assert.deepEqual(frozen.data.failures.map(failure => [failure.id, failure.error]), [[old.id, 'history_frozen']]);
    }
  } finally { runtime.ctx.frozenFailure_ = single; }
});

test('a category change takes a confirmation off its recurring transaction, as editing it does', () => {
  const { runtime, ids, post, tx } = setup();
  const rent = saved(post({ action: 'create_recurring', name: 'Rent', subcategory_key: 'rent', from_account_id: ids.bank, amount: '950', frequency: 'monthly', day_of_month: '1', start_on: '2026-12-01' }));
  const paid = tx({ subcategory_key: 'rent', from_account_id: ids.bank, from_amount: '950', occurred_at: '2026-12-01T09:00', recurring_id: rent.id });
  assert.equal(stored(runtime, paid.id).recurring_id, rent.id);
  saved(post({ action: 'bulk_update_transactions', rows: pick(paid), change: { payee_name: 'Landlord' } }));
  assert.equal(stored(runtime, paid.id).recurring_id, rent.id, 'a payee leaves it the confirmation');
  const row = listed(runtime).find(entry => entry.id === paid.id);
  saved(post({ action: 'bulk_update_transactions', rows: [{ id: row.id, expected_updated_at: row.updated_at }], change: { subcategory_key: 'groceries' } }));
  assert.equal(stored(runtime, paid.id).recurring_id, '');
});

test('delete many: one write per column, the balances move, and the answer offers Undo for ten seconds', () => {
  const { runtime, ids, post, spend, pay } = setup();
  const a = spend(), b = spend({ from_amount: '20' }), income = pay(), kept = spend({ from_amount: '1' });
  assert.equal(balance(runtime, ids.bank), 1000 - 9.8 - 20 + 3000 - 1);
  const sheet = tab(runtime, 'transactions');
  const writes = sheet.writes;
  const data = saved(post({ action: 'bulk_delete_transactions', rows: pick(a, b, income), request_id: ID }));
  assert.deepEqual([data.deleted, data.message], [3, 'Deleted 3 transactions.']);
  assert.deepEqual(data.undo, { label: 'Undo', ids: [a.id, b.id, income.id], seconds: 10 });
  assert.equal(sheet.writes - writes, 2);
  assert.equal(balance(runtime, ids.bank), 999);
  assert.deepEqual(listed(runtime).map(row => row.id), [kept.id]);
  for (const made of [a, b, income]) { const row = stored(runtime, made.id); assert.ok(row.deleted_at !== '' && row.deleted_at === row.updated_at); }
  assert.equal(stored(runtime, kept.id).deleted_at, '');
  // Sent again: answered from memory, nothing written.
  const was = before(runtime);
  assert.equal(saved(post({ action: 'bulk_delete_transactions', rows: pick(a, b, income), request_id: ID })).already_saved, true);
  assert.equal(snapshot(runtime), was.sheets);
  // A single delete offers the same.
  const single = saved(post({ action: 'delete_transaction', id: kept.id, expected_updated_at: kept.transaction.updated_at }));
  assert.deepEqual(single.undo, { label: 'Undo', ids: [kept.id], seconds: 10 });
});

test('restore puts a transaction back exactly as it was: the row, its people, its balance; twice restores once', () => {
  const { runtime, ids, post, spend } = setup();
  const a = spend({ payee_name: 'Tesco', description: 'weekly', beneficiaries: [{ beneficiary_key: 'rohit', share_percent: '60' }, { beneficiary_key: 'reena', share_percent: '40' }] });
  const b = spend({ from_amount: '20' });
  const was = { a: stored(runtime, a.id), row: listed(runtime).find(row => row.id === a.id), splits: JSON.stringify(objects(runtime, 'transaction_beneficiaries')), bank: balance(runtime, ids.bank) };
  saved(post({ action: 'bulk_delete_transactions', rows: pick(a, b) }));
  assert.equal(balance(runtime, ids.bank), 1000);
  const sheet = tab(runtime, 'transactions');
  const writes = sheet.writes, version = runtime.ctx.dataVersion_();
  const data = saved(post({ action: 'restore_transactions', ids: [a.id, b.id] }));
  assert.deepEqual([data.restored, data.message, data.ids], [2, 'Restored 2 transactions.', [a.id, b.id]]);
  assert.equal(sheet.writes - writes, 3);
  assert.equal(runtime.ctx.dataVersion_(), version + 1);
  const now = stored(runtime, a.id);
  assert.equal(now.deleted_at, '');
  assert.ok(now.updated_at > was.a.updated_at, 'updated_at moved, so sync sees it come back');
  assert.deepEqual({ ...now, updated_at: '' }, { ...was.a, updated_at: '' });
  assert.equal(JSON.stringify(objects(runtime, 'transaction_beneficiaries')), was.splits);
  assert.equal(balance(runtime, ids.bank), was.bank);
  assert.deepEqual({ ...listed(runtime).find(row => row.id === a.id), updated_at: '' }, { ...was.row, updated_at: '' });
  // Undo pressed twice, or its answer lost: nothing more is written.
  const again = before(runtime);
  const twice = saved(post({ action: 'restore_transactions', ids: [a.id, b.id] }));
  assert.deepEqual([twice.restored, twice.message], [0, 'Already restored: 2 transactions.']);
  assert.equal(snapshot(runtime), again.sheets);
  again.version = runtime.ctx.dataVersion_();
  // What it is sent: ids, each once, at most 200; a row that is not in the sheet refuses.
  for (const sent of [undefined, 'x', [7], [''], [a.id, a.id], [{ id: a.id }]]) refused(runtime, post({ action: 'restore_transactions', ids: sent }), again, 'bulk_rows_invalid');
  refused(runtime, post({ action: 'restore_transactions', ids: [] }), again, 'bulk_nothing_chosen');
  refused(runtime, post({ action: 'restore_transactions', ids: Array.from({ length: 201 }, (_, n) => 'id-' + n) }), again, 'bulk_too_many');
  const gone = refused(runtime, post({ action: 'restore_transactions', ids: ['no-such'] }), again, 'bulk_refused');
  assert.equal(gone.message, 'Not restored. A transaction that is no longer in the sheet cannot be restored.');
  assert.equal(runtime.anon.post({ action: 'restore_transactions', ids: [a.id] }).error, 'auth');
  assert.equal(runtime.get({ action: 'restore_transactions' }).error, 'unknown_action');
});

test('restore is refused where the row could not be recorded now: a closed account, a later Tracking from, frozen history; and all or nothing', () => {
  const { runtime, ids, post, spend, move } = setup();
  const a = spend(), early = spend({ occurred_at: '2026-08-10T10:00', from_account_id: ids.card, from_amount: '5' });
  const out = move('move-money', ids.bank, ids.savings, '5');
  saved(post({ action: 'bulk_delete_transactions', rows: pick(a, early, out) }));
  // Marcus is at zero again, so it can be closed; the card now starts being tracked in September.
  saved(post({ action: 'close_account', id: ids.savings, updated_at: objects(runtime, 'accounts').find(row => row.id === ids.savings).updated_at }));
  const card = objects(runtime, 'accounts').find(row => row.id === ids.card);
  saved(post({ action: 'update_account', id: ids.card, updated_at: card.updated_at, name: 'Barclaycard', institution: '', subtype_key: 'credit-card', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-09-01', opening_balance: '0' }));
  const was = before(runtime);
  const no = refused(runtime, post({ action: 'restore_transactions', ids: [a.id, early.id, out.id] }), was, 'bulk_refused');
  assert.deepEqual(no.data.failures.map(failure => [failure.id, failure.error]), [[early.id, 'before_tracking'], [out.id, 'account_closed']]);
  assert.match(no.message, /^Nothing was restored, because 2 of the 3 cannot be\./);
  assert.match(no.message, /before the account's Tracking from date/);
  assert.match(no.message, /Marcus is closed, so it cannot be brought back\. A closed account stays at zero\./);
  assert.equal(stored(runtime, a.id).deleted_at !== '', true, 'the one that could come back did not: all or nothing');
  // Frozen history: its month has left the sheet's window.
  const single = runtime.ctx.frozenFailure_;
  runtime.ctx.frozenFailure_ = at => (String(at).slice(0, 10) < '2027-01-01' ? { ok: false, error: 'history_frozen', message: 'History before 1 January 2027 is frozen.' } : null);
  try {
    const frozen = refused(runtime, post({ action: 'restore_transactions', ids: [a.id] }), was, 'bulk_refused');
    assert.equal(frozen.message, 'Not restored. Groceries, 20 Dec, \u2212\u00a39.80: History before 1 January 2027 is frozen.');
  } finally { runtime.ctx.frozenFailure_ = single; }
  assert.equal(saved(post({ action: 'restore_transactions', ids: [a.id] })).restored, 1);
});

test('restore and the import: a deleted line imported again cannot come back as a second copy; restored, the line counts as imported again', () => {
  const { runtime, ids, post } = setup();
  const text = 'Date,Description,Amount\n01/12/2026,COFFEE HOUSE,-3.50\n02/12/2026,BOOKSHOP,-12.00\n';
  const preview = () => saved(post({ action: 'preview_import', account_id: ids.bank, text }));
  const bring = request => {
    const data = preview();
    const rows = data.rows.map(row => ({ n: row.n, selected: row.can_select, subcategory_key: 'groceries', payee_name: '', other_account_id: '' }));
    return saved(post({ action: 'commit_import', account_id: ids.bank, text, mapping: data.mapping, preview_id: data.preview_id, rows, request_id: request }));
  };
  assert.equal(bring(ID).imported, 2);
  const first = objects(runtime, 'transactions').filter(row => row.import_ref !== '');
  const coffee = first.find(row => row.description === 'COFFEE HOUSE');
  saved(post({ action: 'delete_transaction', id: coffee.id, expected_updated_at: coffee.updated_at }));
  // A line whose transaction was deleted can be ticked again; one that is imported cannot.
  const status = () => Object.fromEntries(preview().rows.map(row => [row.description, [row.status, row.can_select]]));
  assert.deepEqual(status(), { 'COFFEE HOUSE': ['duplicate', true], BOOKSHOP: ['duplicate', false] });
  // Restored: the statement's line is imported again, as before the delete.
  saved(post({ action: 'restore_transactions', ids: [coffee.id] }));
  assert.deepEqual(status(), { 'COFFEE HOUSE': ['duplicate', false], BOOKSHOP: ['duplicate', false] });
  assert.equal(stored(runtime, coffee.id).import_ref, coffee.import_ref);
  // Deleted, then imported again: the old row would be a second copy of the same line.
  const again = stored(runtime, coffee.id);
  saved(post({ action: 'delete_transaction', id: coffee.id, expected_updated_at: again.updated_at }));
  assert.equal(bring('22222222-2222-4333-8444-555555555555').imported, 1);
  const no = refused(runtime, post({ action: 'restore_transactions', ids: [coffee.id] }), before(runtime), 'bulk_refused');
  assert.deepEqual(no.data.failures.map(failure => failure.error), ['restore_duplicate']);
  assert.match(no.message, /The same line of the statement has been imported again since it was deleted\./);
  // The other rows of the import share its request_id: that is not what makes a duplicate.
  const book = objects(runtime, 'transactions').find(row => row.description === 'BOOKSHOP');
  saved(post({ action: 'delete_transaction', id: book.id, expected_updated_at: book.updated_at }));
  assert.equal(saved(post({ action: 'restore_transactions', ids: [book.id] })).restored, 1);
});

test('restore and a draft saved again: the same request_id never lives twice, in the sheet or in one request', () => {
  const { runtime, ids, post } = setup();
  const body = { action: 'create_transaction', occurred_at: '2026-12-20T18:30', subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '9.80', request_id: ID };
  const first = saved(post(body));
  saved(post({ action: 'delete_transaction', id: first.id, expected_updated_at: first.transaction.updated_at }));
  // The entry waited on a phone and is sent again after the delete: it is a new row.
  const second = saved(post(body));
  assert.notEqual(second.id, first.id);
  const no = refused(runtime, post({ action: 'restore_transactions', ids: [first.id] }), before(runtime), 'bulk_refused');
  assert.match(no.message, /The same entry has been saved again since it was deleted\./);
  // Both deleted: one of them may come back, never both.
  saved(post({ action: 'delete_transaction', id: second.id, expected_updated_at: second.transaction.updated_at }));
  const both = refused(runtime, post({ action: 'restore_transactions', ids: [first.id, second.id] }), before(runtime), 'bulk_refused');
  assert.deepEqual(both.data.failures.map(failure => [failure.id, failure.error]), [[second.id, 'restore_duplicate']]);
  assert.equal(saved(post({ action: 'restore_transactions', ids: [first.id] })).restored, 1);
});

test('restore and a reconciliation: deleting a transaction breaks it, restoring it mends it', () => {
  const { runtime, ids, post, spend } = setup();
  const a = spend({ occurred_at: '2026-11-20T10:00', from_amount: '100' });
  saved(post({ action: 'save_reconciliation', account_id: ids.bank, statement_date: '2026-11-30', statement_balance: '900.00' }));
  const status = () => saved(runtime.get({ action: 'view_accounts' })).groups.flatMap(group => group.accounts).find(row => row.id === ids.bank).reconcile;
  const fine = status();
  assert.equal(fine.tone, '');
  saved(post({ action: 'delete_transaction', id: a.id, expected_updated_at: a.transaction.updated_at }));
  assert.equal(status().tone, 'warn');
  assert.match(status().text, /\u00a3100\.00/);
  saved(post({ action: 'restore_transactions', ids: [a.id] }));
  assert.deepEqual(status(), fine);
  assert.equal(objects(runtime, 'reconciliations').length, 1, 'the reconciliation itself was never touched');
});

test('restore and a recurring transaction: the confirmation comes back unless the occurrence was confirmed again', () => {
  const { runtime, ids, post, tx } = setup();
  const rent = saved(post({ action: 'create_recurring', name: 'Rent', subcategory_key: 'rent', from_account_id: ids.bank, amount: '950', frequency: 'monthly', day_of_month: '1', start_on: '2026-12-01' }));
  const confirm = () => tx({ subcategory_key: 'rent', from_account_id: ids.bank, from_amount: '950', occurred_at: '2026-12-01T09:00', recurring_id: rent.id });
  const done = () => saved(runtime.get({ action: 'view_recurring', month: '2026-12' })).rows.find(row => row.recurring_id === rent.id || row.id === rent.id);
  const paid = confirm();
  const was = JSON.stringify(done());
  saved(post({ action: 'delete_transaction', id: paid.id, expected_updated_at: paid.transaction.updated_at }));
  assert.notEqual(JSON.stringify(done()), was, 'deleted: the rent is expected again');
  saved(post({ action: 'restore_transactions', ids: [paid.id] }));
  assert.equal(stored(runtime, paid.id).recurring_id, rent.id);
  assert.equal(JSON.stringify(done()), was);
  // Deleted and confirmed again by another transaction: the old one cannot confirm it a second time.
  const now = stored(runtime, paid.id);
  saved(post({ action: 'delete_transaction', id: paid.id, expected_updated_at: now.updated_at }));
  const other = confirm();
  const no = refused(runtime, post({ action: 'restore_transactions', ids: [paid.id] }), before(runtime), 'bulk_refused');
  assert.deepEqual(no.data.failures.map(failure => failure.error), ['recurring_already_confirmed']);
  assert.match(no.message, /Rent has been confirmed again for that month since this was deleted\./);
  // Two deleted confirmations of one month: one may come back, not both.
  const latest = stored(runtime, other.id);
  saved(post({ action: 'delete_transaction', id: other.id, expected_updated_at: latest.updated_at }));
  const both = refused(runtime, post({ action: 'restore_transactions', ids: [paid.id, other.id] }), before(runtime), 'bulk_refused');
  assert.deepEqual(both.data.failures.map(failure => [failure.id, failure.error]), [[other.id, 'recurring_already_confirmed']]);
});

test('restore and the payee: one merged away since is the payee it became; one removed since comes back with its transaction', () => {
  const { runtime, post, spend } = setup();
  const a = spend({ payee_name: 'Tesco Metro' }), b = spend({ payee_name: 'Tesco', from_amount: '20' }), c = spend({ payee_name: 'Corner Shop', from_amount: '30' });
  const payee = name => objects(runtime, 'payees').find(row => row.name === name);
  const metro = payee('Tesco Metro'), tesco = payee('Tesco'), shop = payee('Corner Shop');
  saved(post({ action: 'bulk_delete_transactions', rows: pick(a, c) }));
  // While they were deleted: Tesco Metro is merged into Tesco, and Corner Shop, now unused, is removed.
  saved(post({ action: 'merge_payee', from_id: metro.id, into_id: tesco.id, expected_updated_at: metro.updated_at }));
  assert.equal(saved(post({ action: 'retire_payee', id: shop.id, expected_updated_at: shop.updated_at })).removed, true);
  assert.equal(stored(runtime, a.id).payee_id, metro.id, 'a deleted row is not moved by a merge');
  saved(post({ action: 'restore_transactions', ids: [a.id, c.id] }));
  assert.equal(stored(runtime, a.id).payee_id, tesco.id);
  assert.equal(stored(runtime, c.id).payee_id, shop.id);
  assert.equal(payee('Corner Shop').deleted_at, '');
  assert.ok(payee('Corner Shop').updated_at > shop.updated_at);
  const rows = listed(runtime);
  assert.deepEqual([a, b, c].map(made => rows.find(row => row.id === made.id).payee_name), ['Tesco', 'Tesco', 'Corner Shop']);
  assert.equal(objects(runtime, 'payees').filter(row => row.deleted_at === '').length, 2);
  // Removed, and a payee of that name made again since: the restored row is that payee's, and no second one of the name lives.
  const again = stored(runtime, c.id);
  saved(post({ action: 'delete_transaction', id: c.id, expected_updated_at: again.updated_at }));
  saved(post({ action: 'retire_payee', id: shop.id, expected_updated_at: payee('Corner Shop').updated_at }));
  const fresh = saved(post({ action: 'create_payee', name: 'corner shop' }));
  saved(post({ action: 'restore_transactions', ids: [c.id] }));
  assert.equal(stored(runtime, c.id).payee_id, fresh.id);
  assert.equal(objects(runtime, 'payees').filter(row => row.deleted_at === '' && /corner shop/i.test(row.name)).length, 1);
});

test('Recently deleted: the last 30 days, last deleted first, each with Restore or the reason it cannot be', () => {
  const { runtime, clock, ids, post, spend, move } = setup();
  const empty = saved(runtime.get({ action: 'view_deleted_transactions' }));
  assert.deepEqual([empty.title, empty.count, empty.summary, empty.rows, empty.back_label], ['Recently deleted', 0, '', [], 'Back to Transactions']);
  assert.match(empty.empty_text, /Nothing was deleted in the last 30 days\./);
  clock.now = Date.parse('2026-11-19T12:00:00Z');
  const old = spend({ description: 'long ago', occurred_at: '2026-11-02T10:00' });
  clock.now = Date.parse('2026-11-20T12:00:00Z');
  saved(runtime.post({ action: 'delete_transaction', id: old.id, expected_updated_at: old.transaction.updated_at }));
  clock.now = NOON + 30000;
  const a = spend({ payee_name: 'Tesco', description: 'weekly' }), out = move('move-money', ids.bank, ids.savings, '5'), kept = spend({ from_amount: '1' });
  clock.now = NOON + 60000;
  saved(post({ action: 'delete_transaction', id: a.id, expected_updated_at: a.transaction.updated_at }));
  saved(post({ action: 'delete_transaction', id: out.id, expected_updated_at: out.transaction.updated_at }));
  saved(post({ action: 'close_account', id: ids.savings, updated_at: objects(runtime, 'accounts').find(row => row.id === ids.savings).updated_at }));
  const was = before(runtime);
  const view = saved(runtime.get({ action: 'view_deleted_transactions' }));
  assert.equal(snapshot(runtime), was.sheets);
  assert.deepEqual(view.rows.map(row => row.id), [out.id, a.id], 'deleted 31 days ago is no longer listed; what is live never is');
  assert.deepEqual([view.count, view.summary], [2, '2 transactions deleted in the last 30 days']);
  assert.match(view.hint, /exactly as it was/);
  const [closed, tesco] = view.rows;
  assert.deepEqual([tesco.title, tesco.line, tesco.amount_text, tesco.deleted_text, tesco.locked_text], ['Tesco', 'Sun 20 Dec \u00b7 Groceries \u00b7 Example Bank \u00b7 weekly', '\u2212\u00a39.80', 'Deleted 21 Dec 2026', '']);
  assert.deepEqual(tesco.actions, [{ key: 'restore', label: 'Restore', icon: 'undo' }]);
  assert.deepEqual(closed.actions, []);
  assert.match(closed.locked_text, /Marcus is closed, so it cannot be brought back/);
  assert.equal(kept.id.length > 0 && view.rows.some(row => row.id === kept.id), false);
  // Exactly 30 days on it is still there; a day later it is not. The row itself stays in the sheet.
  assert.equal(runtime.anon.get({ action: 'view_deleted_transactions' }).error, 'auth');
  assert.equal(runtime.post({ action: 'view_deleted_transactions' }).error, 'unknown_action');
  // The older one can still be restored by id: nothing is ever removed for good from the app.
  assert.equal(saved(post({ action: 'restore_transactions', ids: [old.id] })).restored, 1);
  // Just under 30 days on it is still there; a day later it is not. The row itself stays in the sheet.
  // (Asked of the function itself: a session does not last a month.)
  clock.now = NOON + 60000 + 30 * 86400000 - 120000;
  assert.equal(runtime.ctx.viewDeletedTransactions_().data.rows.some(row => row.id === a.id), true);
  clock.now += 86400000;
  assert.deepEqual(runtime.ctx.viewDeletedTransactions_().data.rows, []);
  assert.ok(stored(runtime, a.id) !== undefined);
});

test('what a payee remembers: the category, the accounts and the people of its last transaction, with the words the form shows', () => {
  const { runtime, ids, post, spend, pay } = setup();
  const match = name => saved(runtime.get({ action: 'match_payee', name })).last;
  spend({ payee_name: 'Tesco', occurred_at: '2026-12-10T10:00' });
  assert.deepEqual(match('tesco').beneficiaries, [], 'just for you: nothing to fill in');
  spend({ payee_name: 'Tesco', occurred_at: '2026-12-12T10:00', subcategory_key: 'eating-out', from_account_id: ids.card, beneficiaries: [{ beneficiary_key: 'reena' }, { beneficiary_key: 'aryan' }] });
  const last = match('TESCO');
  assert.deepEqual([last.subcategory_key, last.from_account_id, last.to_account_id, last.beneficiaries], ['eating-out', ids.card, '', ['reena', 'aryan']]);
  assert.deepEqual([last.fill_text, last.undo_label], ['Filled from your last Tesco.', 'Undo']);
  // Someone it names has been retired since: the people are not offered.
  const reena = saved(runtime.get({ action: 'view_beneficiaries' })).rows.find(row => row.beneficiary_key === 'reena');
  saved(post({ action: 'retire_beneficiary', beneficiary_key: 'reena', expected_updated_at: reena.updated_at }));
  assert.deepEqual(match('Tesco').beneficiaries, []);
  // Income remembers its account and no people.
  pay({ payee_name: 'Vega' });
  const vega = match('vega');
  assert.deepEqual([vega.subcategory_key, vega.from_account_id, vega.to_account_id, vega.beneficiaries, vega.fill_text], ['monthly-pay', '', ids.bank, [], 'Filled from your last Vega.']);
  // A deleted transaction is not what a payee was last used for.
  const latest = spend({ payee_name: 'Tesco', occurred_at: '2026-12-15T10:00', subcategory_key: 'rent' });
  assert.equal(match('Tesco').subcategory_key, 'rent');
  saved(post({ action: 'delete_transaction', id: latest.id, expected_updated_at: latest.transaction.updated_at }));
  assert.equal(match('Tesco').subcategory_key, 'eating-out');
  saved(post({ action: 'restore_transactions', ids: [latest.id] }));
  assert.equal(match('Tesco').subcategory_key, 'rent');
});

test('a goal\u2019s pace and what needs attention read the live rows: a restore puts them back as they were', () => {
  const { runtime, ids, post, move } = setup();
  saved(post({ action: 'create_goal', name: 'Holiday', kind: 'save', account_id: ids.savings, target_amount: '1000', target_on: '2027-06-30' }));
  const put = move('move-money', ids.bank, ids.savings, '200');
  const goal = () => JSON.stringify(saved(runtime.get({ action: 'view_goals' })).goals);
  const was = goal();
  saved(post({ action: 'delete_transaction', id: put.id, expected_updated_at: put.transaction.updated_at }));
  assert.notEqual(goal(), was);
  saved(post({ action: 'restore_transactions', ids: [put.id] }));
  assert.equal(goal(), was);
});

test('the version is 0.34, in the backend, the page and the worker', () => {
  const fs = require('node:fs'), path = require('node:path');
  const read = file => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
  assert.match(read('api/app-config.gs'), /const APP_VERSION {5}= '0\.67';/);
  assert.match(read('app/index.html'), /var LEDGER_VERSION = '0\.67';/);
  assert.match(read('app/sw.js'), /const VERSION = '0\.67';/);
  assert.equal(gasRuntime().get({ action: 'ping' }).data.version, '0.67');
});
