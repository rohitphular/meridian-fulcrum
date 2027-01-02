// Production-readiness fixes (version 0.18), server side: typed text stays
// text, a draft is saved once, one execution reads the data version and the
// settings once, a damaged header is never parked, totals are rounded row by
// row, and the audit log goes by header name. The prune proof is in
// window-backend.cjs, sign-in in sign-in-backend.cjs.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { test } = require('node:test');
const { gasRuntime, Sheet, typedValue } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');   // a Monday; London is on GMT
// What a person may well type, and Sheets would turn into something else.
const TYPED = ['March 2026', '7/11', '007', '1e5', '50%', '10:30', 'TRUE', '12 Dec', '£5', '1,000', '3.50', 'false'];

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
  const ids = { bank: add(runtime, { name: 'Example Bank' }), rupees: add(runtime, { name: 'HDFC', subtype_key: 'savings', currency_code: 'INR' }) };
  return { runtime, clock, ids, post };
}
function add(runtime, fields) {
  const response = runtime.post({ action: 'create_account', name: 'Account', institution: '', subtype_key: 'current', currency_code: 'GBP',
    ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields });
  assert.equal(response.ok, true, JSON.stringify(response));
  return response.data.id;
}
const tab = (runtime, name) => runtime.sheets.find(sheet => sheet.name === name);
const objects = (runtime, name) => { const [headers, ...rows] = tab(runtime, name).rows; return rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]]))); };
const spend = (ids, fields = {}) => ({ action: 'create_transaction', occurred_at: '2026-12-20T18:30', subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '20.00', ...fields });
const ok = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
const UUID = n => '0f8fad5b-d9cb-469f-a165-70867728950' + n;

// ── 1. Typed text stays text ──────────────────────────────────────────────────

test('the stand-in sheet reads an unmarked string as Sheets would: dates, numbers, percentages, times and booleans', () => {
  assert.equal(typedValue('March 2026') instanceof Date, true);
  assert.equal(typedValue('7/11') instanceof Date, true);
  assert.deepEqual([typedValue('007'), typedValue('1e5'), typedValue('50%'), typedValue('TRUE'), typedValue('false')], [7, 100000, 0.5, true, false]);
  assert.equal(typeof typedValue('10:30'), 'object');
  // What the app's own values look like is left alone, as are ordinary words.
  for (const text of ['Tesco', 'groceries', 'Europe/London', 'credit-card', 'GBP', '0f8fad5b-d9cb-469f-a165-70867728950e']) assert.equal(typedValue(text), text);
});

test('a description, place or payee that looks like a date, a number, a time or TRUE is stored and shown exactly as typed', () => {
  const { runtime, ids, post } = setup();
  for (const text of TYPED) ok(post(spend(ids, { description: text, area: text, city: text, country: text, payee_name: text })));
  const rows = objects(runtime, 'transactions');
  for (const column of ['description', 'area', 'city', 'country']) assert.deepEqual(rows.map(row => row[column]), TYPED, column);
  assert.deepEqual(objects(runtime, 'payees').map(row => row.name), TYPED);
  const listed = runtime.get({ action: 'view_transactions', month: '2026-12' }).data.days.flatMap(day => day.rows);
  assert.deepEqual(listed.map(row => row.title).sort(), TYPED.slice().sort());
  for (const row of listed) assert.equal(row.line.endsWith(' · ' + row.title), true, row.line);   // the description, as typed
  assert.deepEqual(runtime.get({ action: 'view_payees' }).data.rows.map(row => row.name).sort(), TYPED.slice().sort());

  // The same name typed again is the same payee, never a second one.
  for (const text of TYPED) ok(post(spend(ids, { payee_name: text })));
  assert.equal(objects(runtime, 'payees').length, TYPED.length);
  assert.deepEqual(runtime.get({ action: 'view_payees' }).data.rows.map(row => row.used), TYPED.map(() => 2));
  // Searching for what was typed finds it.
  assert.equal(runtime.get({ action: 'view_transactions', month: '2026-12', q: 'march 2026' }).data.count, 2);
});

test('without the text columns the same save loses what was typed (the stand-in sheet would catch a regression)', () => {
  const { runtime, ids, post } = setup();
  vm.runInContext("function cellValue_(value) { return typeof value === 'string' && /^[=+\\-@']/.test(value) ? \"'\" + value : value; }", runtime.ctx);
  ok(post(spend(ids, { description: 'March 2026' })));
  assert.notEqual(objects(runtime, 'transactions')[0].description, 'March 2026');
});

