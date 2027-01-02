import { state } from './state.js';
import { esc } from './utils.js';
import { button } from './ui.js';

// The menu of a row (0.89): what can be done with it, floating under its
// three dots, so nothing on the page moves. A section writes the actions after
// the row, in a `.row-acts` as it always has, while `menuShown` says so; this
// file lifts that box over the page, puts it in place and shuts it. A question
// (Delete?) and a small form (a value, a payee to merge into) are in the same box.
//
// A section keeps which row is in hand in `open`, and its menu in `menu`:
// '' is no menu, 'only' the menu of a row whose details are shut, 'over' one
// over details that were open already. A link to a row sets `open` alone.

export const menuShown = (s, id) => s.open === id && (s.menu ?? '') !== '';
export const detailsShown = (s, id) => s.open === id && s.menu !== 'only';

// Pure: the dots (or a row that has nothing but its menu) were pressed.
export function pressMenu(s, id) {
  if (menuShown(s, id)) { shutMenu(s); return; }
  s.menu = s.open === id ? 'over' : 'only';
  s.open = id;
}

// Pure: a row with details was pressed.
export function pressDetails(s, id) {
  const shown = detailsShown(s, id);
  s.open = shown ? null : id;
  s.menu = '';
}

// Pure: the menu goes, and the details under it stay. True when there was one.
export function shutMenu(s) {
  if ((s.menu ?? '') === '') return false;
  if (s.menu === 'only') s.open = null;
  s.menu = '';
  return true;
}

// A row that opens on its details has its dots as a button of their own. A row
// is a button itself, and a button may not be inside another, so this one lies
// over the dots drawn in the row (`.row-w` in ledger-system.css).
export function withDots(rowHtml, name, id, shown) {
  return `<div class="row-w">${rowHtml}<button type="button" class="more-b" data-menu="${esc(id)}" data-id="${esc(id)}" aria-haspopup="true" aria-expanded="${shown}" aria-label="Actions for ${esc(name)}"></button></div>`;
}

// A link in a menu (0.93): what is recorded for this row, or what this row names. main.js opens it, and Back returns here (core/places.js).
export const linkButtons = (links, id) => (Array.isArray(links) ? links : []).filter(one => one !== null && typeof one === 'object' && typeof one.label === 'string' && typeof one.go === 'string')
  .map(one => button(one.label, { iconName: one.icon, data: { jump: one.go, id } })).join('');

// The actions of a row, in the server's order: one that has a place to go is a link.
export const actionButtons = (actions, id) => actions.map(one => (typeof one.go === 'string' ? linkButtons([one], id) : button(one.label, { iconName: one.icon, data: { act: one.key, id } }))).join('');

// ── In the page ───────────────────────────────────────────────────────────────

const BOX = '#view .row-acts:not(.due,.prob-acts)';
const GAP = 4;      // between the dots and the box, in px
const EDGE = 8;     // between the box and the edge of the window
// These keep the box: they ask something in it, or answer what was asked. Any other choice shuts it.
const ASKS = ['delete', 'retire', 'remove', 'close', 'merge', 'valuation', 'cancel', 'keep', 'reopen', 'restore', 'plan-by'];
const _asks = act => ASKS.includes(act) || /(^|-)(yes|no)$/.test(act ?? '');

let _shut = () => {};
const _box = () => globalThis.document.querySelector(BOX);

// The row a box belongs to: the one before it, or before what it is in.
export function rowOf(box) {
  for (let node = box; node !== null && node.id !== 'view'; node = node.parentElement) {
    for (let before = node.previousElementSibling; before !== null; before = before.previousElementSibling) {
      if (before.matches('.row.tap')) return before;
      if (before.matches('.row-w')) return before.querySelector('.row.tap');
    }
  }
  return null;
}

// True for the row a box belongs to and its dots.
const _ofRow = (box, node) => { const row = rowOf(box); return (row?.closest('.row-w') ?? row)?.contains(node) ?? false; };

// Pure: where the box goes, in the window. Under the dots, or over them when there is no room under them and more above;
// with room on neither side it ends where the room does, over its row.
export function placeFor(anchor, size, room) {
  const under = room.bottom - anchor.bottom - GAP, over = anchor.top - room.top - GAP;
  const up = under < size.height && over > under;
  return {
    up,
    top: Math.round(up ? Math.max(room.top, anchor.top - GAP - size.height) : Math.max(room.top, Math.min(anchor.bottom + GAP, room.bottom - size.height))),
    left: Math.round(Math.max(EDGE, Math.min(anchor.right - size.width, room.width - EDGE - size.width))),
  };
}

