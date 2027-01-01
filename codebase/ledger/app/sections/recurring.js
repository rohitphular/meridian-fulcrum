import { menuShown, pressMenu } from '../core/row-menu.js';
import { state } from '../core/state.js';
import { draw, fill, focusNext, byAttr } from '../core/paint.js';
import { LedgerAPI, LOST_ANSWERS } from '../core/api.js';
import { el, esc, maxLength } from '../core/utils.js';
import { nameField, nameList } from '../core/combo.js';
import { loadOptions } from '../core/options.js';
import { importButton } from './import-table.js';
import { pageHead, statStrip, disclosure, badge, badges, card, kindChip, message, emptyState, button, icon, showMsg, listColumns, recordHead, recordCells, cardHead, warning } from '../core/ui.js';
import { trailOf } from '../core/trail.js';
import { projectField } from './project-field.js';
import { subscriptionsCard, subscriptionsReadable } from './recurring-year.js';
import { chosenSides, blocked, needsSecond, payeeList, startConfirm, newRequestId } from './add.js';

// Answers that mean the form on screen is out of date: the screen is loaded again.
const GONE = ['stale_write', 'recurring_not_found'];
const UNREADABLE = 'The server sent an answer the app could not read. Try again.';

let _mount = null;
let _ticket = 0;
let _sending = false;

// What is expected in the month, exactly as view_recurring sends it: the figures, each row's status and amounts, and what Confirm starts the add
// form with. The form's accounts follow the subcategory as on the add form,
// from the same lists (get_options). Nothing is worked out here.
export function renderRecurring(mount) {
  _mount = mount;
  _settle();
  mount.innerHTML = `<div id="recRoot">${recurringPage(state.recurring, state.options)}</div>`;
  _attachEvents();
  if (state.recurring.status === 'idle') _load();
}

// ── Pure pieces (tested without a page) ───────────────────────────────────────

export function recurringReadable(data) {
  const form = data !== null && typeof data === 'object' ? data.form : null;
  return form !== null && typeof form === 'object' && Array.isArray(data.figures) && Array.isArray(data.rows) && Array.isArray(data.actions)
    && data.all !== null && typeof data.all === 'object' && Array.isArray(data.all.items)
    && subscriptionsReadable(data.subscriptions)
    && Array.isArray(form.subcategory_keys) && Array.isArray(form.kinds) && Array.isArray(form.frequencies)
    && Array.isArray(form.weekdays) && Array.isArray(form.months)
    && form.defaults !== null && typeof form.defaults === 'object' && form.ends_by_account !== null && typeof form.ends_by_account === 'object';
}

// The subcategories the form offers: the add form's that the server says may recur, in its order.
export function recurringCategories(info, addForm) {
  return addForm.categories.filter(row => info.subcategory_keys.includes(row.subcategory_key));
}

// What a new form starts with: the server's defaults, on `sub` when that may recur, else on the first that may.
export function newDraft(info, categories, sub = null) {
  const first = categories.find(row => row.subcategory_key === sub) ?? categories[0];
  return { name: '', subcategory_key: first === undefined ? '' : first.subcategory_key, from: '', to: '', amount: '', payee: '', ...(info.project ? { project_id: '' } : {}), ...info.defaults };
}

// What the form holds for one being edited, from its `form` in view_recurring.
export function editDraft(item) {
  const f = item.form;
  return { name: f.name, subcategory_key: f.subcategory_key, from: f.from_account_id, to: f.to_account_id, amount: f.amount, payee: f.payee_name,
    frequency: f.frequency, day_of_month: f.day_of_month, day_of_week: f.day_of_week, month_of_year: f.month_of_year, start_on: f.start_on, end_on: f.end_on, project_id: f.project_id };
}

// The frequency the form stands on: the draft's when the server lists it, else the first.
export function chosenFrequency(info, draft) {
  return info.frequencies.find(entry => entry.value === draft.frequency) ?? info.frequencies[0];
}

