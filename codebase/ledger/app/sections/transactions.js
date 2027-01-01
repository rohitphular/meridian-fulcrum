import { pressMenu } from '../core/row-menu.js';
import { state } from '../core/state.js';
import { draw, fill, UNREADABLE } from '../core/paint.js';
import { LedgerAPI, LOST_ANSWERS } from '../core/api.js';
import { el, esc } from '../core/utils.js';
import { pageHead, toolbar, card, message, emptyState, button, icon, showMsg, disclosure } from '../core/ui.js';
import { isOlder, heldText, showMonth } from '../core/months.js';
import { newRequestId, startRepeat } from './add.js';
import { bulkOffer, selecting, _rows, _only, chosenRows, stillThere, tickAll, selectionBar, bulkReadable, bulkChange, _pickDay } from './transactions-selection.js';
import { screenActions, primaryAction, newButton, exportPanel, exportQuery, saveFile, _filterChips, spanChoice, groupNote, _day, listReadable } from './transactions-rows.js';
import { columnHead } from './transactions-cells.js';
import { waitingBlock, openWaiting, offline } from './transactions-waiting.js';
import { WORDS } from '../core/offline.js';
import { trailFromHome } from '../core/trail.js';

// The list's pieces live beside this file: a selection (transactions-selection.js)
// and the markup of the rows (transactions-rows.js). Everything they export is
// still imported from here.
export { bulkOffer, canTick, chosenRows, stillThere, tickAll, selectionBar, bulkForm, bulkReadable, bulkChange, pickRow } from './transactions-selection.js';
export { screenActions, primaryAction, exportPanel, exportChoices, exportQuery, saveFile, rowActions, kindOf } from './transactions-rows.js';

const SEARCH_PAUSE_MS = 350;   // typing stops this long before the server is asked
// Answers that mean the row on screen is out of date: the list is loaded again.
const GONE = ['stale_write', 'transaction_not_found'];

let _mount = null;
let _ticket = 0, _typing = null;
let _sending = false;
let _exportWas = false;   // Export's choices were shown by the last draw

// A month of rows, newest first, as the server sends them. The kind filter,
// the search and the subcategory chip are sent to the server, which narrows
// the list and the totals; nothing is filtered here. Tapping a row shows its
// whole line with Edit and Delete.
// Since 0.34 the list can also be a selection (state.selection: rows are
// ticked and changed together), drawn from what the server sends: which actions
// there are, their words, which rows can be ticked and why not.
export function renderTransactions(mount) {
  _mount = mount;
  mount.innerHTML = `<div id="txRoot">${_page()}</div>`;
  if (state.transactions.status === 'ok') _paint();
  // Every month at once: the month in the header says nothing about the list, so it is put away.
  if (state.transactions.span === 'all') showMonth(false);
  _attachEvents();
  // Export's choices were put away and took the keyboard with them: it goes back to their button.
  const exporting = state.transactions.exporting === true;
  const opener = exporting || !_exportWas ? null : el('txRoot').querySelector('button[data-export]');
  _exportWas = exporting;
  if (opener !== null && !el('txRoot').contains(document.activeElement)) opener.focus({ preventScroll: true });
  // The form was left (Cancel, or a save): the keyboard is back on the button that opens it.
  if (state.transactions.focusNew === true && state.transactions.status !== 'idle' && state.transactions.status !== 'loading') {
    state.transactions.focusNew = false;
    const own = el('txRoot').querySelector('.ph-acts > button.primary'), again = own?.getClientRects?.().length === 0 ? document.querySelector('#dock [data-section="add"]') : own;   // a phone has it in the dock
    if (again !== null) again.focus({ preventScroll: true });
  }
  if (state.transactions.status === 'idle') _load();
}

// The list is the month's again: nothing ticked.
// (Another month, or the section left.)
export function endSelection(s) {
  s.selection = { on: false, ids: [], form: null };
}

// What the list is narrowed by, as view_transactions takes it.
export function listFilter(t) {
  return { kind: t.kind, q: t.q.trim(), subcategory_key: t.sub, beneficiary: t.who ?? '', group: t.group ?? '', span: t.span ?? '' };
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
    + toolbar(`<select id="txKind" aria-label="Kind">${d.kinds.map(kind => `<option value="${esc(kind.kind_key)}"${kind.kind_key === d.filter.kind ? ' selected' : ''}>${esc(kind.kind_value)}</option>`).join('')}</select>` + spanChoice(d)
      + `<div class="search">${icon('search')}<input id="txQ" type="search" autocomplete="off" enterkeyhint="search" aria-label="${esc(d.search_label)}" placeholder="${esc(d.search_label)}" value="${esc(t.q)}"></div>`,
      screenActions(d, t.exporting === true), { className: 'tx-filter' })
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

function _selectMode(on) {
  const t = state.transactions;
  state.selection = { on, ids: [], form: null };
  t.open = null;
  t.deleting = null;
  t.exporting = false;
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
    showMsg(response.data.message);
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

const _find = id => _rows(state.transactions.data).find(row => row.id === id);

// After the list is drawn again: the keyboard goes back to where it was.
function _focus(selector, id) {
  const target = [...el('txList').querySelectorAll(selector)].find(node => (node.dataset.open ?? node.dataset.id) === id);
  if (target !== undefined) target.focus({ preventScroll: true });
}

function _toggle(id) {
  const t = state.transactions;
  pressMenu(t, id);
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
  // A toolbar button a narrow window shows as its icon alone says its own words to the pointer.
  for (const b of root.querySelectorAll?.('.tx-act button') ?? []) b.title = b.textContent.trim();
  root.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b !== null && b.id === 'txRetry') { _load(); return; }
    // One of the folded actions was chosen: they are put away again.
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
      if (b.dataset.act === 'owed') document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'owed:from:' + id } }));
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
    if (e.target.id === 'txSpan') { state.transactions.span = e.target.value; showMonth(e.target.value !== 'all'); _refresh(); return; }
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
  const response = isOlder() && t.span !== 'all' ? await LedgerAPI.localTransactions(state.month, listFilter(t)) : await LedgerAPI.viewTransactions(state.month ?? '', listFilter(t), quiet);
  if (ticket !== _ticket) return false;   // the month or the filter was changed meanwhile: the newer request draws the screen
  const data = response.ok === true ? response.data : null;
  const now = state.transactions; el('txList')?.removeAttribute('aria-busy');
  state.transactions = listReadable(data)
    // `openNext`: the row another screen asked to be shown open (Recurring, Show Transactions), once.
    ? { ...now, status: 'ok', data, message: '', open: typeof now.openNext === 'string' && _rows(data).some(row => row.id === now.openNext) ? now.openNext : null, openNext: null, deleting: null }
    : { ...now, status: 'failed', data: null, message: response.ok === true ? 'The server sent an answer the app could not read. Try again.' : response.message, open: null, deleting: null };
  // A row that is no longer listed, or can no longer be changed, is no longer ticked.
  // An answer that offers no selection ends one.
  if (state.transactions.status === 'ok') state.selection = bulkOffer(data) === null ? { on: false, ids: [], form: null } : { ...state.selection, ids: stillThere(data, state.selection.ids) };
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
globalThis.document?.addEventListener?.('lg:outbox', () => { if (state.section === 'transactions' && _mount !== null && el('txRoot') !== null) _repaint(); });

// The answer may arrive after the user has moved to another section.
function _repaint() {
  if (state.section === 'transactions' && _mount !== null) draw('transactions', renderTransactions, _mount);
}
