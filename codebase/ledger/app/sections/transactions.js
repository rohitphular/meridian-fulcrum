import { state } from '../core/state.js';
import { draw, fill, UNREADABLE } from '../core/paint.js';
import { LedgerAPI, LOST_ANSWERS } from '../core/api.js';
import { el, esc } from '../core/utils.js';
import { pageHead, toolbar, card, message, emptyState, button, icon, showMsg, disclosure } from '../core/ui.js';
import { isOlder, heldText } from '../core/months.js';
import { newRequestId, startRepeat } from './add.js';
import { bulkOffer, selecting, _rows, _only, chosenRows, stillThere, tickAll, selectionBar, bulkReadable, bulkChange, undoAction, _pickDay } from './transactions-selection.js';
import { screenActions, primaryAction, newButton, exportPanel, exportQuery, saveFile, deletedReadable, _deletedPage, _filterChips, groupNote, _day, listReadable } from './transactions-rows.js';
import { columnHead } from './transactions-cells.js';
import { waitingBlock, openWaiting, offline } from './transactions-waiting.js';
import { WORDS } from '../core/offline.js';
import { trailFromHome } from '../core/trail.js';

// The list's pieces live beside this file: a selection (transactions-selection.js)
// and the markup of the rows (transactions-rows.js). Everything they export is
// still imported from here.
export { bulkOffer, canTick, chosenRows, stillThere, tickAll, selectionBar, bulkForm, bulkReadable, bulkChange, undoAction, pickRow } from './transactions-selection.js';
export { screenActions, primaryAction, exportPanel, exportChoices, exportQuery, saveFile, deletedReadable, deletedRow, rowActions, kindOf } from './transactions-rows.js';

const SEARCH_PAUSE_MS = 350;   // typing stops this long before the server is asked
// Answers that mean the row on screen is out of date: the list is loaded again.
const GONE = ['stale_write', 'transaction_not_found'];

let _mount = null;
let _ticket = 0, _typing = null;
let _sending = false;
let _moreWas = false, _exportWas = false;   // the folded actions, and Export's choices, were shown by the last draw

// A month of rows, newest first, as the server sends them. The kind filter,
// the search and the subcategory chip are sent to the server, which narrows
// the list and the totals; nothing is filtered here. Tapping a row shows its
// whole line with Edit and Delete.
// Since 0.34 the list can also be a selection (state.selection: rows are
// ticked and changed together) and can give way to Recently deleted
// (state.deleted). Both are drawn from what the server sends: which actions
// there are, their words, which rows can be ticked and why not.
export function renderTransactions(mount) {
  _mount = mount;
  if (state.deleted.open === true) {
    mount.innerHTML = `<div id="txRoot">${_deletedPage()}</div>`;
    _attachEvents();
    if (state.deleted.status === 'idle') _loadDeleted();
    return;
  }
  mount.innerHTML = `<div id="txRoot">${_page()}</div>`;
  if (state.transactions.status === 'ok') _paint();
  _attachEvents();
  // The folded actions were put away (Escape, or one of them was chosen) and
  // took the keyboard with them: it goes back to the button that showed them.
  const more = state.transactions.more === true, exporting = state.transactions.exporting === true;
  // (Not when Export was chosen from them: its choices take the keyboard, _intoExport. When Export's choices are
  // put away, to its own button, or to the one it is folded under on a phone: 0.50.)
  const opener = exporting || !((_moreWas && !more) || _exportWas) ? null
    : [...el('txRoot').querySelectorAll(_exportWas ? 'button[data-export], button[data-more]' : 'button[data-more]')].find(node => typeof node.getClientRects !== 'function' || node.getClientRects().length > 0) ?? null;
  _moreWas = more; _exportWas = exporting;
  if (opener !== null && !el('txRoot').contains(document.activeElement)) opener.focus({ preventScroll: true });
  // The form was left (Cancel, or a save): the keyboard is back on the button that opens it.
  if (state.transactions.focusNew === true && state.transactions.status !== 'idle' && state.transactions.status !== 'loading') {
    state.transactions.focusNew = false;
    const own = el('txRoot').querySelector('.ph-acts > button.primary'), again = own?.getClientRects?.().length === 0 ? document.querySelector('#dock [data-section="add"]') : own;   // a phone has it in the dock
    if (again !== null) again.focus({ preventScroll: true });
  }
  if (state.transactions.status === 'idle') _load();
}

