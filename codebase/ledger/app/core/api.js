// The only file that talks to the network. One function per backend action.
// Every call resolves to { ok: true, data } or { ok: false, error, message }:
// it never throws, so a screen can always show `message` as it is.
import { report } from './report.js';
import { batcher } from './batch.js';
import { MESSAGES, lostChange } from './api-words.js';
import { follow } from './follow.js';

const GET_TIMEOUT_MS  = 30000;
const POST_TIMEOUT_MS = 60000;
const GEO_TIMEOUT_MS  = 3000;

// Set by core/auth.js: { token, expires_at, meta } or null. Held in memory
// here; the copy that survives a reload is in sessionStorage (core/auth.js).
let _session = null;
let _authErrorHandler = null;
const AUTH_ERRORS = ['auth', 'locked'];

// What a change answers when nobody can say whether it was saved: the request
// went out and no readable answer came back. A form that gets one of these
// keeps what was typed and looks at the server again before saying more.
export const LOST_ANSWERS = ['connection_error', 'request_timeout', 'invalid_response', 'request_cancelled'];

function _fail(error) {
  return { ok: false, error, message: MESSAGES[error] };
}

function _scriptUrl() {
  const url = globalThis.CONFIG?.SCRIPT_URL;
  return typeof url === 'string' && url.startsWith('https://') ? url : null;
}

// Told when a request starts and ends, and whether it is a change ('write':
// a POST) or a read ('read'), so the app can show it is working. Set by
// main.js; this file stays free of anything on screen.
let _busyHooks = null;

async function _busy(work, kind) {
  if (_busyHooks !== null) _busyHooks.start(kind);
  try { return await work(); }
  finally { if (_busyHooks !== null) _busyHooks.end(kind); }
}

function _request(url, options) {
  return _busy(() => _requestNow(url, options), options.method === 'POST' ? 'write' : 'read');
}

// The changes that are waiting for an answer, so the user can stop waiting
// for them (LedgerAPI.cancelWrites). A change that is cancelled may still
// have been saved: it answers request_cancelled, one of LOST_ANSWERS.
const _waitingWrites = new Set();

// `noTimeout` is for the one call that has no upper limit (a sync: see
// localSync). It is not passed on to fetch.
async function _requestNow(url, { noTimeout = false, ...options }) {
  if (globalThis.navigator?.onLine === false) return _fail('offline');
  const controller = new AbortController();
  let timedOut = false;
  const timer = noTimeout ? null : setTimeout(() => { timedOut = true; controller.abort(); }, options.method === 'POST' ? POST_TIMEOUT_MS : GET_TIMEOUT_MS);
  if (options.method === 'POST' && !noTimeout) _waitingWrites.add(controller);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    if (!response.ok) return _fail('connection_error');
    let body;
    try { body = await response.json(); }
    catch (_) { return _unreadable(url, options); }
    if (body === null || typeof body !== 'object' || typeof body.ok !== 'boolean') return _unreadable(url, options);
    if (body.ok === false && (typeof body.message !== 'string' || body.message === '')) body.message = 'Something went wrong. Try again.';
    if (body.ok === false && typeof body.error !== 'string') body.error = 'request_failed';
    // A success always has its data, so no screen has to ask whether it is there.
    if (body.ok === true && (body.data === null || typeof body.data !== 'object')) body.data = {};
    return body;
  } catch (_) {
    return _fail(!controller.signal.aborted ? 'connection_error' : timedOut ? 'request_timeout' : 'request_cancelled');
  } finally {
    clearTimeout(timer);
    _waitingWrites.delete(controller);
  }
}

// An answer that could not be read is noted for the owner (core/report.js):
// which request it was, never what was sent or what came back.
function _unreadable(url, options) {
  let during = '';
  try { during = String(options.method === 'POST' ? JSON.parse(options.body).action : new URL(url).searchParams.get('action') ?? ''); } catch (_) { during = ''; }
  if (during !== 'log_client_error') report(new Error('invalid_response'), { kind: 'api', during });
  return _fail('invalid_response');
}

// Every call except sign-in carries the session token and the audit details.
// A call that comes back `auth` or `locked` reopens the sign-in gate.
function _signed(fields) {
  return { ...fields, token: _session.token, ...(_session.meta ?? {}) };
}

