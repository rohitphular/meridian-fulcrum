import { state } from '../core/state.js';
import { draw } from '../core/paint.js';
import { LedgerAPI, LOST_ANSWERS } from '../core/api.js';
import { el } from '../core/utils.js';
import { loadOptions, loadSuggestions } from '../core/options.js';
import { tickedText } from '../core/combo.js';
import { nowIn } from '../core/clock.js';
import { showMsg } from '../core/ui.js';
import { keep, WAITS } from '../core/outbox.js';
import { WORDS, keptText } from '../core/offline.js';
import { newRequestId, draftRequestId, _category, twoCurrencies, rateLine, transactionBody, whenSent, chosenWho, whoChips, toggleWho, whoTicks, whoHint, editDraft, endEdit, endConfirm, rememberSent, correctionLost, correctSaved, CORRECTION_TEXT } from './add-draft.js';
import { payeePrefill, applyPayeeMemory, undoPayeeMemory } from './add-payee.js';
import { takesProject, projectOptions, shownProject, repeatedProject, projectHint, projectReminder } from './project-field.js';
import { suggestList, paintSuggestions, fillWith, undoFill } from './add-suggest.js';
import { _now, UNREADABLE, _page, _stored, _paintPicks, moreSaid } from './add-form.js';

// The form's pieces live beside this file: the draft and what a save sends
// (add-draft.js), what a payee fills in (add-payee.js) and the markup
// (add-form.js). Everything they export is still imported from here.
export {
  newRequestId, draftRequestId, settle, pickList, chosenAccount, chosenSides, twoCurrencies, amountLabel, rateLine, blocked, needsSecond, transactionBody,
  hasWho, chosenWho, sameKeys, whoChips, toggleWho, splitHint, editDraft, endEdit, startConfirm, endConfirm, whenSent,
  draftText, rememberSent, CORRECTION_TEXT, correctionLost, correctSaved,
} from './add-draft.js';
export { payeeList, payeePrefill, whoPrefill, applyPayeeMemory, undoPayeeMemory } from './add-payee.js';
export { filledLine, lastLine } from './add-form.js';

const PAYEE_PAUSE_MS = 350;   // typing stops this long before the server is asked about the name

let _mount = null;
let _payeeTimer = null;
let _payeeTicket = 0;
let _payeeAsked = null;   // the name the hint on screen is about
// The amount takes the keyboard the next time the form for a new entry is
// drawn: when the section is opened, and after a save, for the next entry.
let _wantAmount = true;
let _leaveWired = false;

// One form for everything that can be recorded. It is drawn from get_options
// (`add_form`): the kinds, the subcategories, and for each subcategory the
// accounts its two sides may use. Nothing about eligibility is decided here.
// With `state.add.editing` set it is the same form on a transaction that
// exists: loaded from get_transaction, saved with update_transaction.
export function renderAdd(mount) {
  _mount = mount;
  mount.innerHTML = `<div id="addRoot">${_page()}</div>`;
  if (el('addPicks') !== null) _paintPicks();
  _attachEvents();
  if (!_leaveWired) {
    _leaveWired = true;
    document.addEventListener('lg:leave', e => { if (e.detail?.section === 'add') { _wantAmount = true; state.add.more = false; state.add.allSuggested = false; } });
  }
  _focusAmount();
  if (state.add.editing !== null && state.add.editing.status === 'idle') { _loadEdit(); return; }
  if (state.options.status === 'idle' || state.options.status === 'loading') loadOptions().then(_repaint);
  if (state.add.editing === null && (state.add.confirming ?? null) === null) loadSuggestions().then(paintSuggestions);
}

// Opening the form puts the keyboard in the amount, and so does a save, ready
// for the next entry. Only for a new entry (an edit is opened to change any
// one thing), only once per opening, and never while the category picker is open.
function _focusAmount() {
  const a = state.add;
  if (!_wantAmount) return;
  if (a.editing !== null) { _wantAmount = false; return; }
  const field = el('addAmount');
  if (field === null || a.pick) return;
  _wantAmount = false;
  field.focus({ preventScroll: true });
}

