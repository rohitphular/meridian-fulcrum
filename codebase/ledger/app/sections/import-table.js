import { esc } from '../core/utils.js';
import { message, button, icon, badge } from '../core/ui.js';

// A file of named columns (accounts, payees, recurring transactions,
// transactions of several accounts, or a budget; since 0.40): the form that asks for the
// file, with the columns the server says that kind of file has, and the
// preview, where the server says of every row whether it is OK, already there
// or refused, and why. Nothing here reads the file or knows a rule about it:
// the columns, the statuses, the counts and every word are the server's
// (view_import, preview_import_file). Pure markup: import.js holds the events.

const _isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const _text = value => typeof value === 'string';

// Whether one kind of file from view_import can be drawn.
export function typeReadable(type) {
  if (!_isObject(type) || ![type.key, type.label, type.title, type.intro, type.back_label, type.back_section].every(_text)) return false;
  if (type.needs_account === true) return true;
  return Array.isArray(type.columns) && type.columns.every(column => _isObject(column) && [column.name, column.needed, column.help, column.example].every(_text))
    && _isObject(type.template) && [type.template.filename, type.template.mime, type.template.text].every(_text);
}

// The kind of file the screen is on: the one asked for, else the server's own.
export function chosenType(data, key) {
  const types = Array.isArray(data.types) ? data.types.filter(typeReadable) : [];
  return types.find(type => type.key === key) ?? types.find(type => type.key === data.default_type) ?? null;
}

// Whether preview_import_file's answer can be drawn.
export function canPreviewTable(data) {
  return _isObject(data) && [data.preview_id, data.summary, data.commit_label, data.commit_hint, data.reset_label, data.none_text, data.row_label, data.status_label, data.reason_label].every(_text)
    && Array.isArray(data.notes) && data.notes.every(_text)
    && Array.isArray(data.filters) && data.filters.every(filter => _isObject(filter) && _text(filter.key) && _text(filter.label) && Number.isInteger(filter.count))
    && Array.isArray(data.columns) && data.columns.every(column => _isObject(column) && _text(column.label))
    && Array.isArray(data.rows) && data.rows.every(row => _isObject(row) && Number.isInteger(row.n) && [row.line_text, row.status, row.status_text, row.tone, row.reason].every(_text)
      && Array.isArray(row.cells) && row.cells.length === data.columns.length);
}

// A bank statement's row whose chosen category moves money to or from another
// account (the server's `other` on that category) while that account is not
// chosen yet. Such a row is not ready: it is not ticked and not counted, since
// the server would refuse the whole import for it.
export function awaitsOther(preview, row, choice) {
  const list = _isObject(preview) && _isObject(preview.categories) && Array.isArray(preview.categories[row.direction]) ? preview.categories[row.direction] : [];
  const category = list.find(entry => entry.value === choice.subcategory_key);
  return category !== undefined && _isObject(category.other) && (choice.other_account_id ?? '') === '';
}

// A statement row's category or other account was changed: the row is
// unticked while it has no category or still waits for its other account;
// ticked when the server said that was all it was waiting for
// (`tick_with_category`), or when the other account has just completed it
// (`wasWaiting`). Anything else keeps the tick it has.
export function settleTick(preview, row, choice, wasWaiting = false) {
  if (choice.subcategory_key === '' || awaitsOther(preview, row, choice)) choice.selected = false;
  else if (row.tick_with_category === true || wasWaiting) choice.selected = true;
}

// The button a screen offers that opens Import on its own kind of file, as the
// server describes it ({ label, icon, section }); nothing when it sends none.
export function importButton(action) {
  if (!_isObject(action) || ![action.label, action.icon, action.section].every(_text)) return '';
  return button(action.label, { iconName: action.icon, data: { go: action.section } });
}

// The rows the chosen filter leaves: all of them, or those of one status.
export function shownRows(preview, filter) {
  return preview.rows.filter(row => filter === '' || row.status === filter);
}

// What an import of a previewed file sends: the kind, the file as it was read,
// the preview it was pressed on and the request's id. Nothing about a row is
// sent: the server reads the file again.
export function tableCommitBody(imp, typeKey) {
  return { type: typeKey, text: imp.text, preview_id: imp.table.preview_id, request_id: imp.requestId };
}

