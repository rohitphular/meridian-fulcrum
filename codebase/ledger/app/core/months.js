// The month in the header: its name (which opens the year's twelve months,
// core/month-picker.js), previous and next. It shows only on
// screens about a month, lists what view_months sends, and tells the app when
// the month changes (`lg:month`). It never works a month out for itself.
// In Local it also lists the months the sheet no longer holds, as the local
// job names them ("July 2026 (Postgres)"): those are read from Postgres.
import { state } from './state.js';
import { el, esc, runMode, store } from './utils.js';
import { icon } from './ui.js';
import { LedgerAPI } from './api.js';
import { initPicker, closePicker } from './month-picker.js';

let _loading = null;
let _wanted = '';   // which months the section on screen is about: 'back', 'ahead' or '' for none

// The app opens on the current month (0.67): the month chosen is kept while the
// app is open, never on the device. What 0.43 to 0.66 kept there is taken away.
const KEPT_ONCE = 'month';

// Where `month` sits in the list (newest first), or -1.
export function monthIndex(months, month) {
  return months.findIndex(option => option.month === month);
}

// Pure: the months a screen can show. `ahead` on a month of the list: nothing is recorded in it, it is there to plan
// with, so a screen that only looks back (Home, Transactions) does not offer it (1.4).
export function monthsFor(months, wanted) {
  return wanted === 'ahead' ? months : months.filter(option => option.ahead !== true);
}

// The months the screen in front can show, newest first; none while the list is not there.
export const shownMonths = () => (state.months.status === 'ok' ? monthsFor(state.months.data.months, _wanted) : []);

// The month on screen is one to come, and the screen being opened only looks back: this month again. True when it moved.
export function fitMonth(wanted) {
  if (wanted !== 'back' || state.months.status !== 'ok') return false;
  const at = state.months.data.months[monthIndex(state.months.data.months, state.month)];
  if (at?.ahead !== true) return false;
  state.month = state.months.data.current;
  return true;
}

// The month a step lands on: -1 is the previous (older) month, +1 the next.
// null when there is none that way.
export function monthStep(months, month, step) {
  const at = monthIndex(months, month);
  const to = at - step;
  return at === -1 || to < 0 || to >= months.length ? null : months[to].month;
}

// The months the sheet no longer holds, as last listed. Kept while the list
// is being asked for again, so a reload does not send an older month's screen
// to the sheet in the meantime.
let _older = new Set();

// True when `month` is one the sheet no longer holds: only the local job can
// read it, and nothing in it can be changed.
export function isOlder(month = state.month) {
  return _older.has(month);
}

// The sentence a month's answer carries when it came from Postgres and is
// read-only; '' for an answer from the sheet.
export function heldText(data) {
  return data !== null && typeof data === 'object' && data.held !== null && typeof data.held === 'object' && data.held.read_only === true && typeof data.held.text === 'string' ? data.held.text : '';
}

// view_months' answer with the local job's older months after it. An answer
// from the job that cannot be read adds nothing: the picker shows the sheet's
// months, as on a phone.
export function withOlder(data, local) {
  const older = local !== null && typeof local === 'object' && local.ok === true && local.data !== null && typeof local.data === 'object' && Array.isArray(local.data.older) ? local.data.older : [];
  const listed = new Set(data.months.map(option => option.month));
  const extra = older.filter(option => option !== null && typeof option === 'object' && typeof option.month === 'string' && typeof option.label === 'string' && typeof option.short_label === 'string' && !listed.has(option.month))
    .map(option => ({ month: option.month, label: option.label, short_label: option.short_label, older: true }));
  return { ...data, months: data.months.concat(extra) };
}

// What the header says when the list of months could not be loaded: the
// screens then show the server's current month, and this is the way to the
// others.
export const MONTHS_FAILED_TEXT = 'Months did not load. Try again';