// Where Ends starts for the account money goes into: the end date the server gives for a debt that has one, else empty.
export function endDefault(info, accountId) {
  return info.ends_by_account[accountId] ?? '';
}

// What a save sends: only the sides the subcategory has and only the schedule fields the frequency uses. The payee goes as the name typed, where the
// subcategory takes one. The server checks all of it again.
export function recurringBody(draft, category, frequency) {
  const chosen = chosenSides(category, draft);
  const body = { name: draft.name, subcategory_key: category.subcategory_key, amount: draft.amount, frequency: frequency.value, start_on: draft.start_on, end_on: draft.end_on };
  if (category.from !== null) body.from_account_id = chosen.from;
  if (category.to !== null) body.to_account_id = chosen.to;
  frequency.fields.forEach(field => { body[field] = draft[field] ?? ''; });
  if (category.payee) body.payee_name = draft.payee ?? '';
  if (draft.project_id !== undefined) body.project_id = draft.project_id;
  return body;
}

// ── Markup ────────────────────────────────────────────────────────────────────

const _item = (d, id) => d.all.items.find(item => item.id === id);

export function recurringPage(r, options) {
  if (r.status === 'failed') {
    return pageHead('Recurring') + card('', message('err', r.message) + button('Try again', { id: 'recRetry', iconName: 'sync', variant: 'primary' }));
  }
  if (r.status !== 'ok') return pageHead('Recurring') + card('', '<p class="mut" role="status">Loading what is expected…</p>');
  const d = r.data;
  const addForm = options.data.add_form;
  const categories = recurringCategories(d.form, addForm);
  // The title with the add button and Import beside it; the three figures in one strip; then what is expected.
  const offer = r.form === null && categories.length > 0;
  // The form (0.55) is a place below Recurring: its name is the title, the trail the way back.
  const item = r.form === null || r.form.id === null ? null : _item(d, r.form.id) ?? null;
  const title = item === null ? d.add_label : `Edit ${item.name}`;
  if (r.form !== null && categories.length > 0) return pageHead(title, '', '', trailOf('recurring', [{ label: item?.name ?? '', go: 'recurring:open:' + (item?.id ?? '') }, { label: title }])) + _form(r, d, addForm, categories, options.data.limits);
  const head = pageHead('Recurring', d.sub, offer ? button(d.add_label, { id: 'recAdd', iconName: 'plus', variant: 'primary' }) + importButton(d.import_action) : '')
    + (d.note === '' ? '' : warning(d.note, d.note_link))
    + statStrip(d.figures, { className: 'rec-figures' })
    + disclosure(d.how);
  // Without the category lists there is nothing a recurring transaction could be.
  if (categories.length === 0) return head + card('', emptyState(d.empty_icon, d.form.empty_text));
  return head
    + `<div class="card">${d.rows.length === 0 ? emptyState(d.empty_icon, d.empty_text, r.form === null ? button(d.add_label, { iconName: 'plus', data: { add: 'recurring' } }) : '') : `<div class="list rec-list${listColumns(d).length < 2 ? '' : ' rt rt-recurring'}">${recordHead(d)}${d.rows.map(row => _row(row, r, d)).join('')}</div>`}</div>`
    + subscriptionsCard(d.subscriptions, r.yearOpen)
    + (d.all.items.length === 0 ? '' : `<details class="card fold" id="recAll"${r.allOpen ? ' open' : ''}><summary>${esc(d.all.title)} ${badge(d.all.count_text)}</summary>`
      + `<div class="list">${d.all.items.map(item => _itemRow(item, r, d)).join('')}</div></details>`);
}

function _acts(keys, d, id) {
  return d.actions.filter(action => keys.includes(action.key)).map(action => button(action.label, { iconName: action.icon, data: { act: action.key, id } })).join('');
}