// What can be seen ends at the bar at the foot of a phone, and starts under the one at the top.
function _room() {
  const bar = document.querySelector('.dock')?.getBoundingClientRect(), head = document.querySelector('.top')?.getBoundingClientRect(), seen = globalThis.visualViewport ?? null;
  const foot = seen === null ? globalThis.innerHeight : seen.offsetTop + seen.height;
  return { top: Math.max(seen?.offsetTop ?? 0, head?.bottom ?? 0), bottom: Math.min(foot, bar !== undefined && bar.height > 0 ? bar.top : Infinity), width: document.documentElement.clientWidth };
}

function _place() {
  const box = _box();
  if (box === null) return;
  const row = rowOf(box);
  if (row === null) return;
  if (box.dataset.floating === undefined) {
    box.dataset.floating = '';
    const name = row.querySelector('.t')?.textContent.trim() ?? '';
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', `Actions for ${name}`);
    if (typeof box.showPopover === 'function') { box.popover = 'manual'; box.showPopover(); }
    // A row that is opened by the keyboard while it is out of sight comes into sight with its menu.
    const from = row.getBoundingClientRect(), room = _room();
    if ((from.bottom < room.top || from.top > room.bottom) && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'center' });
  }
  const mark = row.querySelector('.more')?.getBoundingClientRect();
  const line = row.getBoundingClientRect();
  // The dots are seen in a square of 28px (ledger-system.css): the box stands clear of it.
  const middle = mark === undefined ? 0 : (mark.top + mark.bottom) / 2;
  const at = placeFor({ top: mark === undefined ? line.top : middle - 14, bottom: mark === undefined ? line.bottom : middle + 14, right: line.right }, { width: box.offsetWidth, height: box.offsetHeight }, _room());
  box.style.top = `${at.top + globalThis.scrollY}px`;
  box.style.left = `${at.left + globalThis.scrollX}px`;
}

// A row that has left what can be seen takes its menu with it. A form in the box stays: the keyboard of a phone scrolls the page.
function _scrolled() {
  const box = _box();
  if (box === null || box.querySelector('input,select') !== null) return;
  const line = rowOf(box)?.getBoundingClientRect(), room = _room();
  if (line !== undefined && (line.bottom < room.top || line.top > room.bottom)) _shut();
}

function _arrows(e) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key) || e.target.matches?.('input,select,textarea')) return;
  const box = _box();
  if (box === null) return;
  const inside = box.contains(e.target);
  if (!inside && !_ofRow(box, e.target)) return;
  const items = [...box.querySelectorAll('button:not([disabled])')];
  if (items.length === 0) return;
  e.preventDefault();
  const at = items.indexOf(e.target), last = items.length - 1;
  const to = e.key === 'Home' ? 0 : e.key === 'End' ? last : e.key === 'ArrowDown' ? (at === last ? 0 : at + 1) : at <= 0 ? last : at - 1;
  items[to].focus({ preventScroll: true });
}

// Called once, by main.js. `holder` answers where the section on screen keeps its rows; `shut` puts the menu away and draws.
export function initRowMenu(holder, shut) {
  _shut = shut;
  // A box is lifted the moment it is written, before it can be seen where it was written.
  new MutationObserver(_place).observe(document.getElementById('view'), { childList: true, subtree: true });
  globalThis.addEventListener('resize', _place);
  document.addEventListener('scroll', _scrolled, { passive: true });
  document.addEventListener('keydown', _arrows);
  let pressed = null;
  // Before the section hears of it: what was chosen leaves no menu behind, whatever it draws next.
  document.addEventListener('click', e => {
    const box = _box();
    pressed = null;
    if (box === null) return;
    const button = e.target.closest?.('button') ?? null;
    if (box.contains(e.target)) {
      if (button === null || button.disabled || button.id !== '' || _asks(button.dataset.act)) return;
      const s = holder(state);
      if (s !== null) s.menu = '';
      pressed = { box, chosen: true };
    } else if (!_ofRow(box, e.target)) pressed = { box, chosen: false };
  }, true);
  // After it: a press anywhere else shuts the menu, unless it drew the screen again itself.
  document.addEventListener('click', () => {
    if (pressed === null || !pressed.box.isConnected) return;
    if (pressed.chosen) pressed.box.remove();
    else if (pressed.box.querySelector('input,select') === null) _shut();
  });
  // A change was made: the list comes back with its menu shut.
  document.addEventListener('lg:reload', e => { const s = holder(state); if (s !== null && e.detail?.keepForms !== true) s.menu = ''; }, true);
}
