// Version 0.35, server side: what went wrong in the app is logged to the tab
// client_errors with nothing of the user's in it, the tab is treated as the
// audit log is (kept by a reset, left out of a restore and of the sync), and
// Settings is given a card about it in the server's words.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const NOON = Date.parse('2026-12-21T12:00:00Z');
const COLUMNS = ['logged_at', 'occurred_at', 'app_version', 'section', 'action', 'kind', 'message', 'stack', 'viewport', 'online', 'user_agent'];
const REPORT = { action: 'log_client_error', message: 'TypeError: rows is undefined', stack: 'TypeError: rows is undefined\nat draw (/codebase/ledger/app/core/paint.js:52:9)', version: '0.35',
  section: 'home', during: 'view_home', kind: 'render', viewport: '375x812', online: true, agent: 'iPhone Safari', occurred_at: '2026-12-21T11:59:00.000Z' };

function world() {
  const clock = { now: NOON };
  const runtime = gasRuntime({ clock });
  const post = body => { clock.now += 1000; return runtime.post(body); };
  assert.equal(post({ action: 'seed_lookups' }).ok, true);
  return { runtime, post, clock };
}
const tab = runtime => runtime.sheets.find(sheet => sheet.name === 'client_errors') ?? null;
const plain = value => JSON.parse(JSON.stringify(value));
const rows = runtime => { const [headers, ...body] = tab(runtime).rows; return body.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]]))); };

test('a report is written whole to client_errors, under the lock and with a session, and changes no data version', () => {
  const { runtime, post } = world();
  assert.equal(tab(runtime), null);   // the tab is made by the first report, not before
  runtime.ctx.newExecution_();
  const version = runtime.ctx.dataVersion_();
  const response = post(REPORT);
  assert.deepEqual([response.ok, response.data], [true, { logged: true }]);
  assert.deepEqual(plain(tab(runtime).rows[0]), COLUMNS);   // a log: no id, no sync columns
  assert.deepEqual(rows(runtime), [{ logged_at: '2026-12-21T12:00:02.000Z', occurred_at: '2026-12-21T11:59:00.000Z', app_version: '0.35', section: 'home', action: 'view_home', kind: 'render',
    message: 'TypeError: rows is undefined', stack: 'TypeError: rows is undefined\nat draw (/codebase/ledger/app/core/paint.js:52:9)', viewport: '375x812', online: true, user_agent: 'iPhone Safari' }]);
  runtime.ctx.newExecution_();
  assert.equal(runtime.ctx.dataVersion_(), version);
  // Not for anyone: a session is needed, it is a POST, and it waits for the lock.
  assert.equal(runtime.anon.post(REPORT).error, 'auth');
  assert.equal(runtime.get(REPORT).error, 'unknown_action');
  runtime.lock.free = false;
  assert.equal(post(REPORT).error, 'busy_retry');
  runtime.lock.free = true;
  assert.equal(rows(runtime).length, 1);
  // The version is text in its cell: 0.30 does not become 0.3.
  post({ ...REPORT, version: '0.30', message: 'Another' });
  assert.equal(rows(runtime)[1].app_version, '0.30');
  assert.match(read('api/app-config.gs'), /const TEXT_COLUMNS = \[[^\]]*'app_version', 'message', 'stack'[^\]]*\]/);
});