async function _guard(send) {
  if (_session === null || Date.now() >= Date.parse(_session.expires_at)) {
    const expired = { ok: false, error: 'auth', message: 'Your session ended. Unlock again.' };
    if (_authErrorHandler !== null) _authErrorHandler(expired);
    return expired;
  }
  // The session this request belongs to. If the app is locked (or unlocked
  // again) before the answer comes, the answer is dropped: nothing from before
  // the lock reaches a screen after it.
  const token = _session.token;
  const response = await send();
  if (_session === null || _session.token !== token) return _fail('signed_out');
  if (response.ok === false && AUTH_ERRORS.includes(response.error) && _authErrorHandler !== null) _authErrorHandler(response);
  return response;
}

// ── The last answers ──────────────────────────────────────────────────────────

// What the server last answered to each screen's question (a view, or the
// lists every form draws from), so a screen that was seen before is drawn at
// once and looked up again behind what is on screen. In memory only: nothing
// here is ever written to the device, and it is gone with the session (forget).
//   key   — the question: the action and everything sent with it but the session
//   entry — { token, response, at (when it arrived), checked, asking, tabs }
// `tabs` is what the server said the answer was made from (view_batch, 0.47), or null: a change says which
// tabs it wrote to (`changed`), and only the answers made from those are forgotten (_drop).
// An entry that is `checked` has been asked for since the last recheck() and
// is answered as it is. One that is not is answered as it is too, and asked
// for again behind it; main.js is told how that went (onRemembered):
//   'changed'   — the server now says something else: the screen is drawn again
//   'same'      — it says the same: nothing to do
//   'unreached' — the server could not be reached: what is on screen stays,
//                 with the time it was loaded
const UNREACHED = ['offline', 'connection_error', 'request_timeout', 'invalid_response'];
const _memory = new Map();
let _visit = 0;        // raised by recheck(): an answer about an earlier screen says nothing about this one
let _forgotten = 0;    // raised by forget(): an answer asked for before it is not remembered after it
let _rememberedHook = null;
let _batch = null;       // set by batchReads(): questions asked in the same moment go as one request (core/batch.js)
let _quietly = false;    // inside quietly(): nothing asked raises the loader, nothing remembered is asked for again
let _preciseAt = 0;      // when a change last said exactly what it wrote to
let _listing = null;     // inside questionsOf(): what is asked is listed, not sent
let _first = null;       // the sign-in's own `then` and its answers, until its session is set
const _flying = new Map();   // key → the answer on its way, so the same question is never asked twice at once
const PRECISE_MS = 3000;

const _remembers = params => params.action === 'get_options' || String(params.action).startsWith('view_');
const _memoryKey = params => JSON.stringify(Object.keys(params).sort().map(name => [name, String(params[name])]));
const _signedIn = () => _session !== null && Date.now() < Date.parse(_session.expires_at);

function _forget() {
  _forgotten++;
  _memory.clear();
  _flying.clear();
}

const _tabsOf = response => (Array.isArray(response.tabs) ? response.tabs : null);

// A change wrote to these tabs ('*' is all of them): every answer made from one of them is forgotten, and so is
// one that does not say what it was made from. Nothing asked before the change is remembered after it.
function _drop(changed) {
  _forgotten++;
  _flying.clear();
  for (const [key, kept] of _memory) if (changed.includes('*') || kept.tabs === null || kept.tabs.some(tab => changed.includes(tab))) _memory.delete(key);
}

function _tell(outcome, at) {
  if (_rememberedHook !== null) _rememberedHook(outcome, at);
}

// Asks again for an answer that is being shown from memory.
function _recheck(key, kept, ask) {
  kept.asking = true;
  const visit = _visit;
  ask().then(response => {
    if (_memory.get(key) !== kept) return;   // forgotten while this was on its way
    kept.asking = false;
    // Another screen has been opened since: this answer is kept for the next
    // time its own screen is, and says nothing about the one in front.
    const current = visit === _visit;
    if (response.ok === true) {
      const changed = JSON.stringify(response.data) !== JSON.stringify(kept.response.data);
      _memory.set(key, { token: kept.token, response, at: Date.now(), checked: current, asking: false, tabs: _tabsOf(response) });
      if (current) _tell(changed ? 'changed' : 'same');
    } else if (UNREACHED.includes(response.error)) {
      if (current) _tell('unreached', kept.at);
    } else {
      // The server refused: the screen asks for itself again and shows why.
      _memory.delete(key);
      if (current) _tell('changed');
    }
  });
}

