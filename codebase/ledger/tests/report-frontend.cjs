// Version 0.35, browser side: what goes wrong in the app is noted for the
// owner with nothing of theirs in it. The scrubber is fed the worst inputs;
// the same error is sent once, a session sends at most ten, reports wait for
// sign-in and for the network, and reporting can never itself fail the app.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const { parse, all, byId, textOf } = require('./support/html-tree.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const { sectionSource } = require('./support/section-source.cjs');
const load = file => import(path.join(ROOT, file));
const settle = async (turns = 8) => { for (let n = 0; n < turns; n++) await new Promise(resolve => setImmediate(resolve)); };

// What must never be in a report, each inside a sentence an error could carry.
const NASTY = [
  ['an amount in quotes', 'Cannot parse "1,250.00"', ['1,250', '250']],
  ['a bare amount', 'Invalid amount 1250.5 for account 12345678', ['1250', '12345678']],
  ['a name with an apostrophe, double quoted', 'No payee "Mr O\u2019Brien & Sons"', ['Brien', 'Sons']],
  ['a name with an apostrophe, single quoted', "No payee 'Mr O'Brien' found", ['Brien', 'Mr O']],
  ['two quoted things, one a name of somebody', "Cannot read 'rows' of 'Asha Rent 950'", ['Asha', '950']],
  ['a description in curly quotes', 'Unexpected \u201Cweekly shop at Tesco\u201D', ['Tesco', 'weekly']],
  ['an email address', 'Sent to asha.k+ledger@example.co.uk failed', ['asha', 'example']],
  ['a uuid', 'Row 7c9e6679-7425-40de-944b-e07fc1f90ae7 missing', ['7c9e6679', 'e07fc1f90ae7']],
  ['a session token', 'token Zx81kd0AAbb92LLq0pPmN3v7QwErTy_u-88 rejected', ['Zx81kd0', 'QwErTy']],
  ['a JWT', 'bad eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV', ['eyJhbGci', 'SflKxw']],
  ['a PIN and a code', 'pin=4821 totp=123456', ['4821', '123456']],
  ['a card number with spaces', 'card 4929 1234 5678 1234 refused', ['4929', '5678', '1234']],
  ['an address with a query', 'Failed https://script.google.com/macros/s/AKfycbx_0123456789abcdefghij/exec?token=abc123def&pin=4821#x', ['AKfycbx', 'token=', 'abc123def', 'script.google.com', '4821']],
  ['a request body', 'Unexpected token in {"from_amount":"42.50","payee_name":"Tesco","description":"weekly shop"}', ['42.50', 'Tesco', 'weekly']],
  ['a date of birth', 'born 1984-03-17', ['1984']],
  ['a template string', 'bad value `Savings \u00a312,000`', ['Savings', '12,000']],
  ['control characters', 'a\u0000b\u0007c\u001Fd 9999', ['\u0000', '\u0007', '9999']],
];

