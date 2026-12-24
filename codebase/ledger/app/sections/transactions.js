import { state } from '../core/state.js';
import { draw, UNREADABLE } from '../core/paint.js';
import { LedgerAPI, LOST_ANSWERS } from '../core/api.js';
import { el, esc } from '../core/utils.js';
import { pageHead, card, chip, message, emptyState, button, icon, showMsg } from '../core/ui.js';
import { isOlder, heldText } from '../core/months.js';

const SEARCH_PAUSE_MS = 350;   // typing stops this long before the server is asked
// Answers that mean the row on screen is out of date: the list is loaded again.
const GONE = ['stale_write', 'transaction_not_found'];

let _mount = null;
let _ticket = 0;
let _typing = null;
let _sending = false;

// A month of rows, newest first, as the server sends them. The kind filter,
// the search and the subcategory chip are sent to the server, which narrows
// the list and the totals; nothing is filtered here. Tapping a row shows its
// whole line with Edit and Delete.
export function renderTransactions(mount) {
  _mount = mount;
  mount.innerHTML = `<div id="txRoot">${_page()}</div>`;
  if (state.transactions.status === 'ok') _paint();
  _attachEvents();
  if (state.transactions.status === 'idle') _load();
}

// What the list is narrowed by, as view_transactions takes it.
export function listFilter(t) {
  return { kind: t.kind, q: t.q.trim(), subcategory_key: t.sub, beneficiary: t.who ?? '' };
}

function _page() {
  const t = state.transactions;
  if (t.status === 'failed') {
    return pageHead('Transactions') + card('', message('err', t.message) + button('Try again', { id: 'txRetry', iconName: 'sync', variant: 'primary' }));
  }
  if (t.status !== 'ok') return pageHead('Transactions') + card('', '<p class="mut" role="status">Loading transactions…</p>');
  const d = t.data;
  return pageHead('Transactions', ' ')
    + screenActions(d, t.exporting === true)
    + `<div class="ctl tx-filter"><select id="txKind" aria-label="Kind">${d.kinds.map(kind => `<option value="${esc(kind.kind_key)}"${kind.kind_key === d.filter.kind ? ' selected' : ''}>${esc(kind.kind_value)}</option>`).join('')}</select>`
    + `<div class="search">${icon('search')}<input id="txQ" type="search" autocomplete="off" aria-label="${esc(d.search_label)}" placeholder="${esc(d.search_label)}" value="${esc(t.q)}"></div></div>`
    + '<div id="txList"></div>';
}

// What can be started from this screen, as the server lists it: each button
// opens the section its action names. A month read from Postgres has none.
// An action with `export` (the server's choices of what to export) opens those
// choices under the buttons instead (`exporting`).
export function screenActions(data, exporting = false) {
  const actions = Array.isArray(data?.actions) ? data.actions : [];
  if (actions.length === 0) return '';
  const offer = actions.find(action => _isExport(action));
  return `<div class="ctl tx-act">${actions.map(action => (_isExport(action)
    ? `<button type="button" data-export="${esc(action.key)}" aria-expanded="${exporting}">${icon(action.icon)}${esc(action.label)}</button>`
    : button(action.label, { iconName: action.icon, data: { go: action.section } }))).join('')}</div>`
    + (exporting && offer !== undefined ? exportChoices(offer.export) : '');
}

const _isExport = action => action?.export !== null && typeof action?.export === 'object' && Array.isArray(action.export.choices);

// What can be exported, in the server's words: one button per choice.
export function exportChoices(offer) {
  return `<div class="card tx-exp" id="txExport"><h3>${esc(offer.title)}</h3><p class="hint">${esc(offer.hint)}</p><div class="ctl">`
    + offer.choices.map(choice => button(choice.label, { iconName: 'download', variant: 'primary', data: { scope: choice.scope } })).join('')
    + button(offer.cancel_label, { id: 'txExportCancel', iconName: 'x' }) + '</div></div>';
}

// What an export asks for: the month and the filter exactly as the server
// last understood them, which is what the list on screen is showing.
export function exportQuery(data) {
  const f = data.filter;
  return { month: data.month, filter: { kind: f.kind, q: f.q, subcategory_key: f.subcategory_key, beneficiary: f.beneficiary ?? '' } };
}

