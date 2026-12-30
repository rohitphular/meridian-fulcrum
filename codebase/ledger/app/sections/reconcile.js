import { state } from '../core/state.js';
import { draw, labelOf, UNREADABLE } from '../core/paint.js';
import { LedgerAPI, LOST_ANSWERS } from '../core/api.js';
import { el, esc } from '../core/utils.js';
import { newRequestId } from './add.js';
import { pageHead, card, message, button, icon, facts, cardHead, disclosure } from '../core/ui.js';
import { trailOf, trailFrom } from '../core/trail.js';

let _mount = null;
let _ticket = 0;

// One account against its statement, opened from an Accounts row. The server
// decides everything: what Ledger held on the date, whether that is the
// statement's balance, what to say about it, which transactions to compare
// and whether it may be recorded. This screen sends the date and the balance
// as they were typed and draws what comes back.
export function renderReconcile(mount) {
  _mount = mount;
  _wire();
  mount.innerHTML = `<div id="recRoot">${_page()}</div>`;
  _attachEvents();
  if (state.reconcile.status === 'idle') { _load(); return; }
  // Back from a screen the comparison sent the user to: it is asked for again.
  if (state.reconcile.status === 'ok') _recheck();
}

// ── Coming back from New transaction ──────────────────────────────────────────

// A comparison that does not match offers New transaction (and Import). The
// form of Transactions goes back to its list when it is saved or cancelled;
// opened from here, it comes back here instead, with the date and the balance
// as they were typed and the comparison asked for again.
//   `away`     the form was opened from this screen and has not been left since
//   `recheck`  the comparison is to be asked for again when the screen is back
// The form says where it goes in two ways (add.js, _leaveEdit): Cancel asks
// for Transactions (lg:open); a save names Transactions as the section and
// asks for everything again (lg:reload). Both are heard here first.

// Pure: the section to open in place of the one asked for, or null.
export function returnFromAdd(s, asked) {
  return s.reconcile.away === true && asked === 'transactions' ? 'reconcile' : null;
}

let _wiredTo = null;   // the document that is listened to: once per page
function _wire() {
  if (typeof document === 'undefined' || typeof document.addEventListener !== 'function' || _wiredTo === document) return;
  _wiredTo = document;
  // Leaving the form any other way (the navigation, Back) ends it.
  document.addEventListener('lg:leave', e => { if (e.detail?.section === 'add') state.reconcile.away = false; });
  // Cancel: the form is on screen and asks for its list.
  document.addEventListener('lg:open', e => {
    if (state.section !== 'add' || e.detail === null || typeof e.detail !== 'object') return;
    const to = returnFromAdd(state, e.detail.section);
    if (to === null) return;
    state.reconcile.away = false;
    e.detail.section = to;
  }, true);
  // Saved: the form has named its list as the section to draw once everything is asked for again.
  document.addEventListener('lg:reload', () => {
    const to = returnFromAdd(state, state.section);
    if (to === null) return;
    state.reconcile.away = false;
    state.section = to;
    try { if (typeof globalThis.history?.replaceState === 'function') globalThis.history.replaceState({ lg: to }, ''); } catch (_) { /* a page that may not touch its history still works */ }
  }, true);
}
// In the browser this is heard before the app's own listeners (main.js, init), which are added later.
_wire();

// Asks for the comparison again, once, when the screen is back with something to compare.
function _recheck() {
  const r = state.reconcile;
  if (r.recheck !== true) return;
  r.recheck = false;
  if (r.balance !== '' && r.done === '') _compare();
}

// ── Pure pieces (tested without a page) ───────────────────────────────────────

const _isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const _text = value => typeof value === 'string';

// What the screen starts as for an account. Opened again for the same
// account, what was typed is still there.
export function startReconcile(s, accountId) {
  const was = s.reconcile;
  const same = was.account === accountId;
  s.reconcile = { status: 'idle', data: null, message: '', account: accountId, date: same ? was.date : null, balance: same ? was.balance : '', replace: false, preview: null, error: '', busy: false, requestId: null, done: '' };
}

// Whether view_reconcile's answer can be drawn.
export function canSetUp(data) {
  return _isObject(data) && _isObject(data.account) && ['title', 'intro', 'check_label', 'again_label'].every(key => _text(data[key]))
    && _isObject(data.date) && ['label', 'value', 'earliest_on', 'latest_on'].every(key => _text(data.date[key]))
    && _isObject(data.balance) && _text(data.balance.label) && _text(data.balance.hint)
    && _isObject(data.back) && _text(data.back.label) && _text(data.back.section)
    && Array.isArray(data.notes) && data.notes.every(note => _isObject(note) && _text(note.text));
}