// The list is the month's again: nothing ticked, Recently deleted closed.
// (Another month, or the section left.)
export function endSelection(s) {
  s.selection = { on: false, ids: [], form: null };
  s.deleted = { ...s.deleted, open: false };
}

// What the list is narrowed by, as view_transactions takes it.
export function listFilter(t) {
  return { kind: t.kind, q: t.q.trim(), subcategory_key: t.sub, beneficiary: t.who ?? '', group: t.group ?? '' };
}

function _page() {
  const t = state.transactions;
  if (t.status === 'failed') {
    // What is waiting on this device is shown even when the list could not be loaded.
    return pageHead('Transactions', '', newButton()) + waitingBlock() + card('', message('err', t.message) + button('Try again', { id: 'txRetry', iconName: 'sync', variant: 'primary' }));
  }
  if (t.status !== 'ok') return pageHead('Transactions', '', newButton(), trailFromHome(state, 'transactions', 'Transactions')) + card('', '<p class="mut" role="status">Loading transactions…</p>');
  const d = t.data;
  // The title with New transaction beside it; under it one row: the kind and
  // the search from the left, everything else the screen can do from the right.
  return pageHead('Transactions', ' ', primaryAction(d), trailFromHome(state, 'transactions', 'Transactions'))
    + (selecting(d) ? selectionBar(d, state.selection) : '')
    + toolbar(`<select id="txKind" aria-label="Kind">${d.kinds.map(kind => `<option value="${esc(kind.kind_key)}"${kind.kind_key === d.filter.kind ? ' selected' : ''}>${esc(kind.kind_value)}</option>`).join('')}</select>`
      + `<div class="search">${icon('search')}<input id="txQ" type="search" autocomplete="off" enterkeyhint="search" aria-label="${esc(d.search_label)}" placeholder="${esc(d.search_label)}" value="${esc(t.q)}"></div>`,
      screenActions(d, t.exporting === true, t.more === true), { className: 'tx-filter' })
    + exportPanel(d, t.exporting === true)
    + '<div id="txList"></div>';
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
  // Columns on a wide window, when the server names them (0.43).
  const columns = d.count > 0 ? columnHead(d, selecting(d)) : '';
  el('txList').classList.toggle('rt', columns !== '');
  el('txList').innerHTML =
    _filterChips(d)
    + (d.note === '' ? '' : message('warn', d.note)) + groupNote(d)
    + (held === '' ? waitingBlock() : '')
    + '<div class="card">' + columns
    + (d.count > 0 ? d.days.map(selecting(d) ? _pickDay : _day).join('')
      : d.filtered ? emptyState('search', d.empty_text)
      : emptyState('list', d.empty_text, held === '' ? primaryAction(d, '') : ''))
    + '</div>'
    + disclosure(d.how)   // what the small print under an amount in another currency is (0.48); under the list, so no row moves down
    + (d.truncated ? `<p class="hint tx-more">${esc(d.truncated_text)}</p>` : '');
  if (selecting(d)) _syncSelection();
}

// What is ticked changed: the count, the buttons and the rows follow, and
// nothing is drawn again, so the tick that was pressed keeps the keyboard.
function _syncSelection(note = '') {
  const bar = el('txSel');
  const b = bulkOffer(state.transactions.data);
  if (bar === null || b === null) return;
  const sel = state.selection;
  const text = fill(b.count_text, { count: sel.ids.length });
  el('txSelCount').textContent = text;
  el('txSelNote').textContent = note === '' ? b.hint : note;
  el('txSelNote').classList.toggle('warn', note !== '');
  bar.querySelectorAll('button[data-bulk]').forEach(node => { node.disabled = sel.ids.length === 0 || sel.form !== null; });
  el('txList').querySelectorAll('input[data-pick]').forEach(box => {
    const ticked = sel.ids.includes(box.dataset.pick);
    box.checked = ticked;
    const row = box.closest('.tx-pick');
    if (row !== null) row.classList.toggle('on', ticked);
  });
}

