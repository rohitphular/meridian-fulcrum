import { state } from '../core/state.js';
import { draw, tieHints, focusNext, byAttr } from '../core/paint.js';
import { LedgerAPI, LOST_ANSWERS } from '../core/api.js';
import { el, esc, maxLength } from '../core/utils.js';
import { newRequestId } from './add.js';
import { importButton } from './import-table.js';
import { pageHead, toolbar, card, cardHead, chip, message, emptyState, button, icon, showMsg, disclosure, badges, listColumns, recordHead, recordCells, sortRecords, nextSort } from '../core/ui.js';

const SEARCH_PAUSE_MS = 350;   // typing stops this long before the server is asked
// Answers that mean the row on screen is out of date: the list is loaded again.
const GONE = ['stale_write', 'payee_not_found'];

let _mount = null;
let _ticket = 0;
let _typing = null;
let _sending = false;

// Who was paid and who paid, as the server sends them: three summaries of
// spending and the list, most spent first. The search and the "no type" filter
// are sent to the server; nothing is filtered or added up here. Tapping a row
// shows its actions: edit, merge into another payee, retire. The server's
// `add` puts a button beside the search that opens the edit form, empty, for
// a payee that has no transaction yet.
export function renderPayees(mount) {
  _mount = mount;
  mount.innerHTML = `<div id="payRoot">${_page()}</div>`;
  if (state.payees.status === 'ok') _paint();
  _attachEvents();
  if (state.payees.status === 'idle') _load();
}

// ── Pure pieces (tested without a page) ───────────────────────────────────────

// What the list is narrowed by, as view_payees takes it.
export function payeeFilter(p) {
  return { q: p.q.trim(), unset_only: p.unset ? 'true' : '' };
}

// What a save of the edit form sends: the fields on screen, and the
// updated_at the row had when it was drawn.
export function payeeBody(row, draft) {
  return { id: row.id, expected_updated_at: row.updated_at, name: draft.name, payee_type_key: draft.payee_type_key, channel: draft.channel, area: draft.area, beneficiary_key: draft.beneficiary_key, linked_account_id: draft.linked_account_id };
}

// What the server's `add` must hold for the button and its form to be drawn.
// A server that sends none (an older one) gets no button.
export function canAdd(data) {
  const add = data?.add;
  return add !== null && typeof add === 'object' && ['label', 'title', 'hint', 'save_label', 'cancel_label'].every(key => typeof add[key] === 'string')
    && add.label !== '' && add.form !== null && typeof add.form === 'object';
}

// The draft a new payee starts from: the server's empty form, and an id of
// its own. The id goes with the save, so the same draft saved twice (its
// first answer was lost) is one payee.
export function newPayeeDraft(add, requestId) {
  return { ...add.form, request_id: requestId };
}

// What a save of the new-payee form sends: the fields on screen and the
// draft's id.
export function newPayeeBody(draft) {
  return { ...draft };
}

// The payees a row can be merged into: every one the server offers but itself.
export function mergeTargets(targets, id) {
  return targets.filter(target => target.id !== id);
}

// ── Markup ────────────────────────────────────────────────────────────────────

// The page and the new payee's card as they are drawn from the state, for the tests.
export { _page as payeesPage, _new as newPayeeCard };

