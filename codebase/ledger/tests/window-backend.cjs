// Task 16, server side: the cut-off, balances that start from a checkpoint,
// frozen history, and the three actions only the local job may call
// (write_rates, write_checkpoints, prune_before). Everything that could lose a
// row is tested by its refusals first.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const SECRET = 'test-job-secret-0123456789abcdef';
const CUTOFF = '2026-08-01';

// Today is 19 November 2026, so the cut-off a sync would set is 1 August.
// Accounts are tracked from June; July is the month that leaves the sheet.
function setup({ secret = SECRET, now = '2026-11-19T12:00:00Z' } = {}) {
  const clock = { now: Date.parse(now) };
  const runtime = gasRuntime({ clock, properties: secret === null ? {} : { LEDGER_JOB_SECRET: secret } });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const rates = runtime.ctx.ratesSheet_();
  for (const [rate_on, currency_code, rate] of [['2026-06-30', 'GBP', 68.1], ['2026-06-30', 'INR', 7800.5], ['2026-07-15', 'GBP', 68.42], ['2026-07-15', 'INR', 7868.3], ['2026-07-30', 'GBP', 68.9], ['2026-07-30', 'INR', 7900.25], ['2026-11-16', 'GBP', 70.01], ['2026-11-16', 'INR', 8210.4]]) {
    clock.now += 1000;
    runtime.ctx.appendObject_(rates, runtime.ctx.stampCreate_({ rate_on, currency_code, rate, source: 'script' }));
  }
  runtime.ctx.bumpDataVersion_();
  const account = fields => post({ action: 'create_account', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-06-01', opening_balance: '0', ...fields }).id;
  const ids = {
    bank: account({ name: 'Bank', opening_balance: '1000.10' }),
    rupees: account({ name: 'Rupees', subtype_key: 'savings', currency_code: 'INR', opening_balance: '35200' }),
    card: account({ name: 'Card', subtype_key: 'credit-card', opening_balance: '-463.20' }),
    // Opened after the cut-off: nothing of it is ever before 1 August.
    fresh: account({ name: 'Fresh', tracking_from: '2026-09-10', opening_balance: '250' }),
  };
  const add = fields => post({ action: 'create_transaction', ...fields }).id;
  const tx = {
    julyPay: add({ subcategory_key: 'monthly-pay', to_account_id: ids.bank, to_amount: '2100.10', occurred_at: '2026-07-01T09:00', payee_name: 'Acme Works' }),
    julyShop: add({ subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '0.20', occurred_at: '2026-07-05T18:30', payee_name: 'Corner Shop', beneficiaries: ['rohit', 'reena'] }),
    julyCard: add({ subcategory_key: 'eating-out', from_account_id: ids.card, from_amount: '31', occurred_at: '2026-07-06T20:00' }),
    julyMove: add({ subcategory_key: 'move-money', from_account_id: ids.bank, from_amount: '500', to_account_id: ids.rupees, to_amount: '52750.55', occurred_at: '2026-07-20T10:00' }),
    julyGone: add({ subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '9.99', occurred_at: '2026-07-21T10:00' }),
    lastMinute: add({ subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '0.10', occurred_at: '2026-07-31T23:59' }),
    firstMinute: add({ subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '7.07', occurred_at: '2026-08-01T00:00' }),
    augRepay: add({ subcategory_key: 'debt-repayment', from_account_id: ids.bank, from_amount: '200', to_account_id: ids.card, to_amount: '200', occurred_at: '2026-08-07T10:00' }),
    novShop: add({ subcategory_key: 'groceries', from_account_id: ids.fresh, from_amount: '54.20', occurred_at: '2026-11-03T18:30', payee_name: 'Corner Shop', beneficiaries: ['rohit', 'aryan'] }),
  };
  const stamp = id => runtime.ctx.isoText_(runtime.ctx.findTransaction_(id).updated_at);
  post({ action: 'delete_transaction', id: tx.julyGone, expected_updated_at: stamp(tx.julyGone) });
  const tab = name => runtime.sheets.find(sheet => sheet.name === name);
  const objects = name => { const sheet = tab(name); if (!sheet) return []; const [headers, ...rows] = sheet.rows; return rows.map(row => Object.fromEntries(headers.map((header, i) => [header, row[i]]))); };
  const balances = () => Object.fromEntries(runtime.get({ action: 'check_balances' }).data.balances.map(entry => [entry.account_id, entry.balance]));
  // What the local job works out from the full history: opening balance + all
  // movement before the day, in pennies so nothing is lost to a float. Only
  // accounts with history before the day get a row.
  const checkpointsAt = (on, accounts = [ids.bank, ids.rupees, ids.card]) => accounts.map(id => {
    const opening = objects('accounts').find(row => row.id === id).opening_balance;
    let pennies = Math.round(Number(opening) * 100);
    for (const row of objects('transactions')) {
      if (row.deleted_at !== '' || String(row.occurred_at).slice(0, 10) >= on) continue;
      if (row.to_account_id === id) pennies += Math.round(Number(row.to_amount) * 100);
      if (row.from_account_id === id) pennies -= Math.round(Number(row.from_amount) * 100);
    }
    return { account_id: id, balance: (pennies / 100).toFixed(2) };
  });
  const job = body => { clock.now += 1000; return runtime.post({ job_secret: SECRET, ...body }); };
  const checkpoint = (on = CUTOFF) => job({ action: 'write_checkpoints', checkpoint_on: on, checkpoints: checkpointsAt(on) });
  // Every row before the day, by tab, with the updated_at the sheet has and
  // its values as Postgres holds them: what the job sends once it has found
  // each of them in Postgres.
  const proven = (on = CUTOFF) => {
    const iso = value => runtime.ctx.isoText_(value);
    const proof = name => row => [row.id, { updated_at: iso(row.updated_at), values: Object.fromEntries(Object.entries(runtime.ctx.prunedColumnKinds_()[name]).map(([column, kind]) => [column, runtime.ctx.proofText_(row[column], kind)])) }];
    const old = objects('transactions').filter(row => String(row.occurred_at).slice(0, 10) < on);
    const gone = new Set(old.map(row => row.id));
    return {
      transactions: Object.fromEntries(old.map(proof('transactions'))),
      transaction_beneficiaries: Object.fromEntries(objects('transaction_beneficiaries').filter(row => gone.has(row.transaction_id)).map(proof('transaction_beneficiaries'))),
      exchange_rates: Object.fromEntries(objects('exchange_rates').filter(row => row.rate_on < on).map(proof('exchange_rates'))),
    };
  };
  const prune = (on = CUTOFF, rows = proven(on)) => job({ action: 'prune_before', cutoff: on, rows });
  const snapshot = () => JSON.stringify(runtime.sheets.filter(sheet => sheet.name !== 'audit_access').map(sheet => [sheet.name, sheet.rows]));
  return { runtime, clock, post, ids, tx, stamp, tab, objects, balances, checkpointsAt, job, checkpoint, proven, prune, snapshot };
}

// A request that must be refused and must leave every tab exactly as it was.
function refusedUnchanged(world, send, error) {
  const before = world.snapshot();
  const response = send();
  assert.deepEqual([response.ok, response.error], [false, error], JSON.stringify(response));
  assert.equal(typeof response.message, 'string');
  assert.equal(world.snapshot(), before, 'a refused request wrote something');
  return response;
}

const spend = (ids, at, more = {}) => ({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '5', occurred_at: at, ...more });

test('the cut-off is the first day of the month three months before today\u2019s, in the home timezone', () => {
  const { runtime } = setup();
  const cutoffFor = runtime.ctx.cutoffFor_;
  assert.equal(cutoffFor('2026-12-21'), '2026-09-01');
  assert.equal(cutoffFor('2026-11-19'), '2026-08-01');
  assert.equal(cutoffFor('2027-02-15'), '2026-11-01');
  assert.equal(cutoffFor('2027-03-01'), '2026-12-01');
  assert.equal(cutoffFor('2027-01-31'), '2026-10-01');
  assert.equal(cutoffFor(''), '');
  // 00:10 on 1 March at home (London) is already March: the cut-off is 1 December.
  const march = setup({ now: '2027-03-01T00:10:00Z' });
  assert.equal(march.runtime.ctx.cutoffFor_(march.runtime.ctx.todayText_()), '2026-12-01');
  // Home in India: 19:00 UTC on 28 February is 00:30 on 1 March there.
  const india = setup({ now: '2027-02-28T19:00:00Z' });
  assert.equal(india.runtime.ctx.cutoffFor_(india.runtime.ctx.todayText_()), '2026-11-01');
  india.post({ action: 'update_setting', key: 'home_timezone', value: 'Asia/Kolkata' });
  assert.equal(india.runtime.ctx.cutoffFor_(india.runtime.ctx.todayText_()), '2026-12-01');
});

test('with no checkpoint yet nothing is frozen: a fresh sheet takes old dates, edits and deletes exactly as before', () => {
  const world = setup();
  const { runtime, post, ids, tx, stamp, tab } = world;
  assert.equal(runtime.ctx.currentCutoff_(), '');
  const old = post(spend(ids, '2026-06-02T10:00')).id;
  const row = runtime.ctx.findTransaction_(tx.julyPay);
  post({ action: 'update_transaction', id: tx.julyPay, expected_updated_at: stamp(tx.julyPay), subcategory_key: 'monthly-pay', to_account_id: ids.bank, to_amount: '2100.10', occurred_at: '2026-06-15T09:00', description: String(row.description) });
  post({ action: 'delete_transaction', id: old, expected_updated_at: stamp(old) });
  // Reading balances, months and settings never makes the checkpoints tab.
  runtime.get({ action: 'view_accounts' }); runtime.get({ action: 'view_settings' });
  assert.equal(tab('account_checkpoints'), undefined);
  const months = runtime.get({ action: 'view_months' }).data.months.map(option => option.month);
  assert.deepEqual(months, ['2026-11', '2026-08', '2026-07', '2026-06']);
  const sync = runtime.get({ action: 'view_settings' }).data.sync;
  assert.deepEqual(sync.rows.map(entry => [entry.label, entry.text]), [['Sheet holds from', 'The start: nothing has left it yet'], ['Transactions in the sheet', '8'], ['Frozen', 'Nothing yet'], ['Reports', 'None yet. All-time figures appear after the first sync.']]);
  assert.match(sync.due_text, /^The first sync that finds history before 1 Aug 2026 moves it out of the sheet/);
  assert.equal(runtime.get({ action: 'get_options' }).data.add_form.earliest_at, '');
  // The account's start can still be corrected.
  const account = runtime.get({ action: 'view_accounts' }).data.groups.flatMap(group => group.accounts).find(entry => entry.id === ids.rupees);
  assert.deepEqual(account.locked_fields, ['subtype_key', 'currency_code']);
  post({ action: 'update_account', id: ids.rupees, updated_at: account.updated_at, ...account.form, opening_balance: '35300' });
});

test('balance with a checkpoint of 1,000 at 1 August and +50, \u221220 after it is 1,030; what is before the checkpoint no longer counts', () => {
  const clock = { now: Date.parse('2026-11-19T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  runtime.post({ action: 'seed_lookups' });
  const id = runtime.post({ action: 'create_account', name: 'Bank', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-06-01', opening_balance: '400' }).data.id;
  const add = fields => assert.equal(runtime.post({ action: 'create_transaction', ...fields }).ok, true);
  add({ subcategory_key: 'monthly-pay', to_account_id: id, to_amount: '600', occurred_at: '2026-07-10T09:00' });
  add({ subcategory_key: 'monthly-pay', to_account_id: id, to_amount: '50', occurred_at: '2026-08-02T09:00' });
  add({ subcategory_key: 'groceries', from_account_id: id, from_amount: '20', occurred_at: '2026-08-03T09:00' });
  const balance = () => runtime.get({ action: 'check_balances' }).data.balances[0].balance;
  assert.equal(balance(), '1030.00');
  const sheet = runtime.ctx.checkpointsSheet_();
  runtime.ctx.appendObject_(sheet, runtime.ctx.stampCreate_({ account_id: id, checkpoint_on: '2026-08-01', balance: 1000 }));
  runtime.ctx.bumpDataVersion_();
  assert.equal(balance(), '1030.00');
  // Proof that it starts from the checkpoint: a different checkpoint moves it, the opening balance does not.
  sheet.rows[1][sheet.rows[0].indexOf('balance')] = 2000;
  runtime.ctx.bumpDataVersion_();
  assert.equal(balance(), '2030.00');
  const accounts = runtime.sheets.find(tab => tab.name === 'accounts');
  accounts.rows[1][accounts.rows[0].indexOf('opening_balance')] = 999999;
  runtime.ctx.bumpDataVersion_();
  assert.equal(balance(), '2030.00');
});

test('a transaction in the cut-off\u2019s first minute counts after the checkpoint, one a minute earlier before it; never both, never neither', () => {
  const world = setup();
  const { ids, balances, checkpointsAt, checkpoint, prune } = world;
  const before = balances();
  // 1000.10 + 2100.10 − 0.20 − 500 − 0.10 (23:59 on 31 July) = 2599.90; the 7.07 at 00:00 on 1 August is not in it.
  assert.equal(checkpointsAt(CUTOFF).find(entry => entry.account_id === ids.bank).balance, '2599.90');
  assert.equal(checkpoint().ok, true);
  assert.deepEqual(balances(), before);
  assert.equal(before[ids.bank], '2392.83');   // 2599.90 − 7.07 − 200
  assert.equal(prune().ok, true);
  assert.deepEqual(balances(), before);
});

test('write_checkpoints replaces every row in one write and changes no balance; the cut-off is then the date they carry', () => {
  const world = setup();
  const { runtime, ids, tab, objects, balances, checkpoint, job, checkpointsAt } = world;
  const before = balances();
  const response = checkpoint();
  // Since 0.47 a change also says which tabs it wrote to (`changed`), so the page forgets only what was made from them.
  assert.deepEqual(response, { ok: true, data: { checkpoint_on: CUTOFF, written: 3 }, changed: ['account_checkpoints'] });
  const rows = objects('account_checkpoints');
  assert.deepEqual(rows.map(row => [row.account_id, row.checkpoint_on, row.balance]), [[ids.bank, CUTOFF, 2599.9], [ids.rupees, CUTOFF, 87950.55], [ids.card, CUTOFF, -494.2]]);
  assert.ok(rows.every(row => /^[0-9a-f-]{36}$/.test(row.id) && row.created_at === row.updated_at && row.deleted_at === ''));
  assert.equal(runtime.ctx.currentCutoff_(), CUTOFF);
  assert.deepEqual(balances(), before);
  // A second write of the same date is one write, leaves no old row behind and changes nothing.
  const writes = tab('account_checkpoints').writes;
  assert.equal(job({ action: 'write_checkpoints', checkpoint_on: CUTOFF, checkpoints: checkpointsAt(CUTOFF).slice().reverse() }).ok, true);
  assert.equal(tab('account_checkpoints').writes, writes + 1);
  assert.equal(objects('account_checkpoints').length, 3);
  assert.ok(objects('account_checkpoints').every(row => !rows.some(old => old.id === row.id)));
  assert.deepEqual(balances(), before);
});

test('write_checkpoints refuses, and writes nothing, anything that is not a true checkpoint', () => {
  const world = setup();
  const { ids, job, checkpointsAt, checkpoint } = world;
  const good = checkpointsAt(CUTOFF);
  const send = (on, checkpoints) => () => job({ action: 'write_checkpoints', checkpoint_on: on, checkpoints });
  // A balance one penny out would change what the account shows.
  const wrong = good.map(entry => (entry.account_id === ids.card ? { ...entry, balance: '-494.21' } : entry));
  assert.match(refusedUnchanged(world, send(CUTOFF, wrong), 'checkpoint_mismatch').message, /^The checkpoint would change the balance of Card, so nothing was written\.$/);
  // An account with history before the date left out: the prune would lose its July.
  assert.match(refusedUnchanged(world, send(CUTOFF, good.filter(entry => entry.account_id !== ids.rupees)), 'checkpoint_mismatch').message, /Rupees/);
  for (const [on, list] of [
    ['2026-08-02', good], ['2026-09-01', good], ['2026-13-01', good], ['', good],       // not a first of the month; later than today allows; not a date
    [CUTOFF, []], [CUTOFF, 'x'], [CUTOFF, [null]],
    [CUTOFF, [...good, good[0]]],                                                        // an account twice
    [CUTOFF, [...good, { account_id: '00000000-0000-4000-8000-000000000001', balance: '1.00' }]],
    [CUTOFF, good.map(entry => ({ ...entry, balance: Number(entry.balance) }))],         // a number, not exact text
    [CUTOFF, good.map(entry => ({ ...entry, balance: '1.005' }))],
  ]) refusedUnchanged(world, send(on, list), 'checkpoint_invalid');
  assert.equal(checkpoint().ok, true);
  // The cut-off never moves back, and an account that has a checkpoint is never dropped.
  refusedUnchanged(world, send('2026-07-01', checkpointsAt('2026-07-01')), 'checkpoint_invalid');
  refusedUnchanged(world, send(CUTOFF, good.filter(entry => entry.account_id !== ids.card)), 'checkpoint_invalid');
});

test('create dated before the cut-off: history_frozen, nothing written, and the message says to record an adjustment dated today', () => {
  const world = setup();
  const { runtime, ids, checkpoint } = world;
  assert.equal(checkpoint().ok, true);
  for (const at of ['2026-07-31T23:59', '2026-07-01T09:00', '2026-07-31']) {
    const response = refusedUnchanged(world, () => runtime.post(spend(ids, at, { payee_name: 'A New Payee', beneficiaries: ['rohit', 'reena'] })), 'history_frozen');
    assert.equal(response.message, 'History before 1 Aug 2026 is frozen: it has left the sheet and is kept in Postgres. To correct it, record an adjustment dated today, with the reason in its description.');
  }
  // The first minute of the cut-off is inside the window.
  assert.equal(runtime.post(spend(ids, '2026-08-01T00:00')).ok, true);
  // The correction the message asks for is accepted and moves the balance.
  const adjust = runtime.post({ action: 'create_transaction', subcategory_key: 'balance-decrease', from_account_id: ids.bank, from_amount: '9.99', occurred_at: '2026-11-19T12:00', description: 'July shop was never recorded' });
  assert.equal(adjust.ok, true);
  assert.equal(adjust.data.balances[0].balance, '2377.84');
  assert.match(runtime.ctx.errorMessage_('history_frozen'), /adjustment dated today/);
});

test('an edit that moves a transaction to before the cut-off, and an edit or delete of one already before it: history_frozen', () => {
  const world = setup();
  const { runtime, ids, tx, stamp, checkpoint } = world;
  assert.equal(checkpoint().ok, true);
  const edit = (id, fields) => runtime.post({ action: 'update_transaction', id, expected_updated_at: stamp(id), ...fields });
  // From August into July.
  refusedUnchanged(world, () => edit(tx.firstMinute, { subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '7.07', occurred_at: '2026-07-31T23:59' }), 'history_frozen');
  // Already in July: not its amount, not its date (even into the window), not a delete; a deleted one stays deleted.
  refusedUnchanged(world, () => edit(tx.julyCard, { subcategory_key: 'eating-out', from_account_id: ids.card, from_amount: '32', occurred_at: '2026-07-06T20:00' }), 'history_frozen');
  refusedUnchanged(world, () => edit(tx.julyCard, { subcategory_key: 'eating-out', from_account_id: ids.card, from_amount: '31', occurred_at: '2026-08-06T20:00' }), 'history_frozen');
  refusedUnchanged(world, () => runtime.post({ action: 'delete_transaction', id: tx.julyCard, expected_updated_at: stamp(tx.julyCard) }), 'history_frozen');
  // Inside the window everything still works.
  assert.equal(edit(tx.firstMinute, { subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '8.07', occurred_at: '2026-08-01T00:00' }).ok, true);
  assert.equal(runtime.post({ action: 'delete_transaction', id: tx.augRepay, expected_updated_at: stamp(tx.augRepay) }).ok, true);
});

test('the three job actions are refused from the app\u2019s credentials: a session alone is not enough, and nothing is written', () => {
  const world = setup();
  const { runtime, checkpointsAt, proven } = world;
  const bodies = [
    { action: 'write_checkpoints', checkpoint_on: CUTOFF, checkpoints: checkpointsAt(CUTOFF) },
    { action: 'prune_before', cutoff: CUTOFF, rows: proven() },
    { action: 'write_rates', sets: [{ rate_on: '2026-11-17', rates: { GBP: '70.5', INR: '8200.1' } }] },
  ];
  for (const body of bodies) {
    // What the app can send: its session, with no secret, a wrong one, or a guess at its shape.
    for (const extra of [{}, { job_secret: '' }, { job_secret: 'x'.repeat(SECRET.length) }, { job_secret: SECRET + 'x' }, { job_secret: [SECRET] }, { job_secret: true }]) {
      refusedUnchanged(world, () => runtime.post({ ...body, ...extra }), 'job_only');
    }
    // No session at all, even with the secret; and never as a GET, where a secret would sit in an address.
    assert.equal(runtime.anon.post({ ...body, job_secret: SECRET }).error, 'auth');
    assert.equal(runtime.get({ action: body.action, job_secret: SECRET }).error, 'unknown_action');
  }
  assert.equal(world.objects('account_checkpoints').length, 0);
  assert.ok(runtime.logs.every(line => !line.includes(SECRET)));
  // Until the secret is set on the server, or while it is too short to be one, nobody can call them.
  for (const secret of [null, 'short']) {
    const bare = setup({ secret });
    for (const body of bodies) refusedUnchanged(bare, () => bare.runtime.post({ ...body, job_secret: secret ?? '' }), 'job_not_setup');
  }
});

test('prune_before with a date different from the checkpoints, or with no checkpoints at all, is refused and removes nothing', () => {
  const world = setup();
  const { job, proven, checkpoint } = world;
  const send = (cutoff, rows = proven(cutoff)) => () => job({ action: 'prune_before', cutoff, rows });
  // Before any checkpoint exists.
  refusedUnchanged(world, send(CUTOFF), 'prune_not_checkpointed');
  assert.equal(checkpoint().ok, true);
  for (const cutoff of ['2026-09-01', '2026-07-01', '2026-08-02', '2026-11-19', '', 'soon']) refusedUnchanged(world, send(cutoff, proven('2026-12-31')), 'prune_not_checkpointed');
  // One checkpoint row carrying another date is enough to refuse.
  const sheet = world.tab('account_checkpoints');
  const at = sheet.rows[0].indexOf('checkpoint_on');
  sheet.rows[2][at] = '2026-07-01';
  world.runtime.ctx.bumpDataVersion_();
  refusedUnchanged(world, send(CUTOFF), 'prune_not_checkpointed');
  refusedUnchanged(world, send('2026-07-01'), 'prune_not_checkpointed');
});

test('prune_before removes nothing unless every row it would remove is proven to be in Postgres with the same updated_at', () => {
  const world = setup();
  const { runtime, tx, job, proven, checkpoint, tab } = world;
  assert.equal(checkpoint().ok, true);
  const good = proven();
  const send = rows => () => job({ action: 'prune_before', cutoff: CUTOFF, rows });
  const without = (name, id) => ({ ...good, [name]: Object.fromEntries(Object.entries(good[name]).filter(([key]) => key !== id)) });
  refusedUnchanged(world, send(undefined), 'prune_not_verified');
  refusedUnchanged(world, send({}), 'prune_not_verified');
  // One transaction, one beneficiary row or one rate missing from the proof.
  refusedUnchanged(world, send(without('transactions', tx.julyCard)), 'prune_not_verified');
  refusedUnchanged(world, send(without('transactions', tx.julyGone)), 'prune_not_verified');   // deleted rows are removed too, so they are proven too
  refusedUnchanged(world, send(without('transaction_beneficiaries', Object.keys(good.transaction_beneficiaries)[0])), 'prune_not_verified');
  refusedUnchanged(world, send(without('exchange_rates', Object.keys(good.exchange_rates)[0])), 'prune_not_verified');
  // Postgres has the row, but as it was before a change the job has not seen.
  refusedUnchanged(world, send({ ...good, transactions: { ...good.transactions, [tx.julyPay]: { ...good.transactions[tx.julyPay], updated_at: '2026-11-19T11:00:00.000Z' } } }), 'prune_not_verified');
  // The proof as the job sent it before it carried the values: an updated_at alone proves nothing now.
  refusedUnchanged(world, send({ ...good, transactions: Object.fromEntries(Object.entries(good.transactions).map(([id, proof]) => [id, proof.updated_at])) }), 'prune_not_verified');
  // A row changed by hand in the sheet after the proof was made.
  const sheet = tab('transactions');
  const row = sheet.rows.find(cells => cells[sheet.rows[0].indexOf('id')] === tx.julyMove);
  const was = row[sheet.rows[0].indexOf('updated_at')];
  row[sheet.rows[0].indexOf('updated_at')] = '2026-11-19T12:30:00.000Z';
  runtime.ctx.bumpDataVersion_();
  refusedUnchanged(world, send(good), 'prune_not_verified');
  row[sheet.rows[0].indexOf('updated_at')] = was;
  runtime.ctx.bumpDataVersion_();
  // The same proof with the offset written another way is the same instant.
  const plus = Object.fromEntries(Object.entries(good.transactions).map(([id, proof]) => [id, { ...proof, updated_at: proof.updated_at.replace('Z', '+00:00') }]));
  assert.equal(job({ action: 'prune_before', cutoff: CUTOFF, rows: { ...good, transactions: plus } }).ok, true);
});

test('prune_before refuses when removing the rows would change a balance', () => {
  const world = setup();
  const { runtime, ids, job, proven, checkpoint, tab } = world;
  assert.equal(checkpoint().ok, true);
  // By hand in the sheet: a July row now names an account that has no checkpoint.
  const sheet = tab('transactions');
  const row = sheet.rows.find(cells => cells[sheet.rows[0].indexOf('id')] === world.tx.julyCard);
  row[sheet.rows[0].indexOf('from_account_id')] = ids.fresh;
  runtime.ctx.bumpDataVersion_();
  const response = refusedUnchanged(world, () => job({ action: 'prune_before', cutoff: CUTOFF, rows: proven() }), 'prune_would_change_balance');
  assert.equal(response.message, 'Removing history before 1 Aug 2026 would change the balance of Fresh, so nothing was removed.');
});

test('prune: July is gone from the sheet, deleted rows and beneficiary rows with it; every balance is the same to the penny; every screen still answers', () => {
  const world = setup();
  const { runtime, ids, tx, objects, balances, checkpoint, prune, tab } = world;
  const before = balances();
  const worth = runtime.get({ action: 'view_accounts' }).data.net_worth.amount;
  assert.equal(checkpoint().ok, true);
  const response = prune();
  // Since 0.47 a change also says what it wrote to (`changed`): a prune moves every tab's version, so everything.
  assert.deepEqual(response, { ok: true, data: { cutoff: CUTOFF, removed: { transaction_beneficiaries: 5, transactions: 6, exchange_rates: 4 }, live_transactions: 5 }, changed: ['*'] });
  assert.deepEqual(objects('transactions').map(row => row.id), [tx.firstMinute, tx.augRepay, tx.novShop]);
  // Every spend carries who it was for: the two August and November spends keep theirs.
  assert.deepEqual(objects('transaction_beneficiaries').map(row => row.transaction_id), [tx.firstMinute, tx.novShop, tx.novShop]);
  // Rates: the latest set on or before the cut-off stays, so 1 August still finds a rate.
  assert.deepEqual([...new Set(objects('exchange_rates').map(row => row.rate_on))], ['2026-07-30', '2026-11-16']);
  assert.equal(runtime.ctx.rateOn_('GBP', '2026-08-01'), 68.9);
  // Rows that stay were never rewritten: only whole rows were deleted.
  assert.ok(tab('transactions').deletes >= 1);
  assert.deepEqual(balances(), before);
  assert.deepEqual(before, { [ids.bank]: '2392.83', [ids.rupees]: '87950.55', [ids.card]: '-294.20', [ids.fresh]: '195.80' });
  assert.equal(runtime.get({ action: 'view_accounts' }).data.net_worth.amount, worth);
  for (const action of ['view_home', 'view_accounts', 'view_debts', 'view_payees', 'view_recurring', 'view_budget', 'view_transactions', 'get_options', 'view_settings']) {
    assert.equal(runtime.get({ action, month: '2026-11' }).ok, true, action);
  }
  assert.equal(runtime.get({ action: 'view_home', month: '2026-11' }).data.net_worth.amount, worth);
  // A second prune finds nothing and removes nothing.
  const again = prune();
  assert.deepEqual(again.data.removed, { transaction_beneficiaries: 0, transactions: 0, exchange_rates: 0 });
  assert.deepEqual(balances(), before);
});

test('a tab whose every row is before the cut-off can be emptied; a set dated on the cut-off lets every earlier rate go', () => {
  const world = setup();
  const { runtime, post, ids, objects, checkpoint, prune, balances } = world;
  // No August, no November: only July is left in the transactions tab.
  for (const id of [world.tx.firstMinute, world.tx.augRepay, world.tx.novShop]) post({ action: 'delete_transaction', id, expected_updated_at: world.stamp(id) });
  const sheet = world.tab('transactions');
  const at = sheet.rows[0].indexOf('occurred_at');
  sheet.rows.slice(1).forEach(row => { if (row[at] >= '2026-08') row[at] = '2026-07-25T10:00:00'; });
  const rates = runtime.ctx.ratesSheet_();
  for (const [code, rate] of [['GBP', 69.5], ['INR', 7950.1]]) runtime.ctx.appendObject_(rates, runtime.ctx.stampCreate_({ rate_on: CUTOFF, currency_code: code, rate, source: 'script' }));
  runtime.ctx.bumpDataVersion_();
  const before = balances();
  assert.equal(checkpoint().ok, true);
  assert.equal(prune().ok, true);
  assert.equal(objects('transactions').length, 0);
  assert.deepEqual(world.tab('transactions').rows.length, 1);
  assert.deepEqual([...new Set(objects('exchange_rates').map(row => row.rate_on))], ['2026-11-16', CUTOFF]);
  assert.deepEqual(balances(), before);
  // The emptied tab still takes a new entry.
  assert.equal(runtime.post(spend(ids, '2026-11-19T10:00')).ok, true);
});

test('after a checkpoint: opening_balance and tracking_from cannot change (account_in_use), nor type and currency; the rest still can', () => {
  const world = setup();
  const { runtime, ids, checkpoint, prune } = world;
  assert.equal(checkpoint().ok, true);
  assert.equal(prune().ok, true);
  const find = id => runtime.get({ action: 'view_accounts' }).data.groups.flatMap(group => group.accounts).find(entry => entry.id === id);
  // Rupees has no transaction left in the sheet at all, and is still in use.
  const rupees = find(ids.rupees);
  assert.deepEqual(rupees.locked_fields, ['subtype_key', 'currency_code', 'tracking_from', 'opening_balance']);
  assert.match(rupees.locked_reason, /^Fixed: older history has left the sheet\./);
  const update = (account, changes) => runtime.post({ action: 'update_account', id: account.id, updated_at: account.updated_at, ...account.form, ...changes });
  assert.match(refusedUnchanged(world, () => update(rupees, { opening_balance: '35201' }), 'account_in_use').message, /^Tracking from and the opening balance are fixed/);
  refusedUnchanged(world, () => update(rupees, { tracking_from: '2026-05-01' }), 'account_in_use');
  refusedUnchanged(world, () => update(rupees, { currency_code: 'GBP' }), 'account_in_use');
  refusedUnchanged(world, () => update(rupees, { subtype_key: 'current' }), 'account_in_use');
  assert.equal(update(rupees, { name: 'Rupee savings', institution: 'HDFC' }).ok, true);
  // An account with no checkpoint (opened inside the window) is as it was.
  const fresh = find(ids.fresh);
  assert.deepEqual(fresh.locked_fields, ['subtype_key', 'currency_code']);
  assert.equal(update(fresh, { opening_balance: '260' }).ok, true);
});

test('view_months offers only months on or after the cut-off; Settings and the add form say where the window starts', () => {
  const world = setup();
  const { runtime, checkpoint } = world;
  const months = () => runtime.get({ action: 'view_months' }).data.months.map(option => option.month);
  assert.deepEqual(months(), ['2026-11', '2026-08', '2026-07']);
  assert.equal(checkpoint().ok, true);
  // Before the prune as well as after: July is no longer a month the sheet shows.
  assert.deepEqual(months(), ['2026-11', '2026-08']);
  const data = runtime.get({ action: 'view_settings' }).data;
  assert.deepEqual(data.sync.rows.map(entry => [entry.label, entry.text]), [
    ['Sheet holds from', '1 Aug 2026'], ['Transactions in the sheet', '8'], ['Frozen', 'Anything before 1 Aug 2026 cannot be added, edited or deleted'], ['Reports', 'None yet. All-time figures appear after the first sync.']]);
  assert.equal(data.sync.due_text, '');
  assert.deepEqual([data.sync.window.cutoff, data.sync.window.next_cutoff, data.sync.window.due], [CUTOFF, CUTOFF, false]);
  assert.equal(data.sync.window.older.held_text, 'This month is no longer in the sheet. It is held in Postgres, read-only.');
  assert.equal(data.rates.as_of, '2026-11-16');
  assert.equal(runtime.get({ action: 'get_options' }).data.add_form.earliest_at, '2026-08-01T00:00');
  // A month later the next sync is due to move the cut-off, and Settings says so.
  world.clock.now = Date.parse('2026-12-01T00:30:00Z');
  const later = runtime.get({ action: 'view_settings', token: runtime.ctx.createSession_().token }).data.sync;
  assert.equal(later.due_text, 'A new month has started since the last sync: the next sync moves the cut-off to 1 Sep 2026.');
  assert.match(later.modes.phone.text, /the current month and the three before it/);
});

test('write_rates adds whole sets for days that have none, as source local, in one write; a day that has a set gets nothing', () => {
  const world = setup();
  const { runtime, job, objects, tab } = world;
  const set = (rate_on, rates = { GBP: '70.12345678', INR: '8200.1' }) => ({ rate_on, rates });
  const writes = tab('exchange_rates').writes;
  const response = job({ action: 'write_rates', sets: [set('2026-11-17'), set('2026-11-16', { GBP: '1', INR: '1' }), set('2026-11-19')] });
  // Since 0.47 a change also says which tabs it wrote to (`changed`), so the page forgets only what was made from them.
  assert.deepEqual(response, { ok: true, data: { added: ['2026-11-17', '2026-11-19'], rows: 4, skipped: 1 }, changed: ['exchange_rates'] });
  assert.equal(tab('exchange_rates').writes, writes + 1);
  const added = objects('exchange_rates').filter(row => row.source === 'local');
  assert.deepEqual(added.map(row => [row.rate_on, row.currency_code, row.rate]), [
    ['2026-11-17', 'GBP', 70.12345678], ['2026-11-17', 'INR', 8200.1],
    ['2026-11-19', 'GBP', 70.12345678], ['2026-11-19', 'INR', 8200.1]]);
  assert.ok(added.every(row => /^[0-9a-f-]{36}$/.test(row.id) && row.updated_at !== '' && row.deleted_at === ''));
  // The set that was there on the 16th is untouched: never overwritten.
  assert.deepEqual(objects('exchange_rates').filter(row => row.rate_on === '2026-11-16').map(row => [row.currency_code, row.rate, row.source]), [['GBP', 70.01, 'script'], ['INR', 8210.4, 'script']]);
  // Run twice: the second adds 0 and writes nothing.
  const before = world.snapshot();
  assert.deepEqual(job({ action: 'write_rates', sets: [set('2026-11-17'), set('2026-11-19')] }).data, { added: [], rows: 0, skipped: 2 });
  assert.equal(world.snapshot(), before);
  // The header note about old rates is gone once today has a set.
  assert.equal(runtime.get({ action: 'view_settings' }).data.header.note, '');
});

test('write_rates refuses a set that is not whole, a rate that is not a rate, and a day that has not happened; nothing is written', () => {
  const world = setup();
  const { job } = world;
  const whole = { GBP: '70.1', INR: '8200.1' };
  const good = { rate_on: '2026-11-17', rates: whole };
  for (const sets of [
    'x', [null], [{ rate_on: '2026-11-18' }],
    [good, { rate_on: '2026-11-18', rates: { GBP: '70.1' } }],                         // INR missing: the day is all or nothing, and so is the request
    [good, { rate_on: '2026-11-18', rates: { ...whole, USD: '80' } }],                  // a currency the lists do not have
    [good, { rate_on: '2026-11-18', rates: { ...whole, GBP: '0' } }],
    [good, { rate_on: '2026-11-18', rates: { ...whole, GBP: 70.1 } }],                  // a number, not exact text
    [good, { rate_on: '2026-11-18', rates: { ...whole, GBP: '70.123456789' } }],        // nine places
    [good, { rate_on: '2026-11-18', rates: { ...whole, GBP: '=1+1' } }],
    [good, { rate_on: '2026-11-20', rates: whole }],                                    // tomorrow
    [good, { rate_on: '2026-11-31', rates: whole }],
    [good, good],
  ]) refusedUnchanged(world, () => job({ action: 'write_rates', sets }), 'rates_invalid');
});

// ── The proof by content, and a prune that stops part-way (version 0.18) ──────

test('a row changed by hand in the sheet, its updated_at left alone, refuses the prune: the message names the tab and the id, never a value', () => {
  const world = setup();
  const { runtime, tx, job, proven, checkpoint, tab, objects } = world;
  assert.equal(checkpoint().ok, true);
  const good = proven();
  const cell = (name, id, column) => { const sheet = tab(name); return { row: sheet.rows.find(cells => cells[sheet.rows[0].indexOf('id')] === id), at: sheet.rows[0].indexOf(column) }; };
  const change = (name, id, column, value) => { const { row, at } = cell(name, id, column); const was = row[at]; row[at] = value; runtime.ctx.bumpDataVersion_(); return () => { row[at] = was; runtime.ctx.bumpDataVersion_(); }; };
  const split = objects('transaction_beneficiaries').find(row => row.transaction_id === tx.julyShop);
  const rate = objects('exchange_rates').find(row => row.rate_on < CUTOFF && Object.prototype.hasOwnProperty.call(good.exchange_rates, row.id));
  const cases = [
    ['transactions', tx.julyCard, 'description', 'Secret dinner 4411'],     // free text: no balance moves, no stamp moves
    ['transactions', tx.julyCard, 'subcategory_key', 'groceries'],
    ['transactions', tx.julyGone, 'description', 'x'],                       // a deleted row is compared too
    ['transaction_beneficiaries', split.id, 'share_percent', 60],
    ['transaction_beneficiaries', split.id, 'beneficiary_key', 'aryan'],
    ['exchange_rates', rate.id, 'rate', Number(rate.rate) + 0.5],
  ];
  for (const [name, id, column, value] of cases) {
    const undo = change(name, id, column, value);
    const response = refusedUnchanged(world, () => job({ action: 'prune_before', cutoff: CUTOFF, rows: good }), 'prune_row_differs');
    assert.match(response.message, new RegExp('The row ' + id + ' of the ' + name + ' tab is not the same in the sheet and in Postgres \\(' + column + '\\)'));
    assert.equal(response.message.split(id).join('').includes(String(value)), false, 'the message carries a value');   // the id is random: it may hold the same digits
    assert.equal(JSON.stringify(runtime.logs).includes('Secret dinner'), false, 'a log line carries a value');
    undo();
  }
  // What Postgres holds differs (the job read the sheet before the hand edit).
  const stale = { ...good, transactions: { ...good.transactions, [tx.julyPay]: { ...good.transactions[tx.julyPay], values: { ...good.transactions[tx.julyPay].values, to_amount: '2100.11' } } } };
  refusedUnchanged(world, () => job({ action: 'prune_before', cutoff: CUTOFF, rows: stale }), 'prune_row_differs');
  // A column only one side knows, or values missing altogether.
  const { description, ...fewer } = good.transactions[tx.julyPay].values;
  refusedUnchanged(world, () => job({ action: 'prune_before', cutoff: CUTOFF, rows: { ...good, transactions: { ...good.transactions, [tx.julyPay]: { ...good.transactions[tx.julyPay], values: fewer } } } }), 'prune_row_differs');
  refusedUnchanged(world, () => job({ action: 'prune_before', cutoff: CUTOFF, rows: { ...good, transactions: { ...good.transactions, [tx.julyPay]: { ...good.transactions[tx.julyPay], values: { ...good.transactions[tx.julyPay].values, colour: 'red' } } } } }), 'prune_row_differs');
  refusedUnchanged(world, () => job({ action: 'prune_before', cutoff: CUTOFF, rows: { ...good, transactions: { ...good.transactions, [tx.julyPay]: { updated_at: good.transactions[tx.julyPay].updated_at } } } }), 'prune_row_differs');
  // Untouched, the same proof prunes.
  assert.equal(job({ action: 'prune_before', cutoff: CUTOFF, rows: good }).ok, true);
});

test('the proof compares values, not how a cell happens to be held: a number as text, a float with noise, a date cell', () => {
  const world = setup();
  const text = world.runtime.ctx.proofText_;
  assert.deepEqual([text(20, 'money'), text('20', 'money'), text('20.00', 'money'), text(68.420000000000002, 'money'), text('', 'money'), text(null, 'money')], ['20.00', '20.00', '20.00', '68.42', '', '']);
  assert.deepEqual([text(70.12345678, 'rate'), text('70.5', 'rate'), text(50, 'number'), text('33.34', 'number'), text(33.330000000000005, 'number'), text(0, 'number')], ['70.12345678', '70.50000000', '50', '33.34', '33.33', '0']);
  assert.deepEqual([text('2026-07-01', 'date'), text(new Date(Date.UTC(2026, 6, 1)), 'date'), text('2026-07-01T09:00:00', 'wall'), text('ABC-DEF ', 'uuid'), text('', 'uuid')], ['2026-07-01', '2026-07-01', '2026-07-01T09:00:00', 'abc-def', '']);
  assert.deepEqual([text(' Tesco ', 'text'), text('   ', 'text'), text('', 'text'), text(7, 'text')], [' Tesco ', '', '', '7']);
  assert.equal(text('abc', 'money'), 'abc');   // unreadable: compared as it is, so it differs
});

test('transactions are removed first: a prune that stops part-way leaves beneficiary rows without a transaction, never the other way round, and the next prune removes them', () => {
  const world = setup();
  const { runtime, tx, job, proven, checkpoint, tab, objects, balances } = world;
  assert.equal(checkpoint().ok, true);
  const before = balances();
  const good = proven();
  // The beneficiary rows cannot be removed this time (Apps Script stopped, or Sheets failed).
  const splits = tab('transaction_beneficiaries');
  const real = splits.deleteRows.bind(splits);
  splits.deleteRows = () => { throw new Error('Service Spreadsheets failed'); };
  const failed = job({ action: 'prune_before', cutoff: CUTOFF, rows: good });
  assert.deepEqual([failed.ok, failed.error], [false, 'request_failed']);
  splits.deleteRows = real;
  assert.equal(objects('transactions').some(row => String(row.occurred_at).slice(0, 10) < CUTOFF), false, 'the transactions went');
  const left = new Set(objects('transactions').map(row => row.id));
  const orphans = objects('transaction_beneficiaries').filter(row => !left.has(row.transaction_id));
  assert.equal(orphans.length, Object.keys(good.transaction_beneficiaries).length, 'their beneficiary rows are still there');
  assert.equal(orphans.filter(row => row.transaction_id === tx.julyShop).length, 2);
  // Every screen still answers and no balance moved.
  assert.deepEqual(balances(), before);
  for (const action of ['view_home', 'view_transactions', 'view_payees', 'view_accounts']) assert.equal(runtime.get({ action }).ok, true, action);
  // A transaction in the window keeps its split throughout.
  assert.equal(objects('transaction_beneficiaries').filter(row => row.transaction_id === tx.novShop).length, 2);

  // The next sync: the rows left behind are candidates, and are proven like any other.
  const candidates = runtime.ctx.pruneCandidates_(CUTOFF);
  assert.deepEqual(candidates.transaction_beneficiaries.map(row => row.id).sort(), orphans.map(row => row.id).sort());
  refusedUnchanged(world, () => job({ action: 'prune_before', cutoff: CUTOFF, rows: {} }), 'prune_not_verified');
  const next = job({ action: 'prune_before', cutoff: CUTOFF, rows: { transactions: {}, transaction_beneficiaries: good.transaction_beneficiaries, exchange_rates: good.exchange_rates } });
  assert.equal(next.ok, true, JSON.stringify(next));
  assert.deepEqual(next.data.removed, { transactions: 0, transaction_beneficiaries: orphans.length, exchange_rates: candidates.exchange_rates.length });
  assert.equal(objects('transaction_beneficiaries').some(row => !left.has(row.transaction_id)), false);
  assert.equal(objects('transaction_beneficiaries').filter(row => row.transaction_id === tx.novShop).length, 2);
  assert.deepEqual(balances(), before);
});

test('the data version moves before the first row is removed, so a prune cut short leaves no cached screen showing rows that have gone', () => {
  const world = setup();
  const { runtime, job, proven, checkpoint, tab } = world;
  assert.equal(checkpoint().ok, true);
  const stored = () => Number(runtime.props.store.get('DATA_VERSION'));
  const before = stored();
  const seen = [];
  for (const name of ['transactions', 'transaction_beneficiaries', 'exchange_rates']) {
    const sheet = tab(name), real = sheet.deleteRows.bind(sheet);
    sheet.deleteRows = (start, count) => { seen.push(stored()); return real(start, count); };
  }
  assert.equal(job({ action: 'prune_before', cutoff: CUTOFF, rows: proven() }).ok, true);
  assert.ok(seen.length > 0);
  assert.ok(seen.every(version => version > before), 'a row was removed while cached screens were still current');
  // A prune with nothing to remove moves it once (the router), not twice.
  const idle = stored();
  assert.equal(job({ action: 'prune_before', cutoff: CUTOFF, rows: {} }).ok, true);
  assert.equal(stored(), idle + 1);
});
