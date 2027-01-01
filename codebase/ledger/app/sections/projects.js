import { menuShown, detailsShown, pressMenu, pressDetails, withDots, actionButtons } from '../core/row-menu.js';
import { state } from '../core/state.js';
import { draw, tieHints, focusNext, byAttr, labelOf } from '../core/paint.js';
import { LedgerAPI, LOST_ANSWERS } from '../core/api.js';
import { el, esc, maxLength } from '../core/utils.js';
import { newRequestId } from './add.js';
import { importButton } from './import-table.js';
import { renderProjectPage } from './project-page.js';
import { projectAdded } from './project-field.js';
import { pageHead, toolbar, card, chip, message, emptyState, button, icon, showMsg, disclosure, badges, listColumns, recordHead, recordCells, sortRecords, nextSort } from '../core/ui.js';
import { trailOf } from '../core/trail.js';

const SEARCH_PAUSE_MS = 350;   // typing stops this long before the server is asked
// Answers that mean the row on screen is out of date: the list is loaded again.
const GONE = ['stale_write', 'project_not_found', 'project_closed', 'project_not_closed', 'project_in_use'];
// What a row's question is about, and the change its answer sends.
const ASKED = { close: 'close_project', remove: 'remove_project' };

let _mount = null;
let _ticket = 0;
let _typing = null;
let _sending = false;

// What money can belong to besides its category (0.61): a home, a trip, a piece
// of work. The list in the server's columns; under an open row what names the
// project and what can be done with it; one form for a new project and for one
// being changed. Every word, figure and list is the server's (view_projects),
// and the search is sent to it: nothing is filtered or worked out here.
export function renderProjects(mount) {
  // One project in front (0.63): its page, in place of the list.
  if (state.projectPage.id !== '') { renderProjectPage(mount); return; }
  _mount = mount;
  // Opened to add one for another form (project-field.js); drawn as a list, no form waits for one any more.
  if (state.projects.wantNew === true && state.projects.status === 'ok') { state.projects.wantNew = false; _startNew(); }
  else if (state.projects.status === 'ok' && state.projects.mode !== 'new' && state.projects.wantNew !== true) state.projectFor = '';
  mount.innerHTML = `<div id="proRoot">${_page()}</div>`;
  if (state.projects.status === 'ok') _paint();
  _attachEvents();
  if (state.projects.status === 'idle') _load();
}

// ── Pure pieces (tested without a page) ───────────────────────────────────────

// What a save of the form sends: the fields on screen, and the updated_at the row had when it was drawn.
export const projectBody = (row, draft) => ({ id: row.id, expected_updated_at: row.updated_at, ...draft });

// The draft a new project starts from: the server's empty form, and an id of
// its own, sent with the save: saved twice (its first answer was lost) it is
// still one project.
export const newProjectDraft = (add, requestId) => ({ ...add.form, request_id: requestId });

// ── Markup ────────────────────────────────────────────────────────────────────

export { _page as projectsPage, _row as projectRow, _form as projectForm };

const _title = () => (typeof state.projects.data?.title === 'string' && state.projects.data.title !== '' ? state.projects.data.title : labelOf('projects') || 'Projects');
const _find = id => state.projects.data.rows.find(row => row.id === id);
// The row being changed, null for a new project, undefined while the list is in front.
const _editing = () => (state.projects.mode === 'new' ? null : state.projects.mode === 'edit' ? _find(state.projects.open) : undefined);

function _page() {
  const p = state.projects;
  if (p.status === 'failed') {
    return pageHead(_title()) + card('', message('err', p.message) + button('Try again', { id: 'proRetry', iconName: 'sync', variant: 'primary' }));
  }
  if (p.status !== 'ok') return pageHead(_title()) + card('', '<p class="mut" role="status">Loading projects…</p>');
  const d = p.data;
  const editing = _editing();
  if (editing !== undefined) {
    const words = editing === null ? d.add : d.edit;
    return pageHead(words.title, editing === null ? d.add.hint : '', '',
      trailOf('projects', editing === null ? [{ label: words.title }] : [{ label: editing.name, go: 'projects:open:' + editing.id }, { label: words.title }], _title()))
      + '<div id="proAdd"></div>';
  }
  const acts = button(d.add.label, { id: 'proNew', iconName: 'plus', variant: 'primary' }) + importButton(d.import_action);
  if (d.count === 0) return pageHead(_title(), '', acts) + card('', emptyState(d.empty_icon, d.empty_text, button(d.add.label, { iconName: 'plus', data: { add: 'project' } })));
  return pageHead(_title(), d.summary, acts)
    + toolbar(`<div class="search">${icon('search')}<input id="proQ" type="search" autocomplete="off" enterkeyhint="search" aria-label="${esc(d.search_label)}" placeholder="${esc(d.search_label)}" value="${esc(p.q)}"></div>`, '', { className: 'pay-filter' })
    + disclosure(d.how)
    + '<div id="proList"></div>';
}

