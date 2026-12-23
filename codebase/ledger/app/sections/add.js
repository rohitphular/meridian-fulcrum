import { state } from '../core/state.js';
import { draw, fill } from '../core/paint.js';
import { LedgerAPI } from '../core/api.js';
import { el, esc, maxLength } from '../core/utils.js';
import { loadOptions } from '../core/options.js';
import { searchCategories } from '../core/category-search.js';
import { nowIn } from '../core/clock.js';
import { impliedRate } from '../core/implied-rate.js';
import { pageHead, card, chip, message, emptyState, button, icon, showMsg } from '../core/ui.js';
import { keep, WAITS } from '../core/outbox.js';
import { WORDS } from '../core/offline.js';

const PAYEE_PAUSE_MS = 350;   // typing stops this long before the server is asked about the name

let _mount = null;
let _payeeTimer = null;
let _payeeTicket = 0;
let _payeeAsked = null;   // the name the hint on screen is about
let _now = '';   // the When value drawn for "now": a field still holding it was not touched

// The id of the entry being filled in, sent with create_transaction as
// request_id. The server saves a draft once: if the answer to a save is lost
// (a timeout, a dropped connection) and Save is pressed again, the same id
// goes again and the server answers with the row it already has. A new id is
// made when a save succeeds, when another subcategory is chosen and when the
// form is handed to or back from an edit or a confirmation.
export function newRequestId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// The id of the draft in hand, made the first time it is asked for.
export function draftRequestId(add) {
  if (typeof add.requestId !== 'string' || add.requestId === '') add.requestId = newRequestId();
  return add.requestId;
}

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
  if (state.add.editing !== null && state.add.editing.status === 'idle') { _loadEdit(); return; }
  if (state.options.status === 'idle' || state.options.status === 'loading') loadOptions().then(_repaint);
}

// ── Pure pieces (tested without a page) ───────────────────────────────────────

const _category = (form, key) => form.categories.find(row => row.subcategory_key === key);

// The subcategory and kind the form stands on: the chosen subcategory when the
// lists still carry it (its kind follows), else the first one of the chosen
// kind, else of the server's default kind.
export function settle(add, form) {
  const chosen = _category(form, add.sub);
  if (chosen !== undefined) return { kind: chosen.kind_key, sub: chosen.subcategory_key };
  const kind = form.kinds.some(k => k.kind_key === add.kind) ? add.kind : form.default_kind;
  const first = form.categories.find(row => row.kind_key === kind) ?? form.categories[0];
  return { kind: first.kind_key, sub: first.subcategory_key };
}

// What the picker lists: with nothing typed, the chosen kind's subcategories;
// with text, every subcategory the shared search finds, whatever its kind.
export function pickList(categories, kind, text) {
  return String(text ?? '').trim() === '' ? categories.filter(row => row.kind_key === kind) : searchCategories(categories, text);
}

// The account a side stands on: the one chosen if the side may use it, else
// the first it may use, else none.
export function chosenAccount(side, id) {
  if (side === null) return '';
  return side.account_ids.includes(id) ? id : (side.account_ids[0] ?? '');
}

// The accounts the form stands on. With two sides the first is chosen freely
// and is then taken out of the second side's list (`toIds`), so the two can
// never be the same account.
export function chosenSides(category, draft) {
  const from = chosenAccount(category.from, draft.from);
  if (category.to === null) return { from, to: '', toIds: [] };
  const toIds = category.to.account_ids.filter(id => category.from === null || id !== from);
  return { from, to: chosenAccount({ account_ids: toIds }, draft.to), toIds };
}

// Two accounts chosen that hold different currencies: { sent, received }, the
// two accounts as the server lists them. Otherwise null. Each side then has
// its own amount.
export function twoCurrencies(form, category, draft) {
  if (category.from === null || category.to === null) return null;
  const chosen = chosenSides(category, draft);
  const sent = form.accounts.find(account => account.id === chosen.from);
  const received = form.accounts.find(account => account.id === chosen.to);
  if (sent === undefined || received === undefined || sent.currency_code === received.currency_code) return null;
  return { sent, received };
}

// The label over the amount: the chosen account's, which names its currency.
export function amountLabel(form, category, draft) {
  const pair = twoCurrencies(form, category, draft);
  if (pair !== null) return pair.sent.sent_label;
  const chosen = chosenSides(category, draft);
  const id = category.from !== null ? chosen.from : chosen.to;
  return form.accounts.find(account => account.id === id)?.amount_label ?? form.amount_label;
}

