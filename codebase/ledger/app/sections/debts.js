import { state } from '../core/state.js';
import { draw } from '../core/paint.js';
import { LedgerAPI } from '../core/api.js';
import { el, esc } from '../core/utils.js';
import { pageHead, card, chip, message, emptyState, button } from '../core/ui.js';

const UNREADABLE = 'The server sent an answer the app could not read. Try again.';

let _mount = null;
let _ticket = 0;

// What is owed, exactly as view_debts sends it: the four figures, one card
// per debt in the server's order, and the timeline. Every amount, sentence,
// flag and bar width is the server's. Nothing is added up or compared here.
export function renderDebts(mount) {
  _mount = mount;
  mount.innerHTML = `<div id="debtRoot">${debtsPage(state.debts)}</div>`;
  _attachEvents();
  if (state.debts.status === 'idle') _load();
}

// ── Pure pieces (tested without a page) ───────────────────────────────────────

export function debtsReadable(data) {
  return data !== null && typeof data === 'object' && typeof data.title === 'string' && typeof data.sub === 'string' && typeof data.note === 'string'
    && Array.isArray(data.figures) && Array.isArray(data.debts)
    && data.timeline !== null && typeof data.timeline === 'object' && Array.isArray(data.timeline.rows);
}

export function debtsPage(s) {
  if (s.status === 'failed') {
    return pageHead('Debts') + card('', message('err', s.message) + button('Try again', { id: 'debtRetry', iconName: 'sync', variant: 'primary' }));
  }
  if (s.status !== 'ok') return pageHead('Debts') + card('', '<p class="mut" role="status">Loading what is owed…</p>');
  const d = s.data;
  return pageHead(d.title, d.sub)
    + (d.note === '' ? '' : message('warn', d.note))
    + `<div class="grid">${d.figures.map(_figure).join('')}</div>`
    + (d.debts.length === 0
      ? `<div class="card">${emptyState(d.empty_icon, d.empty_text)}</div>`
      : `<div class="debts">${d.debts.map(_debt).join('')}</div>`)
    + _timeline(d.timeline)
    + _source(d.report);
}

// Where interest and fees so far comes from, once the sheet is a window.
function _source(report) {
  if (report === null || typeof report !== 'object' || typeof report.note !== 'string' || report.note === '') return '';
  return report.old === true ? message('warn', report.note) : `<p class="hint report-note">${esc(report.note)}</p>`;
}

function _figure(figure) {
  return `<div class="stat"><span class="eyebrow">${esc(figure.label)}</span><b>${esc(figure.text)}</b>${figure.note === '' ? '' : `<small>${esc(figure.note)}</small>`}</div>`;
}

// Name and what is owed; the rate and the flags; for a card the limit used;
// then the line about its repayments and the muted line under it.
function _debt(debt) {
  const badges = (debt.rate_text === '' ? '' : `<span class="badge rate">${esc(debt.rate_text)}</span>`)
    + debt.flags.map(flag => `<span class="badge ${esc(flag.tone)}">${esc(flag.label)}</span>`).join('');
  const limit = debt.limit;
  return `<div class="card"><div class="row">${chip(debt.icon)}`
    + `<div class="body"><div class="t">${esc(debt.name)}</div><div class="m">${esc(debt.subtype)}</div></div>`
    + `<div class="amt">${esc(debt.owed_text)}<small>${esc(debt.owed_label)}</small></div></div>`
    + (badges === '' ? '' : `<div class="fl debt-fl">${badges}</div>`)
    + (limit === null ? '' : `<div class="use"><div class="bar" role="img" aria-label="${esc(limit.label)}"><i${limit.over ? ' class="over"' : ''} style="width:${esc(limit.percent)}%"></i></div><span class="m">${esc(limit.text)}</span></div>`)
    + (debt.line === '' ? '' : `<p class="facts">${esc(debt.line)}</p>`)
    + (debt.more === '' ? '' : `<p class="facts mut">${esc(debt.more)}</p>`)
    + '</div>';
}

// One bar per debt from today to its end, and under it what that frees.
function _timeline(timeline) {
  if (!timeline.show) return '';
  const rows = timeline.rows.map(row => `<div class="tl"><span class="tl-n">${esc(row.name)}</span><div class="track"><i style="width:${esc(row.percent)}%"></i></div><span class="mut tl-e">${esc(row.end_text)}</span></div>`
    + `<p class="tl-free mut">${esc(row.text)}</p>`).join('');
  return `<div class="card"><h3>${esc(timeline.title)}</h3>${rows}${timeline.note === '' ? '' : `<p class="hint tl-note">${esc(timeline.note)}</p>`}</div>`;
}

// ── Events and loading ────────────────────────────────────────────────────────

function _attachEvents() {
  el('debtRoot').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b !== null && b.id === 'debtRetry') _load();
  });
}

async function _load() {
  const ticket = ++_ticket;
  state.debts = { status: 'loading', data: null, message: '' };
  _repaint();
  const response = await LedgerAPI.viewDebts(state.month ?? '');
  // The month was changed while this was on its way: the newer request draws the screen.
  if (ticket !== _ticket) return;
  const data = response.ok === true ? response.data : null;
  state.debts = debtsReadable(data)
    ? { status: 'ok', data, message: '' }
    : { status: 'failed', data: null, message: response.ok === true ? UNREADABLE : response.message };
  _repaint();
}

// The answer may arrive after the user has moved to another section.
function _repaint() {
  if (state.section === 'debts' && _mount !== null) draw('debts', renderDebts, _mount);
}
