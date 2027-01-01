import { menuShown, detailsShown, pressMenu, pressDetails, withDots } from '../core/row-menu.js';
import { state } from '../core/state.js';
import { draw, byAttr } from '../core/paint.js';
import { LedgerAPI, LOST_ANSWERS } from '../core/api.js';
import { el, esc } from '../core/utils.js';
import { pageHead, statStrip, card, cardHead, chip, message, emptyState, button, icon, showMsg, disclosure, warning } from '../core/ui.js';
import { nameField, nameList } from '../core/combo.js';
import { trailOf } from '../core/trail.js';
import { newRequestId } from './add.js';

// Answers that mean what is on screen is out of date: it is loaded again.
const GONE = ['stale_write', 'owed_not_found'];
const UNREADABLE = 'The server sent an answer the app could not read. Try again.';

let _mount = null;
let _ticket = 0;
let _sending = false;

// Who owes what, exactly as view_owed sends it: every sum, sentence, date and
// what a form starts from is the server's. Nothing is added up here.
export function renderOwed(mount) {
  _mount = mount;
  _settle();
  mount.innerHTML = `<div id="owedRoot">${owedPage(state.owed)}</div>`;
  _attachEvents();
  if (state.owed.status === 'idle') _load();
}

// ── Pure pieces (tested without a page) ───────────────────────────────────────

const _isItem = one => one !== null && typeof one === 'object' && typeof one.id === 'string' && Array.isArray(one.paid) && Array.isArray(one.actions)
  && one.values !== null && typeof one.values === 'object' && one.repay !== null && typeof one.repay === 'object';

export function owedReadable(data) {
  return data !== null && typeof data === 'object' && typeof data.title === 'string' && typeof data.sub === 'string' && typeof data.note === 'string' && Array.isArray(data.figures)
    && Array.isArray(data.people) && data.people.every(one => one !== null && typeof one === 'object' && Array.isArray(one.items) && one.items.every(_isItem))
    && Array.isArray(data.settled) && data.settled.every(_isItem) && [data.form, data.repay, data.confirm].every(one => one !== null && typeof one === 'object')
    && Array.isArray(data.form.people) && Array.isArray(data.form.currencies) && data.form.blank !== null && typeof data.form.blank === 'object';
}

const _items = d => [...d.people.flatMap(one => one.items), ...d.settled];
const _item = (d, id) => _items(d).find(one => one.id === id);

export function owedPage(s) {
  if (s.status === 'failed') return pageHead('Owed to you') + card('', message('err', s.message) + button('Try again', { id: 'owedRetry', iconName: 'sync', variant: 'primary' }));
  if (s.status !== 'ok') return pageHead('Owed to you') + card('', '<p class="mut" role="status">Loading what is owed to you\u2026</p>');
  const d = s.data;
  if (s.form !== null && (s.form.draft ?? null) !== null) {
    const title = s.form.kind === 'repay' ? d.repay.title : s.form.kind === 'edit' ? d.form.edit_title : d.form.new_title;
    return pageHead(title, '', '', trailOf('owed', [{ label: title }], d.title)) + (s.form.kind === 'repay' ? _repayForm(s.form, d) : _form(s.form, d));
  }
  const add = button(d.add_label, { id: 'owedAdd', iconName: 'plus', variant: 'primary' });
  return pageHead(d.title, d.sub, add)
    + (d.note === '' ? '' : warning(d.note, d.note_link))
    + statStrip(d.figures, { className: 'owed-figures' })
    + disclosure(d.how)
    + (d.people.length === 0 ? card('', emptyState(d.icon, d.empty_text, button(d.add_label, { iconName: 'plus', data: { add: 'owed' } })))
      : d.people.map(one => `<div class="card owed-p">${cardHead(one.name, { meta: one.total_text })}<div class="list">${one.items.map(item => _row(item, s, d)).join('')}</div></div>`).join(''))
    + (d.settled.length === 0 ? '' : `<div class="card">${cardHead(d.settled_title, { meta: String(d.settled.length) })}<div class="list">${d.settled.map(item => _row(item, s, d)).join('')}</div></div>`);
}

