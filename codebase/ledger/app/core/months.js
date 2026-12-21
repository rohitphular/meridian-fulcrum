// The month picker in the header: previous, a list, next. It shows only on
// screens about a month, lists what view_months sends, and tells the app when
// the month changes (`lg:month`). It never works a month out for itself.
import { state } from './state.js';
import { el, esc } from './utils.js';
import { LedgerAPI } from './api.js';

const NARROW = '(max-width:479px)';   // the short label, "Oct 2026", under this width

let _loading = null;
let _wanted = false;   // the section on screen is about a month

const _narrow = () => globalThis.matchMedia?.(NARROW).matches === true;

// Where `month` sits in the list (newest first), or -1.
export function monthIndex(months, month) {
  return months.findIndex(option => option.month === month);
}

// The month a step lands on: -1 is the previous (older) month, +1 the next.
// null when there is none that way.
export function monthStep(months, month, step) {
  const at = monthIndex(months, month);
  const to = at - step;
  return at === -1 || to < 0 || to >= months.length ? null : months[to].month;
}

export function paintMonth() {
  const select = el('monthSelect');
  const m = state.months;
  const show = _wanted && m.status === 'ok';
  select.hidden = !show;
  if (!show) return;
  const short = _narrow();
  select.innerHTML = m.data.months.map(option =>
    `<option value="${esc(option.month)}"${option.month === state.month ? ' selected' : ''}>${esc(short ? option.short_label : option.label)}</option>`).join('');
  el('monthPrev').disabled = monthStep(m.data.months, state.month, -1) === null;
  el('monthNext').disabled = monthStep(m.data.months, state.month, 1) === null;
}

// Called by the navigation with every section shown.
export function showMonth(wanted) {
  _wanted = wanted;
  paintMonth();
  if (wanted && state.months.status === 'idle') _load();
}

function _load() {
  if (_loading !== null) return _loading;
  state.months = { status: 'loading', data: null };
  _loading = LedgerAPI.viewMonths().then(response => {
    _loading = null;
    const data = response.ok === true ? response.data : null;
    const readable = data !== null && typeof data === 'object' && Array.isArray(data.months) && typeof data.current === 'string';
    // Without the list the picker stays hidden and the screens show this month.
    state.months = readable ? { status: 'ok', data } : { status: 'failed', data: null };
    if (readable && monthIndex(data.months, state.month) === -1) state.month = data.current;
    paintMonth();
  });
  return _loading;
}

function _choose(month) {
  if (month === null || month === state.month) return;
  state.month = month;
  paintMonth();
  document.dispatchEvent(new CustomEvent('lg:month'));
}

export function initMonths() {
  el('monthSelect').addEventListener('change', e => _choose(e.target.value));
  el('monthPrev').addEventListener('click', () => { if (state.months.status === 'ok') _choose(monthStep(state.months.data.months, state.month, -1)); });
  el('monthNext').addEventListener('click', () => { if (state.months.status === 'ok') _choose(monthStep(state.months.data.months, state.month, 1)); });
  globalThis.matchMedia?.(NARROW).addEventListener('change', paintMonth);
}
