import { state } from '../core/state.js';
import { draw, focusNext, labelOf } from '../core/paint.js';
import { LedgerAPI } from '../core/api.js';
import { placeList } from '../core/combo.js';
import { exploreAsked } from '../core/trail.js';
import { el, esc } from '../core/utils.js';
import { icon, pageHead, toolbar, picker, statStrip, disclosure, card, cardHead, chip, message, emptyState, button, warning, progressBar, listColumns, recordHead, recordCells } from '../core/ui.js';

const UNREADABLE = 'The server sent an answer the app could not read. Try again.';

const BOX_TALLEST = 300;

let _mount = null;
let _ticket = 0;

// Explore (0.64): one measure (spending, money in, money out, real cost) over
// one period, grouped by one thing and narrowed by any others. Pressing a row
// narrows to it and groups by what comes next; Escape and the browser's Back
// go the way back. Every choice, figure, bar and word is the server's
// (view_explore); nothing is added up here.
export function renderExplore(mount) {
  _mount = mount;
  mount.innerHTML = `<div id="expRoot">${explorePage(state.explore)}</div>`;
  _attachEvents();
  if (state.explore.status === 'idle') _load();
}

// ── Pure pieces (tested without a page) ───────────────────────────────────────

const _object = value => value !== null && typeof value === 'object';
const _choice = one => _object(one) && typeof one.label === 'string' && typeof one.value === 'string' && Array.isArray(one.options);

export function exploreReadable(data) {
  return _object(data) && typeof data.title === 'string' && typeof data.sub === 'string' && typeof data.note === 'string' && [data.measure, data.by, data.span].every(_choice)
    && _object(data.narrow) && Array.isArray(data.narrow.groups) && data.narrow.groups.every(group => _object(group) && Array.isArray(group.options))
    && Array.isArray(data.filters) && Array.isArray(data.figures) && _object(data.list) && Array.isArray(data.list.rows) && data.list.rows.every(row => _object(row) && _object(row.cells) && _object(row.bar))
    && _object(data.custom) && _object(data.custom.from) && _object(data.custom.to)
    && (data.latest === null || (_object(data.latest) && Array.isArray(data.latest.rows)));
}

export function explorePage(s) {
  const title = labelOf('explore') || 'Explore';
  if (s.status === 'failed') return pageHead(title) + card('', message('err', s.message) + button('Try again', { id: 'expRetry', iconName: 'sync', variant: 'primary' }));
  if (s.status !== 'ok') return pageHead(title) + card('', '<p class="mut" role="status">Loading\u2026</p>');
  const d = s.data;
  return pageHead(d.title, d.sub) + _tools(d) + _chips(d)
    + (d.note === '' ? '' : warning(d.note, d.note_link))
    + statStrip(d.figures)
    + disclosure(d.how)
    + (d.list.rows.length === 0 ? card('', emptyState(d.empty_icon, d.empty_text)) : _list(d.list))
    + (d.latest === null ? '' : `<div class="card">${cardHead(d.latest.title)}<div class="list">${d.latest.rows.map(briefRow).join('')}</div></div>`);
}

function _tools(d) {
  return toolbar(picker('expMeasure', d.measure.label, d.measure.options, d.measure.value) + picker('expBy', d.by.label, d.by.options, d.by.value) + `<div class="combo exp-span" id="expSpanBox">${picker('expSpan', d.span.label, d.span.options, d.span.value)}</div>`
    + picker('expOnly', d.narrow.label, [{ value: '', label: d.narrow.prompt }, ...d.narrow.groups]), '', { className: 'exp-tools' });
}

// The box of 'Custom dates' (0.70), open over the page at the Period control: its two days, and Apply.
export function datesBox(custom) {
  const day = (id, one) => `<label class="exp-day" for="${id}"><span>${esc(one.label)}</span><input id="${id}" type="date" value="${esc(one.value)}"></label>`;
  return `<form class="combo-l exp-box" id="expDates" role="dialog" aria-label="${esc(custom.title)}" novalidate>${day('expFrom', custom.from)}${day('expTo', custom.to)}`
    + `<p class="msg err hidden" id="expDatesError" role="alert"></p><button type="submit" class="primary" id="expApply">${icon('check')}${esc(custom.apply_label)}</button></form>`;
}

// What it is narrowed to: each is taken away by pressing it.
function _chips(d) {
  return d.filters.length === 0 ? '' : `<div class="chips exp-chips">${d.filters.map(filter => `<button type="button" data-drop="${esc(filter.key)}" aria-pressed="true" title="${esc(d.remove_label)}">${esc(filter.label)}${icon('x')}</button>`).join('')}</div>`;
}

function _list(list) {
  const columns = listColumns(list);
  return `<div class="card rt rt-explore" data-cols="${Math.max(0, columns.length - 3)}" id="expList">${cardHead(list.title)}${recordHead(list)}${list.rows.map(row => {
    const open = _object(row.open) ? ` tap" role="button" tabindex="0" data-row="${esc(row.key)}" title="${esc(row.open.label)}` : '';
    return `<div class="row${open}">${chip(row.icon)}<div class="body"><div class="t">${esc(row.name)}</div>${progressBar(row.bar)}<div class="m">${esc(row.line)}</div>${recordCells(row, columns)}</div>`
      + `<div class="amt">${esc(row.amount_text)}</div><span class="exp-go" aria-hidden="true">${_object(row.open) ? icon('right') : ''}</span></div>`;
  }).join('')}</div>`;
}

