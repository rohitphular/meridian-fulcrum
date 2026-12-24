import { state } from '../core/state.js';
import { draw, fill, UNREADABLE } from '../core/paint.js';
import { LedgerAPI, LOST_ANSWERS } from '../core/api.js';
import { el, esc } from '../core/utils.js';
import { pageHead, card, chip, message, emptyState, button, icon, showMsg } from '../core/ui.js';
import { isOlder, heldText } from '../core/months.js';
import { newRequestId, startRepeat } from './add.js';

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
    + (selecting(d) ? selectionBar(d, state.selection) : '')
    + screenActions(d, t.exporting === true)
    + `<div class="ctl tx-filter"><select id="txKind" aria-label="Kind">${d.kinds.map(kind => `<option value="${esc(kind.kind_key)}"${kind.kind_key === d.filter.kind ? ' selected' : ''}>${esc(kind.kind_value)}</option>`).join('')}</select>`
    + `<div class="search">${icon('search')}<input id="txQ" type="search" autocomplete="off" aria-label="${esc(d.search_label)}" placeholder="${esc(d.search_label)}" value="${esc(t.q)}"></div></div>`
    + '<div id="txList"></div>';
}

// What can be started from this screen, as the server lists it: each button
// opens the section its action names. A month read from Postgres has none.
// An action with `export` (the server's choices of what to export) opens those
// choices under the buttons instead (`exporting`).
// An action with `mode` turns the list into a selection; one with `view`
// shows another list in its place (Recently deleted).
export function screenActions(data, exporting = false) {
  const actions = Array.isArray(data?.actions) ? data.actions : [];
  // A selection has its own bar in their place.
  if (actions.length === 0 || selecting(data)) return '';
  const offer = actions.find(action => _isExport(action));
  return `<div class="ctl tx-act">${actions.map(action => (_isExport(action)
    ? `<button type="button" data-export="${esc(action.key)}" aria-expanded="${exporting}">${icon(action.icon)}${esc(action.label)}</button>`
    : typeof action?.mode === 'string' ? button(action.label, { iconName: action.icon, data: { mode: action.mode } })
    : typeof action?.view === 'string' ? button(action.label, { iconName: action.icon, data: { view: action.view } })
    : button(action.label, { iconName: action.icon, data: { go: action.section } }))).join('')}</div>`
    + (exporting && offer !== undefined ? exportChoices(offer.export) : '');
}

const _isExport = action => action?.export !== null && typeof action?.export === 'object' && Array.isArray(action.export.choices);

// What can be exported, in the server's words: one button per choice.
export function exportChoices(offer) {
  return `<div class="card tx-exp" id="txExport"><h2>${esc(offer.title)}</h2><p class="hint">${esc(offer.hint)}</p><div class="ctl">`
    + offer.choices.map(choice => button(choice.label, { iconName: 'download', variant: 'primary', data: { scope: choice.scope } })).join('')
    + button(offer.cancel_label, { id: 'txExportCancel', iconName: 'x' }) + '</div></div>';
}

// What an export asks for: the month and the filter exactly as the server
// last understood them, which is what the list on screen is showing.
export function exportQuery(data) {
  const f = data.filter;
  return { month: data.month, filter: { kind: f.kind, q: f.q, subcategory_key: f.subcategory_key, beneficiary: f.beneficiary ?? '' } };
}

// ── A selection (since 0.34) ──────────────────────────────────────────────────

// What a selection can do, as the server sent it; null when it sent none that
// can be drawn, and then nothing can be ticked.
export function bulkOffer(data) {
  const b = data?.bulk;
  const words = ['count_text', 'tick_label', 'all_label', 'clear_label', 'done_label', 'limit_text', 'hint'];
  return b !== null && typeof b === 'object' && Array.isArray(b.actions) && Number.isInteger(b.limit) && b.limit > 0
    && words.every(key => typeof b[key] === 'string')
    && b.actions.every(action => action !== null && typeof action === 'object' && typeof action.key === 'string' && typeof action.label === 'string') ? b : null;
}

// The list is a selection: the user asked for one and the server offers it.
const selecting = data => state.selection.on === true && bulkOffer(data) !== null;