// `quiet` is for a lookup made while the user types: it does not raise the
// loader, which would cover the field being typed in.
function _get(params, quiet = false) {
  const url = _scriptUrl();
  if (url === null) return Promise.resolve(_fail('not_configured'));
  if (_listing !== null) { _listing.push(params); return Promise.resolve(_fail('signed_out')); }
  const remembers = _remembers(params) && _signedIn();
  if (remembers && !quiet && !_quietly) follow.asked(params);
  const one = send => send(`${url}?${new URLSearchParams(_signed(params)).toString()}`, { method: 'GET' });
  // In a batch the loader shows from the asking, not from the sending a moment later: the app never looks idle in between.
  const ask = send => _guard(() => (!remembers || _batch === null ? one(send) : send === _requestNow ? _batch(params, true) : _busy(() => _batch(params, false), 'read')));
  const first = quiet || _quietly ? _requestNow : _request;
  if (!remembers) return ask(first);
  const key = _memoryKey(params);
  const kept = _memory.get(key);
  // Only ever this session's: forget() runs when the session changes, and the token is looked at as well.
  if (kept !== undefined && kept.token === _session.token) {
    // Looked up again with the thin bar showing, so it is seen to be refreshing.
    if (!kept.checked && !kept.asking && !_quietly) _recheck(key, kept, () => ask(_request));
    return Promise.resolve(kept.response);
  }
  // Already on its way (asked ahead of time, or by another part of the screen): that answer is this one's.
  const flying = _flying.get(key);
  if (flying !== undefined) return first === _request ? _busy(() => flying, 'read') : flying;
  const token = _session.token;
  const forgotten = _forgotten;
  const answer = ask(first).then(response => {
    if (_flying.get(key) === answer) _flying.delete(key);
    if (response.ok !== true || forgotten !== _forgotten) return response;
    _keep(params, response, token);
    return response;
  });
  _flying.set(key, answer);
  return answer;
}

// Remembers `response` as the answer to `params`, and to the same question asked in full (core/follow.js).
function _keep(params, response, token) {
  const entry = { token, response, at: Date.now(), checked: true, asking: false, tabs: _tabsOf(response) };
  for (const asked of [params, ...follow.sameAs(params, response.data)]) _memory.set(_memoryKey(asked), entry);
}

// What core/batch.js sends with: one question, or several as view_batch.
function _askNow(params, quiet) {
  const url = _scriptUrl();
  if (url === null || _session === null) return Promise.resolve(_fail(url === null ? 'not_configured' : 'signed_out'));
  return (quiet ? _requestNow : _request)(`${url}?${new URLSearchParams(_signed(params)).toString()}`, { method: 'GET' });
}

const _filled = fields => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== '' && value !== undefined && value !== null));

// Content-Type text/plain avoids a CORS preflight, which Apps Script cannot
// answer. A POST that times out may still have been saved. Saving a new
// transaction again is safe: it carries the draft's request_id, and the server
// answers a second save of the same draft with the row it already has. The
// same holds for a new recurring item, account, beneficiary and payee.
// `quiet` is for a change sent behind the screen (the outbox): nothing covers the page.
// `then` is what the page asks next (core/follow.js): questions only, so they go in the address, as a GET's do.
function _send(body, quiet = false, then = []) {
  const url = _scriptUrl();
  if (url === null) return Promise.resolve(_fail('not_configured'));
  return (quiet ? _requestNow : _request)(then.length === 0 ? url : `${url}?${new URLSearchParams({ then: JSON.stringify(then) })}`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body) });
}

// A change that says what it wrote to (`changed`, 0.47) takes only the answers made from those tabs out of
// what is remembered. One whose answer was lost may have been saved: everything is forgotten.
function _post(body, quiet = false) {
  // A problem report is sent behind the screen and is no change of the user's.
  const own = body.action !== 'log_client_error';
  // What the page would ask next is answered with the change (core/follow.js); a preview changes nothing.
  const then = own && _session !== null && !String(body.action).startsWith('preview_') ? follow.questions() : [], token = _session?.token, ticket = own ? follow.begin() : undefined;
  return _guard(() => _send(_signed(body), quiet, then)).then(response => {
    if (response.ok === true && Array.isArray(response.changed)) { _drop(response.changed); if (own) _preciseAt = Date.now(); }
    if (response.ok === true && Array.isArray(response.then)) { _preciseAt = Date.now(); for (const [params, answer] of follow.answered(then, response.then, ticket)) _keep(params, answer, token); }
    else if (response.ok !== true && own) { _preciseAt = 0; if (LOST_ANSWERS.includes(response.error) || response.error === 'request_failed') _forget(); }
    return own ? lostChange(response) : response;
  });
}