test('every other free-text field keeps what was typed: accounts, valuations, recurring, payee details, beneficiaries', () => {
  const { runtime, ids, post } = setup();
  for (const text of ['March 2026', '007', 'TRUE']) {
    const id = add(runtime, { name: text, institution: text, subtype_key: 'stocks-shares' });
    ok(post({ action: 'create_valuation', account_id: id, valued_on: '2026-12-01', value: '5', note: text }));
    const account = objects(runtime, 'accounts').find(row => row.id === id);
    assert.deepEqual([account.name, account.institution], [text, text]);
  }
  assert.deepEqual(objects(runtime, 'account_valuations').map(row => row.note), ['March 2026', '007', 'TRUE']);
  ok(post({ action: 'create_recurring', name: '10:30', subcategory_key: 'groceries', from_account_id: ids.bank, amount: '5', frequency: 'monthly', day_of_month: '1', start_on: '2026-12-01', payee_name: '1e5' }));
  assert.equal(objects(runtime, 'recurring_transactions')[0].name, '10:30');
  const payee = objects(runtime, 'payees').find(row => row.name === '1e5');
  assert.notEqual(payee, undefined);
  ok(post({ action: 'update_payee', id: payee.id, expected_updated_at: runtime.ctx.isoText_(payee.updated_at), name: '50%', area: '7/11', payee_type_key: '', channel: '', beneficiary_key: '', linked_account_id: '' }));
  const after = objects(runtime, 'payees').find(row => row.id === payee.id);
  assert.deepEqual([after.name, after.area], ['50%', '7/11']);
  // A beneficiary's key is made from its name: `7-11` would be a date too.
  const made = ok(post({ action: 'create_beneficiary', beneficiary_value: '7/11' }));
  const person = objects(runtime, 'beneficiaries').find(row => row.beneficiary_value === '7/11');
  assert.equal(typeof person.beneficiary_key, 'string', JSON.stringify(made));
  assert.equal(runtime.get({ action: 'get_options' }).data.beneficiaries.some(row => row.beneficiary_value === '7/11' && row.beneficiary_key === person.beneficiary_key), true);
});

test('machine values are written as before: no apostrophe on a key, an id, a stamp or an amount', () => {
  const { runtime, ids, post } = setup();
  const guard = runtime.ctx.cellValue_;
  assert.deepEqual([guard('March 2026', 'description'), guard('Tesco', 'name'), guard('', 'name'), guard(7, 'name'), guard(true, 'notes')], ["'March 2026", "'Tesco", '', 7, true]);
  assert.deepEqual([guard('2026-12-20T18:30:00', 'occurred_at'), guard('groceries', 'subcategory_key'), guard('2026-12-21T12:00:00.000Z', 'updated_at'), guard('=1', 'subcategory_key')],
    ['2026-12-20T18:30:00', 'groceries', '2026-12-21T12:00:00.000Z', "'=1"]);
  ok(post(spend(ids, { description: 'Tesco' })));
  const [row] = objects(runtime, 'transactions');
  assert.deepEqual([row.occurred_at, row.subcategory_key, row.from_amount, row.timezone, row.description], ['2026-12-20T18:30:00', 'groceries', 20, 'Europe/London', 'Tesco']);
});

// ── 2. A draft is saved once ──────────────────────────────────────────────────

test('create_transaction with a request_id that is already a row answers with that row and writes nothing', () => {
  const { runtime, ids, post } = setup();
  const first = ok(post(spend(ids, { request_id: UUID('a'), payee_name: 'Tesco', beneficiaries: ['rohit', 'reena'] })));
  assert.equal(first.already_saved, undefined);
  assert.equal(objects(runtime, 'transactions')[0].request_id, UUID('a'));
  const before = JSON.stringify(runtime.sheets.map(sheet => [sheet.name, sheet.rows]));
  // The answer was lost; Save is pressed again, even with the form changed since.
  const again = ok(post(spend(ids, { request_id: UUID('a').toUpperCase(), payee_name: 'Tesco', from_amount: '99', beneficiaries: ['rohit', 'reena'] })));
  assert.equal(JSON.stringify(runtime.sheets.map(sheet => [sheet.name, sheet.rows])), before, 'the second save wrote something');
  assert.deepEqual([again.id, again.already_saved], [first.id, true]);
  assert.match(again.message, /^Already saved\. /);
  assert.equal(again.message.replace('Already saved.', 'Saved.'), first.message.replace(' New payee \u201cTesco\u201d added.', ''));
  assert.deepEqual(again.transaction, first.transaction);
  assert.deepEqual(again.balances, first.balances);
  assert.deepEqual([again.payee.id, again.payee.name, again.payee.created], [first.payee.id, 'Tesco', false]);
  assert.deepEqual(again.beneficiaries, first.beneficiaries);
  assert.equal(objects(runtime, 'transactions').length, 1);
  assert.equal(objects(runtime, 'payees').length, 1);
  assert.equal(objects(runtime, 'transaction_beneficiaries').length, 2);
  assert.equal(runtime.ctx.balanceOf_(objects(runtime, 'accounts').find(row => row.id === ids.bank)), -20);
});