function _tick(box) {
  const sel = state.selection;
  const b = bulkOffer(state.transactions.data);
  if (b === null) return;
  const id = box.dataset.pick;
  if (!box.checked) { sel.ids = _only(sel.ids, other => other !== id); _syncSelection(); return; }
  // No more than the server takes at once: the tick does not stay, and the bar says why.
  if (!sel.ids.includes(id) && sel.ids.length >= b.limit) { _syncSelection(b.limit_text); return; }
  if (!sel.ids.includes(id)) sel.ids = [...sel.ids, id];
  _syncSelection();
}

// Shows or puts away the actions a narrow screen folds under one button. The
// keyboard goes to the first of them, and back to the button afterwards.
function _showMore(open) {
  const t = state.transactions;
  t.more = open;
  if (open) t.exporting = false;
  _repaint();
  const target = el('txRoot').querySelector(open ? '.tx-menu > [data-mode], .tx-menu > [data-view]' : 'button[data-more]');
  if (target !== null) target.focus({ preventScroll: true });
}

function _selectMode(on) {
  const t = state.transactions;
  state.selection = { on, ids: [], form: null };
  t.open = null;
  t.deleting = null;
  t.exporting = false;
  t.more = false;
  _repaint();
  const target = on ? el('txRoot').querySelector('button[data-sel="all"]') : el('txRoot').querySelector('button[data-mode]');
  if (target !== null) target.focus({ preventScroll: true });
}

// An action of the bar: the server is asked what this selection can have.
async function _openBulk(key) {
  const sel = state.selection;
  const t = state.transactions;
  if (sel.ids.length === 0 || sel.form !== null || t.status !== 'ok') return;
  const form = { key, status: 'loading', data: null, value: '', error: '', requestId: newRequestId() };
  sel.form = form;
  _repaint();
  const response = await LedgerAPI.previewBulk(chosenRows(t.data, sel.ids), key);
  if (state.selection.form !== form) return;   // cancelled, or the selection was left
  if (response.ok === true && bulkReadable(response.data)) {
    form.status = 'ok';
    form.data = response.data;
    _repaint();
    const target = el('txBulkValue') ?? el('txBulkNo');
    if (target !== null) target.focus({ preventScroll: true });
    return;
  }
  state.selection.form = null;
  showMsg(response.ok === true ? UNREADABLE : response.message, 'warn');
  // A row was changed or deleted somewhere else: show what is there now.
  if (response.ok !== true && (response.data?.reload === true || LOST_ANSWERS.includes(response.error))) { document.dispatchEvent(new CustomEvent('lg:reload')); return; }
  _repaint();
}

function _closeBulk() {
  const key = state.selection.form === null ? '' : state.selection.form.key;
  state.selection.form = null;
  _repaint();
  const target = [...el('txRoot').querySelectorAll('button[data-bulk]')].find(node => node.dataset.bulk === key);
  if (target !== undefined) target.focus({ preventScroll: true });
}

// Sends the change for every row ticked, in one request. The server takes all
// of them or none; refused, its sentence says which rows and why, and the
// selection stays as it is.
async function _sendBulk() {
  const sel = state.selection;
  const form = sel.form;
  const t = state.transactions;
  if (form === null || form.status !== 'ok' || _sending || t.status !== 'ok') return;
  const rows = chosenRows(t.data, sel.ids);
  const change = bulkChange(form);
  // Only the action the server marked as the delete deletes; any other needs its field.
  const remove = form.data.remove === true;
  if (!remove && change === null) return;
  _sending = true;
  const response = remove ? await LedgerAPI.bulkDeleteTransactions(rows, form.requestId) : await LedgerAPI.bulkUpdateTransactions(rows, change, form.requestId);
  _sending = false;
  if (response.ok === true) {
    showMsg(response.data.message, 'success', undoAction(response.data.undo, _restore));
    // Done: the list is the month's again.
    if (state.selection.form === form) state.selection = { on: false, ids: [], form: null };
    document.dispatchEvent(new CustomEvent('lg:reload'));
    return;
  }
  form.error = response.message;
  // A row is out of date, or nobody knows whether the change went: show what
  // is there now. What is ticked, and the question, stay.
  if (response.data?.reload === true || LOST_ANSWERS.includes(response.error)) { document.dispatchEvent(new CustomEvent('lg:reload')); return; }
  _repaint();
}

