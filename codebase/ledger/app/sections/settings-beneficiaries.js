import { state } from '../core/state.js';
import { tieHints, focusNext, takeFocus, byAttr } from '../core/paint.js';
import { LedgerAPI, LOST_ANSWERS } from '../core/api.js';
import { el, esc, maxLength } from '../core/utils.js';
import { newRequestId } from './add.js';
import { card, chip, message, emptyState, button, icon, showMsg, hideMsg } from '../core/ui.js';

// Settings → the Beneficiaries card: who spending can be for. The rows, the
// fields of the open one (each saved as it is changed), adding and retiring.

let _benSending = false;

// What a change of one field sends: that field alone, and the updated_at the
// row had when it was drawn.
export function beneficiaryBody(row, field, value) {
  return { beneficiary_key: row.beneficiary_key, expected_updated_at: row.updated_at, [field]: value };
}

const _options = (list, value) => list.map(o => `<option value="${esc(o.value)}"${o.value === value ? ' selected' : ''}>${esc(o.label)}</option>`).join('');

// Who spending can be for, as the server sends them. Tapping a row shows its
// fields; each is saved as it is changed. A value that was never set shows as
// the server's words for that, never as a default.
export function beneficiariesCard(b) {
  const title = 'Beneficiaries';
  if (b.status === 'failed') return card(title, message('err', b.message) + button('Try again', { id: 'benRetry', iconName: 'sync', variant: 'primary' }));
  if (b.status !== 'ok') return card(title, '<p class="mut" role="status">Loading beneficiaries…</p>');
  const d = b.data;
  return card(title, `<p class="hint ben-sub">${esc(d.summary)}</p>`
    + (d.rows.length === 0 ? emptyState('users', d.empty_text) : d.rows.map(row => _benRow(b, row)).join(''))
    + `<form class="ben-add" id="benAdd" novalidate autocomplete="off">${b.addError === '' ? '' : message('err', b.addError)}`
    + `<div class="ctl"><input id="benName" aria-label="${esc(d.add.label)}" autocapitalize="words"${maxLength(d.limits, 'name')} placeholder="${esc(d.add.label)}" value="${esc(b.name)}">`
    + `<button type="submit" id="benAddSave">${icon('plus')}${esc(d.add.button)}</button></div></form>`);
}

function _benRow(b, row) {
  const open = b.open === row.beneficiary_key;
  const flags = row.flags.map(flag => `<span class="badge ${esc(flag.tone)}">${esc(flag.label)}</span>`).join('');
  return `<div class="row tap${open ? ' open' : ''}" data-ben="${esc(row.beneficiary_key)}" role="button" tabindex="0" aria-expanded="${open}">`
    + chip(row.icon)
    + `<div class="body"><div class="t">${esc(row.name)}</div><div class="m">${esc(row.line)}</div>${flags === '' ? '' : `<div class="fl">${flags}</div>`}</div></div>`
    + (!open ? '' : row.editable ? _benEdit(b, row) : `<div class="row-acts"><span class="tx-ask">${esc(row.note)}</span></div>`);
}

// The fields of the open row. Each control names its column (data-ben-field).
function _benEdit(b, row) {
  const d = b.data;
  const f = b.draft ?? row.form;
  const pick = (id, field, label, list, hint) => `<div class="field"><label for="${id}">${label}</label><select id="${id}" data-ben-field="${field}">${_options(list, f[field])}</select>${hint === '' ? '' : `<span class="hint">${esc(hint)}</span>`}</div>`;
  const retire = row.retire === null ? ''
    : b.retiring
      ? `<div class="row-acts"><span class="tx-ask">${esc(row.retire.ask)}</span>${button(row.retire.yes, { iconName: 'check', variant: 'danger', data: { benact: 'retire-yes' } })}${button('Keep', { iconName: 'x', data: { benact: 'keep' } })}</div>`
      : `<div class="row-acts">${button(row.retire.label, { iconName: 'stop', data: { benact: 'retire' } })}</div>`;
  return `<div class="pay-edit ben-edit" id="benEdit">${b.error === '' ? '' : message('err', b.error)}<div class="form">`
    + `<div class="field"><label for="benValue">Name</label><input id="benValue" data-ben-field="beneficiary_value" autocapitalize="words" autocomplete="off"${maxLength(d.limits, 'name')} value="${esc(f.beneficiary_value)}"></div>`
    + (row.is_self
      ? `<div class="field"><span class="eyebrow">Relationship</span><p class="ben-fixed">${esc(row.relationship_text)}</p></div>`
      : pick('benRelationship', 'relationship_key', 'Relationship', d.relationships, ''))
    + pick('benDependent', 'is_dependent', 'Dependent', d.yes_no, d.hints.is_dependent)
    + pick('benHousehold', 'is_household', 'Household', d.yes_no, d.hints.is_household)
    + `<div class="field"><label for="benBirth">Birth year</label><input id="benBirth" data-ben-field="birth_year" inputmode="numeric" autocomplete="off" maxlength="4" placeholder="${esc(d.not_set)}" value="${esc(f.birth_year)}"><span class="hint">${esc(d.hints.birth_year)}</span></div>`
    + `</div>${retire}</div>`;
}

