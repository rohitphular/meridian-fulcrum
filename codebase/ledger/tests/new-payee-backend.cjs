// Version 0.25, server side: a payee can be added on the Payees screen, before
// any transaction names it (create_payee). The name follows the rule a name
// typed with a transaction follows; the rest is checked as an edit is.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');   // a Monday; London is on GMT
const ID = '3f2b8c1e-5a47-4d0b-9c6e-0123456789ab';
const OTHER = '9a1b2c3d-4e5f-4a6b-8c7d-ba9876543210';

function setup(options = {}) {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock, ...options });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  const sheet = runtime.ctx.ratesSheet_();
  const headers = sheet.rows[0];
  [['2026-12-01', 'GBP', 68.42], ['2026-12-01', 'INR', 7868.30]].forEach(([rate_on, currency_code, rate]) => {
    const row = { rate_on, currency_code, rate, source: 'script', id: 'x', created_at: 'x', updated_at: 'x', deleted_at: '' };
    sheet.rows.push(headers.map(h => row[h] ?? ''));
  });
  runtime.ctx.bumpDataVersion_();
  const post = body => { clock.now += 1000; return runtime.post(body); };
  const account = fields => saved(post({ action: 'create_account', name: 'Account', institution: '', subtype_key: 'current', currency_code: 'GBP',
    ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields })).id;
  const ids = { bank: account({ name: 'Example Bank', opening_balance: '1000' }), loan: account({ name: 'Lendable', subtype_key: 'personal-loan', opening_balance: '-1594' }),
    card: account({ name: 'Barclaycard', subtype_key: 'credit-card' }) };
  const spend = fields => saved(post({ action: 'create_transaction', occurred_at: '2026-12-20T18:30', subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '10', ...fields }));
  return { runtime, clock, ids, post, spend };
}
const saved = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
const objects = (runtime, name) => {
  const sheet = runtime.sheets.find(entry => entry.name === name);
  if (sheet === undefined) return [];
  const [headers, ...rows] = sheet.rows;
  return rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]])));
};
const payees = runtime => objects(runtime, 'payees');
const view = (runtime, fields = {}) => saved(runtime.get({ action: 'view_payees', ...fields }));
const make = fields => ({ action: 'create_payee', ...fields });
// Refused with this code and a sentence; no tab and no data version changed.
function refused(runtime, body, code) {
  const before = JSON.stringify(runtime.sheets.map(sheet => sheet.rows));
  const version = runtime.ctx.dataVersion_();
  const response = runtime.post(body);
  assert.equal(response.ok, false, JSON.stringify(response));
  assert.equal(response.error, code);
  assert.ok(response.message.length > 0 && !response.message.includes('_'), response.message);
  assert.equal(JSON.stringify(runtime.sheets.map(sheet => sheet.rows)), before);
  assert.equal(runtime.ctx.dataVersion_(), version);
  return response;
}

test('create_payee with only a name adds one row: stamped, in use, nothing else set, and the data version moves', () => {
  const { runtime, post } = setup();
  assert.equal(runtime.sheets.some(sheet => sheet.name === 'payees' && sheet.rows.length > 1), false);
  const version = runtime.ctx.dataVersion_();
  const data = saved(post(make({ name: '  Corner Shop ' })));
  assert.deepEqual([data.name, data.created, data.revived, data.message, data.already_saved], ['Corner Shop', true, false, 'Added Corner Shop. It is offered when you add a transaction.', undefined]);
  assert.equal(runtime.ctx.dataVersion_(), version + 1);
  const rows = payees(runtime);
  assert.equal(rows.length, 1);
  const row = rows[0];
  assert.deepEqual([row.id, row.name, row.payee_type_key, row.channel, row.area, row.city, row.country, row.linked_account_id, row.beneficiary_key, row.is_active, row.merged_into_id, row.notes, row.deleted_at],
    [data.id, 'Corner Shop', '', '', '', '', '', '', '', true, '', '', '']);
  assert.match(String(row.id), /^[0-9a-f-]{36}$/);
  assert.equal(row.created_at, row.updated_at);
  assert.equal(row.created_at, new Date(NOON + 4000).toISOString());
  // No column was added for it.
  assert.deepEqual([...runtime.sheets.find(sheet => sheet.name === 'payees').rows[0]], ['id', 'name', 'payee_type_key', 'channel', 'area', 'city', 'country', 'beneficiary_key', 'linked_account_id',
    'project_id', 'merged_into_id', 'notes', 'is_active', 'created_at', 'updated_at', 'deleted_at']);
});

