import { menuShown, detailsShown, pressMenu, pressDetails, withDots, actionButtons } from '../core/row-menu.js';
import { state } from '../core/state.js';
import { draw, tieHints, focusNext, byAttr, labelOf } from '../core/paint.js';
import { LedgerAPI, LOST_ANSWERS } from '../core/api.js';
import { el, esc, maxLength } from '../core/utils.js';
import { newRequestId } from './add.js';
import { pageHead, toolbar, card, chip, message, warning, emptyState, button, icon, showMsg, statStrip, infoButton, rowFacts, badges, listColumns, recordHead, recordCells, sortRecords, nextSort } from '../core/ui.js';
import { importButton } from './import-table.js';
import { trailOf } from '../core/trail.js';

const SEARCH_PAUSE_MS = 350;   // typing stops this long before the server is asked
// Answers that mean the row on screen is out of date: the list is loaded again.
const GONE = ['stale_write', 'beneficiary_invalid'];

let _mount = null;
let _ticket = 0;
let _typing = null;
let _sending = false;

// Who spending can be for (0.54: a screen of its own; it was a card of
// Settings), as the server sends them: the strip of figures, the list in the
// server's columns, and under an open row what can be done with it and the
// latest spending for that person. The search is sent to the server; nothing
// is filtered, added up or worded here. The server's `add` puts a button in
// the head that opens the form, empty; Edit opens the same form on a row.
export function renderBeneficiaries(mount) {
  _mount = mount;
  mount.innerHTML = `<div id="benRoot">${_page()}</div>`;
  if (state.beneficiaries.status === 'ok') _paint();
  _attachEvents();
  if (state.beneficiaries.status === 'idle') _load();
}

// ── Pure pieces (tested without a page) ───────────────────────────────────────

// What the list is narrowed by, as view_beneficiaries takes it.
export function beneficiaryFilter(b) {
  return { q: (b.q ?? '').trim() };
}

// What a save of the edit form sends: the fields on screen, and the
// updated_at the row had when it was drawn. You are always "self": that
// relationship is not a field, so it is not sent.
export function beneficiaryBody(row, draft) {
  const fields = { ...draft };
  if (row.is_self === true) delete fields.relationship_key;
  return { beneficiary_key: row.beneficiary_key, expected_updated_at: row.updated_at, ...fields };
}

// What the server's `add` must hold for the button and its form to be drawn.
export function canAdd(data) {
  const add = data?.add;
  return add !== null && typeof add === 'object' && ['label', 'title', 'hint', 'save_label', 'cancel_label'].every(key => typeof add[key] === 'string')
    && add.label !== '' && add.form !== null && typeof add.form === 'object';
}

// The draft a new beneficiary starts from: the server's empty form, and an id
// of its own, sent with the save: saved twice (its first answer was lost) it
// is still one person.
export function newBeneficiaryDraft(add, requestId) {
  return { ...add.form, request_id: requestId };
}

// ── Markup ────────────────────────────────────────────────────────────────────

export { _page as beneficiariesPage, _page as newBeneficiaryCard, _row as beneficiaryRow };

const _title = () => (typeof state.beneficiaries.data?.title === 'string' && state.beneficiaries.data.title !== '' ? state.beneficiaries.data.title : labelOf('beneficiaries') || 'Beneficiaries');

