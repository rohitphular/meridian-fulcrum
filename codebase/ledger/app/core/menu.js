import { icon } from './ui.js';
import { esc } from './utils.js';
import { MENU, DOCK } from '../sections/sections.js';

// The menu (1.4): one list of screens, the same on every device (MENU in
// sections/). A computer has it at the left with names, a tablet with the name
// under each icon; a phone has three of them in its bar with the + between
// them, and the rest as boxes under More. Everything here is markup;
// core/nav.js draws it and hears a press.

const _button = (section, current, { label = section.label, className = '' } = {}) =>
  `<button type="button" data-section="${esc(section.key)}" aria-current="${current}" title="${esc(section.label)}"${className === '' ? '' : ` class="${className}"`}>${className === 'fab' ? `<i>${icon(section.icon)}</i>` : icon(section.icon)}<span>${esc(label)}</span></button>`;

// 'page' for the screen in front; 'true' for Home while Alerts, which the bell opens, is.
const _at = (key, shown) => (key === shown ? 'page' : key === 'home' && shown === 'alerts' ? 'true' : 'false');
const _all = (keys, shown, sectionOf) => keys.map(key => _button(sectionOf(key), _at(key, shown))).join('');

export const sideHtml = (shown, sectionOf) => MENU.map(keys => _all(keys, shown, sectionOf)).join('<hr>');

// `form` is the one with a shortcut in the middle of the bar (New transaction): never the current screen.
export function dockHtml(shown, form, moreOpen, sectionOf) {
  const at = MENU.flat().includes(shown) && !DOCK.includes(shown) ? 'page' : 'false';
  return _all(DOCK.slice(0, 2), shown, sectionOf) + _button(form, 'false', { label: form.dockLabel, className: 'fab' }) + _all(DOCK.slice(2), shown, sectionOf)
    + `<button type="button" id="moreToggle" aria-haspopup="dialog" aria-expanded="${moreOpen}" aria-current="${at}">${icon('more')}<span>More</span></button>`;
}

// The More sheet: every screen the bar has no room for, in the order of the menu.
export const sheetHtml = (shown, sectionOf) => `<div class="sheet-grid">${_all(MENU.flat().filter(key => !DOCK.includes(key)), shown, sectionOf)}</div>`;