// Under the second amount: the rate the two typed amounts imply, in the
// server's sentence, or its hint until both are filled. Display only.
export function rateLine(form, pair, draft) {
  const rate = impliedRate(draft.amount, draft.amount2);
  if (rate === '') return form.rate_hint;
  return fill(form.rate_text, { from: pair.sent.currency_code, rate, to: pair.received.currency_code });
}

// A side that the subcategory needs but no account can fill.
export function blocked(category) {
  return [category.from, category.to].some(side => side !== null && side.account_ids.length === 0);
}

// Two sides, and the only account the second may use is the one the first took.
export function needsSecond(category, draft) {
  return !blocked(category) && category.to !== null && chosenSides(category, draft).to === '';
}

// What a save sends. Only the sides the subcategory has are sent. One typed
// amount goes to both; between two currencies each side sends its own. The
// server checks all of it again. `loaded` is the beneficiary keys a
// transaction being edited came with; null for a new one. `recurringId` is the
// recurring transaction a confirmed entry belongs to.
export function transactionBody(draft, category, when, form, loaded = null, recurringId = '') {
  const body = { subcategory_key: category.subcategory_key, occurred_at: when, description: draft.description };
  // Confirming an expected item: the entry says which recurring transaction it is.
  if (recurringId !== '') body.recurring_id = recurringId;
  const chosen = chosenSides(category, draft);
  const two = category.from !== null && category.to !== null && twoCurrencies(form, category, draft) !== null;
  if (category.from !== null) { body.from_account_id = chosen.from; body.from_amount = draft.amount; }
  if (category.to !== null) { body.to_account_id = chosen.to; body.to_amount = two ? draft.amount2 : draft.amount; }
  // The name as typed, on the kinds that take a payee: the server decides
  // whether it is one it knows or a new one. Empty means no payee.
  if (category.payee) body.payee_name = draft.payee ?? '';
  // Who it was for, where the category takes it: the keys only; the server does the split.
  // A transaction being edited whose people were not changed sends none, and
  // so keeps the split it has, whatever its shares.
  if (hasWho(form, category)) {
    const keys = chosenWho(form.who_for, draft);
    if (loaded === null || !sameKeys(loaded, keys)) body.beneficiaries = keys.map(key => ({ beneficiary_key: key }));
  }
  return body;
}

// ── Who for ───────────────────────────────────────────────────────────────────

// The category says who it was for (`who_for`, the server's), and the server sent the chips.
export function hasWho(form, category) {
  const w = form?.who_for;
  return category.who_for === true && w !== null && typeof w === 'object' && Array.isArray(w.chips) && Array.isArray(w.default_keys) && Array.isArray(w.even_splits);
}

// The people chosen: the draft's, or the server's default (you).
export function chosenWho(whoFor, draft) {
  return Array.isArray(draft.who) && draft.who.length > 0 ? draft.who : whoFor.default_keys;
}

// The same people, in any order.
export function sameKeys(a, b) {
  return a.length === b.length && a.every(key => b.includes(key));
}

// The chips: the server's, then anyone an edited transaction has who is no
// longer offered (`extra`), so editing never drops them unasked.
export function whoChips(whoFor, extra = []) {
  return [...whoFor.chips, ...extra.filter(person => !whoFor.chips.some(chip => chip.beneficiary_key === person.beneficiary_key))];
}

// A chip pressed: that person in or out, the rest kept in the chips' order.
// Never nobody: with the last one taken out it is the server's default again.
export function toggleWho(whoFor, chips, selected, key) {
  const next = selected.includes(key) ? selected.filter(k => k !== key) : [...selected, key];
  const ordered = chips.map(chip => chip.beneficiary_key).filter(k => next.includes(k));
  return ordered.length === 0 ? [...whoFor.default_keys] : ordered;
}

// The line under the chips. The shares are the server's: its even split for
// this many people, looked up, never worked out here. For a transaction being
// edited whose people are unchanged (`loaded`: { keys, text }) it is the
// split as stored, in the server's words.
export function splitHint(whoFor, chips, keys, loaded = null) {
  if (loaded !== null && sameKeys(loaded.keys, keys)) return loaded.text;
  const shares = whoFor.even_splits[keys.length - 1];
  if (!Array.isArray(shares)) return '';
  const name = key => chips.find(chip => chip.beneficiary_key === key)?.beneficiary_value ?? key;
  return fill(whoFor.split_text, { split: keys.map((key, i) => `${name(key)} ${shares[i]}%`).join(', ') });
}

