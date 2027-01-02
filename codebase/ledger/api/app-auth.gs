// =============================================================================
// LEDGER — Auth: PIN + TOTP sign-in, sessions, lock-out, audit log
//
// Sign-in (`verify`) takes the PIN and an authenticator code and hands back a
// random session token. Every other action carries that token; the PIN is sent
// once and never stored in the browser. (security/AUTH-PIN-TOTP.md, hardened option.)
//
// Script Properties: MERIDIAN_FULCRUM_PIN, MERIDIAN_FULCRUM_SECRET, TOTP_ENABLED.
// Never log a PIN, a code, a secret or a token.
// =============================================================================

// -----------------------------------------------------------------------------
// TOTP — RFC 6238: HMAC-SHA1, 30-second window, 6 digits
// -----------------------------------------------------------------------------

function base32Decode(input) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const s     = input.toUpperCase().replace(new RegExp('[^A-Z2-7]', 'g'), '');
  const bytes = [];
  let buf = 0, bits = 0;
  for (let i = 0; i < s.length; i++) {
    buf = (buf << 5) | chars.indexOf(s[i]);
    bits += 5;
    if (bits >= 8) { bits -= 8; bytes.push((buf >> bits) & 0xff); }
  }
  return bytes;
}

function generateTotp(keyBytes, counter) {
  const msg = new Array(8).fill(0);
  let c = counter;
  for (let i = 7; i >= 0; i--) { msg[i] = c & 0xff; c = Math.floor(c / 256); }
  const hmac   = Utilities.computeHmacSignature(Utilities.MacAlgorithm.HMAC_SHA_1, msg, keyBytes);
  const offset = hmac[19] & 0xf;
  const code   = ((hmac[offset]   & 0x7f) << 24)
               | ((hmac[offset+1] & 0xff) << 16)
               | ((hmac[offset+2] & 0xff) << 8)
               |  (hmac[offset+3] & 0xff);
  return String(code % 1000000).padStart(6, '0');
}

function totpEnabled_() {
  return PropertiesService.getScriptProperties().getProperty(TOTP_ENABLED_PROPERTY) === 'true';
}

// Accepts the current code and the one either side of it (clock skew).
function verifyTotp(token) {
  if (!totpEnabled_()) return true;
  const secret = storedTotpSecret_();
  if (!secret || !token || String(token).length !== 6) return false;
  const key = base32Decode(secret);
  const T   = Math.floor(Date.now() / 1000 / 30);
  let match = false;
  for (let d = -1; d <= 1; d++) {
    if (_constantTimeEqual(generateTotp(key, T + d), String(token))) match = true;
  }
  return match;
}

// -----------------------------------------------------------------------------
// PIN
// -----------------------------------------------------------------------------

// A Script Property under its current name, else under its old one; null when
// neither holds a value.
function secretProperty_(name, oldName) {
  const props = PropertiesService.getScriptProperties();
  const names = [name, oldName];
  for (let i = 0; i < names.length; i++) {
    const stored = props.getProperty(names[i]);
    if (stored !== null && stored !== undefined && String(stored).trim() !== '') return String(stored);
  }
  return null;
}

function storedPin_() {
  return secretProperty_(PIN_PROPERTY, PIN_PROPERTY_OLD);
}

function storedTotpSecret_() {
  return secretProperty_(TOTP_SECRET_PROPERTY, TOTP_SECRET_PROPERTY_OLD);
}

// Fails closed: no PIN configured means nobody gets in.
function checkPin(pin) {
  const stored = storedPin_();
  if (stored === null) return false;
  return _constantTimeEqual(pin, stored);
}