test('the scrubber: amounts, names, descriptions, addresses, ids, tokens and PINs never survive it, here or on the server', async () => {
  const { scrub, scrubStack, MESSAGE_MAX, STACK_MAX } = await load('app/core/report.js');
  const runtime = gasRuntime({ clock: { now: Date.parse('2026-12-21T12:00:00Z') } });
  for (const [what, input, gone] of NASTY) {
    const out = scrub(input);
    for (const part of gone) assert.equal(out.includes(part), false, `${what}: ${JSON.stringify(part)} is still in ${JSON.stringify(out)}`);
    // The server's scrubber is the same rules: what the app sends comes out unchanged, and raw input comes out the same.
    assert.equal(runtime.ctx.scrubClientText_(input, MESSAGE_MAX), out, what);
    assert.equal(runtime.ctx.scrubClientText_(out, MESSAGE_MAX), out, what + ' (again)');
  }
  // What says where the code broke is kept.
  assert.equal(scrub("Cannot read properties of undefined (reading 'rows')"), "Cannot read properties of undefined (reading 'rows')");
  assert.equal(scrub("Cannot read 'days' of 'data.month'"), "Cannot read 'days' of 'data.month'");
  assert.equal(scrub('x is not a function at home.js:120:14'), 'x is not a function at home.js:120:14');
  assert.equal(scrubStack('TypeError: x\n    at draw (https://owner.example/codebase/ledger/app/core/paint.js?v=0.35:52:9)\n    at https://owner.example/codebase/ledger/app/main.js:10:3'),
    'TypeError: x\nat draw (/codebase/ledger/app/core/paint.js:52:9)\nat /codebase/ledger/app/main.js:10:3');
  // Capped, and never a throw whatever it is given.
  assert.equal(scrub('word '.repeat(500)).length <= MESSAGE_MAX, true);
  assert.equal(scrubStack(Array.from({ length: 80 }, (_, n) => 'at f' + n + ' (/app/a.js:1:1)').join('\n')).split('\n').length, 6);
  assert.equal(scrubStack('x'.repeat(10) + '\n' + 'at y (/app/b.js:1:1) '.repeat(400)).length <= STACK_MAX, true);
  const hostile = { toString() { throw new Error('no'); } };
  for (const value of [undefined, null, 42, {}, [], hostile, Symbol.iterator]) assert.equal(typeof scrub(value), 'string');
  for (const value of [undefined, null, 42, {}, hostile]) assert.equal(scrubStack(value), '');
});

test('a report is these ten fields and nothing else: no body, no answer, no address, and the device in two words', async () => {
  const { buildReport, coarseAgent, signature } = await load('app/core/report.js');
  const error = new TypeError('Cannot read "Rent 950" of undefined');
  error.stack = 'TypeError: Cannot read "Rent 950" of undefined\n    at _row (https://owner.example/app/sections/home.js?v=0.35:120:14)\n    at draw (https://owner.example/app/core/paint.js:52:9)';
  Object.assign(error, { body: { from_amount: '950' }, response: { rows: [1] }, token: 'tok' });
  const env = { version: '0.35', section: 'home', width: 375, height: 812, online: true, ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1', now: Date.parse('2026-12-21T12:00:00Z') };
  const entry = buildReport(error, { kind: 'render', during: 'view_home', amount: '12', anything: { else: 1 } }, env);
  assert.deepEqual(entry, { message: 'TypeError: Cannot read "[text]" of undefined', stack: 'TypeError: Cannot read "[text]" of undefined\nat _row (/app/sections/home.js:120:14)\nat draw (/app/core/paint.js:52:9)',
    version: '0.35', section: 'home', during: 'view_home', kind: 'render', viewport: '375x812', online: true, agent: 'iPhone Safari', occurred_at: '2026-12-21T12:00:00.000Z' });
  // What does not have its shape is left out, never passed on.
  const odd = buildReport('just text 12345', { kind: 'nope', section: 'Home<script>', during: 'x y' }, { version: '0.35-beta<', width: '375', ua: 12, online: false });
  assert.deepEqual([odd.message, odd.stack, odd.version, odd.section, odd.during, odd.kind, odd.viewport, odd.online, odd.agent], ['just text [n]', '', '', '', '', 'error', '', false, 'Other Other']);
  for (const thrown of [undefined, null, 0, {}, { message: 7 }, Object.create({ get message() { throw new Error('x'); } })]) assert.equal(buildReport(thrown, {}, env).message, 'Unknown error');
  assert.deepEqual(['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140.0 Safari/537.36', 'Mozilla/5.0 (Linux; Android 16) Chrome/140 Mobile Safari/537.36', 'Mozilla/5.0 (Windows NT 10.0) Gecko/20100101 Firefox/140.0', ''].map(coarseAgent),
    ['Mac Chrome', 'Android Chrome', 'Windows Firefox', 'Other Other']);
  assert.equal(signature(entry), signature(buildReport(error, { kind: 'render', during: 'view_home' }, { ...env, now: env.now + 5000 })));
});

// The module with a page around it: a window that takes listeners, a sender that records.
async function reporting({ locked = false, online = true } = {}) {
  const mod = await load('app/core/report.js');
  const { state } = await load('app/core/state.js');
  mod.resetReporting();
  state.locked = locked;
  state.section = 'home';
  const listeners = {}, sent = [];
  globalThis.addEventListener = (type, fn) => { (listeners[type] ??= []).push(fn); };
  globalThis.document = { addEventListener: (type, fn) => { (listeners['doc:' + type] ??= []).push(fn); } };
  globalThis.LEDGER_VERSION = '0.35';
  globalThis.innerWidth = 375; globalThis.innerHeight = 812;
  const nav = { onLine: online, userAgent: 'test' };
  Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true });
  const page = { mod, state, listeners, sent, nav, answer: () => ({ ok: true, data: { logged: true } }) };
  mod.initReporting(async entry => { sent.push(entry); return page.answer(entry); });
  return page;
}
const oops = (text, at = 1) => { const error = new Error(text); error.stack = `Error: ${text}\n    at f (/app/x.js:${at}:1)`; return error; };