// The local job behind Sync now. Its address is set only when the page itself
// is opened on this computer (config.js), so the page on GitHub Pages never
// calls it. These calls never raise the loader: the sync card shows its own
// progress, and the rest of the screen stays usable while it works.
function _localUrl() {
  const url = globalThis.CONFIG?.IS_LOCAL === true ? globalThis.CONFIG?.LOCAL_API_URL : '';
  return typeof url === 'string' && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url) ? url : null;
}

function _local(path, options) {
  const url = _localUrl();
  if (url === null) return Promise.resolve(_fail('local_unavailable'));
  return _requestNow(url + path, options);
}

// This device's public address and rough location, for the server's audit log
// and its lock-out. Optional: sign-in works without it.
async function _clientMeta() {
  const ua = globalThis.navigator?.userAgent ?? '';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GEO_TIMEOUT_MS);
  try {
    const response = await fetch('https://ipapi.co/json/', { signal: controller.signal });
    if (!response.ok) throw new Error('unavailable');
    const d = await response.json();
    return { ip: d.ip ?? 'unknown', city: d.city ?? '', country: d.country_name ?? '', ua };
  } catch (_) {
    return { ip: 'unknown', city: '', country: '', ua };
  } finally {
    clearTimeout(timer);
  }
}

export const LedgerAPI = {
  // Another session (or none) never sees what this one was answered.
  setSession:  session => {
    if ((session?.token ?? null) !== (_session?.token ?? null)) { _forget(); follow.forget(); }
    _session = session;
    // The sign-in answered the first screen's questions with the session itself.
    if (_first !== null && session !== null && session.token === _first.token) { _preciseAt = Date.now(); for (const [params, answer] of _first.answers) _keep(params, answer, session.token); }
    _first = null;
  },
  onAuthError: fn => { _authErrorHandler = typeof fn === 'function' ? fn : null; },
  onBusy:      (start, end) => { _busyHooks = { start, end }; },

  // Stops waiting for every change that has not been answered.
  cancelWrites: () => { for (const controller of [..._waitingWrites]) controller.abort(); },

  // The last answers (see above). recheck: a screen is being opened, so what
  // is remembered is shown and asked for again. forget: after a change, a
  // lock or a sign-out nothing remembered is shown again.
  recheck:      () => { _visit++; follow.visit(); for (const kept of _memory.values()) kept.checked = false; },
  forget:       _forget,
  // After a change (lg:reload): when it has just said what it wrote to, what had to go is gone; otherwise everything goes.
  afterChange:  () => { const precise = _preciseAt !== 0 && Date.now() - _preciseAt < PRECISE_MS; _preciseAt = 0; if (!precise) _forget(); },
  // From here on, questions asked in the same moment go as one request.
  batchReads:   later => { _batch = batcher(questions => _askNow({ action: 'view_batch', q: JSON.stringify(questions) }, true), params => _askNow(params, true), later); },
  // Runs `fn`; what it asks for is asked behind the screen (core/prefetch.js).
  quietly:      fn => { _quietly = true; try { return fn(); } finally { _quietly = false; } },
  onRemembered: fn => { _rememberedHook = typeof fn === 'function' ? fn : null; },

  clientMeta:  () => _busy(_clientMeta, 'read'),

  // Sign-in. The PIN and code go in the request body, never in the address.
  // `then` is what the first screen will ask (core/prefetch.js): answered with the session, in one round trip.
  verify:  (fields, then = []) => _send({ action: 'verify', ...fields }, false, then).then(response => {
    if (response.ok === true) _first = { token: response.data.token, answers: follow.answered(then, response.then) };
    return response;
  }),
  questionsOf: fn => { _listing = []; try { fn(); return _listing; } finally { _listing = null; } },   // what `fn` asks, listed and not sent
  // Ends a session on the server. Sent with that session's own token.
  signOut: session => _send({ action: 'sign_out', token: session.token, ...(session.meta ?? {}) }),

  ping: () => _get({ action: 'ping' }),

  // Lookups (task 03).
  getOptions:     () => _get({ action: 'get_options' }),
  viewCategories: () => _get({ action: 'view_categories' }),
  seedLookups:    () => _post({ action: 'seed_lookups' }),

  // Rates and settings (task 04).
  viewSettings:    () => _get({ action: 'view_settings' }),
  updateSetting:   (key, value) => _post({ action: 'update_setting', key, value }),
  fetchRatesToday: () => _post({ action: 'fetch_rates_today' }),
  removeTriggers: () => _post({ action: 'remove_triggers' }),
  saveQuote: quote => _post({ action: 'save_quote', ...quote }),
  deleteQuote: id => _post({ action: 'delete_quote', id }),
  installTriggers: () => _post({ action: 'install_triggers' }),

  // Accounts (task 05).
  viewAccounts:    () => _get({ action: 'view_accounts' }),
  createAccount:   fields => _post({ action: 'create_account', ...fields }),
  updateAccount:   fields => _post({ action: 'update_account', ...fields }),
  closeAccount:    (id, updatedAt) => _post({ action: 'close_account', id, updated_at: updatedAt }),
  // Opens a closed account again (the Closed accounts list on Accounts).
  reopenAccount:   (id, updatedAt) => _post({ action: 'reopen_account', id, updated_at: updatedAt }),
  createValuation: fields => _post({ action: 'create_valuation', ...fields }),

  // Income and spending (task 06). `month` is yyyy-MM; '' means this month.
  // `filter` (task 08) is { kind, q, subcategory_key, beneficiary }; an empty value is not sent.
  // `quiet` is for the list under the search field: it is asked for as the user types.
  // `span` 'all' looks through every month, those that have left the sheet too (0.82).
  viewTransactions:  (month, filter = {}, quiet = false) => _get(_filled(filter.span === 'all' ? { action: 'view_all_transactions', ...filter, span: '' } : { action: 'view_transactions', month, ...filter }), quiet),
  viewMonths:        () => _get({ action: 'view_months' }),
  // Export to CSV, since 0.32: what the list shows (`month` and `filter` as the
  // server last understood them), or with `scope` 'all' every month in the
  // sheet. Answers { filename, mime, text, count, message }. Never remembered.
  exportTransactions: (month, filter = {}, scope = '') => _get(_filled({ action: 'export_transactions', month, ...filter, scope })),
  // `quiet` is the outbox sending an entry that waited on this device (core/outbox.js).
  createTransaction: (fields, quiet = false) => _post({ action: 'create_transaction', ...fields }, quiet),

  // Transactions list (task 08). An update or delete sends the updated_at it last saw.
  getTransaction:    id => _get({ action: 'get_transaction', id }),
  updateTransaction: fields => _post({ action: 'update_transaction', ...fields }),
  deleteTransaction: (id, expectedUpdatedAt) => _post({ action: 'delete_transaction', id, expected_updated_at: expectedUpdatedAt }),

  // Many at once (0.34). `rows` is [{ id, expected_updated_at }]. previewBulk asks what the selection can be changed to (`change` is the key of
  // the action) and changes nothing. bulkUpdate sends { subcategory_key } or { payee_name }. A request_id makes a change sent twice happen once.
  previewBulk:             (rows, change) => _post({ action: 'preview_bulk', rows, change }),
  bulkUpdateTransactions:  (rows, change, requestId) => _post({ action: 'bulk_update_transactions', rows, change, request_id: requestId }),
  bulkDeleteTransactions:  (rows, requestId) => _post({ action: 'bulk_delete_transactions', rows, request_id: requestId }),

  // Payees (task 09). `filter` is { q, unset_only }; an empty value is not sent.
  // matchPayee is asked as the user types, so it never raises the loader.
  matchPayee:  name => _get({ action: 'match_payee', name }, true),
  // What the New transaction form suggests (1.6): quietly, the form does not wait for it.
  viewSuggestions: () => _get({ action: 'view_suggestions' }, true),
  viewPayees:  (filter = {}, quiet = false) => _get(_filled({ action: 'view_payees', ...filter }), quiet),
  // createPayee (0.25) carries the draft's request_id, like the other creates.
  createPayee: fields => _post({ action: 'create_payee', ...fields }),
  updatePayee: fields => _post({ action: 'update_payee', ...fields }),
  mergePayee:  (fromId, intoId, expectedUpdatedAt) => _post({ action: 'merge_payee', from_id: fromId, into_id: intoId, expected_updated_at: expectedUpdatedAt }),
  retirePayee: (id, expectedUpdatedAt) => _post({ action: 'retire_payee', id, expected_updated_at: expectedUpdatedAt }),

  // Beneficiaries (task 10). An update sends only the field that changed.
  viewBeneficiaries: (filter = {}, quiet = false) => _get(_filled({ action: 'view_beneficiaries', ...filter }), quiet),
  createBeneficiary: (name, requestId = '', more = {}) => _post({ action: 'create_beneficiary', ..._filled(more), beneficiary_value: name, ...(requestId === '' ? {} : { request_id: requestId }) }),
  updateBeneficiary: fields => _post({ action: 'update_beneficiary', ...fields }),
  retireBeneficiary: (key, expectedUpdatedAt) => _post({ action: 'retire_beneficiary', beneficiary_key: key, expected_updated_at: expectedUpdatedAt }),

  // Home (task 11). `month` is yyyy-MM; '' means this month.
  viewHome: month => _get(_filled({ action: 'view_home', month })),

  // Recurring (task 12). `month` is yyyy-MM; '' means this month. An update
  // or a stop sends the updated_at it last saw.
  viewRecurring:   month => _get(_filled({ action: 'view_recurring', month })),
  createRecurring: fields => _post({ action: 'create_recurring', ...fields }),
  updateRecurring: fields => _post({ action: 'update_recurring', ...fields }),
  stopRecurring:   (id, expectedUpdatedAt) => _post({ action: 'stop_recurring', id, expected_updated_at: expectedUpdatedAt }),
  // Confirm all (1.2): `items` are the occurrences listed, each { id, date, updated_at }; one id for the whole press.
  confirmRecurringAll: (month, items, requestId) => _post({ action: 'confirm_recurring_all', month, items, request_id: requestId }),
  // One expected occurrence (0.42), by its day: skip leaves it out, unskip takes that back; link ties a transaction already there to it.
  skipRecurring:   (id, date) => _post({ action: 'skip_recurring', id, date }),
  unskipRecurring: (id, date) => _post({ action: 'unskip_recurring', id, date }),
  // "Unlink" on an occurrence a transaction stood for without Confirm, and its Undo (0.43).
  unlinkRecurring:  (id, date) => _post({ action: 'unlink_recurring', id, date }),
  rematchRecurring: (id, transactionId) => _post({ action: 'rematch_recurring', id, transaction_id: transactionId }),
  linkRecurring:   (id, date, transactionId) => _post({ action: 'link_recurring', id, date, transaction_id: transactionId }),

  // Debts (task 13). `month` is yyyy-MM; '' means this month.
  // One change to the debt plan (0.91): { change, value, id }.
  saveDebtPlan: fields => _post({ action: 'save_debt_plan', ...fields }),
  // `extra` is an amount to try in the plan (1.5), '' for the one in the budget.
  viewDebts: (extra = '') => _get(_filled({ action: 'view_debts', extra })),

  // One insight at a time (0.45): `view` and `span` are the server's; '' asks for its own. The answer holds every level a click can open.
  viewInsight: (view, span) => _get(_filled({ action: 'view_insight', view, span })),

  // Reports (task 17). `period` is yyyy-MM or 'all'; '' means the report's
  // own default. The answer is the report as the last sync wrote it.
  viewReport: (reportKey, period) => _get(_filled({ action: 'view_report', report_key: reportKey, period })),

  // Budget (task 14). '' is this month. An empty amount removes the target from `month` on.
  viewBudget: month => _get(_filled({ action: 'view_budget', month })),
  copyBudget: month => _post({ action: 'copy_budget', month }),
  setBudget:  (subcategoryKey, amount, month, notes) => _post({ action: 'set_budget', subcategory_key: subcategoryKey, amount, month, ...(notes === undefined ? {} : { notes }) }),

  // Bank statements (0.29). `fields` is { account_id, text (the file as read), mapping? }; a commit adds preview_id, the rows chosen and a request_id.
  viewImport:    () => _get({ action: 'view_import' }),
  previewImport: fields => _post({ action: 'preview_import', ...fields }),
  commitImport:  fields => _post({ action: 'commit_import', ...fields }),
  // A file of named columns (0.40): `type` says which kind, `text` is the file as read; the import adds the preview's id and a request_id.
  previewImportFile: fields => _post({ action: 'preview_import_file', ...fields }),
  commitImportFile:  fields => _post({ action: 'commit_import_file', ...fields }),

  // Reconcile (0.32). `fields` is { account_id, statement_date, statement_balance }; a save adds `replace` and a request_id. The previews here are
  // POSTs because an amount never goes in an address; they change nothing.
  viewReconcile:      accountId => _get({ action: 'view_reconcile', account_id: accountId }),
  previewReconcile:   fields => _post({ action: 'preview_reconcile', ...fields }),
  saveReconciliation: fields => _post({ action: 'save_reconciliation', ...fields }),

  // Forecast, since 0.83: `span` is '30', '60' or '90' days.
  viewForecast:  (span = '') => _get(_filled({ action: 'view_forecast', span })),
  // Owed to you, since 0.85: `transactionId` is the payment a new one starts from; `action` is create_, update_, repay_, delete_ or restore_owed.
  viewOwed: (transactionId = '') => _get(_filled({ action: 'view_owed', transaction_id: transactionId })), changeOwed: (action, fields) => _post({ action, ...fields }),
  // Projects, since 0.61: `action` is create_, update_, close_, reopen_ or remove_project.
  viewProjects:  (filter = {}, quiet = false) => _get({ action: 'view_projects', ...filter }, quiet), viewProject: id => _get({ action: 'view_project', id }), viewExplore: asked => _get(_filled({ action: 'view_explore', ...asked })),
  changeProject: (action, fields) => _post({ action, ...fields }),
  // Goals, since 0.33: a create adds the form's request_id, an update and a close send the updated_at they last saw.
  viewGoals:  () => _get({ action: 'view_goals' }),
  createGoal: fields => _post({ action: 'create_goal', ...fields }),
  updateGoal: fields => _post({ action: 'update_goal', ...fields }),
  closeGoal:  (id, expectedUpdatedAt) => _post({ action: 'close_goal', id, expected_updated_at: expectedUpdatedAt }),
  // Takes a goal out of the list, open or closed; restoreGoal is its Undo.
  deleteGoal:  (id, expectedUpdatedAt) => _post({ action: 'delete_goal', id, expected_updated_at: expectedUpdatedAt }),
  restoreGoal: id => _post({ action: 'restore_goal', id }),

  // What needs attention, since 0.33. Asked for behind the screen, so it never raises the loader.
  viewAttention: () => _get({ action: 'view_attention' }, true),

  // App problems, since 0.35. logClientError is sent behind the screen by
  // core/report.js (a report it has already scrubbed) and never raises the
  // loader; clearClientErrors is Settings → App problems → Clear.
  logClientError:    entry => _post({ action: 'log_client_error', ...entry }, true),
  clearClientErrors: () => _post({ action: 'clear_client_errors' }), viewReset: () => _get({ action: 'view_reset' }), factoryReset: fields => _post({ action: 'factory_reset', ...fields }),

  // Sync (task 15): the local job, in Local only. localSync sends this
  // session so the job can ask the sheet's server for its balances; it goes
  // to this computer and nowhere else. text/plain avoids a preflight.
  localStatus: () => _local('/status', { method: 'GET' }),
  localMonths: () => _local('/months', { method: 'GET' }),
  // A month the sheet no longer holds (task 16), read from Postgres by the
  // local job, in the shapes of view_home and view_transactions.
  localHome:         month => _local('/view/home?' + new URLSearchParams({ month }), { method: 'GET' }),
  localTransactions: (month, filter = {}) => _local('/view/transactions?' + new URLSearchParams(_filled({ month, ...filter })), { method: 'GET' }),
  // A sync has no time limit here: a first backfill or a long prune takes as
  // long as it takes, and the job answers when it is done. If the connection
  // drops first, Settings follows the run through localStatus instead.
  localSync:   () => _guard(() => _local('/sync', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ token: _session.token }), noTimeout: true })),
};
