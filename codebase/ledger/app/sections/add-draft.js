import { fill } from '../core/paint.js';
import { searchCategories } from '../core/category-search.js';
import { impliedRate } from '../core/implied-rate.js';

// The add form's draft, with no page: the id a draft is saved under, what the
// form stands on (subcategory, accounts, amounts, who it was for), what a save
// sends, and how the draft is handed to and back from an edit or a confirmation.
// Everything here is given what it works on and touches nothing else.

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

// ── Pure pieces (tested without a page) ───────────────────────────────────────

export const _category = (form, key) => form.categories.find(row => row.subcategory_key === key);

// The subcategory and kind the form stands on: the chosen subcategory when the
// lists still carry it (its kind follows), else the first one of the chosen
// kind, else of the server's default kind.
export function settle(add, form) {
  const chosen = _category(form, add.sub);
  if (chosen !== undefined) return { kind: chosen.kind_key, sub: chosen.subcategory_key };
  const kind = form.kinds.some(k => k.kind_key === add.kind) ? add.kind : form.default_kind;
  // The server may name the subcategory a kind opens on (default_subcategory_key, 0.43); else the first of its list.
  const opensOn = form.kinds.find(k => k.kind_key === kind)?.default_subcategory_key;
  const first = form.categories.find(row => row.kind_key === kind && row.subcategory_key === opensOn) ?? form.categories.find(row => row.kind_key === kind) ?? form.categories[0];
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
// `split` is the people and shares a repeated transaction came with
// ({ keys, shares }): while the same people are chosen they are sent with
// their shares, so the copy is split as the original was.
export function transactionBody(draft, category, when, form, loaded = null, recurringId = '', split = null) {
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
  // The project, only once it was chosen (none is a choice): otherwise the server fills it in (project-field.js).
  if (category.project === true && typeof draft.project === 'string') body.project_id = draft.project;
  // Who it was for, where the category takes it: the keys only; the server does the split.
  // A transaction being edited whose people were not changed sends none, and
  // so keeps the split it has, whatever its shares.
  if (hasWho(form, category)) {
    const keys = chosenWho(form.who_for, draft);
    if (split !== null && split !== undefined && loaded === null && sameKeys(split.keys, keys)) body.beneficiaries = split.shares.map(share => ({ beneficiary_key: share.beneficiary_key, share_percent: share.share_percent }));
    else if (loaded === null || !sameKeys(loaded, keys)) body.beneficiaries = keys.map(key => ({ beneficiary_key: key }));
  }
  return body;
}

// What a save sends as When: the moment typed; `now` while the field was left
// as the form drew it; and nothing at all when the field was emptied
// (`draft.whenEmpty`), which the server refuses with its sentence.
export function whenSent(draft, now) {
  if (draft.whenEmpty === true) return '';
  return draft.when === '' ? now : draft.when;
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

// Everyone, as the field ticks them (core/combo.js).
export const whoTicks = (chips, keys) => chips.map(chip => ({ key: chip.beneficiary_key, label: chip.beneficiary_value, on: keys.includes(chip.beneficiary_key) }));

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

// Under the field only when it is shared: with one person the field has said it all (1.1).
export const whoHint = (whoFor, chips, keys, loaded = null) => (keys.length < 2 ? '' : splitHint(whoFor, chips, keys, loaded));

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
      // Never filled in on an edit: what it has, or none. (A server that sends none is told none.)
      ...(typeof transaction.project_id === 'string' ? { project: transaction.project_id } : {}),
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
  // `possible` is the server's word about a transaction that may already be
  // this one ({ transaction_id, text, label }), or null; `date` the day expected.
  const possible = prefill.possible !== null && typeof prefill.possible === 'object' && typeof prefill.possible.transaction_id === 'string'
    && typeof prefill.possible.text === 'string' && typeof prefill.possible.label === 'string' ? prefill.possible : null;
  add.confirming = { recurring_id: prefill.recurring_id, date: prefill.date ?? '', note: prefill.note ?? '', back_label: prefill.back_label ?? '', project_id: prefill.project_id ?? '', possible, keep };
  add.requestId = null;
  add.sub = prefill.subcategory_key;
  add.kind = null;
  add.draft = { amount: prefill.amount, amount2: '', from: prefill.from_account_id, to: prefill.to_account_id, when: prefill.occurred_at, description: typeof prefill.description === 'string' ? prefill.description : '', payee: prefill.payee_name ?? '', who: null };
  // Everything was chosen for this entry: a payee used before fills in nothing.
  add.touched = { sub: true, from: true, to: true };
  add.split = null;
  add.filled = null;
  add.from = null;
  add.lastWhen = '';
  add.pick = false;
  add.q = '';
  add.error = '';
  add.flash = null;
  // The server's line about the payee it prefilled (one that is retired says so), as for a typed name.
  add.payeeHint = typeof prefill.payee_hint === 'string' ? prefill.payee_hint : '';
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