// Repeat (Transactions → a row): a new entry that starts from a transaction
// there is (`transaction`, from get_transaction) with everything it has but
// its date (it is dated when it is saved) and with an id of its own. Its people
// keep their shares while they stay the same people; anyone retired is left out,
// and then the split is the server's even one. Nothing is saved until Save.
export function startRepeat(add, transaction) {
  endEdit(add);
  endConfirm(add);
  const from = editDraft(transaction);
  const people = Array.isArray(transaction.beneficiaries) ? transaction.beneficiaries.filter(person => person !== null && typeof person === 'object') : [];
  const active = people.filter(person => person.is_active !== false);
  add.sub = from.sub;
  add.kind = from.kind;
  if (typeof from.kind === 'string') add.subOf[from.kind] = from.sub;
  add.draft = { ...from.draft, project: repeatedProject(state.options.data?.add_form, from.draft.project), when: '', who: active.length === 0 ? null : active.map(person => person.beneficiary_key) };
  add.split = active.length === 0 || active.length !== people.length ? null
    : { keys: active.map(person => person.beneficiary_key), shares: active.map(person => ({ beneficiary_key: person.beneficiary_key, share_percent: person.share_percent })), text: transaction.split_text ?? '' };
  // Everything was chosen for this entry: its payee fills in nothing.
  add.touched = { sub: true, from: true, to: true };
  add.requestId = newRequestId();
  add.sent = null;
  add.filled = null;
  add.from = null;
  add.lastWhen = '';
  add.pick = false;
  add.q = '';
  add.error = '';
  add.flash = null;
  add.payeeHint = '';
  _wantAmount = true;
}

// ── Typed values ──────────────────────────────────────────────────────────────

// Copies what is in the fields into the draft, so a redraw (a change of kind
// or category, a refused save) never loses what was typed.
function _capture() {
  if (el('addForm') === null) return;
  const d = state.add.draft;
  // Emptied by hand is not "now": it is kept empty, and a save says so.
  let whenEmpty = false;
  el('addForm').querySelectorAll('[data-field]').forEach(input => {
    d[input.dataset.field] = input.value.trim();
    if (input.dataset.field === 'when') whenEmpty = input.value === '';
  });
  d.whenEmpty = whenEmpty;
  if (d.when === _now) d.when = '';   // untouched: it means now, whenever it is saved
}

// Takes the refusal off the screen: what it was about is being corrected.
function _dropError() {
  state.add.error = '';
  const shown = el('addForm')?.querySelector(':scope > .msg.err') ?? null;
  if (shown !== null) shown.remove();
}

function _choose(key, kind) {
  const a = state.add;
  _capture();
  // Another kind or subcategory is another entry.
  if (a.sub !== key || a.kind !== kind) { a.requestId = null; a.from = null; }
  a.kind = kind;
  a.sub = key;
  if (key !== null) a.subOf[kind] = key;
  a.pick = false;
  a.q = '';
  a.error = '';
  _repaint();
}

// The project the server would fill in follows the payee as it is typed, until one is chosen.
function _paintProject() {
  const field = el('addProject');
  if (field === null) return;
  const form = state.options.data.add_form;
  const category = _category(form, state.add.sub);
  if (!takesProject(form, category)) return;
  const shown = shownProject(state.add, form, category);
  if (typeof state.add.draft.project !== 'string') field.innerHTML = projectOptions(form.project, shown);
  // The hint, or the reminder that the category usually has one (0.63).
  const hint = field.parentNode.querySelector('.hint'), said = projectHint(form.project, shown, projectReminder(state.add, category));
  const id = hint === null ? '' : hint.id;
  if (hint === null) field.insertAdjacentHTML('afterend', said); else hint.outerHTML = said;
  if (id !== '' && said !== '') field.parentNode.querySelector('.hint').id = id;
  _paintMore();
}

// What "More details" stands on, said beside it while it is shut (1.1).
function _paintMore() {
  const said = el('addMoreSaid');
  if (said !== null) said.textContent = moreSaid(state.options.data.add_form, _category(state.options.data.add_form, state.add.sub));
}

// ── Payee ─────────────────────────────────────────────────────────────────────

// Something the payee filled in was changed by hand: the line that offered to take it all back goes.
function _dropFilled() {
  state.add.filled = null;
  const line = el('addFilled');
  if (line !== null) line.remove();
}

