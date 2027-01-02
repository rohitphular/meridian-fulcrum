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
// navigation shows which section this is. Below the top level of a section
// (0.55) the head starts with the trail (`trail`, see `crumbs`) and the title
// is the place itself, the trail's last entry; `id` lets the keyboard be put
// on the title of a place that was just opened.
// Without actions the head is the title alone, as it always was. How the
// screen's figures are worked out (`how`, 0.99) is one small "i" beside the
// title; `howSlot` names an empty place for it, filled later.
export function pageHead(title, sub = '', actionsHtml = '', trail = [], { id = '', how = null, howSlot = '' } = {}) {
  const info = infoButton(how), h1 = `<h1${id === '' ? '' : ` id="${esc(id)}" tabindex="-1"`}>${esc(title)}</h1>`;
  const line = info === '' && howSlot === '' ? h1 : `<div class="ph-h">${h1}${howSlot === '' ? info : `<span class="ph-i" id="${esc(howSlot)}">${info}</span>`}</div>`;
  const words = `${crumbs(trail)}${line}${sub === '' ? '' : `<p class="sub">${esc(sub)}</p>`}`;
  return actionsHtml === '' ? `<div class="ph">${words}</div>` : `<div class="ph ph-row"><div class="ph-t">${words}</div><div class="ph-acts">${actionsHtml}</div></div>`;
}

// Where a screen is, above its title (0.55): the trail from the section down
// to what is on screen. `trail` is [{ label, go }]: every entry but the last
// is a link to the place `go` names (a deep link, opened by the page's one
// listener: `data-crumb`), the last is the place itself. A screen at the top
// level sends none and nothing is drawn. On a phone the trail is one link
// back to the place above (ledger-pages.css). Every label is escaped here.
export function crumbs(trail) {
  const list = (Array.isArray(trail) ? trail : []).filter(one => one !== null && typeof one === 'object' && typeof one.label === 'string' && one.label !== '');
  if (list.length < 2) return '';
  return '<nav class="crumbs" aria-label="Breadcrumb"><ol>' + list.map((one, i) => (i === list.length - 1
    ? `<li aria-current="page">${esc(one.label)}</li>`
    : `<li><a href="#view" data-crumb="${esc(typeof one.go === 'string' ? one.go : '')}">${esc(one.label)}</a></li>`)).join('') + '</ol></nav>';
}

// One choice out of a few, as a row of equal segments (0.55): the kind of a
// transaction, and anywhere else one of a short list is chosen. `options` is
// the server's [{ key, label, icon?, hint?, count? }]; `value` the key chosen;
// `name` the data attribute a segment carries its key in (data-kind, data-seg).
// `labelledBy` names the element that says what is being chosen.
export function segmented(options, { value = '', name = 'seg', labelledBy = '', label = '', id = '', className = '' } = {}) {
  const list = (Array.isArray(options) ? options : []).filter(one => one !== null && typeof one === 'object' && typeof one.key === 'string' && typeof one.label === 'string');
  if (list.length === 0) return '';
  return `<div class="seg segs${className === '' ? '' : ' ' + esc(className)}"${id === '' ? '' : ` id="${esc(id)}"`} role="group"${labelledBy === '' ? '' : ` aria-labelledby="${esc(labelledBy)}"`}${label === '' ? '' : ` aria-label="${esc(label)}"`}>`
    + list.map(one => `<button type="button" data-${esc(name)}="${esc(one.key)}" aria-pressed="${one.key === value}">`
      + `${typeof one.icon === 'string' && one.icon !== '' ? icon(one.icon) : ''}<span class="seg-l">${esc(one.label)}${typeof one.count === 'string' && one.count !== '' ? ` <i class="seg-n">${esc(one.count)}</i>` : ''}</span>`
      + `${typeof one.hint === 'string' && one.hint !== '' ? `<small class="seg-h">${esc(one.hint)}</small>` : ''}</button>`).join('') + '</div>';
}

