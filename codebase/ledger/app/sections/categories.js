import { menuShown, pressMenu } from '../core/row-menu.js';
import { state } from '../core/state.js';
import { draw, fill, focusNext, byAttr } from '../core/paint.js';
import { LedgerAPI } from '../core/api.js';
import { el, esc } from '../core/utils.js';
import { searchCategories } from '../core/category-search.js';
import { disclosure, badge, badges, pageHead, toolbar, segmented, card, chip, message, emptyState, button, icon, showMsg } from '../core/ui.js';
import { trailOf } from '../core/trail.js';

// Row actions that work. A row's `actions_later` names the ones the server
// says are not offered on that row (a retired one).
const ACTION_HANDLERS = {
  // Opens the add form on this subcategory; what is already typed there stays.
  add: key => {
    state.add = { ...state.add, sub: key, kind: null, pick: false, q: '', error: '', flash: null, touched: { ...state.add.touched, sub: true } };
    document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'add' } }));
  },
  // Opens the Transactions list on exactly this subcategory, for the month
  // on screen. The server does the narrowing.
  transactions: key => {
    state.transactions = { ...state.transactions, status: 'idle', data: null, message: '', open: null, deleting: null, kind: '', q: '', sub: key, group: '', via: false, span: '' };
    document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'transactions' } }));
  },
  // Opens Budget with this subcategory chosen and the amount ready to type.
  budget: key => {
    state.budget = { ...state.budget, sub: key, amount: '', error: '', focus: true };
    document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'budget' } }));
  },
  // Opens the new recurring form on this subcategory.
  recurring: key => {
    state.recurring = { ...state.recurring, open: null, form: { id: null, sub: key, draft: null, error: '', stopping: false, endTouched: false } };
    document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'recurring' } }));
  },
};

let _mount = null;
// A change is on its way: nothing else is sent until it is answered.
let _sending = false;

export function renderCategories(mount) {
  _mount = mount;
  const c = state.categories;
  mount.innerHTML = `<div id="catRoot">${_page()}</div>`;
  if (c.status === 'ok' && c.data.total > 0) _paintList();
  _attachEvents();
  if (c.status === 'idle') _load();
}

function _page() {
  const c = state.categories;
  if (c.status === 'failed') {
    return pageHead('Categories') + card('', message('err', c.message) + button('Try again', { id: 'catRetry', iconName: 'sync', variant: 'primary' }));
  }
  if (c.status !== 'ok') return pageHead('Categories') + card('', '<p class="mut" role="status">Loading categories…</p>');
  if (c.data.total === 0) {
    return pageHead('Categories') + card('', emptyState('tag', 'The category lists have not been set up in the sheet yet.', button('Set up the lists', { id: 'catSeed', iconName: 'plus', variant: 'primary' })));
  }
  // Three levels (0.55): the TYPE is chosen here, one at a time; its categories are the headings of the list and
  // their subcategories the rows under each. One toolbar: the types, each with how much is in it, then the
  // search (which looks in every type) and, at the right, the button that folds or unfolds every category.
  // What the three levels are is said behind the disclosure, in the server's words.
  const d = c.data, w = _words(d);
  const type = shownType(d, c.kind);
  const first = type === null || type.kind_key === firstType(d);
  const title = typeof d.title === 'string' && d.title !== '' ? d.title : 'Categories';
  const types = segmented(typesOf(d).map(one => ({ key: one.kind_key, label: one.kind_value, icon: one.icon, count: one.count_text })),
    { value: type === null ? '' : type.kind_key, name: 'kind', id: 'catKinds', className: 'cat-types', label: d.show?.label ?? '' });
  return pageHead(first ? title : type.kind_value, ' ', '', first ? [] : trailOf('categories', [{ label: type.kind_value }], title))
    + toolbar(types + `<div class="search">${icon('search')}<input id="catQ" type="search" autocomplete="off" enterkeyhint="search" aria-label="${esc(w.search_label)}" placeholder="${esc(w.search_label)}" value="${esc(c.q)}"></div>`,
      `<button type="button" id="catFold" aria-pressed="false"></button>`, { className: 'cat-tools' })
    + disclosure(d.how)
    + '<div class="cat-tree" id="catList"></div>'
    + _scopes(d);
}