// The name changed: the hint goes back to the server's standing line when the
// field is empty, and is asked for again once typing pauses.
function _payeeTyped() {
  clearTimeout(_payeeTimer);
  _payeeTicket++;
  const name = el('addPayee').value.trim();
  state.add.draft.payee = name;
  // Another name: what the last one filled in stays, and is no longer offered back.
  if ((state.add.filled ?? null) !== null && state.add.filled.name !== name) { state.add.filled = null; const line = el('addFilled'); if (line !== null) line.remove(); }
  _paintProject();
  if ((state.add.usual ?? null) !== null) { state.add.usual = null; paintSuggestions(); }
  if (name !== '') { _payeeTimer = setTimeout(_matchPayee, PAYEE_PAUSE_MS); return; }
  _payeeAsked = null;
  state.add.payeeHint = '';
  el('addPayeeHint').textContent = '';
}

// Asks the server whether the typed name is a payee it has. The answer is the
// hint, and for a payee used before, what a fresh form starts from. A failed
// lookup changes nothing: the save does the matching again.
async function _matchPayee() {
  clearTimeout(_payeeTimer);
  const ticket = ++_payeeTicket;
  const name = state.add.draft.payee;
  const response = await LedgerAPI.matchPayee(name);
  // Typed on, or left the form, while this was on its way.
  if (ticket !== _payeeTicket || state.section !== 'add' || el('addPayee') === null || el('addPayee').value.trim() !== name) return;
  if (response.ok !== true || response.data === null || typeof response.data !== 'object' || typeof response.data.hint !== 'string') return;
  _payeeAsked = name;
  state.add.payeeHint = response.data.hint;
  state.add.payeeProject = { name, project_id: response.data.match?.project_id ?? '' };
  // What is usual with this payee takes the place of everything that is suggested.
  state.add.usual = { name, list: response.data.usual ?? null };
  paintSuggestions();
  _paintProject();
  el('addPayeeHint').textContent = response.data.hint;
  _capture();
  const a = state.add;
  // A suggestion filled everything in: the payee only says what it is.
  if ((a.from ?? null) !== null) return;
  if (!applyPayeeMemory(a, state.options.data.add_form, name, response.data.last, payeePrefill(a, state.options.data.add_form, response.data.last))) return;
  a.pick = false;
  a.q = '';
  // The form is drawn again; the keyboard stays where it was.
  const active = document.activeElement !== null ? document.activeElement.id : '';
  _repaint();
  const field = active === '' ? null : el(active);
  if (field === null) return;
  field.focus({ preventScroll: true });
  if (field.id === 'addPayee') field.setSelectionRange(field.value.length, field.value.length);
}

// ── Editing ───────────────────────────────────────────────────────────────────

// Loads the transaction being edited, and the form's lists, then fills the form.
async function _loadEdit() {
  const e = state.add.editing;
  e.status = 'loading';
  _repaint();
  const [, response] = await Promise.all([loadOptions(), LedgerAPI.getTransaction(e.id)]);
  if (state.add.editing !== e) return;   // cancelled, or another edit was started
  const data = response.ok === true ? response.data : null;
  const readable = data !== null && typeof data === 'object' && typeof data.subcategory_key === 'string' && typeof data.updated_at === 'string';
  if (readable) {
    Object.assign(state.add, editDraft(data));
    state.add.payeeHint = '';
    e.status = 'ok';
    e.updated_at = data.updated_at;
    e.note = data.note ?? '';
    e.ref = data.ref_text ?? '';
    // The people it has, and the split as stored: kept unless they are changed.
    const people = Array.isArray(data.beneficiaries) ? data.beneficiaries : [];
    e.who = people.length === 0 ? null : { keys: people.map(person => person.beneficiary_key), text: data.split_text ?? '' };
    e.whoExtra = people.filter(person => person.is_active === false);
  } else {
    e.status = 'failed';
    e.message = response.ok === true ? UNREADABLE : response.message;
  }
  _repaint();
}

// ── Saving ────────────────────────────────────────────────────────────────────