// Hands the browser a file to save: the server's text under the server's name.
// Nothing in it is read or changed here.
export function saveFile(file) {
  const url = URL.createObjectURL(new Blob([file.text], { type: file.mime }));
  const link = document.createElement('a');
  link.href = url;
  link.download = file.filename;
  link.hidden = true;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function _export(scope) {
  const t = state.transactions;
  if (_sending || t.status !== 'ok') return;
  const query = exportQuery(t.data);
  _sending = true;
  const response = await LedgerAPI.exportTransactions(query.month, query.filter, scope);
  _sending = false;
  if (response.ok !== true) { showMsg(response.message, 'warn'); return; }
  if (typeof response.data.text !== 'string' || typeof response.data.filename !== 'string') { showMsg(UNREADABLE, 'warn'); return; }
  saveFile(response.data);
  showMsg(response.data.message);
  state.transactions.exporting = false;
  _repaint();
}

// Draws everything under the controls, leaving the search box alone so typing
// is never interrupted. (A list that cannot be drawn throws; main.js turns
// that into the failed screen.)
function _paint() {
  const d = state.transactions.data;
  const held = heldText(d);
  el('txRoot').querySelector('.ph .sub').textContent = d.summary;
  if (held !== '') el('txRoot').querySelector('.ph .sub').insertAdjacentHTML('beforeend', ` <b class="held-note">${esc(held)}</b>`);
  el('txList').innerHTML =
    _filterChips(d)
    + (d.note === '' ? '' : message('warn', d.note))
    + '<div class="card">'
    + (d.count > 0 ? d.days.map(_day).join('')
      : d.filtered ? emptyState('search', d.empty_text)
      : emptyState('list', d.empty_text) + (held === '' ? `<div class="ctl tx-first">${button('Add transaction', { id: 'txAdd', iconName: 'plus', variant: 'primary' })}</div>` : ''))
    + '</div>'
    + (d.truncated ? `<p class="hint tx-more">${esc(d.truncated_text)}</p>` : '');
}

// What the list is narrowed to besides the kind and the search: a
// subcategory, a person. Each is a chip that removes itself.
function _filterChips(d) {
  const who = d.filter.beneficiary ?? '';
  const chips = (d.filter.subcategory_key === '' ? '' : `<button type="button" id="txSubClear" aria-pressed="true" title="Remove this filter">${esc(d.filter.subcategory_value)}${icon('x')}</button>`)
    + (who === '' ? '' : `<button type="button" id="txWhoClear" aria-pressed="true" title="Remove this filter">${esc(d.filter.beneficiary_value)}${icon('x')}</button>`);
  return chips === '' ? '' : `<div class="chips tx-sub">${chips}</div>`;
}

function _day(day) {
  return `<div class="day"><span>${esc(day.label)}</span><span>${esc(day.spent_text)}</span></div>${day.rows.map(_row).join('')}`;
}

function _row(row) {
  const open = state.transactions.open === row.id;
  return `<div class="row tap${open ? ' open' : ''}" data-open="${esc(row.id)}" role="button" tabindex="0" aria-expanded="${open}">`
    + chip(row.icon, row.kind_key)
    + `<div class="body"><div class="t">${esc(row.title)}</div><div class="m">${esc(row.line)}</div></div>`
    + `<div class="amt ${esc(row.tone)}">${esc(row.amount_text)}${row.small_text === '' ? '' : `<small>${esc(row.small_text)}</small>`}</div></div>`
    + (open ? `<div class="row-acts">${_actions(row)}</div>` : '');
}

// Delete asks in the same line before anything is sent.
function _actions(row) {
  // Frozen history: the whole line can be read, and nothing can be changed.
  const held = heldText(state.transactions.data);
  if (held !== '') return `<span class="tx-ask">${esc(held)}</span>`;
  // A row the server will not change (one of its accounts is closed) says why
  // in the server's words, in place of Edit and Delete.
  if (typeof row.locked_text === 'string' && row.locked_text !== '') return `<span class="tx-ask">${esc(row.locked_text)}</span>`;
  const data = { id: row.id };
  if (state.transactions.deleting === row.id) {
    return '<span class="tx-ask">Delete this transaction?</span>'
      + button('Yes, delete', { iconName: 'trash', variant: 'danger', data: { ...data, act: 'yes' } })
      + button('Keep', { iconName: 'x', data: { ...data, act: 'keep' } });
  }
  return button('Edit', { iconName: 'pencil', data: { ...data, act: 'edit' } }) + button('Delete', { iconName: 'trash', data: { ...data, act: 'delete' } });
}

const _find = id => state.transactions.data.days.flatMap(day => day.rows).find(row => row.id === id);

// After the list is drawn again: the keyboard goes back to where it was.
function _focus(selector, id) {
  const target = [...el('txList').querySelectorAll(selector)].find(node => (node.dataset.open ?? node.dataset.id) === id);
  if (target !== undefined) target.focus({ preventScroll: true });
}

function _toggle(id) {
  const t = state.transactions;
  t.open = t.open === id ? null : id;
  t.deleting = null;
  _paint();
  _focus('.row.tap', id);
}

// Opens the add form on this transaction. The form loads it and keeps the new
// entry it was holding for afterwards.
function _edit(id) {
  const a = state.add;
  a.editing = { id, status: 'idle', updated_at: '', note: '', message: '', keep: { sub: a.sub, kind: a.kind, draft: { ...a.draft } } };
  a.error = '';
  a.flash = null;
  a.pick = false;
  a.q = '';
  document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'add' } }));
}

