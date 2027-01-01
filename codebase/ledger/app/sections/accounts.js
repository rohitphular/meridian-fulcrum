import { menuShown, pressMenu } from '../core/row-menu.js';
import { state } from '../core/state.js';
import { draw, fill, focusNext } from '../core/paint.js';
import { LedgerAPI, LOST_ANSWERS } from '../core/api.js';
import { el, esc, maxLength } from '../core/utils.js';
import { newRequestId } from './add.js';
import { startReconcile } from './reconcile.js';
import { importButton } from './import-table.js';
import { loadOptions } from '../core/options.js';
import { cardHead, badge, badges, pageHead, statStrip, card, chip, message, emptyState, button, icon, showMsg, meterCard, warning } from '../core/ui.js';
import { projectField } from './project-field.js';
import { trailOf, trailFromHome } from '../core/trail.js';

let _mount = null;
// A change is on its way: nothing else is sent until it is answered, however the form is submitted (a second click, the Enter key).
let _sending = false;

// The same form is opened from Debts, for a new debt and to change one (0.77): it is drawn there, and `from` says so. Opened on Accounts, one that was left
// half typed there is the form of any account.
const _onDebts = () => state.section === 'debts';

// Asked for by Debts: `title` heads the screen, `add` is the button of a new one.
// The form opens as soon as the accounts and the lists are here.
export function askDebtForm(id, title, add) {
  state.accounts.want = { id, title, add };
}

// True while Debts shows the form, or waits for it. The one asked for is opened here once it can be.
export function debtFormOpen() {
  const a = state.accounts;
  const want = a.want ?? null;
  if (want !== null && a.status === 'ok') {
    if (state.options.status !== 'ok') a.status = 'idle';
    else {
      a.want = null;
      if (want.id === null || _account(want.id) !== undefined) { _newForm(want.id, { from: 'debts', title: want.title, add: want.add }); focusNext('#aName'); }
    }
  }
  if (a.form?.from === 'debts' && a.form.id !== null && a.status === 'ok' && _account(a.form.id) === undefined) a.form = null;
  return (a.want ?? null) !== null || a.form?.from === 'debts';
}

export function renderAccounts(mount) {
  _mount = mount;
  if (!_onDebts()) { state.accounts.want = null; if (state.accounts.form?.from === 'debts') state.accounts.form.from = ''; }
  mount.innerHTML = `<div id="accRoot">${_page()}</div>`;
  // (While it waits, the list of Debts may be kept on screen: core/paint.js.)
  if (el('accRoot') !== null) _attachEvents();
  if (state.accounts.status === 'idle') _load();
}

// ── Pure pieces (tested without a page) ───────────────────────────────────────

// The subtype's entry in the form options, or null for one the lists no longer carry.
export function findSubtype(types, subtypeKey) {
  for (const type of types) {
    const subtype = type.subtypes.find(s => s.subtype_key === subtypeKey);
    if (subtype !== undefined) return { ...subtype, opening_hint: type.opening_hint };
  }
  return null;
}

// What a save sends: the account fields, and only the terms on screen for its
// type. A term typed under another type stays in the draft and is not sent.
export function accountBody(draft, termKeys) {
  const terms = {};
  termKeys.forEach(key => { terms[key] = draft.terms[key] ?? ''; });
  return {
    name: draft.name,
    institution: draft.institution,
    subtype_key: draft.subtype_key,
    currency_code: draft.currency_code,
    tracking_from: draft.tracking_from,
    opening_balance: draft.opening_balance,
    ownership_percent: draft.ownership_percent,
    ...(draft.project_id === undefined ? {} : { project_id: draft.project_id }),
    terms,
  };
}

// ── Markup ────────────────────────────────────────────────────────────────────

const _formOptions = () => state.options.data.account_form;
const _account = id => state.accounts.data.groups.flatMap(group => group.accounts).find(row => row.id === id);