function _page() {
  const p = state.payees;
  if (p.status === 'failed') {
    return pageHead('Payees') + card('', message('err', p.message) + button('Try again', { id: 'payRetry', iconName: 'sync', variant: 'primary' }));
  }
  if (p.status !== 'ok') return pageHead('Payees') + card('', '<p class="mut" role="status">Loading payees…</p>');
  const d = p.data;
  // The title with the server's two buttons beside it (0.41). The new payee's form
  // opens straight under the title, so adding one never needs a scroll.
  const acts = canAdd(d) ? button(d.add.label, { id: 'payNew', iconName: 'plus', variant: 'primary' }) + importButton(d.import_action) : '';
  const top = '<div id="payAdd"></div>';
  if (d.count === 0) return pageHead('Payees', '', acts) + top + card('', emptyState('store', d.empty_text, canAdd(d) ? button(d.add.label, { iconName: 'plus', data: { add: 'payee' } }) : ''));
  // One row: the search and the "no type" filter. Then the list, with the
  // three summaries beside it on a wide window and over it on a narrow one.
  return pageHead('Payees', ' ', acts)
    + top
    + toolbar(`<div class="search">${icon('search')}<input id="payQ" type="search" autocomplete="off" enterkeyhint="search" aria-label="${esc(d.search_label)}" placeholder="${esc(d.search_label)}" value="${esc(p.q)}"></div>`
      + `<button type="button" id="payUnset" aria-pressed="${d.filter.unset_only === true}">${esc(d.unset.label)}</button>`, '', { className: 'pay-filter' })
    + '<div id="payNotes"></div>'
    + '<div class="pay-split"><div id="payTop"></div><div id="payList"></div></div>';
}

// What the server says about the all-time figures: a warning when the report
// is old or in another currency. Where they are when there are none yet is
// not a warning: it is said behind the disclosure (0.46).
export function reportNote(report) {
  if (report === null || typeof report !== 'object' || typeof report.note !== 'string' || report.note === '') return '';
  return report.exists === true ? message('warn', report.note) : '';
}

// A payee's total in the sheet and, under it, the same payee over the whole
// history when the report has it.
export function payeeAmount(row) {
  const all = row.all_time !== null && typeof row.all_time === 'object' ? row.all_time.amount_text : '';
  if (row.amount_text === '' && all === '') return '';
  return `<div class="amt ${esc(row.tone)}">${esc(row.amount_text)}${row.small_text === '' ? '' : `<small>${esc(row.small_text)}</small>`}${all === '' ? '' : `<small class="pay-all">${esc(all)}</small>`}</div>`;
}

function _card(entry) {
  const rows = entry.rows.map(row =>
    `<tr><td${row.unset ? ' class="mut"' : ''}>${esc(row.label)}</td><td class="n">${esc(row.amount_text)}</td><td class="n mut">${esc(row.share_text)}</td></tr>`).join('');
  return `<div class="card">${cardHead(entry.title)}${entry.rows.length === 0 ? `<p class="mut pay-none">${esc(entry.empty_text)}</p>` : `<table><tbody>${rows}</tbody></table>`}</div>`;
}

// Draws everything but the search box, so typing is never interrupted.
function _paint() {
  const d = state.payees.data;
  if (el('payAdd') !== null) el('payAdd').innerHTML = state.payees.mode === 'new' && canAdd(d) ? tieHints(_new()) : '';
  if (el('payList') === null) return;
  el('payRoot').querySelector('.ph .sub').textContent = d.summary;
  el('payNotes').innerHTML = (d.note === '' ? '' : message('warn', d.note)) + reportNote(d.report) + disclosure(d.how);
  el('payTop').innerHTML = `<div class="grid pay-cards">${d.cards.map(_card).join('')}</div>`;
  const unset = el('payUnset');
  unset.setAttribute('aria-pressed', String(d.filter.unset_only === true));
  unset.textContent = d.unset.label;
  // The list in the server's columns (0.46), in the order the heading pressed asks for.
  const columns = listColumns(d);
  const sort = state.payees.sort ?? null;
  const rows = sortRecords(d.rows, sort);
  el('payList').innerHTML = tieHints(`<div class="card${columns.length < 2 ? '' : ' rt rt-payees'}">${d.rows.length === 0 ? emptyState('search', d.empty_text) : recordHead(d, { sort }) + rows.map(row => _row(row, columns)).join('')}</div>`);
}

