import { state } from '../core/state.js';
import { draw, fill } from '../core/paint.js';
import { LedgerAPI } from '../core/api.js';
import { el, esc } from '../core/utils.js';
import { searchCategories } from '../core/category-search.js';
import { disclosure, badge, badges, pageHead, toolbar, card, chip, message, emptyState, button, icon, showMsg } from '../core/ui.js';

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
    state.transactions = { ...state.transactions, status: 'idle', data: null, message: '', open: null, deleting: null, kind: '', q: '', sub: key };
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
  const kinds = [{ kind_key: '', kind_value: 'All' }, ...c.data.kinds];
  // One row (0.41): the search from the left, the kinds from the right.
  return pageHead('Categories', ' ')
    + toolbar(`<div class="search">${icon('search')}<input id="catQ" type="search" autocomplete="off" enterkeyhint="search" aria-label="Search categories" placeholder="Search categories" value="${esc(c.q)}"></div>`,
      `<div class="chips cat-kinds" id="catKinds" role="group" aria-label="Kind">${kinds.map(k => `<button type="button" data-kind="${esc(k.kind_key)}" aria-pressed="false">${esc(k.kind_value)}</button>`).join('')}</div>`, { className: 'cat-tools' })
    + disclosure(c.data.how)
    + '<div class="card" id="catList"></div>'
    + _scopes(c.data);
}

// The groups of accounts a category can name, folded under the list. Its title, sentence and headings are the
// server's (`scopes_fold`, 0.48); without them nothing is drawn.
function _scopes(data) {
  const fold = data.scopes_fold;
  if (fold === null || typeof fold !== 'object' || typeof fold.title !== 'string' || !Array.isArray(fold.columns)) return '';
  return `<details class="card fold"><summary>${esc(fold.title)}</summary><p class="sub">${esc(fold.text ?? '')}</p>`
    + `<div class="scroll"><table><thead><tr>${fold.columns.map(label => `<th>${esc(label)}</th>`).join('')}</tr></thead><tbody>${data.scopes.map(s => `<tr><td>${esc(s.scope_value)}</td><td class="mut">${esc(s.subtypes_text)}</td><td class="mut">${esc(s.accounts_text)}</td></tr>`).join('')}</tbody></table></div></details>`;
}

// Draws the parts that change while searching, leaving the search box alone so
// typing is never interrupted.
function _paintList() {
  const c = state.categories;
  const narrowed = c.q.trim() !== '' || c.kind !== '';
  const rows = searchCategories(c.data.rows.filter(row => c.kind === '' || row.kind_key === c.kind), c.q);

  // One line of facts (0.46), the server's words: how many there are, or how many of them are shown.
  el('catRoot').querySelector('.ph .sub').textContent = narrowed && typeof c.data.narrowed_text === 'string' ? fill(c.data.narrowed_text, { shown: rows.length }) : c.data.summary;
  el('catKinds').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.kind === c.kind)));

  if (rows.length === 0) {
    el('catList').innerHTML = emptyState('search', c.q.trim() === '' ? 'No category of this kind.' : `No category matches “${c.q.trim()}”.`);
    return;
  }
  // Rows arrive in order; a new heading starts where the category changes.
  const groups = [];
  rows.forEach(row => {
    const last = groups[groups.length - 1];
    if (last !== undefined && last[0].category_key === row.category_key) last.push(row);
    else groups.push([row]);
  });
  // A group is one block (0.43): where the list runs in columns, a heading is never parted from its rows.
  el('catList').innerHTML = groups.map(group =>
    `<div class="cat-group"><div class="day"><span>${esc(group[0].category_value)} ${badge(group[0].kind_value, group[0].kind_tone)}</span><span>${group.length}</span></div>`
    + group.map(_row).join('') + '</div>').join('');
}

function _row(row) {
  const open = state.categories.open === row.subcategory_key;
  // Only what differs from the rest of its kind (0.46): the server's line, and its badges.
  const line = typeof row.line === 'string' ? row.line : '';
  return `<div class="row compact tap${open ? ' open' : ''}" data-open="${esc(row.subcategory_key)}" role="button" tabindex="0" aria-expanded="${open}">`
    + chip(row.icon, row.kind_key)
    + `<div class="body"><div class="t">${esc(row.subcategory_value)} ${badges(row.badges)}</div>${line === '' ? '' : `<div class="m">${esc(line)}</div>`}</div>`
    + `<span class="more">${icon('more')}</span></div>`
    + (open ? `<div class="row-acts">${_actions(row)}</div>` : '');
}

function _actions(row) {
  const known = state.categories.data.actions.filter(action => row.actions.includes(action.key));
  const works = action => typeof ACTION_HANDLERS[action.key] === 'function' && !(row.actions_later ?? []).includes(action.key);
  return known.map(action =>
    `<button type="button" data-act="${esc(action.key)}" data-sub="${esc(row.subcategory_key)}"${works(action) ? '' : ' disabled'}>${icon(action.icon)}${esc(action.label)}</button>`).join('')
    + (known.every(works) ? '' : '<span class="hint acts-note">Greyed actions are not offered on a retired category.</span>');
}

function _toggle(key) {
  state.categories.open = state.categories.open === key ? null : key;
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
    const kind = e.target.closest('button[data-kind]');
    if (kind !== null) { state.categories.kind = kind.dataset.kind; state.categories.open = null; _paintList(); return; }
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