// Whether preview_reconcile's answer can be drawn.
export function canCompare(data) {
  return _isObject(data) && _text(data.status_text) && _text(data.statement_date) && _text(data.statement_balance) && Array.isArray(data.facts) && data.facts.every(_isObject)
    && Array.isArray(data.rows) && data.rows.every(_isObject) && Array.isArray(data.links) && data.links.every(_isObject) && _isObject(data.start) && _isObject(data.end)
    && (data.replace === null || _isObject(data.replace));
}

// What a comparison sends: the account, and the date and balance as typed.
export function compareBody(r, data) {
  return { account_id: r.account, statement_date: r.date ?? data.date.value, statement_balance: r.balance };
}

// What a save sends: exactly what the comparison on screen was made for,
// whether the server's offer to replace was ticked, and the save's own id.
export function saveBody(r) {
  return { account_id: r.account, statement_date: r.preview.statement_date, statement_balance: r.preview.statement_balance, replace: r.replace === true, request_id: r.requestId };
}

// ── Markup ────────────────────────────────────────────────────────────────────

// The title, one line of facts about the account and, behind the disclosure, what reconciling is (0.48).
function _head(d) {
  // A place below the account it is for (0.55): Accounts, the account, Reconcile.
  const trail = trailOf(d.back.section, [{ label: d.account?.name ?? '', go: d.back.section + ':open:' + (d.account?.id ?? '') }, { label: d.title }]);
  return typeof d.summary === 'string' ? pageHead(d.title, d.summary, '', trail) + disclosure(d.how) : pageHead(d.title, d.intro, '', trail);
}

function _page() {
  const r = state.reconcile;
  const title = r.data?.title ?? labelOf('reconcile');
  const head = pageHead(title, '', '', trailOf('accounts', [{ label: title }]));
  if (r.status === 'failed') return head + card('', message('err', r.message) + button('Try again', { id: 'recRetry', iconName: 'sync', variant: 'primary' }));
  if (r.status !== 'ok') return head + card('', '<p class="mut" role="status">Loading\u2026</p>');
  const d = r.data;
  const back = button(d.back.label, { iconName: 'left', data: { go: d.back.section } });
  if (r.done !== '') {
    return _head(d) + `<div class="card narrow rec">${message('ok', r.done)}<div class="ctl rec-end">${back}${button(d.again_label, { id: 'recAgain', iconName: 'scales' })}</div></div>`;
  }
  return _head(d)
    + `<form class="card narrow form-card rec" id="recForm" novalidate autocomplete="off">${r.error === '' ? '' : message('err', r.error)}`
    + d.notes.map(note => (note.tone === 'warn' ? message('warn', note.text) : `<p class="hint">${esc(note.text)}</p>`)).join('')
    + '<div class="form">'
    + `<div class="field"><label for="recDate">${esc(d.date.label)}</label><input id="recDate" type="date" value="${esc(r.date ?? d.date.value)}" min="${esc(d.date.earliest_on)}" max="${esc(d.date.latest_on)}"></div>`
    + `<div class="field"><label for="recBalance">${esc(d.balance.label)}</label><input id="recBalance" autocomplete="off" value="${esc(r.balance)}"><span class="hint">${esc(d.balance.hint)}</span></div>`
    + `<div class="ctl rec-end rec-bar">${back}<button type="submit" class="primary" id="recCheck"${r.busy ? ' disabled' : ''}>${icon('scales')}${esc(d.check_label)}</button></div>`
    + '</div></form>'
    + (r.preview === null ? '' : _preview(r));
}

function _preview(r) {
  const p = r.preview;
  const replace = p.replace === null ? ''
    : `<label class="rec-check"><input type="checkbox" id="recReplace" aria-describedby="recReplaceHint"${r.replace === true ? ' checked' : ''}><span>${esc(p.replace.label)}</span></label><p class="hint" id="recReplaceHint">${esc(p.replace.hint)}</p>`;
  const links = p.links.map(link => button(link.label, { iconName: link.icon, data: { go: link.section, out: 'compare' } })).join('');
  const save = p.can_save === true ? `<button type="button" class="primary" id="recSave"${r.busy ? ' disabled' : ''}>${icon('check')}${esc(p.save_label)}</button>` : '';
  const edge = line => `<div class="day"><span>${esc(line.label)}</span><span>${esc(line.balance_text)}</span></div>`;
  return `<div class="rec-two"><div class="card narrow rec" id="recResult">${message(p.tone === 'ok' ? 'ok' : 'warn', p.status_text)}`
    + (_text(p.hint) && p.hint !== '' ? `<p class="hint">${esc(p.hint)}</p>` : '')
    + facts(p.facts.map(fact => [fact.label, `<b class="${fact.tone === 'warn' ? 'neg' : ''}">${esc(fact.text)}</b>`]))
    + replace
    + (links === '' && save === '' ? '' : `<div class="ctl rec-end">${links}${save}</div>`)
    + '</div>'
    + `<div class="card narrow rec-list">${cardHead(p.list_title)}`
    + (_text(p.truncated_text) && p.truncated_text !== '' ? `<p class="hint">${esc(p.truncated_text)}</p>` : '')
    + edge(p.start)
    + (p.rows.length === 0 ? `<p class="mut rec-none">${esc(p.empty_text)}</p>` : p.rows.map(_row).join(''))
    + edge(p.end)
    + '</div></div>';
}