// ── Pure pieces (tested without a page) ───────────────────────────────────────

// The words of the screen are the server's (view_categories' `words`); one it does not send is left empty.
const _WORDS = { search_label: '', expand_label: '', collapse_label: '', empty_text: '', no_match_text: '', found_text: '' };
const _words = data => ({ ..._WORDS, ...(data.words !== null && typeof data.words === 'object' ? data.words : {}) });

// The types as the server lists them (0.55), or its kinds from a server that sends none.
export function typesOf(data) {
  const list = Array.isArray(data.types) ? data.types : data.kinds.map(kind => ({ kind_key: kind.kind_key, kind_value: kind.kind_value }));
  return list.filter(one => one !== null && typeof one === 'object' && typeof one.kind_key === 'string' && typeof one.kind_value === 'string');
}

// The type the screen opens on, and the one it shows for `kind` ('' is the first).
export const firstType = data => (typeof data.show?.default_type === 'string' && data.show.default_type !== '' ? data.show.default_type : typesOf(data)[0]?.kind_key ?? '');
export function shownType(data, kind) {
  const types = typesOf(data);
  return types.find(one => one.kind_key === kind) ?? types.find(one => one.kind_key === firstType(data)) ?? types[0] ?? null;
}

// What the list holds: the rows of the type shown, or, while something is searched for, the rows of every type
// that match. They come as [{ type, groups: [{ category, rows }] }], in the server's order. A category's heading
// (its icon, how many it holds, its badge) is the server's `categories` entry; a server that sends none gets the
// name alone.
export function categoryTree(data, kind, q) {
  const searching = q.trim() !== '';
  const type = shownType(data, kind);
  const rows = searchCategories(data.rows.filter(row => searching || type === null || row.kind_key === type.kind_key), q);
  const heads = Array.isArray(data.categories) ? data.categories : [];
  const tree = [];
  for (const row of rows) {
    let branch = tree.find(one => one.type.kind_key === row.kind_key);
    if (branch === undefined) { branch = { type: typesOf(data).find(one => one.kind_key === row.kind_key) ?? { kind_key: row.kind_key, kind_value: row.kind_value }, groups: [] }; tree.push(branch); }
    let group = branch.groups.find(one => one.category.category_key === row.category_key);
    if (group === undefined) {
      group = { category: heads.find(one => one.category_key === row.category_key) ?? { category_key: row.category_key, category_value: row.category_value, kind_key: row.kind_key, icon: row.icon, count_text: '', badge: null }, rows: [] };
      branch.groups.push(group);
    }
    group.rows.push(row);
  }
  return { searching, shown: rows.length, tree };
}

// ── Markup ────────────────────────────────────────────────────────────────────

// The groups of accounts a category can name, folded under the list. Its title, sentence and headings are the
// server's (`scopes_fold`, 0.48); without them nothing is drawn.
function _scopes(data) {
  const fold = data.scopes_fold;
  if (fold === null || typeof fold !== 'object' || typeof fold.title !== 'string' || !Array.isArray(fold.columns)) return '';
  return `<details class="card fold"><summary>${esc(fold.title)}</summary><p class="sub">${esc(fold.text ?? '')}</p>`
    + `<div class="scroll"><table aria-label="${esc(fold.title)}"><thead><tr>${fold.columns.map(label => `<th>${esc(label)}</th>`).join('')}</tr></thead><tbody>${data.scopes.map(s => `<tr><td>${esc(s.scope_value)}</td><td class="mut">${esc(s.subtypes_text)}</td><td class="mut">${esc(s.accounts_text)}</td></tr>`).join('')}</tbody></table></div></details>`;
}

