import { esc } from './utils.js';
import { icon } from './ui.js';

// The fields that open a list of their own over the page (0.66), drawn
// and opened in one place so that they look and behave the same wherever they
// are: a name to type or to pick (`nameField`), several to tick
// (`tickField`) and one of a few with a sample (`sampleField`). Both look like the app's dropdowns.
//
// A name field is a text field first: what is typed is its value, and picking
// a name types it (an `input` and a `change`, as by hand), so the screen it is
// on knows nothing of the list. Its names are in a <datalist> (`names`), which
// one screen can share between many fields; it has no `list`, so the browser
// never shows its own.

const NEW_NAME = name => `Add \u201c${name}\u201d as a new payee`;
// The heights of a list, and what is left free beside it, in px.
const TALLEST = 290;
const SHORTEST = 100;
const GAP = 8;

export const nameList = (id, names) => `<datalist id="${esc(id)}">${names.map(name => `<option value="${esc(name)}"></option>`).join('')}</datalist>`;

// `more` is what else the input carries (data-field, maxlength, placeholder), as it is written.
export function nameField(id, names, value, more = '') {
  return `<div class="combo"><input id="${esc(id)}" data-combo="${esc(names)}" role="combobox" aria-autocomplete="list" aria-haspopup="listbox" aria-expanded="false" aria-controls="${esc(id)}List" autocomplete="off" ${more} value="${esc(value)}">`
    + `<div class="combo-l" id="${esc(id)}List" role="listbox" hidden></div></div>`;
}

// `people` is [{ key, label, on }]; a press on one is the screen's to answer (`data-${data}`).
export function tickField(id, label, hint, people, data) {
  return `<div class="combo"><button type="button" class="combo-b" id="${esc(id)}Open" data-ticks aria-expanded="false" aria-controls="${esc(id)}" aria-labelledby="${esc(label)} ${esc(id)}Said" aria-describedby="${esc(hint)}"><span id="${esc(id)}Said">${esc(tickedText(people))}</span></button>`
    + `<div class="combo-l" id="${esc(id)}" role="group" aria-labelledby="${esc(label)}" hidden>${people.map(one =>
      `<button type="button" role="checkbox" aria-checked="${one.on}" data-${data}="${esc(one.key)}"><span class="tick" aria-hidden="true">${icon('check')}</span><span>${esc(one.label)}</span></button>`).join('')}</div></div>`;
}

// One of a few, each with something to see before its name (0.96: a theme and its colours). `options` is
// [{ key, label, sample }], `sample` being markup; a press on one is the screen's to answer (`data-${data}`).
export function sampleField(id, label, options, value, data) {
  const shown = options.find(one => one.key === value) ?? options[0];
  return `<div class="combo"><button type="button" class="combo-b" id="${esc(id)}" data-ticks aria-expanded="false" aria-controls="${esc(id)}List" aria-labelledby="${esc(label)} ${esc(id)}Said">${shown.sample}<span id="${esc(id)}Said">${esc(shown.label)}</span></button>`
    + `<div class="combo-l" id="${esc(id)}List" role="radiogroup" aria-labelledby="${esc(label)}" hidden>${options.map(one =>
      `<button type="button" role="radio" aria-checked="${one.key === shown.key}" data-${data}="${esc(one.key)}">${one.sample}<span>${esc(one.label)}</span></button>`).join('')}</div></div>`;
}

// Those ticked, by name, as the closed field says them.
export const tickedText = people => people.filter(one => one.on).map(one => one.label).join(', ');

// The names a list shows for what is typed: those that start with it, then those that have it further in. All of
// them for nothing typed, and for a name that is one of them (the field was opened to change it). Pure.
export function namesFor(names, typed) {
  const plain = text => text.trim().toLowerCase();
  const q = plain(typed);
  const exact = names.some(name => plain(name) === q);
  if (q === '' || exact) return { names, exact, isNew: false };
  const starts = names.filter(name => plain(name).startsWith(q));
  const inside = names.filter(name => !plain(name).startsWith(q) && plain(name).includes(q));
  return { names: [...starts, ...inside], exact, isNew: true };
}

// ── Opening and choosing ──────────────────────────────────────────────────────

let _open = null;   // { field, list, at } — `at` is the row the arrows are on, -1 for none

function _close() {
  if (_open === null) return;
  _open.list.hidden = true;
  _open.field.setAttribute('aria-expanded', 'false');
  _open.field.removeAttribute('aria-activedescendant');
  _open = null;
}

// Under its field, or over it when there is more room there; never taller than that room. What can be seen ends at the
// bar at the foot of a phone, or higher up at the keyboard on the screen, which covers the page without making it smaller.
const _place = () => placeList(_open.field, _open.list, TALLEST);
export function placeList(field, list, tallest) {
  const box = field?.getBoundingClientRect?.();
  if (box === undefined) return;
  const bar = document.querySelector('.dock')?.getBoundingClientRect(), head = document.querySelector('.top')?.getBoundingClientRect(), seen = globalThis.visualViewport ?? null;
  const from = Math.max(seen?.offsetTop ?? 0, head?.bottom ?? 0);
  const to = Math.min(seen === null ? globalThis.innerHeight : seen.offsetTop + seen.height, bar !== undefined && bar.height > 0 ? bar.top : Infinity);
  const under = to - box.bottom - GAP, over = box.top - from - GAP, up = under < tallest && over > under;
  list.classList.toggle('up', up);
  list.style.maxHeight = `${Math.max(SHORTEST, Math.min(tallest, Math.floor(up ? over : under)))}px`;
}