function _row(row) {
  return `<div class="row"><div class="body"><div class="t">${esc(row.title)}</div><div class="m">${esc(row.line)}</div></div>`
    + `<div class="amt ${esc(row.tone)}">${esc(row.amount_text)}<small>${esc(row.balance_text)}</small></div></div>`;
}

// ── Loading and sending ───────────────────────────────────────────────────────

function _repaint() {
  if (state.section === 'reconcile' && _mount !== null) draw('reconcile', renderReconcile, _mount);
}

async function _load() {
  const ticket = ++_ticket;
  state.reconcile = { ...state.reconcile, status: 'loading', data: null, message: '' };
  _repaint();
  const response = await LedgerAPI.viewReconcile(state.reconcile.account);
  if (ticket !== _ticket) return;
  const now = state.reconcile;
  state.reconcile = response.ok === true && canSetUp(response.data)
    ? { ...now, status: 'ok', data: response.data, message: '' }
    : { ...now, status: 'failed', data: null, message: response.ok === true ? UNREADABLE : response.message };
  // The draw sees to a comparison that is to be asked for again (renderReconcile).
  _repaint();
}

// Asks the server how the account stands. `refused` is the sentence of a save
// the server has just refused: the comparison is then asked for again, so what
// is on screen is what the server sees now, under that sentence.
async function _compare(refused = '') {
  const r = state.reconcile;
  if (r.busy || r.status !== 'ok') return;
  r.busy = true;
  const response = await LedgerAPI.previewReconcile(compareBody(r, r.data));
  const now = state.reconcile;
  now.busy = false;
  if (response.ok === true && canCompare(response.data)) {
    // A new comparison is a new thing to record: it gets its own id.
    state.reconcile = { ...now, preview: response.data, replace: refused !== '' && now.replace === true && response.data.replace !== null, error: refused, requestId: newRequestId() };
  } else {
    now.preview = null;
    now.error = refused !== '' ? refused : response.ok === true ? UNREADABLE : response.message;
  }
  _repaint();
}

async function _save() {
  const r = state.reconcile;
  if (r.busy || r.preview === null) return;
  r.busy = true;
  const response = await LedgerAPI.saveReconciliation(saveBody(r));
  const now = state.reconcile;
  now.busy = false;
  if (response.ok === true) {
    state.reconcile = { ...now, date: null, balance: '', replace: false, preview: null, error: '', requestId: null, done: response.data.message };
    // The sentence stays on the screen (`done`), so it is not also shown as a passing note.
    document.dispatchEvent(new CustomEvent('lg:reload'));
    return;
  }
  now.error = response.message;
  // The answer was lost, so nobody knows whether it was recorded: everything
  // stays as it is. Recording again sends the same id, and the server answers
  // that it already has it.
  if (LOST_ANSWERS.includes(response.error)) { _repaint(); return; }
  // Refused: what the server compared may no longer be what is on screen.
  await _compare(response.message);
  window.scrollTo(0, 0);
}

// ── Events ────────────────────────────────────────────────────────────────────

function _attachEvents() {
  const root = el('recRoot');

  root.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b === null) return;
    if (b.id === 'recRetry') { _load(); return; }
    if (b.dataset.go !== undefined) {
      // A way out that the comparison offers: back here, it is asked for again;
      // and the form of Transactions comes back here (see _wire).
      if (b.dataset.out !== undefined) { state.reconcile.recheck = true; state.reconcile.away = b.dataset.go === 'add'; }
      document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: b.dataset.go } }));
      return;
    }
    if (b.id === 'recAgain') { state.reconcile.done = ''; _repaint(); return; }
    if (b.id === 'recSave') _save();
  });

  root.addEventListener('submit', e => {
    e.preventDefault();
    _compare();
  });

  // What is typed goes straight into the state. A comparison on screen was
  // made for what was typed before: it is put away until Compare is pressed again.
  root.addEventListener('input', e => {
    const r = state.reconcile;
    if (e.target.id === 'recDate') r.date = e.target.value;
    else if (e.target.id === 'recBalance') r.balance = e.target.value;
    else return;
    if (r.preview !== null || r.error !== '') { r.preview = null; r.error = ''; _repaint(); }
  });

  root.addEventListener('change', e => {
    if (e.target.id === 'recReplace') state.reconcile.replace = e.target.checked === true;
  });
}