test('a payee with no transactions is drawn properly: zero totals, not used, Edit and Remove, found by search, offered on Add transaction', () => {
  const { runtime, post, spend } = setup();
  const made = saved(post(make({ name: "Fred's Bakery" })));
  let data = view(runtime);
  assert.deepEqual([data.count, data.summary, data.covers_text], [1, '1 payee', 'Totals cover everything recorded.']);
  const row = data.rows[0];
  assert.deepEqual([row.id, row.name, row.line, row.used, row.spent, row.received, row.amount_text, row.small_text, row.tone, row.is_active, row.all_time],
    [made.id, "Fred's Bakery", 'No type \u00b7 not used', 0, '0.00', '0.00', '', '', '', true, null]);
  assert.deepEqual(row.flags, []);
  // Alone in the list there is nothing to merge into.
  assert.deepEqual(row.actions.map(action => [action.key, action.label]), [['edit', 'Edit'], ['transactions', 'Transactions'], ['explore', 'Explore'], ['retire', 'Remove']]);
  assert.deepEqual(row.retire, { ask: "Remove Fred's Bakery? It was never used.", yes: 'Yes, remove' });
  assert.deepEqual(row.form, { name: "Fred's Bakery", payee_type_key: '', channel: '', area: '', beneficiary_key: '', linked_account_id: '', project_id: '' });
  for (const card of data.cards) assert.deepEqual(card.rows, []);
  // Search, by the normalised name; and the filter of payees with no type.
  assert.deepEqual(view(runtime, { q: 'FREDS bak' }).rows.map(entry => entry.id), [made.id]);
  assert.deepEqual(view(runtime, { q: 'tesco' }).rows, []);
  assert.deepEqual([view(runtime, { unset_only: 'true' }).rows.length, data.unset.count], [1, 1]);
  // The add form's picker has it, and its name typed there is this payee, not a second one.
  const options = saved(runtime.get({ action: 'get_options' }));
  assert.deepEqual(options.add_form.payees, [{ id: made.id, name: "Fred's Bakery", project_id: '' }]);
  const hint = saved(runtime.get({ action: 'match_payee', name: 'freds bakery' }));
  assert.deepEqual([hint.match.id, hint.is_new, hint.last, hint.hint], [made.id, false, null, "Existing payee: Fred's Bakery"]);
  const used = spend({ payee_name: 'FREDS BAKERY' });
  assert.deepEqual([used.payee.id, used.payee.created], [made.id, false]);
  assert.equal(payees(runtime).length, 1);
  data = view(runtime);
  assert.deepEqual([data.rows[0].line, data.rows[0].amount_text, data.rows[0].actions.map(action => action.label)], ['No type \u00b7 used once \u00b7 last 20 Dec 2026', '\u00a310.00', ['Edit', 'Transactions', 'Explore', 'Retire']]);
  // Beside a payee with spending it sorts after it and can be merged.
  const second = saved(post(make({ name: 'Aldi' })));
  data = view(runtime);
  assert.deepEqual(data.rows.map(entry => entry.name), ["Fred's Bakery", 'Aldi']);
  assert.deepEqual(data.rows[1].actions.map(action => action.label), ['Edit', 'Merge', 'Transactions', 'Explore', 'Remove']);
  // Removing it leaves no trace in the list.
  const gone = saved(post({ action: 'retire_payee', id: second.id, expected_updated_at: data.rows[1].updated_at }));
  assert.deepEqual([gone.removed, view(runtime).count], [true, 1]);
});