// What can be done with one occurrence beside Confirm (the server's `acts`:
// skip it, or expect it again), each naming the recurring transaction and the day.
export function occurrenceActs(row) {
  return (Array.isArray(row.acts) ? row.acts : []).filter(act => act !== null && typeof act === 'object' && typeof act.key === 'string' && typeof act.label === 'string')
    .map(act => button(act.label, { iconName: typeof act.icon === 'string' ? act.icon : '', data: { act: act.key, id: row.id, date: row.date } })).join('');
}

// One expected item. A tap, or Enter, opens it on the server's sentence about
// it and everything it can do (0.46). Only Confirm, on a row that is due,
// stands beside it without a tap.
function _row(row, r, d) {
  const open = r.open === row.key, menu = menuShown(r, row.key);
  const confirm = row.confirm === null ? '' : button(row.confirm.label, { iconName: row.confirm.icon, data: { confirm: row.key } });
  const item = _item(d, row.id);
  const own = menu ? occurrenceActs(row) : '';
  const note = menu && typeof row.note === 'string' && row.note !== '' ? `<span class="tx-ask">${esc(row.note)}</span>` : '';
  const acts = menu && item !== undefined ? _acts(item.actions, d, row.id) : '';
  // The way to the transaction that stands for it (0.43), in the server's words.
  const show = menu && row.show !== null && typeof row.show === 'object' && typeof row.show.label === 'string' ? button(row.show.label, { iconName: row.show.icon, data: { show: row.key } }) : '';
  const all = note + own + show + acts;
  // One item (0.42): the row and, beside it on a wide window, what can be done with it.
  return `<div class="rec-item${open ? ' open' : ''}"><div class="row tap${open ? ' open' : ''}" data-open="${esc(row.key)}" role="button" tabindex="0" aria-expanded="${menu}">`
    + `<span class="datechip" title="${esc(row.day_label)}"><b>${esc(row.day)}</b>${esc(row.month_short)}</span>`
    + `<div class="body"><div class="t">${esc(row.name)}</div><div class="m">${esc(row.line)}</div>${row.badge === null ? '' : `<div class="fl">${badge(row.badge.label, row.badge.tone)}</div>`}${recordCells(row, listColumns(d))}</div>`
    + `<div class="amt ${esc(row.tone)}">${esc(row.amount_text)}<small>${esc(row.small_text)}</small></div><span class="more">${icon('more')}</span></div>`
    + (confirm === '' ? '' : `<div class="row-acts due">${confirm}</div>`) + (all === '' ? '' : `<div class="row-acts">${all}</div>`) + '</div>';
}

// One of everything that is set up, whether or not it falls in this month.
function _itemRow(item, r, d) {
  const key = 'all:' + item.id;
  const open = r.open === key, menu = menuShown(r, key);
  const flags = badges(item.flags);
  return `<div class="row tap${open ? ' open' : ''}" data-open="${esc(key)}" role="button" tabindex="0" aria-expanded="${menu}">`
    + kindChip(item.icon, { key: item.kind_key, label: item.kind_value, icon: item.kind_icon })
    + `<div class="body"><div class="t">${esc(item.name)}</div><div class="m">${esc(item.line)}</div>${flags === '' ? '' : `<div class="fl">${flags}</div>`}</div>`
    + `<div class="amt ${esc(item.tone)}">${esc(item.amount_text)}</div><span class="more">${icon('more')}</span></div>`
    + (menu ? `<div class="row-acts">${_acts(item.actions, d, item.id)}</div>` : '');
}

const _options = (list, value) => list.map(o => `<option value="${esc(o.value)}"${o.value === value ? ' selected' : ''}>${esc(o.label)}</option>`).join('');