function _page() {
  const b = state.beneficiaries;
  if (b.status === 'failed') {
    return pageHead(_title()) + card('', message('err', b.message) + button('Try again', { id: 'benRetry', iconName: 'sync', variant: 'primary' }));
  }
  if (b.status !== 'ok') return pageHead(_title()) + card('', '<p class="mut" role="status">Loading beneficiaries…</p>');
  const d = b.data;
  // The form of a beneficiary (0.55), new or being changed, is a place below Beneficiaries, with the width of the body.
  const editing = b.mode === 'edit' ? _find(b.open) : undefined;
  if ((b.mode === 'new' && canAdd(d)) || editing !== undefined) {
    const words = editing === undefined ? d.add : d.edit;
    const title = typeof words.title === 'string' && words.title !== '' ? words.title : words.save_label;
    return pageHead(title, editing === undefined && typeof words.hint === 'string' ? words.hint : '', '',
      trailOf('beneficiaries', editing === undefined ? [{ label: title }] : [{ label: editing.name, go: 'beneficiaries:open:' + editing.beneficiary_key }, { label: title }], _title()))
      + '<div id="benAdd"></div>';
  }
  const acts = (canAdd(d) ? button(d.add.label, { id: 'benNew', iconName: 'plus', variant: 'primary' }) : '') + importButton(d.import_action);
  const top = '<div id="benAdd"></div>';
  if (d.count === 0) return pageHead(_title(), '', acts) + top + card('', emptyState(d.empty_icon ?? 'users', d.empty_text, canAdd(d) ? button(d.add.label, { iconName: 'plus', data: { add: 'beneficiary' } }) : ''));
  return pageHead(_title(), ' ', acts, [], { howSlot: 'benHow' })
    + top
    + '<div id="benTop"></div>'
    + toolbar(`<div class="search">${icon('search')}<input id="benQ" type="search" autocomplete="off" enterkeyhint="search" aria-label="${esc(d.search_label)}" placeholder="${esc(d.search_label)}" value="${esc(b.q)}"></div>`, '', { className: 'pay-filter' })
    + '<div id="benList"></div>';
}

// Draws everything but the search box, so typing is never interrupted.
function _paint() {
  const b = state.beneficiaries;
  const d = b.data;
  // The form of a new beneficiary, or of the one being changed: the whole screen while it is open.
  const editing = b.mode === 'edit' ? _find(b.open) : undefined;
  if (el('benAdd') !== null) el('benAdd').innerHTML = (b.mode === 'new' && canAdd(d)) || editing !== undefined ? tieHints(_edit(editing ?? null)) : '';
  if (el('benList') === null) return;
  el('benRoot').querySelector('.ph .sub').textContent = d.summary;
  el('benTop').innerHTML = statStrip(d.figures) + (d.note === '' || typeof d.note !== 'string' ? '' : warning(d.note, d.note_link ?? null));
  el('benHow').innerHTML = infoButton(d.how);
  const columns = listColumns(d);
  const sort = b.sort ?? null;
  const rows = sortRecords(d.rows, sort);
  el('benList').innerHTML = tieHints(`<div class="card${columns.length < 2 ? '' : ' rt rt-beneficiaries'}">${d.rows.length === 0 ? emptyState('search', d.empty_text) : recordHead(d, { sort }) + rows.map(row => _row(row, columns)).join('')}</div>`);
}

// One beneficiary: tile, name and line, the cells of a wide window, the
// total, and the three dots that say the row opens on what can be done.
function _row(row, columns) {
  const b = state.beneficiaries;
  const open = b.open === row.beneficiary_key, details = detailsShown(b, row.beneficiary_key), menu = menuShown(b, row.beneficiary_key);
  const flags = badges(row.flags);
  const amount = row.amount_text === '' && row.small_text === '' ? '<div class="amt"></div>'
    : `<div class="amt">${esc(row.amount_text)}${row.small_text === '' ? '' : `<small class="pay-all">${esc(row.small_text)}</small>`}</div>`;
  return withDots(`<div class="row tap${open ? ' open' : ''}" data-open="${esc(row.beneficiary_key)}" role="button" tabindex="0" aria-expanded="${details}">`
    + chip(row.icon)
    + `<div class="body"><div class="t">${esc(row.name)}${flags === '' ? '' : ' ' + flags}</div><div class="m">${esc(row.short ?? row.line)}</div>${recordCells(row, columns)}</div>`
    + amount
    + `<span class="more">${icon('more')}</span></div>`, row.name, row.beneficiary_key, menu)
    + (details ? rowFacts(row.facts) + _recent(row) : '')
    + (!menu ? '' : `<div class="row-acts">${b.mode === 'retire' ? _retire(row) : _actions(row)}</div>`);
}

