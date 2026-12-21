import { state } from '../core/state.js';
import { LedgerAPI } from '../core/api.js';
import { el, esc } from '../core/utils.js';
import { loadOptions } from '../core/options.js';
import { searchCategories } from '../core/category-search.js';
import { nowIn } from '../core/clock.js';
import { impliedRate } from '../core/implied-rate.js';
import { pageHead, card, chip, message, emptyState, button, icon, showMsg } from '../core/ui.js';

let _mount = null;
let _now = '';   // the When value drawn for "now": a field still holding it was not touched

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
  return form.rate_text.replace('{from}', pair.sent.currency_code).replace('{rate}', rate).replace('{to}', pair.received.currency_code);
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
// server checks all of it again.
export function transactionBody(draft, category, when, form) {
  const body = { subcategory_key: category.subcategory_key, occurred_at: when, description: draft.description };
  const chosen = chosenSides(category, draft);
  const two = category.from !== null && category.to !== null && twoCurrencies(form, category, draft) !== null;
  if (category.from !== null) { body.from_account_id = chosen.from; body.from_amount = draft.amount; }
  if (category.to !== null) { body.to_account_id = chosen.to; body.to_amount = two ? draft.amount2 : draft.amount; }
  return body;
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
    },
  };
}

// The edit is over, saved or not: the form goes back to the new entry it held.
export function endEdit(add) {
  if (add.editing === null) return;
  const keep = add.editing.keep;
  add.editing = null;
  add.sub = keep.sub;
  add.kind = keep.kind;
  add.draft = { ...keep.draft };
  add.pick = false;
  add.q = '';
  add.error = '';
}

// ── Markup ────────────────────────────────────────────────────────────────────

const UNREADABLE = 'The server sent an answer the app could not read. Try again.';

function _readable(form) {
  return form !== null && typeof form === 'object' && Array.isArray(form.kinds) && Array.isArray(form.categories) && Array.isArray(form.accounts)
    && form.categories.every(row => (row.from === null || Array.isArray(row.from.account_ids)) && (row.to === null || Array.isArray(row.to.account_ids)));
}

function _page() {
  const o = state.options;
  const e = state.add.editing;
  const title = e === null ? 'Add transaction' : 'Edit transaction';
  const back = e === null ? '' : button('Back to Transactions', { id: 'addCancel', iconName: 'left' });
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
    return `<div class="field"><span class="eyebrow">${esc(side.label)}</span><p class="add-none">${esc(emptyText)} <button type="button" class="link" data-go="accounts">${esc(form.accounts_link)}</button></p><span class="hint">${esc(side.hint)}</span></div>`;
  }
  const options = form.accounts.filter(account => ids.includes(account.id));
  return `<div class="field"><label for="${esc(id)}">${esc(side.label)}</label>`
    + `<select id="${esc(id)}" data-field="${esc(name)}">${options.map(account => `<option value="${esc(account.id)}"${account.id === chosen ? ' selected' : ''}>${esc(account.label)}</option>`).join('')}</select>`
    + `<span class="hint">${esc(side.hint)}</span></div>`;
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
  const save = `<button type="submit" class="primary" id="addSave"${blocked(category) || needsSecond(category, d) ? ' disabled' : ''}>${icon('check')}${e === null ? 'Save transaction' : 'Save changes'}</button>`
    + (e === null ? '' : button('Cancel', { id: 'addCancel', iconName: 'x' }));

  return (a.flash === null || e !== null ? '' : `<div id="addFlash">${message('ok', a.flash.text)}${a.flash.warn === '' ? '' : message('warn', a.flash.warn)}</div>`)
    + '<form class="card add-form" id="addForm" novalidate autocomplete="off">'
    + (a.error === '' ? '' : message('err', a.error))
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
    + `<div class="field"><label for="addWhen">When</label><input id="addWhen" data-field="when" type="datetime-local" value="${esc(d.when === '' ? _now : d.when)}"></div>`
    + `<div class="field wide"><label for="addDescription">Description</label><input id="addDescription" data-field="description" placeholder="Optional" value="${esc(d.description)}"></div>`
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
  a.kind = kind;
  a.sub = key;
  if (key !== null) a.subOf[kind] = key;
  a.pick = false;
  a.q = '';
  a.error = '';
  _repaint();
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
    e.status = 'ok';
    e.updated_at = data.updated_at;
    e.note = data.note ?? '';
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
  const body = transactionBody(a.draft, category, a.draft.when === '' ? nowIn(form.timezone) : a.draft.when, form);
  if (a.editing !== null) { _saveEdit(body); return; }
  a.saving = true;
  const response = await LedgerAPI.createTransaction(body);
  a.saving = false;
  if (response.ok === true) {
    // The same subcategory and account stay for the next entry. When goes
    // back to now, so a date typed for one entry never lands on the next.
    a.draft.amount = '';
    a.draft.amount2 = '';
    a.draft.description = '';
    a.draft.when = '';
    a.error = '';
    a.flash = { text: response.data.message, warn: response.data.warning_text };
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
  if (state.add.editing !== e) return;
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
    if (b.dataset.pick !== undefined) {
      const row = _category(state.options.data.add_form, b.dataset.pick);
      if (row === undefined) return;
      _choose(row.subcategory_key, row.kind_key);
      el('addPick').focus({ preventScroll: true });
    }
  });

  root.addEventListener('input', e => {
    if (e.target.id === 'addPickQ') { state.add.q = e.target.value; _paintPicks(); return; }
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
    if (name !== 'from' && name !== 'to') return;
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
  if (state.section === 'add' && _mount !== null) renderAdd(_mount);
}