// One account field, drawn from the add form's lists for this subcategory.
function _side(name, side, ids, chosen, emptyText, addForm) {
  if (side === null) return '';
  if (ids.length === 0) {
    return `<div class="field"><span class="eyebrow">${esc(side.label)}</span><p class="add-none">${esc(emptyText)} <button type="button" class="link" data-go="accounts">${icon('plus')}${esc(addForm.accounts_link)}</button></p><span class="hint">${esc(side.hint)}</span></div>`;
  }
  const accounts = addForm.accounts.filter(account => ids.includes(account.id));
  return `<div class="field"><label for="rec_${esc(name)}">${esc(side.label)}</label>`
    + `<select id="rec_${esc(name)}" data-field="${esc(name)}">${accounts.map(account => `<option value="${esc(account.id)}"${account.id === chosen ? ' selected' : ''}>${esc(account.label)}</option>`).join('')}</select>`
    + `<span class="hint">${esc(side.hint)}</span></div>`;
}

// The schedule fields the chosen frequency uses, in the server's order.
function _schedule(info, frequency, draft) {
  return frequency.fields.map(field => {
    if (field === 'day_of_month') return `<div class="field"><label for="recDay">Day of month</label><input id="recDay" data-field="day_of_month" inputmode="numeric" autocomplete="off" value="${esc(draft.day_of_month)}"><span class="hint">${esc(info.day_hint)}</span></div>`;
    if (field === 'day_of_week') return `<div class="field"><label for="recWeekday">Day of week</label><select id="recWeekday" data-field="day_of_week">${_options(info.weekdays, draft.day_of_week)}</select></div>`;
    if (field === 'month_of_year') return `<div class="field"><label for="recMonth">Month</label><select id="recMonth" data-field="month_of_year">${_options(info.months, draft.month_of_year)}</select>${frequency.month_hint === '' ? '' : `<span class="hint">${esc(frequency.month_hint)}</span>`}</div>`;
    return '';
  }).join('');
}