function _actions(row) {
  return (row.note === '' ? '' : `<span class="tx-ask">${esc(row.note)}</span>`)
    + actionButtons(row.actions, row.beneficiary_key);
}

// The latest spending for the person, and the way to all of it in Transactions.
function _recent(row) {
  const r = row.recent;
  if (r === null || typeof r !== 'object' || !Array.isArray(r.rows)) return '';
  const list = r.rows.length === 0 ? `<p class="mut">${esc(r.empty_text)}</p>`
    : `<div class="scroll"><table class="ben-tx" aria-label="${esc(r.title)}"><tbody>${r.rows.map(one => `<tr><td class="mut">${esc(one.day_text)}</td><td>${esc(one.what)}</td><td class="mut">${esc(one.category)}</td><td class="n">${esc(one.amount_text)}</td></tr>`).join('')}</tbody></table></div>`;
  const link = r.link === null || typeof r.link !== 'object' ? '' : button(r.link.label, { iconName: r.link.icon, data: { go: r.link.section } });
  return `<div class="ben-recent"><h2 class="set-sub">${esc(r.title)}</h2>${list}`
    + (r.more_text === '' && link === '' ? '' : `<div class="ctl">${link}${r.more_text === '' ? '' : `<span class="mut">${esc(r.more_text)}</span>`}</div>`) + '</div>';
}

const _options = (list, value) => list.map(o => `<option value="${esc(o.value)}"${o.value === value ? ' selected' : ''}>${esc(o.label)}</option>`).join('');
const _error = () => (state.beneficiaries.error === '' ? '' : message('err', state.beneficiaries.error));

// Name, relationship, dependent, household, birth year, notes: the server's labels,
// lists and hints. With no row it is the form of a new beneficiary.
function _edit(row) {
  const fresh = row === null;
  const d = state.beneficiaries.data;
  const f = state.beneficiaries.draft;
  const l = d.labels ?? {};
  const pick = (id, field, list, hint) => `<div class="field"><label for="${id}">${esc(l[field] ?? '')}</label><select id="${id}" data-field="${field}">${_options(list, f[field] ?? '')}</select>${hint === undefined || hint === '' ? '' : `<span class="hint">${esc(hint)}</span>`}</div>`;
  return `<form class="card form-card ben-form" id="benForm" novalidate autocomplete="off"${fresh ? '' : ` data-id="${esc(row.beneficiary_key)}"`}>${_error()}<div class="form">`
    + `<div class="field"><label for="benName">${esc(l.beneficiary_value ?? '')}</label><input id="benName" data-field="beneficiary_value" autocapitalize="words"${maxLength(d.limits, 'name')} value="${esc(f.beneficiary_value ?? '')}"></div>`
    + (!fresh && row.is_self === true
      ? `<div class="field"><span class="eyebrow">${esc(l.relationship_key ?? '')}</span><p class="ben-fixed">${esc(row.relationship_text)}</p></div>`
      : pick('benRelationship', 'relationship_key', d.relationships, ''))
    + pick('benDependent', 'is_dependent', d.yes_no, d.hints.is_dependent)
    + pick('benHousehold', 'is_household', d.yes_no, d.hints.is_household)
    + `<div class="field"><label for="benBirth">${esc(l.birth_year ?? '')}</label><input id="benBirth" data-field="birth_year" inputmode="numeric" maxlength="4" placeholder="${esc(d.not_set)}" value="${esc(f.birth_year ?? '')}"><span class="hint">${esc(d.hints.birth_year)}</span></div>`
    + `<div class="field wide"><label for="benNotes">${esc(l.notes ?? '')}</label><input id="benNotes" data-field="notes"${maxLength(d.limits, 'notes')} value="${esc(f.notes ?? '')}"></div>`
    + `<div class="field wide"><div class="ctl">${fresh
      ? `<button type="submit" class="primary" id="benSave">${icon('check')}${esc(d.add.save_label)}</button>${button(d.add.cancel_label, { iconName: 'x', data: { act: 'cancel-new' } })}`
      : `<button type="submit" class="primary" id="benSave">${icon('check')}${esc(d.edit.save_label)}</button>${button(d.edit.cancel_label, { iconName: 'x', data: { act: 'cancel', id: row.beneficiary_key } })}`}</div></div>`
    + '</div></form>';
}