async function _delete(id) {
  const row = _find(id);
  if (row === undefined || _sending) return;
  _sending = true;
  const response = await LedgerAPI.deleteTransaction(row.id, row.updated_at);
  _sending = false;
  if (response.ok === true) {
    showMsg(response.data.message);
    document.dispatchEvent(new CustomEvent('lg:reload'));
    return;
  }
  showMsg(response.message, 'warn');
  // Changed or deleted somewhere else, or the answer was lost and nobody
  // knows whether it went: show what is there now.
  if (GONE.includes(response.error) || LOST_ANSWERS.includes(response.error)) document.dispatchEvent(new CustomEvent('lg:reload'));
}

function _attachEvents() {
  const root = el('txRoot');
  root.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b !== null && b.id === 'txRetry') { _load(); return; }
    if (b !== null && b.dataset.go !== undefined) { document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: b.dataset.go } })); return; }
    if (b !== null && (b.dataset.export !== undefined || b.id === 'txExportCancel')) { state.transactions.exporting = b.id === 'txExportCancel' ? false : !state.transactions.exporting; _repaint(); return; }
    if (b !== null && b.dataset.scope !== undefined) { _export(b.dataset.scope); return; }
    if (b !== null && b.id === 'txAdd') { document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'add' } })); return; }
    if (b !== null && b.id === 'txSubClear') { state.transactions.sub = ''; _refresh(); return; }
    if (b !== null && b.id === 'txWhoClear') { state.transactions.who = ''; _refresh(); return; }
    if (b !== null && b.dataset.act !== undefined) {
      const t = state.transactions, id = b.dataset.id;
      if (b.dataset.act === 'edit') _edit(id);
      if (b.dataset.act === 'delete') { t.deleting = id; _paint(); _focus('button[data-act="keep"]', id); }
      if (b.dataset.act === 'keep') { t.deleting = null; _paint(); _focus('button[data-act="delete"]', id); }
      if (b.dataset.act === 'yes') _delete(id);
      return;
    }
    const row = e.target.closest('.row.tap');
    if (row !== null) _toggle(row.dataset.open);
  });
  root.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (!e.target.classList.contains('row') || !e.target.classList.contains('tap')) return;
    e.preventDefault();
    _toggle(e.target.dataset.open);
  });
  root.addEventListener('change', e => {
    if (e.target.id !== 'txKind') return;
    state.transactions.kind = e.target.value;
    _refresh();
  });
  root.addEventListener('input', e => {
    if (e.target.id !== 'txQ') return;
    state.transactions.q = e.target.value;
    clearTimeout(_typing);
    _typing = setTimeout(_refresh, SEARCH_PAUSE_MS);
  });
}

function _readable(data) {
  return data !== null && typeof data === 'object' && Array.isArray(data.days) && typeof data.count === 'number'
    && typeof data.summary === 'string' && data.days.every(day => day !== null && typeof day === 'object' && Array.isArray(day.rows))
    && Array.isArray(data.kinds) && data.filter !== null && typeof data.filter === 'object';
}

// Asks the server for the month with the filter as it stands. Returns false
// when a newer request has taken over.
async function _ask(quiet = false) {
  const ticket = ++_ticket;
  clearTimeout(_typing);
  const t = state.transactions;
  // A month the sheet no longer holds is read from Postgres by the local job.
  const response = isOlder() ? await LedgerAPI.localTransactions(state.month, listFilter(t)) : await LedgerAPI.viewTransactions(state.month ?? '', listFilter(t), quiet);
  // The month or the filter was changed while this was on its way: the newer request draws the screen.
  if (ticket !== _ticket) return false;
  const data = response.ok === true ? response.data : null;
  const now = state.transactions;
  state.transactions = _readable(data)
    ? { ...now, status: 'ok', data, message: '', open: null, deleting: null }
    : { ...now, status: 'failed', data: null, message: response.ok === true ? 'The server sent an answer the app could not read. Try again.' : response.message, open: null, deleting: null };
  return true;
}

async function _load() {
  state.transactions = { ...state.transactions, status: 'loading', data: null, message: '', open: null, deleting: null };
  _repaint();
  if (await _ask()) _repaint();
}

// The filter changed: the list is asked for again while the controls stay as
// they are, so the search box keeps the keyboard. Asked quietly: nothing
// covers the field that is being typed in.
async function _refresh() {
  if (!await _ask(true)) return;
  if (state.section !== 'transactions' || _mount === null) return;
  if (state.transactions.status === 'ok' && el('txList') !== null) _paint();
  else _repaint();
}

// The answer may arrive after the user has moved to another section.
function _repaint() {
  if (state.section === 'transactions' && _mount !== null) draw('transactions', renderTransactions, _mount);
}
