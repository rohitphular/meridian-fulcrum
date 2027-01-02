import { state } from '../core/state.js';
import { draw, labelOf } from '../core/paint.js';
import { LedgerAPI } from '../core/api.js';
import { el, esc } from '../core/utils.js';
import { lineCard } from './forecast-line.js';
import { pageHead, toolbar, picker, statStrip, card, cardHead, chip, message, emptyState, button, warning, listColumns, recordHead, recordCells, groupHead } from '../core/ui.js';

const UNREADABLE = 'The server sent an answer the app could not read. Try again.';

let _mount = null;
let _ticket = 0;

// Forecast (0.83): what each bank and cash account is expected to hold over the
// days of the period chosen, and every payment that makes it so, day by day. The
// server works all of it out (view_forecast); this screen draws the answer.
export function renderForecast(mount) {
  _mount = mount;
  mount.innerHTML = `<div id="fcRoot">${forecastPage(state.forecast)}</div>`;
  _attachEvents();
  if (state.forecast.status === 'idle') _load();
}

// ── Pure pieces (tested without a page) ───────────────────────────────────────

const _object = value => value !== null && typeof value === 'object';

export function forecastReadable(data) {
  return _object(data) && typeof data.title === 'string' && typeof data.sub === 'string' && _object(data.span) && Array.isArray(data.span.options)
    && Array.isArray(data.warnings) && Array.isArray(data.notes) && Array.isArray(data.figures)
    && _object(data.list) && Array.isArray(data.list.rows) && data.list.rows.every(row => _object(row) && _object(row.cells))
    && Array.isArray(data.days) && data.days.every(day => _object(day) && Array.isArray(day.rows));
}

export function forecastPage(s) {
  const title = labelOf('forecast') || 'Forecast';
  if (s.status === 'failed') return pageHead(title) + card('', message('err', s.message) + button('Try again', { id: 'fcRetry', iconName: 'sync', variant: 'primary' }));
  if (s.status !== 'ok') return pageHead(title) + card('', '<p class="mut" role="status">Loading\u2026</p>');
  const d = s.data;
  if (d.list.rows.length === 0) return pageHead(d.title, d.sub) + card('', emptyState(d.empty_icon, d.empty_text));
  return pageHead(d.title, d.sub, '', [], { how: d.how })
    + d.warnings.map(text => message('warn', text)).join('')
    + d.notes.map(note => warning(note.text, note.link)).join('')
    + statStrip(d.figures)
    + toolbar(picker('fcSpan', d.span.label, d.span.options, d.span.value), '', { className: 'fc-tools' })
    + lineCard(d.line)
    + _accounts(d.list)
    + _everyday(d.everyday ?? null)
    + (d.days.length === 0 ? card('', emptyState('repeat', d.quiet_text)) : _coming(d, s.groups));
}

// What is estimated, apart from the bills that are known (1.6).
const _everyday = one => (one === null ? '' : `<div class="card fc-every" id="fcEveryday"><div class="row">${chip(one.icon)}<div class="body"><div class="t">${esc(one.title)}</div><div class="m">${esc(one.line)}</div></div>`
  + `<div class="amt">${esc(one.amount_text)}<small>${esc(one.small_text)}</small></div></div></div>`);

// The next seven days, and what is after them as one closed line a month (1.6). An answer kept from before has the days alone.
function _coming(d, groups) {
  const parts = d.parts ?? { title: d.days_title, days: d.days, empty_text: '', later: [] }, later = Array.isArray(parts.later) ? parts.later : [];
  return `<div class="card" id="fcDays">${cardHead(parts.title)}${parts.empty_text === '' ? '' : `<p class="hint">${esc(parts.empty_text)}</p>`}${parts.days.map(_day).join('')}`
    + `${later.map(month => { const open = groups?.[month.key] ?? month.open; return groupHead(month, open) + (open ? month.days.map(_day).join('') : ''); }).join('')}</div>`;
}

function _accounts(list) {
  const columns = listColumns(list);
  return `<div class="card rt rt-forecast" id="fcAccounts">${cardHead(list.title, { meta: typeof list.meta === 'string' ? list.meta : '' })}${recordHead(list)}${list.rows.map(row =>
    `<div class="row">${chip(row.icon, row.tone)}<div class="body"><div class="t">${esc(row.name)}</div><div class="m">${esc(row.short ?? row.line)}</div>${recordCells(row, columns)}</div>`
    + `<div class="amt${row.tone === '' ? '' : ' ' + esc(row.tone)}">${esc(row.amount_text)}<small>${esc(row.end_small ?? row.small_text)}</small></div></div>`).join('')}</div>`;
}

function _day(day) {
  return `<div class="day"><span>${esc(day.label)}</span></div>${day.rows.map(row =>
    `<div class="row">${chip(row.icon)}<div class="body"><div class="t">${esc(row.title)}</div><div class="m${row.short === true ? ' neg' : ''}">${esc(row.brief ?? row.line)}</div></div>`
    + `<div class="amt ${esc(row.tone)}">${esc(row.amount_text)}</div></div>`).join('')}`;
}

// ── Events and loading ────────────────────────────────────────────────────────

function _attachEvents() {
  const root = el('fcRoot');
  root.addEventListener('change', e => {
    if (e.target.id !== 'fcSpan') return;
    state.forecast.span = e.target.value;
    _load();
  });
  root.addEventListener('click', e => {
    if (e.target.closest('#fcRetry') !== null) { _load(); return; }
    const group = e.target.closest('[data-group]');
    if (group === null) return;
    const key = group.dataset.group;
    state.forecast.groups = { ...state.forecast.groups, [key]: group.getAttribute('aria-expanded') !== 'true' };
    _repaint();
    [...document.querySelectorAll('#fcDays [data-group]')].find(node => node.dataset.group === key)?.focus({ preventScroll: true });
  });
}

// Asked again with something on screen (another period), that stays until the answer is here.
async function _load() {
  const ticket = ++_ticket;
  if (state.forecast.status !== 'ok') {
    state.forecast = { ...state.forecast, status: 'loading', data: null, message: '' };
    _repaint();
  }
  const response = await LedgerAPI.viewForecast(state.forecast.span);
  // Another period was asked for while this was on its way.
  if (ticket !== _ticket) return;
  const problem = response.ok !== true ? response.message : forecastReadable(response.data) ? '' : UNREADABLE;
  state.forecast = { ...state.forecast, status: problem === '' ? 'ok' : 'failed', data: problem === '' ? response.data : null, message: problem };
  _repaint();
}

function _repaint() {
  if (state.section === 'forecast' && _mount !== null) draw('forecast', renderForecast, _mount);
}