test('the same error is sent once, a session sends at most ten, and the eleventh is dropped without a word', async () => {
  const p = await reporting();
  for (let n = 0; n < 5; n++) p.mod.report(oops('the same'), { kind: 'render', section: 'home' });
  await settle();
  assert.equal(p.sent.length, 1);
  assert.deepEqual(Object.keys(p.sent[0]).sort(), ['agent', 'during', 'kind', 'message', 'occurred_at', 'online', 'section', 'stack', 'version', 'viewport']);
  // The same words from another place are another error.
  p.mod.report(oops('the same', 2), { kind: 'render', section: 'home' });
  await settle();
  assert.equal(p.sent.length, 2);
  for (let n = 0; n < 30; n++) p.mod.report(oops('different ' + String.fromCharCode(97 + n)), {});
  await settle(40);
  assert.equal(p.sent.length, p.mod.SESSION_MAX);
  assert.equal(p.mod.SESSION_MAX, 10);
  assert.deepEqual(p.mod.waitingReports(), []);
});

test('before sign-in and while offline reports wait in memory, twenty at most, and go when someone is signed in and online', async () => {
  const p = await reporting({ locked: true });
  for (let n = 0; n < 25; n++) p.mod.report(oops('early ' + String.fromCharCode(97 + n)), {});
  await settle();
  assert.deepEqual([p.sent.length, p.mod.waitingReports().length, p.mod.QUEUE_MAX], [0, 20, 20]);
  // Signed in: lg:reload is how the app says so, and what waited goes (ten of it: the session's share).
  p.state.locked = false;
  for (const fn of p.listeners['doc:lg:reload']) fn({});
  await new Promise(resolve => setTimeout(resolve, 5));
  await settle(40);
  assert.equal(p.sent.length, 10);
  assert.deepEqual(p.mod.waitingReports(), []);

  // Offline: kept; back online: sent. A send that fails keeps the report for the next time.
  const q = await reporting({ online: false });
  q.mod.report(oops('offline one'), {});
  await settle();
  assert.deepEqual([q.sent.length, q.mod.waitingReports().length], [0, 1]);
  q.nav.onLine = true;
  q.answer = () => ({ ok: false, error: 'connection_error' });
  for (const fn of q.listeners.online) fn({});
  await settle();
  assert.deepEqual([q.sent.length, q.mod.waitingReports().length], [1, 1]);
  q.answer = () => ({ ok: true });
  for (const fn of q.listeners.online) fn({});
  await settle();
  assert.deepEqual([q.sent.length, q.mod.waitingReports().length], [2, 0]);
  // A report the server will never take is not kept for ever.
  q.answer = () => ({ ok: false, error: 'client_error_invalid' });
  q.mod.report(oops('refused'), {});
  await settle();
  assert.deepEqual(q.mod.waitingReports(), []);
  // Nothing is ever put on the device.
  assert.equal(/localStorage|sessionStorage|indexedDB|store\./.test(read('app/core/report.js')), false);
});