// One payee: its tile, name and line, its cells for a wide window, its total,
// and the three dots that say the row opens on several actions.
function _row(row, columns) {
  const p = state.payees;
  const open = p.open === row.id;
  const flags = badges(row.flags);
  return `<div class="row tap${open ? ' open' : ''}" data-open="${esc(row.id)}" role="button" tabindex="0" aria-expanded="${open}">`
    + chip(row.icon)
    + `<div class="body"><div class="t">${esc(row.name)}${flags === '' ? '' : ' ' + flags}</div><div class="m">${esc(row.line)}</div>${recordCells(row, columns)}</div>`
    + (payeeAmount(row) || '<div class="amt"></div>')
    + `<span class="more">${icon('more')}</span>`
    + '</div>'
    + (!open ? '' : p.mode === 'edit' ? _edit(row) : p.mode === 'merge' ? _merge(row) : `<div class="row-acts">${p.mode === 'retire' ? _retire(row) : _actions(row)}</div>`);
}

function _actions(row) {
  return row.actions.map(action => button(action.label, { iconName: action.icon, data: { act: action.key, id: row.id } })).join('');
}

const _options = (list, value) => list.map(o => `<option value="${esc(o.value)}"${o.value === value ? ' selected' : ''}>${esc(o.label)}</option>`).join('');
const _error = () => (state.payees.error === '' ? '' : message('err', state.payees.error));

// Name, type, channel, area, the beneficiary this payee is, if it is one of
// the people you spend on, and the debt its interest and fees belong to, if
// it charges them. The lists are the server's. With no row it is the form of
// a new payee: the same fields, with the people and debts a new payee can be
// given, and the server's words on its buttons.
function _edit(row) {
  const fresh = row === null;
  const d = fresh ? { ...state.payees.data, beneficiaries: state.payees.data.add.beneficiaries, debts: state.payees.data.add.debts } : state.payees.data;
  const f = state.payees.draft;
  const words = state.payees.data.add;
  return `<form class="pay-edit" id="payForm" novalidate autocomplete="off"${fresh ? '' : ` data-id="${esc(row.id)}"`}>${_error()}<div class="form">`
    + `<div class="field"><label for="payName">Name</label><input id="payName" data-field="name" autocapitalize="words"${maxLength(d.limits, 'name')} value="${esc(f.name)}"></div>`
    + `<div class="field"><label for="payType">Type</label><select id="payType" data-field="payee_type_key">${_options(d.types, f.payee_type_key)}</select></div>`
    + `<div class="field"><label for="payChannel">Channel</label><select id="payChannel" data-field="channel">${_options(d.channels, f.channel)}</select></div>`
    + `<div class="field"><label for="payArea">Area</label><input id="payArea" data-field="area" autocapitalize="words"${maxLength(d.limits, 'area')} placeholder="${esc(d.area_placeholder)}" value="${esc(f.area)}"></div>`
    + (!Array.isArray(d.beneficiaries) ? '' : `<div class="field wide"><label for="payPerson">${esc(d.beneficiary_label)}</label><select id="payPerson" data-field="beneficiary_key">${_options(d.beneficiaries, f.beneficiary_key)}</select><span class="hint">${esc(d.beneficiary_hint)}</span></div>`)
    + (!Array.isArray(d.debts) ? '' : `<div class="field wide"><label for="payDebt">${esc(d.debt_label)}</label><select id="payDebt" data-field="linked_account_id">${_options(d.debts, f.linked_account_id)}</select><span class="hint">${esc(d.debt_hint)}</span></div>`)
    + `<div class="field wide"><div class="ctl">${fresh
      ? `<button type="submit" class="primary" id="paySave">${icon('check')}${esc(words.save_label)}</button>${button(words.cancel_label, { iconName: 'x', data: { act: 'cancel-new' } })}`
      : `<button type="submit" class="primary" id="paySave">${icon('check')}Save changes</button>${button('Cancel', { iconName: 'x', data: { act: 'cancel', id: row.id } })}`}</div></div>`
    + '</div></form>';
}

// The new payee's form in a card of its own, under the search: the server's
// title and hint, then the fields.
function _new() {
  const words = state.payees.data.add;
  return `<div class="card pay-new">${cardHead(words.title)}<p class="hint">${esc(words.hint)}</p>${_edit(null)}</div>`;
}