test('create_payee takes what the edit form saves, under the same checks, and writes nothing when one is wrong', () => {
  const { runtime, ids, post } = setup();
  view(runtime);   // the tab is there, as it is once the screen has been opened
  const full = { name: 'Lendable Ltd', payee_type_key: 'lender', channel: 'online', area: 'Hull', beneficiary_key: 'reena', linked_account_id: ids.loan };
  for (const [change, code] of [[{ payee_type_key: 'shop' }, 'payee_type_invalid'], [{ channel: 'phone' }, 'payee_channel_invalid'], [{ beneficiary_key: 'nobody' }, 'payee_link_invalid'],
    [{ linked_account_id: ids.bank }, 'payee_link_invalid'], [{ linked_account_id: 'no-such' }, 'payee_link_invalid'], [{ area: 'x'.repeat(81) }, 'text_too_long'], [{ notes: 'x'.repeat(501) }, 'text_too_long']]) {
    refused(runtime, make({ ...full, ...change }), code);
  }
  const data = saved(post(make(full)));
  const row = payees(runtime)[0];
  assert.deepEqual([row.name, row.payee_type_key, row.channel, row.area, row.beneficiary_key, row.linked_account_id], ['Lendable Ltd', 'lender', 'online', 'Hull', 'reena', ids.loan]);
  const shown = view(runtime).rows[0];
  assert.deepEqual([shown.id, shown.line, shown.icon], [data.id, 'Lender \u00b7 Online \u00b7 Hull \u00b7 not used \u00b7 debt: Lendable \u00b7 paid directly to Reena', 'percent']);
  // Linked to a debt it is not removed by mistake: the row itself is still unused, so Remove is what is offered.
  assert.deepEqual(shown.actions.map(action => action.key), ['edit', 'transactions', 'explore', 'retire']);
  // A closed debt and a retired beneficiary are not for a new payee.
  const loan = saved(runtime.get({ action: 'view_accounts' })).groups.flatMap(group => group.accounts).find(account => account.id === ids.card);
  saved(post({ action: 'close_account', id: ids.card, updated_at: loan.updated_at }));
  refused(runtime, make({ name: 'Card Bank', linked_account_id: ids.card }), 'payee_link_invalid');
  const person = objects(runtime, 'beneficiaries').find(entry => entry.beneficiary_key === 'aryan');
  saved(post({ action: 'retire_beneficiary', beneficiary_key: 'aryan', expected_updated_at: person.updated_at }));
  refused(runtime, make({ name: 'Pocket money', beneficiary_key: 'aryan' }), 'payee_link_invalid');
  assert.equal(payees(runtime).length, 1);
});

test('a name needs a letter or a digit and fits the limit the form is sent', () => {
  const { runtime, post } = setup();
  const limit = view(runtime).limits.name;
  assert.equal(limit, 80);
  for (const body of [make({}), make({ name: '' }), make({ name: '   ' }), make({ name: "'-.!" }), make({ name: null }), make({ payee_type_key: 'merchant' })]) refused(runtime, body, 'payee_name_required');
  const long = refused(runtime, make({ name: 'x'.repeat(limit + 1) }), 'text_too_long');
  assert.equal(long.message, 'The name can be at most 80 characters.');
  assert.equal(saved(post(make({ name: 'x'.repeat(limit) }))).created, true);
});

test('a name that matches a payee in use, after normalising, is refused and the answer names that payee', () => {
  const { runtime, post, spend } = setup();
  const first = spend({ payee_name: "Sainsbury's" }).payee;
  for (const name of ["Sainsbury's", 'sainsburys', ' SAINSBURYS ', 'Sainsbury\u2019s']) {
    const answer = refused(runtime, make({ name }), 'payee_name_taken');
    assert.equal(answer.message, '\u201c' + name.trim() + '\u201d matches the existing payee Sainsbury\u2019s. Use that one.'.replace('\u2019', "'"));
    assert.deepEqual(answer.data.payee, { id: first.id, name: "Sainsbury's" });
  }
  // One made here is matched the same way.
  const cafe = saved(post(make({ name: 'Caf\u00e9 Nero' })));
  assert.deepEqual(refused(runtime, make({ name: 'cafe nero' }), 'payee_name_taken').data.payee, { id: cafe.id, name: 'Caf\u00e9 Nero' });
  assert.equal(payees(runtime).length, 2);
});