test('every field is checked and capped, and whatever could be somebody\u2019s data is taken out again on the server', () => {
  const { runtime, post } = world();
  const nasty = {
    action: 'log_client_error',
    message: 'Cannot read "Rent to Mr O\u2019Brien 1,250.00" of asha.k@example.com at 7c9e6679-7425-40de-944b-e07fc1f90ae7 with eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9 and 4929123456781234 for \u00a31250.50, pin 4821',
    stack: 'Error: x\n    at save (https://owner.example/codebase/ledger/app/sections/add.js?token=abcdef123456&pin=4821#frag:120:14)\n' + 'y'.repeat(5000),
    version: '0.35<script>', section: 'Home; DROP', during: 'create_transaction&x=1', kind: 'made-up', viewport: '375 by 812', online: 'no',
    agent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15', occurred_at: 'yesterday',
    amount: '99.99', description: 'private', token_extra: 'secret', body: { from_amount: '12' },
  };
  assert.equal(post(nasty).ok, true);
  const row = rows(runtime)[0];
  assert.equal(row.message, 'Cannot read "[text]" of [email] at [id] with [long] and [n] for \u00a3[n], pin [n]');
  for (const gone of ['Rent', 'Brien', '1,250', 'asha', 'example.com', '7c9e6679', 'eyJ', '4929', '4821', 'token=', 'abcdef', 'owner.example', '#frag']) {
    assert.equal(JSON.stringify(row).includes(gone), false, gone);
  }
  assert.ok(row.stack.length <= 1200 && row.message.length <= 200);
  // What does not have the shape it must have is left empty, never stored as sent.
  assert.deepEqual([row.app_version, row.section, row.action, row.kind, row.viewport, row.online, row.user_agent, row.occurred_at], ['', '', '', 'error', '', true, '', '']);
  // Nothing but the named columns is ever written.
  assert.deepEqual(Object.keys(row), COLUMNS);
  assert.equal(JSON.stringify(tab(runtime).rows).includes('private') || JSON.stringify(tab(runtime).rows).includes('99.99') || JSON.stringify(tab(runtime).rows).includes('secret'), false);
  // A place in the app's own files survives; a message that is nothing but data does not make a row.
  assert.equal(runtime.ctx.scrubClientText_('at draw (/app/core/paint.js:52:9)', 200), 'at draw (/app/core/paint.js:52:9)');
  assert.equal(runtime.ctx.scrubClientText_("Cannot read properties of undefined (reading 'rows')", 200), "Cannot read properties of undefined (reading 'rows')");
  for (const empty of [undefined, null, '', '   ', 42, { a: 1 }, ['x']]) {
    const response = post({ action: 'log_client_error', message: empty });
    assert.deepEqual([response.ok, response.error, response.message], [false, 'client_error_invalid', 'That report could not be read, so nothing was logged.']);
  }
  assert.equal(rows(runtime).length, 1);
  assert.equal(post({ action: 'log_client_error', message: 'm'.repeat(5000) }).ok, true);
  assert.equal(rows(runtime)[1].message.length <= 200, true);
});

test('the tab keeps the newest 500 rows, and a tab that cannot be written never fails the app', () => {
  const { runtime, post } = world();
  const sheet = runtime.ctx.clientErrorsSheet_();
  for (let n = 0; n < 500; n++) sheet.rows.push(COLUMNS.map(name => (name === 'message' ? 'old ' + n : name === 'logged_at' ? '2026-12-01T00:00:00.000Z' : '')));
  assert.equal(post({ ...REPORT, message: 'the newest' }).ok, true);
  assert.equal(rows(runtime).length, 500);
  assert.deepEqual([rows(runtime)[0].message, rows(runtime)[499].message], ['old 1', 'the newest']);
  assert.match(read('api/app-config.gs'), /const CLIENT_ERRORS_KEEP\s*= 500;/);

  // The sheet refuses the write: the answer is still ok, and the log has a code and nothing else.
  const warned = [];
  const warn = runtime.ctx.console.warn;
  runtime.ctx.console.warn = line => warned.push(String(line));
  const append = sheet.appendRow, range = sheet.getRange;
  sheet.appendRow = () => { throw new Error('quota'); };
  sheet.getRange = () => { throw new Error('quota'); };
  let response;
  try { response = post({ ...REPORT, message: 'secret thing' }); } finally { sheet.appendRow = append; sheet.getRange = range; runtime.ctx.console.warn = warn; }
  assert.deepEqual([response.ok, response.data], [true, { logged: false }]);
  assert.deepEqual(warned, ['logClientError_: error=log_failed']);
  assert.equal(rows(runtime).length, 500);
  const source = read('api/client-errors-core.gs');
  assert.equal(/console\.(log|warn|error)\([^)]*(message|stack|body\.)/.test(source.replace(/row\.kind|row\.section/g, '')), false);
});