function _page() {
  const a = state.accounts;
  const debt = !_onDebts() ? null : a.form?.from === 'debts' ? a.form : a.want;
  const waiting = debt === null ? pageHead('Accounts') : pageHead(debt.title, '', '', trailOf('debts', [{ label: debt.title }]));
  if (a.status === 'failed') {
    return waiting + card('', message('err', a.message) + button('Try again', { id: 'accRetry', iconName: 'sync', variant: 'primary' }));
  }
  if (a.status !== 'ok') return (debt === null ? pageHead('Accounts', '', '', trailFromHome(state, 'accounts', 'Accounts')) : waiting) + card('', '<p class="mut" role="status">Loading accounts…</p>');
  // A form kept across a reload (after sign-in) whose account has gone is put away.
  if (a.form !== null && a.form.id !== null && _account(a.form.id) === undefined) a.form = null;
  if (a.valuing !== null && _account(a.valuing.id) === undefined) a.valuing = null;
  const d = a.data;
  // The server names the main button and says what stands under the title.
  const add = d.add_action;
  // The form of an account (0.55) is a place below Accounts: its name is the title, the trail the way back.
  if (a.form !== null) {
    const row = a.form.id === null ? null : _account(a.form.id);
    const title = debt !== null ? debt.title : row === null ? d.form.new_title : fill(d.form.edit_title, { name: row.name });
    const key = debt !== null ? 'debts' : 'accounts';
    return pageHead(title, '', '', trailOf(key, row === null ? [{ label: title }] : [{ label: row.name, go: key + ':open:' + row.id }, { label: title }])) + _form();
  }
  // The title with the main button and then Import beside it (gone while the form is
  // open); net worth and the three totals in one strip; then the groups, and
  // under them the closed accounts, folded.
  return pageHead('Accounts', d.sub,
    a.form === null ? button(add.label, { id: 'accAdd', iconName: add.icon, variant: 'primary' }) + importButton(a.data.import_action) : '', trailFromHome(state, 'accounts', 'Accounts'))
    + (d.note === '' ? '' : warning(d.note, d.note_link))
    + statStrip([{ label: d.net_worth.label, text: d.net_worth.text, icon: d.net_worth.icon }, ...d.groups.map(g => ({ label: g.type_value, text: g.total_text, icon: g.type_icon }))], { className: 'acc-strip' })
    + (a.form === null ? '' : _form())
    + (d.count === 0 ? (a.form === null ? card('', emptyState('wallet', d.empty_text, button(add.label, { iconName: add.icon, data: { add: 'account' } }))) : '') : `<div class="acc-two"><div class="cols">${d.groups.map(_group).join('')}</div>${_side(d.side)}</div>`)
    + _closed(d.closed);
}

// The small cards beside the groups (0.48), each the server's: what is owned by group and by currency, what is owed.
const _side = side => (Array.isArray(side) && side.length > 0 ? `<div class="acc-side">${side.map(meterCard).join('')}</div>` : '');

// The closed accounts, as the server lists them: folded until asked for. A row
// opens to the one thing it offers (Reopen), or to the server's reason why not.
function _closed(closed) {
  if (closed.accounts.length === 0) return '';
  const a = state.accounts;
  return `<details class="card fold" id="accClosed"${a.closedOpen === true ? ' open' : ''}><summary>${esc(closed.title)} ${badge(closed.count_text)}</summary>`
    + `<p class="hint acc-closed-hint">${esc(closed.hint)}</p><div class="list">${closed.accounts.map(row => _closedRow(row, closed.action)).join('')}</div></details>`;
}

