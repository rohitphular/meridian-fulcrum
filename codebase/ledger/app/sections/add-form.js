import { state } from '../core/state.js';
import { el, esc, maxLength } from '../core/utils.js';
import { nowIn, whenWords } from '../core/clock.js';
import { pageHead, card, chip, message, emptyState, button, icon, segmented } from '../core/ui.js';
import { trailOf } from '../core/trail.js';
import { _category, settle, pickList, chosenSides, twoCurrencies, amountLabel, rateLine, blocked, needsSecond, hasWho, chosenWho, whoChips, whoTicks, whoHint } from './add-draft.js';
import { payeeList } from './add-payee.js';
import { suggestionsHtml, fromLine } from './add-suggest.js';
import { nameField, nameList, tickField, tickedText, placeList } from '../core/combo.js';
import { takesProject, projectField, shownProject, projectReminder } from './project-field.js';

// The add form's markup: the page in each of its states, the form and its
// fields, and the category picker's list. Drawn from state.add and get_options.

export let _now = '';   // the When value drawn for "now": a field still holding it was not touched

export const UNREADABLE = 'The server sent an answer the app could not read. Try again.';
const LAST_LABEL = 'Same date and time as the last entry';
// The form's heading on a new entry (forms.js names the screen the same).
export const NEW_TITLE = 'New transaction';

function _readable(form) {
  return form !== null && typeof form === 'object' && Array.isArray(form.kinds) && Array.isArray(form.categories) && Array.isArray(form.accounts)
    && form.categories.every(row => row !== null && typeof row === 'object' && (row.from === null || Array.isArray(row.from?.account_ids)) && (row.to === null || Array.isArray(row.to?.account_ids)));
}

export function _page() {
  const o = state.options;
  const e = state.add.editing;
  const c = state.add.confirming ?? null;
  const title = e === null ? NEW_TITLE : 'Edit transaction';
  // Where the form was opened from is above its title (0.55): Transactions, or Recurring for an expected item.
  const head = pageHead(title, typeof e?.ref === 'string' ? e.ref : '', '', trailOf(c !== null ? 'recurring' : 'transactions', [{ label: title }]));
  // The way back to where the form was opened from: the list, or Recurring for an expected item.
  const back = c !== null ? button(c.back_label, { id: 'addBack', iconName: 'left' }) : button('Back to Transactions', { id: 'addCancel', iconName: 'left' });
  const failed = text => head + card('', message('err', text) + `<div class="ctl">${button('Try again', { id: 'addRetry', iconName: 'sync', variant: 'primary' })}${back}</div>`);
  if (e !== null && e.status === 'failed') return failed(e.message);
  if (e !== null && e.status !== 'ok') return head + card('', '<p class="mut" role="status">Loading the transaction…</p>');
  if (o.status === 'failed') return failed(o.message);
  if (o.status !== 'ok') return head + card('', '<p class="mut" role="status">Loading the form…</p>');
  const form = o.data.add_form ?? null;
  if (!_readable(form)) return failed(UNREADABLE);
  if (form.categories.length === 0) {
    return head + card('', emptyState('tag', form.empty_text)
      + `<div class="ctl tx-first">${button('Open Categories', { iconName: 'tag', variant: 'primary', data: { go: 'categories' } })}${back}</div>`);
  }
  Object.assign(state.add, settle(state.add, form));
  return head + `<div class="addwrap">${_form(form)}</div>`;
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
    + '</div>';   // which kinds of account it takes is the list itself (1.1)
}

