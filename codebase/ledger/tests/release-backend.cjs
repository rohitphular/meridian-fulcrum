// Release (task 18), server side: reset_data clears the test data and is off
// unless the owner has switched it on; and every error code the server can
// answer with has a sentence of its own.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime, API } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');
const CONFIRM = 'CLEAR ALL LEDGER DATA';
const ALLOWED = 'LEDGER_RESET_ALLOWED';
const EMPTIED = ['accounts', 'account_terms', 'account_valuations', 'payees', 'transactions', 'transaction_beneficiaries',
  'recurring_transactions', 'budgets', 'account_checkpoints', 'reconciliations', 'goals', 'reports'];
const KEPT = ['exchange_rates', 'settings', 'audit_access'];
const LOOKUPS = ['account_type_groups', 'scopes', 'category_kinds', 'category_groups', 'account_types', 'account_scopes', 'categories', 'currencies', 'beneficiaries'];

const tab = (runtime, name) => runtime.sheets.find(sheet => sheet.name === name);
const cells = runtime => Object.fromEntries(runtime.sheets.map(sheet => [sheet.name, JSON.stringify(sheet.rows)]));
const ok = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
// A lookup tab without the columns that differ on every seeding.
function lookupRows(runtime, name) {
  const [headers, ...rows] = tab(runtime, name).rows;
  const stamped = ['id', 'created_at', 'updated_at'];
  return rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]]).filter(([h]) => !stamped.includes(h))));
}

// A sheet with something in every tab reset_data deals with.
function world(properties = {}) {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock, properties: { LEDGER_JOB_SECRET: 'stand-in-job-secret-0123456789abcdef', ...properties } });
  const post = body => { clock.now += 1000; return runtime.post(body); };
  ok(post({ action: 'seed_lookups' }));
  const seed = Object.fromEntries(LOOKUPS.map(name => [name, lookupRows(runtime, name)]));
  const rates = runtime.ctx.ratesSheet_();
  [['2026-08-01', 'GBP', 68.1], ['2026-08-01', 'INR', 7800.5], ['2026-12-21', 'GBP', 68.42], ['2026-12-21', 'INR', 7868.3]].forEach(([rate_on, currency_code, rate]) => {
    clock.now += 1000;
    runtime.ctx.appendObject_(rates, runtime.ctx.stampCreate_({ rate_on, currency_code, rate, source: 'script' }));
  });
  runtime.ctx.bumpDataVersion_();
  const account = fields => ok(post({ action: 'create_account', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100',
    tracking_from: '2026-08-01', opening_balance: '0', ...fields })).id;
  const bank = account({ name: 'Northern Current', opening_balance: '500' });
  const card = account({ name: 'Blue Card', subtype_key: 'credit-card', opening_balance: '-40', terms: { interest_rate: '29.9', credit_limit: '500' } });
  const shares = account({ name: 'Shares', subtype_key: 'stocks-shares', opening_balance: '100' });
  ok(post({ action: 'create_valuation', account_id: shares, valued_on: '2026-12-01', value: '120', note: 'estimate' }));
  ok(post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: bank, from_amount: '12.50', occurred_at: '2026-08-05T10:00',
    payee_name: 'Corner Shop', beneficiaries: ['rohit', 'reena'] }));
  ok(post({ action: 'create_transaction', subcategory_key: 'monthly-pay', to_account_id: bank, to_amount: '900', occurred_at: '2026-12-01T09:00', payee_name: 'Acme Works' }));
  ok(post({ action: 'create_recurring', name: 'Pay', subcategory_key: 'monthly-pay', to_account_id: bank, amount: '900', frequency: 'monthly', day_of_month: '1', start_on: '2026-08-01' }));
  ok(post({ action: 'set_budget', subcategory_key: 'groceries', amount: '200', month: '2026-12' }));
  ok(post({ action: 'update_setting', key: 'display_currency', value: 'INR' }));
  // The bank account, found to agree with its statement (0.32).
  ok(post({ action: 'save_reconciliation', account_id: bank, statement_date: '2026-12-01', statement_balance: '1387.50' }));
  // A goal to save up, linked to the shares (0.33).
  ok(post({ action: 'create_goal', name: 'Rainy day', kind: 'save', account_id: shares, target_amount: '5000' }));
  // The lists as testing leaves them: a beneficiary added, a category retired by hand.
  ok(post({ action: 'create_beneficiary', beneficiary_value: 'Test Person' }));
  const categories = tab(runtime, 'categories');
  categories.rows[3][categories.rows[0].indexOf('is_active')] = false;
  // What a sync leaves: a checkpoint and a report.
  const secret = runtime.props.store.get('LEDGER_JOB_SECRET');
  ok(post({ action: 'write_checkpoints', job_secret: secret, checkpoint_on: '2026-09-01', checkpoints: [{ account_id: bank, balance: '487.50' }] }));
  ok(post({ action: 'write_reports', job_secret: secret, generated_at: '2026-12-21T11:00:00.000Z', reports: [{ report_key: 'monthly-summary', period: '2026-08', payload: { display_currency: 'GBP' } }] }));
  // A sign-in on record.
  runtime.ctx.auditSheet_().appendRow(['203.0.113.7', 'Leeds', 'United Kingdom', 'test', 'x', 'x', 1, 1, 0, '', false, '']);
  return { runtime, post, clock, seed, bank };
}

