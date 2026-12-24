import { _category, chosenSides, hasWho, sameKeys } from './add-draft.js';

// What a payee brings to the add form's draft, with no page: the names the
// field suggests, and the subcategory, accounts and people a payee used before
// fills in (and how that is taken back).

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

// The people a payee was last used for (`last.beneficiaries`, from
// match_payee), for a new entry whose people were not chosen by hand and whose
// category says who it was for. Every one of them must be a chip the form
// offers. Returns the keys, or null for no change. `category` is the one the
// form stands on once payeePrefill has been applied.
export function whoPrefill(add, form, category, last) {
  if (add.editing !== null || last === null || last === undefined || !Array.isArray(last.beneficiaries) || last.beneficiaries.length === 0) return null;
  if (category === undefined || !hasWho(form, category) || add.draft.who !== null) return null;
  const offered = form.who_for.chips.map(chip => chip.beneficiary_key);
  if (!last.beneficiaries.every(key => typeof key === 'string' && offered.includes(key))) return null;
  return sameKeys(last.beneficiaries, form.who_for.default_keys) ? null : [...last.beneficiaries];
}

// Puts what a payee remembers into the form and notes what was there before,
// so it can be said (the server's `fill_text`) and taken back. Nothing
// chosen by hand is overwritten (payeePrefill, whoPrefill). Returns true when
// something was filled in.
// `fields` is what payeePrefill answered for the same form and `last`.
export function applyPayeeMemory(add, form, name, last, fields) {
  // Taken back for this name: it is not filled in again.
  if (add.filled !== null && add.filled !== undefined && add.filled.undone === true && add.filled.name === name) return false;
  const before = { sub: add.sub, kind: add.kind, from: add.draft.from, to: add.draft.to, who: add.draft.who };
  if (fields !== null) {
    add.sub = fields.sub;
    add.kind = fields.kind;
    add.subOf[fields.kind] = fields.sub;
    add.draft.from = fields.from;
    add.draft.to = fields.to;
  }
  const who = whoPrefill(add, form, _category(form, add.sub), last);
  if (who !== null) add.draft.who = who;
  if (fields === null && who === null) return false;
  // What was there before the first fill for this name is what Undo goes back to.
  const first = add.filled !== null && add.filled !== undefined && add.filled.name === name && add.filled.undone !== true ? add.filled.before : before;
  add.filled = typeof last.fill_text === 'string' && last.fill_text !== ''
    ? { name, text: last.fill_text, undo_label: typeof last.undo_label === 'string' ? last.undo_label : '', before: first, undone: false } : null;
  return true;
}

// Undo of the fill: the form is as it was before, and the same name fills in nothing again.
export function undoPayeeMemory(add) {
  const filled = add.filled;
  if (filled === null || filled === undefined || filled.undone === true) return false;
  const b = filled.before;
  add.sub = b.sub;
  add.kind = b.kind;
  if (b.kind !== null && b.sub !== null) add.subOf[b.kind] = b.sub;
  add.draft.from = b.from;
  add.draft.to = b.to;
  add.draft.who = b.who;
  add.filled = { name: filled.name, undone: true };
  return true;
}