test('a new request_id, or none, saves a new transaction; one that is not a UUID is refused and nothing is written', () => {
  const { runtime, ids, post } = setup();
  ok(post(spend(ids, { request_id: UUID('a') })));
  ok(post(spend(ids, { request_id: UUID('b') })));
  ok(post(spend(ids)));
  ok(post(spend(ids, { request_id: '' })));
  assert.deepEqual(objects(runtime, 'transactions').map(row => row.request_id), [UUID('a'), UUID('b'), '', '']);
  for (const bad of ['1', 'not-a-uuid', UUID('a') + '0', '=1+1', 7]) {
    const response = post(spend(ids, { request_id: bad }));
    assert.deepEqual([response.ok, response.error], [false, 'request_id_invalid'], String(bad));
    assert.ok(response.message.length > 0 && !response.message.includes('_'));
  }
  assert.equal(objects(runtime, 'transactions').length, 4);
  // A deleted transaction's id does not block the draft from being saved again.
  const [row] = objects(runtime, 'transactions');
  ok(post({ action: 'delete_transaction', id: row.id, expected_updated_at: runtime.ctx.isoText_(row.updated_at) }));
  assert.equal(ok(post(spend(ids, { request_id: UUID('a') }))).already_saved, undefined);
  assert.equal(objects(runtime, 'transactions').filter(r => r.deleted_at === '').length, 4);
});

test('a transactions tab made before request_id gets the column where it belongs, each row\u2019s values under their own headers', () => {
  const first = setup();
  ok(first.post(spend(first.ids, { description: 'Before' })));
  // The tab as version 0.17 left it: no request_id column.
  const sheet = tab(first.runtime, 'transactions');
  const at = sheet.rows[0].indexOf('request_id');
  sheet.rows = sheet.rows.map(row => row.filter((_, i) => i !== at));
  sheet.columns = sheet.rows[0].length;                    // the grid ends at the last header
  const old = sheet.rows.map(row => row.slice());
  first.runtime.ctx.bumpDataVersion_();
  ok(first.post(spend(first.ids, { description: 'After', request_id: UUID('c') })));
  assert.equal(first.runtime.sheets.some(s => s.name.startsWith('old_')), false);
  assert.deepEqual(sheet.rows[0].filter(name => name !== 'request_id'), old[0]);
  assert.equal(sheet.rows[0].indexOf('request_id'), at);
  assert.deepEqual(sheet.rows[1].filter((_, i) => i !== at), old[1]);
  const rows = objects(first.runtime, 'transactions');
  assert.deepEqual(rows.map(row => [row.description, row.request_id ?? '']), [['Before', ''], ['After', UUID('c')]]);
  assert.equal(ok(first.post(spend(first.ids, { request_id: UUID('c') }))).already_saved, true);
});

// ── 3. One execution reads the data version and the settings once ────────────

test('a list of several hundred foreign-currency rows reads the data version once, not once per row', () => {
  const { runtime, ids, post } = setup();
  ok(post(spend(ids, { from_account_id: ids.rupees, from_amount: '50', payee_name: 'Shop' })));
  // Three hundred more rows straight into the tab, as a long month would have.
  const sheet = tab(runtime, 'transactions');
  const headers = sheet.rows[0], model = sheet.rows[1];
  for (let i = 0; i < 300; i++) {
    const row = model.slice();
    row[headers.indexOf('id')] = 'row-' + i;
    row[headers.indexOf('request_id')] = '';
    sheet.rows.push(row);
  }
  runtime.ctx.bumpDataVersion_();
  for (const action of ['view_transactions', 'view_payees', 'view_home']) {
    const before = runtime.props.counts.reads;
    const data = ok(runtime.get({ action, month: '2026-12' }));
    const reads = runtime.props.counts.reads - before;
    assert.ok(reads <= 3, action + ' read Script Properties ' + reads + ' times');
    if (action === 'view_transactions') assert.equal(data.count, 301);
  }
});