function _closedRow(row, action) {
  const a = state.accounts;
  const open = a.open === row.id, menu = menuShown(a, row.id);
  const acts = (typeof a.closedError === 'string' && a.closedError !== '' && a.closedErrorId === row.id ? message('err', a.closedError) : '')
    + (row.reopen.allowed === true ? '' : `<span class="hint" id="accReopenWhy">${esc(row.reopen.reason)}</span>`)
    + `<button type="button" data-act="${esc(action.key)}" data-id="${esc(row.id)}"${row.reopen.allowed === true ? '' : ' disabled aria-describedby="accReopenWhy"'}>${icon(action.icon)}${esc(action.label)}</button>`
    + _buttons(row.id, Array.isArray(a.data.closed.actions) ? a.data.closed.actions : []);
  return `<div class="row tap${open ? ' open' : ''}" data-open="${esc(row.id)}" role="button" tabindex="0" aria-expanded="${menu}">`
    + chip(row.icon)
    + `<div class="body"><div class="t">${esc(row.name)}</div><div class="m">${esc(row.line)}</div></div><span class="more">${icon('more')}</span></div>`
    + (menu ? `<div class="row-acts">${acts}</div>` : '');
}

function _group(group) {
  return `<div class="card">${cardHead(group.type_value, { iconName: typeof group.type_icon === 'string' ? group.type_icon : '', meta: typeof group.heading_text === 'string' ? group.heading_text : group.total_text })}`
    + (group.accounts.length === 0 ? `<p class="mut acc-none">${esc(group.empty_text)}</p>` : group.accounts.map(_row).join('')) + '</div>';
}

function _row(row) {
  const a = state.accounts;
  const valuing = a.valuing !== null && a.valuing.id === row.id;
  const open = a.open === row.id || valuing, menu = menuShown(a, row.id) || valuing;
  const flags = badges(row.flags);
  return `<div class="row tap${open ? ' open' : ''}" data-open="${esc(row.id)}" role="button" tabindex="0" aria-expanded="${menu}">`
    + chip(row.icon)
    + `<div class="body"><div class="t">${esc(row.name)}</div><div class="m">${esc(row.line)}</div>${_reconciled(row)}${flags === '' ? '' : `<div class="fl">${flags}</div>`}</div>`
    + `<div class="amt${row.alert === true ? ' neg' : ''}">${esc(row.value_text)}${row.small_text === '' ? '' : `<small>${esc(row.small_text)}</small>`}</div><span class="more">${icon('more')}</span></div>`
    + (menu ? `<div class="row-acts">${valuing ? _valuation() : _actions(row)}</div>` : '');
}

// What the server says about the account's latest reconciliation, in its
// words and its tone: a line of its own, so a long sentence wraps.
function _reconciled(row) {
  const note = row.reconcile;
  if (note === null || typeof note !== 'object' || typeof note.text !== 'string' || note.text === '') return '';
  return `<div class="m acc-rec${note.tone === 'warn' ? ' warn' : ''}">${note.tone === 'warn' ? icon('alert') : icon('check')}<span>${esc(note.text)}</span></div>`;
}

