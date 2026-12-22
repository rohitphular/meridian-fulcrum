// Loading overlay, the quiet "working" bar and the toast banner. The only
// _shared file that touches the DOM.
import { icon } from './icons.js';

// A change (a save, a delete, sign-in) covers the page so nothing else can be
// pressed until it is answered, but only once it has taken a moment: a quick
// answer shows nothing. A read never covers the page: navigation and Lock now
// stay usable, and a thin bar at the top says the app is working.
const OVERLAY_DELAY_MS = 400;
// A change that is still unanswered after this long offers Cancel.
const CANCEL_AFTER_MS  = 8000;

let _overlay = null;
let _bar     = null;
let _writes  = 0;
let _reads   = 0;
let _showTimer   = null;
let _cancelTimer = null;
let _onCancel    = null;

function _getOverlay() {
  if (_overlay === null) {
    _overlay = document.createElement('div');
    _overlay.id = 'loadingOverlay';
    _overlay.className = 'hidden';
    _overlay.setAttribute('role', 'status');
    _overlay.setAttribute('aria-live', 'polite');
    _overlay.innerHTML = '<div class="forge-wait"><div class="forge-spinner" aria-hidden="true"></div><p id="loadingText">Working…</p>'
      + `<button type="button" id="loadingCancel" hidden>${icon('x')}Stop waiting</button></div>`;
    document.body.appendChild(_overlay);
    _overlay.querySelector('#loadingCancel').addEventListener('click', () => { if (_onCancel !== null) _onCancel(); });
  }
  return _overlay;
}

function _getBar() {
  if (_bar === null) {
    _bar = document.createElement('div');
    _bar.id = 'busyBar';
    _bar.className = 'hidden';
    _bar.setAttribute('role', 'status');
    _bar.setAttribute('aria-label', 'Loading');
    document.body.appendChild(_bar);
  }
  return _bar;
}

// While the overlay shows, nothing behind it can be reached, by pointer or by
// keyboard. The control that had the focus gets it back afterwards (or, when
// it has gone, the page's main region), so the keyboard is never left at the
// top of the document.
let _covered = false;
let _held = null;

function _cover(on) {
  if (_covered === on) return;
  _covered = on;
  if (on) _held = document.activeElement;
  for (const node of document.body.children) {
    if (node !== _overlay && node.id !== 'msgBanner' && node.tagName !== 'SCRIPT') node.inert = on;
  }
  if (on) return;
  const held = _held;
  _held = null;
  if (held === null || held === document.body) return;
  if (document.activeElement !== null && document.activeElement !== document.body) return;
  const target = document.contains(held) ? held : (held.id ? document.getElementById(held.id) : null) ?? document.querySelector('main[tabindex]');
  if (target !== null && typeof target.focus === 'function') target.focus({ preventScroll: true });
}

// What Cancel on the overlay does (the app stops waiting for its changes).
export function onLoadingCancel(fn) {
  _onCancel = typeof fn === 'function' ? fn : null;
}

// Reference-counted: nested calls are safe. `kind` is 'write' or 'read'.
export function showLoading(kind = 'write') {
  if (kind !== 'write') {
    _reads++;
    _getBar().classList.remove('hidden');
    return;
  }
  _writes++;
  if (_writes > 1) return;
  const overlay = _getOverlay();
  overlay.querySelector('#loadingCancel').hidden = true;
  _showTimer = setTimeout(() => { overlay.classList.remove('hidden'); _cover(true); }, OVERLAY_DELAY_MS);
  _cancelTimer = setTimeout(() => { overlay.querySelector('#loadingCancel').hidden = _onCancel === null; }, CANCEL_AFTER_MS);
}

export function hideLoading(kind = 'write') {
  if (kind !== 'write') {
    if (--_reads <= 0) { _reads = 0; _getBar().classList.add('hidden'); }
    return;
  }
  if (--_writes <= 0) {
    _writes = 0;
    clearTimeout(_showTimer);
    clearTimeout(_cancelTimer);
    _getOverlay().classList.add('hidden');
    _cover(false);
  }
}

// type: success | warn. Text is set with textContent, never as HTML.
// A success goes away by itself. A warning says something went wrong: it is
// announced at once (role="alert") and stays until it is dismissed or the
// next message takes its place, so it cannot be missed by looking away.
export function showMsg(text, type = 'success') {
  const warn = type === 'warn';
  const banner = document.getElementById('msgBanner');
  banner.setAttribute('role', warn ? 'alert' : 'status');
  document.getElementById('msgText').textContent = typeof text === 'string' && text !== '' ? text : warn ? 'Something went wrong. Try again.' : 'Done.';
  document.getElementById('msgIco').innerHTML = icon(warn ? 'alert' : 'check');
  banner.className = `msg toast ${warn ? 'err' : 'ok'}`;
  clearTimeout(showMsg._t);
  if (!warn) showMsg._t = setTimeout(() => banner.classList.add('hidden'), 4500);
}

export function hideMsg() {
  clearTimeout(showMsg._t);
  document.getElementById('msgBanner').classList.add('hidden');
}
