// The month picker (0.57): a year at a time, its twelve months in a grid. A
// sheet from the bottom on a phone, a panel under the month on a wide window.
// Every month, name and label is the server's (view_months); a month that is
// not in its list cannot be chosen.
import { state } from './state.js';
import { el, esc } from './utils.js';
import { icon, trapTab } from './ui.js';
import { keepFocus } from './paint.js';

let _year = '';
// The months of the screen in front (core/months.js).
let _shown = () => [];

// Pure: the years of the list, oldest first.
export function pickerYears(months) {
  return [...new Set(months.map(option => option.month.slice(0, 4)))].sort();
}

const _cell = (option, name, chosen) => `<button type="button" data-month="${esc(option.month)}" aria-label="${esc(option.label)}" title="${esc(option.label)}"${option.month === chosen ? ' aria-current="true"' : ''}>${esc(name)}</button>`;

// Pure: one year of the picker. `data` is view_months' answer.
export function pickerBody(data, year, chosen) {
  const years = pickerYears(data.months);
  const at = years.indexOf(year);
  const step = (to, name, label) => `<button type="button" class="icb" data-year="${esc(years[to] ?? '')}" data-step="${name}" aria-label="${label}"${years[to] === undefined ? ' disabled' : ''}>${icon(name)}</button>`;
  // An answer from the server of before 0.57 names no months (the first minute after a release): the months of
  // its list stand in the grid under their own names.
  const listed = data.months.filter(one => one.month.slice(0, 4) === year);
  const names = Array.isArray(data.names) && data.names.length === 12 ? data.names : [];
  const cells = names.length === 0 ? listed.slice().reverse().map(one => _cell(one, one.short_label, chosen)).join('') : names.map((name, i) => {
    const month = `${year}-${String(i + 1).padStart(2, '0')}`;
    const option = data.months.find(one => one.month === month);
    if (option === undefined) return `<button type="button" disabled>${esc(name)}</button>`;
    return _cell(option, name, chosen);
  }).join('');
  return `<h2 id="monthTitle" class="vh">${esc(data.title ?? '')}</h2>`
    + `<div class="mp-year">${step(at - 1, 'left', 'Previous year')}<b aria-live="polite">${esc(year)}</b>${step(at + 1, 'right', 'Next year')}</div>`
    + `<div class="mp-grid">${cells}</div>`
    + `<button type="button" class="mp-now" data-month="${esc(data.current)}">${esc(data.current_label ?? data.months.find(one => one.month === data.current)?.label ?? '')}</button>`;
}

function _paint() {
  keepFocus(el('monthBody'), () => { el('monthBody').innerHTML = pickerBody({ ...state.months.data, months: _shown() }, _year, state.month); });
}

export function closePicker() {
  const dialog = el('monthDialog');
  if (dialog?.open === true) dialog.close();
}

function _open() {
  if (state.months.status !== 'ok') return;
  _year = String(state.month ?? state.months.data.current).slice(0, 4);
  _paint();
  const dialog = el('monthDialog');
  // On a wide window it hangs from the month (a phone's sheet does not read these).
  const box = el('monthPick').getBoundingClientRect();
  dialog.style.setProperty('--mp-top', `${Math.round(box.bottom + 8)}px`);
  dialog.style.setProperty('--mp-mid', `${Math.round((box.left + box.right) / 2)}px`);
  if (dialog.open !== true) dialog.showModal();
  dialog.querySelector('[aria-current]')?.focus();
}

export function initPicker(choose, shown) {
  _shown = shown;
  el('monthPick').addEventListener('click', _open);
  const dialog = el('monthDialog');
  dialog.addEventListener('click', e => {
    // A press on the page beside it closes it.
    if (e.target === dialog) { closePicker(); return; }
    const b = e.target.closest('button');
    if (b === null || b.disabled) return;
    if (b.dataset.month !== undefined) { closePicker(); choose(b.dataset.month); return; }
    if (b.dataset.year === undefined) return;
    _year = b.dataset.year;
    _paint();
    // At the last year that way the button has nothing left to do: the keyboard goes to the other one.
    if (dialog.querySelector(`[data-step="${b.dataset.step}"]`)?.disabled === true) dialog.querySelector('.mp-year button:not([disabled])')?.focus();
  });
  // Escape closes the picker and nothing under it (core/nav.js listens on the document).
  dialog.addEventListener('keydown', e => { if (e.key === 'Escape') e.stopPropagation(); });
  trapTab(dialog);
}