// The names the payee field suggests: the ones the server says were used with
// this subcategory first, in its order, then every other payee in its order.
export function payeeList(form, category) {
  if (!category.payee) return [];
  const all = form.payees ?? [];
  const first = category.payee.ids.map(id => all.find(payee => payee.id === id)).filter(payee => payee !== undefined);
  return [...first, ...all.filter(payee => !category.payee.ids.includes(payee.id))];
}

// A payee used before brings the subcategory and the accounts it was last
// used with (`last`, from match_payee), but only into fields that were not
// chosen by hand for this entry, and never into a transaction being edited.
// Returns { sub, kind, from, to } to put in the form, or null for no change.
export function payeePrefill(add, form, last) {
  if (add.editing !== null || last === null || last === undefined) return null;
  const standing = _category(form, add.sub);
  const used = add.touched.sub ? undefined : _category(form, last.subcategory_key);
  const category = used !== undefined && used.payee ? used : standing;
  const draft = { ...add.draft };
  for (const side of ['from', 'to']) {
    const id = last[`${side}_account_id`];
    if (!add.touched[side] && category[side] !== null && category[side].account_ids.includes(id)) draft[side] = id;
  }
  const before = chosenSides(standing, add.draft), after = chosenSides(category, draft);
  if (category === standing && before.from === after.from && before.to === after.to) return null;
  return { sub: category.subcategory_key, kind: category.kind_key, from: draft.from, to: draft.to };
}

// What the form holds for a transaction being edited, from get_transaction:
// the server has already said which amount is which.
export function editDraft(transaction) {
  return {
    sub: transaction.subcategory_key,
    kind: transaction.kind_key,
    draft: {
      amount: transaction.amount, amount2: transaction.amount2,
      from: transaction.from_account_id, to: transaction.to_account_id,
      when: transaction.occurred_at, description: transaction.description,
      payee: transaction.payee_name ?? '',
      who: Array.isArray(transaction.beneficiaries) && transaction.beneficiaries.length > 0 ? transaction.beneficiaries.map(person => person.beneficiary_key) : null,
    },
  };
}

// The edit is over, saved or not: the form goes back to the new entry it held.
export function endEdit(add) {
  if (add.editing === null) return;
  const keep = add.editing.keep;
  add.editing = null;
  add.requestId = null;
  add.sub = keep.sub;
  add.kind = keep.kind;
  add.draft = { ...keep.draft };
  add.pick = false;
  add.q = '';
  add.error = '';
  add.payeeHint = '';
}

// Recurring → Confirm: the form starts from what was expected (`prefill`, from
// view_recurring) and keeps the new entry it held for afterwards. Nothing is
// saved until the user saves it; everything can be changed first.
export function startConfirm(add, prefill) {
  endEdit(add);
  const keep = add.confirming !== null ? add.confirming.keep : { sub: add.sub, kind: add.kind, draft: { ...add.draft }, touched: { ...add.touched } };
  add.confirming = { recurring_id: prefill.recurring_id, note: prefill.note ?? '', back_label: prefill.back_label ?? '', keep };
  add.requestId = null;
  add.sub = prefill.subcategory_key;
  add.kind = null;
  add.draft = { amount: prefill.amount, amount2: '', from: prefill.from_account_id, to: prefill.to_account_id, when: prefill.occurred_at, description: '', payee: prefill.payee_name ?? '', who: null };
  // Everything was chosen for this entry: a payee used before fills in nothing.
  add.touched = { sub: true, from: true, to: true };
  add.pick = false;
  add.q = '';
  add.error = '';
  add.flash = null;
  add.payeeHint = '';
}

// The confirmation is over, saved or not: the form goes back to the new entry it held.
export function endConfirm(add) {
  if (add.confirming === null || add.confirming === undefined) return;
  const keep = add.confirming.keep;
  add.confirming = null;
  add.requestId = null;
  add.sub = keep.sub;
  add.kind = keep.kind;
  add.draft = { ...keep.draft };
  add.touched = { ...keep.touched };
  add.pick = false;
  add.q = '';
  add.error = '';
  add.payeeHint = '';
}

// ── A save whose answer was lost, pressed again with other values ─────────────

