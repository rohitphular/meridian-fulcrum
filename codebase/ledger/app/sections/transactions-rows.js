import { state } from '../core/state.js';
import { esc } from '../core/utils.js';
import { pageHead, card, kindChip, message, emptyState, button, icon, cardHead } from '../core/ui.js';
import { labelOf } from '../core/paint.js';
import { trailOf } from '../core/trail.js';
import { heldText } from '../core/months.js';
import { selecting, _only } from './transactions-selection.js';
import { listColumns, rowCells, amountNotes } from './transactions-cells.js';

// The Transactions list's markup: the buttons over the list and the export
// choices, a day and its rows with what can be done to one, the chips of the
// filter, and Recently deleted. Markup only: nothing here sends anything.

// What can be started from this screen, as the server lists it: each button
// opens the section its action names. A month read from Postgres has none.
// An action with `export` (the server's choices of what to export) opens those
// choices under the buttons instead (`exporting`).
// An action with `mode` turns the list into a selection; one with `view`
// shows another list in its place (Recently deleted).
// Since 0.38 the server also says which of them a narrow screen folds under
// one button (`actions_menu`: its label, its icon and the keys it holds). The
// folded ones are marked here and the button is added after them; the
// stylesheet decides by the width of the screen which are in sight, so a wide
// screen shows all of them as before. `more` is the folded ones being shown.
// Since 0.39 the server marks one of them `primary` (New transaction, which
// opens the form): it is the screen's main button, at every width. Since 0.41
// it stands in the title row (primaryAction) and the others are the right-hand
// side of the toolbar, on the same line as the filter and the search; the
// export choices open under that line (exportPanel).
export function screenActions(data, exporting = false, more = false) {
  const actions = Array.isArray(data?.actions) ? data.actions : [];
  // A selection has its own bar in their place.
  if (actions.length === 0 || selecting(data)) return '';
  const menu = _menu(data, actions);
  if (actions.every(action => action?.primary === true)) return '';
  const folded = action => menu !== null && menu.keys.includes(action.key);
  const one = action => (_isExport(action) ? `<button type="button" data-export="${esc(action.key)}" aria-expanded="${exporting}">${icon(action.icon)}${esc(action.label)}</button>`
    : button(action.label, { iconName: action.icon, 
      data: typeof action?.mode === 'string' ? { mode: action.mode } : typeof action?.view === 'string' ? { view: action.view } : { go: action.section } }));
  const drawn = which => actions.map(action => (action?.primary !== true && which(action) ? one(action) : '')).join('');
  return `<div class="ctl tx-act${menu !== null && more ? ' open' : ''}">${drawn(action => !folded(action))}`
    + (menu === null ? '' : `<div class="tx-menu">${drawn(folded)}</div><button type="button" class="tx-more-btn" data-more="actions" aria-expanded="${more}">${icon(menu.icon)}${esc(menu.label)}</button>`)
    + '</div>';
}

// A press elsewhere puts the menu away; what was pressed does what it is for, and nothing is drawn again.
globalThis.document?.addEventListener?.('click', e => {
  const menu = state.transactions.more === true ? document.querySelector('.tx-act.open') : null;
  // (The press that opened it was on a button the draw has replaced.)
  if (menu === null || e.target.isConnected === false || menu.contains(e.target)) return;
  state.transactions.more = false;
  menu.classList.remove('open');
  menu.querySelector('[data-more]').setAttribute('aria-expanded', 'false');
});

// The screen's main button, for the title row: the action the server marks
// `primary`. `variant` '' draws the same action as a plain button (beside the
// words of an empty list). Nothing while a selection is on, or from a server
// that marks none.
export function primaryAction(data, variant = 'primary') {
  const actions = Array.isArray(data?.actions) ? data.actions : [];
  const main = actions.find(action => action?.primary === true && typeof action.section === 'string');
  if (main === undefined || selecting(data)) return '';
  return button(main.label, { iconName: main.icon, variant, data: { go: main.section } });
}

// The same button before the list has come, and when it could not be loaded
// (0.67): the form does not need the list. Its word is the form's own name.
export const newButton = () => button(labelOf('add'), { iconName: 'plus', variant: 'primary', data: { go: 'add' } });

// The export choices, under the toolbar, while Export is open.
export function exportPanel(data, exporting = false) {
  const actions = Array.isArray(data?.actions) ? data.actions : [];
  const offer = actions.find(action => _isExport(action));
  return exporting && offer !== undefined && !selecting(data) ? exportChoices(offer.export) : '';
}

// What the server folds on a narrow screen, or null: from a server that does
// not say, or when it would hold fewer than two of the actions or all of them.
function _menu(data, actions) {
  const menu = data?.actions_menu;
  if (menu === null || typeof menu !== 'object' || typeof menu.label !== 'string' || typeof menu.icon !== 'string' || !Array.isArray(menu.keys)) return null;
  let held = 0;
  for (const action of actions) if (menu.keys.includes(action?.key)) held++;
  return held < 2 || held === actions.length ? null : menu;
}

const _isExport = action => action?.export !== null && typeof action?.export === 'object' && Array.isArray(action.export.choices);

// What can be exported, in the server's words: one button per choice.
export function exportChoices(offer) {
  return `<div class="card tx-exp" id="txExport">${cardHead(offer.title)}<p class="hint">${esc(offer.hint)}</p><div class="ctl">`
    + offer.choices.map(choice => button(choice.label, { iconName: 'download', variant: 'primary', data: { scope: choice.scope } })).join('')
    + button(offer.cancel_label, { id: 'txExportCancel', iconName: 'x' }) + '</div></div>';
}

