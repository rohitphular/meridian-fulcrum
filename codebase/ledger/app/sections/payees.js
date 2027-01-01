import { menuShown, detailsShown, pressMenu, pressDetails, withDots, actionButtons } from '../core/row-menu.js';
import { state } from '../core/state.js';
import { draw, tieHints, focusNext, byAttr } from '../core/paint.js';
import { LedgerAPI, LOST_ANSWERS } from '../core/api.js';
import { el, esc } from '../core/utils.js';
import { newRequestId } from './add.js';
import { importButton } from './import-table.js';
import { pageHead, toolbar, picker, card, chip, message, emptyState, button, icon, showMsg, infoButton, badges, listColumns, recordHead, recordCells, sortRecords, nextSort, groupHead, rowFacts } from '../core/ui.js';
import { trailOf } from '../core/trail.js';
import { payeeForm, formWords } from './payees-form.js';
import { viewOf, isFirstView, breakdownHtml, drawBreakdown } from './payees-views.js';
import { insightTable, nextSort as nextTableSort } from './insights-table.js';

const SEARCH_PAUSE_MS = 350;   // typing stops this long before the server is asked
// Answers that mean the row on screen is out of date: the list is loaded again.
const GONE = ['stale_write', 'payee_not_found'];

let _mount = null;
let _ticket = 0;
let _typing = null;
let _sending = false;
// The view that narrows the list to payees with no type: the server filters (`unset_only`).
const UNSET_VIEW = 'unset';

// Who was paid and who paid, as the server sends them. The screen shows ONE
// thing at a time (0.55), chosen from the server's "Show" list: the payees,
// most spent first; the ones with no type; or spending added up by type, by
// place or by channel (payees-views.js). The search and the "no
// type" view are sent to the server; nothing is filtered or added up here.
// Tapping a row shows the rest of what is known of it and its actions: edit,
// merge into another payee, retire. A new payee, and one being changed, is a
// form of its own with the width of the body (payees-form.js).
export function renderPayees(mount) {
  _mount = mount;
  const p = state.payees;
  // 'payees:new' from another screen: the form opens once the lists it needs are here.
  if (p.wantNew === true && p.status === 'ok') { p.wantNew = false; if (canAdd(p.data) && p.mode !== 'new') Object.assign(p, { open: null, mode: 'new', error: '', into: '', draft: p.kept ?? newPayeeDraft(p.data.add, newRequestId()), kept: null }); }
  mount.innerHTML = `<div id="payRoot">${_page()}</div>`;
  if (p.status === 'ok') _paint();
  _attachEvents();
  if (p.status === 'idle') _load();
}

// ── Pure pieces (tested without a page) ───────────────────────────────────────

// What the list is narrowed by, as view_payees takes it.
export function payeeFilter(p) {
  return { q: p.q.trim(), unset_only: p.unset || p.view === UNSET_VIEW ? 'true' : '' };
}