function _row(item, s, d) {
  const detailed = item.source !== '' || item.paid.length > 0, open = detailsShown(s, item.id) && detailed, menu = menuShown(s, item.id);
  const row = `<div class="row tap${s.open === item.id ? ' open' : ''}" tabindex="0" role="button" aria-expanded="${detailed ? open : menu}" data-open="${esc(item.id)}"${detailed ? '' : ' data-plain'}>${chip(item.icon)}`
    + `<div class="body"><div class="t">${esc(item.title)}</div>${item.line === '' ? '' : `<div class="m">${esc(item.line)}</div>`}</div>`
    + `<div class="amt">${esc(item.amount_text)}<small>${esc(item.amount_note)}</small></div><span class="more">${icon('more')}</span></div>`;
  return (detailed ? withDots(row, item.title, item.id, menu) : row)
    + (open ? _details(item) : '') + (menu ? _menu(item, s, d) : '');
}

// Opened: where it came from, and what came back so far.
function _details(item) {
  return `<div class="owed-more">${item.source === '' ? '' : `<p class="facts mut">${esc(item.source)}</p>`}`
    + item.paid.map(one => `<div class="owed-back"><span>${esc(one.date_text)}</span><b>${esc(one.text)}</b>${button(one.delete_label, { iconName: 'trash', data: { act: 'unpay', id: one.id } })}</div>`).join('') + '</div>';
}

// What can be done with it, or the question that was asked.
function _menu(item, s, d) {
  const question = `<span class="acc-ask">${esc(d.confirm.text)}</span>${button(d.confirm.yes_label, { iconName: 'trash', variant: 'danger', data: { act: 'delete-yes', id: item.id } })}${button(d.confirm.no_label, { iconName: 'x', data: { act: 'delete-no', id: item.id } })}`;
  return `<div class="row-acts goal-acts">${s.error === '' ? '' : message('err', s.error)}${s.asking === item.id ? question : item.actions.map(one => button(one.label, { iconName: one.icon, data: { act: one.key, id: item.id } })).join('')}</div>`;
}

const _date = (id, field, label, value, f) => `<div class="field"><label for="${id}">${esc(label)}</label><input id="${id}" data-field="${field}" type="date" min="${esc(f.date_min)}" max="${esc(f.date_max)}" value="${esc(value)}"></div>`;
const _amount = (id, label, value) => `<div class="field"><label for="${id}">${esc(label)}</label><input id="${id}" data-field="amount" inputmode="decimal" autocomplete="off" placeholder="0.00" value="${esc(value)}"></div>`;
const _saves = f => `<div class="ctl"><button type="submit" class="primary" id="owedSave">${icon('check')}${esc(f.save_label)}</button>${button(f.cancel_label, { id: 'owedCancel', iconName: 'x' })}</div>`;
const _shell = (form, inside) => `<form class="card acc-form form-card" id="owedForm" novalidate autocomplete="off">${form.error === '' ? '' : message('err', form.error)}<div class="form">${inside}</div></form>`;

function _form(form, d) {
  const f = d.form, v = form.draft;
  return _shell(form, (form.note === '' ? '' : `<div class="field wide full"><span class="hint">${esc(form.note)}</span></div>`)
    + `<div class="field"><label for="owedPerson">${esc(f.person_label)}</label>${nameField('owedPerson', 'owedPeople', v.person, `data-field="person" data-new="" autocapitalize="words" maxlength="${esc(f.person_max)}"`)}${nameList('owedPeople', f.people)}</div>`
    + `<div class="field"><label for="owedReason">${esc(f.reason_label)}</label><input id="owedReason" data-field="reason" autocapitalize="sentences" maxlength="${esc(f.reason_max)}" value="${esc(v.reason)}"></div>`
    + _amount('owedAmount', f.amount_label, v.amount)
    + `<div class="field"><label for="owedCurrency">${esc(f.currency_label)}</label><select id="owedCurrency" data-field="currency_code">${f.currencies.map(code => `<option value="${esc(code)}"${code === v.currency_code ? ' selected' : ''}>${esc(code)}</option>`).join('')}</select></div>`
    + _date('owedDate', 'owed_on', f.date_label, v.owed_on, f)
    + `<div class="field wide">${_saves(f)}</div>`);
}