const _benFind = key => state.beneficiaries.data.rows.find(row => row.beneficiary_key === key);

// The open row's values as they stand in its fields.
function _benCapture() {
  const draft = {};
  el('benEdit').querySelectorAll('[data-ben-field]').forEach(input => { draft[input.dataset.benField] = input.value.trim(); });
  return draft;
}

function _benPaint() {
  if (state.section !== 'settings' || el('benCard') === null) return;
  el('benCard').innerHTML = tieHints(beneficiariesCard(state.beneficiaries));
  takeFocus(el('benCard'));   // a save said where the keyboard goes
}

function _benToggle(key) {
  const b = state.beneficiaries;
  b.open = b.open === key ? null : key;
  b.draft = null;
  b.error = '';
  b.retiring = false;
  _benPaint();
  const row = [...el('benCard').querySelectorAll('.row.tap')].find(node => node.dataset.ben === key);
  if (row !== undefined) row.focus({ preventScroll: true });
}

// One change at a time. A success says so briefly and loads everything again,
// the row still open; a refusal shows in the row, which keeps what was typed.
async function _benSend(call, field = null) {
  const b = state.beneficiaries;
  const row = _benFind(b.open);
  if (row === undefined || _benSending) return;
  const draft = _benCapture();
  _benSending = true;
  const response = await call(row);
  _benSending = false;
  // The keyboard stays where it is in the open row through the reload: the
  // control the user is on by now (a change is sent as its field is left), or
  // the field that was changed; the row itself when that control is gone.
  const active = document.activeElement;
  const within = active !== null && el('benEdit') !== null && el('benEdit').contains(active);
  const used = !within ? (field === null ? [] : ['#benEdit ' + byAttr('data-ben-field', field)])
    : typeof active.id === 'string' && active.id !== '' ? ['#' + active.id]
    : active.dataset?.benact !== undefined ? ['#benEdit ' + byAttr('data-benact', active.dataset.benact)] : [];
  if (response.ok === true) {
    if (response.data.retired === true) { state.beneficiaries.open = null; state.beneficiaries.draft = null; state.beneficiaries.retiring = false; }
    showMsg(response.data.message);
    focusNext(response.data.retired === true ? '#benName' : [...used, '.row.tap' + byAttr('data-ben', row.beneficiary_key)]);
    // One value was saved; the row is still being worked on. What is typed in
    // its other fields, a question that is open in it ("Retire?") and a name
    // being typed in the add field all stay through the reload.
    document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } }));
    return;
  }
  // Changed somewhere else: show what is there now.
  if (response.error === 'stale_write') { showMsg(response.message, 'warn'); document.dispatchEvent(new CustomEvent('lg:reload')); return; }
  // The answer was lost, so nobody knows whether it was saved: the row stays
  // as it is typed and everything is asked for again.
  if (LOST_ANSWERS.includes(response.error)) { showMsg(response.message, 'warn'); state.beneficiaries.draft = draft; document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } })); return; }
  // The last "Saved." must not sit beside a refusal.
  hideMsg();
  state.beneficiaries.draft = draft;
  state.beneficiaries.error = response.message;
  state.beneficiaries.retiring = false;
  _benPaint();
}