test('a name that was merged away is refused, and the answer says which payee it became', () => {
  const { runtime, post, spend } = setup();
  const store = spend({ payee_name: 'Apple Store' }).payee, apple = spend({ payee_name: 'Apple' }).payee;
  const row = view(runtime).rows.find(entry => entry.id === store.id);
  saved(post({ action: 'merge_payee', from_id: store.id, into_id: apple.id, expected_updated_at: row.updated_at }));
  const answer = refused(runtime, make({ name: 'apple store' }), 'payee_name_merged');
  assert.equal(answer.message, '\u201capple store\u201d was merged into Apple. Use Apple.');
  assert.deepEqual(answer.data.payee, { id: apple.id, name: 'Apple' });
  assert.deepEqual(payees(runtime).filter(entry => entry.deleted_at === '').map(entry => entry.name), ['Apple']);
});

test('a retired payee\u2019s name makes no second payee: the retired one comes back as it was, as it does on Add transaction', () => {
  const { runtime, post, spend } = setup();
  const tesco = spend({ payee_name: 'Tesco' }).payee;
  let row = view(runtime).rows[0];
  saved(post({ action: 'update_payee', id: row.id, expected_updated_at: row.updated_at, payee_type_key: 'merchant', area: 'Leeds' }));
  row = view(runtime).rows[0];
  assert.equal(saved(post({ action: 'retire_payee', id: row.id, expected_updated_at: row.updated_at })).removed, false);
  assert.deepEqual([view(runtime).rows[0].is_active, saved(runtime.get({ action: 'get_options' })).add_form.payees], [false, []]);
  const before = payees(runtime)[0].updated_at;
  // What is wrong is refused before the payee is touched.
  refused(runtime, make({ name: 'tesco', payee_type_key: 'shop' }), 'payee_type_invalid');
  const data = saved(post(make({ name: 'TESCO', payee_type_key: 'utility', area: 'York' })));
  assert.deepEqual([data.id, data.name, data.created, data.revived, data.message], [tesco.id, 'Tesco', false, true, 'Tesco was retired. Tesco is back in the payee list, as it was.']);
  const rows = payees(runtime);
  assert.equal(rows.length, 1);
  // Its own name and attributes are kept; only that it is in use changed, and its updated_at moved on.
  assert.deepEqual([rows[0].name, rows[0].payee_type_key, rows[0].area, rows[0].is_active, rows[0].deleted_at], ['Tesco', 'merchant', 'Leeds', true, '']);
  assert.ok(rows[0].updated_at > before);
  assert.deepEqual(saved(runtime.get({ action: 'get_options' })).add_form.payees, [{ id: tesco.id, name: 'Tesco', project_id: '' }]);
  // A merged-away name whose payee has since been retired brings that payee back too.
  const old = spend({ payee_name: 'Tesco Express' }).payee;
  const from = view(runtime).rows.find(entry => entry.id === old.id);
  saved(post({ action: 'merge_payee', from_id: old.id, into_id: tesco.id, expected_updated_at: from.updated_at }));
  row = view(runtime).rows[0];
  saved(post({ action: 'retire_payee', id: row.id, expected_updated_at: row.updated_at }));
  const back = saved(post(make({ name: 'Tesco Express' })));
  assert.deepEqual([back.id, back.revived, back.message], [tesco.id, true, '\u201cTesco Express\u201d was merged into Tesco, which was retired. Tesco is back in the payee list, as it was.']);
  assert.equal(payees(runtime).filter(entry => entry.deleted_at === '').length, 1);
});