// Retiring (or removing) asks in the same line before anything is sent.
function _retire(row) {
  return _error() + `<span class="tx-ask">${esc(row.retire.ask)}</span>`
    + button(row.retire.yes, { iconName: 'check', variant: 'danger', data: { act: 'retire-yes', id: row.beneficiary_key } })
    + button(state.beneficiaries.data.edit.keep_label, { iconName: 'x', data: { act: 'cancel', id: row.beneficiary_key } });
}

const _find = key => state.beneficiaries.data.rows.find(row => row.beneficiary_key === key);
// The heading that was pressed keeps the keyboard after the list is drawn again.
const _focusSort = key => [...el('benList').querySelectorAll('.rt-sort')].find(node => node.dataset.sort === key)?.focus({ preventScroll: true });

// ── Typed values ──────────────────────────────────────────────────────────────

// Copies what is in the form's fields into the state, so a redraw (a refused
// save) never loses what was typed.
function _capture() {
  const b = state.beneficiaries;
  if ((b.mode === 'edit' || b.mode === 'new') && b.draft !== null && el('benForm') !== null) el('benForm').querySelectorAll('[data-field]').forEach(input => { b.draft[input.dataset.field] = input.value.trim(); });
}

function _focus(selector, key) {
  const target = [...el('benList').querySelectorAll(selector)].find(node => (node.dataset.open ?? node.dataset.id) === key);
  if (target !== undefined) target.focus({ preventScroll: true });
}

// A row, or its dots, was pressed: its details, or its menu.
function _press(id, press) {
  const s = state.beneficiaries;
  Object.assign(s, { mode: null, draft: null, error: '' });
  press(s, id);
  _paint();
  _focus(press === pressMenu ? 'button[data-menu]' : '.row.tap', id);
}

// Opens a row on what can be done with it, or on one of those (`mode`);
// closes it when it is open on them already.
function _open(key, mode) {
  const b = state.beneficiaries;
  const row = _find(key);
  if (row === undefined) return;
  // What was typed in the form of a new beneficiary is kept, and comes back when its button is pressed again.
  const wasNew = b.mode === 'new';
  const wasForm = wasNew || b.mode === 'edit';
  if (wasNew) { _capture(); b.kept = b.draft; }
  b.open = mode === null && b.open === key && b.mode === null ? null : key;
  b.mode = mode;
  b.error = '';
  b.draft = mode === 'edit' ? { ...row.form } : null;
  if (wasForm || mode === 'edit') _repaint();
  else _paint();
  if (mode === 'edit') el('benName')?.focus({ preventScroll: true });
  else if (mode === 'retire') _focus('button[data-act="cancel"]', key);
  else _focus('.row.tap', key);
}

// Opens the new beneficiary's form, empty; a row that was open closes.
function _openNew() {
  const b = state.beneficiaries;
  if (!canAdd(b.data)) return;
  if (b.mode !== 'new') {
    b.open = null;
    b.mode = 'new';
    b.error = '';
    b.draft = b.kept ?? newBeneficiaryDraft(b.data.add, newRequestId());
    b.kept = null;
    _repaint();
  }
  const name = el('benName');
  if (name === null) return;
  name.scrollIntoView?.({ block: 'center' });
  name.focus({ preventScroll: true });
}

function _closeNew() {
  Object.assign(state.beneficiaries, _closed, { kept: null });
  _repaint();
  if (el('benNew') !== null) el('benNew').focus({ preventScroll: true });
}