// The payee: a field to type a name in or pick one of the payees there are. The line under
// it is the server's, about the name as typed (match_payee).
function _payee(form, category, d) {
  // With a name in the field the line is the server's about that name, or nothing until it has answered.
  const hint = d.payee === '' ? '' : state.add.payeeHint;   // what the field is for is in the field itself (1.1)
  return `<div class="field wide"><label for="addPayee">${esc(category.payee.label)}</label>`
    + `${nameField('addPayee', 'addPayees', d.payee, `data-field="payee" autocapitalize="words"${maxLength(state.options.data.limits, 'name')} placeholder="${esc(category.payee.placeholder)}"`)}`
    + nameList('addPayees', payeeList(form, category).map(payee => payee.name))
    + `<span class="hint" id="addPayeeHint" aria-live="polite">${esc(hint)}</span>${filledLine(state.add)}</div>`;
}

// What a payee used before filled in, in the server's words, with the way back.
export function filledLine(add) {
  const f = add.filled;
  if (add.editing !== null || f === null || f === undefined || f.undone === true || typeof f.text !== 'string') return '';
  return `<p class="add-filled" id="addFilled" role="status">${icon('check')}<span>${esc(f.text)}</span>`
    + (f.undo_label === '' ? '' : `<button type="button" class="link" id="addFillUndo">${icon('undo')}${esc(f.undo_label)}</button>`) + '</p>';
}

// Who it was for: one field that says who is chosen and opens on everyone, to tick (0.66), and under
// it the split that will be stored.
function _who(form, d) {
  const w = form.who_for;
  const e = state.add.editing;
  const chips = whoChips(w, e === null ? [] : e.whoExtra ?? []);
  const keys = chosenWho(w, d);
  return `<div class="field wide"><span class="eyebrow" id="addWhoL">${esc(w.label)}</span>`
    + tickField('addWho', 'addWhoL', 'addWhoHint', whoTicks(chips, keys), 'who')
    + `<span class="hint" id="addWhoHint" aria-live="polite">${esc(whoHint(w, chips, keys, _stored()))}</span></div>`;
}

// The split the people on screen came with: an edited transaction's, or a
// repeated one's. null when the split will be the server's even one.
export function _stored() {
  const a = state.add;
  if (a.editing !== null) return a.editing.who ?? null;
  return (a.confirming ?? null) === null ? a.split ?? null : null;
}

// What is filled in already and seldom changed: when, who it was for, its project and a description, behind one line that
// says what they stand on (1.1). Open where they matter: a transaction being changed or confirmed, a refusal, a category
// that nearly always has a project, and a date to take over from the last entry.
function _more(form, category, always) {
  const a = state.add;
  const open = always || a.more === true || a.error !== '' || lastLine(a) !== '' || (takesProject(form, category) && projectReminder(a, category) !== '' && shownProject(a, form, category) === '');
  return `<details class="add-more" id="addMore"${open ? ' open' : ''}><summary>${icon('right')}<span class="add-more-t">More details</span><span class="m" id="addMoreSaid">${esc(moreSaid(form, category))}</span></summary><div class="form">${_moreFields(form, category)}</div></details>`;
}

// The line beside "More details": what will be saved if nobody opens it.
export function moreSaid(form, category) {
  const a = state.add, d = a.draft;
  const project = takesProject(form, category) ? shownProject(a, form, category) : '';
  return [d.whenEmpty === true ? '' : d.when === '' ? 'Now' : whenWords(d.when),
    hasWho(form, category) ? tickedText(whoTicks(whoChips(form.who_for, a.editing?.whoExtra ?? []), chosenWho(form.who_for, d))) : '',
    project === '' ? '' : form.project.options.find(option => option.value === project)?.label ?? '',
    d.description.trim()].filter(text => text !== '').join(' \u00b7 ');
}

function _moreFields(form, category) {
  const a = state.add, d = a.draft;
  return `<div class="field"><label for="addWhen">When</label><input id="addWhen" data-field="when" type="datetime-local"${typeof form.earliest_at === 'string' && form.earliest_at !== '' ? ` min="${esc(form.earliest_at)}"` : ''} value="${esc(d.whenEmpty === true ? '' : d.when === '' ? _now : d.when)}">${lastLine(a)}</div>`
    + (hasWho(form, category) ? _who(form, d) : '')
    + (takesProject(form, category) ? projectField(form.project, 'addProject', shownProject(a, form, category), { data: 'data-project', wide: true, reminder: projectReminder(a, category) }) : '')
    + `<div class="field wide"><label for="addDescription">Description</label><input id="addDescription" data-field="description"${maxLength(state.options.data.limits, 'description')} placeholder="Optional" value="${esc(d.description)}"></div>`;
}