const _actions = row => _buttons(row.id, row.actions);
const _buttons = (id, keys) => state.accounts.data.actions.filter(action => keys.includes(action.key)).map(action =>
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

// A list of { value, label } as options. A stored value the list no longer
// carries (a retired type or currency) is kept as an option of its own.
function _options(options, value, label) {
  const all = value === '' || options.some(o => o.value === value) ? options : [{ value, label }, ...options];
  return all.map(o => `<option value="${esc(o.value)}"${o.value === value ? ' selected' : ''}>${esc(o.label)}</option>`).join('');
}

function _termField(field, draft) {
  const id = 't_' + field.key;
  const value = draft.terms[field.key] ?? '';
  const control = Array.isArray(field.options)
    ? `<select id="${esc(id)}" data-term="${esc(field.key)}">${_options(field.options, value, value)}</select>`
    : `<input id="${esc(id)}" data-term="${esc(field.key)}" autocomplete="off" ${field.input === 'date' ? 'type="date"' : `inputmode="${field.input === 'integer' ? 'numeric' : 'decimal'}"`} value="${esc(value)}">`;
  return `<div class="field"><label for="${esc(id)}">${esc(field.label)}</label>${control}</div>`;
}

function _form() {
  const f = state.accounts.form;
  const o = _formOptions();
  const d = f.draft;
  const row = f.id === null ? null : _account(f.id);
  const locked = row === null ? [] : row.locked_fields;
  const lock = name => (locked.includes(name) ? ' disabled' : '');
  const reason = name => (locked.includes(name) ? `<span class="hint">${esc(row.locked_reason)}</span>` : '');
  const subtype = findSubtype(o.types, d.subtype_key);
  const known = subtype !== null;
  const termFields = known ? o.term_fields.filter(field => subtype.term_fields.includes(field.key)) : [];
  const types = (known || d.subtype_key === '' ? '' : `<option value="${esc(d.subtype_key)}" selected>${esc(d.subtype_value ?? d.subtype_key)}</option>`)
    + (_onDebts() ? o.types.filter(type => type.type_key === o.debt.type_key) : o.types).map(type => `<optgroup label="${esc(type.type_value)}">${type.subtypes.map(s => `<option value="${esc(s.subtype_key)}"${s.subtype_key === d.subtype_key ? ' selected' : ''}>${esc(s.subtype_value)}</option>`).join('')}</optgroup>`).join('');
  // The form's own words and the question before closing are the server's.
  // An account that cannot be closed now says why, in the server's sentence,
  // and its Close button is off: the rule is told before anything is asked.
  const w = state.accounts.data.form;
  const c = state.accounts.data.close_form;
  const closable = row !== null && row.close.allowed === true;
  const ends = f.closing === true
    ? `<span class="acc-ask">${esc(c.ask)}</span>${button(c.yes_label, { id: 'accCloseYes', iconName: 'check', variant: 'danger' })}${button(c.no_label, { id: 'accCloseNo', iconName: 'x' })}`
    : `<button type="submit" class="primary" id="accSave">${icon('check')}${esc(f.id !== null ? w.save_label : _onDebts() ? f.add : w.add_label)}</button>${button(w.cancel_label, { id: 'accCancel', iconName: 'x' })}`
      + (f.id === null ? '' : `<span class="acc-end"><button type="button" id="accClose"${closable ? '' : ' disabled aria-describedby="accCloseWhy"'}>${icon('stop')}${esc(c.label)}</button></span>`);
  const why = f.id === null || closable || f.closing === true ? '' : `<span class="hint" id="accCloseWhy">${esc(row.close.reason)}</span>`;

  return `<form class="card acc-form form-card" id="accForm" novalidate autocomplete="off">`
    + (f.error === '' ? '' : message('err', f.error))
    + '<div class="form">'
    + `<div class="field"><label for="aName">Name</label><input id="aName" data-field="name"${maxLength(state.options.data.limits, 'name')} value="${esc(d.name)}"></div>`
    + `<div class="field"><label for="aInst">Institution</label><input id="aInst" data-field="institution"${maxLength(state.options.data.limits, 'institution')} value="${esc(d.institution)}" placeholder="Who holds it, or who you owe"></div>`
    + `<div class="field"><label for="aSub">Type</label><select id="aSub" data-field="subtype_key"${lock('subtype_key')}>${types}</select>${reason('subtype_key')}</div>`
    + `<div class="field"><label for="aCcy">Currency</label><select id="aCcy" data-field="currency_code"${lock('currency_code')}>${_options(o.currencies, d.currency_code, d.currency_code)}</select>${reason('currency_code')}</div>`
    + `<div class="field"><label for="aFrom">Tracking from</label><input id="aFrom" data-field="tracking_from" type="date" max="${esc(state.accounts.data.today)}" value="${esc(d.tracking_from)}"><span class="hint">${esc(o.tracking_hint)}</span></div>`
    + `<div class="field"><label for="aOpen">Opening balance</label><input id="aOpen" data-field="opening_balance" value="${esc(d.opening_balance)}"><span class="hint">${esc(known ? subtype.opening_hint : '')}</span></div>`
    + `<div class="field"><label for="aOwn">Your share (%)</label><input id="aOwn" data-field="ownership_percent" inputmode="decimal" value="${esc(d.ownership_percent)}"><span class="hint">${esc(o.ownership_hint)}</span></div>`
    + projectField(o.project, 'aProject', d.project_id)
    + (termFields.length === 0 ? '' : `<div class="field wide acc-terms"><h2>Terms</h2><span class="hint">${esc(subtype.terms_hint)}</span></div>${termFields.map(field => _termField(field, d)).join('')}`)
    + `<div class="field wide"><div class="ctl">${ends}</div>${why}</div>`
    + '</div></form>';
}

// ── Typed values ──────────────────────────────────────────────────────────────

// Copies what is in the fields into the drafts, so a redraw (a change of type,
// a refused save, a tapped row) never loses what was typed.
function _capture() {
  const a = state.accounts;
  const root = el('accRoot');
  if (root === null) return;
  if (a.form !== null && el('accForm') !== null) {
    root.querySelectorAll('[data-field]').forEach(input => { a.form.draft[input.dataset.field] = input.value.trim(); });
    root.querySelectorAll('[data-term]').forEach(input => { a.form.draft.terms[input.dataset.term] = input.value.trim(); });
  }
  if (a.valuing !== null && el('valValue') !== null) {
    a.valuing.valued_on = el('valOn').value;
    a.valuing.value = el('valValue').value.trim();
  }
}

function _newForm(id, more = {}) {
  const a = state.accounts;
  const row = id === null ? null : _account(id);
  const draft = row === null
    ? { name: '', institution: '', tracking_from: a.data.today, ..._formOptions().defaults, ...(more.from === 'debts' ? { subtype_key: _formOptions().debt.subtype_key } : {}), terms: {} }
    : { ...row.form, terms: { ...row.form.terms } };
  // A new account's draft has an id of its own, sent with the save: the same
  // draft saved twice (its first answer was lost) is one account.
  a.form = { id, draft, error: '', closing: false, requestId: id === null ? newRequestId() : '', ...more };
  a.valuing = null;
}

function _openForm(id) {
  _newForm(id);
  _repaint();
  el('accForm').scrollIntoView({ block: 'start' });
  el('aName').focus({ preventScroll: true });
}

function _toggle(id) {
  const a = state.accounts;
  pressMenu(a, id);
  a.valuing = null;
  a.closedError = '';
  _repaint();
  // The list was redrawn: put the keyboard back on the row that was used.
  const row = [...el('accRoot').querySelectorAll('.row.tap')].find(r => r.dataset.open === id);
  if (row !== undefined) row.focus({ preventScroll: true });
}

// ── Saving ────────────────────────────────────────────────────────────────────

function _saved(text) {
  showMsg(text);
  document.dispatchEvent(new CustomEvent('lg:reload'));
}

function _refused(target, response) {
  target.error = response.message;
  if (LOST_ANSWERS.includes(response.error)) { _lost(target); return; }
  // Changed in another tab or on another device: the list here is old, and
  // saving again from it would be refused for ever. The form keeps what was
  // typed and the list is asked for again, so the next save starts from the
  // account as it is now.
  if (response.error === 'stale_write') { document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } })); return; }
  _repaint();
}