async function _benAdd() {
  const b = state.beneficiaries;
  if (_benSending || el('benName') === null) return;
  b.name = el('benName').value.trim();
  const name = b.name;
  // The name being added has an id of its own, sent with it: added twice (the
  // first answer was lost) it is still one person. Another name is another id.
  if (b.request === null || b.request === undefined || b.request.name !== name) b.request = { id: newRequestId(), name };
  _benSending = true;
  const response = await LedgerAPI.createBeneficiary(name, b.request.id);
  _benSending = false;
  if (response.ok === true) {
    // Typed on while it was saved: only the name that was sent is cleared.
    if (state.beneficiaries.name.trim() === name) state.beneficiaries.name = '';
    state.beneficiaries.request = null;
    showMsg(response.data.message);
    focusNext('#benName');
    document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } }));
    return;
  }
  // The answer was lost: the name stays in the field, and the list is asked
  // for again. If the person is in it by then, that is said (_loadBeneficiaries).
  if (LOST_ANSWERS.includes(response.error)) {
    showMsg(response.message, 'warn');
    state.beneficiaries.recheck = name;
    document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } }));
    return;
  }
  hideMsg();
  state.beneficiaries.addError = response.message;
  _benPaint();
  if (el('benName') !== null) el('benName').focus({ preventScroll: true });
}

function _benReadable(data) {
  return data !== null && typeof data === 'object' && Array.isArray(data.rows) && Array.isArray(data.relationships) && Array.isArray(data.yes_no)
    && data.hints !== null && typeof data.hints === 'object' && data.add !== null && typeof data.add === 'object'
    && data.rows.every(row => Array.isArray(row?.flags) && row.form !== null && typeof row.form === 'object');
}

export async function _loadBeneficiaries() {
  state.beneficiaries = { ...state.beneficiaries, status: 'loading', data: null, message: '' };
  const response = await LedgerAPI.viewBeneficiaries();
  const data = response.ok === true ? response.data : null;
  const now = state.beneficiaries;
  if (_benReadable(data) && typeof now.recheck === 'string') {
    const wanted = now.recheck.toLowerCase();
    if (data.rows.some(row => String(row.name).trim().toLowerCase() === wanted)) {
      if (now.name.trim().toLowerCase() === wanted) now.name = '';
      now.request = null;
      showMsg(now.recheck + ' was added.');
    }
    now.recheck = null;
  }
  state.beneficiaries = _benReadable(data)
    ? { ...now, status: 'ok', data, message: '', open: data.rows.some(row => row.beneficiary_key === now.open) ? now.open : null }
    : { ...now, status: 'failed', data: null, message: response.ok === true ? 'The server sent an answer the app could not read. Try again.' : response.message };
  _benPaint();
}

export function _attachBeneficiaryEvents(root) {
  root.addEventListener('click', e => {
    if (e.target.closest('#benCard') === null) return;
    const b = e.target.closest('button');
    if (b !== null && b.id === 'benRetry') { _loadBeneficiaries(); _benPaint(); return; }
    if (state.beneficiaries.status !== 'ok') return;
    if (b !== null && b.dataset.benact !== undefined) {
      if (b.dataset.benact === 'retire-yes') { _benSend(row => LedgerAPI.retireBeneficiary(row.beneficiary_key, row.updated_at).then(response => (response.ok === true ? { ...response, data: { ...response.data, retired: true } } : response))); return; }
      state.beneficiaries.draft = _benCapture();
      state.beneficiaries.retiring = b.dataset.benact === 'retire';
      _benPaint();
      const next = el('benCard').querySelector(`button[data-benact="${state.beneficiaries.retiring ? 'keep' : 'retire'}"]`);
      if (next !== null) next.focus({ preventScroll: true });
      return;
    }
    if (b !== null) return;
    const row = e.target.closest('.row.tap');
    if (row !== null && row.dataset.ben !== undefined) _benToggle(row.dataset.ben);
  });
  // Every keystroke is in the state at once: whatever redraws the card, or
  // locks the app, finds what was typed.
  root.addEventListener('input', e => {
    if (e.target.id === 'benName') { state.beneficiaries.name = e.target.value; return; }
    if (e.target.dataset.benField !== undefined && el('benEdit') !== null) state.beneficiaries.draft = _benCapture();
  });
  // A field changed: that one value is saved.
  root.addEventListener('change', e => {
    const field = e.target.dataset.benField;
    if (field === undefined) return;
    const value = e.target.value.trim();
    _benSend(row => LedgerAPI.updateBeneficiary(beneficiaryBody(row, field, value)), field);
  });
  root.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (!e.target.classList.contains('row') || e.target.dataset.ben === undefined) return;
    e.preventDefault();
    _benToggle(e.target.dataset.ben);
  });
  root.addEventListener('submit', e => {
    if (e.target.id !== 'benAdd') return;
    e.preventDefault();
    _benAdd();
  });
}