// What an export asks for: the month and the filter exactly as the server
// last understood them, which is what the list on screen is showing.
export function exportQuery(data) {
  const f = data.filter;
  return { month: data.month, filter: { kind: f.kind, q: f.q, subcategory_key: f.subcategory_key, beneficiary: f.beneficiary ?? '', group: f.group ?? '' } };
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

const BACK_LABEL = 'Back to Transactions';
const DELETED_TITLE = 'Recently deleted';

export function deletedReadable(d) {
  return d !== null && typeof d === 'object' && typeof d.title === 'string' && typeof d.summary === 'string' && typeof d.hint === 'string'
    && typeof d.empty_text === 'string' && typeof d.back_label === 'string' && Array.isArray(d.rows)
    && d.rows.every(row => row !== null && typeof row === 'object' && typeof row.id === 'string' && Array.isArray(row.actions));
}

export function _deletedPage() {
  const v = state.deleted;
  // The way back stands in the title row (0.41).
  const back = label => button(label, { id: 'txDeletedBack', iconName: 'left' });
  // A place below Transactions (0.55): the trail says so above its title.
  const trail = label => trailOf('transactions', [{ label }]);
  if (v.status === 'failed') return pageHead(DELETED_TITLE, '', back(BACK_LABEL), trail(DELETED_TITLE)) + card('', message('err', v.message) + button('Try again', { id: 'txDeletedRetry', iconName: 'sync', variant: 'primary' }));
  if (v.status !== 'ok') return pageHead(DELETED_TITLE, '', back(BACK_LABEL), trail(DELETED_TITLE)) + card('', '<p class="mut" role="status">Loading what was deleted…</p>');
  const d = v.data;
  return pageHead(d.title, d.summary, back(d.back_label), trail(d.title))
    + (d.rows.length === 0 ? '' : `<p class="hint tx-del-hint">${esc(d.hint)}</p>`)
    + `<div class="card" id="txDeleted">${d.rows.length === 0 ? emptyState('trash', d.empty_text) : d.rows.map(deletedRow).join('')}</div>`;
}

// One deleted transaction: its line as the list showed it, when it was
// deleted, and Restore, or the server's reason it cannot come back.
export function deletedRow(row) {
  const locked = typeof row.locked_text === 'string' && row.locked_text !== '';
  return '<div class="row">'
    + kindChip(row.icon, kindOf(row))
    + `<div class="body"><div class="t">${esc(row.title)}</div><div class="m">${esc(row.line)}</div><div class="m">${esc(row.deleted_text)}</div></div>`
    + `<div class="amt ${esc(row.tone)}">${esc(row.amount_text)}${row.small_text === '' ? '' : `<small>${esc(row.small_text)}</small>`}</div></div>`
    + `<div class="row-acts">${locked ? `<span class="tx-ask">${esc(row.locked_text)}</span>` : ''}`
    + _only(row.actions, action => action?.key === 'restore').map(action => button(action.label, { iconName: action.icon, data: { restore: row.id } })).join('') + '</div>';
}

// What the list is narrowed to besides the kind and the search: a
// subcategory, a person, what one figure of Home is made of (0.56). Each is a chip that removes itself.
export function _filterChips(d) {
  const who = d.filter.beneficiary ?? '', group = d.filter.group ?? '';
  const chips = (group === '' ? '' : `<button type="button" id="txGroupClear" aria-pressed="true" title="Remove this filter">${esc(d.filter.group_value)}${icon('x')}</button>`)
    + (d.filter.subcategory_key === '' ? '' : `<button type="button" id="txSubClear" aria-pressed="true" title="Remove this filter">${esc(d.filter.subcategory_value)}${icon('x')}</button>`)
    + (who === '' ? '' : `<button type="button" id="txWhoClear" aria-pressed="true" title="Remove this filter">${esc(d.filter.beneficiary_value)}${icon('x')}</button>`);
  return chips === '' ? '' : `<div class="chips tx-sub">${chips}</div>`;
}

// Why the figure on Home is not what these rows add up to, in the server's words.
export function groupNote(d) {
  return typeof d.group_note !== 'string' || d.group_note === '' ? '' : `<div class="msg note" role="note">${icon('info')}<div>${esc(d.group_note)}</div></div>`;
}

export function _day(day) {
  return `<div class="day"><span>${esc(day.label)}</span><span>${esc(day.spent_text)}</span></div>${day.rows.map(_row).join('')}`;
}

// What kind of transaction a row is, as the server names it: the marker on
// the row's tile (kindChip).
export const kindOf = row => ({ key: row.kind_key, label: row.kind_value, icon: row.kind_icon });

function _row(row) {
  const open = state.transactions.open === row.id;
  return `<div class="row tap${open ? ' open' : ''}" data-open="${esc(row.id)}" role="button" tabindex="0" aria-expanded="${open}">`
    + kindChip(row.icon, kindOf(row))
    + `<div class="body"><div class="t">${esc(row.title)}</div><div class="m">${esc(row.line)}</div>${rowCells(row, listColumns(state.transactions.data))}</div>`
    + `<div class="amt ${esc(row.tone)}">${esc(row.amount_text)}${amountNotes(row)}</div></div>`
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

// An answer of view_transactions that the list can be drawn from.
export function listReadable(data) {
  return data !== null && typeof data === 'object' && Array.isArray(data.days) && typeof data.count === 'number'
    && typeof data.summary === 'string' && data.days.every(day => day !== null && typeof day === 'object' && Array.isArray(day.rows))
    && Array.isArray(data.kinds) && data.filter !== null && typeof data.filter === 'object';
}