// A dropdown of the toolbar with its word before it (0.55): Show, Period, and
// every other choice of what a screen shows. `options` is [{ value, label }].
export function picker(id, label, options, value = '', { className = '' } = {}) {
  const list = (Array.isArray(options) ? options : []).filter(one => one !== null && typeof one === 'object');
  const option = one => `<option value="${esc(one.value)}"${one.value === value ? ' selected' : ''}>${esc(one.label)}</option>`;
  return `<label class="pick-l${className === '' ? '' : ' ' + esc(className)}" for="${esc(id)}"><span>${esc(label)}</span><select id="${esc(id)}">`
    // An entry with `options` of its own is a named group of them (0.64).
    + list.map(one => (Array.isArray(one.options) ? `<optgroup label="${esc(one.label)}">${one.options.map(option).join('')}</optgroup>` : option(one))).join('') + '</select></label>';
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

// The screen's figures in one strip (0.41; the one summary of every screen
// since 0.46): each item is a label over its value, with a rule between
// items; the first one leads. `items` is [{ label, text, tone?, note?, icon? }],
// every word the server's. An item has at most ONE short note: of a list of
// them only the first is drawn, and anything longer belongs behind the
// screen's disclosure (`disclosure` below). An empty list draws nothing.
// `info` ({ label, lines }, 1.17) is what the figure means: an "i" beside its
// label; a figure without one is drawn as before.
// `label` names the group for a screen reader.
export function statStrip(items, { label = '', className = '' } = {}) {
  const list = Array.isArray(items) ? items.filter(item => item !== null && typeof item === 'object') : [];
  if (list.length === 0) return '';
  const noteOf = item => (Array.isArray(item.note) ? item.note : [item.note]).find(note => typeof note === 'string' && note !== '') ?? '';
  return `<dl class="strip${className === '' ? '' : ' ' + esc(className)}"${label === '' ? '' : ` aria-label="${esc(label)}"`}>` + list.map((item, index) =>
    `<div class="strip-i${index === 0 ? ' lead' : ''}">${typeof item.icon === 'string' && item.icon !== '' ? icon(item.icon) : ''}<div><dt>${esc(item.label)}${infoButton(item.info)}</dt>`
    + `<dd>${item.text === '' || item.text === undefined ? '' : `<b${typeof item.tone === 'string' && item.tone !== '' ? ` class="${esc(item.tone)}"` : ''}>${esc(item.text)}</b>`}`
    + (noteOf(item) === '' ? '' : `<small>${esc(noteOf(item))}</small>`)
    + '</dd></div></div>').join('') + '</dl>';
}

// How a screen's figures are worked out, and its rules (0.46): one closed
// disclosure under the strip, the same on every screen. `how` is the server's
// { label, lines: [sentence] }; with no line nothing is drawn. Nothing that
// needs doing is ever put in here: a warning stays a message on the page.
export function disclosure(how, { id = '', className = '' } = {}) {
  const lines = Array.isArray(how?.lines) ? how.lines.filter(line => typeof line === 'string' && line !== '') : [];
  if (lines.length === 0 || typeof how.label !== 'string' || how.label === '') return '';
  return `<details class="how${className === '' ? '' : ' ' + esc(className)}"${id === '' ? '' : ` id="${esc(id)}"`}><summary>${esc(how.label)}</summary>`
    + `<div class="how-b">${lines.map(line => `<p>${esc(line)}</p>`).join('')}</div></details>`;
}

// The same as one small "i" beside a title (0.99). Its words float over the
// page, so nothing moves; Escape or a press anywhere else shuts it (initInfo).
export function infoButton(how) {
  const html = disclosure(how, { className: 'how-i' });
  return html === '' ? '' : html.replace(`<summary>${esc(how.label)}</summary>`, () => `<summary>${icon('info')}<span class="vh">${esc(how.label)}</span></summary>`);
}

// Called once, by main.js.
export function initInfo(doc) {
  const shut = keep => { let any = null; doc.querySelectorAll('details.how-i[open]').forEach(one => { if (one !== keep) { one.open = false; any = one; } }); return any; };
  doc.addEventListener('click', e => { shut(e.target.closest?.('details.how-i') ?? null); });
  // Opened near the foot of the window, its words are brought up where they can be read (1.17).
  doc.addEventListener('toggle', e => { if (e.target.matches?.('details.how-i[open]')) e.target.querySelector('.how-b')?.scrollIntoView({ block: 'nearest' }); }, true);
  doc.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const was = shut(null);
    if (was === null) return;
    e.stopPropagation(); e.preventDefault();
    was.querySelector('summary').focus({ preventScroll: true });
  }, true);
}

// What a row says when it is opened (0.99): the server's [{ label, text }].
export function rowFacts(facts) {
  const list = (Array.isArray(facts) ? facts : []).filter(one => one !== null && typeof one === 'object' && typeof one.label === 'string' && typeof one.text === 'string' && one.text !== '');
  return list.length === 0 ? '' : `<dl class="row-facts">${list.map(one => `<div><dt>${esc(one.label)}</dt><dd>${esc(one.text)}</dd></div>`).join('')}</dl>`;
}

// The line a closed group of rows stands under (0.99): its name, how many, and what asks for attention in it.
export function groupHead(group, open) {
  return `<button type="button" class="grp" data-group="${esc(group.key)}" aria-expanded="${open}"><i class="chev"></i>${typeof group.icon === 'string' && group.icon !== '' ? icon(group.icon) : ''}<span class="grp-t">${esc(group.title)}</span><span class="grp-n">${esc(group.count_text)}</span>`
    + `${typeof group.meta === 'string' && group.meta !== '' ? `<span class="grp-m">${esc(group.meta)}</span>` : ''}</button>`;
}