// The columns of one kind of file, as a table, and its template.
function _columns(d, type) {
  const h = d.column_headings;
  const rows = type.columns.map(column =>
    `<tr><th scope="row">${esc(column.name)}</th><td>${esc(column.needed)}</td><td class="imp-help">${esc(column.help)}</td><td class="imp-eg">${esc(column.example)}</td></tr>`).join('');
  return `<details class="card fold imp-cols" id="impCols"><summary>${esc(d.columns_title)}</summary>`
    + `<p class="hint">${esc(d.columns_hint)}</p>`
    + `<div class="scroll" tabindex="0" role="region" aria-label="${esc(d.columns_title)}"><table class="imp-table"><thead><tr>`
    + `<th scope="col">${esc(h.name)}</th><th scope="col">${esc(h.needed)}</th><th scope="col">${esc(h.help)}</th><th scope="col">${esc(h.example)}</th>`
    + `</tr></thead><tbody>${rows}</tbody></table></div></details>`;
}

// The form of a file of named columns: the file, the template, Preview.
export function tableSetup(d, type, imp, chosen) {
  return '<div class="field wide">'
    + `<label for="impFile">${esc(d.table_file_label)}</label><input id="impFile" type="file" accept="${esc(d.accept)}">${chosen}${d.table_file_hint === '' ? '' : `<p class="hint">${esc(d.table_file_hint)}</p>`}</div>`
    + `<div class="field wide ctl imp-end">${button(type.back_label, { iconName: 'left', data: { go: type.back_section } })}`
    + `<span class="ctl">${button(d.template_label, { iconName: 'download', data: { act: 'template' } })}`
    + `<button type="button" id="impPreview" class="primary"${imp.text === '' || imp.busy ? ' disabled' : ''}>${icon('eye')}${esc(d.preview_label)}</button></span></div>`;
}

export const tableColumns = (d, type) => _columns(d, type);

function _bar(t, imp, where) {
  return `<div class="ctl imp-bar${where}">${button(t.reset_label, { iconName: 'undo', data: { act: 'reset' } })}`
    + `<button type="button" class="primary" data-act="commit-file"${t.can_commit !== true || imp.busy ? ' disabled' : ''}>${icon('check')}${esc(t.commit_label)}</button></div>`;
}

// The preview: what the file holds, the rows refused first, and Import.
export function tablePreview(imp) {
  const t = imp.table;
  const rows = shownRows(t, imp.filter);
  const filters = t.filters.length <= 2 ? ''
    : `<div class="chips imp-filter" role="group" aria-label="${esc(t.status_label)}">${t.filters.map(filter =>
      `<button type="button" data-filter="${esc(filter.key)}" aria-pressed="${filter.key === imp.filter}">${esc(filter.label)} ${badge(String(filter.count))}</button>`).join('')}</div>`;
  const head = `<th scope="col" class="n">${esc(t.row_label)}</th><th scope="col">${esc(t.status_label)}</th><th scope="col">${esc(t.reason_label)}</th>`
    + t.columns.map(column => `<th scope="col"${column.num === true ? ' class="n"' : ''}>${esc(column.label)}</th>`).join('');
  // A narrow window cannot hold the Why column beside the file's own (0.43):
  // there the reason is a line of its own under its row, kept in sight while
  // the columns scroll sideways, and the column is put away (the stylesheet
  // shows one or the other, never both).
  const span = 3 + t.columns.length;
  const body = rows.map(row => `<tr class="imp-${esc(row.status)}"><td class="n">${esc(row.line_text)}</td>`
    + `<td>${badge(row.status_text, row.tone)}</td><td class="imp-why">${esc(row.reason)}</td>`
    + row.cells.map((cell, i) => `<td${t.columns[i].num === true ? ' class="n"' : ''}>${esc(cell)}</td>`).join('') + '</tr>'
    + (row.reason === '' ? '' : `<tr class="imp-${esc(row.status)} imp-under"><td colspan="${span}"><span class="imp-reason">${esc(row.reason)}</span></td></tr>`)).join('');
  return message('info', t.summary)
    + t.notes.map(note => `<p class="hint imp-wrap">${esc(note)}</p>`).join('')
    + `<p class="hint imp-wrap">${esc(t.commit_hint)}</p>`
    + _bar(t, imp, '') + filters
    + `<div class="card imp-tbl"><div class="scroll" tabindex="0" role="region" aria-label="${esc(t.summary)}"><table class="imp-table" id="impTable"><thead><tr>${head}</tr></thead>`
    + `<tbody>${body}</tbody></table></div>${rows.length === 0 ? `<p class="mut">${esc(t.none_text)}</p>` : ''}</div>`
    + _bar(t, imp, ' end');
}