// Draws the parts that change while searching, leaving the search box alone so
// typing is never interrupted.
function _paintList() {
  const c = state.categories, d = c.data, w = _words(d);
  const { searching, shown, tree } = categoryTree(d, c.kind, c.q);
  const type = shownType(d, c.kind);

  // One line of facts (0.46), the server's words: what is in the type shown, or how many were found.
  el('catRoot').querySelector('.ph .sub').textContent = searching ? fill(w.found_text !== '' ? w.found_text : d.narrowed_text ?? '', { shown })
    : typeof type?.summary === 'string' ? type.summary : d.summary;
  el('catKinds')?.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(!searching && type !== null && b.dataset.kind === type.kind_key)));
  // The one button folds every category, or unfolds them all when any is folded.
  const shut = c.shut ?? {};
  const anyShut = !searching && tree.some(branch => branch.groups.some(group => shut[group.category.category_key] === true));
  const fold = el('catFold');
  if (fold !== null) { fold.innerHTML = icon(anyShut ? 'plus' : 'minus') + esc(anyShut ? w.expand_label : w.collapse_label); fold.dataset.fold = anyShut ? 'open' : 'shut'; fold.hidden = searching || shown === 0; }

  if (shown === 0) {
    el('catList').innerHTML = `<div class="card">${emptyState('search', searching ? fill(w.no_match_text, { q: c.q.trim() }) : w.empty_text)}</div>`;
    return;
  }
  // A type is named over its categories only while several are on screen (a search): otherwise the control above says it.
  el('catList').innerHTML = tree.map(branch => `<section class="cat-type" data-kind="${esc(branch.type.kind_key)}">`
    + (searching ? `<h2 class="cat-type-h">${typeof branch.type.icon === 'string' && branch.type.icon !== '' ? icon(branch.type.icon) : ''}${esc(branch.type.kind_value)}</h2>` : '')
    + `<div class="cat-groups">${branch.groups.map(group => _group(group, searching)).join('')}</div></section>`).join('');
}

// One category: its heading (icon, name, badge, how many, and the arrow that folds it) and its subcategories
// under it, set in from a rail. While something is searched for every category that matches is open.
function _group(group, searching) {
  const category = group.category;
  const open = searching || (state.categories.shut ?? {})[category.category_key] !== true;
  const id = 'cat_' + category.category_key.replace(/[^a-z0-9_-]/gi, '_');
  return `<div class="card cat-group${open ? '' : ' shut'}" data-cat="${esc(category.category_key)}">`
    + `<${searching ? 'h3' : 'h2'} class="cat-h"><button type="button" class="cat-fold" data-fold="${esc(category.category_key)}" aria-expanded="${open}" aria-controls="${esc(id)}">${icon('right')}`
    + `${chip(category.icon, category.kind_key)}<span class="cat-t"><span class="cat-n">${esc(category.category_value)}</span>${category.badge === null || category.badge === undefined ? '' : badge(category.badge.label, category.badge.tone)}</span>`
    + `<span class="cat-c"${typeof category.count_label === 'string' ? ` title="${esc(category.count_label)}"` : ''}>${esc(searching || typeof category.count_text !== 'string' || category.count_text === '' ? String(group.rows.length) : category.count_text)}</span></button></${searching ? 'h3' : 'h2'}>`
    + `<div class="cat-subs" id="${esc(id)}"${open ? '' : ' hidden'}>${open ? group.rows.map(_row).join('') : ''}</div></div>`;
}

function _row(row) {
  const open = state.categories.open === row.subcategory_key, menu = menuShown(state.categories, row.subcategory_key);
  // Only what differs from the rest of its kind (0.46): the server's line, and its badges.
  const line = typeof row.line === 'string' ? row.line : '';
  return `<div class="row compact tap${open ? ' open' : ''}" data-open="${esc(row.subcategory_key)}" role="button" tabindex="0" aria-expanded="${menu}">`
    + `<div class="body"><div class="t">${esc(row.subcategory_value)} ${badges(row.badges)}</div>${line === '' ? '' : `<div class="m">${esc(line)}</div>`}</div>`
    + `<span class="more">${icon('more')}</span></div>`
    + (menu ? `<div class="row-acts">${_actions(row)}</div>` : '');
}

function _actions(row) {
  const known = state.categories.data.actions.filter(action => row.actions.includes(action.key));
  const works = action => typeof ACTION_HANDLERS[action.key] === 'function' && !(row.actions_later ?? []).includes(action.key);
  return known.map(action =>
    `<button type="button" data-act="${esc(action.key)}" data-sub="${esc(row.subcategory_key)}"${works(action) ? '' : ' disabled'}>${icon(action.icon)}${esc(action.label)}</button>`).join('')
    + (known.every(works) ? '' : '<span class="hint acts-note">Greyed actions are not offered on a retired category.</span>');
}