function _repayForm(form, d) {
  const f = d.repay, v = form.draft;
  return _shell(form, `<div class="field wide full"><span class="hint">${esc(form.note)}</span></div>` + _amount('owedAmount', f.amount_label, v.amount) + _date('owedDate', 'paid_on', f.date_label, v.paid_on, f)
    + `<div class="field wide"><span class="hint">${esc(f.hint)}</span>${_saves(f)}</div>`);
}

// ── The form's state ──────────────────────────────────────────────────────────

// Before the screen is drawn: a form gets what it starts from once the lists
// are there; one about something that is no longer there is put away.
function _settle() {
  const s = state.owed;
  if (s.status !== 'ok' || s.form === null) return;
  const f = s.form, item = f.kind === 'new' ? null : _item(s.data, f.id);
  if (item === undefined) { s.form = null; return; }
  if (f.draft !== null) return;
  const start = f.kind === 'new' && s.from !== '' ? s.data.form.start ?? null : null;
  f.draft = { ...(f.kind === 'new' ? (start?.values ?? s.data.form.blank) : f.kind === 'edit' ? item.values : { amount: item.repay.amount, paid_on: item.repay.paid_on }) };
  f.note = f.kind === 'new' ? start?.note ?? '' : f.kind === 'edit' ? item.source : item.repay.note;
}

function _capture() {
  const f = state.owed.form;
  if (f === null || f.draft === null || el('owedForm') === null) return;
  el('owedForm').querySelectorAll('[data-field]').forEach(input => { f.draft[input.dataset.field] = input.value.trim(); });
}

function _openForm(kind, id = null) {
  Object.assign(state.owed, { from: '', asking: null, error: '', form: { kind, id, draft: null, note: '', error: '', requestId: '' } });
  _repaint();
  el('owedForm')?.scrollIntoView({ block: 'start' });
  el(kind === 'repay' ? 'owedAmount' : 'owedPerson')?.focus({ preventScroll: true });
}

function _toggle(id, menu) {
  (menu ? pressMenu : pressDetails)(state.owed, id);
  Object.assign(state.owed, { asking: null, error: '' });
  _repaint();
  _focus(menu && el('owedRoot').querySelector(`button${byAttr('data-menu', id)}`) !== null ? 'button[data-menu]' : '.row.tap', node => (node.dataset.open ?? node.dataset.menu) === id);
}

const _focus = (selector, is) => [...el('owedRoot').querySelectorAll(selector)].find(is)?.focus({ preventScroll: true });

// ── Saving ────────────────────────────────────────────────────────────────────

const _reload = detail => document.dispatchEvent(new CustomEvent('lg:reload', detail === undefined ? undefined : { detail }));

async function _save() {
  const f = state.owed.form;
  if (_sending || f === null || f.draft === null) return;
  _sending = true;
  // Sent twice (the first answer was lost), a new one is still one row.
  if (f.requestId === '') f.requestId = newRequestId();
  const item = f.kind === 'new' ? null : _item(state.owed.data, f.id);
  const response = f.kind === 'new' ? await LedgerAPI.changeOwed('create_owed', { ...f.draft, request_id: f.requestId })
    : f.kind === 'edit' ? await LedgerAPI.changeOwed('update_owed', { id: f.id, expected_updated_at: item.updated_at, ...f.draft })
    : await LedgerAPI.changeOwed('repay_owed', { id: f.id, ...f.draft, request_id: f.requestId });
  _sending = false;
  if (response.ok === true) { showMsg(response.data.message); _reload(); return; }
  if (GONE.includes(response.error)) { showMsg(response.message, 'warn'); _reload(); return; }
  f.error = response.message;
  if (LOST_ANSWERS.includes(response.error)) { _reload({ keepForms: true }); return; }
  _repaint();
  el('owedForm')?.scrollIntoView({ block: 'start' });
}