test('the settings tab is read once per execution, and a change made in the same execution is seen', () => {
  const { runtime } = setup();
  const sheet = tab(runtime, 'settings') || runtime.ctx.settingsSheet_();
  let reads = 0;
  const values = sheet.getDataRange.bind(sheet);
  sheet.getDataRange = () => { reads++; return values(); };
  runtime.ctx.newExecution_();
  for (let i = 0; i < 50; i++) runtime.ctx.settingValue_('display_currency');
  runtime.ctx.settingValue_('home_timezone');
  assert.equal(reads, 1);
  // A write forgets the copy, so the same execution reads the new value.
  ok(runtime.post({ action: 'update_setting', key: 'display_currency', value: 'INR' }));
  runtime.ctx.newExecution_();
  assert.equal(runtime.ctx.settingValue_('display_currency'), 'INR');
  runtime.ctx.updateSetting_({ key: 'display_currency', value: 'GBP' });
  assert.equal(runtime.ctx.settingValue_('display_currency'), 'GBP', 'a write in the same execution is seen at once');
});

test('the data version: one read per execution, a bump reads the stored value again and the copy follows it', () => {
  const { runtime } = setup();
  const ctx = runtime.ctx;
  ctx.newExecution_();
  const start = runtime.props.counts.reads;
  const version = ctx.dataVersion_();
  for (let i = 0; i < 100; i++) ctx.dataVersion_();
  assert.equal(runtime.props.counts.reads - start, 1);
  // Another execution moved it on meanwhile: a bump never goes backwards.
  runtime.props.store.set('DATA_VERSION', String(version + 5));
  assert.equal(ctx.dataVersion_(), version, 'this execution keeps the version it started with');
  assert.equal(ctx.bumpDataVersion_(), version + 6);
  assert.equal(ctx.dataVersion_(), version + 6);
  assert.equal(runtime.props.store.get('DATA_VERSION'), String(version + 6));
  // The next request starts afresh.
  runtime.props.store.set('DATA_VERSION', String(version + 9));
  assert.equal(runtime.get({ action: 'ping' }).ok, true);
  assert.equal(ctx.dataVersion_(), version + 9);
});

// ── 10. A damaged header is never parked ──────────────────────────────────────

test('a Ledger tab whose header was damaged by hand is not renamed: the request fails with a clear sentence and nothing is written', () => {
  const { runtime, ids, post } = setup();
  ok(post(spend(ids, { description: 'Kept' })));
  const sheet = tab(runtime, 'transactions');
  const at = sheet.rows[0].indexOf('from_account_id');
  sheet.rows[0][at] = 'from account';                      // a key column renamed by hand
  runtime.ctx.bumpDataVersion_();
  const before = JSON.stringify(runtime.sheets.map(s => [s.name, s.rows]));
  const version = runtime.ctx.dataVersion_();
  for (const send of [() => runtime.get({ action: 'view_transactions', month: '2026-12' }), () => runtime.get({ action: 'view_home' }), () => post(spend(ids))]) {
    const response = send();
    assert.deepEqual([response.ok, response.error], [false, 'sheet_header_damaged'], JSON.stringify(response));
    assert.match(response.message, /transactions tab/);
    assert.match(response.message, /from_account_id/);
  }
  assert.equal(JSON.stringify(runtime.sheets.map(s => [s.name, s.rows])), before, 'a refused request wrote or renamed something');
  assert.equal(runtime.sheets.some(s => s.name.startsWith('old_')), false);
  assert.equal(runtime.lock.attempts, runtime.lock.releases, 'the lock is released');
  assert.equal(runtime.logs.some(line => /error=sheet_header_damaged sheet=transactions/.test(JSON.stringify(line))), true);
  assert.ok(runtime.ctx.dataVersion_() >= version);
  // Put back, everything works again and the row is still there.
  sheet.rows[0][at] = 'from_account_id';
  runtime.ctx.bumpDataVersion_();
  assert.equal(ok(runtime.get({ action: 'view_transactions', month: '2026-12' })).count, 1);
});