test('reporting never throws, shows nothing and is not waited for: whatever is thrown, and whatever the sender does', async () => {
  const p = await reporting();
  p.answer = () => { throw new Error('sender broke'); };
  const hostile = new Proxy({}, { get() { throw new Error('unreadable'); } });
  for (const thrown of [undefined, null, 0, '', 'text', {}, hostile, oops('fine'), Symbol('s')]) {
    assert.equal(p.mod.report(thrown, hostile), undefined);
    assert.equal(p.mod.report(thrown, null), undefined);
  }
  await settle();
  await assert.doesNotReject(p.mod.flushReports());
  // The window's two events are listened to, and an event with nothing in it is no report.
  assert.deepEqual(Object.keys(p.listeners).sort(), ['doc:lg:reload', 'error', 'online', 'unhandledrejection']);
  const q = await reporting();
  for (const fn of q.listeners.error) { fn({}); fn(null); fn({ message: '' }); }
  await settle();
  assert.equal(q.sent.length, 0);
  for (const fn of q.listeners.error) fn({ error: oops('uncaught'), message: 'Uncaught Error: uncaught' });
  for (const fn of q.listeners.unhandledrejection) fn({ reason: oops('rejected') });
  for (const fn of q.listeners.unhandledrejection) fn({ reason: { status: 500, body: 'Tesco 42.50' } });
  await settle();
  assert.deepEqual(q.sent.map(entry => [entry.kind, entry.message]), [['error', 'Error: uncaught'], ['rejection', 'Error: rejected'], ['rejection', 'Unknown error']]);
  const source = read('app/core/report.js');
  assert.equal(/showMsg|innerHTML|alert\(|console\./.test(source), false);
  assert.deepEqual(source.match(/^import .*$/gm), ["import { state } from './state.js';"]);
});

test('the app\u2019s own catches report: a screen that cannot be drawn, and an answer that cannot be read, with the request\u2019s name and nothing of it', async () => {
  const paint = read('app/core/paint.js'), api = read('app/core/api.js'), main = read('app/main.js');
  assert.equal(paint.match(/catch \(error\) \{ report\(error, \{ kind: 'render', section: key \}\); failSection\(key, mount\);/g).length, 2);
  assert.match(api, /if \(during !== 'log_client_error'\) report\(new Error\('invalid_response'\), \{ kind: 'api', during \}\);/);
  assert.match(api, /logClientError:\s+entry => _post\(\{ action: 'log_client_error', \.\.\.entry \}, true\)/);   // quiet: no loader, no toast
  assert.match(main, /initReporting\(entry => LedgerAPI\.logClientError\(entry\)\);/);

  // An answer that is not JSON, through the real API layer: one report, naming the request only.
  const p = await reporting();
  const { LedgerAPI } = await load('app/core/api.js');
  globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
  LedgerAPI.onBusy(() => {}, () => {});
  LedgerAPI.setSession({ token: 'tok-secret', expires_at: new Date(Date.now() + 3600000).toISOString(), meta: {} });
  p.mod.resetReporting();
  const sent = [];
  p.mod.initReporting(async entry => { sent.push(entry); return { ok: true }; });
  globalThis.fetch = async () => ({ ok: true, json: async () => { throw new SyntaxError('Unexpected token < in "<html>Tesco 42.50</html>"'); } });
  const response = await LedgerAPI.createTransaction({ from_amount: '42.50', payee_name: 'Tesco', description: 'weekly shop', request_id: 'r-1' });
  await settle();
  assert.deepEqual([response.ok, response.error], [false, 'invalid_response']);
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0].kind, sent[0].during, sent[0].message], ['api', 'create_transaction', 'Error: invalid_response']);
  for (const gone of ['42.50', 'Tesco', 'weekly', 'tok-secret', 'script.example', 'r-1']) assert.equal(JSON.stringify(sent[0]).includes(gone), false, gone);
  // A report that cannot itself be read back is not reported: no loop.
  const again = await LedgerAPI.logClientError(sent[0]);
  await settle();
  assert.deepEqual([again.error, sent.length], ['invalid_response', 1]);
});