// ── Undo, and Recently deleted (since 0.34) ───────────────────────────────────

// Brings back what was deleted: the toast's Undo and a row's Restore.
async function _restore(ids) {
  if (_sending) return;
  _sending = true;
  const response = await LedgerAPI.restoreTransactions(ids);
  _sending = false;
  if (response.ok === true) {
    showMsg(response.data.message);
    document.dispatchEvent(new CustomEvent('lg:reload'));
    return;
  }
  showMsg(response.message, 'warn');
  if (response.data?.reload === true || LOST_ANSWERS.includes(response.error)) document.dispatchEvent(new CustomEvent('lg:reload'));
}

async function _loadDeleted() {
  state.deleted = { ...state.deleted, status: 'loading', data: null, message: '' };
  _repaint();
  const response = await LedgerAPI.viewDeletedTransactions();
  if (state.deleted.status !== 'loading') return;   // asked again meanwhile
  state.deleted = response.ok === true && deletedReadable(response.data)
    ? { ...state.deleted, status: 'ok', data: response.data, message: '' }
    : { ...state.deleted, status: 'failed', data: null, message: response.ok === true ? UNREADABLE : response.message };
  _repaint();
}

function _showDeleted(open) {
  state.selection = { on: false, ids: [], form: null };
  state.deleted = { ...state.deleted, open, status: 'idle', data: null, message: '' };
  globalThis.scrollTo(0, 0);
  _repaint();
  const target = open ? el('txDeletedBack') : el('txRoot').querySelector('button[data-view]');
  if (target !== null) target.focus({ preventScroll: true });
}

const _find = id => _rows(state.transactions.data).find(row => row.id === id);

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

// Opens the form on this transaction. The form loads it and keeps the new
// entry it was holding for afterwards.
function _edit(id) {
  // The form loads the transaction from the server: offline it would open on
  // nothing but a failure, so the list says so and stays (0.43).
  if (offline()) { showMsg(WORDS.edit_offline, 'warn'); return; }
  const a = state.add;
  a.editing = { id, status: 'idle', updated_at: '', note: '', message: '', keep: { sub: a.sub, kind: a.kind, draft: { ...a.draft } } };
  a.error = '';
  a.flash = null;
  a.pick = false;
  a.q = '';
  document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'add' } }));
}

// Repeat: the add form opens on a new entry that starts from this
// transaction, dated now. Nothing is saved until it is saved there.
async function _repeat(id) {
  if (_sending) return;
  _sending = true;
  const response = await LedgerAPI.getTransaction(id);
  _sending = false;
  const data = response.ok === true ? response.data : null;
  if (data !== null && typeof data === 'object' && typeof data.subcategory_key === 'string') {
    startRepeat(state.add, data);
    globalThis.scrollTo(0, 0);
    document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'add' } }));
    return;
  }
  showMsg(response.ok === true ? UNREADABLE : response.message, 'warn');
  if (GONE.includes(response.error)) document.dispatchEvent(new CustomEvent('lg:reload'));
}