function _show(field) {
  const list = document.getElementById(field.getAttribute('aria-controls'));
  if (list === null) return;
  if (_open !== null && _open.field !== field) _close();
  _open = { field, list, at: -1 };
  if (field.dataset.combo !== undefined && !_fill()) return;
  list.hidden = false;
  field.setAttribute('aria-expanded', 'true');
  _place();
  list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
}

// The rows for what is typed. With none to show (no payee yet, and nothing typed) the list stays shut.
function _fill() {
  const { field, list } = _open;
  const names = [...(document.getElementById(field.dataset.combo)?.options ?? [])].map(option => option.value);
  const found = namesFor(names, field.value);
  const row = (name, label, extra = '') => `<button type="button" role="option" tabindex="-1" data-name="${esc(name)}" aria-selected="${name.toLowerCase() === field.value.trim().toLowerCase() && extra === ''}">${extra}<span>${esc(label)}</span></button>`;
  const rows = found.names.map(name => row(name, name)).concat(found.isNew ? [row(field.value.trim(), field.dataset.new === undefined ? NEW_NAME(field.value.trim()) : `\u201c${field.value.trim()}\u201d`, icon('plus'))] : []);
  if (rows.length === 0) { _close(); return false; }
  list.innerHTML = rows.join('');
  [...list.children].forEach((node, i) => { node.id = `${list.id}${i}`; });
  _open.at = -1;
  field.removeAttribute('aria-activedescendant');
  return true;
}

function _move(step) {
  const rows = [..._open.list.children];
  _open.at = (_open.at + step + rows.length + (_open.at === -1 && step === -1 ? 1 : 0)) % rows.length;
  rows.forEach((row, i) => row.classList.toggle('at', i === _open.at));
  rows[_open.at].scrollIntoView({ block: 'nearest' });
  _open.field.setAttribute('aria-activedescendant', rows[_open.at].id);
}

function _choose(name) {
  const { field } = _open;
  _close();
  field.value = name;
  field.focus({ preventScroll: true });
  _picking = true;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  _picking = false;
  field.dispatchEvent(new Event('change', { bubbles: true }));
}
let _picking = false;

// Called once, by main.js. Everything is listened for on the document, so a field works as soon as it is drawn.
export function initCombo() {
  // A press anywhere else shuts it. `pointerdown`, as a phone sends no mouse event for a tap on plain page.
  document.addEventListener('pointerdown', e => { if (_open !== null && !_open.list.contains(e.target) && !_open.field.contains(e.target)) _close(); });
  // One in the list leaves the keyboard in the field.
  document.addEventListener('mousedown', e => { if (_open !== null && _open.field.dataset.combo !== undefined && e.target !== _open.list && _open.list.contains(e.target)) e.preventDefault(); });
  // The keyboard on the screen came or went.
  globalThis.visualViewport?.addEventListener('resize', () => { if (_open !== null && _open.field.isConnected) _place(); });
  document.addEventListener('click', e => {
    const field = e.target.closest?.('[data-combo],[data-ticks]') ?? null;
    if (field !== null) {
      if (_open !== null && _open.field === field) { if (field.dataset.ticks !== undefined) _close(); } else _show(field);
      return;
    }
    const row = e.target.closest?.('.combo-l [data-name]') ?? null;
    if (row !== null && _open !== null) _choose(row.dataset.name);
  });
  document.addEventListener('input', e => { if (!_picking && e.target.dataset?.combo !== undefined) _show(e.target); });
  // The keyboard went to another field.
  document.addEventListener('focusin', e => { if (_open !== null && !_open.field.contains(e.target) && !_open.list.contains(e.target)) _close(); });
  // Before the screen and the app hear the key: Escape shuts the list and nothing else, Enter picks and does not save.
  document.addEventListener('keydown', e => {
    // A draw took the field away with its list.
    if (_open !== null && !_open.field.isConnected) _open = null;
    const typing = e.target.dataset?.combo !== undefined;
    const taken = () => { e.preventDefault(); e.stopPropagation(); };
    if (_open === null) {
      if (typing && e.key === 'ArrowDown') { taken(); _show(e.target); }
      return;
    }
    if (e.key === 'Escape') { const { field } = _open; taken(); _close(); field.focus({ preventScroll: true }); return; }
    if (typing) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { taken(); _move(e.key === 'ArrowDown' ? 1 : -1); }
      else if (e.key === 'Enter' && _open.at !== -1) { taken(); _choose(_open.list.children[_open.at].dataset.name); }
      else if (e.key === 'Enter') _close();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    // Between the ticks, from the closed field into the first.
    const rows = [..._open.list.children], at = rows.indexOf(e.target);
    taken();
    rows[at === -1 ? 0 : (at + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length].focus();
  }, true);
}