// Pure: true when the list now has an account with the name the new-account
// form holds, so a save whose answer was lost did go through.
export function accountExists(data, name) {
  const wanted = String(name ?? '').trim().toLowerCase();
  return wanted !== '' && data.groups.some(group => group.accounts.some(row => String(row.name).trim().toLowerCase() === wanted));
}

// The answer to a change was lost, so nobody knows whether it was saved. The
// form stays as it is and everything is asked for again; when the list is
// back (_load), a new account that is now in it is reported as saved instead
// of being refused for its name on the next try.
function _lost(target) {
  target.recheck = true;
  document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } }));
}

async function _save() {
  const f = state.accounts.form;
  if (_sending || f === null) return;
  const subtype = findSubtype(_formOptions().types, f.draft.subtype_key);
  const body = accountBody(f.draft, subtype === null ? [] : subtype.term_fields);
  _sending = true;
  const response = f.id === null
    ? await LedgerAPI.createAccount({ ...body, request_id: f.requestId })
    : await LedgerAPI.updateAccount({ id: f.id, updated_at: _account(f.id).updated_at, ...body });
  _sending = false;
  if (response.ok === true) { _saved(response.data.message); return; }
  _refused(f, response);
  if (el('accForm') !== null) el('accForm').scrollIntoView({ block: 'start' });
}