// `more` is "Save and add another": the form stays, ready for the next entry.
// Without it a saved entry is shown where it now is, in the list.
async function _save(more = false) {
  const a = state.add;
  if (a.saving) return;
  const form = state.options.data.add_form;
  const category = _category(form, a.sub);
  const loaded = a.editing === null ? null : (a.editing.who?.keys ?? []);
  const confirming = a.editing === null ? a.confirming ?? null : null;
  // When was emptied: nothing is sent (nor kept for later while offline), and
  // the server's own sentence for it is shown.
  if (a.draft.whenEmpty === true && typeof form.when_required_text === 'string' && form.when_required_text !== '') {
    a.error = form.when_required_text;
    a.flash = null;
    _repaint();
    el('addWhen')?.focus({ preventScroll: true });
    return;
  }
  const body = transactionBody(a.draft, category, whenSent(a.draft, nowIn(form.timezone)), form, loaded, confirming !== null ? confirming.recurring_id : a.editing === null ? a.from?.recurring_id ?? '' : '', a.editing === null && confirming === null ? a.split ?? null : null);
  if (a.editing !== null) { _saveEdit(body); return; }
  a.saving = true;
  rememberSent(a);
  const requestId = draftRequestId(a);
  const response = await LedgerAPI.createTransaction({ ...body, request_id: requestId });
  a.saving = false;
  // The first save went through after all, and the form has been changed
  // since: the form becomes an edit of that row, with the changes kept.
  if (response.ok === true && correctionLost(a, requestId, response.data)) {
    correctSaved(a, response.data);
    _repaint();
    if (el('addForm') !== null) el('addForm').scrollIntoView({ block: 'start' });
    return;
  }
  if (response.ok === true) a.sent = null;
  // Saved: the next entry is a new draft. Anything else keeps the id, so
  // pressing Save again can never make a second transaction of this one.
  if (response.ok === true && a.requestId === requestId) a.requestId = null;
  if (response.ok === true && confirming !== null) {
    const warn = response.data.warning_text ?? '';
    showMsg(warn === '' ? response.data.message : `${response.data.message} ${warn}`, warn === '' ? 'success' : 'warn');
    // Back to Recurring, where the row shows as done (unless the form was left
    // while the save was on its way: then the screen in front is drawn again).
    if (a.confirming === confirming) {
      endConfirm(a);
      window.scrollTo(0, 0);
      state.section = 'recurring';
    }
    document.dispatchEvent(new CustomEvent('lg:reload'));
    return;
  }
  // The server was not reached, or its answer was lost: the entry is kept on
  // this device and sent later under the same request id (core/outbox.js), and
  // the form is ready for the next one, as after a save. Nothing reached the
  // server, so no screen is asked for again. When the device cannot keep the
  // entry, the form keeps it instead, as it always did.
  if (response.ok !== true && WAITS.includes(response.error) && keep({ ...body, request_id: requestId })) {
    a.sent = null;
    if (a.requestId === requestId) a.requestId = null;
    // An expected item being confirmed: the form goes back to the entry it held.
    if (confirming !== null) { if (a.confirming === confirming) endConfirm(a); }
    else Object.assign(a, { draft: { ...a.draft, amount: '', amount2: '', description: '', when: '', payee: '', project: null, who: null }, payeeHint: '', touched: { sub: false, from: false, to: false } });
    if (confirming === null) { a.split = null; a.filled = null; a.from = null; _wantAmount = true; }
    a.error = '';
    // `waiting` marks the line as one about the outbox: it goes when the entry has been sent (core/outbox.js).
    a.flash = { text: keptText(), warn: '', waiting: true };
    window.scrollTo(0, 0);
    _repaint();
    return;
  }
  if (response.ok === true) {
    // The same subcategory and account stay for the next entry. When goes
    // back to now, so a date typed for one entry never lands on the next
    // unseen; a date that was typed is offered again under the field, one
    // press away (lastLine), for several entries from one day or statement.
    a.draft.amount = '';
    a.draft.amount2 = '';
    a.draft.description = '';
    a.lastWhen = a.draft.when;
    a.draft.when = '';
    a.draft.whenEmpty = false;
    a.draft.payee = '';
    a.draft.project = null;
    a.split = null;
    a.filled = null;
    a.from = null;
    // The amount takes the keyboard when the form is drawn for the next entry.
    _wantAmount = true;
    // The next entry is for you again unless someone is chosen.
    a.draft.who = null;
    a.payeeHint = '';
    // The next entry is a fresh one: a payee used before may fill it in again.
    a.touched = { sub: false, from: false, to: false };
    a.error = '';
    // An answer that says yes and nothing else still gets a sentence, and never an empty box.
    const said = response.data.message, warned = response.data.warning_text;
    const flash = { text: typeof said === 'string' && said !== '' ? said : 'Saved.', warn: typeof warned === 'string' ? warned : '' };
    if (more) {
      a.flash = flash;
      window.scrollTo(0, 0);
      document.dispatchEvent(new CustomEvent('lg:reload'));
      return;
    }
    // Back to the list, with the entry in sight: on its month (the server
    // says which) and with nothing narrowing the list that could leave it out.
    a.flash = null;
    showMsg(flash.warn === '' ? flash.text : `${flash.text} ${flash.warn}`, flash.warn === '' ? 'success' : 'warn');
    if (typeof response.data.month === 'string' && /^\d{4}-\d{2}$/.test(response.data.month)) state.month = response.data.month;
    Object.assign(state.transactions, { kind: '', q: '', sub: '', who: '', group: '', via: false, span: '' });
    _leaveEdit(true);
    return;
  }
  a.error = response.message;
  a.flash = null;
  _repaint();
  if (el('addForm') !== null) el('addForm').scrollIntoView({ block: 'start' });
}