// The first press opened this; the second, on the button that says how many
// transactions move, does it. The server's note says there is no way back.
function _merge(row) {
  const targets = mergeTargets(state.payees.data.merge_targets, row.id);
  return `<div class="pay-edit">${_error()}`
    + `<div class="field"><label for="payInto">Merge ${esc(row.name)} into</label><select id="payInto">${targets.map(t => `<option value="${esc(t.id)}"${t.id === state.payees.into ? ' selected' : ''}>${esc(t.name)}</option>`).join('')}</select>`
    + `<span class="hint">${esc(row.merge.note)}</span></div>`
    + `<div class="ctl">${button(row.merge.label, { iconName: 'merge', variant: 'danger', data: { act: 'merge-yes', id: row.id } })}${button('Cancel', { iconName: 'x', data: { act: 'cancel', id: row.id } })}</div></div>`;
}

// Retiring asks in the same line before anything is sent.
function _retire(row) {
  return _error() + `<span class="tx-ask">${esc(row.retire.ask)}</span>`
    + button(row.retire.yes, { iconName: 'check', variant: 'danger', data: { act: 'retire-yes', id: row.id } })
    + button('Keep', { iconName: 'x', data: { act: 'cancel', id: row.id } });
}

const _find = id => state.payees.data.rows.find(row => row.id === id);
// The heading that was pressed keeps the keyboard after the list is drawn again.
const byAttrFocus = key => [...el('payList').querySelectorAll('.rt-sort')].find(node => node.dataset.sort === key)?.focus({ preventScroll: true });

// ── Typed values ──────────────────────────────────────────────────────────────

// Copies what is in the open row's fields into the state, so a redraw (a
// refused save) never loses what was typed.
function _capture() {
  const p = state.payees;
  if ((p.mode === 'edit' || p.mode === 'new') && el('payForm') !== null) el('payForm').querySelectorAll('[data-field]').forEach(input => { p.draft[input.dataset.field] = input.value.trim(); });
  if (p.mode === 'merge' && el('payInto') !== null) p.into = el('payInto').value;
}

// After the list is drawn again: the keyboard goes back to where it was.
function _focus(selector, id) {
  const target = [...el('payList').querySelectorAll(selector)].find(node => (node.dataset.open ?? node.dataset.id) === id);
  if (target !== undefined) target.focus({ preventScroll: true });
}

// Opens a row on its actions, or on one of them (`mode`); closes it when it
// is open on its actions already.
function _open(id, mode) {
  const p = state.payees;
  const row = _find(id);
  if (row === undefined) return;
  // The form of a new payee closes with a full draw, which also takes its
  // entry out of the browser's history.
  // What was typed in it is kept, and comes back when its button is pressed again.
  const wasNew = p.mode === 'new';
  if (wasNew) { _capture(); p.kept = p.draft; }
  p.open = mode === null && p.open === id && p.mode === null ? null : id;
  p.mode = mode;
  p.error = '';
  p.draft = mode === 'edit' ? { ...row.form } : null;
  p.into = mode === 'merge' ? (mergeTargets(p.data.merge_targets, id)[0]?.id ?? '') : '';
  if (wasNew) _repaint();
  else _paint();
  if (mode === 'edit') el('payName').focus({ preventScroll: true });
  else if (mode === 'merge') el('payInto').focus({ preventScroll: true });
  else if (mode === 'retire') _focus('button[data-act="cancel"]', id);
  else _focus('.row.tap', id);
}

// Opens the new payee's form, empty; a row that was open closes. Pressed
// again while the form is open, the button only goes back to it.
function _openNew() {
  const p = state.payees;
  if (!canAdd(p.data)) return;
  if (p.mode !== 'new') {
    p.open = null;
    p.mode = 'new';
    p.error = '';
    p.into = '';
    p.draft = p.kept ?? newPayeeDraft(p.data.add, newRequestId());
    p.kept = null;
    _repaint();
  }
  const name = el('payName');
  if (name === null) return;
  name.scrollIntoView?.({ block: 'center' });
  name.focus({ preventScroll: true });
}