async function _close() {
  const f = state.accounts.form;
  if (_sending || f === null) return;
  _sending = true;
  const response = await LedgerAPI.closeAccount(f.id, _account(f.id).updated_at);
  _sending = false;
  if (response.ok === true) { _saved(response.data.message); return; }
  f.closing = false;
  _refused(f, response);
  if (el('accForm') !== null) el('accForm').scrollIntoView({ block: 'start' });
}

// Opens a closed account again. A refusal is the server's sentence in the row,
// and the list is asked for again when it was out of date.
async function _reopen(id) {
  const a = state.accounts;
  const row = a.data.closed.accounts.find(entry => entry.id === id);
  if (_sending || row === undefined || row.reopen.allowed !== true) return;
  _sending = true;
  const response = await LedgerAPI.reopenAccount(id, row.updated_at);
  _sending = false;
  if (response.ok === true) { _saved(response.data.message); return; }
  if (response.error === 'stale_write' || response.error === 'account_not_found' || response.error === 'account_not_closed' || LOST_ANSWERS.includes(response.error)) {
    showMsg(response.message, 'warn');
    document.dispatchEvent(new CustomEvent('lg:reload'));
    return;
  }
  a.closedError = response.message;
  a.closedErrorId = id;
  _repaint();
}

async function _saveValuation() {
  const v = state.accounts.valuing;
  if (_sending || v === null) return;
  _sending = true;
  const response = await LedgerAPI.createValuation({ account_id: v.id, valued_on: v.valued_on, value: v.value });
  _sending = false;
  if (response.ok === true) { _saved(response.data.message); return; }
  _refused(v, response);
}

// ── Events ────────────────────────────────────────────────────────────────────

function _attachEvents() {
  const root = el('accRoot');

  root.addEventListener('click', e => {
    const a = state.accounts;
    const b = e.target.closest('button');
    if (b !== null && b.id === 'accRetry') { _load(); return; }
    if (a.status !== 'ok') return;
    _capture();
    // `toggle` comes a moment after the fold moves: a row tapped in that moment redraws from the fold as it is.
    const fold = el('accClosed');
    if (typeof fold?.open === 'boolean') a.closedOpen = fold.open;
    if (b !== null) {
      if (b.id === 'accAdd' || b.dataset.add !== undefined) { _openForm(null); return; }
      if (b.dataset.go !== undefined) { document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: b.dataset.go } })); return; }
      if (b.id === 'accCancel') { a.form = null; _repaint(); return; }
      // The question is asked only of an account the server says can be closed.
      if (b.id === 'accClose' && _account(a.form.id).close.allowed !== true) return;
      // The question takes the keyboard, on the answer that changes nothing; that answer gives it back to the button that asked (0.50).
      if (b.id === 'accClose' || b.id === 'accCloseNo') { a.form.closing = b.id === 'accClose'; a.form.error = ''; _repaint(); el(a.form.closing ? 'accCloseNo' : 'accClose')?.focus({ preventScroll: true }); return; }
      if (b.id === 'accCloseYes') { _close(); return; }
      if (b.id === 'valSave') { _saveValuation(); return; }
      if (b.id === 'valCancel') { a.valuing = null; _repaint(); return; }
      if (b.dataset.act !== undefined) {
        // Each action a row can carry opens its own form; a new one from the server opens nothing until it has one here.
        if (b.dataset.act === 'edit') { _openForm(b.dataset.id); return; }
        if (b.dataset.act === a.data.closed.action.key) { _reopen(b.dataset.id); return; }
        // An action that names a screen of its own opens it for this account.
        const action = a.data.actions.find(entry => entry.key === b.dataset.act);
        if (b.dataset.act === 'reconcile' && typeof action?.section === 'string') {
          startReconcile(state, b.dataset.id);
          document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: action.section } }));
          return;
        }
        // Its link takes the account's id: Transactions, narrowed to this one (0.74).
        if (b.dataset.act === 'transactions' && typeof action?.section === 'string') { document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: action.section + b.dataset.id } })); return; }
        if (b.dataset.act === 'valuation') { a.valuing = { id: b.dataset.id, valued_on: a.data.today, value: '', error: '' }; _repaint(); el('valValue').focus(); return; }
      }
      return;
    }
    if (e.target.closest('.row-acts') !== null) return;
    const row = e.target.closest('.row.tap');
    if (row !== null) _toggle(row.dataset.open);
  });

  root.addEventListener('submit', e => {
    e.preventDefault();
    const a = state.accounts;
    if (a.status !== 'ok' || a.form === null || a.form.closing === true) return;
    _capture();
    _save();
  });

  // The list of closed accounts keeps its fold through a redraw. `toggle` does not bubble.
  root.addEventListener('toggle', e => { if (e.target.id === 'accClosed') state.accounts.closedOpen = e.target.open; }, true);

  // Every keystroke is in the draft at once: whatever redraws the screen, or
  // locks the app, finds what was typed.
  root.addEventListener('input', () => { if (state.accounts.status === 'ok') _capture(); });

  // A change of type redraws the Terms group and the opening-balance hint.
  root.addEventListener('change', e => {
    if (e.target.id !== 'aSub') return;
    _capture();
    _repaint();
    el('aSub').focus({ preventScroll: true });
  });

  root.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.target.id === 'valValue' || e.target.id === 'valOn')) { e.preventDefault(); _capture(); _saveValuation(); return; }
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (!e.target.classList.contains('row') || !e.target.classList.contains('tap')) return;
    e.preventDefault();
    _capture();
    _toggle(e.target.dataset.open);
  });
}

