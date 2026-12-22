// Sign-in gate and session handling, shared by any module that signs in with
// a PIN and an authenticator code. The PIN is sent once, to `verifyFn`, and is
// never stored: the session is the token the server hands back.
//
// The page provides these elements: pinOverlay, pinForm, pinInput, totpInput,
// pinSubmit, pinErrorBox, pinError, appShell, view.
import { el } from './utils.js';

// What verifyFn answers when the request did not reach the server.
const UNSENT = ['offline', 'connection_error', 'not_configured'];

// metaFn resolves to { ip, city, country, ua } for the server's audit log.
// `lockEvent` is dispatched on the document just before the screen is cleared,
// so the app can put away what is on it. `reloadEvent` after sign-in carries
// detail.signedIn = true: the same person is back, and what they had open
// (a half-filled form) is still theirs.
export function createAuthModule({ sessionKey, verifyFn, signOutFn, metaFn, onSession, reloadEvent, lockEvent = '', storage = globalThis.sessionStorage, now = () => Date.now() }) {
  let submitting = false;
  let expiryTimer = null;

  function writeSession(session) {
    try { storage.setItem(sessionKey, JSON.stringify(session)); } catch (_) { /* stays signed in for this page only */ }
  }

  // The stored session, or null when there is none, it is damaged or it has expired.
  function readSession() {
    try {
      const raw = storage.getItem(sessionKey);
      if (!raw) return null;
      const s = JSON.parse(raw);
      const expires = Date.parse(s?.expires_at);
      if (typeof s?.token !== 'string' || s.token === '' || !Number.isFinite(expires) || now() >= expires) {
        clearSession();
        return null;
      }
      return s;
    } catch (_) {
      clearSession();
      return null;
    }
  }

  function clearSession() {
    clearTimeout(expiryTimer);
    try { storage.removeItem(sessionKey); } catch (_) { /* nothing stored */ }
    onSession(null);
  }

  // Hands the session to the API layer and locks the app when it runs out.
  function useSession(session) {
    onSession(session);
    clearTimeout(expiryTimer);
    expiryTimer = setTimeout(() => lock('Your session ended. Unlock again.'), Math.max(0, Date.parse(session.expires_at) - now()));
  }

  function showPinGate(message = '') {
    el('appShell').classList.add('locked');
    el('view').classList.add('hidden');
    el('pinOverlay').classList.remove('hidden');
    el('pinSubmit').disabled = submitting;
    pinError(message);
    el('pinInput').focus();
  }

  function hidePinGate() {
    el('pinOverlay').classList.add('hidden');
    el('view').classList.remove('hidden');
    el('appShell').classList.remove('locked');
  }

  // textContent only: messages may come from the server.
  function pinError(message) {
    el('pinError').textContent = message;
    el('pinErrorBox').classList.toggle('hidden', message === '');
  }

  // Clears the session here and shows the gate. `message` says why.
  function lock(message = '') {
    if (lockEvent !== '') document.dispatchEvent(new CustomEvent(lockEvent));
    clearSession();
    el('view').innerHTML = '';
    showPinGate(message);
  }

  // The user chose to lock: also end the session on the server. This device
  // is locked whatever the server answers; when it does not answer, the gate
  // says that the session may still be open there until it runs out.
  async function lockNow() {
    const session = readSession();
    lock();
    if (session === null) return;
    const res = await signOutFn(session);
    if ((res === null || typeof res !== 'object' || res.ok !== true) && !el('pinOverlay').classList.contains('hidden')) {
      pinError('This device is locked. The server could not be told, so the session may stay open there until it runs out.');
    }
  }

  // The app came back to the front (a phone woken up, a tab shown again): a
  // timer does not run while a page sleeps, so the session is looked at again.
  function checkSession() {
    if (!el('pinOverlay').classList.contains('hidden')) return;
    if (readSession() === null) lock('Your session ended. Unlock again.');
  }

  // Digits as any keyboard writes them (Arabic-Indic, Persian, full-width) as 0 to 9.
  const _DIGIT_ZEROS = [0x0660, 0x06F0, 0xFF10];
  function plainDigits(text) {
    return text.replace(/[\u0660-\u0669\u06F0-\u06F9\uFF10-\uFF19]/g, digit => {
      const code = digit.charCodeAt(0);
      return String(code - _DIGIT_ZEROS.find(zero => code >= zero && code <= zero + 9));
    });
  }

  async function submitPin() {
    if (submitting) return;
    const pin  = plainDigits(el('pinInput').value.trim());
    const totp = plainDigits(el('totpInput').value.trim()).replace(/\s+/g, '');

    if (pin === '')             { pinError('Enter your PIN.');                el('pinInput').focus();  return; }
    if (totp === '')            { pinError('Enter your authenticator code.'); el('totpInput').focus(); return; }
    if (!/^\d{6}$/.test(totp))  { pinError('The code is 6 digits.');          el('totpInput').focus(); return; }

    submitting = true;
    el('pinSubmit').disabled = true;
    pinError('');
    try {
      const meta = await metaFn();
      const res = await verifyFn({ pin, totp, ...meta });
      // The server never saw it: the code is still good, and is kept.
      const unsent = res.ok !== true && UNSENT.includes(res.error);
      if (!unsent) el('totpInput').value = '';           // a code is used once
      if (res.ok === true && typeof res.data?.token === 'string') {
        const session = { token: res.data.token, expires_at: res.data.expires_at, meta };
        writeSession(session);
        useSession(session);
        el('pinInput').value = '';
        hidePinGate();
        document.dispatchEvent(new CustomEvent(reloadEvent, { detail: { signedIn: true } }));
        return;
      }
      pinError(res.message ?? 'Sign-in failed. Try again.');
      // The server does not say which of the two was wrong: both start again.
      if (res.error === 'auth') { el('pinInput').value = ''; el('pinInput').focus(); }
    } finally {
      submitting = false;
      el('pinSubmit').disabled = false;
    }
  }

  // Returns true when a stored session was restored.
  function start() {
    el('pinForm').addEventListener('submit', e => { e.preventDefault(); submitPin(); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'hidden') checkSession(); });
    globalThis.addEventListener?.('pageshow', checkSession);
    const session = readSession();
    if (session === null) { showPinGate(); return false; }
    useSession(session);
    hidePinGate();
    return true;
  }

  return { start, readSession, clearSession, showPinGate, hidePinGate, submitPin, lock, lockNow, checkSession };
}