function _closeNew() {
  Object.assign(state.payees, _closed, { kept: null });
  _repaint();
  if (el('payNew') !== null) el('payNew').focus({ preventScroll: true });
}

// ── Saving ────────────────────────────────────────────────────────────────────

// One change at a time. A success says what happened and loads everything
// again; a refusal shows in the row, which keeps what was typed.
async function _send(id, call) {
  const row = _find(id);
  if (row === undefined || _sending) return;
  _capture();
  _sending = true;
  const response = await call(row);
  _sending = false;
  if (response.ok === true) {
    showMsg(response.data.message);
    // The keyboard goes to the row that was saved (0.43).
    focusNext('.row.tap' + byAttr('data-open', id));
    document.dispatchEvent(new CustomEvent('lg:reload'));
    return;
  }
  // Changed, merged or removed somewhere else: show what is there now.
  if (GONE.includes(response.error)) { showMsg(response.message, 'warn'); document.dispatchEvent(new CustomEvent('lg:reload')); return; }
  state.payees.error = response.message;
  // The answer was lost, so nobody knows whether it was saved: the row stays
  // open with what was typed, and the list is asked for again.
  if (LOST_ANSWERS.includes(response.error)) { document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } })); return; }
  if (state.section === 'payees' && el('payList') !== null) _paint();
}

// A new payee. A success says what the server says (added, brought back, or
// already saved) and loads everything again; a refusal shows in the form,
// which keeps what was typed.
async function _create() {
  const p = state.payees;
  if (_sending || p.mode !== 'new' || p.draft === null) return;
  _capture();
  _sending = true;
  const response = await LedgerAPI.createPayee(newPayeeBody(p.draft));
  _sending = false;
  if (response.ok === true) {
    showMsg(response.data.message);
    focusNext('#payNew');
    document.dispatchEvent(new CustomEvent('lg:reload'));
    return;
  }
  state.payees.error = response.message;
  // The answer was lost, so nobody knows whether it was saved: the form stays
  // open with what was typed, and the list is asked for again. Saving again
  // sends the same id, and the server answers that it is already saved.
  if (LOST_ANSWERS.includes(response.error)) { document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } })); return; }
  if (state.section !== 'payees' || el('payAdd') === null) return;
  _paint();
  if (el('payName') !== null) el('payName').focus({ preventScroll: true });
}

// ── Events ────────────────────────────────────────────────────────────────────

function _attachEvents() {
  const root = el('payRoot');
  root.addEventListener('click', e => {
    const p = state.payees;
    const b = e.target.closest('button');
    if (b !== null && b.id === 'payRetry') { _load(); return; }
    if (p.status !== 'ok') return;
    if (b !== null && b.id === 'payUnset') { p.unset = !p.unset; _refresh(); return; }
    // A heading of the list: the rows in that column's order, the other way on a second press.
    if (b !== null && b.dataset.sort !== undefined) {
      p.sort = nextSort(listColumns(p.data), p.sort ?? null, b.dataset.sort);
      _paint();
      byAttrFocus(b.dataset.sort);
      return;
    }
    if (b !== null && (b.id === 'payNew' || b.dataset.add !== undefined)) { _openNew(); return; }
    if (b !== null && b.dataset.go !== undefined) { document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: b.dataset.go } })); return; }
    if (b !== null && b.dataset.act === 'cancel-new') { _closeNew(); return; }
    if (b !== null && b.dataset.act !== undefined) {
      const id = b.dataset.id;
      const act = b.dataset.act;
      if (act === 'edit' || act === 'merge' || act === 'retire') _open(id, act);
      if (act === 'cancel') _open(id, null);
      if (act === 'merge-yes') _send(id, row => LedgerAPI.mergePayee(row.id, state.payees.into, row.updated_at));
      if (act === 'retire-yes') _send(id, row => LedgerAPI.retirePayee(row.id, row.updated_at));
      return;
    }
    const row = e.target.closest('.row.tap');
    if (row !== null) _open(row.dataset.open, null);
  });
  root.addEventListener('change', e => { if (e.target.id !== 'payQ') _capture(); });
  root.addEventListener('submit', e => {
    e.preventDefault();
    if (e.target.id !== 'payForm') return;
    if (state.payees.mode === 'new') { _create(); return; }
    _send(e.target.dataset.id, row => LedgerAPI.updatePayee(payeeBody(row, state.payees.draft)));
  });
  root.addEventListener('keydown', e => {
    if (e.key === 'Escape' && state.payees.mode === 'new') { e.preventDefault(); _closeNew(); return; }
    if (e.key === 'Escape' && state.payees.mode !== null) { e.preventDefault(); _open(state.payees.open, null); return; }
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (!e.target.classList.contains('row') || !e.target.classList.contains('tap')) return;
    e.preventDefault();
    _open(e.target.dataset.open, null);
  });
  root.addEventListener('input', e => {
    // Every keystroke is in the draft at once: whatever redraws the screen, or
    // locks the app, finds what was typed.
    if (e.target.id !== 'payQ') { _capture(); return; }
    state.payees.q = e.target.value;
    clearTimeout(_typing);
    _typing = setTimeout(_refresh, SEARCH_PAUSE_MS);
  });
}

