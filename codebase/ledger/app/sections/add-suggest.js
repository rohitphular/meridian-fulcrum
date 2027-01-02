import { state } from '../core/state.js';
import { el, esc } from '../core/utils.js';
import { chip, icon } from '../core/ui.js';

// New transaction: the suggestions under the form (on a phone a row over it), and what one fills in (1.6). What is
// suggested, in what order and why, is the server's (view_suggestions; match_payee's `usual` once a payee is chosen).
// A press fills the form and saves nothing.

// The list on show: what is usual with the payee that was chosen, until one of them is pressed; else everything.
export function suggestList(add) {
  const usual = add.usual ?? null;
  return usual !== null && usual.name === add.draft.payee && (add.from ?? null) === null ? usual.list : add.suggest?.data ?? null;
}

export function paintSuggestions() {
  const box = el('addSuggest');
  if (box !== null) { box.innerHTML = suggestionsHtml(state.add); box.classList.toggle('filled', (state.add.from ?? null) !== null); }
}

export function suggestionsHtml(add) {
  const list = suggestList(add);
  if (list === null || list.items.length === 0) return '';
  const all = add.allSuggested === true, chosen = add.from?.key ?? '';
  return `<div class="sug-h"><h2>${esc(list.title)}</h2><span class="m">${esc(list.hint)}</span></div><div class="sug-l${all ? ' all' : ''}">`
    + list.items.map((item, i) => [item, i < list.first ? '' : ' later']).map(([item, later]) => `<button type="button" class="sug${later}" data-suggest="${esc(item.key)}" aria-pressed="${item.key === chosen}">${chip(item.icon, item.kind_key)}<span class="body"><span class="t">${esc(item.title)}</span><span class="m">${esc(item.sub)}</span></span><span class="sug-a"><strong>${esc(item.amount_text)}</strong><span class="sug-w${item.due ? ' due' : ''}">${esc(item.why)}</span></span></button>`).join('')
    + '</div>' + ((list.more_label ?? '') === '' ? '' : `<button type="button" class="link sug-more" id="addSugAll" aria-expanded="${all}">${icon(all ? 'x' : 'list')}${esc(all ? list.less_label : list.more_label)}</button>`);
}

// What the form was filled from, with the way back.
export function fromLine(add) {
  const from = add.from ?? null;
  if (from === null || add.editing !== null || (add.confirming ?? null) !== null) return '';
  return `<div class="add-from" id="addFrom" role="status">${icon('check')}<span>${esc(from.text)}</span>`
    + (from.recurring === null ? '' : `<button type="button" class="link" id="addMakeRec">${icon('repeat')}${esc(from.recurring.label)}</button>`)
    + `<button type="button" class="link" id="addFillBack">${icon('undo')}${esc(from.undo_label)}</button></div>`;
}

// Puts a suggestion into the form. What was there is kept for Undo; pressing another one keeps the first "before".
export function fillWith(add, item) {
  const f = item.prefill;
  const before = add.from?.before ?? { sub: add.sub, kind: add.kind, draft: { ...add.draft }, touched: { ...add.touched }, split: add.split ?? null, payeeHint: add.payeeHint };
  Object.assign(add, {
    sub: f.subcategory_key, kind: null,
    draft: { amount: f.amount, amount2: '', from: f.from_account_id, to: f.to_account_id, when: f.occurred_at, description: f.description, payee: f.payee_name, who: f.beneficiaries.length === 0 ? null : [...f.beneficiaries], ...(f.project_id === '' ? {} : { project: f.project_id }) },
    // Everything was chosen: its payee fills in nothing more.
    touched: { sub: true, from: true, to: true },
    from: { key: item.key, recurring_id: f.recurring_id, text: item.fill_text, undo_label: item.undo_label, hint: item.hint, recurring: item.recurring, before },
    requestId: null, sent: null, split: null, filled: null, lastWhen: '', pick: false, q: '', error: '', flash: null, payeeHint: '',
  });
}

export function undoFill(add) {
  const b = add.from.before;
  Object.assign(add, { sub: b.sub, kind: b.kind, draft: { ...b.draft }, touched: { ...b.touched }, split: b.split, payeeHint: b.payeeHint, from: null, requestId: null, sent: null, error: '' });
}