// What a save of the edit form sends: the fields on screen, and the
// updated_at the row had when it was drawn.
export function payeeBody(row, draft) {
  return { id: row.id, expected_updated_at: row.updated_at, name: draft.name, payee_type_key: draft.payee_type_key, channel: draft.channel, area: draft.area, beneficiary_key: draft.beneficiary_key, linked_account_id: draft.linked_account_id, ...(draft.project_id === undefined ? {} : { project_id: draft.project_id }) };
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

// The page and the form of a payee as they are drawn from the state, for the tests.
export { _page as payeesPage, _formPage as newPayeeCard };

const _title = d => (typeof d?.title === 'string' && d.title !== '' ? d.title : 'Payees');
const _shown = () => viewOf(state.payees.data, state.payees.view ?? '');
const _find = id => state.payees.data.rows.find(row => row.id === id);

// The form of a new payee, or of the one being changed: a screen below Payees, with its trail.
function _formPage() {
  const p = state.payees, d = p.data;
  const row = p.mode === 'edit' ? _find(p.open) ?? null : null;
  const words = formWords(d, row === null);
  const under = row === null ? [{ label: words.title }] : [{ label: row.name, go: 'payees:open:' + row.id }, { label: words.title }];
  return pageHead(words.title, typeof words.hint === 'string' ? words.hint : '', '', trailOf('payees', under, _title(d))) + '<div id="payAdd"></div>';
}

function _page() {
  const p = state.payees;
  if (p.status === 'failed') {
    return pageHead('Payees') + card('', message('err', p.message) + button('Try again', { id: 'payRetry', iconName: 'sync', variant: 'primary' }));
  }
  if (p.status !== 'ok') return pageHead('Payees') + card('', '<p class="mut" role="status">Loading payees…</p>');
  const d = p.data;
  if ((p.mode === 'new' && canAdd(d)) || (p.mode === 'edit' && _find(p.open) !== undefined)) return _formPage();
  // The title with the server's two buttons beside it (0.41).
  const acts = canAdd(d) ? button(d.add.label, { id: 'payNew', iconName: 'plus', variant: 'primary' }) + importButton(d.import_action) : '';
  if (d.count === 0) return pageHead(_title(d), '', acts) + '<div id="payAdd"></div>' + card('', emptyState('store', d.empty_text, canAdd(d) ? button(d.add.label, { iconName: 'plus', data: { add: 'payee' } }) : ''));
  // What is shown, one thing at a time (0.55): any view but the first is a place below Payees.
  const view = _shown();
  const first = isFirstView(d, view);
  const show = view === null || !Array.isArray(d.show?.options) ? '' : picker('payShow', d.show.label, d.show.options, view.key);
  const search = view !== null && view.kind !== 'list' ? ''
    : `<div class="search">${icon('search')}<input id="payQ" type="search" autocomplete="off" enterkeyhint="search" aria-label="${esc(d.search_label)}" placeholder="${esc(d.search_label)}" value="${esc(p.q)}"></div>`;
  return pageHead(first ? _title(d) : view.label, ' ', acts, first ? [] : trailOf('payees', [{ label: view.label }], _title(d)), { howSlot: 'payHow' })
    + '<div id="payAdd"></div>'
    + toolbar(show + search, '', { className: 'pay-filter' })
    + '<div id="payNotes"></div>'
    + '<div id="payList"></div>';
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

// Draws everything but the search box, so typing is never interrupted.
function _paint() {
  const d = state.payees.data;
  // The form of a new payee, or of the one being changed: the whole screen while it is open.
  const editing = state.payees.mode === 'edit' ? _find(state.payees.open) : undefined;
  if (el('payAdd') !== null) el('payAdd').innerHTML = (state.payees.mode === 'new' && canAdd(d)) || editing !== undefined ? tieHints(payeeForm(editing ?? null)) : '';
  if (el('payList') === null) return;
  const view = _shown();
  el('payRoot').querySelector('.ph .sub').textContent = d.summary;
  el('payHow').innerHTML = infoButton(d.how);
  el('payNotes').innerHTML = (d.note === '' ? '' : message('warn', d.note)) + reportNote(d.report)
    + (view !== null && view.kind === 'list' && typeof view.note === 'string' && view.note !== '' ? `<p class="hint pay-note">${esc(view.note)}</p>` : '');
  // One of the sums: its bars and its table, with the width of the body.
  if (view !== null && view.kind !== 'list') {
    el('payList').innerHTML = breakdownHtml(view, { ...d.sort_words, table_title: d.show?.table_title });
    drawBreakdown(view);
    return;
  }
  // The list in the server's columns (0.46), in the order the heading pressed asks for.
  const columns = listColumns(d);
  const sort = state.payees.sort ?? null;
  const rows = sortRecords(d.rows, sort);
  el('payList').innerHTML = tieHints(`<div class="card${columns.length < 2 ? '' : ' rt rt-payees'}">${d.rows.length === 0 ? emptyState('search', d.empty_text) : recordHead(d, { sort }) + _groups(d, rows, columns)}</div>`);
}

// In the server's groups, each in the order asked for; the one in hand is never behind a closed group.
function _groups(d, rows, columns) {
  const p = state.payees;
  if (!Array.isArray(d.groups)) return rows.map(row => _row(row, columns)).join('');
  return d.groups.map(group => {
    const open = p.groups?.[group.key] ?? (group.open === true || group.rows.includes(p.open));
    return groupHead(group, open) + (open ? rows.map(row => (group.rows.includes(row.id) ? _row(row, columns) : '')).join('') : '');
  }).join('');
}

// What the columns do not say, when the row is open: each fact with its label (the server's `facts`).
function _facts(row) {
  return rowFacts(row.facts);
}

// One payee: its tile, name and line, its cells for a wide window, its total,
// and the three dots that say the row opens on several actions.
function _row(row, columns) {
  const p = state.payees;
  const open = p.open === row.id, details = detailsShown(p, row.id), menu = menuShown(p, row.id), detailed = _facts(row) !== '';
  const flags = badges(row.flags);
  const line = `<div class="row tap${open ? ' open' : ''}" data-open="${esc(row.id)}" role="button" tabindex="0" aria-expanded="${detailed ? details : menu}">`
    + chip(row.icon)
    + `<div class="body"><div class="t">${esc(row.name)}${flags === '' ? '' : ' ' + flags}</div><div class="m">${esc(row.short ?? row.line)}</div>${recordCells(row, columns)}</div>`
    + (payeeAmount(row) || '<div class="amt"></div>')
    + `<span class="more">${icon('more')}</span></div>`;
  return (detailed ? withDots(line, row.name, row.id, menu) : line)
    + (details ? _facts(row) : '')
    + (!menu ? '' : p.mode === 'merge' ? `<div class="row-acts">${_merge(row)}</div>` : `<div class="row-acts">${p.mode === 'retire' ? _retire(row) : _actions(row)}</div>`);
}

function _actions(row) {
  return actionButtons(row.actions, row.id);
}

const _error = () => (state.payees.error === '' ? '' : message('err', state.payees.error));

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

// A row, or its dots, was pressed: its details, or its menu.
function _press(id, press) {
  const s = state.payees;
  Object.assign(s, { mode: null, draft: null, error: '' });
  // Nothing to read about it: the row opens its menu.
  (_facts(_find(id)) === '' ? pressMenu : press)(s, id);
  _paint();
  _focus(press === pressMenu ? '.more-b' : '.row.tap', id);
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
  // (The form of a payee being changed is a screen of its own too, since 0.55.)
  const wasForm = wasNew || p.mode === 'edit';
  if (wasNew) { _capture(); p.kept = p.draft; }
  p.open = mode === null && p.open === id && p.mode === null ? null : id;
  p.mode = mode;
  p.error = '';
  p.draft = mode === 'edit' ? { ...row.form } : null;
  p.into = mode === 'merge' ? (mergeTargets(p.data.merge_targets, id)[0]?.id ?? '') : '';
  if (wasForm || mode === 'edit') _repaint();
  else _paint();
  if (mode === 'edit') el('payName')?.focus({ preventScroll: true });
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

// Another view is chosen from Show (0.55). The first is the screen itself (''); the choice is kept while the
// page is open and nowhere else. Only the view of payees with no type asks the server: it narrows the list.
function _show(key) {
  const p = state.payees;
  const next = key === (p.data.show?.default_view ?? '') ? '' : key;
  if (next === (p.view ?? '')) return;
  const asks = (next === UNSET_VIEW) !== (p.view === UNSET_VIEW);
  Object.assign(p, { view: next, open: null, mode: null, draft: null, error: '', viewSort: null });
  focusNext('#payShow');
  if (asks) _ask(true).then(fresh => { if (fresh) _repaint(); });
  else _repaint();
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
  if (state.section !== 'payees') return;
  if (el('payList') !== null) _paint();
  else _repaint();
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
  if (state.section !== 'payees') return;
  _repaint();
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
    // A heading of a view's table: only the table is drawn again.
    if (b !== null && b.dataset.sort !== undefined && b.closest('#payTable') !== null) {
      const view = _shown();
      p.viewSort = nextTableSort(view.table, p.viewSort ?? view.table.sort, parseInt(b.dataset.sort, 10));
      el('payTable').innerHTML = insightTable(view.table, { sort: p.viewSort, words: p.data.sort_words ?? {} });
      el('payTable').querySelector(byAttr('data-sort', b.dataset.sort))?.focus({ preventScroll: true });
      return;
    }
    // A heading of the list: the rows in that column's order, the other way on a second press.
    if (b !== null && b.dataset.sort !== undefined) {
      p.sort = nextSort(listColumns(p.data), p.sort ?? null, b.dataset.sort);
      _paint();
      byAttrFocus(b.dataset.sort);
      return;
    }
    if (b !== null && b.dataset.menu !== undefined) { _press(b.dataset.menu, pressMenu); return; }
    if (b !== null && b.dataset.group !== undefined) { const key = b.dataset.group; state.payees.groups = { ...state.payees.groups, [key]: b.getAttribute('aria-expanded') !== 'true' }; _paint(); el('payList').querySelector(`[data-group="${key}"]`)?.focus({ preventScroll: true }); return; }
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
    if (row !== null) _press(row.dataset.open, pressDetails);
  });
  root.addEventListener('change', e => {
    if (e.target.id === 'payShow') { _show(e.target.value); return; }
    if (e.target.id !== 'payQ') _capture();
  });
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
    _press(e.target.dataset.open, pressDetails);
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