// ── Loading ───────────────────────────────────────────────────────────────────

const UNREADABLE = 'The server sent an answer the app could not read. Try again.';

async function _load() {
  state.accounts.status = 'loading';
  _repaint();
  // A failed load of the lists is tried again with the screen.
  if (state.options.status === 'failed') state.options.status = 'idle';
  const [response, options] = await Promise.all([LedgerAPI.viewAccounts(), loadOptions()]);
  const data = response.ok === true ? response.data : null;
  const isObject = value => value !== null && typeof value === 'object';
  const readable = isObject(data) && Array.isArray(data.groups) && Array.isArray(data.actions)
    && isObject(data.net_worth) && typeof data.count === 'number' && typeof data.sub === 'string'
    && isObject(data.add_action) && typeof data.add_action.label === 'string' && isObject(data.form) && isObject(data.close_form)
    && data.groups.every(group => Array.isArray(group?.accounts) && group.accounts.every(row => isObject(row) && isObject(row.close)))
    && isObject(data.closed) && isObject(data.closed.action) && Array.isArray(data.closed.accounts) && data.closed.accounts.every(row => isObject(row) && isObject(row.reopen));
  const problem = response.ok !== true ? response.message : !readable ? UNREADABLE : options.status !== 'ok' ? options.message : '';
  const form = state.accounts.form;
  if (problem === '' && form !== null && form.recheck === true) {
    form.recheck = false;
    if (form.id === null && accountExists(data, form.draft.name)) { state.accounts.form = null; showMsg(data.form.added_text); }
  }
  state.accounts = problem === ''
    ? { ...state.accounts, status: 'ok', data, message: '' }
    // A form that is open stays in hand: it is shown again when the list is.
    : { ...state.accounts, status: 'failed', data: null, message: problem };
  _repaint();
}

// The answer may arrive after the user has moved to another section.
function _repaint() {
  if (_onDebts() && _mount !== null) {
    // Put away: Debts is itself again.
    if (debtFormOpen()) draw('debts', renderAccounts, _mount);
    else document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'debts' } }));
    return;
  }
  if (state.section === 'accounts' && _mount !== null) draw('accounts', renderAccounts, _mount);
}
