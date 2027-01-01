import { detailsShown, menuShown, withDots } from '../core/row-menu.js';
import { state } from '../core/state.js';
import { esc } from '../core/utils.js';
import { badges, button, cardHead, chip, groupHead, icon, message, rowFacts } from '../core/ui.js';

// The accounts in their groups (1.0), exactly as view_accounts sends them. A
// row is a name, its type and what it holds; pressed, it says the rest. Its
// dots hold what can be done with it, and the form of a new value.

// Open as it was left, else as the server says; the account in hand is never behind a closed group.
const _shown = (a, group) => a.groups?.[group.type_key] ?? (group.open !== false || group.accounts.some(row => row.id === a.open || row.id === a.valuing?.id));

export function accountGroup(group) {
  if (group.accounts.length === 0 || typeof group.count_text !== 'string') return `<div class="card">${cardHead(group.type_value, { iconName: group.type_icon ?? '' })}<p class="mut acc-none">${esc(group.empty_text)}</p>${group.accounts.map(_row).join('')}</div>`;
  const open = _shown(state.accounts, group);
  return `<div class="card acc-grp">${groupHead({ key: group.type_key, title: group.type_value, count_text: group.count_text, icon: group.type_icon }, open)}${open ? group.accounts.map(_row).join('') : ''}</div>`;
}

function _row(row) {
  const a = state.accounts;
  const valuing = a.valuing !== null && a.valuing.id === row.id;
  const open = a.open === row.id || valuing, menu = menuShown(a, row.id) || valuing, details = detailsShown(a, row.id) && !valuing;
  const flags = badges(row.flags);
  return withDots(`<div class="row tap${open ? ' open' : ''}" data-open="${esc(row.id)}" role="button" tabindex="0" aria-expanded="${details}">`
    + chip(row.icon)
    + `<div class="body"><div class="t">${esc(row.name)}</div><div class="m">${esc(row.short ?? row.line)}</div>${_reconciled(row)}${flags === '' ? '' : `<div class="fl">${flags}</div>`}</div>`
    + `<div class="amt${row.alert === true ? ' neg' : ''}">${esc(row.value_text)}${row.small_text === '' ? '' : `<small>${esc(row.small_text)}</small>`}</div><span class="more">${icon('more')}</span></div>`, row.name, row.id, menu)
    + (details ? rowFacts(row.facts) : '')
    + (menu ? `<div class="row-acts">${valuing ? _valuation() : _actions(row)}</div>` : '');
}

// A statement that no longer agrees: a line of its own, so a long sentence wraps. One that does is said when the row is pressed.
function _reconciled(row) {
  const note = row.reconcile;
  if (note === null || typeof note !== 'object' || typeof note.text !== 'string' || note.text === '' || note.tone !== 'warn') return '';
  return `<div class="m acc-rec warn">${icon('alert')}<span>${esc(note.text)}</span></div>`;
}

const _actions = row => accountButtons(row.id, row.actions);
export const accountButtons = (id, keys) => state.accounts.data.actions.filter(action => keys.includes(action.key)).map(action =>
  `<button type="button" data-act="${esc(action.key)}" data-id="${esc(id)}">${icon(action.icon)}${esc(action.label)}</button>`).join('');

function _valuation() {
  const v = state.accounts.valuing;
  const labels = state.accounts.data.valuation_form;
  const hinted = typeof labels.hint === 'string' && labels.hint !== '';
  return (v.error === '' ? '' : message('err', v.error))
    + `<input id="valOn" type="date" value="${esc(v.valued_on)}"${typeof labels.earliest_on === 'string' && labels.earliest_on !== '' ? ` min="${esc(labels.earliest_on)}"` : ''} max="${esc(state.accounts.data.today)}" aria-label="${esc(labels.date_label)}">`
    + `<input id="valValue" inputmode="decimal" autocomplete="off" value="${esc(v.value)}" placeholder="${esc(labels.value_label)}" aria-label="${esc(labels.value_label)}"${hinted ? ' aria-describedby="valHint"' : ''} enterkeyhint="done">`
    + button('Save', { id: 'valSave', iconName: 'check', variant: 'primary' }) + button('Cancel', { id: 'valCancel', iconName: 'x' })
    + (hinted ? `<span class="hint val-hint" id="valHint">${esc(labels.hint)}</span>` : '');
}