// Draws everything but the search box, so typing is never interrupted.
function _paint() {
  const d = state.projects.data;
  const editing = _editing();
  if (el('proAdd') !== null && editing !== undefined) el('proAdd').innerHTML = tieHints(_form(editing));
  if (el('proList') === null) return;
  const columns = listColumns(d);
  const sort = state.projects.sort ?? null;
  el('proList').innerHTML = tieHints(`<div class="card${columns.length < 2 ? '' : ' rt rt-projects'}">${d.rows.length === 0 ? emptyState('search', d.empty_text) : recordHead(d, { sort }) + sortRecords(d.rows, sort).map(row => _row(row, columns)).join('')}</div>`);
}

function _row(row, columns) {
  const p = state.projects;
  const open = p.open === row.id, details = detailsShown(p, row.id), menu = menuShown(p, row.id), detailed = _facts(row) !== '';
  const flags = badges(row.flags);
  const amount = row.amount_text === '' ? '<div class="amt"></div>' : `<div class="amt">${esc(row.amount_text)}<small class="pay-all">${esc(row.small_text)}</small></div>`;
  const line = `<div class="row tap${open ? ' open' : ''}" data-open="${esc(row.id)}" role="button" tabindex="0" aria-expanded="${detailed ? details : menu}">`
    + chip(row.icon)
    + `<div class="body"><div class="t">${esc(row.name)}${flags === '' ? '' : ' ' + flags}</div><div class="m">${esc(row.line)}</div>${recordCells(row, columns)}</div>`
    + amount
    + `<span class="more">${icon('more')}</span></div>`;
  return (detailed ? withDots(line, row.name, row.id, menu) : line)
    + (details ? _facts(row) : '')
    + (!menu ? '' : `<div class="row-acts">${ASKED[p.mode] === undefined ? _actions(row) : _ask(row, p.mode)}</div>`);
}

// What names the project, and its notes.
const _facts = row => (row.facts.length === 0 ? '' : `<dl class="pro-facts">${row.facts.map(fact => `<div><dt>${esc(fact.label)}</dt><dd>${esc(fact.text)}</dd></div>`).join('')}</dl>`);

function _actions(row) {
  return _error() + (row.note === '' ? '' : `<span class="tx-ask">${esc(row.note)}</span>`)
    + actionButtons(row.actions, row.id);
}

// Closing or removing asks in the same line before anything is sent.
function _ask(row, mode) {
  return _error() + `<span class="tx-ask">${esc(row.ask[mode].text)}</span>`
    + button(row.ask[mode].yes, { iconName: 'check', variant: 'danger', data: { act: 'yes', id: row.id } })
    + button(state.projects.data.edit.keep_label, { iconName: 'x', data: { act: 'cancel', id: row.id } });
}

const _options = (list, value) => list.map(o => `<option value="${esc(o.value)}"${o.value === value ? ' selected' : ''}>${esc(o.label)}</option>`).join('');
const _error = () => (state.projects.error === '' ? '' : message('err', state.projects.error));

// `row` is the project being changed, or null for a new one: the same fields.
function _form(row) {
  const d = state.projects.data;
  const f = state.projects.draft;
  const l = d.labels;
  const words = row === null ? d.add : d.edit;
  const hint = key => (typeof d.hints[key] !== 'string' || d.hints[key] === '' ? '' : `<span class="hint">${esc(d.hints[key])}</span>`);
  const field = (id, key, control, wide = false) => `<div class="field${wide ? ' wide' : ''}"><label for="${id}">${esc(l[key])}</label>${control}${hint(key)}</div>`;
  const input = (id, key, more = '') => `<input id="${id}" data-field="${key}"${more} value="${esc(f[key] ?? '')}">`;
  const select = (id, key, list) => `<select id="${id}" data-field="${key}">${_options(list, f[key] ?? '')}</select>`;
  return `<form class="card form-card" id="proForm" novalidate autocomplete="off"${row === null ? '' : ` data-id="${esc(row.id)}"`}>${_error()}<div class="form">`
    + field('proName', 'name', input('proName', 'name', ` autocapitalize="words"${maxLength(d.limits, 'name')}`), true)
    + field('proType', 'type_key', select('proType', 'type_key', d.types), true)
    + field('proStarts', 'starts_on', input('proStarts', 'starts_on', ' type="date"'))
    + field('proEnds', 'ends_on', input('proEnds', 'ends_on', ' type="date"'))
    + field('proNotes', 'notes', input('proNotes', 'notes', maxLength(d.limits, 'notes')), true)
    + `<div class="field wide form-end"><div class="ctl"><button type="submit" class="primary" id="proSave">${icon('check')}${esc(words.save_label)}</button>${button(words.cancel_label, { iconName: 'x', data: { act: 'cancel-form' } })}</div></div>`
    + '</div></form>';
}

