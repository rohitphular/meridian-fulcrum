import { state } from '../core/state.js';
import { fill } from '../core/paint.js';
import { esc } from '../core/utils.js';
import { kindChip, message, button, icon, cardHead } from '../core/ui.js';
import { listColumns, rowCells, amountNotes } from './transactions-cells.js';

// The Transactions list as a selection (since 0.34): what the server offers,
// which rows can be ticked and which are, the bar over the list, the rows
// with their ticks, and the question an action asks before it is sent.
// Markup and answers only: nothing here sends anything or keeps anything.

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
export const selecting = data => state.selection.on === true && bulkOffer(data) !== null;

// Every row of the month that is a row: a hole in the answer is not one to tick or to find.
export const _rows = data => data.days.flatMap(day => day.rows).flatMap(row => (row !== null && typeof row === 'object' ? [row] : []));
// The members of a short list (ids ticked, a row's actions) that pass `keep`.
// It is never used to narrow the rows of the month: the server does that.
export const _only = (list, keep) => list.flatMap(item => (keep(item) ? [item] : []));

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
  return `<form class="card tx-bulk" id="txBulk" novalidate autocomplete="off">${cardHead(d.title)}`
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

// A day of a selection: each row is one label around its tick, so the whole
// row ticks it and nothing else on it can be pressed by mistake.
export function _pickDay(day) {
  return `<div class="day"><span>${esc(day.label)}</span><span>${esc(day.spent_text)}</span></div>${day.rows.map(pickRow).join('')}`;
}

export function pickRow(row) {
  const b = bulkOffer(state.transactions.data);
  const can = canTick(row);
  const ticked = can && state.selection.ids.includes(row.id);
  return `<label class="row tx-pick${ticked ? ' on' : ''}${can ? '' : ' off'}">`
    + `<span class="imp-tick"><input type="checkbox" data-pick="${esc(row.id)}" aria-label="${esc(fill(b.tick_label, { title: row.title }))}"${ticked ? ' checked' : ''}${can ? '' : ' disabled'}></span>`
    + kindChip(row.icon, { key: row.kind_key, label: row.kind_value, icon: row.kind_icon })
    + `<span class="body"><span class="t">${esc(row.title)}</span><span class="m">${esc(row.line)}</span>${rowCells(row, listColumns(state.transactions.data), 'span')}${can ? '' : `<span class="m tx-why">${esc(row.locked_text)}</span>`}</span>`
    + `<span class="amt ${esc(row.tone)}">${esc(row.amount_text)}${amountNotes(row)}</span></label>`;
}