function _form(form) {
  const a = state.add;
  const d = a.draft;
  const category = _category(form, a.sub);
  const chosen = chosenSides(category, d);
  const pair = twoCurrencies(form, category, d);
  const rule = category.rule_text ?? '';
  _now = nowIn(form.timezone);
  const kinds = segmented(form.kinds.map(kind => ({ key: kind.kind_key, label: kind.kind_value, icon: kind.icon, hint: kind.hint })), { value: a.kind, name: 'kind', className: 'kinds', labelledBy: 'addKindL' });
  // The list opens over the form (0.69), as every list to choose from does: nothing under it moves.
  const picker = !a.pick ? ''
    : `<div class="combo-l picker" id="addPickList"><div class="search full">${icon('search')}<input id="addPickQ" type="search" autocomplete="off" enterkeyhint="search" aria-label="Search categories" placeholder="Search categories" value="${esc(a.q)}"></div><div class="picklist" id="addPicks"></div></div>`;

  const e = a.editing;
  const c = a.confirming ?? null;
  const off = blocked(category) || needsSecond(category, d) ? ' disabled' : '';
  // A new entry has two saves: Save goes back to the list, where the entry is;
  // the other (the server's words; a server that sends none offers none) keeps
  // the form for the next entry, as every save did before 0.39.
  const more = e === null && c === null && typeof form.save_more_label === 'string' && form.save_more_label !== ''
    ? `<button type="button" id="addSaveMore"${off}>${icon('plus')}${esc(form.save_more_label)}</button>` : '';
  const save = `<button type="submit" class="primary" id="addSave"${off}>${icon('check')}${esc(e === null ? form.save_new_label : form.save_label)}</button>`
    + more
    + (c !== null ? '' : button('Cancel', { id: 'addCancel', iconName: 'x' }))
    + (c === null ? '' : button(c.back_label, { id: 'addBack', iconName: 'left' }));

  return (a.flash === null || e !== null || c !== null ? '' : `<div id="addFlash">${message('ok', a.flash.text)}${a.flash.warn === '' ? '' : message('warn', a.flash.warn)}</div>`)
    + fromLine(a)
    + '<form class="card add-form" id="addForm" novalidate autocomplete="off">'
    + (a.error === '' ? '' : message('err', a.error))
    + (c === null || c.note === '' ? '' : message('warn', c.note))
    // A transaction that may already be this one: the server's sentence, and its way out of saving a second.
    + (c === null || (c.possible ?? null) === null ? '' : `<div id="addPossible">${message('warn', c.possible.text)}<div class="ctl">${button(c.possible.label, { id: 'addIsThis', iconName: 'check' })}</div></div>`)
    + (e === null || e.note === '' ? '' : message('warn', e.note))
    + `<div class="field add-kind"><span class="eyebrow" id="addKindL">Kind</span>${kinds}</div>`
    + '<div class="form">'
    + `<div class="field wide amount"><label for="addAmount" id="addAmountL">${esc(amountLabel(form, category, d))}</label><input id="addAmount" data-field="amount" inputmode="decimal" placeholder="${esc((a.from?.hint ?? '') === '' ? '0.00' : a.from.hint)}" value="${esc(d.amount)}"></div>`
    + (pair === null ? '' : `<div class="field wide"><label for="addAmount2">${esc(pair.received.received_label)}</label><input id="addAmount2" data-field="amount2" inputmode="decimal" placeholder="0.00" value="${esc(d.amount2)}"><span class="hint" id="addRate" aria-live="polite">${esc(rateLine(form, pair, d))}</span></div>`)
    + `<div class="field wide"><span class="eyebrow" id="addPickL">Category</span><div class="combo">`
    + `<button type="button" class="pick" id="addPick" aria-expanded="${a.pick}" aria-labelledby="addPickL addPickT" aria-describedby="addPickHint">${chip(category.icon, category.kind_key)}<span class="body"><span class="t" id="addPickT">${esc(category.subcategory_value)}</span><span class="m">${esc(category.category_value)}</span></span>${icon(a.pick ? 'x' : 'search')}</button>`
    + picker + `</div><span class="vh" id="addPickHint">${esc(category.description)}</span></div>`
    + _side('from', category.from, category.from === null ? [] : category.from.account_ids, chosen.from, category.from === null ? '' : category.from.empty_text, form)
    + _side('to', category.to, chosen.toIds, chosen.to, category.to === null ? '' : (category.to.account_ids.length === 0 ? category.to.empty_text : form.other_empty_text), form)
    + (category.payee ? _payee(form, category, d) : '')
    + _more(form, category, c !== null || e !== null)
    + `<div class="field wide"><div class="ctl">${save}</div></div>`
    + '</div></form>'
    + (rule === '' ? '' : `<p class="hint add-rule">${esc(rule)}</p>`)
    // Only under a new entry (add-suggest.js); on a phone it stands over the form.
    + (e !== null || c !== null ? '' : `<section class="add-suggest${(a.from ?? null) === null ? '' : ' filled'}" id="addSuggest" aria-label="Suggestions">${suggestionsHtml(a)}</section>`);
}

