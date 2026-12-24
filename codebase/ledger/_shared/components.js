// Shared pieces every screen is built from. Each returns an HTML string.
// Text arguments are escaped here; arguments named `html` are inserted as
// given and must already be safe.
import { esc } from './utils.js';
import { icon } from './icons.js';

export const chip = (iconName, tone = '') => `<span class="chip ${esc(tone)}">${icon(iconName)}</span>`;

// The page title, with at most one short line under it: the one h1 of the
// view (a card's title is an h2, a heading inside a card an h3). No icon: the
// navigation already shows which section this is.
export function pageHead(title, sub = '') {
  return `<div class="ph"><h1>${esc(title)}</h1>${sub === '' ? '' : `<p class="sub">${esc(sub)}</p>`}</div>`;
}

export function card(title, html) {
  return `<div class="card">${title === '' ? '' : `<h2>${esc(title)}</h2>`}${html}</div>`;
}

// tone: ok | err | warn
export function message(tone, text, html = '') {
  const iconName = tone === 'ok' ? 'check' : tone === 'err' ? 'alert' : 'info';
  return `<div class="msg ${esc(tone)}" role="${tone === 'err' ? 'alert' : 'status'}">${icon(iconName)}<div>${esc(text)}${html}</div></div>`;
}

export function emptyState(iconName, text) {
  return `<div class="empty">${icon(iconName)}<p>${esc(text)}</p></div>`;
}

// variant: '' (plain) | primary | danger | link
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