// What the form holds, as text: two of these are equal when nothing that is
// saved was changed between them.
export function draftText(add) {
  return JSON.stringify([add.sub, add.draft]);
}

// Notes what the draft held the first time it was sent under its request id.
export function rememberSent(add) {
  const id = draftRequestId(add);
  if (add.sent === null || add.sent === undefined || add.sent.id !== id) add.sent = { id, text: draftText(add) };
}

export const CORRECTION_TEXT = 'This entry was already saved the first time, before you changed it. Your changes are still here: press Save changes to apply them to the saved entry.';

// True when the server answered "already saved" for a draft that has been
// changed since it was first sent: the row it saved is the first version, and
// the changes on screen have not been saved by anyone.
export function correctionLost(add, requestId, data) {
  return data !== null && typeof data === 'object' && data.already_saved === true
    && add.sent !== null && add.sent !== undefined && add.sent.id === requestId && add.sent.text !== draftText(add)
    && typeof data.id === 'string' && typeof data.transaction?.updated_at === 'string';
}

// Turns the form into an edit of the row the first save made, keeping what is
// typed, so Save changes applies the correction to that row. `data` is the
// server's answer (the same shape as any save).
export function correctSaved(add, data) {
  const d = add.draft;
  const keep = add.confirming !== null && add.confirming !== undefined
    ? add.confirming.keep
    : { sub: add.sub, kind: add.kind, draft: { amount: '', amount2: '', from: d.from, to: d.to, when: '', description: '', payee: '', who: null } };
  const people = Array.isArray(data.beneficiaries) ? data.beneficiaries.filter(person => person !== null && typeof person === 'object') : [];
  add.confirming = null;
  add.editing = {
    id: data.id, status: 'ok', updated_at: data.transaction.updated_at, note: '', message: '', keep,
    who: people.length === 0 ? null : { keys: people.map(person => person.beneficiary_key), text: typeof data.who_for === 'string' ? data.who_for : '' },
    whoExtra: [],
  };
  add.requestId = null;
  add.sent = null;
  add.flash = null;
  add.error = CORRECTION_TEXT;
}

// ── Markup ────────────────────────────────────────────────────────────────────

const UNREADABLE = 'The server sent an answer the app could not read. Try again.';

function _readable(form) {
  return form !== null && typeof form === 'object' && Array.isArray(form.kinds) && Array.isArray(form.categories) && Array.isArray(form.accounts)
    && form.categories.every(row => row !== null && typeof row === 'object' && (row.from === null || Array.isArray(row.from?.account_ids)) && (row.to === null || Array.isArray(row.to?.account_ids)));
}

function _page() {
  const o = state.options;
  const e = state.add.editing;
  const c = state.add.confirming ?? null;
  const title = e === null ? 'Add transaction' : 'Edit transaction';
  const back = e !== null ? button('Back to Transactions', { id: 'addCancel', iconName: 'left' }) : c !== null ? button(c.back_label, { id: 'addBack', iconName: 'left' }) : '';
  const failed = text => pageHead(title) + card('', message('err', text) + `<div class="ctl">${button('Try again', { id: 'addRetry', iconName: 'sync', variant: 'primary' })}${back}</div>`);
  if (e !== null && e.status === 'failed') return failed(e.message);
  if (e !== null && e.status !== 'ok') return pageHead(title) + card('', '<p class="mut" role="status">Loading the transaction…</p>');
  if (o.status === 'failed') return failed(o.message);
  if (o.status !== 'ok') return pageHead(title) + card('', '<p class="mut" role="status">Loading the form…</p>');
  const form = o.data.add_form ?? null;
  if (!_readable(form)) return failed(UNREADABLE);
  if (form.categories.length === 0) {
    return pageHead(title) + card('', emptyState('tag', form.empty_text)
      + `<div class="ctl tx-first">${button('Open Categories', { iconName: 'tag', variant: 'primary', data: { go: 'categories' } })}</div>`);
  }
  Object.assign(state.add, settle(state.add, form));
  return pageHead(title) + `<div class="addwrap">${_form(form)}</div>`;
}