function _form(r, d, addForm, categories, limits) {
  const f = r.form;
  const info = d.form;
  const item = f.id === null ? null : _item(d, f.id) ?? null;
  const draft = f.draft;
  const category = categories.find(row => row.subcategory_key === draft.subcategory_key) ?? categories[0];
  const chosen = chosenSides(category, draft);
  const frequency = chosenFrequency(info, draft);
  const holder = addForm.accounts.find(account => account.id === (category.from !== null ? chosen.from : chosen.to));
  const locked = item !== null && item.amount_locked === true;
  const fromAccount = f.id === null && !f.endTouched && draft.end_on !== '' && draft.end_on === endDefault(info, chosen.to);
  const subs = info.kinds.map(kind => `<optgroup label="${esc(kind.kind_value)}">${categories.filter(row => row.kind_key === kind.kind_key).map(row =>
    `<option value="${esc(row.subcategory_key)}"${row.subcategory_key === category.subcategory_key ? ' selected' : ''}>${esc(row.subcategory_value)}</option>`).join('')}</optgroup>`).join('');
  const off = blocked(category) || needsSecond(category, draft) ? ' disabled' : '';
  const ends = f.stopping === true && item !== null
    ? `<span class="acc-ask">${esc(item.stop.ask)}</span>${button(item.stop.yes, { id: 'recStopYes', iconName: 'stop', variant: 'danger' })}${button('Keep', { id: 'recStopNo', iconName: 'x' })}`
    : `<button type="submit" class="primary" id="recSave"${off}>${icon('check')}${esc(f.id === null ? info.save_new_label : info.save_label)}</button>${button('Cancel', { id: 'recCancel', iconName: 'x' })}`
      + (item !== null && item.can_stop === true ? `<span class="acc-end">${button(item.stop.label, { id: 'recStop', iconName: 'stop' })}</span>` : '');

  return `<form class="card acc-form form-card" id="recForm" novalidate autocomplete="off">`
    + (f.error === '' ? '' : message('err', f.error))
    + (item === null || item.note === '' ? '' : message('warn', item.note))
    + '<div class="form">'
    + `<div class="field"><label for="recName">Name</label><input id="recName" data-field="name" autocapitalize="sentences"${maxLength(limits, 'name')} placeholder="${esc(info.name_placeholder)}" value="${esc(draft.name)}"></div>`
    + `<div class="field"><label for="recSub">What it is</label><select id="recSub" data-field="subcategory_key">${subs}</select><span class="hint">${esc(category.description)}</span></div>`
    + _side('from', category.from, category.from === null ? [] : category.from.account_ids, chosen.from, category.from === null ? '' : category.from.empty_text, addForm)
    + _side('to', category.to, chosen.toIds, chosen.to, category.to === null ? '' : (category.to.account_ids.length === 0 ? category.to.empty_text : addForm.other_empty_text), addForm)
    + `<div class="field"><label for="recAmount">${esc(holder === undefined ? info.amount_label : fill(info.amount_label_in, { currency: holder.currency_code }))}</label>`
    + `<input id="recAmount" data-field="amount" inputmode="decimal" autocomplete="off" placeholder="0.00" value="${esc(draft.amount)}"${locked ? ' disabled' : ''}>${locked ? `<span class="hint">${esc(item.locked_reason)}</span>` : ''}</div>`
    + `<div class="field"><label for="recFreq">How often</label><select id="recFreq" data-field="frequency">${_options(info.frequencies, frequency.value)}</select></div>`
    + _schedule(info, frequency, draft)
    + `<div class="field"><label for="recStart">Starts</label><input id="recStart" data-field="start_on" type="date" value="${esc(draft.start_on)}"></div>`
    + `<div class="field"><label for="recEnd">Ends</label><input id="recEnd" data-field="end_on" type="date" value="${esc(draft.end_on)}"><span class="hint">${esc(fromAccount ? info.end_from_account : info.end_hint)}</span></div>`
    + (category.payee ? `<div class="field wide"><label for="recPayee">${esc(category.payee.label)}</label>`
      + nameField('recPayee', 'recPayees', draft.payee, `data-field="payee" autocapitalize="words"${maxLength(limits, 'name')} placeholder="${esc(category.payee.placeholder)}"`) + nameList('recPayees', payeeList(addForm, category).map(payee => payee.name))
      + `<span class="hint">${esc(info.payee_hint)}</span></div>` : '')
    + projectField(info.project, 'recProject', draft.project_id, { wide: true })
    + `<div class="field wide"><div class="ctl">${ends}</div></div>`
    + '</div></form>';
}

// ── The form's state ──────────────────────────────────────────────────────────

const _categories = () => recurringCategories(state.recurring.data.form, state.options.data.add_form);

// Before the form is drawn: a new form gets its draft once the lists are
// there, and a new one's Ends follows the account until Ends is typed in.
function _settle() {
  const r = state.recurring;
  const f = r.form;
  if (f === null || r.status !== 'ok') return;
  const info = r.data.form;
  const categories = _categories();
  if (categories.length === 0) { r.form = null; return; }
  if (f.id !== null && _item(r.data, f.id) === undefined) { r.form = null; return; }
  if (f.draft === null) f.draft = newDraft(info, categories, f.sub);
  if (f.id !== null || f.endTouched) return;
  const category = categories.find(row => row.subcategory_key === f.draft.subcategory_key) ?? categories[0];
  f.draft.end_on = endDefault(info, chosenSides(category, f.draft).to);
}

// Copies what is in the fields into the draft, so a redraw (another
// subcategory, account or frequency; a refused save) never loses what was typed.
function _capture() {
  // (The fold is as the page shows it, whether or not its `toggle` has been heard yet: 0.50.)
  if (typeof el('recAll')?.open === 'boolean') state.recurring.allOpen = el('recAll').open;
  if (typeof el('recYear')?.open === 'boolean') state.recurring.yearOpen = el('recYear').open;
  const f = state.recurring.form;
  if (f === null || f.draft === null || el('recForm') === null) return;
  el('recForm').querySelectorAll('[data-field]').forEach(input => { f.draft[input.dataset.field] = input.value.trim(); });
}