async function _delete(id) {
  const row = _find(id);
  if (row === undefined || _sending) return;
  _sending = true;
  const response = await LedgerAPI.deleteTransaction(row.id, row.updated_at);
  _sending = false;
  if (response.ok === true) {
    // The toast carries Undo for as long as the server says.
    showMsg(response.data.message, 'success', undoAction(response.data.undo, _restore));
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
  // A toolbar button a narrow window shows as its icon alone says its own words to the pointer.
  for (const b of root.querySelectorAll?.('.tx-act button') ?? []) b.title = b.textContent.trim();
  root.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b !== null && b.id === 'txRetry') { _load(); return; }
    if (b !== null && b.dataset.more !== undefined) { _showMore(state.transactions.more !== true); return; }
    // One of the folded actions was chosen: they are put away again.
    if (b !== null && (b.dataset.view ?? b.dataset.mode ?? b.dataset.go ?? b.dataset.export) !== undefined) state.transactions.more = false;
    if (b !== null && b.id === 'txDeletedRetry') { _loadDeleted(); return; }
    if (b !== null && b.id === 'txDeletedBack') { _showDeleted(false); return; }
    if (b !== null && b.dataset.restore !== undefined) { _restore([b.dataset.restore]); return; }
    if (b !== null && b.dataset.view !== undefined) { if (b.dataset.view === 'deleted') _showDeleted(true); return; }
    if (b !== null && b.dataset.mode !== undefined) { if (b.dataset.mode === 'select' && bulkOffer(state.transactions.data) !== null) _selectMode(true); return; }
    if (b !== null && b.dataset.sel !== undefined) {
      const sel = state.selection, offer = bulkOffer(state.transactions.data);
      if (b.dataset.sel === 'done' || offer === null) { _selectMode(false); return; }
      const all = b.dataset.sel === 'all' ? tickAll(state.transactions.data, sel.ids, offer.limit) : { ids: [], over: false };
      sel.ids = all.ids;
      _syncSelection(all.over ? offer.limit_text : '');
      return;
    }
    if (b !== null && b.dataset.bulk !== undefined) { _openBulk(b.dataset.bulk); return; }
    if (b !== null && b.id === 'txBulkNo') { _closeBulk(); return; }
    if (b !== null && b.dataset.go !== undefined) { document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: b.dataset.go } })); return; }
    if (b !== null && (b.dataset.export !== undefined || b.id === 'txExportCancel')) { state.transactions.exporting = b.id === 'txExportCancel' ? false : !state.transactions.exporting; _repaint(); _intoExport(); return; }
    if (b !== null && b.dataset.scope !== undefined) { _export(b.dataset.scope); return; }
    const cleared = { txSubClear: 'sub', txWhoClear: 'who', txGroupClear: 'group' }[b?.id];
    if (cleared !== undefined) { state.transactions[cleared] = ''; _refresh(); return; }
    if (b !== null && b.dataset.act !== undefined) {
      const t = state.transactions, id = b.dataset.id;
      if (b.dataset.act === 'edit') _edit(id);
      if (b.dataset.act === 'delete') { t.deleting = id; _paint(); _focus('button[data-act="keep"]', id); }
      if (b.dataset.act === 'keep') { t.deleting = null; _paint(); _focus('button[data-act="delete"]', id); }
      if (b.dataset.act === 'yes') _delete(id);
      if (b.dataset.act === 'repeat') _repeat(id);
      return;
    }
    const row = e.target.closest('.row.tap');
    // A row that is waiting to be sent opens the list it can be sent or discarded from.
    if (row !== null && row.dataset.waiting !== undefined) { openWaiting(); return; }
    if (row !== null) _toggle(row.dataset.open);
  });
  root.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (!e.target.classList.contains('row') || !e.target.classList.contains('tap')) return;
    e.preventDefault();
    if (e.target.dataset.waiting !== undefined) { openWaiting(); return; }
    _toggle(e.target.dataset.open);
  });
  root.addEventListener('change', e => {
    if (e.target.dataset.pick !== undefined) { _tick(e.target); return; }
    if (e.target.id === 'txBulkValue') { _bulkValue(e.target.value); return; }
    if (e.target.id !== 'txKind') return;
    Object.assign(state.transactions, { kind: e.target.value, group: '', via: false });
    _refresh();
  });
  root.addEventListener('submit', e => {
    e.preventDefault();
    if (e.target.id !== 'txBulk') return;
    if (el('txBulkValue') !== null) _bulkValue(el('txBulkValue').value);
    _sendBulk();
  });
  root.addEventListener('input', e => {
    if (e.target.id === 'txBulkValue') { _bulkValue(e.target.value); return; }
    if (e.target.id !== 'txQ') return;
    state.transactions.q = e.target.value;
    clearTimeout(_typing);
    _typing = setTimeout(_refresh, SEARCH_PAUSE_MS);
  });
}