// Every row of the month that is a row: a hole in the answer is not one to tick or to find.
const _rows = data => data.days.flatMap(day => day.rows).flatMap(row => (row !== null && typeof row === 'object' ? [row] : []));
// The members of a short list (ids ticked, a row's actions) that pass `keep`.
// It is never used to narrow the rows of the month: the server does that.
const _only = (list, keep) => list.flatMap(item => (keep(item) ? [item] : []));

// A row the server will change: one it will not says why (`locked_text`) and cannot be ticked.
export const canTick = row => !(typeof row.locked_text === 'string' && row.locked_text !== '');

// The rows ticked, as the changes take them: each with the updated_at the list showed.
export function chosenRows(data, ids) {
  return _rows(data).flatMap(row => (ids.includes(row.id) ? [{ id: row.id, expected_updated_at: row.updated_at }] : []));
}

// Ticked rows that are still in the list and can still be ticked; the rest are let go.
export function stillThere(data, ids) {
  const rows = _rows(data);
  return _only(ids, id => rows.some(row => row.id === id && canTick(row)));
}

// "Select all shown": every row that can be ticked, the ones already ticked
// first, up to the server's limit. `over` says some were left out.
export function tickAll(data, ids, limit) {
  const all = [...ids, ..._rows(data).flatMap(row => (canTick(row) && !ids.includes(row.id) ? [row.id] : []))];
  return { ids: all.slice(0, limit), over: all.length > limit };
}

// The bar over a selection: how many, the three ways to change what is ticked,
// what can be done with them, and under it what an action is asking.
export function selectionBar(data, selection) {
  const b = bulkOffer(data);
  const none = selection.ids.length === 0;
  const busy = selection.form !== null;
  return '<div class="tx-sel" id="txSel" role="group" aria-labelledby="txSelCount">'
    + `<div class="tx-sel-top"><b id="txSelCount" role="status">${esc(fill(b.count_text, { count: selection.ids.length }))}</b>`
    + `<div class="ctl">${button(b.all_label, { iconName: 'list', data: { sel: 'all' } })}${button(b.clear_label, { iconName: 'x', data: { sel: 'clear' } })}${button(b.done_label, { iconName: 'check', data: { sel: 'done' } })}</div></div>`
    + `<p class="hint" id="txSelNote" aria-live="polite">${esc(b.hint)}</p>`
    + `<div class="ctl tx-sel-acts">${b.actions.map(action =>
      `<button type="button" class="${action.tone === 'danger' ? 'danger' : ''}" data-bulk="${esc(action.key)}"${none || busy ? ' disabled' : ''}>${icon(action.icon)}${esc(action.label)}</button>`).join('')}</div>`
    + '</div>'
    + (busy ? bulkForm(selection.form) : '');
}

// What an action asks before it is sent, as preview_bulk answered: a title, a
// line, one field at most (a list to choose from, or a name to type), and the
// two buttons. `blocked_text` says why this selection cannot have it; then
// there is nothing to confirm.
export function bulkForm(form) {
  if (form.status !== 'ok') return '<div class="card tx-bulk" id="txBulk"><p class="mut" role="status">Checking the selection…</p></div>';
  const d = form.data;
  const blocked = typeof d.blocked_text === 'string' && d.blocked_text !== '';
  const f = blocked ? null : d.field ?? null;
  const field = f === null ? ''
    : f.type === 'select'
      ? `<div class="field"><label for="txBulkValue">${esc(f.label)}</label><select id="txBulkValue"><option value="">${esc(f.placeholder ?? '')}</option>${f.groups.map(group =>
        `<optgroup label="${esc(group.label)}">${group.options.map(option => `<option value="${esc(option.value)}"${option.value === form.value ? ' selected' : ''}>${esc(option.label)}</option>`).join('')}</optgroup>`).join('')}</select></div>`
      : `<div class="field"><label for="txBulkValue">${esc(f.label)}</label><input id="txBulkValue" list="txBulkNames" autocomplete="off" ${Number.isInteger(f.max_length) ? ` maxlength="${f.max_length}"` : ''} placeholder="${esc(f.placeholder ?? '')}" value="${esc(form.value)}">`
        + `<datalist id="txBulkNames">${(Array.isArray(f.options) ? f.options : []).map(name => `<option value="${esc(name)}"></option>`).join('')}</datalist></div>`;
  return `<form class="card tx-bulk" id="txBulk" novalidate autocomplete="off"><h2>${esc(d.title)}</h2>`
    + (form.error === '' ? '' : message('err', form.error))
    + (blocked ? message('warn', d.blocked_text) : `<p class="hint">${esc(d.hint)}</p>`)
    + field
    + `<div class="ctl">${blocked ? '' : `<button type="submit" class="${d.tone === 'danger' ? 'danger' : 'primary'}" id="txBulkYes">${icon(d.tone === 'danger' ? 'trash' : 'check')}${esc(d.confirm_label)}</button>`}`
    + button(d.cancel_label, { id: 'txBulkNo', iconName: 'x' }) + '</div></form>';
}