test('the failed screen is calm: the section\u2019s name, one sentence, Try again and Reload; and Settings lists the problems in the server\u2019s words only', async () => {
  const paint = await load('app/core/paint.js');
  assert.equal(paint.RELOAD_LABEL, 'Reload');
  const source = read('app/core/paint.js');
  assert.match(source, /button\('Try again', \{ id: 'sectionRetry'[^}]*variant: 'primary'[^}]*\}\)\}\$\{button\(RELOAD_LABEL, \{ id: 'sectionReload'/);
  assert.match(source, /reload\.addEventListener\('click', \(\) => \{ try \{ globalThis\.location\.reload\(\); \} catch/);

  const { problemsCard, problemsReadable } = await load('app/sections/settings.js');
  const runtime = gasRuntime({ clock: { now: Date.parse('2026-12-21T12:00:00Z') } });
  runtime.post({ action: 'seed_lookups' });
  const empty = runtime.get({ action: 'view_settings' }).data.problems;
  let tree = parse(problemsCard({ status: 'ok', data: { problems: empty }, clearing: false }));
  assert.deepEqual(all(tree, node => node.tag === 'h2').map(textOf), ['App problems']);
  assert.equal(textOf(all(tree, node => node.attrs.class === 'prob-count')[0]), 'No problems in the last 7 days.');
  assert.equal(all(tree, node => node.tag === 'button' || node.tag === 'ul').length, 0);

  runtime.post({ action: 'log_client_error', message: 'TypeError: <img src=x onerror=alert(1)> broke', section: 'home', version: '0.35', kind: 'render' });
  const one = JSON.parse(JSON.stringify(runtime.get({ action: 'view_settings' }).data.problems));
  const html = problemsCard({ status: 'ok', data: { problems: one }, clearing: false });
  assert.equal(html.includes('<img'), false);
  tree = parse(html);
  assert.equal(textOf(all(tree, node => node.attrs.class === 'prob-count')[0]), one.count_text);
  const list = all(tree, node => node.tag === 'ul')[0];
  assert.deepEqual([list.attrs['aria-label'], list.children.every(child => child.tag === 'li'), list.children.length], [one.list_label, true, 1]);
  assert.deepEqual(all(tree, node => node.tag === 'button').map(node => [node.attrs.id, textOf(node)]), [['probClear', 'Clear']]);
  // Clear asks first, in the server's words, and Keep is there to say no.
  tree = parse(problemsCard({ status: 'ok', data: { problems: one }, clearing: true }));
  assert.equal(textOf(byId(tree, 'probAsk')), one.clear.ask);
  assert.deepEqual(all(tree, node => node.tag === 'button').map(node => [node.attrs.id, textOf(node)]), [['probYes', 'Yes, clear'], ['probNo', 'Keep']]);
  // An answer without the card, or with a damaged one, draws nothing rather than a hole.
  for (const bad of [undefined, null, {}, { ...one, rows: [null] }, { ...one, count: '1' }, { ...one, clear: {} }, { ...one, hint: 7 }]) {
    assert.equal(problemsReadable(bad), false);
    assert.equal(problemsCard({ status: 'ok', data: { problems: bad }, clearing: false }), '');
  }
  // The card holds no sentence of its own.
  const card = /export function problemsCard[\s\S]*?\n}\n/.exec(sectionSource('settings'))[0];
  assert.deepEqual((card.match(/>[A-Z][a-z]+ [a-z ]+</g) ?? []), []);
});
