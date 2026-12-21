// The only file that talks to the network. One function per backend action.
// Every call resolves to { ok: true, data } or { ok: false, error, message }:
// it never throws, so a screen can always show `message` as it is.

const GET_TIMEOUT_MS  = 30000;
const POST_TIMEOUT_MS = 120000;

const MESSAGES = {
  not_configured:   'The app has not been pointed at its backend yet. Set SCRIPT_URL in app/config.js.',
  offline:          'This device is offline. Check the connection and try again.',
  request_timeout:  'The server took too long to answer. Try again.',
  connection_error: 'The server could not be reached. Check the connection and try again.',
  invalid_response: 'The server sent an answer the app could not read. Try again.',
};

function _fail(error) {
  return { ok: false, error, message: MESSAGES[error] };
}

function _scriptUrl() {
  const url = globalThis.CONFIG?.SCRIPT_URL;
  return typeof url === 'string' && url.startsWith('https://') ? url : null;
}

async function _request(url, options) {
  if (globalThis.navigator?.onLine === false) return _fail('offline');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.method === 'POST' ? POST_TIMEOUT_MS : GET_TIMEOUT_MS);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    if (!response.ok) return _fail('connection_error');
    let body;
    try { body = await response.json(); }
    catch (_) { return _fail('invalid_response'); }
    if (body === null || typeof body !== 'object' || typeof body.ok !== 'boolean') return _fail('invalid_response');
    if (body.ok === false && (typeof body.message !== 'string' || body.message === '')) body.message = 'Something went wrong. Try again.';
    return body;
  } catch (_) {
    return _fail(controller.signal.aborted ? 'request_timeout' : 'connection_error');
  } finally {
    clearTimeout(timer);
  }
}

function _get(params) {
  const url = _scriptUrl();
  if (url === null) return Promise.resolve(_fail('not_configured'));
  return _request(`${url}?${new URLSearchParams(params).toString()}`, { method: 'GET' });
}

// Content-Type text/plain avoids a CORS preflight, which Apps Script cannot
// answer. A POST that times out may still have been saved: reload before retrying.
function _post(body) {
  const url = _scriptUrl();
  if (url === null) return Promise.resolve(_fail('not_configured'));
  return _request(url, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body) });
}

export const LedgerAPI = {
  ping: () => _get({ action: 'ping' }),
};

// Used by later tasks; kept here so no other file ever builds a request.
export const _transport = { get: _get, post: _post };