test('only a tab without Ledger\u2019s own columns is the old app\u2019s: that one is still set aside', () => {
  // The old app's tabs had id and updated_at, never deleted_at.
  const old = new Sheet('transactions', [['id', 'date', 'amount', 'updated_at'], ['t1', '2025-01-01', 5, '2025-01-01T00:00:00Z']]);
  const runtime = gasRuntime({ clock: { now: NOON }, sheets: [old], properties: { LEDGER_COLUMN_ORDER: '1.14' } });
  runtime.post({ action: 'seed_lookups' });
  // A read writes nothing (0.47): the first change that writes a transaction sets the tab aside.
  assert.equal(runtime.get({ action: 'view_months' }).ok, true);
  assert.equal(old.name, 'transactions');
  ok(runtime.post(spend({ bank: add(runtime, {}) })));
  assert.equal(old.name, 'old_transactions');
  assert.deepEqual(old.rows[1], ['t1', '2025-01-01', 5, '2025-01-01T00:00:00Z']);
});

// ── 11. Totals rounded row by row ─────────────────────────────────────────────

test('Transactions and Payees add each row after rounding it to the penny, so their totals are Home\u2019s', () => {
  const { runtime, ids, post } = setup();
  // ₹50 is £0.4348: three of them are £1.29 row by row, £1.30 if added first.
  for (let i = 0; i < 3; i++) ok(post(spend(ids, { from_account_id: ids.rupees, from_amount: '50', payee_name: 'Shop' })));
  const home = ok(runtime.get({ action: 'view_home', month: '2026-12' })).tiles.find(tile => tile.key === 'spending').amount;
  assert.equal(home, '1.29');
  assert.equal(ok(runtime.get({ action: 'view_transactions', month: '2026-12' })).totals.spending.amount, home);
  assert.equal(ok(runtime.get({ action: 'view_payees' })).rows[0].spent, home);
});

// ── The audit log by header name ──────────────────────────────────────────────

test('the audit log is read and written by header name: columns in another order, and one the app does not know, change nothing', () => {
  const PIN = '482915', SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', IP = '203.0.113.7';
  // As the old app might have left it: another order, an extra column.
  const header = ['locked_at', 'is_locked', 'comment', 'ip', 'failure_count', 'city', 'country', 'user_agent', 'first_seen', 'last_seen', 'total_attempts', 'success_count', 'last_failed_at'];
  const sheet = new Sheet('audit_access', [header, ['', true, 'mine', '198.51.100.9', 9, '', '', '', '', '', 9, 0, '']]);
  const clock = { now: Date.UTC(2026, 11, 21, 12, 0, 10) };
  const runtime = gasRuntime({ clock, signedIn: false, sheets: [sheet], properties: { MERIDIAN_FULCRUM_PIN: PIN, MERIDIAN_FULCRUM_SECRET: SECRET, TOTP_ENABLED: 'true' } });
  const code = () => runtime.ctx.generateTotp(runtime.ctx.base32Decode(SECRET), Math.floor(clock.now / 30000));
  const verify = (fields = {}) => runtime.anon.post({ action: 'verify', pin: PIN, totp: code(), ip: IP, city: 'Leeds', country: 'United Kingdom', ua: '=agent 007', ...fields });
  const row = ip => { const cells = sheet.rows.find(r => r[header.indexOf('ip')] === ip); return cells ? Object.fromEntries(header.map((name, i) => [name, cells[i]])) : null; };

  assert.equal(verify({ ip: '198.51.100.9' }).error, 'locked', 'the lock is found under its header, wherever it is');
  assert.equal(verify({ pin: 'x' }).error, 'auth');
  assert.equal(verify({ pin: 'x' }).error, 'auth');
  assert.deepEqual(Array.from(sheet.rows[0]), header, 'the header row is not rewritten');
  let entry = row(IP);
  assert.deepEqual([entry.ip, entry.city, entry.country, entry.user_agent, entry.total_attempts, entry.success_count, entry.failure_count, entry.is_locked, entry.comment],
    [IP, 'Leeds', 'United Kingdom', '=agent 007', 2, 0, 2, false, '']);
  assert.equal(sheet.formulas, 0);
  assert.equal(verify({ pin: 'x' }).error, 'auth');
  entry = row(IP);
  assert.deepEqual([entry.failure_count, entry.is_locked, entry.locked_at], [3, true, new Date(clock.now).toISOString()]);
  runtime.cache.store.clear();
  assert.equal(verify().error, 'locked');
  // Cleared by hand, under its header.
  sheet.rows.find(r => r[header.indexOf('ip')] === IP)[header.indexOf('is_locked')] = false;
  assert.equal(verify().ok, true);
  entry = row(IP);
  assert.deepEqual([entry.failure_count, entry.success_count, entry.total_attempts, entry.is_locked], [0, 1, 4, false]);
  assert.equal(row('198.51.100.9').comment, 'mine', 'another address\u2019s row is untouched');
});