// A transaction in a card that lists a few (a project's page too): what, when and where, its amount.
export function briefRow(row) {
  return `<div class="row">${chip(row.icon)}<div class="body"><div class="t">${esc(row.title)}</div><div class="m">${esc(row.line)}</div></div>`
    + `<div class="amt">${esc(row.amount_text)}${row.small_text === '' ? '' : `<small>${esc(row.small_text)}</small>`}</div></div>`;
}

// The row pressed, as what is asked for next: it becomes a filter, and the server says what it opens into.
export function openedRow(s, key) {
  const row = s.status === 'ok' ? s.data.list.rows.find(one => one.key === key) : undefined;
  return row === undefined || !_object(row.open) ? null : { by: row.open.by, filters: [...s.filters.filter(one => one.key !== row.open.filter), { key: row.open.filter, value: row.key }] };
}

// A choice of the filter control, 'payee=<id>', the same way.
export function narrowed(s, value) {
  const group = s.status === 'ok' ? s.data.narrow.groups.find(one => one.options.some(option => option.value === value)) : undefined;
  return group === undefined ? null : { by: group.by, filters: [...s.filters, { key: group.key, value: value.slice(group.key.length + 1) }] };
}

// The period two days make, as view_explore takes it, or the words that say why they make none: { span } or { error }. Pure.
export function datesSpan(custom, from, to) {
  const whole = day => /^(19|2\d)\d{2}-\d{2}-\d{2}$/.test(day);
  if (!whole(from) || !whole(to)) return { error: custom.missing_text };
  return from > to ? { error: custom.order_text } : { span: `${from}_${to}` };
}

// Opens the box; Period goes back to what is shown, so putting the box away changes nothing and it can be chosen again.
function _openDates() {
  const { custom, span } = state.explore.data;
  el('expSpan').value = span.value;
  _shutDates();
  el('expSpanBox').insertAdjacentHTML('beforeend', datesBox(custom));
  placeList(el('expSpan'), el('expDates'), BOX_TALLEST);
  el('expFrom').focus({ preventScroll: true });
}

const _shutDates = () => el('expDates')?.remove();

function _applyDates() {
  const asked = datesSpan(state.explore.data.custom, el('expFrom').value, el('expTo').value), said = el('expDatesError');
  if (asked.span !== undefined) { _shutDates(); _ask(asked, '#expSpan'); return; }
  said.textContent = asked.error;
  said.classList.remove('hidden');
  placeList(el('expSpan'), el('expDates'), BOX_TALLEST);
}

// A press elsewhere, or the keyboard in another field, shuts the box.
for (const type of ['pointerdown', 'focusin']) {
  globalThis.document?.addEventListener?.(type, e => { if (el('expDates') !== null && el('expSpanBox')?.contains(e.target) !== true) _shutDates(); });
}

// ── Events and loading ────────────────────────────────────────────────────────

// Something else is asked for: the server works it out, and what is shown stays until it answers.
function _ask(change, focus) {
  if (change === null) return;
  Object.assign(state.explore, change);
  focusNext(focus);
  _load();
}

function _attachEvents() {
  const root = el('expRoot');
  const opened = key => { const change = openedRow(state.explore, key); if (change !== null) { _ask(change, '#view h1'); globalThis.scrollTo?.(0, 0); } };
  root.addEventListener('submit', e => { e.preventDefault(); _applyDates(); });
  root.addEventListener('change', e => {
    const { id, value } = e.target;
    if (id === 'expMeasure') _ask({ measure: value }, '#expMeasure');
    if (id === 'expBy') _ask({ by: value }, '#expBy');
    if (id === 'expSpan') { if (value === state.explore.data.custom.value) _openDates(); else _ask({ span: value }, '#expSpan'); }
    if (id === 'expOnly' && value !== '') _ask(narrowed(state.explore, value), '#expOnly');
  });
  root.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b !== null) {
      if (b.id === 'expRetry') _load();
      if (b.dataset.drop !== undefined) _ask({ filters: state.explore.filters.filter(one => one.key !== b.dataset.drop) }, '#expOnly');
      return;
    }
    const row = e.target.closest('#expList .row.tap');
    if (row !== null) opened(row.dataset.row);
  });
  root.addEventListener('keydown', e => {
    if (e.key === 'Escape' && el('expDates') !== null) { e.preventDefault(); _shutDates(); el('expSpan').focus({ preventScroll: true }); return; }
    if ((e.key !== 'Enter' && e.key !== ' ') || !e.target.classList.contains('tap')) return;
    e.preventDefault();
    opened(e.target.dataset.row);
  });
}

async function _load() {
  const ticket = ++_ticket;
  state.explore = { ...state.explore, status: 'loading', data: null, message: '' };
  _repaint();
  const response = await LedgerAPI.viewExplore(exploreAsked(state.explore));
  // Something else was asked for while this was on its way.
  if (ticket !== _ticket) return;
  const problem = response.ok !== true ? response.message : exploreReadable(response.data) ? '' : UNREADABLE;
  state.explore = { ...state.explore, status: problem === '' ? 'ok' : 'failed', data: problem === '' ? response.data : null, message: problem };
  _repaint();
}

function _repaint() {
  if (state.section === 'explore' && _mount !== null) draw('explore', renderExplore, _mount);
}