// A category's heading was pressed: its subcategories are put away or shown. The button over the list does it for
// every category of the type shown. Which are folded is kept while the page is open.
function _fold(button) {
  const c = state.categories;
  const all = button.id === 'catFold';
  const key = button.dataset.fold;
  const shut = { ...(c.shut ?? {}) };
  if (all) for (const group of categoryTree(c.data, c.kind, '').tree.flatMap(branch => branch.groups)) shut[group.category.category_key] = key === 'shut';
  else shut[key] = shut[key] !== true;
  c.shut = shut;
  c.open = null;
  _paintList();
  (all ? el('catFold') : el('catList').querySelector('.cat-fold' + byAttr('data-fold', key)))?.focus({ preventScroll: true });
}

function _toggle(key) {
  pressMenu(state.categories, key);
  _paintList();
  // The list was redrawn: put the keyboard back on the row that was used.
  const row = [...el('catList').querySelectorAll('.row.tap')].find(r => r.dataset.open === key);
  if (row !== undefined) row.focus({ preventScroll: true });
}

function _attachEvents() {
  const root = el('catRoot');
  const retry = el('catRetry');
  if (retry !== null) retry.addEventListener('click', _load);
  const seed = el('catSeed');
  if (seed !== null) seed.addEventListener('click', _seed);
  if (el('catQ') === null) return;

  el('catQ').addEventListener('input', e => {
    state.categories.q = e.target.value;
    state.categories.open = null;
    _paintList();
  });
  root.addEventListener('click', e => {
    // Another type (0.55): a place of its own below Categories, so the whole screen is drawn for it. The first is the screen itself.
    const kind = e.target.closest('button[data-kind]');
    if (kind !== null) {
      const c = state.categories;
      Object.assign(c, { kind: kind.dataset.kind === firstType(c.data) ? '' : kind.dataset.kind, open: null, q: '' });
      focusNext('#catKinds ' + byAttr('data-kind', kind.dataset.kind));
      _repaint();
      return;
    }
    // One category folded or unfolded, or all of them at once.
    const fold = e.target.closest('button[data-fold]');
    if (fold !== null) { _fold(fold); return; }
    const act = e.target.closest('button[data-act]');
    if (act !== null) { if (!act.disabled && typeof ACTION_HANDLERS[act.dataset.act] === 'function') ACTION_HANDLERS[act.dataset.act](act.dataset.sub); return; }
    const row = e.target.closest('.row.tap');
    if (row !== null) _toggle(row.dataset.open);
  });
  root.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (!e.target.classList.contains('row') || !e.target.classList.contains('tap')) return;
    e.preventDefault();
    _toggle(e.target.dataset.open);
  });
}

async function _load() {
  state.categories.status = 'loading';
  _repaint();
  const response = await LedgerAPI.viewCategories();
  const data = response.ok === true ? response.data : null;
  const readable = data !== null && typeof data === 'object' && Array.isArray(data.rows) && Array.isArray(data.kinds)
    && Array.isArray(data.actions) && Array.isArray(data.scopes) && typeof data.total === 'number';
  state.categories = readable
    ? { ...state.categories, status: 'ok', data, message: '' }
    : { ...state.categories, status: 'failed', data: null, message: response.ok === true ? 'The server sent an answer the app could not read. Try again.' : response.message };
  _repaint();
}

async function _seed() {
  if (_sending) return;
  _sending = true;
  const response = await LedgerAPI.seedLookups();
  _sending = false;
  if (response.ok === true) {
    showMsg('The lists are set up.');
    document.dispatchEvent(new CustomEvent('lg:reload'));
    return;
  }
  state.categories = { ...state.categories, status: 'failed', data: null, message: response.message };
  _repaint();
}

// The answer may arrive after the user has moved to another section.
function _repaint() {
  if (state.section === 'categories' && _mount !== null) draw('categories', renderCategories, _mount);
}