// Export was chosen from the folded actions, which have gone and taken the
// keyboard with them: it goes to the first of the choices.
function _intoExport() {
  const first = state.transactions.exporting === true && !el('txRoot').contains(document.activeElement) ? el('txExport')?.querySelector('button') ?? null : null;
  if (first !== null) first.focus({ preventScroll: true });
}

// What is chosen or typed in the question an action asks. Another value is
// another request: one sent before, whose answer was lost, is not answered for it.
function _bulkValue(value) {
  const form = state.selection.form;
  if (form === null || form.value === value.trim()) return;
  form.value = value.trim();
  form.requestId = newRequestId();
}

// Asks the server for the month with the filter as it stands. Returns false when a newer request has taken over.
async function _ask(quiet = false) {
  const ticket = ++_ticket;
  clearTimeout(_typing);
  if (quiet) el('txList')?.setAttribute('aria-busy', 'true');   // a search is on its way: the list it will replace is dimmed (0.52)
  const t = state.transactions;
  // A month the sheet no longer holds is read from Postgres by the local job.
  const response = isOlder() ? await LedgerAPI.localTransactions(state.month, listFilter(t)) : await LedgerAPI.viewTransactions(state.month ?? '', listFilter(t), quiet);
  if (ticket !== _ticket) return false;   // the month or the filter was changed meanwhile: the newer request draws the screen
  const data = response.ok === true ? response.data : null;
  const now = state.transactions; el('txList')?.removeAttribute('aria-busy');
  state.transactions = listReadable(data)
    // `openNext`: the row another screen asked to be shown open (Recurring, Show the transaction), once.
    ? { ...now, status: 'ok', data, message: '', open: typeof now.openNext === 'string' && _rows(data).some(row => row.id === now.openNext) ? now.openNext : null, openNext: null, deleting: null }
    : { ...now, status: 'failed', data: null, message: response.ok === true ? 'The server sent an answer the app could not read. Try again.' : response.message, open: null, deleting: null };
  // A row that is no longer listed, or can no longer be changed, is no longer ticked.
  // An answer that offers no selection ends one.
  if (state.transactions.status === 'ok') state.selection = bulkOffer(data) === null ? { on: false, ids: [], form: null } : { ...state.selection, ids: stillThere(data, state.selection.ids) };
  return true;
}

async function _load() {
  state.transactions = { ...state.transactions, status: 'loading', data: null, message: '', open: null, deleting: null, more: false };
  _repaint();
  if (await _ask()) _repaint();
}

// The filter changed: the list is asked for again while the controls stay as
// they are, so the search box keeps the keyboard. Asked quietly: nothing
// covers the field that is being typed in.
async function _refresh() {
  // Another search or filter is another list: nothing stays ticked for rows no longer in sight.
  // (The page is drawn again only to take a question away; the field being typed in keeps the keyboard.)
  const asking = state.selection.form !== null;
  state.selection.ids = [];
  state.selection.form = null;
  if (asking) _repaint();
  else _syncSelection();
  if (!await _ask(true)) return;
  if (state.section !== 'transactions' || _mount === null) return;
  if (state.transactions.status === 'ok' && el('txList') !== null) _paint();
  else _repaint();
}

// What is waiting to be sent changed (kept, sent, discarded): the list shows it.
globalThis.document?.addEventListener?.('lg:outbox', () => { if (state.section === 'transactions' && _mount !== null && el('txRoot') !== null && state.deleted.open !== true) _repaint(); });

// The answer may arrive after the user has moved to another section.
function _repaint() {
  if (state.section === 'transactions' && _mount !== null) draw('transactions', renderTransactions, _mount);
}