// "It is this one" (Recurring → Confirm, when the server named a transaction
// that may already be the expected item): that transaction is tied to the
// item and nothing new is saved. Then back to Recurring, as after a save.
async function _isThis() {
  const a = state.add;
  const c = a.confirming ?? null;
  if (a.saving || c === null || (c.possible ?? null) === null) return;
  a.saving = true;
  const response = await LedgerAPI.linkRecurring(c.recurring_id, c.date, c.possible.transaction_id);
  a.saving = false;
  if (response.ok !== true) {
    a.error = response.message;
    _repaint();
    if (el('addForm') !== null) el('addForm').scrollIntoView({ block: 'start' });
    return;
  }
  showMsg(response.data.message);
  if (a.confirming === c) {
    endConfirm(a);
    window.scrollTo(0, 0);
    state.section = 'recurring';
  }
  document.dispatchEvent(new CustomEvent('lg:reload'));
}

// ── Saving an edit ────────────────────────────────────────────────────────────

// Back to the list. `reload` after a change, so the list and every balance
// are drawn from fresh data; after an edit the list stays on its month and
// filter. The keyboard goes to the button the form is opened with (the list
// does that once it is drawn: `focusNew`). What was typed for a new entry and
// not saved is kept, as it is whenever the form is left.
function _leaveEdit(reload) {
  endEdit(state.add);
  _wantAmount = true;
  state.transactions.focusNew = true;
  window.scrollTo(0, 0);
  if (!reload) { document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'transactions' } })); return; }
  state.section = 'transactions';
  // The form's place in the browser's history becomes the list's: Back does not open the form again.
  try { if (typeof globalThis.history?.replaceState === 'function') globalThis.history.replaceState({ lg: 'transactions' }, ''); } catch (_) { /* a page that may not touch its history still works */ }
  document.dispatchEvent(new CustomEvent('lg:reload'));
}