// ── Typed values ──────────────────────────────────────────────────────────────

// Copies what is in the form's fields into the state, so a redraw (a refused save) never loses what was typed.
function _capture() {
  const p = state.projects;
  if (p.draft !== null && el('proForm') !== null) el('proForm').querySelectorAll('[data-field]').forEach(input => { p.draft[input.dataset.field] = input.value.trim(); });
}

const _focus = (selector, id) => [...(el('proList')?.querySelectorAll(selector) ?? [])].find(node => (node.dataset.open ?? node.dataset.id) === id)?.focus({ preventScroll: true });
const _focusSort = key => [...el('proList').querySelectorAll('.rt-sort')].find(node => node.dataset.sort === key)?.focus({ preventScroll: true });

// A row, or its dots, was pressed: its details, or its menu.
function _press(id, press) {
  const s = state.projects;
  Object.assign(s, { mode: null, draft: null, error: '' });
  // Nothing to read about it: the row opens its menu.
  (_facts(_find(id)) === '' ? pressMenu : press)(s, id);
  _paint();
  _focus(press === pressMenu ? '.more-b' : '.row.tap', id);
}

// Opens a row on what can be done with it, or on one of those (`mode`); closes it when it is open on them already.
function _open(id, mode) {
  const p = state.projects;
  const row = _find(id);
  if (row === undefined) return;
  const wasForm = p.mode === 'edit';
  p.open = mode === null && p.open === id && p.mode === null ? null : id;
  p.mode = mode;
  p.error = '';
  p.draft = mode === 'edit' ? { ...row.form } : null;
  if (wasForm || mode === 'edit') _repaint();
  else _paint();
  if (mode === 'edit') el('proName')?.focus({ preventScroll: true });
  else if (mode !== null) _focus('button[data-act="cancel"]', id);
  else _focus('.row.tap', id);
}

// Opens the form of a new project; what was typed in one that was put away comes back.
function _startNew() {
  const p = state.projects;
  if (p.mode !== 'new') Object.assign(p, { open: null, mode: 'new', error: '', draft: p.kept ?? newProjectDraft(p.data.add, newRequestId()), kept: null });
}
function _openNew() {
  _startNew();
  _repaint();
  el('proName')?.focus({ preventScroll: true });
}

function _closeForm() {
  const p = state.projects;
  if (p.mode === 'edit') { _open(p.open, null); return; }
  Object.assign(p, _closed, { kept: null });
  const back = projectAdded(state, '');
  if (back !== '') { document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: back } })); return; }
  _repaint();
  el('proNew')?.focus({ preventScroll: true });
}

// ── Saving ────────────────────────────────────────────────────────────────────

// One change at a time. A success says what happened and loads everything
// again; a refusal shows where it was asked, which keeps what was typed.
async function _send(action, fields) {
  if (_sending) return;
  _sending = true;
  const response = await LedgerAPI.changeProject(action, fields);
  _sending = false;
  const p = state.projects;
  if (response.ok === true) {
    showMsg(response.data.message);
    // The keyboard goes to the row that was saved; to the button that adds one when there is no such row.
    focusNext(response.data.removed === true || action === 'create_project' ? '#proNew' : '.row.tap' + byAttr('data-open', response.data.id));
    p.kept = null;
    const back = action === 'create_project' ? projectAdded(state, response.data.id) : '';
    if (back !== '') { Object.assign(p, _closed); focusNext('[data-project],[data-field="project_id"]'); }
    document.dispatchEvent(new CustomEvent('lg:reload', { detail: back === '' ? {} : { keepForms: true, section: back } }));
    return;
  }
  // Changed or removed somewhere else: show what is there now.
  if (GONE.includes(response.error)) { showMsg(response.message, 'warn'); document.dispatchEvent(new CustomEvent('lg:reload')); return; }
  p.error = response.message;
  // The answer was lost, so nobody knows whether it was saved: the form stays
  // with what was typed, and the list is asked for again.
  if (LOST_ANSWERS.includes(response.error)) { document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } })); return; }
  if (state.section !== 'projects') return;
  if (el('proList') !== null) _paint();
  else _repaint();
}

const _change = (action, row) => _send(action, { id: row.id, expected_updated_at: row.updated_at });

// ── Events ────────────────────────────────────────────────────────────────────