// What is owed (after its question) or one payback; the toast takes it back.
async function _delete(id, updatedAt) {
  if (_sending) return;
  _sending = true;
  const response = await LedgerAPI.changeOwed('delete_owed', { id, expected_updated_at: updatedAt });
  _sending = false;
  if (response.ok === true) { showMsg(response.data.message, 'success', { label: response.data.undo_label, run: () => _restore(id) }); _reload(); return; }
  if (GONE.includes(response.error) || LOST_ANSWERS.includes(response.error)) { showMsg(response.message, 'warn'); _reload(); return; }
  Object.assign(state.owed, { asking: null, error: response.message });
  _repaint();
}

async function _restore(id) {
  const response = await LedgerAPI.changeOwed('restore_owed', { id });
  showMsg(response.ok === true ? response.data.message : response.message, response.ok === true ? 'success' : 'warn');
  if (response.ok === true) _reload();
}

// ── Events ────────────────────────────────────────────────────────────────────

function _attachEvents() {
  const root = el('owedRoot');

  root.addEventListener('click', e => {
    const s = state.owed, b = e.target.closest('button');
    if (b !== null && b.id === 'owedRetry') { _load(); return; }
    if (s.status !== 'ok') return;
    _capture();
    if (b !== null) {
      if (b.id === 'owedAdd' || b.dataset.add !== undefined) { _openForm('new'); return; }
      if (b.id === 'owedCancel') { Object.assign(s, { form: null, from: '' }); _repaint(); return; }
      if (b.dataset.menu !== undefined) { _toggle(b.dataset.menu, true); return; }
      const { act, id } = b.dataset;
      if (act === 'repay' || act === 'edit') _openForm(act, id);
      // A question takes the keyboard, on the answer that changes nothing.
      if (act === 'delete' || act === 'delete-no') { s.asking = act === 'delete' ? id : null; _repaint(); _focus('button[data-act]', node => node.dataset.id === id && node.dataset.act === (act === 'delete' ? 'delete-no' : 'delete')); }
      if (act === 'delete-yes') _delete(id, _item(s.data, id).updated_at);
      if (act === 'unpay') _delete(id, _items(s.data).flatMap(one => one.paid).find(one => one.id === id).updated_at);
      return;
    }
    const row = e.target.closest('.row.tap');
    if (row !== null) _toggle(row.dataset.open, row.dataset.plain !== undefined);
  });

  root.addEventListener('submit', e => { e.preventDefault(); if (state.owed.status !== 'ok') return; _capture(); _save(); });
  // Every keystroke is in the draft at once: whatever redraws the screen finds what was typed.
  root.addEventListener('input', e => { if (e.target.dataset.field !== undefined) _capture(); });

  root.addEventListener('keydown', e => {
    if ((e.key !== 'Enter' && e.key !== ' ') || !e.target.classList.contains('row') || !e.target.classList.contains('tap')) return;
    e.preventDefault();
    _toggle(e.target.dataset.open, e.target.dataset.plain !== undefined);
  });
}

// ── Loading ───────────────────────────────────────────────────────────────────

async function _load() {
  const ticket = ++_ticket;
  state.owed = { ...state.owed, status: 'loading', data: null, message: '' };
  _repaint();
  const response = await LedgerAPI.viewOwed(state.owed.from);
  if (ticket !== _ticket) return;
  const data = response.ok === true ? response.data : null;
  state.owed = owedReadable(data) ? { ...state.owed, status: 'ok', data, message: '' }
    : { ...state.owed, status: 'failed', data: null, message: response.ok === true ? UNREADABLE : response.message };
  _repaint();
}

// The answer may arrive after the user has moved to another section.
function _repaint() {
  if (state.section === 'owed' && _mount !== null) draw('owed', renderOwed, _mount);
}
