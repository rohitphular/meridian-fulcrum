// The only file that talks to the network. One function per backend action.
// Every call resolves to { ok: true, data } or { ok: false, error, message }:
// it never throws, so a screen can always show `message` as it is.

const GET_TIMEOUT_MS  = 30000;
const POST_TIMEOUT_MS = 60000;
const GEO_TIMEOUT_MS  = 3000;

// Set by core/auth.js: { token, expires_at, meta } or null. Held in memory
// here; the copy that survives a reload is in sessionStorage (core/auth.js).
let _session = null;
let _authErrorHandler = null;
const AUTH_ERRORS = ['auth', 'locked'];

const MESSAGES = {
  not_configured:   'The app has not been pointed at its backend yet. Set SCRIPT_URL in app/config.js.',
  offline:          'This device is offline. Check the connection and try again.',
  request_timeout:  'The server took too long to answer. Try again.',
  connection_error: 'The server could not be reached. Check the connection and try again.',
  invalid_response: 'The server sent an answer the app could not read. Try again.',
  local_unavailable: 'Sync runs only when the app is opened on your machine.',
  request_cancelled: 'Stopped waiting for the server. The change may still have been saved: check before you try again.',
  signed_out:        'Your session ended. Unlock again.',
};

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
    catch (_) { return _fail('invalid_response'); }
    if (body === null || typeof body !== 'object' || typeof body.ok !== 'boolean') return _fail('invalid_response');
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

// `quiet` is for a lookup made while the user types: it does not raise the
// loader, which would cover the field being typed in.
function _get(params, quiet = false) {
  const url = _scriptUrl();
  if (url === null) return Promise.resolve(_fail('not_configured'));
  const send = quiet ? _requestNow : _request;
  return _guard(() => send(`${url}?${new URLSearchParams(_signed(params)).toString()}`, { method: 'GET' }));
}

const _filled = fields => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== '' && value !== undefined && value !== null));

// Content-Type text/plain avoids a CORS preflight, which Apps Script cannot
// answer. A POST that times out may still have been saved. Saving a new
// transaction again is safe: it carries the draft's request_id, and the server
// answers a second save of the same draft with the row it already has. The
// same holds for a new recurring item, account, beneficiary and payee.
function _send(body) {
  const url = _scriptUrl();
  if (url === null) return Promise.resolve(_fail('not_configured'));
  return _request(url, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body) });
}

function _post(body) {
  return _guard(() => _send(_signed(body)));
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
  setSession:  session => { _session = session; },
  onAuthError: fn => { _authErrorHandler = typeof fn === 'function' ? fn : null; },
  onBusy:      (start, end) => { _busyHooks = { start, end }; },

  // Stops waiting for every change that has not been answered.
  cancelWrites: () => { for (const controller of [..._waitingWrites]) controller.abort(); },

  clientMeta:  () => _busy(_clientMeta, 'read'),

  // Sign-in. The PIN and code go in the request body, never in the address.
  verify:  fields => _send({ action: 'verify', ...fields }),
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
  installTriggers: () => _post({ action: 'install_triggers' }),

  // Accounts (task 05).
  viewAccounts:    () => _get({ action: 'view_accounts' }),
  createAccount:   fields => _post({ action: 'create_account', ...fields }),
  updateAccount:   fields => _post({ action: 'update_account', ...fields }),
  closeAccount:    (id, updatedAt) => _post({ action: 'close_account', id, updated_at: updatedAt }),
  createValuation: fields => _post({ action: 'create_valuation', ...fields }),

  // Income and spending (task 06). `month` is yyyy-MM; '' means this month.
  // `filter` (task 08) is { kind, q, subcategory_key, beneficiary }; an empty value is not sent.
  // `quiet` is for the list under the search field: it is asked for as the user types.
  viewTransactions:  (month, filter = {}, quiet = false) => _get(_filled({ action: 'view_transactions', month, ...filter }), quiet),
  viewMonths:        () => _get({ action: 'view_months' }),
  createTransaction: fields => _post({ action: 'create_transaction', ...fields }),

  // Transactions list (task 08). An update or delete sends the updated_at it last saw.
  getTransaction:    id => _get({ action: 'get_transaction', id }),
  updateTransaction: fields => _post({ action: 'update_transaction', ...fields }),
  deleteTransaction: (id, expectedUpdatedAt) => _post({ action: 'delete_transaction', id, expected_updated_at: expectedUpdatedAt }),

  // Payees (task 09). `filter` is { q, unset_only }; an empty value is not sent.
  // matchPayee is asked as the user types, so it never raises the loader.
  matchPayee:  name => _get({ action: 'match_payee', name }, true),
  viewPayees:  (filter = {}, quiet = false) => _get(_filled({ action: 'view_payees', ...filter }), quiet),
  // createPayee (0.25) carries the draft's request_id, like the other creates.
  createPayee: fields => _post({ action: 'create_payee', ...fields }),
  updatePayee: fields => _post({ action: 'update_payee', ...fields }),
  mergePayee:  (fromId, intoId, expectedUpdatedAt) => _post({ action: 'merge_payee', from_id: fromId, into_id: intoId, expected_updated_at: expectedUpdatedAt }),
  retirePayee: (id, expectedUpdatedAt) => _post({ action: 'retire_payee', id, expected_updated_at: expectedUpdatedAt }),

  // Beneficiaries (task 10). An update sends only the field that changed.
  viewBeneficiaries: () => _get({ action: 'view_beneficiaries' }),
  createBeneficiary: (name, requestId = '') => _post({ action: 'create_beneficiary', beneficiary_value: name, ...(requestId === '' ? {} : { request_id: requestId }) }),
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

  // Debts (task 13). `month` is yyyy-MM; '' means this month.
  viewDebts: month => _get(_filled({ action: 'view_debts', month })),

  // Reports (task 17). `period` is yyyy-MM or 'all'; '' means the report's
  // own default. The answer is the report as the last sync wrote it.
  viewReport: (reportKey, period) => _get(_filled({ action: 'view_report', report_key: reportKey, period })),

  // Budget (task 14). `month` is yyyy-MM; '' means this month. An empty
  // amount removes the target from `month` on.
  viewBudget: month => _get(_filled({ action: 'view_budget', month })),
  setBudget:  (subcategoryKey, amount, month) => _post({ action: 'set_budget', subcategory_key: subcategoryKey, amount, month }),

  // Bank statements, since 0.29. `fields` is { account_id, text (the file as it
  // was read, never parsed here), mapping? }; a commit adds preview_id, the
  // rows chosen and the import's request_id. The preview changes nothing.
  viewImport:    () => _get({ action: 'view_import' }),
  previewImport: fields => _post({ action: 'preview_import', ...fields }),
  commitImport:  fields => _post({ action: 'commit_import', ...fields }),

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

// Used by later tasks; kept here so no other file ever builds a request.
export const _transport = { get: _get, post: _post };