// One account field. `ids` are the accounts it may list and `chosen` the one
// it stands on; `emptyText` says why there is none to list.
function _side(name, side, ids, chosen, emptyText, form) {
  if (side === null) return '';
  const id = 'add_' + name;
  if (ids.length === 0) {
    return `<div class="field"><span class="eyebrow">${esc(side.label)}</span><p class="add-none">${esc(emptyText)} <button type="button" class="link" data-go="accounts">${icon('plus')}${esc(form.accounts_link)}</button></p><span class="hint">${esc(side.hint)}</span></div>`;
  }
  const options = form.accounts.filter(account => ids.includes(account.id));
  return `<div class="field"><label for="${esc(id)}">${esc(side.label)}</label>`
    + `<select id="${esc(id)}" data-field="${esc(name)}">${options.map(account => `<option value="${esc(account.id)}"${account.id === chosen ? ' selected' : ''}>${esc(account.label)}</option>`).join('')}</select>`
    + `<span class="hint">${esc(side.hint)}</span></div>`;
}

// The payee: a text field that suggests the payees there are. The line under
// it is the server's, about the name as typed (match_payee).
function _payee(form, category, d) {
  // With a name in the field the line is the server's about that name, or nothing until it has answered.
  const hint = d.payee === '' ? form.payee_hint : state.add.payeeHint;
  return `<div class="field wide"><label for="addPayee">${esc(category.payee.label)}</label>`
    + `<input id="addPayee" data-field="payee" list="addPayees" autocomplete="off" autocapitalize="words"${maxLength(state.options.data.limits, 'name')} placeholder="${esc(category.payee.placeholder)}" value="${esc(d.payee)}">`
    + `<datalist id="addPayees">${payeeList(form, category).map(payee => `<option value="${esc(payee.name)}"></option>`).join('')}</datalist>`
    + `<span class="hint" id="addPayeeHint" aria-live="polite">${esc(hint)}</span></div>`;
}

// Who it was for: a chip per person, pressed for the ones chosen, and under
// them the split that will be stored.
function _who(form, d) {
  const w = form.who_for;
  const e = state.add.editing;
  const chips = whoChips(w, e === null ? [] : e.whoExtra ?? []);
  const keys = chosenWho(w, d);
  return `<div class="field wide"><span class="eyebrow" id="addWhoL">${esc(w.label)}</span>`
    + `<div class="chips" id="addWho" role="group" aria-labelledby="addWhoL">${chips.map(chip => `<button type="button" data-who="${esc(chip.beneficiary_key)}" aria-pressed="${keys.includes(chip.beneficiary_key)}">${esc(chip.beneficiary_value)}</button>`).join('')}</div>`
    + `<span class="hint" id="addWhoHint" aria-live="polite">${esc(splitHint(w, chips, keys, e === null ? null : e.who ?? null))}</span></div>`;
}