async function _saveEdit(body) {
  const a = state.add;
  const e = a.editing;
  a.saving = true;
  const response = await LedgerAPI.updateTransaction({ id: e.id, expected_updated_at: e.updated_at, ...body });
  a.saving = false;
  // The form was left while the save was on its way (by keyboard, or Back):
  // what happened to it is still said, and a saved change is still shown.
  if (state.add.editing !== e) {
    if (response.ok === true) { showMsg(response.data.message); document.dispatchEvent(new CustomEvent('lg:reload')); }
    else showMsg(response.message, 'warn');
    return;
  }
  if (response.ok === true) {
    const warn = response.data.warning_text ?? '';
    showMsg(warn === '' ? response.data.message : `${response.data.message} ${warn}`, warn === '' ? 'success' : 'warn');
    _leaveEdit(true);
    return;
  }
  // Deleted somewhere else: there is nothing left to edit.
  if (response.error === 'transaction_not_found') { showMsg(response.message, 'warn'); _leaveEdit(true); return; }
  a.error = response.message;
  // No answer came back: the change may have been saved all the same (0.51).
  if (LOST_ANSWERS.includes(response.error)) e.lost = true;
  // After a save whose answer was lost, a stale_write is most likely the mark
  // of that very save: the sentence says so instead of pointing at another device.
  if (response.error === 'stale_write' && e.lost === true) { a.error = WORDS.edit_lost; e.lost = false; }
  // Changed somewhere else: the form is filled again with what is there now.
  if (response.error === 'stale_write') e.status = 'idle';
  _repaint();
  if (el('addForm') !== null) el('addForm').scrollIntoView({ block: 'start' });
}

// ── Events ────────────────────────────────────────────────────────────────────