test('Settings is given the card in the server\u2019s words: a count for the last 7 days, the latest five, and Clear only when there is something', () => {
  const { runtime, post, clock } = world();
  const card = () => runtime.get({ action: 'view_settings' }).data.problems;
  assert.deepEqual(plain(card()), { title: 'App problems', list_label: 'The latest problems', hint: card().hint, count: 0, count_text: '', empty_text: 'No problems in the last 7 days.', rows: [], clear: null });
  assert.equal(tab(runtime), null);   // reading never makes the tab
  post(REPORT);
  let c = card();
  assert.deepEqual([c.count, c.count_text, c.rows.length], [1, '1 problem in the last 7 days.', 1]);
  assert.equal(c.rows[0].message, 'TypeError: rows is undefined');
  assert.match(c.rows[0].meta_text, /^Mon 21 Dec, 12:00 \u00b7 Version 0\.35 \u00b7 Home$/);
  assert.deepEqual(plain(c.clear), { label: 'Clear', ask: 'Clear the list of app problems? This cannot be undone.', yes_label: 'Yes, clear', no_label: 'Keep' });
  for (let n = 0; n < 6; n++) post({ ...REPORT, message: 'Problem ' + String.fromCharCode(65 + n), section: '' });
  c = card();
  assert.deepEqual([c.count, c.count_text, c.rows.length, c.rows[0].message], [7, '7 problems in the last 7 days.', 5, 'Problem F']);
  assert.match(c.rows[0].meta_text, /Before sign-in$/);
  // Eight days on: nothing recent, the old ones still listed and still clearable.
  // (The session has run out by then, so the card is asked for directly, and the clock put back.)
  clock.now += 8 * 86400000;
  c = plain(runtime.ctx.clientErrorsCard_('Europe/London'));
  assert.deepEqual([c.count, c.count_text, c.rows.length, c.clear !== null], [0, 'No problems in the last 7 days.', 5, true]);
  clock.now -= 8 * 86400000;

  // Clear empties the tab, keeps its header, says so, and is a change like any other.
  assert.equal(runtime.anon.post({ action: 'clear_client_errors' }).error, 'auth');
  runtime.ctx.newExecution_();
  const version = runtime.ctx.dataVersion_();
  const cleared = post({ action: 'clear_client_errors' });
  assert.deepEqual([cleared.ok, cleared.data], [true, { cleared: 7, message: 'The list of app problems was cleared.' }]);
  assert.deepEqual(plain(tab(runtime).rows), [COLUMNS]);
  runtime.ctx.newExecution_();
  assert.notEqual(runtime.ctx.dataVersion_(), version);
  assert.deepEqual(post({ action: 'clear_client_errors' }).data, { cleared: 0, message: 'There was nothing to clear.' });
  assert.deepEqual([card().count, card().clear], [0, null]);
});

test('client_errors is a log like audit_access: a reset keeps it, a restore and the sync never touch it, and no migration is needed', () => {
  const { runtime } = world();
  assert.deepEqual(plain(runtime.ctx.resetKeptTabs_()).slice(-2), ['audit_access', 'client_errors']);
  assert.equal(runtime.ctx.restoreTabs_().some(entry => entry.name === 'client_errors' || entry.name === 'audit_access'), false);
  // The jobs read tabs by name from their own list, and neither log is in it.
  const tables = read('jobs/database/tables.py');
  assert.equal(tables.includes('client_errors') || tables.includes('audit_access'), false);
  assert.equal(fs.readdirSync(path.join(ROOT, 'jobs/migrations')).some(name => /\.py$/.test(name) && /client_errors/.test(fs.readFileSync(path.join(ROOT, 'jobs/migrations', name), 'utf8'))), false);
  // It is made without sync columns, as the audit log is.
  assert.match(read('api/client-errors-core.gs'), /getOrCreateSheet\(CLIENT_ERRORS_SHEET, CLIENT_ERROR_COLUMNS, \{ sync: false \}\)/);
  // Logging is dispatched apart from the changes: under the lock, with no data version bumped.
  assert.match(read('api/app-router.gs'), /underLock_\(function\(\) \{ return log\(body\); \}, false\)|underLock_\([^\n]*false\)/);
});