test('the same request sent again is answered Already saved with the payee it made, and nothing is added', () => {
  const { runtime, post } = setup();
  const body = make({ name: 'Corner Shop', payee_type_key: 'merchant', request_id: ID });
  const first = saved(post(body));
  assert.equal(first.already_saved, undefined);
  const version = runtime.ctx.dataVersion_();
  // The answer was lost; Save is pressed again, once with something else typed.
  for (const again of [body, { ...body, request_id: ID.toUpperCase() }, { ...body, name: 'Corner Shop 2' }]) {
    const answer = saved(post(again));
    assert.deepEqual([answer.id, answer.name, answer.created, answer.already_saved, answer.message], [first.id, 'Corner Shop', true, true, 'Already saved.']);
  }
  assert.equal(payees(runtime).length, 1);
  // Without the id, the second save is what it looks like: a name already there.
  refused(runtime, make({ name: 'Corner Shop' }), 'payee_name_taken');
  // Another draft is another payee; an id that is not one is refused before anything is read.
  assert.equal(saved(post(make({ name: 'Other Shop', request_id: OTHER }))).created, true);
  refused(runtime, make({ name: 'Third Shop', request_id: 'not-an-id' }), 'request_id_invalid');
  assert.equal(payees(runtime).length, 2);
  assert.ok(runtime.ctx.dataVersion_() > version);
  // A payee brought back is remembered the same way.
  const { runtime: other, post: send, spend } = setup();
  spend({ payee_name: 'Tesco' });
  const row = view(other).rows[0];
  saved(send({ action: 'retire_payee', id: row.id, expected_updated_at: row.updated_at }));
  const back = saved(send(make({ name: 'Tesco', request_id: ID })));
  const again = saved(send(make({ name: 'Tesco', request_id: ID })));
  assert.deepEqual([again.id, again.revived, again.already_saved, again.message], [back.id, true, true, 'Already saved.']);
});

test('a cache that fails never fails the create: the name is then what stops a second row', () => {
  const { runtime, post } = setup();
  // Only what remembers a request fails; the session, which is cached too, still reads.
  const real = runtime.ctx.CacheService.getScriptCache();
  const failing = fn => (key, ...rest) => { if (String(key).startsWith('lg:req:')) throw new Error('cache down'); return fn(key, ...rest); };
  runtime.ctx.CacheService = { getScriptCache: () => ({ ...real, get: failing(real.get.bind(real)), put: failing(real.put.bind(real)) }) };
  assert.equal(saved(post(make({ name: 'Corner Shop', request_id: ID }))).created, true);
  refused(runtime, make({ name: 'Corner Shop', request_id: ID }), 'payee_name_taken');
  assert.equal(payees(runtime).length, 1);
});