function _pressed(b) {
  const p = state.projects;
  // A heading of the list: the rows in that column's order, the other way on a second press.
  if (b.dataset.sort !== undefined) {
    p.sort = nextSort(listColumns(p.data), p.sort ?? null, b.dataset.sort);
    _paint();
    _focusSort(b.dataset.sort);
    return;
  }
  if (b.dataset.menu !== undefined) { _press(b.dataset.menu, pressMenu); return; }
  if (b.id === 'proNew' || b.dataset.add !== undefined) { _openNew(); return; }
  if (b.dataset.go !== undefined) { document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: b.dataset.go } })); return; }
  const act = b.dataset.act;
  if (act === 'cancel-form') { _closeForm(); return; }
  const row = act === undefined ? undefined : _find(b.dataset.id);
  if (row === undefined) return;
  if (act === 'page') { document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'projects:see:' + row.id } })); return; }
  if (act === 'edit' || ASKED[act] !== undefined) _open(row.id, act);
  if (act === 'cancel') _open(row.id, null);
  if (act === 'yes') _change(ASKED[p.mode], row);
  if (act === 'reopen') _change('reopen_project', row);
}

function _attachEvents() {
  const root = el('proRoot');
  // The page of a project still stands here, dimmed, while the list loads (core/paint.js).
  if (root === null) return;
  root.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b !== null && b.id === 'proRetry') { _load(); return; }
    if (state.projects.status !== 'ok') return;
    // (A link in a row's menu is main.js's.)
    if (b !== null && b.dataset.jump !== undefined) return;
    if (b !== null) { _pressed(b); return; }
    const row = e.target.closest('.row.tap');
    if (row !== null) _press(row.dataset.open, pressDetails);
  });
  root.addEventListener('submit', e => {
    e.preventDefault();
    const p = state.projects;
    if (e.target.id !== 'proForm' || p.draft === null) return;
    _capture();
    const row = _editing();
    if (row === null) _send('create_project', { ...p.draft });
    else if (row !== undefined) _send('update_project', projectBody(row, p.draft));
  });
  root.addEventListener('keydown', e => {
    if (e.key === 'Escape' && _editing() !== undefined) { e.preventDefault(); _closeForm(); return; }
    if (e.key === 'Escape' && state.projects.mode !== null) { e.preventDefault(); _open(state.projects.open, null); return; }
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (!e.target.classList.contains('row') || !e.target.classList.contains('tap')) return;
    e.preventDefault();
    _press(e.target.dataset.open, pressDetails);
  });
  root.addEventListener('input', e => {
    // Every keystroke is in the draft at once: whatever redraws the screen, or locks the app, finds what was typed.
    if (e.target.id !== 'proQ') { _capture(); return; }
    state.projects.q = e.target.value;
    clearTimeout(_typing);
    _typing = setTimeout(_refresh, SEARCH_PAUSE_MS);
  });
  root.addEventListener('change', e => { if (e.target.id !== 'proQ') _capture(); });
}

// ── Loading ───────────────────────────────────────────────────────────────────

const _closed = { open: null, mode: null, draft: null, error: '' };
const _object = value => value !== null && typeof value === 'object';

function _readable(data) {
  return _object(data) && typeof data.count === 'number' && typeof data.summary === 'string' && Array.isArray(data.types)
    && [data.labels, data.hints, data.edit, data.add].every(_object) && _object(data.add.form) && Array.isArray(data.rows)
    && data.rows.every(row => _object(row) && Array.isArray(row.actions) && Array.isArray(row.facts) && Array.isArray(row.flags) && _object(row.form) && _object(row.ask));
}

// Asks the server for the list with the search as it stands. Returns false
// when a newer request has taken over. `quiet` is for a change of the search:
// nothing covers the page. A row that is open stays open, with what is typed
// in it, as long as the new list still has it.
async function _load(quiet = false) {
  const ticket = ++_ticket;
  clearTimeout(_typing);
  if (!quiet) { state.projects = { ...state.projects, status: 'loading', data: null, message: '' }; _repaint(); }
  const q = state.projects.q.trim();
  const response = await LedgerAPI.viewProjects(q === '' ? {} : { q }, quiet);
  if (ticket !== _ticket) return;
  const data = response.ok === true ? response.data : null;
  const now = state.projects;
  const readable = _readable(data);
  const gone = now.mode !== 'new' && (!readable || !data.rows.some(row => row.id === now.open));
  state.projects = readable
    ? { ...now, ...(gone ? _closed : {}), status: 'ok', data, message: '' }
    : { ...now, status: 'failed', data: null, message: response.ok === true ? 'The server sent an answer the app could not read. Try again.' : response.message };
  if (quiet && state.section === 'projects' && state.projects.status === 'ok' && el('proList') !== null) _paint();
  else _repaint();
}

// The search changed: the list is asked for again while the box keeps the keyboard.
const _refresh = () => _load(true);

// The answer may arrive after the user has moved to another section.
function _repaint() {
  if (state.section === 'projects' && _mount !== null) draw('projects', renderProjects, _mount);
}
