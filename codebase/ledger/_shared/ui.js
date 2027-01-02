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

const TOAST_MS = 4500;
// A toast that offers something (Undo) stays this long unless it says otherwise.
const TOAST_ACTION_MS = 10000;

// What the toast's button does when it is pressed, and how long the toast
// stays; null while it offers nothing.
let _toastAction = null;

// The toast's own button and the pause are wired once, the first time a
// message is shown. While the keyboard or the pointer is on the toast it does
// not go away: a button that leaves while it is being reached is no button.
function _wireToast(banner, button) {
  if (_wireToast.on === button) return;
  _wireToast.on = button;
  button.addEventListener('click', () => {
    const action = _toastAction;
    hideMsg();
    if (action !== null) action.run();
  });
  const hold = () => clearTimeout(showMsg._t);
  // Any message that goes away by itself waits while it is in hand, and goes that long after it is let go (0.50).
  const release = () => { if (_leaveMs !== null) _leaveLater(banner, _leaveMs); };
  for (const type of ['focusin', 'pointerenter']) banner.addEventListener(type, hold);
  for (const type of ['focusout', 'pointerleave']) banner.addEventListener(type, release);
}

// The toast's button is at the end of the page, a whole screen of Tab presses
// away, and it is gone in ten seconds. So while a toast offers something, the
// next Tab goes straight to its button, from wherever the keyboard is (0.43);
// Tab or Shift+Tab on the button goes back to where it came from, and from
// there Tab moves on as always. Wired once, on the document.
let _tabOffer = false;      // the toast on screen offers its button to the next Tab
let _tabFrom = null;        // where the keyboard was when Tab took it to the button
function _wireTab(button) {
  if (_wireTab.on === true) return;
  _wireTab.on = true;
  document.addEventListener('keydown', e => {
    if (e.key !== 'Tab' || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const active = document.activeElement;
    if (active === button) {
      const back = _tabFrom;
      _tabFrom = null;
      if (back === null || back.isConnected === false || typeof back.focus !== 'function') return;
      e.preventDefault();
      back.focus({ preventScroll: true });
      return;
    }
    if (!_tabOffer || e.shiftKey || _toastAction === null || button.hidden) return;
    // A list that is open over the page keeps its own Tab order.
    if (typeof active?.closest === 'function' && active.closest('dialog[open]') !== null) return;
    _tabOffer = false;
    _tabFrom = active !== null && active !== document.body ? active : null;
    e.preventDefault();
    button.focus({ preventScroll: true });
  }, true);
}

// Tab and Shift+Tab stay inside a list that is open over the page (`dialog`,
// shown with showModal): from its last control Tab goes to its first, and the
// other way round, never out to the browser's own controls and back (0.43).
const _TABBABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
export function trapTab(dialog) {
  dialog.addEventListener('keydown', e => {
    if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return;
    const stops = [...dialog.querySelectorAll(_TABBABLE)].filter(node => node.hidden !== true && node.getClientRects().length > 0);
    if (stops.length === 0) { e.preventDefault(); return; }
    const first = stops[0], last = stops[stops.length - 1], active = document.activeElement;
    const inside = active !== null && dialog.contains(active) && active !== dialog;
    if (e.shiftKey ? (!inside || active === first) : (!inside || active === last)) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus({ preventScroll: true });
    }
  });
}

// How long the message on screen stays once nothing holds it; null for one that stays until dismissed.
let _leaveMs = null;

// The message goes, and the keyboard with it when it was on one of its buttons:
// back to where Tab took it from, else to the page's main region, never to the
// top of the document (0.50).
function _putAway(banner) {
  const active = document.activeElement ?? null;
  const inside = active !== null && typeof banner.contains === 'function' && banner.contains(active);
  const back = _tabFrom;
  _toastAction = null;
  _tabOffer = false;
  _tabFrom = null;
  banner.classList.add('hidden');
  if (!inside) return;
  const target = back !== null && back.isConnected !== false && typeof back.focus === 'function' ? back : document.querySelector('main[tabindex]');
  if (target !== null && typeof target.focus === 'function') target.focus({ preventScroll: true });
}

function _leaveLater(banner, ms) {
  clearTimeout(showMsg._t);
  showMsg._t = setTimeout(() => {
    // While the keyboard is on it, it stays: it goes once the keyboard has left (`release`).
    const active = document.activeElement ?? null;
    if (active !== null && typeof banner.contains === 'function' && banner.contains(active)) return;
    _putAway(banner);
  }, ms);
}

// type: success | warn. Text is set with textContent, never as HTML.
// A success goes away by itself. A warning says something went wrong: it is
// announced at once (role="alert") and stays until it is dismissed or the
// next message takes its place, so it cannot be missed by looking away.
// `action` (optional) is { label, run, seconds? }: one button in the toast,
// for what can be taken back. It is a real button after the text, so it is
// read out with the message (the toast is a live region), is reached with Tab
// and is a full 44px target. Such a toast stays `seconds` (ten by default),
// and for as long as the keyboard or the pointer is on it. The next message
// takes the button away with the text it belonged to.
export function showMsg(text, type = 'success', action = null) {
  const warn = type === 'warn';
  const banner = document.getElementById('msgBanner');
  const button = document.getElementById('msgAction');
  const offered = button !== null && action !== null && typeof action === 'object' && typeof action.label === 'string' && action.label !== '' && typeof action.run === 'function';
  banner.setAttribute('role', warn ? 'alert' : 'status');
  document.getElementById('msgText').textContent = typeof text === 'string' && text !== '' ? text : warn ? 'Something went wrong. Try again.' : 'Done.';
  document.getElementById('msgIco').innerHTML = icon(warn ? 'alert' : 'check');
  banner.className = `msg toast ${warn ? 'err' : 'ok'}`;
  clearTimeout(showMsg._t);
  _toastAction = offered ? { run: action.run, ms: Number.isFinite(action.seconds) && action.seconds > 0 ? action.seconds * 1000 : TOAST_ACTION_MS } : null;
  if (button !== null) {
    button.textContent = offered ? action.label : '';
    button.hidden = !offered;
    _wireToast(banner, button);
    if (offered) _wireTab(button);
  }
  _tabOffer = offered;
  _tabFrom = null;
  _leaveMs = offered ? _toastAction.ms : warn ? null : TOAST_MS;
  if (_leaveMs !== null) _leaveLater(banner, _leaveMs);
  raiseMsg();
}

// A sheet or a drawer that is open lies over everything of the page, a message too: the message is lifted over it.
// Called again when one is opened, or drawn again, while a message is there.
export function raiseMsg() {
  const banner = document.getElementById('msgBanner');
  if (banner === null || typeof banner.showPopover !== 'function') return;
  if (banner.matches(':popover-open')) banner.hidePopover();
  banner.removeAttribute('popover');
  if (banner.classList.contains('hidden') || document.querySelector('dialog[open]') === null) return;
  banner.setAttribute('popover', 'manual');
  banner.showPopover();
}

export function hideMsg() {
  clearTimeout(showMsg._t);
  _leaveMs = null;
  _putAway(document.getElementById('msgBanner'));
}