// An answer of preview_bulk that the form can be drawn from.
export function bulkReadable(d) {
  if (d === null || typeof d !== 'object' || typeof d.title !== 'string' || typeof d.cancel_label !== 'string') return false;
  if (typeof d.blocked_text === 'string' && d.blocked_text !== '') return true;
  if (typeof d.confirm_label !== 'string' || typeof d.hint !== 'string') return false;
  const f = d.field ?? null;
  if (f === null) return true;
  if (typeof f !== 'object' || typeof f.label !== 'string' || typeof f.name !== 'string' || f.name === '') return false;
  if (f.type === 'text') return true;
  return f.type === 'select' && Array.isArray(f.groups) && f.groups.every(group => group !== null && typeof group === 'object' && typeof group.label === 'string'
    && Array.isArray(group.options) && group.options.every(option => option !== null && typeof option === 'object' && typeof option.value === 'string' && typeof option.label === 'string'));
}

// What a change sends: the value in the form under the name the server gave
// its field. null when the form has no field (a delete has none).
export function bulkChange(form) {
  const f = form.data?.field ?? null;
  return f === null || typeof f.name !== 'string' || f.name === '' ? null : { [f.name]: form.value };
}

// The toast's button after a delete, from the server's offer ({ label, ids,
// seconds }); null when it sent none.
export function undoAction(offer, run) {
  return offer !== null && typeof offer === 'object' && typeof offer.label === 'string' && offer.label !== '' && Array.isArray(offer.ids) && offer.ids.length > 0
    ? { label: offer.label, seconds: offer.seconds, run: () => run(offer.ids) } : null;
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
    + (d.count > 0 ? d.days.map(selecting(d) ? _pickDay : _day).join('')
      : d.filtered ? emptyState('search', d.empty_text)
      : emptyState('list', d.empty_text) + (held === '' ? `<div class="ctl tx-first">${button('Add transaction', { id: 'txAdd', iconName: 'plus', variant: 'primary' })}</div>` : ''))
    + '</div>'
    + (d.truncated ? `<p class="hint tx-more">${esc(d.truncated_text)}</p>` : '');
  if (selecting(d)) _syncSelection();
}

// A day of a selection: each row is one label around its tick, so the whole
// row ticks it and nothing else on it can be pressed by mistake.
function _pickDay(day) {
  return `<div class="day"><span>${esc(day.label)}</span><span>${esc(day.spent_text)}</span></div>${day.rows.map(pickRow).join('')}`;
}