function _openForm(id) {
  const r = state.recurring;
  const item = id === null ? null : _item(r.data, id);
  if (item === undefined) return;
  r.form = { id, sub: null, draft: item === null ? null : editDraft(item), error: '', stopping: false, endTouched: false };
  _repaint();
  if (el('recForm') === null) return;
  el('recForm').scrollIntoView({ block: 'start' });
  el('recName').focus({ preventScroll: true });
}

function _toggle(key) {
  const r = state.recurring;
  pressMenu(r, key);
  _repaint();
  // The list was redrawn: put the keyboard back on the row that was used.
  const row = [...el('recRoot').querySelectorAll('.row.tap')].find(node => node.dataset.open === key);
  if (row !== undefined) row.focus({ preventScroll: true });
}

// Opens the add form on what was expected. Nothing is saved until it is saved there.
function _confirm(key) {
  const row = state.recurring.data.rows.find(entry => entry.key === key);
  if (row === undefined || row.confirm === null) return;
  startConfirm(state.add, row.confirm.prefill);
  document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'add' } }));
}

// ── Saving ────────────────────────────────────────────────────────────────────

function _saved(text) {
  showMsg(text);
  document.dispatchEvent(new CustomEvent('lg:reload'));
}

function _refused(response) {
  // Changed or stopped somewhere else: show what is there now.
  if (GONE.includes(response.error)) { showMsg(response.message, 'warn'); document.dispatchEvent(new CustomEvent('lg:reload')); return; }
  const f = state.recurring.form;
  if (f === null) return;
  f.error = response.message;
  f.stopping = false;
  // The answer was lost, so nobody knows whether it was saved: the form stays
  // as it is and the list is asked for again. Saving again is safe: a new
  // item carries its draft's id, and the server answers with the one it has.
  if (LOST_ANSWERS.includes(response.error)) { document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } })); return; }
  _repaint();
  if (el('recForm') !== null) el('recForm').scrollIntoView({ block: 'start' });
}

export const RECURRING_CORRECTION_TEXT = 'This was already added the first time, before you changed it. Your changes are still here: press Save changes to apply them.';

// Pure: true when the server answered "already saved" for a new item whose
// form has been changed since it was first sent.
export function recurringCorrectionLost(form, data, sentNow) {
  return data !== null && typeof data === 'object' && data.already_saved === true && typeof data.id === 'string'
    && typeof form.sent === 'string' && form.sent !== sentNow;
}

async function _save() {
  const r = state.recurring;
  const f = r.form;
  if (_sending || f === null || f.draft === null) return;
  const categories = _categories();
  const category = categories.find(row => row.subcategory_key === f.draft.subcategory_key) ?? categories[0];
  const body = recurringBody(f.draft, category, chosenFrequency(r.data.form, f.draft));
  _sending = true;
  // A new item's draft has an id of its own: saved twice (the first answer
  // was lost) it is still one item. What it held the first time is kept, to
  // tell a plain second press from a correction.
  const sentNow = JSON.stringify(body);
  if (f.id === null && (typeof f.requestId !== 'string' || f.requestId === '')) { f.requestId = newRequestId(); f.sent = sentNow; }
  const response = f.id === null
    ? await LedgerAPI.createRecurring({ ...body, request_id: f.requestId })
    : await LedgerAPI.updateRecurring({ id: f.id, expected_updated_at: _item(r.data, f.id).updated_at, ...body });
  _sending = false;
  if (response.ok === true && f.id === null && recurringCorrectionLost(f, response.data, sentNow)) {
    // The first save went through after all: the form becomes an edit of that
    // item, with the changes kept, once the list has it.
    f.id = response.data.id;
    f.requestId = '';
    f.sent = null;
    f.error = RECURRING_CORRECTION_TEXT;
    document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } }));
    return;
  }
  if (response.ok === true) { _saved(response.data.message); return; }
  _refused(response);
}