export function paintMonth() {
  const pick = el('monthPick');
  const m = state.months;
  const show = _wanted !== '' && m.status === 'ok';
  pick.hidden = !show;
  const retry = el('monthRetry');
  if (retry !== null) {
    retry.hidden = !(_wanted !== '' && m.status === 'failed');
    if (!retry.hidden && retry.innerHTML === '') retry.innerHTML = `${icon('sync')}<span>${esc(MONTHS_FAILED_TEXT)}</span>`;
  }
  if (!show) { closePicker(); return; }
  const months = shownMonths(), at = months[monthIndex(months, state.month)];
  pick.value = state.month ?? '';
  // Both lengths are drawn; the width of the bar decides which is seen (ledger-pages.css).
  pick.innerHTML = at === undefined ? '' : `<span class="vh">Month</span><span class="m-long">${esc(at.label)}</span><span class="m-short">${esc(at.short_label)}</span>${icon('right')}`;
  // One month and no other: its name, with nothing to press.
  const only = months.length < 2;
  pick.disabled = only;
  for (const [id, step] of [['monthPrev', -1], ['monthNext', 1]]) {
    el(id).hidden = only;
    el(id).disabled = monthStep(months, state.month, step) === null;
  }
}

// Called by the navigation with every section shown.
export function showMonth(wanted) {
  _wanted = wanted ?? '';
  paintMonth();
  // A list that failed is asked for again with every month screen shown.
  if (_wanted !== '' && (state.months.status === 'idle' || state.months.status === 'failed')) _load();
}

// The list failed (an answer that could not be read, at boot) and a month
// screen has since drawn an answer of its own: the server is answering again,
// so the list is asked for again by itself and its retry button goes once it
// loads (0.52). Once per answer a screen draws (`answer`: what the screen was
// drawn from), so a list that keeps failing is not asked for with every draw.
let _againFor = null;
export function monthsAgain(answer) {
  if (_wanted === '' || state.months.status !== 'failed' || answer === null || answer === undefined || answer === _againFor) return false;
  _againFor = answer;
  _load();
  paintMonth();
  return true;
}

// Pure: view_months' answer can be drawn as it is.
export function monthsReadable(answer) {
  return answer !== null && typeof answer === 'object' && typeof answer.current === 'string' && Array.isArray(answer.months)
    && answer.months.every(option => option !== null && typeof option === 'object' && typeof option.month === 'string' && typeof option.label === 'string' && typeof option.short_label === 'string');
}

function _load() {
  if (_loading !== null) return _loading;
  state.months = { status: 'loading', data: null };
  const local = runMode() === 'local' ? LedgerAPI.localMonths() : Promise.resolve(null);
  _loading = Promise.all([LedgerAPI.viewMonths(), local]).then(([response, held]) => {
    _loading = null;
    const answer = response.ok === true ? response.data : null;
    const readable = monthsReadable(answer);
    const data = readable ? withOlder(answer, held) : null;
    // Without the list the picker stays hidden and the screens show this month.
    state.months = readable ? { status: 'ok', data } : { status: 'failed', data: null };
    const asked = state.month;
    if (readable && monthIndex(data.months, state.month) === -1) state.month = data.current;
    if (readable) fitMonth(_wanted);
    // The month on screen is no longer one to show: the screens are asked again.
    const moved = readable && asked !== null && asked !== state.month;
    const was = isOlder();
    if (readable) _older = new Set(data.months.filter(option => option.older === true).map(option => option.month));
    paintMonth();
    // The month on screen has just left the sheet (a sync pruned it), or come
    // back: its screen is drawn again from where it now lives.
    if (readable && (isOlder() !== was || moved)) document.dispatchEvent(new CustomEvent('lg:month'));
  });
  return _loading;
}

// Back to the server's current month, from a month the sheet no longer holds.
export function chooseCurrent() {
  if (state.months.status === 'ok') _choose(state.months.data.current);
}

function _choose(month) {
  if (month === null || month === state.month) return;
  state.month = month;
  paintMonth();
  document.dispatchEvent(new CustomEvent('lg:month'));
}

export function initMonths() {
  store.remove(KEPT_ONCE);
  initPicker(_choose, shownMonths);
  el('monthPrev').addEventListener('click', () => { if (state.months.status === 'ok') _choose(monthStep(shownMonths(), state.month, -1)); });
  el('monthNext').addEventListener('click', () => { if (state.months.status === 'ok') _choose(monthStep(shownMonths(), state.month, 1)); });
  if (el('monthRetry') !== null) el('monthRetry').addEventListener('click', () => { if (state.months.status === 'failed') { _load(); paintMonth(); } });
}