test('the sample world puts rows in every tab reset_data deals with', () => {
  const { runtime } = world();
  for (const name of [...EMPTIED, ...KEPT, ...LOOKUPS]) assert.ok(tab(runtime, name).rows.length > 1, name + ' has rows');
});

test('reset_data is refused without the confirmation words, with nothing changed', () => {
  const { runtime, post } = world({ [ALLOWED]: 'yes' });
  const before = cells(runtime), version = runtime.ctx.dataVersion_();
  for (const confirm of [undefined, '', 'yes', 'clear all ledger data', CONFIRM + ' ', ' ' + CONFIRM, true, [CONFIRM], { text: CONFIRM }]) {
    const response = post({ action: 'reset_data', confirm });
    assert.equal(response.ok, false, JSON.stringify(confirm));
    assert.equal(response.error, 'reset_not_confirmed');
    assert.match(response.message, /Nothing was cleared/);
  }
  assert.deepEqual(cells(runtime), before);
  assert.equal(runtime.props.store.get(ALLOWED), 'yes', 'a refusal does not use up the switch');
  runtime.ctx.newExecution_();
  assert.equal(runtime.ctx.dataVersion_(), version, 'a refusal does not move the data version');
});

test('reset_data is refused while the Script Property is not exactly yes, with nothing changed', () => {
  for (const value of [undefined, '', 'no', 'YES', 'Yes', 'true', ' yes', 'yes ']) {
    const { runtime, post } = world(value === undefined ? {} : { [ALLOWED]: value });
    const before = cells(runtime);
    const response = post({ action: 'reset_data', confirm: CONFIRM });
    assert.equal(response.ok, false, JSON.stringify(value));
    assert.equal(response.error, 'reset_not_allowed');
    assert.match(response.message, /LEDGER_RESET_ALLOWED/);
    assert.deepEqual(cells(runtime), before);
  }
});

test('reset_data needs a session, is a POST only, and waits for the lock', () => {
  const { runtime, post } = world({ [ALLOWED]: 'yes' });
  const before = cells(runtime);
  assert.equal(runtime.anon.post({ action: 'reset_data', confirm: CONFIRM }).error, 'auth');
  assert.equal(runtime.anon.post({ action: 'reset_data', confirm: CONFIRM, token: 'not-a-session' }).error, 'auth');
  assert.equal(runtime.get({ action: 'reset_data', confirm: CONFIRM }).error, 'unknown_action');
  runtime.lock.free = false;
  assert.equal(post({ action: 'reset_data', confirm: CONFIRM }).error, 'busy_retry');
  runtime.lock.free = true;
  assert.deepEqual(cells(runtime), before);
  assert.equal(runtime.props.store.get(ALLOWED), 'yes');
});

test('reset_data empties exactly the data tabs, keeps rates, settings and the audit log cell for cell, and puts the lists back to the seed', () => {
  const { runtime, post, seed } = world({ [ALLOWED]: 'yes' });
  const before = cells(runtime);
  const headers = Object.fromEntries(runtime.sheets.map(sheet => [sheet.name, sheet.rows[0].slice()]));
  const counts = Object.fromEntries(runtime.sheets.map(sheet => [sheet.name, sheet.rows.length - 1]));
  runtime.ctx.newExecution_();
  const version = runtime.ctx.dataVersion_();

  const data = ok(post({ action: 'reset_data', confirm: CONFIRM }));

  for (const name of EMPTIED) {
    assert.deepEqual(tab(runtime, name).rows, [headers[name]], name + ' holds its header row only');
    assert.equal(data.emptied[name], counts[name], name + ' reports the rows it lost');
  }
  for (const name of KEPT) assert.equal(JSON.stringify(tab(runtime, name).rows), before[name], name + ' is untouched');
  // client_errors (0.35) is a log like audit_access: named as kept, and made only when the app first reports a problem.
  assert.deepEqual(data.kept, [...KEPT, 'client_errors']);
  for (const name of LOOKUPS) {
    assert.deepEqual(tab(runtime, name).rows[0], headers[name], name + ' keeps its header row');
    assert.deepEqual(lookupRows(runtime, name), seed[name], name + ' equals the seed');
    assert.equal(data.emptied[name], counts[name]);
    assert.equal(data.seeded[name], seed[name].length);
  }
  // Nothing else exists, and nothing else was touched.
  assert.deepEqual(runtime.sheets.map(sheet => sheet.name).sort(), [...EMPTIED, ...KEPT, ...LOOKUPS].sort());
  // The test beneficiary is gone and the retired category is back in use.
  assert.equal(lookupRows(runtime, 'beneficiaries').some(row => row.beneficiary_value === 'Test Person'), false);
  assert.equal(lookupRows(runtime, 'categories').every(row => row.is_active === true), true);

  runtime.ctx.newExecution_();
  assert.ok(runtime.ctx.dataVersion_() > version, 'the data version moved');
  assert.equal(runtime.props.store.has(ALLOWED), false, 'the switch is off again');
  // Sign-in, the job secret and the display currency are as they were.
  assert.equal(runtime.props.store.get('LEDGER_JOB_SECRET'), 'stand-in-job-secret-0123456789abcdef');
  assert.equal(ok(runtime.get({ action: 'view_settings' })).header.display_currency, 'INR');
});