// Opens Transactions on the month of the transaction that stands for this
// occurrence, with that row open. Which month and which row are the server's.
function _show(key) {
  const row = state.recurring.data.rows.find(entry => entry.key === key);
  const show = row === undefined ? null : row.show;
  if (show === null || typeof show !== 'object' || typeof show.section !== 'string' || typeof show.open !== 'string') return;
  // The whole month, unfiltered, so the row is in it.
  state.transactions = { ...state.transactions, status: 'idle', data: null, message: '', open: null, deleting: null, kind: '', q: '', sub: '', who: '', group: '', via: false, span: '', openNext: show.open };
  focusNext('.row.tap' + byAttr('data-open', show.open), { scroll: true });
  if (typeof show.month === 'string' && show.month !== '' && show.month !== state.month) { state.month = show.month; document.dispatchEvent(new CustomEvent('lg:month')); }
  document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: show.section } }));
}

// The actions a row of the month can carry of its own (the server's `acts`).
const _OCCURRENCE = ['skip', 'unskip', 'unlink'];

// Skip one occurrence, expect it again, or say the transaction found for it
// is not this one. The server's sentence is shown, with its Undo where it
// sends one: after a skip the occurrence is expected again, after "Not this
// one" the transaction stands for it again (`back`).
async function _occurrence(act, id, date, back = null) {
  if (_sending) return;
  _sending = true;
  const response = back !== null ? await back()
    : act === 'skip' ? await LedgerAPI.skipRecurring(id, date)
    : act === 'unlink' ? await LedgerAPI.unlinkRecurring(id, date)
    : await LedgerAPI.unskipRecurring(id, date);
  _sending = false;
  // The keyboard goes back to the row it was used on.
  focusNext('.row.tap' + byAttr('data-open', id + ':' + date));
  if (response.ok !== true) {
    // Changed somewhere else, or no longer what the screen shows: say so and show what is there now.
    showMsg(response.message, 'warn');
    document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } }));
    return;
  }
  const undo = back === null && (act === 'skip' || act === 'unlink') ? response.data.undo ?? null : null;
  const transactionId = response.data.transaction_id;
  const run = act === 'skip' ? () => _occurrence('unskip', id, date)
    : typeof transactionId === 'string' && transactionId !== '' ? () => _occurrence('rematch', id, date, () => LedgerAPI.rematchRecurring(id, transactionId)) : null;
  showMsg(response.data.message, 'success', run !== null && undo !== null && typeof undo === 'object' && typeof undo.label === 'string' && undo.label !== ''
    ? { label: undo.label, seconds: undo.seconds, run } : null);
  document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } }));
}

async function _stop() {
  const r = state.recurring;
  const f = r.form;
  if (_sending || f === null || f.id === null) return;
  _sending = true;
  const response = await LedgerAPI.stopRecurring(f.id, _item(r.data, f.id).updated_at);
  _sending = false;
  if (response.ok === true) { _saved(response.data.message); return; }
  _refused(response);
}

// ── Events ────────────────────────────────────────────────────────────────────