// The one badge (0.46): one size, one radius, and a tone from a fixed set. A
// tone the set does not hold is drawn neutral, so a server can never invent a
// new look. `label` is the server's word.
export const BADGE_TONES = ['neutral', 'positive', 'warning', 'danger', 'info'];
// The words a figure, a bar or a tile already carries its tone in (a goal's
// state, a row that is over): each reads as one tone of the set.
const TONE_WORDS = { ok: 'positive', done: 'positive', pos: 'positive', income: 'positive', warn: 'warning', neg: 'danger', over: 'danger', transfer: 'info' };
export function badge(label, tone = 'neutral') {
  if (typeof label !== 'string' || label === '') return '';
  const known = BADGE_TONES.includes(tone) ? tone : Object.prototype.hasOwnProperty.call(TONE_WORDS, tone) ? TONE_WORDS[tone] : 'neutral';
  return `<span class="badge b-${known}">${esc(label)}</span>`;
}
// Several of them, from the server's [{ label, tone }].
export const badges = list => (Array.isArray(list) ? list : []).map(flag => badge(flag?.label, flag?.tone)).join('');

// The one head of a card (0.46): its title at the left (with the group's icon
// before it when it has one), and at the right one quiet fact (`meta`) or one
// action (`actionHtml`), never a paragraph. `level` is the heading's (2, or 3
// inside another card).
export function cardHead(title, { iconName = '', meta = '', actionHtml = '', level = 2, id = '' } = {}) {
  const h = level === 3 ? 'h3' : 'h2';
  return `<div class="card-h">${iconName === '' ? '' : icon(iconName)}<${h}${id === '' ? '' : ` id="${esc(id)}"`}>${esc(title)}</${h}>`
    + (meta === '' ? '' : `<span class="card-m">${esc(meta)}</span>`) + actionHtml + '</div>';
}

// The one progress bar (0.46). `bar` is the server's { percent, tone?, label?,
// mark? }: how full it is (0 to 100), its tone ('' teal, 'over' red, 'warn'
// amber, 'share' the quiet bar of a share of a whole), what it says to a
// screen reader, and where a line is drawn across it (the pace of a month).
export function progressBar(bar) {
  if (bar === null || typeof bar !== 'object') return '';
  const tone = ['over', 'warn', 'share'].includes(bar.tone) ? ` class="${bar.tone}"` : '';
  const mark = typeof bar.mark === 'string' && bar.mark !== '' ? `<u style="left:${esc(bar.mark)}%"></u>` : '';
  return `<div class="bar"${typeof bar.label === 'string' && bar.label !== '' ? ` role="img" aria-label="${esc(bar.label)}"` : ' aria-hidden="true"'}><i${tone} style="width:${esc(bar.percent)}%"></i>${mark}</div>`;
}

// A small card of measures beside a list (Budget since 0.46, Accounts since
// 0.48): each a name, a bar and its figure, all the server's. Nothing is drawn
// from a server that sends none.
export function meterCard(entry, className = '') {
  if (entry === null || typeof entry !== 'object' || !Array.isArray(entry.rows)) return '';
  if (entry.rows.length === 0 && (typeof entry.empty_text !== 'string' || entry.empty_text === '')) return '';
  const rows = entry.rows.map(row => `<div class="row"><div class="body"><div class="t">${esc(row.label)}</div>${progressBar(row.bar)}</div>`
    + `<div class="amt">${esc(row.text)}<small>${esc(row.small)}</small></div></div>`).join('');
  return `<div class="card${className === '' ? '' : ' ' + esc(className)}">${cardHead(entry.title, { actionHtml: infoButton(entry.info) })}${entry.rows.length === 0 ? `<p class="mut bud-none">${esc(entry.empty_text)}</p>` : `<div class="list meters">${rows}</div>`}</div>`;
}

export function card(title, html) {
  return `<div class="card">${title === '' ? '' : cardHead(title)}${html}</div>`;
}

// tone: ok | err | warn
export function message(tone, text, html = '') {
  const iconName = tone === 'ok' ? 'check' : tone === 'err' ? 'alert' : 'info';
  return `<div class="msg ${esc(tone)}" role="${tone === 'err' ? 'alert' : 'status'}">${icon(iconName)}<div>${esc(text)}${html}</div></div>`;
}

// A warning with the way to what it asks for (0.53): `link` is the server's
// { label, icon, section }, drawn as a quiet button under the sentence. The
// page's one listener (main.js) opens the screen it names (`data-jump`).
// Without a readable link it is the plain warning.
export function warning(text, link = null) {
  const way = link !== null && typeof link === 'object' && typeof link.label === 'string' && link.label !== '' && typeof link.section === 'string' && link.section !== '';
  return message('warn', text, !way ? '' : `<button type="button" class="link msg-go" data-jump="${esc(link.section)}">${typeof link.icon === 'string' && link.icon !== '' ? icon(link.icon) : ''}${esc(link.label)}</button>`);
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
export function button(label, { id = '', iconName = '', variant = '', data = {}, name = '' } = {}) {
  const attrs = Object.entries(data).map(([k, v]) => ` data-${esc(k)}="${esc(v)}"`).join('');
  return `<button type="button"${id === '' ? '' : ` id="${esc(id)}"`}${variant === '' ? '' : ` class="${esc(variant)}"`}${name === '' ? '' : ` aria-label="${esc(name)}"`}${attrs}>${iconName === '' ? '' : icon(iconName)}${esc(label)}</button>`;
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