// ── Saving ────────────────────────────────────────────────────────────────────

// One change at a time. A success says what happened and loads everything
// again; a refusal shows in the row, which keeps what was typed.
async function _send(key, call) {
  const row = _find(key);
  if (row === undefined || _sending) return;
  _capture();
  _sending = true;
  const response = await call(row);
  _sending = false;
  if (response.ok === true) {
    showMsg(response.data.message);
    // The keyboard goes to the row that was saved; to the button that adds one when the row is gone.
    focusNext(response.data.removed === true ? '#benNew' : '.row.tap' + byAttr('data-open', key));
    document.dispatchEvent(new CustomEvent('lg:reload'));
    return;
  }
  // Changed or removed somewhere else: show what is there now.
  if (GONE.includes(response.error)) { showMsg(response.message, 'warn'); document.dispatchEvent(new CustomEvent('lg:reload')); return; }
  state.beneficiaries.error = response.message;
  // The answer was lost, so nobody knows whether it was saved: the row stays
  // open with what was typed, and the list is asked for again.
  if (LOST_ANSWERS.includes(response.error)) { document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } })); return; }
  if (state.section !== 'beneficiaries') return;
  if (el('benList') !== null) _paint();
  else _repaint();
}

// A new beneficiary. A refusal shows in the form, which keeps what was typed.
async function _create() {
  const b = state.beneficiaries;
  if (_sending || b.mode !== 'new' || b.draft === null) return;
  _capture();
  _sending = true;
  const { beneficiary_value: name, request_id: requestId, ...more } = b.draft;
  const response = await LedgerAPI.createBeneficiary(name, requestId, more);
  _sending = false;
  if (response.ok === true) {
    showMsg(response.data.message);
    focusNext('#benNew');
    document.dispatchEvent(new CustomEvent('lg:reload'));
    return;
  }
  state.beneficiaries.error = response.message;
  // The answer was lost: the form stays open with what was typed. Saving again
  // sends the same id, and the server answers that it is already saved.
  if (LOST_ANSWERS.includes(response.error)) { document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } })); return; }
  if (state.section !== 'beneficiaries') return;
  _repaint();
  if (el('benName') !== null) el('benName').focus({ preventScroll: true });
}

// ── Events ────────────────────────────────────────────────────────────────────

function _attachEvents() {
  const root = el('benRoot');
  root.addEventListener('click', e => {
    const s = state.beneficiaries;
    const b = e.target.closest('button');
    if (b !== null && b.id === 'benRetry') { _load(); return; }
    if (s.status !== 'ok') return;
    // A heading of the list: the rows in that column's order, the other way on a second press.
    if (b !== null && b.dataset.sort !== undefined) {
      s.sort = nextSort(listColumns(s.data), s.sort ?? null, b.dataset.sort);
      _paint();
      _focusSort(b.dataset.sort);
      return;
    }
    if (b !== null && b.dataset.menu !== undefined) { _press(b.dataset.menu, pressMenu); return; }
    if (b !== null && (b.id === 'benNew' || b.dataset.add !== undefined)) { _openNew(); return; }
    if (b !== null && b.dataset.go !== undefined) { document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: b.dataset.go } })); return; }
    // A warning's way to the screen that deals with it is main.js's (data-jump).
    if (b !== null && b.dataset.jump !== undefined) return;
    if (b !== null && b.dataset.act === 'cancel-new') { _closeNew(); return; }
    if (b !== null && b.dataset.act !== undefined) {
      const key = b.dataset.id;
      const act = b.dataset.act;
      if (act === 'edit' || act === 'retire') _open(key, act);
      if (act === 'cancel') _open(key, null);
      if (act === 'retire-yes') _send(key, row => LedgerAPI.retireBeneficiary(row.beneficiary_key, row.updated_at));
      if (act === 'restore') _send(key, row => LedgerAPI.updateBeneficiary({ beneficiary_key: row.beneficiary_key, expected_updated_at: row.updated_at, restore: 'true' }));
      return;
    }
    if (b !== null) return;
    const row = e.target.closest('.row.tap');
    if (row !== null) _press(row.dataset.open, pressDetails);
  });
  root.addEventListener('change', e => { if (e.target.id !== 'benQ') _capture(); });
  root.addEventListener('submit', e => {
    e.preventDefault();
    if (e.target.id !== 'benForm') return;
    if (state.beneficiaries.mode === 'new') { _create(); return; }
    _send(e.target.dataset.id, row => LedgerAPI.updateBeneficiary(beneficiaryBody(row, state.beneficiaries.draft)));
  });
  root.addEventListener('keydown', e => {
    if (e.key === 'Escape' && state.beneficiaries.mode === 'new') { e.preventDefault(); _closeNew(); return; }
    if (e.key === 'Escape' && state.beneficiaries.mode !== null) { e.preventDefault(); _open(state.beneficiaries.open, null); return; }
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (!e.target.classList.contains('row') || !e.target.classList.contains('tap')) return;
    e.preventDefault();
    _press(e.target.dataset.open, pressDetails);
  });
  root.addEventListener('input', e => {
    // Every keystroke is in the draft at once: whatever redraws the screen, or locks the app, finds what was typed.
    if (e.target.id !== 'benQ') { _capture(); return; }
    state.beneficiaries.q = e.target.value;
    clearTimeout(_typing);
    _typing = setTimeout(_refresh, SEARCH_PAUSE_MS);
  });
}