test('after reset_data the lists pass check_lookups, every screen is empty, and a second request is refused', () => {
  const { runtime, post } = world({ [ALLOWED]: 'yes' });
  ok(post({ action: 'reset_data', confirm: CONFIRM }));

  const check = ok(runtime.get({ action: 'check_lookups' }));
  assert.deepEqual(Object.keys(check.rows).sort(), LOOKUPS.slice().sort());
  assert.equal(ok(runtime.get({ action: 'view_accounts' })).groups.every(group => group.accounts.length === 0), true);
  assert.equal(ok(runtime.get({ action: 'view_transactions', month: '2026-12' })).count, 0);
  assert.equal(ok(runtime.get({ action: 'view_payees' })).rows.length, 0);
  assert.equal(ok(runtime.get({ action: 'get_options' })).accounts.length, 0);
  assert.equal(ok(runtime.get({ action: 'check_balances' })).balances.length, 0);
  assert.equal(runtime.get({ action: 'view_report', report_key: 'monthly-summary' }).error, 'report_missing');
  // Nothing is frozen any more: the checkpoint that set the cut-off has gone.
  assert.equal(ok(runtime.get({ action: 'view_settings' })).sync.window.cutoff, '');

  const after = cells(runtime);
  const again = post({ action: 'reset_data', confirm: CONFIRM });
  assert.equal(again.error, 'reset_not_allowed');
  assert.deepEqual(cells(runtime), after);
});

test('reset_data on a sheet that is already empty changes nothing but the lists\' ids, and real use can start', () => {
  const { runtime, post } = world({ [ALLOWED]: 'yes' });
  ok(post({ action: 'reset_data', confirm: CONFIRM }));
  runtime.props.store.set(ALLOWED, 'yes');
  const data = ok(post({ action: 'reset_data', confirm: CONFIRM }));
  for (const name of EMPTIED) assert.equal(data.emptied[name], 0);
  ok(runtime.get({ action: 'check_lookups' }));
  const id = ok(post({ action: 'create_account', name: 'First real account', institution: '', subtype_key: 'current', currency_code: 'GBP',
    ownership_percent: '100', tracking_from: '2026-12-01', opening_balance: '10' })).id;
  ok(post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: id, from_amount: '2.50', occurred_at: '2026-12-20T10:00' }));
  assert.equal(ok(runtime.get({ action: 'check_balances' })).balances[0].balance, '7.50');
});

test('reset_data stops before removing anything when a tab\'s header row has been damaged', () => {
  const { runtime, post } = world({ [ALLOWED]: 'yes' });
  const budgets = tab(runtime, 'budgets');
  budgets.rows[0][budgets.rows[0].indexOf('subcategory_key')] = 'subcategory';
  const before = cells(runtime);
  const response = post({ action: 'reset_data', confirm: CONFIRM });
  assert.equal(response.error, 'sheet_header_damaged');
  assert.deepEqual(cells(runtime), before);
  assert.equal(runtime.props.store.get(ALLOWED), 'yes');
});

test('the version is 0.19 or later', () => {
  const [major, minor] = gasRuntime({}).get({ action: 'ping' }).data.version.split('.').map(Number);
  assert.ok(major > 0 || minor >= 19);
});