function _attachEvents() {
  const root = el('recRoot');

  root.addEventListener('click', e => {
    const r = state.recurring;
    const b = e.target.closest('button');
    if (b !== null && b.id === 'recRetry') { _load(); return; }
    if (r.status !== 'ok') return;
    _capture();
    if (b !== null) {
      if (b.dataset.go !== undefined) { document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: b.dataset.go } })); return; }
      if (b.id === 'recAdd' || b.dataset.add !== undefined) { _openForm(null); return; }
      if (b.id === 'recCancel') { r.form = null; _repaint(); return; }
      // (The question takes the keyboard, on Keep; Keep gives it back to the button that asked: 0.50.)
      if (b.id === 'recStop' || b.id === 'recStopNo') { r.form.stopping = b.id === 'recStop'; r.form.error = ''; _repaint(); el(r.form.stopping ? 'recStopNo' : 'recStop')?.focus({ preventScroll: true }); return; }
      if (b.id === 'recStopYes') { _stop(); return; }
      if (b.dataset.confirm !== undefined) { _confirm(b.dataset.confirm); return; }
      if (b.dataset.show !== undefined) { _show(b.dataset.show); return; }
      // Each action a row can carry opens its own form; a new one from the server opens nothing until it has one here.
      if (b.dataset.act === 'edit') _openForm(b.dataset.id);
      if (_OCCURRENCE.includes(b.dataset.act)) _occurrence(b.dataset.act, b.dataset.id, b.dataset.date);
      return;
    }
    if (e.target.closest('.row-acts') !== null) return;
    const row = e.target.closest('.row.tap');
    if (row !== null) _toggle(row.dataset.open);
  });

  // The list of everything keeps its fold through a redraw. `toggle` does not bubble.
  root.addEventListener('toggle', e => { if (e.target.id === 'recAll') state.recurring.allOpen = e.target.open; if (e.target.id === 'recYear') state.recurring.yearOpen = e.target.open; }, true);

  root.addEventListener('submit', e => {
    e.preventDefault();
    const r = state.recurring;
    if (r.status !== 'ok' || r.form === null || r.form.stopping === true || el('recSave') === null || el('recSave').disabled) return;
    _capture();
    _save();
  });

  // Another subcategory, account or frequency changes which fields there are.
  root.addEventListener('change', e => {
    const f = state.recurring.form;
    if (f === null || e.target.closest('#recForm') === null) return;
    const name = e.target.dataset.field;
    if (name === 'end_on') { f.endTouched = true; return; }
    if (!['subcategory_key', 'from', 'to', 'frequency'].includes(name)) return;
    _capture();
    _repaint();
    const field = el(e.target.id);
    if (field !== null) field.focus({ preventScroll: true });
  });

  root.addEventListener('input', e => {
    const f = state.recurring.form;
    if (f !== null && e.target.dataset.field === 'end_on') f.endTouched = true;
    // Every keystroke is in the draft at once: whatever redraws the screen, or
    // locks the app, finds what was typed.
    if (f !== null && e.target.dataset.field !== undefined) _capture();
  });

  root.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (!e.target.classList.contains('row') || !e.target.classList.contains('tap')) return;
    e.preventDefault();
    _capture();
    _toggle(e.target.dataset.open);
  });
}

// ── Loading ───────────────────────────────────────────────────────────────────

async function _load() {
  const ticket = ++_ticket;
  state.recurring = { ...state.recurring, status: 'loading', data: null, message: '' };
  _repaint();
  // A failed load of the lists is tried again with the screen.
  if (state.options.status === 'failed') state.options.status = 'idle';
  const [response, options] = await Promise.all([LedgerAPI.viewRecurring(state.month ?? ''), loadOptions()]);
  // The month was changed while this was on its way: the newer request draws the screen.
  if (ticket !== _ticket) return;
  const data = response.ok === true ? response.data : null;
  const problem = response.ok !== true ? response.message : !recurringReadable(data) ? UNREADABLE
    : options.status !== 'ok' ? options.message : !Array.isArray(options.data.add_form?.categories) || !Array.isArray(options.data.add_form?.accounts) ? UNREADABLE : '';
  state.recurring = problem === ''
    ? { ...state.recurring, status: 'ok', data, message: '' }
    // A form that is open stays in hand: it is shown again when the list is.
    : { ...state.recurring, status: 'failed', data: null, message: problem };
  _repaint();
}

// The answer may arrive after the user has moved to another section.
function _repaint() {
  if (state.section === 'recurring' && _mount !== null) draw('recurring', renderRecurring, _mount);
}