// ── Loading ───────────────────────────────────────────────────────────────────

function _readable(data) {
  return data !== null && typeof data === 'object' && typeof data.count === 'number' && typeof data.summary === 'string'
    && Array.isArray(data.rows) && Array.isArray(data.relationships) && Array.isArray(data.yes_no)
    && data.hints !== null && typeof data.hints === 'object' && data.edit !== null && typeof data.edit === 'object'
    && data.rows.every(row => Array.isArray(row?.actions) && Array.isArray(row.flags) && row.form !== null && typeof row.form === 'object');
}

const _closed = { open: null, mode: null, draft: null, error: '' };

// Asks the server for the list with the search as it stands. Returns false
// when a newer request has taken over. `quiet` is for a change of the search
// (asked while the user types): nothing covers the page, and the row that was
// open closes with the old list. A plain load keeps a row that is open, with
// what is typed in it, as long as the new list still has that person.
async function _ask(quiet = false) {
  const ticket = ++_ticket;
  clearTimeout(_typing);
  const response = await LedgerAPI.viewBeneficiaries(beneficiaryFilter(state.beneficiaries), quiet);
  if (ticket !== _ticket) return false;
  const data = response.ok === true ? response.data : null;
  const now = state.beneficiaries;
  const readable = _readable(data);
  const gone = now.mode !== 'new' && (quiet || !readable || now.open === null || !data.rows.some(row => row !== null && typeof row === 'object' && row.beneficiary_key === now.open));
  state.beneficiaries = readable
    ? { ...now, ...(gone ? _closed : {}), status: 'ok', data, message: '' }
    : { ...now, status: 'failed', data: null, message: response.ok === true ? 'The server sent an answer the app could not read. Try again.' : response.message };
  return true;
}

async function _load() {
  state.beneficiaries = { ...state.beneficiaries, status: 'loading', data: null, message: '' };
  _repaint();
  if (await _ask()) _repaint();
}

// The search changed: the list is asked for again while the box keeps the keyboard.
async function _refresh() {
  if (!await _ask(true)) return;
  if (state.section !== 'beneficiaries' || _mount === null) return;
  if (state.beneficiaries.status === 'ok' && el('benList') !== null) _paint();
  else _repaint();
}

// The answer may arrive after the user has moved to another section.
function _repaint() {
  if (state.section === 'beneficiaries' && _mount !== null) draw('beneficiaries', renderBeneficiaries, _mount);
}