function _form(form) {
  const a = state.add;
  const d = a.draft;
  const category = _category(form, a.sub);
  const chosen = chosenSides(category, d);
  const pair = twoCurrencies(form, category, d);
  const rule = category.rule_text ?? '';
  _now = nowIn(form.timezone);
  const kinds = form.kinds.map(kind =>
    `<button type="button" data-kind="${esc(kind.kind_key)}" aria-pressed="${kind.kind_key === a.kind}">${icon(kind.icon)}${esc(kind.kind_value)}</button>`).join('');
  const picker = a.pick
    ? `<div class="picker"><div class="search full">${icon('search')}<input id="addPickQ" type="search" autocomplete="off" aria-label="Search categories" placeholder="Search categories" value="${esc(a.q)}"></div><div class="picklist" id="addPicks"></div></div>`
    : `<span class="hint">${esc(category.description)}</span>`;

  const e = a.editing;
  const c = a.confirming ?? null;
  const save = `<button type="submit" class="primary" id="addSave"${blocked(category) || needsSecond(category, d) ? ' disabled' : ''}>${icon('check')}${e === null ? 'Save transaction' : 'Save changes'}</button>`
    + (e === null ? '' : button('Cancel', { id: 'addCancel', iconName: 'x' }))
    + (c === null ? '' : button(c.back_label, { id: 'addBack', iconName: 'left' }));

  return (a.flash === null || e !== null || c !== null ? '' : `<div id="addFlash">${message('ok', a.flash.text)}${a.flash.warn === '' ? '' : message('warn', a.flash.warn)}</div>`)
    + '<form class="card add-form" id="addForm" novalidate autocomplete="off">'
    + (a.error === '' ? '' : message('err', a.error))
    + (c === null || c.note === '' ? '' : message('warn', c.note))
    + (e === null || e.note === '' ? '' : message('warn', e.note))
    + `<div class="field add-kind"><span class="eyebrow" id="addKindL">Kind</span><div class="seg kinds" role="group" aria-labelledby="addKindL">${kinds}</div></div>`
    + '<div class="form">'
    + `<div class="field wide amount"><label for="addAmount" id="addAmountL">${esc(amountLabel(form, category, d))}</label><input id="addAmount" data-field="amount" inputmode="decimal" placeholder="0.00" value="${esc(d.amount)}"></div>`
    + (pair === null ? '' : `<div class="field wide"><label for="addAmount2">${esc(pair.received.received_label)}</label><input id="addAmount2" data-field="amount2" inputmode="decimal" placeholder="0.00" value="${esc(d.amount2)}"><span class="hint" id="addRate" aria-live="polite">${esc(rateLine(form, pair, d))}</span></div>`)
    + `<div class="field wide"><span class="eyebrow" id="addPickL">Category</span>`
    + `<button type="button" class="pick" id="addPick" aria-expanded="${a.pick}" aria-labelledby="addPickL addPickT">${chip(category.icon, category.kind_key)}<span class="body"><span class="t" id="addPickT">${esc(category.subcategory_value)}</span><span class="m">${esc(category.category_value)}</span></span>${icon(a.pick ? 'x' : 'search')}</button>`
    + picker + '</div>'
    + _side('from', category.from, category.from === null ? [] : category.from.account_ids, chosen.from, category.from === null ? '' : category.from.empty_text, form)
    + _side('to', category.to, chosen.toIds, chosen.to, category.to === null ? '' : (category.to.account_ids.length === 0 ? category.to.empty_text : form.other_empty_text), form)
    + `<div class="field"><label for="addWhen">When</label><input id="addWhen" data-field="when" type="datetime-local"${typeof form.earliest_at === 'string' && form.earliest_at !== '' ? ` min="${esc(form.earliest_at)}"` : ''} value="${esc(d.when === '' ? _now : d.when)}"></div>`
    + (category.payee ? _payee(form, category, d) : '')
    + (hasWho(form, category) ? _who(form, d) : '')
    + `<div class="field wide"><label for="addDescription">Description</label><input id="addDescription" data-field="description"${maxLength(state.options.data.limits, 'description')} placeholder="Optional" value="${esc(d.description)}"></div>`
    + `<div class="field wide"><div class="ctl">${save}</div></div>`
    + '</div></form>'
    + (rule === '' ? '' : `<p class="hint add-rule">${esc(rule)}</p>`);
}

// Draws the picker's list only, leaving its search box alone so typing is
// never interrupted.
function _paintPicks() {
  const a = state.add;
  const rows = pickList(state.options.data.add_form.categories, a.kind, a.q);
  el('addPicks').innerHTML = rows.length === 0
    ? `<p class="mut add-none">No category matches “${esc(a.q.trim())}”.</p>`
    : rows.map(row =>
      `<button type="button" data-pick="${esc(row.subcategory_key)}" aria-pressed="${row.subcategory_key === a.sub}">${chip(row.icon, row.kind_key)}<span class="body"><span class="t">${esc(row.subcategory_value)}</span><span class="m">${esc(row.category_value)}${row.kind_key === a.kind ? '' : ` · ${esc(row.kind_value)}`}</span></span></button>`).join('');
}

// ── Typed values ──────────────────────────────────────────────────────────────

// Copies what is in the fields into the draft, so a redraw (a change of kind
// or category, a refused save) never loses what was typed.
function _capture() {
  if (el('addForm') === null) return;
  const d = state.add.draft;
  el('addForm').querySelectorAll('[data-field]').forEach(input => { d[input.dataset.field] = input.value.trim(); });
  if (d.when === _now) d.when = '';   // untouched: it means now, whenever it is saved
}

function _choose(key, kind) {
  const a = state.add;
  _capture();
  // Another kind or subcategory is another entry.
  if (a.sub !== key || a.kind !== kind) a.requestId = null;
  a.kind = kind;
  a.sub = key;
  if (key !== null) a.subOf[kind] = key;
  a.pick = false;
  a.q = '';
  a.error = '';
  _repaint();
}

// ── Payee ─────────────────────────────────────────────────────────────────────

