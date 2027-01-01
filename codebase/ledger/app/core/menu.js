import { icon } from './ui.js';
import { esc } from './utils.js';
import { GROUPS } from '../sections/sections.js';

// The menu (0.94): six places, the same on a desktop and a phone. A place with
// more than one screen opens on its first, and its screens stand as tabs over
// the page (`tabsHtml`). On a phone the dock has the first three places with
// the + between them, and More lists the screens of the rest. Everything here
// is markup from the two lists of sections/; core/nav.js draws it and hears a press.

export const groupOf = key => GROUPS.find(group => group.keys.includes(key) || (group.also ?? []).includes(key));

const _DOCK = 3;
const _button = (key, label, iconName, current, { title = label, className = '' } = {}) =>
  `<button type="button" data-section="${esc(key)}" aria-current="${current}" title="${esc(title)}"${className === '' ? '' : ` class="${className}"`}>${className === 'fab' ? `<i>${icon(iconName)}</i>` : icon(iconName)}<span>${esc(label)}</span></button>`;

// The place the screen in front is in: 'page' when it is that screen itself, 'true' when it is another of the place's.
const _at = (group, shown) => (group.keys[0] === shown ? 'page' : groupOf(shown) === group ? 'true' : 'false');
const _place = (group, shown) => _button(group.keys[0], group.label, group.icon, _at(group, shown));

export const sideHtml = shown => GROUPS.map(group => _place(group, shown)).join('');

// `form` is the one with a shortcut in the middle of the dock (New transaction): never the current place.
export function dockHtml(shown, form, moreOpen) {
  const places = GROUPS.slice(0, _DOCK).map(group => _place(group, shown));
  places.splice(2, 0, _button(form.key, form.dockLabel, form.icon, 'false', { title: form.label, className: 'fab' }));
  return places.join('') + `<button type="button" id="moreToggle" aria-haspopup="dialog" aria-expanded="${moreOpen}" aria-current="${GROUPS.indexOf(groupOf(shown)) >= _DOCK ? 'page' : 'false'}">${icon('more')}<span>More</span></button>`;
}

// The More sheet: each place the dock has no room for, with its screens under its name.
export function sheetHtml(shown, sectionOf) {
  return GROUPS.slice(_DOCK).map(group => `<section aria-label="${esc(group.label)}"><h2>${esc(group.label)}</h2><div class="sheet-grid">${group.keys.map(key => sectionOf(key)).map(section => _button(section.key, section.label, section.icon, section.key === shown ? 'page' : 'false')).join('')}</div></section>`).join('');
}

// The screens of the place in front, over the page; '' for a place that is one screen.
export function tabsHtml(shown, sectionOf) {
  const group = groupOf(shown);
  return group === undefined || group.keys.length < 2 ? '' : group.keys.map(key => sectionOf(key)).map(section => _button(section.key, section.label, section.icon, section.key === shown ? 'page' : 'false')).join('');
}