test('reset_data logs what it did by count only, and the app has no way to send it', () => {
  const { runtime, post } = world({ [ALLOWED]: 'yes' });
  runtime.logs.length = 0;
  ok(post({ action: 'reset_data', confirm: CONFIRM }));
  const line = runtime.logs.find(entry => entry.startsWith('resetData_:'));
  assert.match(line, /^resetData_: tabs=27 rows=\d+$/);
  assert.equal(runtime.logs.some(entry => /Northern|Corner Shop|Acme/.test(entry)), false);
  const app = path.resolve(API, '../app');
  const sources = fs.readdirSync(app, { recursive: true }).filter(file => /\.(js|html)$/.test(String(file))).map(file => fs.readFileSync(path.join(app, String(file)), 'utf8'));
  assert.equal(sources.some(source => /reset_data|resetData|LEDGER_RESET/.test(source)), false);
});

// ── Every error code has a sentence ───────────────────────────────────────────

const SOURCES = fs.readdirSync(API).filter(file => file.endsWith('.gs')).sort().map(file => ({ file, text: fs.readFileSync(path.join(API, file), 'utf8') }));
// The places a code is written as a literal: `error: 'x'`, fail('x') and
// fail_('x'), knownFailure_('x', problems.push('x'), and the two the router
// returns from refuseUnlessSignedIn_.
const LITERALS = [/\berror:\s*'([a-z0-9_]+)'/g, /\bfail_?\('([a-z0-9_]+)'/g, /\bknownFailure_\('([a-z0-9_]+)'/g, /\bproblems\.push\('([a-z0-9_]+)'\)/g];
// The places a code is not a literal, each of which is fed only by the above.
const INDIRECT = ['code', 'problems[0]', 'error.ledgerFailure.error', "side + '_account_not_allowed'", "side + '_account_required'", "side + '_account_ineligible'"];

function serverCodes() {
  const codes = new Set(['locked', 'auth']);
  for (const { text } of SOURCES) {
    for (const pattern of LITERALS) for (const match of text.matchAll(pattern)) codes.add(match[1]);
    for (const match of text.matchAll(/error: side \+ '(_account_[a-z_]+)'/g)) { codes.add('from' + match[1]); codes.add('to' + match[1]); }
  }
  return [...codes].sort();
}

test('every place the server names an error code is one the list of codes is built from', () => {
  for (const { file, text } of SOURCES) {
    for (const match of text.matchAll(/\{\s*ok:\s*false,\s*error:\s*([^,}]+?)\s*[,}]/g)) {
      const expression = match[1];
      if (/^'[a-z0-9_]+'$/.test(expression)) continue;
      assert.ok(INDIRECT.includes(expression), `${file}: error: ${expression} is not a code the test can follow`);
    }
  }
  const router = SOURCES.find(source => source.file === 'app-router.gs').text;
  const gate = router.slice(router.indexOf('function refuseUnlessSignedIn_'), router.indexOf('function underLock_'));
  assert.deepEqual([...gate.matchAll(/return '([a-z_]+)';/g)].map(match => match[1]), ['locked', 'auth']);
});

test('every error code the server can answer with has a sentence of its own in errorMessage_', () => {
  const { ctx } = gasRuntime({});
  const codes = serverCodes();
  assert.ok(codes.length >= 90, 'the codes were found: ' + codes.length);
  for (const expected of ['stale_write', 'from_account_required', 'to_account_ineligible', 'lookup_icon_invalid', 'sheet_header_damaged', 'busy_retry', 'reset_not_allowed', 'account_name_taken']) {
    assert.ok(codes.includes(expected), expected + ' is among them');
  }
  // What errorMessage_ falls back to for a code it does not know.
  const made = code => { const text = code.replace(/_/g, ' '); return text.charAt(0).toUpperCase() + text.slice(1) + '.'; };
  assert.equal(ctx.errorMessage_('never_heard_of_it'), made('never_heard_of_it'));
  const missing = codes.filter(code => ctx.errorMessage_(code) === made(code));
  assert.deepEqual(missing, [], 'codes with no sentence in errorMessage_');
  for (const code of codes) {
    const sentence = ctx.errorMessage_(code);
    assert.match(sentence, /^[A-Z].*[.!?]$/s, code + ' reads as a sentence');
    if (code.includes('_')) assert.equal(sentence.includes(code), false, code + ' is not shown raw');
  }
});

test('a failure never leaves the server without a sentence, and never with the raw error', () => {
  const { anon, get, post } = gasRuntime({});
  for (const response of [anon.get({ action: 'ping' }), get({ action: 'nope' }), post({ action: 'nope' }), anon.post('{not json'), post({ action: 'reset_data' }),
    post({ action: 'create_account' }), post({ action: 'write_rates' })]) {
    assert.equal(response.ok, false);
    assert.match(response.message, /^[A-Z].*\.$/s);
    assert.equal(/Error|at \w+ \(|\.gs/.test(response.message), false);
  }
});
