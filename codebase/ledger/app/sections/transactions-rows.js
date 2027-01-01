import { menuShown, linkButtons } from '../core/row-menu.js';
import { state } from '../core/state.js';
import { esc } from '../core/utils.js';
import { kindChip, button, icon, cardHead } from '../core/ui.js';
import { labelOf } from '../core/paint.js';
import { heldText } from '../core/months.js';
import { selecting, _only } from './transactions-selection.js';
import { listColumns, rowCells, amountNotes } from './transactions-cells.js';

// The Transactions list's markup: the buttons over the list and the export
// choices, a day and its rows with what can be done to one, and the chips of
// the filter. Markup only: nothing here sends anything.

// What can be started from this screen, as the server lists it: each button
// opens the section its action names. A month read from Postgres has none.
// An action with `export` (the server's choices of what to export) opens those
// choices under the buttons instead (`exporting`).
// An action with `mode` turns the list into a selection.
// Since 0.39 the server marks one of them `primary` (New transaction, which
// opens the form): it is the screen's main button, at every width. Since 0.41
// it stands in the title row (primaryAction) and the others are the right-hand
// side of the toolbar, on the same line as the filter and the search; the
// export choices open under that line (exportPanel).
export function screenActions(data, exporting = false) {
  const actions = Array.isArray(data?.actions) ? data.actions : [];
  // A selection has its own bar in their place.
  if (actions.length === 0 || selecting(data)) return '';
  if (actions.every(action => action?.primary === true)) return '';
  const one = action => (_isExport(action) ? `<button type="button" data-export="${esc(action.key)}" aria-expanded="${exporting}">${icon(action.icon)}${esc(action.label)}</button>`
    : button(action.label, { iconName: action.icon, data: typeof action?.mode === 'string' ? { mode: action.mode } : { go: action.section } }));
  return `<div class="ctl tx-act">${actions.map(action => (action?.primary === true ? '' : one(action))).join('')}</div>`;
}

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
  return { month: data.month, filter: { kind: f.kind, q: f.q, subcategory_key: f.subcategory_key, beneficiary: f.beneficiary ?? '', group: f.group ?? '', span: data.span ?? '' } };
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

// How far the list looks, one month or all of them, when the server offers it (0.82).
export function spanChoice(d) {
  const spans = Array.isArray(d?.spans) ? d.spans : [];
  return spans.length < 2 ? '' : `<select id="txSpan" aria-label="${esc(d.span_label)}">${spans.map(span => `<option value="${esc(span.value)}"${span.value === d.span ? ' selected' : ''}>${esc(span.label)}</option>`).join('')}</select>`;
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
  const open = state.transactions.open === row.id, menu = menuShown(state.transactions, row.id);
  return `<div class="row tap${open ? ' open' : ''}" data-open="${esc(row.id)}" role="button" tabindex="0" aria-expanded="${menu}">`
    + kindChip(row.icon, kindOf(row))
    + `<div class="body"><div class="t">${esc(row.title)}</div><div class="m">${esc((open ? row.full : row.short) ?? row.line)}</div>${rowCells(row, listColumns(state.transactions.data))}</div>`
    + `<div class="amt ${esc(row.tone)}">${esc(row.amount_text)}${amountNotes(row)}</div><span class="more">${icon('more')}</span></div>`
    + (menu ? `<div class="row-acts">${_actions(row)}</div>` : '');
}

// Delete asks in the same line before anything is sent.
function _actions(row) {
  const links = linkButtons(row.links, row.id);
  // Frozen history: the whole line can be read, and nothing can be changed.
  const held = heldText(state.transactions.data);
  if (held !== '') return `<span class="tx-ask">${esc(held)}</span>${links}`;
  // A row the server will not change (one of its accounts is closed) says why
  // in the server's words, in place of Edit and Delete.
  if (typeof row.locked_text === 'string' && row.locked_text !== '') return `<span class="tx-ask">${esc(row.locked_text)}</span>${links}`;
  const data = { id: row.id };
  if (state.transactions.deleting === row.id) {
    return '<span class="tx-ask">Delete this transaction? This cannot be undone.</span>'
      + button('Yes, delete', { iconName: 'trash', variant: 'danger', data: { ...data, act: 'yes' } })
      + button('Keep', { iconName: 'x', data: { ...data, act: 'keep' } });
  }
  return button('Edit', { iconName: 'pencil', data: { ...data, act: 'edit' } }) + rowActions(row) + links + button('Delete', { iconName: 'trash', data: { ...data, act: 'delete' } });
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