// The entry just saved had a date of its own: the next one starts at now, and
// that date is one press away under the field.
export function lastLine(add) {
  if (add.editing !== null || (add.confirming ?? null) !== null || typeof add.lastWhen !== 'string' || add.lastWhen === '' || add.draft.when !== '') return '';
  return `<span class="add-kept" id="addKept"><button type="button" class="link" id="addWhenLast">${icon('calendar')}${esc(LAST_LABEL)}</button></span>`;
}

// The categories under their field or over it, wherever there is room; tall enough for the search box and a few rows.
const PICKS_TALLEST = 380;
function _placePicks() {
  const list = el('addPickList');
  if (list !== null && list.hidden !== true) placeList(el('addPick'), list, PICKS_TALLEST);
}
globalThis.visualViewport?.addEventListener?.('resize', _placePicks);

// A press elsewhere, or the keyboard in another field, shuts the list and does what it was for: nothing is drawn again.
function _shutPicks(e) {
  const list = state.add.pick === true ? el('addPickList') : null;
  if (list === null || typeof e.target?.closest !== 'function' || el('addPick').parentNode.contains(e.target)) return;
  Object.assign(state.add, { pick: false, q: '' });
  list.remove();
  el('addPick').setAttribute('aria-expanded', 'false');
}
for (const type of ['pointerdown', 'focusin']) globalThis.document?.addEventListener?.(type, _shutPicks);

// Draws the picker's list only, leaving its search box alone so typing is
// never interrupted.
export function _paintPicks() {
  const a = state.add;
  _placePicks();
  const rows = pickList(state.options.data.add_form.categories, a.kind, a.q);
  el('addPicks').innerHTML = rows.length === 0
    ? `<p class="mut add-none">No category matches “${esc(a.q.trim())}”.</p>`
    : rows.map(row =>
      `<button type="button" data-pick="${esc(row.subcategory_key)}" aria-pressed="${row.subcategory_key === a.sub}">${chip(row.icon, row.kind_key)}<span class="body"><span class="t">${esc(row.subcategory_value)}</span><span class="m">${esc(row.category_value)}${row.kind_key === a.kind ? '' : ` · ${esc(row.kind_value)}`}</span></span></button>`).join('');
}