function _attachEvents() {
  const root = el('addRoot');

  root.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b === null) return;
    if (b.id === 'addCancel') { _leaveEdit(false); return; }
    // Leaving puts the confirmation away (lg:leave); nothing was saved.
    if (b.id === 'addBack') { window.scrollTo(0, 0); document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'recurring' } })); return; }
    if (b.id === 'addRetry') {
      const e = state.add.editing;
      if (e !== null && e.status === 'failed') e.status = 'idle';
      else state.options.status = 'idle';
      _repaint();
      return;
    }
    if (b.dataset.go !== undefined) { _capture(); document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: b.dataset.go } })); return; }
    if (state.options.status !== 'ok') return;
    const a = state.add;
    if (b.id === 'addIsThis') { _isThis(); return; }
    if (b.id === 'addSaveMore') { if (!b.disabled) { _capture(); _save(true); } return; }
    if (b.id === 'addFillUndo') {
      _capture();
      if (undoPayeeMemory(a)) { _repaint(); el('addPayee')?.focus({ preventScroll: true }); }
      return;
    }
    if (b.dataset.suggest !== undefined) {
      const item = suggestList(a)?.items.find(one => one.key === b.dataset.suggest);
      if (item === undefined || a.saving) return;
      _capture();
      fillWith(a, item);
      _repaint();
      window.scrollTo({ top: 0 });
      // An amount that varies is the one thing left to type; otherwise Save is next.
      (a.draft.amount === '' ? el('addAmount') : el('addSave'))?.focus({ preventScroll: true });
      if (a.draft.payee !== '') _matchPayee();
      return;
    }
    if (b.id === 'addSugAll') { a.allSuggested = a.allSuggested !== true; paintSuggestions(); el('addSugAll')?.focus({ preventScroll: true }); return; }
    if (b.id === 'addFillBack') { undoFill(a); _repaint(); el('addAmount')?.focus({ preventScroll: true }); return; }
    if (b.id === 'addMakeRec') {
      const start = a.from.recurring.start;
      undoFill(a);
      state.recurring.form = { id: null, sub: start.subcategory_key, start, draft: null, error: '', stopping: false, endTouched: false };
      document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'recurring' } }));
      return;
    }
    if (b.id === 'addWhenLast') {
      _capture();
      a.draft.when = a.lastWhen;
      a.draft.whenEmpty = false;
      _repaint();
      el('addWhen')?.focus({ preventScroll: true });
      return;
    }
    if (b.dataset.kind !== undefined) {
      // Back to the subcategory last used for that kind, if there was one.
      a.touched.sub = true;
      a.filled = null;
      _choose(a.subOf[b.dataset.kind] ?? null, b.dataset.kind);
      const pressed = [...el('addRoot').querySelectorAll('button[data-kind]')].find(k => k.dataset.kind === a.kind);
      if (pressed !== undefined) pressed.focus({ preventScroll: true });
      return;
    }
    if (b.id === 'addPick') {
      _capture();
      a.pick = !a.pick;
      a.q = '';
      _repaint();
      (a.pick ? el('addPickQ') : el('addPick')).focus({ preventScroll: true });
      return;
    }
    if (b.dataset.who !== undefined) {
      // Only the ticks, the field's words and the line under it change; nothing typed is touched, and the list stays open.
      const w = state.options.data.add_form.who_for;
      const chips = whoChips(w, a.editing === null ? [] : a.editing.whoExtra ?? []);
      a.draft.who = toggleWho(w, chips, chosenWho(w, a.draft), b.dataset.who);
      el('addWho').querySelectorAll('button[data-who]').forEach(tick => tick.setAttribute('aria-checked', String(a.draft.who.includes(tick.dataset.who))));
      el('addWhoSaid').textContent = tickedText(whoTicks(chips, a.draft.who));
      el('addWhoHint').textContent = whoHint(w, chips, a.draft.who, _stored());
      // Chosen by hand: what the payee filled in is no longer one thing to take back.
      _dropFilled();
      return;
    }
    if (b.dataset.pick !== undefined) {
      const row = _category(state.options.data.add_form, b.dataset.pick);
      if (row === undefined) return;
      a.touched.sub = true;
      a.filled = null;
      _choose(row.subcategory_key, row.kind_key);
      el('addPick').focus({ preventScroll: true });
    }
  });

  root.addEventListener('input', e => {
    if (e.target.id === 'addPickQ') { state.add.q = e.target.value; _paintPicks(); return; }
    // Every keystroke is in the draft at once: whatever redraws the form, or
    // locks the app, finds what was typed.
    if (e.target.dataset.field !== undefined) _capture();
    if (e.target.id === 'addPayee') _payeeTyped();
    // A refusal goes once an amount or When is being corrected (never the
    // notice that the entry was already saved: that one says what to press).
    if (state.add.error !== '' && state.add.error !== CORRECTION_TEXT && ['amount', 'amount2', 'when'].includes(e.target.dataset.field)) _dropError();
    // The implied rate follows the two amounts as they are typed.
    if (el('addRate') !== null && e.target.closest('.field') !== null && ['amount', 'amount2'].includes(e.target.dataset.field)) {
      _capture();
      const form = state.options.data.add_form;
      const category = _category(form, state.add.sub);
      const pair = twoCurrencies(form, category, state.add.draft);
      if (pair !== null) el('addRate').textContent = rateLine(form, pair, state.add.draft);
    }
    // Typing the next entry: the last save's message has done its job.
    if (state.add.flash !== null && e.target.closest('#addForm') !== null) {
      state.add.flash = null;
      const flash = el('addFlash');
      if (flash !== null) flash.remove();
    }
  });

  // A different account may hold a different currency, and takes itself out
  // of the other side's list: the amount fields and both lists are drawn again.
  root.addEventListener('change', e => {
    const name = e.target.dataset.field;
    // A name picked from the suggestions, or the field left: no need to wait.
    if (name === 'payee') { if (e.target.value.trim() !== '' && e.target.value.trim() !== _payeeAsked) { state.add.draft.payee = e.target.value.trim(); _matchPayee(); } return; }
    if (e.target.id === 'addProject') { state.add.draft.project = e.target.value; _paintProject(); return; }
    if (name !== 'from' && name !== 'to') return;
    state.add.touched[name] = true;
    state.add.filled = null;
    _capture();
    _repaint();
    const field = el('add_' + name);
    if (field !== null) field.focus({ preventScroll: true });
  });

  // It stays as it was left while the form is redrawn (the event does not bubble).
  root.addEventListener('toggle', e => { if (e.target.id === 'addMore') { state.add.more = e.target.open; _paintMore(); } }, true);
  root.addEventListener('keydown', e => {
    if (e.key === 'Escape' && state.add.pick) { e.preventDefault(); _capture(); state.add.pick = false; state.add.q = ''; _repaint(); el('addPick').focus({ preventScroll: true }); return; }
    // Enter in the search box picks nothing and must not save the form.
    if (e.key === 'Enter' && e.target.id === 'addPickQ') e.preventDefault();
  });

  root.addEventListener('submit', e => {
    e.preventDefault();
    if (state.options.status !== 'ok' || el('addSave') === null || el('addSave').disabled) return;
    _capture();
    _save();
  });
}

// The answer may arrive after the user has moved to another section.
function _repaint() {
  if (state.section === 'add' && _mount !== null) draw('add', renderAdd, _mount);
}
