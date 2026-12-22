// Sign-in gate and session handling, shared by any module that signs in with
// a PIN and an authenticator code. The PIN is sent once, to `verifyFn`, and is
// never stored: the session is the token the server hands back.
//
// The page provides these elements: pinOverlay, pinForm, pinInput, totpInput,
// pinSubmit, pinErrorBox, pinError, appShell, view.
import { el } from './utils.js';

// metaFn resolves to { ip, city, country, ua } for the server's audit log.
export function createAuthModule({ sessionKey, verifyFn, signOutFn, metaFn, onSession, reloadEvent, storage = globalThis.sessionStorage, now = () => Date.now() }) {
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
    clearSession();
    el('view').innerHTML = '';
    showPinGate(message);
  }

  // The user chose to lock: also end the session on the server.
  async function lockNow() {
    const session = readSession();
    lock();
    if (session !== null) await signOutFn(session);
  }

  async function submitPin() {
    if (submitting) return;
    const pin  = el('pinInput').value.trim();
    const totp = el('totpInput').value.trim();

    if (pin === '')             { pinError('Enter your PIN.');                el('pinInput').focus();  return; }
    if (totp === '')            { pinError('Enter your authenticator code.'); el('totpInput').focus(); return; }
    if (!/^\d{6}$/.test(totp))  { pinError('The code is 6 digits.');          el('totpInput').focus(); return; }

    submitting = true;
    el('pinSubmit').disabled = true;
    pinError('');
    try {
      const meta = await metaFn();
      const res = await verifyFn({ pin, totp, ...meta });
      el('totpInput').value = '';           // a code is used once
      if (res.ok === true && typeof res.data?.token === 'string') {
        const session = { token: res.data.token, expires_at: res.data.expires_at, meta };
        writeSession(session);
        useSession(session);
        el('pinInput').value = '';
        hidePinGate();
        document.dispatchEvent(new CustomEvent(reloadEvent));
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
    const session = readSession();
    if (session === null) { showPinGate(); return false; }
    useSession(session);
    hidePinGate();
    return true;
  }

  return { start, readSession, clearSession, showPinGate, hidePinGate, submitPin, lock, lockNow };
}