// Always walks the longer length, so timing says nothing about a near miss.
function _constantTimeEqual(a, b) {
  const sa = String(a == null ? '' : a);
  const sb = String(b == null ? '' : b);
  const n  = Math.max(sa.length, sb.length);
  let diff = sa.length === sb.length ? 0 : 1;
  for (let i = 0; i < n; i++) {
    const ca = i < sa.length ? sa.charCodeAt(i) : 0;
    const cb = i < sb.length ? sb.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

// -----------------------------------------------------------------------------
// Request metadata — reported by the browser, used for the audit log only
// -----------------------------------------------------------------------------

function extractMeta(source) {
  const text = function(value, max) { return value !== undefined && value !== null ? String(value).slice(0, max) : ''; };
  const src  = source !== null && source !== undefined && typeof source === 'object' ? source : {};
  const ip   = text(src.ip, 64).trim();
  return { ip: ip !== '' ? ip : 'unknown', city: text(src.city, 80), country: text(src.country, 80), ua: text(src.ua, 300) };
}

// -----------------------------------------------------------------------------
// Audit — one row per address, running totals
// -----------------------------------------------------------------------------

// On a read the tab is looked at as it is, straight from the sheet and never
// from the cache (it is a log the cache does not follow), and is not made.
function auditSheet_() {
  if (EXECUTION_.mode === 'read') {
    const values = sheetValues_(AUDIT_SHEET);
    return snapshotSheet_(AUDIT_SHEET, values === null || values.length === 0 ? [AUDIT_COLUMNS] : values);
  }
  return getOrCreateSheet(AUDIT_SHEET, AUDIT_COLUMNS, { sync: false });
}

// The tab is read and written by header name, never by position: it was left
// by the old app, and its columns may be in any order.
// checkLocked runs first on every request; recordAccess reuses its read of the
// audit sheet for the same address.
let _authAuditSnapshot = null;

function auditRowFor_(rows, ip) {
  return rows.find(function(row) { return String(row.ip) === ip; });
}

// `known` is what authCache_ read, for a request that carries a session: an
// address seen not to be locked in the last UNLOCKED_SECONDS is not looked up
// in the sheet again. Only "not locked" is ever remembered, and it is
// forgotten the moment a sign-in from that address fails (recordAccess), so a
// lock always holds at once; a sign-in and a developer read pass no `known`
// and always read the sheet.
function checkLocked(ip, known) {
  _authAuditSnapshot = null;
  if (!ip || ip === 'unknown') return false;
  if (known !== undefined && known !== null && known[unlockedKey_(ip)] === '1') return false;
  const sheet = auditSheet_();
  const rows  = sheetToObjects(sheet);
  _authAuditSnapshot = { ip: ip, sheet: sheet, rows: rows };
  const locked = rows.some(function(row) { return String(row.ip) === ip && row.is_locked === true; });
  if (!locked && known !== undefined && known !== null) {
    try { CacheService.getScriptCache().put(unlockedKey_(ip), '1', UNLOCKED_SECONDS); }
    catch (_) { console.warn('checkLocked: cache_write_failed'); }
  }
  return locked;
}

const UNLOCKED_SECONDS = 21600;

// Under the version of the audit tab, which moves when the tab is edited by
// hand (onEdit): a lock set or lifted there holds from the next request.
function unlockedKey_(ip) {
  return 'lg:unlocked:' + tabVersion_(AUDIT_SHEET) + ':' + ip;
}

// One read of the cache for both checks a request with a session needs: its
// session, and its address. {} when the cache could not be read (the sheet
// and the cache are then asked one by one, as before).
function authCache_(ip, token) {
  const keys = [];
  if (validToken_(token)) keys.push(sessionKey_(token));
  if (ip && ip !== 'unknown') keys.push(unlockedKey_(ip));
  if (keys.length === 0) return {};
  try {
    let found = null;
    timed_('auth', function() { found = CacheService.getScriptCache().getAll(keys); });
    return found !== null && typeof found === 'object' ? Object.assign({ read: true }, found) : {};
  } catch (_) {
    console.warn('authCache_: cache_read_failed');
    return {};
  }
}

// Called once per sign-in attempt. failure_count counts consecutive failures:
// a successful sign-in sets it back to 0. A lock is only cleared by hand, by
// setting is_locked to FALSE (or deleting the row) in the audit_access tab.
function recordAccess(meta, success) {
  const ip = meta.ip;
  const snapshot = _authAuditSnapshot !== null && _authAuditSnapshot.ip === ip ? _authAuditSnapshot : null;
  _authAuditSnapshot = null;
  if (!ip || ip === 'unknown') return;

  const sheet = snapshot !== null ? snapshot.sheet : auditSheet_();
  const rows  = snapshot !== null ? snapshot.rows : sheetToObjects(sheet);
  const now   = new Date().toISOString();
  const count = function(value) { const n = Number(value); return Number.isFinite(n) ? n : 0; };

  // What was remembered about this address is forgotten: the sheet is asked again.
  if (!success) {
    try { CacheService.getScriptCache().remove(unlockedKey_(ip)); }
    catch (_) { console.warn('recordAccess: cache_write_failed'); }
  }

  const row = auditRowFor_(rows, ip);
  if (row !== undefined) {
    const failureCount = success ? 0 : count(row.failure_count) + 1;
    const shouldLock   = !success && failureCount >= MAX_FAILURES;
    if (shouldLock) console.log('recordAccess: locked ip=' + ip + ' failures=' + failureCount);
    // One write for the row; ip, city, country and first_seen are carried over.
    row.user_agent     = meta.ua;
    row.last_seen      = now;
    row.total_attempts = count(row.total_attempts) + 1;
    row.success_count  = count(row.success_count) + (success ? 1 : 0);
    row.failure_count  = failureCount;
    if (!success) row.last_failed_at = now;
    row.is_locked      = row.is_locked === true || shouldLock;
    if (shouldLock) row.locked_at = now;
    writeObject_(sheet, row);
    return;
  }

  const locked = !success && 1 >= MAX_FAILURES;
  appendObject_(sheet, {
    ip: ip, city: meta.city, country: meta.country, user_agent: meta.ua,
    first_seen: now, last_seen: now,
    total_attempts: 1, success_count: success ? 1 : 0, failure_count: success ? 0 : 1,
    last_failed_at: success ? '' : now,
    is_locked: locked, locked_at: locked ? now : '',
  });
}

// -----------------------------------------------------------------------------
// Sign-in pause — counts wrong sign-ins from anywhere
// -----------------------------------------------------------------------------

const _VERIFY_FAILURES_KEY = 'lg:verify_failures';

function verifyPaused_() {
  const count = Number(CacheService.getScriptCache().get(_VERIFY_FAILURES_KEY));
  return Number.isFinite(count) && count >= VERIFY_MAX_FAILURES;
}

function noteVerifyFailure_() {
  const cache = CacheService.getScriptCache();
  const count = Number(cache.get(_VERIFY_FAILURES_KEY));
  cache.put(_VERIFY_FAILURES_KEY, String((Number.isFinite(count) ? count : 0) + 1), VERIFY_WINDOW_SECONDS);
}

// -----------------------------------------------------------------------------
// Sessions — a random token held in CacheService for 6 hours
// -----------------------------------------------------------------------------

function sessionKey_(token) {
  return 'lg:session:' + token;
}

function validToken_(token) {
  return typeof token === 'string' && /^[0-9a-f-]{72}$/.test(token);
}

function createSession_() {
  const token     = Utilities.getUuid() + Utilities.getUuid();
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();
  CacheService.getScriptCache().put(sessionKey_(token), expiresAt, SESSION_TTL_SECONDS);
  // ttl_seconds: how long it lasts, for a device whose clock is not the server's (0.51).
  return { token: token, expires_at: expiresAt, ttl_seconds: SESSION_TTL_SECONDS };
}

// `known` is what authCache_ read: the session is taken from it when it was read.
function checkSession_(token, known) {
  if (!validToken_(token)) return false;
  const expiresAt = known !== undefined && known !== null && known.read === true ? known[sessionKey_(token)] : CacheService.getScriptCache().get(sessionKey_(token));
  return expiresAt !== null && expiresAt !== undefined && new Date(expiresAt).getTime() > Date.now();
}

function endSession_(token) {
  if (validToken_(token)) CacheService.getScriptCache().remove(sessionKey_(token));
}

// -----------------------------------------------------------------------------
// verify — the only action that works without a session
// Order: locked address → sign-in pause → setup → PIN and code → record → session
// -----------------------------------------------------------------------------

// What a failed sign-in says, whichever of the two was wrong. One code and one
// sentence: an answer that told a wrong PIN from a wrong code would let the
// PIN be guessed on its own, without the authenticator.
const SIGN_IN_FAILED_TEXT = 'The PIN or the code is not right. Try both again; a code lasts 30 seconds.';

function verify_(body, meta) {
  if (checkLocked(meta.ip)) return { ok: false, error: 'locked' };
  if (verifyPaused_()) return { ok: false, error: 'too_many_attempts' };
  if (storedPin_() === null) {
    console.error('verify_: error=not_setup missing=' + PIN_PROPERTY);
    return notSetup_(PIN_PROPERTY);
  }
  if (totpEnabled_() && storedTotpSecret_() === null) {
    console.error('verify_: error=not_setup missing=' + TOTP_SECRET_PROPERTY);
    return notSetup_(TOTP_SECRET_PROPERTY);
  }
  // Both are always checked, the PIN first, so neither the answer nor the time
  // it takes says which one was wrong.
  const pinOk = checkPin(body.pin);
  const codeOk = verifyTotp(body.totp);
  if (!pinOk || !codeOk) return verifyFailed_(meta);
  recordAccess(meta, true);
  return { ok: true, data: createSession_() };
}

// Names the missing Script Property (a name, never a value) and says why it
// may be missing, so it can be fixed without guessing.
function notSetup_(property) {
  const keys = PropertiesService.getScriptProperties().getKeys();
  const near = keys.some(function(key) { return key !== property && key.trim().toUpperCase() === property; });
  const blank = keys.indexOf(property) !== -1;
  const why = blank ? ' It exists but its value is empty.'
    : near ? ' A property with almost that name exists: check for a space or different capitals.'
    : keys.length === 0 ? ' This Apps Script project has no Script Properties at all: check they were saved, and on this project.'
    : ' This project has ' + keys.length + ' other Script Properties.';
  return { ok: false, error: 'not_setup', message: 'Sign-in is not set up on the server: the Script Property ' + property + ' is missing.' + why };
}

function verifyFailed_(meta) {
  console.log('verify_: fail=auth ip=' + meta.ip);
  noteVerifyFailure_();
  recordAccess(meta, false);
  return { ok: false, error: 'auth', message: SIGN_IN_FAILED_TEXT };
}
