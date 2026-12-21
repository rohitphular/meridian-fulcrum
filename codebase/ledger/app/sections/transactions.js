import { state } from '../core/state.js';
import { LedgerAPI } from '../core/api.js';
import { el, esc } from '../core/utils.js';
import { pageHead, card, chip, message, emptyState, button } from '../core/ui.js';

let _mount = null;
let _ticket = 0;

// Read-only in this task: a month of rows, newest first, as the server sends
// them. Tapping a row shows its whole line; editing arrives with task 08.
export function renderTransactions(mount) {
  _mount = mount;
  mount.innerHTML = `<div id="txRoot">${_page()}</div>`;
  _attachEvents();
  if (state.transactions.status === 'idle') _load();
}

function _page() {
  const t = state.transactions;
  if (t.status === 'failed') {
    return pageHead('Transactions') + card('', message('err', t.message) + button('Try again', { id: 'txRetry', iconName: 'sync', variant: 'primary' }));
  }
  if (t.status !== 'ok') return pageHead('Transactions') + card('', '<p class="mut" role="status">Loading transactions…</p>');
  const d = t.data;
  return pageHead('Transactions', d.summary)
    + (d.note === '' ? '' : message('warn', d.note))
    + '<div class="card">'
    + (d.count === 0
      ? emptyState('list', d.empty_text) + `<div class="ctl tx-first">${button('Add transaction', { id: 'txAdd', iconName: 'plus', variant: 'primary' })}</div>`
      : d.days.map(_day).join(''))
    + '</div>';
}

function _day(day) {
  return `<div class="day"><span>${esc(day.label)}</span><span>${esc(day.spent_text)}</span></div>${day.rows.map(_row).join('')}`;
}

function _row(row) {
  const open = state.transactions.open === row.id;
  return `<div class="row tap${open ? ' open' : ''}" data-open="${esc(row.id)}" role="button" tabindex="0" aria-expanded="${open}">`
    + chip(row.icon, row.kind_key)
    + `<div class="body"><div class="t">${esc(row.title)}</div><div class="m">${esc(row.line)}</div></div>`
    + `<div class="amt ${esc(row.tone)}">${esc(row.amount_text)}${row.small_text === '' ? '' : `<small>${esc(row.small_text)}</small>`}</div></div>`;
}

function _toggle(id) {
  state.transactions.open = state.transactions.open === id ? null : id;
  _repaint();
  // The list was redrawn: put the keyboard back on the row that was used.
  const row = [...el('txRoot').querySelectorAll('.row.tap')].find(r => r.dataset.open === id);
  if (row !== undefined) row.focus({ preventScroll: true });
}

function _attachEvents() {
  const root = el('txRoot');
  root.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b !== null && b.id === 'txRetry') { _load(); return; }
    if (b !== null && b.id === 'txAdd') { document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'add' } })); return; }
    const row = e.target.closest('.row.tap');
    if (row !== null) _toggle(row.dataset.open);
  });
  root.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (!e.target.classList.contains('row') || !e.target.classList.contains('tap')) return;
    e.preventDefault();
    _toggle(e.target.dataset.open);
  });
}

async function _load() {
  const ticket = ++_ticket;
  state.transactions = { status: 'loading', data: null, message: '', open: null };
  _repaint();
  const response = await LedgerAPI.viewTransactions(state.month ?? '');
  // The month was changed while this was on its way: the newer request draws the screen.
  if (ticket !== _ticket) return;
  const data = response.ok === true ? response.data : null;
  const readable = data !== null && typeof data === 'object' && Array.isArray(data.days) && typeof data.count === 'number'
    && typeof data.summary === 'string' && data.days.every(day => Array.isArray(day.rows));
  state.transactions = readable
    ? { status: 'ok', data, message: '', open: null }
    : { status: 'failed', data: null, message: response.ok === true ? 'The server sent an answer the app could not read. Try again.' : response.message, open: null };
  _repaint();
}

// The answer may arrive after the user has moved to another section.
function _repaint() {
  if (state.section === 'transactions' && _mount !== null) renderTransactions(_mount);
}