// ── Loading ───────────────────────────────────────────────────────────────────

function _readable(data) {
  return data !== null && typeof data === 'object' && typeof data.count === 'number' && typeof data.summary === 'string'
    && Array.isArray(data.rows) && Array.isArray(data.cards) && data.cards.every(entry => Array.isArray(entry?.rows))
    && Array.isArray(data.types) && Array.isArray(data.channels) && Array.isArray(data.merge_targets)
    && data.filter !== null && typeof data.filter === 'object' && data.unset !== null && typeof data.unset === 'object'
    && data.rows.every(row => Array.isArray(row?.actions) && Array.isArray(row.flags) && row.form !== null && typeof row.form === 'object');
}

const _closed = { open: null, mode: null, draft: null, into: '', error: '' };

// Asks the server for the list with the filter as it stands. Returns false
// when a newer request has taken over.
// `quiet` is for a change of filter (asked while the user types): nothing
// covers the page, and the row that was open closes with the old list. A
// plain load keeps a row that is open, with what is typed in it, as long as
// the new list still has that payee. The form of a new payee belongs to no
// row: it stays open through both, with what is typed in it.
async function _ask(quiet = false) {
  const ticket = ++_ticket;
  clearTimeout(_typing);
  const response = await LedgerAPI.viewPayees(payeeFilter(state.payees), quiet);
  if (ticket !== _ticket) return false;
  const data = response.ok === true ? response.data : null;
  const now = state.payees;
  const readable = _readable(data);
  const gone = now.mode !== 'new' && (quiet || !readable || now.open === null || !data.rows.some(row => row !== null && typeof row === 'object' && row.id === now.open));
  state.payees = readable
    ? { ...now, ...(gone ? _closed : {}), status: 'ok', data, message: '' }
    : { ...now, status: 'failed', data: null, message: response.ok === true ? 'The server sent an answer the app could not read. Try again.' : response.message };
  return true;
}

async function _load() {
  state.payees = { ...state.payees, status: 'loading', data: null, message: '' };
  _repaint();
  if (await _ask()) _repaint();
}

// The filter changed: the list is asked for again while the controls stay as
// they are, so the search box keeps the keyboard.
async function _refresh() {
  if (!await _ask(true)) return;
  if (state.section !== 'payees' || _mount === null) return;
  if (state.payees.status === 'ok' && el('payList') !== null) _paint();
  else _repaint();
}

// The answer may arrive after the user has moved to another section.
function _repaint() {
  if (state.section === 'payees' && _mount !== null) draw('payees', renderPayees, _mount);
}
