// Shared pieces every screen is built from. Each returns an HTML string.
// Text arguments are escaped here; arguments named `html` are inserted as
// given and must already be safe.
import { esc } from './utils.js';
import { icon } from './icons.js';

export const chip = (iconName, tone = '') => `<span class="chip ${esc(tone)}">${icon(iconName)}</span>`;

// A row's tile with what KIND of transaction it is on its corner (0.41): the
// category's icon in the tile, and a small round marker with the kind's own
// icon, named for a screen reader and the pointer. `mark` is { key, label,
// icon } as the server sends them (a row's kind_key, kind_value, kind_icon);
// without a label or an icon the tile is drawn as before, with no marker.
export function kindChip(iconName, mark = null) {
  const key = typeof mark?.key === 'string' ? mark.key : '';
  if (typeof mark?.label !== 'string' || mark.label === '' || typeof mark?.icon !== 'string' || mark.icon === '') return chip(iconName, key);
  return `<span class="chip kinded ${esc(key)}">${icon(iconName)}<span class="kind-mark ${esc(key)}" role="img" aria-label="${esc(mark.label)}" title="${esc(mark.label)}">${icon(mark.icon)}</span></span>`;
}

// The head of every screen (0.41): the page title, with at most one short
// line under it, and on the same row, at the right, what the screen can start
// (`actionsHtml`: its main button first, so the keyboard reaches it straight
// after the title, then any secondary action). The title is the one h1 of the
// view (a card's title is an h2, a heading inside a card an h3). No icon: the
// navigation shows which section this is. Without actions the head is the
// title alone, as it always was.
export function pageHead(title, sub = '', actionsHtml = '') {
  const words = `<h1>${esc(title)}</h1>${sub === '' ? '' : `<p class="sub">${esc(sub)}</p>`}`;
  return actionsHtml === '' ? `<div class="ph">${words}</div>` : `<div class="ph ph-row"><div class="ph-t">${words}</div><div class="ph-acts">${actionsHtml}</div></div>`;
}

// The one row of controls under the head (0.41): what narrows the list
// (search, filters) from the left, what else can be done from the right.
// Either side may be empty; with both empty nothing is drawn.
export function toolbar(leftHtml, rightHtml = '', { id = '', className = '' } = {}) {
  if (leftHtml === '' && rightHtml === '') return '';
  return `<div class="tools${className === '' ? '' : ' ' + esc(className)}"${id === '' ? '' : ` id="${esc(id)}"`}>`
    + (leftHtml === '' ? '' : `<div class="tools-l">${leftHtml}</div>`)
    + (rightHtml === '' ? '' : `<div class="tools-r">${rightHtml}</div>`) + '</div>';
}

// The screen's figures in one compact line (0.41): each item is a label over
// its value, with a rule between items; the first one leads. `items` is
// [{ label, text, tone?, note?, icon? }], every word the server's; `note` is a
// sentence or a list of them. An empty list draws nothing. `label` names the
// group for a screen reader.
export function statStrip(items, { label = '', className = '' } = {}) {
  const list = Array.isArray(items) ? items.filter(item => item !== null && typeof item === 'object') : [];
  if (list.length === 0) return '';
  return `<dl class="strip${className === '' ? '' : ' ' + esc(className)}"${label === '' ? '' : ` aria-label="${esc(label)}"`}>` + list.map((item, index) =>
    `<div class="strip-i${index === 0 ? ' lead' : ''}">${typeof item.icon === 'string' && item.icon !== '' ? icon(item.icon) : ''}<div><dt>${esc(item.label)}</dt>`
    + `<dd>${item.text === '' ? '' : `<b${typeof item.tone === 'string' && item.tone !== '' ? ` class="${esc(item.tone)}"` : ''}>${esc(item.text)}</b>`}`
    + (Array.isArray(item.note) ? item.note : [item.note]).filter(note => typeof note === 'string' && note !== '').map(note => `<small>${esc(note)}</small>`).join('')
    + '</dd></div></div>').join('') + '</dl>';
}

export function card(title, html) {
  return `<div class="card">${title === '' ? '' : `<h2>${esc(title)}</h2>`}${html}</div>`;
}

// tone: ok | err | warn
export function message(tone, text, html = '') {
  const iconName = tone === 'ok' ? 'check' : tone === 'err' ? 'alert' : 'info';
  return `<div class="msg ${esc(tone)}" role="${tone === 'err' ? 'alert' : 'status'}">${icon(iconName)}<div>${esc(text)}${html}</div></div>`;
}

// Nothing to list yet: one compact line, with what to do about it beside the
// words (`actionHtml`, a button) when the screen has something to offer.
export function emptyState(iconName, text, actionHtml = '') {
  return `<div class="empty">${icon(iconName)}<p>${esc(text)}</p>${actionHtml}</div>`;
}

// The one button hierarchy (0.42). variant: '' (secondary: an outline) |
// primary (the screen's or the form's one main action, filled) | link (quiet:
// words only, for a way through or a small change) | danger (destructive: an
// outline in the warning colour, kept apart from the others).
export function button(label, { id = '', iconName = '', variant = '', data = {} } = {}) {
  const attrs = Object.entries(data).map(([k, v]) => ` data-${esc(k)}="${esc(v)}"`).join('');
  return `<button type="button"${id === '' ? '' : ` id="${esc(id)}"`}${variant === '' ? '' : ` class="${esc(variant)}"`}${attrs}>${iconName === '' ? '' : icon(iconName)}${esc(label)}</button>`;
}

// A list row: icon chip, title, muted line, right-hand value.
// `open` makes it a tappable row that reveals its actions.
export function listRow({ iconName = 'dot', tone = '', title, meta = '', valueHtml = '', open = '' }) {
  const tap = open === '' ? '' : ` tap" tabindex="0" role="button" data-open="${esc(open)}`;
  return `<div class="row${tap}">${chip(iconName, tone)}<div class="body"><div class="t">${esc(title)}</div>${meta === '' ? '' : `<div class="m">${esc(meta)}</div>`}</div>${valueHtml === '' ? '' : `<div class="amt">${valueHtml}</div>`}</div>`;
}

// Two-column facts table.
export function facts(rows) {
  return `<div class="scroll"><table class="kvt"><tbody>${rows.map(([label, valueHtml]) => `<tr><td>${esc(label)}</td><td>${valueHtml}</td></tr>`).join('')}</tbody></table></div>`;
}