export function pickRow(row) {
  const b = bulkOffer(state.transactions.data);
  const can = canTick(row);
  const ticked = can && state.selection.ids.includes(row.id);
  return `<label class="row tx-pick${ticked ? ' on' : ''}${can ? '' : ' off'}">`
    + `<span class="imp-tick"><input type="checkbox" data-pick="${esc(row.id)}" aria-label="${esc(fill(b.tick_label, { title: row.title }))}"${ticked ? ' checked' : ''}${can ? '' : ' disabled'}></span>`
    + chip(row.icon, row.kind_key)
    + `<span class="body"><span class="t">${esc(row.title)}</span><span class="m">${esc(row.line)}</span>${can ? '' : `<span class="m tx-why">${esc(row.locked_text)}</span>`}</span>`
    + `<span class="amt ${esc(row.tone)}">${esc(row.amount_text)}${row.small_text === '' ? '' : `<small>${esc(row.small_text)}</small>`}</span></label>`;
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

const BACK_LABEL = 'Back to Transactions';

export function deletedReadable(d) {
  return d !== null && typeof d === 'object' && typeof d.title === 'string' && typeof d.summary === 'string' && typeof d.hint === 'string'
    && typeof d.empty_text === 'string' && typeof d.back_label === 'string' && Array.isArray(d.rows)
    && d.rows.every(row => row !== null && typeof row === 'object' && typeof row.id === 'string' && Array.isArray(row.actions));
}

function _deletedPage() {
  const v = state.deleted;
  const back = label => `<div class="ctl tx-act">${button(label, { id: 'txDeletedBack', iconName: 'left' })}</div>`;
  if (v.status === 'failed') return pageHead('Transactions') + back(BACK_LABEL) + card('', message('err', v.message) + button('Try again', { id: 'txDeletedRetry', iconName: 'sync', variant: 'primary' }));
  if (v.status !== 'ok') return pageHead('Transactions') + back(BACK_LABEL) + card('', '<p class="mut" role="status">Loading what was deleted…</p>');
  const d = v.data;
  return pageHead(d.title, d.summary) + back(d.back_label)
    + (d.rows.length === 0 ? '' : `<p class="hint tx-del-hint">${esc(d.hint)}</p>`)
    + `<div class="card" id="txDeleted">${d.rows.length === 0 ? emptyState('trash', d.empty_text) : d.rows.map(deletedRow).join('')}</div>`;
}

// One deleted transaction: its line as the list showed it, when it was
// deleted, and Restore, or the server's reason it cannot come back.
export function deletedRow(row) {
  const locked = typeof row.locked_text === 'string' && row.locked_text !== '';
  return '<div class="row">'
    + chip(row.icon, row.kind_key)
    + `<div class="body"><div class="t">${esc(row.title)}</div><div class="m">${esc(row.line)}</div><div class="m">${esc(row.deleted_text)}</div></div>`
    + `<div class="amt ${esc(row.tone)}">${esc(row.amount_text)}${row.small_text === '' ? '' : `<small>${esc(row.small_text)}</small>`}</div></div>`
    + `<div class="row-acts">${locked ? `<span class="tx-ask">${esc(row.locked_text)}</span>` : ''}`
    + _only(row.actions, action => action?.key === 'restore').map(action => button(action.label, { iconName: action.icon, data: { restore: row.id } })).join('') + '</div>';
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
  return button('Edit', { iconName: 'pencil', data: { ...data, act: 'edit' } }) + rowActions(row) + button('Delete', { iconName: 'trash', data: { ...data, act: 'delete' } });
}

// What else the server offers on this row (Repeat), between Edit and Delete.
export function rowActions(row) {
  return _only(Array.isArray(row.actions) ? row.actions : [], action => action !== null && typeof action === 'object' && typeof action.key === 'string' && typeof action.label === 'string')
    .map(action => button(action.label, { iconName: action.icon, data: { id: row.id, act: action.key } })).join('');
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
  root.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b !== null && b.id === 'txRetry') { _load(); return; }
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
      if (b.dataset.act === 'repeat') _repeat(id);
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
    if (e.target.dataset.pick !== undefined) { _tick(e.target); return; }
    if (e.target.id === 'txBulkValue') { _bulkValue(e.target.value); return; }
    if (e.target.id !== 'txKind') return;
    state.transactions.kind = e.target.value;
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

// What is chosen or typed in the question an action asks. Another value is
// another request: one sent before, whose answer was lost, is not answered for it.
function _bulkValue(value) {
  const form = state.selection.form;
  if (form === null || form.value === value.trim()) return;
  form.value = value.trim();
  form.requestId = newRequestId();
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

// The answer may arrive after the user has moved to another section.
function _repaint() {
  if (state.section === 'transactions' && _mount !== null) draw('transactions', renderTransactions, _mount);
}
