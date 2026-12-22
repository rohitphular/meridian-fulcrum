import { state } from './state.js';
import { el, esc, store, dockLayout } from './utils.js';
import { icon, pageHead, card, button } from './ui.js';
import { SECTIONS } from '../sections/sections.js';
import { showMonth, isOlder, chooseCurrent } from './months.js';

const _byKey = key => SECTIONS.find(s => s.key === key);

export function showSection(key) {
  const section = _byKey(key) ?? SECTIONS[0];
  // A section that is being left may have something to put away.
  if (state.section !== null && state.section !== section.key) document.dispatchEvent(new CustomEvent('lg:leave', { detail: { section: state.section } }));
  state.section = section.key;
  state.moreOpen = false;
  store.set('section', section.key);
  drawNav();
  showMonth(section.month === true);
  if (section.sheetOnly === true && isOlder() && heldReadable(state.settings.data)) { _renderHeld(section, el('view')); return; }
  section.render(el('view'));
}

export function heldReadable(settings) {
  const words = settings?.sync?.window?.older;
  return words !== null && typeof words === 'object' && ['held_text', 'held_hint', 'back_label'].every(key => typeof words[key] === 'string');
}

// A screen that works on the sheet, while the month chosen is one the sheet
// no longer holds. The words are the server's.
export function heldCard(section, month, words) {
  return pageHead(section.label, month) + card('', `<p class="held-text">${esc(words.held_text)}</p><p class="mut held-hint">${esc(words.held_hint)}</p><div class="ctl">${button(words.back_label, { id: 'heldBack', iconName: 'left', variant: 'primary' })}</div>`);
}

function _renderHeld(section, mount) {
  const option = state.months.data.months.find(entry => entry.month === state.month);
  mount.innerHTML = `<div id="heldRoot" class="narrow">${heldCard(section, option.label, state.settings.data.sync.window.older)}</div>`;
  el('heldBack').addEventListener('click', chooseCurrent);
}

// Sidebar / rail, phone dock and the More sheet are all drawn from SECTIONS.
export function drawNav() {
  const { main, rest, raised } = dockLayout(SECTIONS.map(s => s.key));
  const current = key => (key === state.section ? 'page' : 'false');
  const button = (section, dock) => {
    const fab = dock && raised && section.key === 'add';
    const label = dock && section.dockLabel ? section.dockLabel : section.label;
    return `<button type="button" data-section="${esc(section.key)}" aria-current="${current(section.key)}" title="${esc(section.label)}"${fab ? ' class="fab"' : ''}>${fab ? `<i>${icon('plus')}</i>` : icon(section.icon)}<span>${esc(label)}</span></button>`;
  };
  el('tabNav').innerHTML = SECTIONS.map(s => button(s, false)).join('');
  el('dock').innerHTML = main.map(key => button(_byKey(key), true)).join('')
    + (rest.length > 0 ? `<button type="button" id="moreToggle" aria-expanded="${state.moreOpen}" aria-current="${rest.includes(state.section) ? 'page' : 'false'}">${icon('more')}<span>More</span></button>` : '');
  el('moreGrid').innerHTML = rest.map(key => button(_byKey(key), false)).join('');
  el('moreSheet').hidden = !state.moreOpen;
}

export function initNav() {
  // One listener for sidebar, dock and More sheet: they are redrawn on every change.
  el('appShell').addEventListener('click', e => {
    const button = e.target.closest('button');
    if (button !== null && button.id === 'moreToggle') { state.moreOpen = !state.moreOpen; drawNav(); return; }
    if (button !== null && button.dataset.section !== undefined) { showSection(button.dataset.section); window.scrollTo(0, 0); return; }
    if (state.moreOpen) { state.moreOpen = false; drawNav(); }
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && state.moreOpen) { state.moreOpen = false; drawNav(); }
  });
}