// The name changed: the hint goes back to the server's standing line when the
// field is empty, and is asked for again once typing pauses.
function _payeeTyped() {
  clearTimeout(_payeeTimer);
  _payeeTicket++;
  const name = el('addPayee').value.trim();
  state.add.draft.payee = name;
  if (name !== '') { _payeeTimer = setTimeout(_matchPayee, PAYEE_PAUSE_MS); return; }
  _payeeAsked = null;
  state.add.payeeHint = '';
  el('addPayeeHint').textContent = state.options.data.add_form.payee_hint;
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
  el('addPayeeHint').textContent = response.data.hint;
  _capture();
  const a = state.add;
  const fill = payeePrefill(a, state.options.data.add_form, response.data.last);
  if (fill === null) return;
  a.sub = fill.sub;
  a.kind = fill.kind;
  a.subOf[fill.kind] = fill.sub;
  a.draft.from = fill.from;
  a.draft.to = fill.to;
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

async function _save() {
  const a = state.add;
  if (a.saving) return;
  const form = state.options.data.add_form;
  const category = _category(form, a.sub);
  const loaded = a.editing === null ? null : (a.editing.who?.keys ?? []);
  const confirming = a.editing === null ? a.confirming ?? null : null;
  const body = transactionBody(a.draft, category, a.draft.when === '' ? nowIn(form.timezone) : a.draft.when, form, loaded, confirming === null ? '' : confirming.recurring_id);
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
    else Object.assign(a, { draft: { ...a.draft, amount: '', amount2: '', description: '', when: '', payee: '', who: null }, payeeHint: '', touched: { sub: false, from: false, to: false } });
    a.error = '';
    // `waiting` marks the line as one about the outbox: it goes when the entry has been sent (core/outbox.js).
    a.flash = { text: WORDS.kept, warn: '', waiting: true };
    window.scrollTo(0, 0);
    _repaint();
    return;
  }
  if (response.ok === true) {
    // The same subcategory and account stay for the next entry. When goes
    // back to now, so a date typed for one entry never lands on the next.
    a.draft.amount = '';
    a.draft.amount2 = '';
    a.draft.description = '';
    a.draft.when = '';
    a.draft.payee = '';
    // The next entry is for you again unless someone is chosen.
    a.draft.who = null;
    a.payeeHint = '';
    // The next entry is a fresh one: a payee used before may fill it in again.
    a.touched = { sub: false, from: false, to: false };
    a.error = '';
    // An answer that says yes and nothing else still gets a sentence, and never an empty box.
    const said = response.data.message, warned = response.data.warning_text;
    a.flash = { text: typeof said === 'string' && said !== '' ? said : 'Saved.', warn: typeof warned === 'string' ? warned : '' };
    window.scrollTo(0, 0);
    document.dispatchEvent(new CustomEvent('lg:reload'));
    return;
  }
  a.error = response.message;
  a.flash = null;
  _repaint();
  if (el('addForm') !== null) el('addForm').scrollIntoView({ block: 'start' });
}

// ── Saving an edit ────────────────────────────────────────────────────────────

// Back to the list. `reload` after a change, so the list and every balance
// are drawn from fresh data; the list stays on its month and filter.
function _leaveEdit(reload) {
  endEdit(state.add);
  window.scrollTo(0, 0);
  if (!reload) { document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'transactions' } })); return; }
  state.section = 'transactions';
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
    if (b.dataset.kind !== undefined) {
      // Back to the subcategory last used for that kind, if there was one.
      a.touched.sub = true;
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
      // Only the chips and the line under them change; nothing typed is touched.
      const w = state.options.data.add_form.who_for;
      const chips = whoChips(w, a.editing === null ? [] : a.editing.whoExtra ?? []);
      a.draft.who = toggleWho(w, chips, chosenWho(w, a.draft), b.dataset.who);
      el('addWho').querySelectorAll('button[data-who]').forEach(chip => chip.setAttribute('aria-pressed', String(a.draft.who.includes(chip.dataset.who))));
      el('addWhoHint').textContent = splitHint(w, chips, a.draft.who, a.editing === null ? null : a.editing.who ?? null);
      return;
    }
    if (b.dataset.pick !== undefined) {
      const row = _category(state.options.data.add_form, b.dataset.pick);
      if (row === undefined) return;
      a.touched.sub = true;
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
    if (name !== 'from' && name !== 'to') return;
    state.add.touched[name] = true;
    _capture();
    _repaint();
    const field = el('add_' + name);
    if (field !== null) field.focus({ preventScroll: true });
  });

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
