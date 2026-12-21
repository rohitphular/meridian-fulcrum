// =============================================================================
// LEDGER — Router: doGet / doPost entry points
// Deploy as: Execute as Me · Anyone can access
//
// Task 01 has no sign-in. Task 02 adds checkLocked / checkPin ahead of every
// action below; until then this endpoint answers anyone.
// =============================================================================

// Action tables are built inside functions: GAS does not guarantee file load
// order, so no file may reference another file's functions at load time.
function getActions_() {
  return {
    ping: ping_,
  };
}

function postActions_() {
  return {};
}

function doGet(e) {
  try {
    const params = e !== null && e !== undefined && e.parameter ? e.parameter : {};
    const handler = lookupAction_(getActions_(), params.action);
    if (handler === null) return fail_('unknown_action');
    return json(withMessage_(handler(params)));
  } catch (error) {
    return requestFailure_('doGet');
  }
}

function doPost(e) {
  try {
    let body;
    try { body = JSON.parse(e.postData.contents); }
    catch (_) { return fail_('invalid_json'); }
    if (body === null || typeof body !== 'object' || Array.isArray(body)) return fail_('invalid_request');

    const handler = lookupAction_(postActions_(), body.action);
    if (handler === null) return fail_('unknown_action');

    // One mutation at a time: two phones cannot interleave writes to a tab.
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(10000)) return fail_('busy_retry');
    try {
      const result = handler(body);
      if (result !== null && typeof result === 'object' && result.ok === true) bumpDataVersion_();
      return json(withMessage_(result));
    } catch (error) {
      // A handler may have written rows before throwing; invalidate to be safe.
      try { bumpDataVersion_(); } catch (_) { console.error('doPost: error=data_version_bump_failed'); }
      return requestFailure_('doPost');
    } finally {
      lock.releaseLock();
    }
  } catch (error) {
    return requestFailure_('doPost');
  }
}

// Own-property lookup only, so `constructor` or `toString` is never an action.
function lookupAction_(table, action) {
  if (typeof action !== 'string' || action === '') return null;
  return Object.prototype.hasOwnProperty.call(table, action) && typeof table[action] === 'function' ? table[action] : null;
}

function fail_(code) {
  return json(withMessage_({ ok: false, error: code }));
}

// Every failure carries a sentence the app can show as it is.
function withMessage_(result) {
  if (result === null || typeof result !== 'object') return { ok: false, error: 'request_failed', message: errorMessage_('request_failed') };
  if (result.ok === false && (typeof result.message !== 'string' || result.message === '')) result.message = errorMessage_(result.error);
  return result;
}

function errorMessage_(code) {
  const known = {
    unknown_action:  'The app asked for something the server does not know. Reload the app.',
    invalid_json:    'The request could not be read. Try again.',
    invalid_request: 'The request could not be read. Try again.',
    busy_retry:      'Another change is being saved. Try again in a moment.',
    stale_write:     'This was changed somewhere else. Reload and try again.',
    request_failed:  'Something went wrong on the server. Try again.',
  };
  if (Object.prototype.hasOwnProperty.call(known, code)) return known[code];
  const text = (code === undefined || code === null || String(code) === '' ? 'request_failed' : String(code)).replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1) + '.';
}

// Unexpected errors are logged by handler name only and never returned raw.
function requestFailure_(handler) {
  console.error(handler + ': error=request_failed');
  return fail_('request_failed');
}

// ── Actions ───────────────────────────────────────────────────────────────────

function ping_() {
  return {
    ok: true,
    data: {
      environment:  APP_ENVIRONMENT,
      version:      APP_VERSION,
      data_version: dataVersion_(),
      server_time:  nowIso_(),
    },
  };
}