test('view_payees says the screen can add: the button, the form\u2019s words, its empty values and the lists a new payee may use', () => {
  const { runtime, ids, post, spend } = setup();
  const empty = view(runtime);
  assert.equal(empty.empty_text, 'No payees yet. Add one here, or type a name in the Payee field when you add a transaction.');
  assert.deepEqual(Object.keys(empty.add), ['label', 'title', 'hint', 'save_label', 'cancel_label', 'form', 'beneficiaries', 'debts']);
  assert.deepEqual([empty.add.label, empty.add.title, empty.add.hint, empty.add.save_label, empty.add.cancel_label],
    ['New payee', 'New payee', 'Only the name is needed. The rest can be set now or later.', 'Add payee', 'Cancel']);
  assert.deepEqual(empty.add.form, { name: '', payee_type_key: '', channel: '', area: '', beneficiary_key: '', linked_account_id: '', project_id: '' });
  // The form's keys are the keys the edit form of a row has, and every one is a field create_payee takes.
  const row = (spend({ payee_name: 'Tesco' }), view(runtime).rows[0]);
  assert.deepEqual(Object.keys(empty.add.form), Object.keys(row.form));
  assert.deepEqual([empty.limits.name, empty.limits.area, empty.types[0], empty.channels[0]], [80, 80, { value: '', label: 'Not set' }, { value: '', label: 'Not set' }]);
  assert.deepEqual(empty.add.beneficiaries, empty.beneficiaries);
  assert.deepEqual(empty.add.debts.map(entry => entry.label), ['Not set', 'Barclaycard', 'Lendable']);
  // A retired beneficiary or a closed debt that a payee still names stays in the edit form's lists, and is not in the new form's.
  saved(post({ action: 'update_payee', id: row.id, expected_updated_at: row.updated_at, beneficiary_key: 'aryan', linked_account_id: ids.card }));
  const person = objects(runtime, 'beneficiaries').find(entry => entry.beneficiary_key === 'aryan');
  saved(post({ action: 'retire_beneficiary', beneficiary_key: 'aryan', expected_updated_at: person.updated_at }));
  const card = saved(runtime.get({ action: 'view_accounts' })).groups.flatMap(group => group.accounts).find(account => account.id === ids.card);
  saved(post({ action: 'close_account', id: ids.card, updated_at: card.updated_at }));
  const data = view(runtime);
  assert.ok(data.beneficiaries.some(entry => entry.label === 'Aryan (retired)') && data.debts.some(entry => entry.label === 'Barclaycard (closed)'));
  assert.equal(data.add.beneficiaries.some(entry => entry.value === 'aryan'), false);
  assert.deepEqual(data.add.debts.map(entry => entry.label), ['Not set', 'Lendable']);
  // Every value the new form offers is one create_payee takes.
  for (const person of data.add.beneficiaries) for (const debt of data.add.debts) {
    assert.equal(post(make({ name: 'P ' + person.value + ' ' + debt.label, beneficiary_key: person.value, linked_account_id: debt.value })).ok, true);
  }
  // The same whatever the list is narrowed to.
  assert.deepEqual(view(runtime, { q: 'nothing matches this' }).add, view(runtime).add);
});

test('the router knows create_payee as a signed-in POST under the lock; each new failure has a sentence; the name never reaches the log', () => {
  const { runtime, post, spend } = setup();
  assert.equal(runtime.get({ action: 'create_payee', name: 'Corner Shop' }).error, 'unknown_action');
  const anon = runtime.anon.post(make({ name: 'Corner Shop' }));
  assert.deepEqual([anon.ok, anon.error], [false, 'auth']);
  assert.equal(payees(runtime).length, 0);
  // Busy: another write holds the lock, and nothing is written.
  runtime.lock.free = false;
  assert.equal(runtime.post(make({ name: 'Corner Shop' })).error, 'busy_retry');
  runtime.lock.free = true;
  assert.equal(payees(runtime).length, 0);
  for (const code of ['payee_name_required', 'payee_name_taken', 'payee_name_merged', 'payee_type_invalid', 'payee_channel_invalid', 'payee_link_invalid', 'text_too_long', 'request_id_invalid']) {
    const text = runtime.ctx.errorMessage_(code);
    assert.ok(text.length > 20 && !text.includes('_'), code);
  }
  assert.equal(runtime.ctx.errorMessage_('payee_name_merged'), 'That name was merged into another payee. Use that payee.');
  // Added, refused for its name, brought back, and answered again: no name in any line.
  saved(post(make({ name: 'Zebra Crossing Cafe', area: 'Quayside', request_id: ID })));
  saved(post(make({ name: 'Zebra Crossing Cafe', request_id: ID })));
  post(make({ name: 'zebra crossing cafe' }));
  spend({ payee_name: 'Yellow Door' });
  const row = view(runtime).rows.find(entry => entry.name === 'Yellow Door');
  saved(post({ action: 'retire_payee', id: row.id, expected_updated_at: row.updated_at }));
  saved(post(make({ name: 'Yellow Door' })));
  assert.equal(runtime.logs.some(line => /zebra|yellow|quayside/i.test(line)), false);
  assert.ok(runtime.logs.some(line => /^createPayee_: created=[0-9a-f-]{36}$/.test(line)) && runtime.logs.some(line => /^createPayee_: revived=[0-9a-f-]{36}$/.test(line)));
  assert.equal(runtime.get({ action: 'ping' }).data.version, '1.17');
});
