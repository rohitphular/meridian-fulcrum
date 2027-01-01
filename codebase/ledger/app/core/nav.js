import { shutMenu, rowOf } from './row-menu.js';
import { state } from './state.js';
import { el, esc, dockLayout, settingsWide } from './utils.js';
import { icon, pageHead, card, button } from './ui.js';
import { SECTIONS } from '../sections/sections.js';
import { FORMS, dockKeys } from '../sections/forms.js';
import { showMonth, isOlder, chooseCurrent, monthsAgain } from './months.js';
import { draw, onDraw, keepFocus, viewMount, failSection, forgetOpeners, focusNext, byAttr } from './paint.js';
import { placeOf, trailTitle, fromNav } from './trail.js';
import { paintCounts } from './attention.js';

const _byKey = key => SECTIONS.find(s => s.key === key) ?? FORMS.find(s => s.key === key);

// The one mount every section draws on (see paint.js), made on first use.
let _view = null;
const _mount = () => { if (_view === null) _view = viewMount(el('view')); return _view; };

// `push` is false when the browser's own Back or Forward brought the section: the history already has its entry.
export function showSection(key, { push = true } = {}) {
  const first = state.section === null;
  const asked = _byKey(key) ?? SECTIONS[0];
  // The app opens on a section: a form that was remembered (an older version kept the add form as one) opens as the section it belongs to.
  const section = first && asked.parent !== undefined ? _byKey(asked.parent) ?? SECTIONS[0] : asked;
  const changed = state.section !== section.key;
  // A section that is being left may have something to put away.
  if (state.section !== null && state.section !== section.key) document.dispatchEvent(new CustomEvent('lg:leave', { detail: { section: state.section } }));
  if (changed) { forgetOpeners(); _settled = false; }
  state.section = section.key;
  // (A menu of a row is not open again when its section is.)
  if (changed) for (const rows of Object.values(_ROWS)) { const holder = rows(state); if (holder !== null) holder.menu = ''; }
  _setMore(false);
  // The entry of something that was open (the More sheet a section was chosen
  // from) becomes this section's entry; otherwise a new section is a new entry.
  const reuse = _layerEntry && push && changed;
  if (reuse) _layerEntry = false;
  _remember(section.key, first || reuse ? 'replace' : changed && push ? 'push' : 'none');
  // Another section is being opened: what it showed last is shown at once and
  // asked for again behind it (main.js).
  if (changed && !first && _beforeOpen !== null) _beforeOpen();
  drawNav();
  showMonth(section.month === true);
  _drawSection(section);
  // Another section is on screen: a screen reader hears its name once (the
  // focus stays on the button that was pressed).
  // A screen whose heading says what it is doing ("Edit transaction") is announced as it reads.
  if (changed && el('announcer') !== null) el('announcer').textContent = _heading(section) ?? section.label;
}

// What the browser tab says: the heading on screen, or the section's own name
// when the screen has none.
export function tabTitle(label, heading, trail = []) {
  const text = String(heading ?? '').trim();
  const under = trailTitle(trail);
  return `${under !== '' ? under : text === '' ? label : text} \u00b7 Ledger`;
}

// The heading on screen of a section whose heading changes, or null.
function _heading(section) {
  if (section.headingTitle !== true) return null;
  const text = (el('view')?.querySelector?.('.ph h1')?.textContent ?? '').trim();
  return text === '' ? null : text;
}

// Called after every draw, for a section whose heading changes with what it
// is doing (`headingTitle` in sections.js: the add form on a transaction being
// edited says "Edit transaction"): the tab is named as the page reads.
function _syncTitle() {
  if (state.locked === true || state.section === null) return;
  const section = _byKey(state.section);
  if (section === undefined) return;
  // A screen below the top level is named by its trail, the place first: "Rates · Settings · Ledger" (0.55).
  const trail = [...(el('view')?.querySelectorAll?.('.ph .crumbs li') ?? [])].map(node => node.textContent);
  if (trail.length < 2 && section.headingTitle !== true) { document.title = tabTitle(section.label, ''); return; }
  const heading = el('view')?.querySelector('.ph h1') ?? null;
  document.title = tabTitle(section.label, heading === null ? '' : heading.textContent, trail);
}

// Told just before another section is opened.
let _beforeOpen = null;
export function onOpen(fn) { _beforeOpen = typeof fn === 'function' ? fn : null; }

function _drawSection(section) {
  // The tab's title says which section is on screen (main.js puts the app's name back at the gate).
  // A section whose heading changes is named after its heading once it is drawn (_syncTitle).
  document.title = tabTitle(section.label, '');
  if (section.sheetOnly === true && isOlder() && heldReadable(state.settings.data)) { draw(section.key, mount => _renderHeld(section, mount), _mount()); return; }
  draw(section.key, section.render, _mount());
}

// Draws the section on screen again where it is: nothing is closed, and the
// navigation and the history are left alone (main.js, when a newer answer
// has arrived for it).
export function redrawSection() {
  if (state.locked === true || state.section === null) return;
  _drawSection(_byKey(state.section) ?? SECTIONS[0]);
}

export function heldReadable(settings) {
  const words = settings?.sync?.window?.older;
  return words !== null && typeof words === 'object' && ['held_text', 'held_hint', 'back_label'].every(key => typeof words[key] === 'string');
}

// A screen that works on the sheet, while the month chosen is one the sheet
// no longer holds. The words are the server's.
export function heldCard(section, month, words) {
  return pageHead(section.label, month) + card('', `<p class="held-text">${esc(words.held_text)}</p><p class="mut held-hint">${esc(words.held_hint)}</p><div class="ctl">${button(words.back_label, { id: 'heldBack', iconName: 'left', variant: 'primary' })}</div>`);
}

// The month's name as the list gives it. While the list is being asked for
// again (after a reload) the month itself stands in for its name.
export function heldLabel(months, month) {
  const list = months.status === 'ok' && Array.isArray(months.data?.months) ? months.data.months : [];
  const option = list.find(entry => entry !== null && typeof entry === 'object' && entry.month === month);
  return option !== undefined && typeof option.label === 'string' ? option.label : String(month ?? '');
}

function _renderHeld(section, mount) {
  mount.innerHTML = `<div id="heldRoot" class="narrow">${heldCard(section, heldLabel(state.months, state.month), state.settings.data.sync.window.older)}</div>`;
  el('heldBack').addEventListener('click', chooseCurrent);
}

// ── The More sheet ────────────────────────────────────────────────────────────

// While it is open, it and the dock under it are all the keyboard and a
// screen reader can reach: the page behind it is inert, and so is the skip
// link (0.36), whose target is that page.
function _setMore(open) {
  const was = state.moreOpen;
  state.moreOpen = open;
  if (was === open) return;
  for (const node of document.querySelectorAll('#appShell > .skip, #appShell > .side, #appShell > .main')) node.inert = open;
}

function _toggleMore(open) {
  _setMore(open);
  drawNav();
  _syncLayer();
  // Into the sheet when it opens; back to the button that opened it when it closes.
  const target = open ? el('moreGrid').querySelector('button') : el('moreToggle');
  if (target !== null) target.focus({ preventScroll: true });
}

// Sidebar / rail, phone dock and the More sheet are all drawn from SECTIONS.
export function drawNav() {
  // The phone's dock also holds the shortcut to a form (forms.js, `dock`): the
  // raised button in its middle, after the section the form belongs to. It is
  // not a section: the side bar and the More sheet do not list it, and while
  // the form is open the dock shows its section as current.
  const { main, rest, raised } = dockLayout(dockKeys(SECTIONS.map(s => s.key)));
  // A screen opened from a section (sections.js, FORMS) shows that section as current.
  const shown = _byKey(state.section)?.parent ?? state.section;
  const current = key => (key === shown ? 'page' : 'false');
  const button = (section, dock) => {
    const fab = dock && raised && section.dock === true;
    const label = dock && section.dockLabel ? section.dockLabel : section.label;
    return `<button type="button" data-section="${esc(section.key)}" aria-current="${current(section.key)}" title="${esc(section.label)}"${fab ? ' class="fab"' : ''}>${fab ? `<i>${icon('plus')}</i>` : icon(section.icon)}<span>${esc(label)}</span>${section.counted === true ? '<b class="nav-n" hidden></b>' : ''}</button>`;
  };
  // The buttons are made again; the one that was pressed keeps the focus.
  keepFocus(el('appShell'), () => {
    el('tabNav').innerHTML = SECTIONS.map(s => button(s, false)).join('');
    el('dock').innerHTML = main.map(key => button(_byKey(key), true)).join('')
      + (rest.length > 0 ? `<button type="button" id="moreToggle" aria-haspopup="dialog" aria-expanded="${state.moreOpen}" aria-current="${rest.includes(shown) ? 'page' : 'false'}">${icon('more')}<span>More</span></button>` : '');
    el('moreGrid').innerHTML = rest.map(key => button(_byKey(key), false)).join('');
    el('moreSheet').hidden = !state.moreOpen;
    paintCounts();
  });
}

// ── What Escape and the Back button close first ───────────────────────────────

// Each entry answers true when it had something open and has put it away.
// A question ("Delete?", "Stop?", "Close this account?") goes before the form
// it was asked in.
const _LAYERS = {
  transactions: s => {
    if (s.transactions.deleting !== null) { s.transactions.deleting = null; return true; }
    if (s.transactions.exporting === true) { s.transactions.exporting = false; return true; }
    // The actions a narrow screen folds under More (0.38).
    // A selection (0.34): what one of its actions is asking, then the selection itself.
    if (s.selection?.on === true && s.selection.form !== null) { s.selection.form = null; return true; }
    // The keyboard goes back to the button that started the selection (0.43).
    if (s.selection?.on === true) { s.selection.on = false; s.selection.ids = []; focusNext('#txRoot button[data-mode]'); return true; }
    return false;
  },
  accounts: s => {
    const a = s.accounts;
    if (a.valuing !== null) { a.valuing = null; return true; }
    if (a.form !== null && a.form.closing === true) { a.form.closing = false; focusNext('#accClose'); return true; }
    if (a.form !== null) { a.form = null; return true; }
    return false;
  },
  // The form of an account opened from Debts (0.77), or one still on its way.
  debts: s => {
    if ((s.accounts.want ?? null) !== null) { s.accounts.want = null; return true; }
    return s.accounts.form?.from === 'debts' && _LAYERS.accounts(s);
  },
  recurring: s => {
    const r = s.recurring;
    // (The question is put away: the keyboard is back on the button that asked it, 0.50.)
    if (r.form !== null && r.form.stopping === true) { r.form.stopping = false; focusNext('#recStop'); return true; }
    if (r.form !== null) { r.form = null; return true; }
    return false;
  },
  goals: s => {
    const g = s.goals;
    if (g.closing !== null) { g.closing = null; return true; }
    if (g.form !== null) { g.form = null; return true; }
    return false;
  },
  owed: s => {
    if (s.owed.asking !== null) { s.owed.asking = null; return true; }
    if (s.owed.form !== null) { Object.assign(s.owed, { form: null, from: '' }); return true; }
    return false;
  },
  payees: s => (s.payees.mode !== null ? (s.payees.mode = null, s.payees.draft = null, s.payees.error = '', true) : false),
  beneficiaries: s => (s.beneficiaries.mode !== null ? (s.beneficiaries.mode = null, s.beneficiaries.draft = null, s.beneficiaries.error = '', true) : false),
  projects: s => (s.projects.mode !== null ? (s.projects.mode = null, s.projects.draft = null, s.projects.error = '', true) : false),
  settings: s => {
    if (s.settings.clearing === true) { s.settings.clearing = false; return true; }
    if (s.settings.editing !== null) { s.settings.editing = null; return true; }
    if ((s.settings.reset ?? null) !== null) { s.settings.reset = null; return true; }
    return false;
  },
  add: s => (s.add.pick === true ? (s.add.pick = false, s.add.q = '', true) : false),
};

// The way up (0.55): what Escape leaves once nothing is open, one level of the
// trail at a time. Each of these is a place with an entry of its own in the
// history (core/trail.js), so the browser's Back does not come this way: it
// goes to the place before, whichever that was.
const _UPS = {
  // A phone with one section of Settings in front (0.53): to the list of sections, the keyboard on the one that was open.
  settings: s => {
    if (s.setNav?.open !== true || settingsWide()) return false;
    s.setNav.open = false;
    focusNext('#setNav ' + byAttr('data-set', s.setNav.key));
    return true;
  },
  // Insights (0.45): what was opened inside a view is left one level at a time; the keyboard goes back to the mark that was opened.
  insights: s => {
    const i = s.insights;
    if (!Array.isArray(i.path) || i.path.length === 0) return false;
    const left = i.path[i.path.length - 1];
    // `back` names what was left: the chart is drawn after the screen, and puts the keyboard on that mark (insights.js).
    Object.assign(i, { path: i.path.slice(0, -1), selected: '', sort: null, back: left });
    focusNext('#insTitle');
    return true;
  },
  // Explore: the last thing it was narrowed by, back to the list it was chosen from (0.64).
  explore: s => {
    const last = s.explore.filters[s.explore.filters.length - 1];
    if (last === undefined) return false;
    s.explore = { ...s.explore, by: last.key, filters: s.explore.filters.slice(0, -1), status: 'idle', data: null, message: '' };
    focusNext('#expList .row.tap' + byAttr('data-row', last.value));
    return true;
  },
  // The page of a project: back to the list, on its row (0.63).
  projects: s => (s.projectPage.id === '' ? false : (focusNext('.row.tap' + byAttr('data-open', s.projectPage.id)), s.projects.open = s.projectPage.id, s.projectPage = { id: '', status: 'idle', data: null, message: '' }, true)),
  // A view of Payees, a type of Categories: back to the one the screen opens on.
  payees: s => (typeof s.payees.view === 'string' && s.payees.view !== '' ? (s.payees.view = '', focusNext('#payShow'), true) : false),
  categories: s => (typeof s.categories.kind === 'string' && s.categories.kind !== '' ? (s.categories.kind = '', s.categories.open = null, focusNext('#catKinds button[aria-pressed="true"]'), true) : false),
};

// Pure: goes one level up the trail of the section on screen. True when there was one.
export function goUp(s) {
  const up = _UPS[s.section];
  return up !== undefined && up(s) === true;
}

// The rows a tap opens (their Edit and Delete), by
// section: where each keeps which row is open. Escape closes the open one
// after everything in _LAYERS (0.43). The Back button does not: an open row is
// no screen of its own.
const _ROWS = {
  transactions: s => s.transactions, categories: s => s.categories, recurring: s => s.recurring, accounts: s => s.accounts,
  debts: s => s.debts, owed: s => s.owed, goals: s => s.goals, payees: s => s.payees, beneficiaries: s => s.beneficiaries, projects: s => (s.projectPage.id === '' ? s.projects : null),
};

// Pure: closes the row that is open in the section on screen. True when one was.
export function closeRow(s) {
  const holder = _ROWS[s.section]?.(s) ?? null;
  if (holder === null || typeof holder !== 'object' || holder.open === null || holder.open === undefined) return false;
  if (shutMenu(holder)) return true;
  holder.open = null;
  return true;
}

// Where the section on screen keeps its rows, for the menu of a row (core/row-menu.js).
export const rowHolder = s => _ROWS[s.section]?.(s) ?? null;

// The menu of a row is put away, with what it was asking (a press elsewhere).
export function shutRowMenu() {
  const holder = rowHolder(state);
  if (holder === null || state.locked === true) return;
  if (!layerOpen(state) || ['payees', 'projects', 'beneficiaries'].includes(state.section)) closeLayer(state);
  shutMenu(holder);
  const section = _byKey(state.section);
  draw(section.key, section.render, _mount());
}

// Pure: closes the topmost thing that is open in `s`, and says what it was:
// 'more', 'section' (something in the section on screen) or null.
export function closeLayer(s) {
  if (s.moreOpen === true) { s.moreOpen = false; return 'more'; }
  const close = _LAYERS[s.section];
  return close !== undefined && close(s) === true ? 'section' : null;
}

// Everything that is open in the section on screen is put away (a crumb of the trail was followed).
export function closeAll(s) {
  while (closeLayer(s) !== null) { /* one at a time */ }
  closeRow(s);
}

// Pure: true while a form or the More sheet is open, the things that get a
// history entry of their own. (A question inside a list row does not: Back
// still closes it, see _onPop.)
export function layerOpen(s) {
  if (s.moreOpen === true) return true;
  if (s.section === 'accounts') return s.accounts.form !== null || s.accounts.valuing !== null;
  if (s.section === 'debts') return (s.accounts.want ?? null) !== null || s.accounts.form?.from === 'debts';
  // A selection takes the list's place, so Back leaves it first.
  if (s.section === 'transactions') return s.selection?.on === true;
  if (s.section === 'recurring') return s.recurring.form !== null;
  if (s.section === 'goals') return s.goals.form !== null;
  if (s.section === 'owed') return s.owed.form !== null;
  if (s.section === 'payees') return s.payees.mode !== null;
  if (s.section === 'beneficiaries') return s.beneficiaries.mode !== null;
  if (s.section === 'projects') return s.projects.mode !== null;
  // (A section of Settings in front on a phone, and a node opened in Insights, are places with entries of their own: 0.55.)
  if (s.section === 'settings') return s.settings.editing !== null || (s.settings.reset ?? null) !== null;
  return false;
}

// `rows` (Escape, not Back): an open row is closed too, once nothing else is open.
function _closeTop(rows = false) {
  if (state.locked === true) return false;
  const wasMore = state.moreOpen;
  const row = _rowInHand(), menu = (rowHolder(state)?.menu ?? '') !== '';
  let closed = closeLayer(state);
  if (closed === 'more') { state.moreOpen = wasMore; _toggleMore(false); return true; }
  if (closed === null && rows && closeRow(state)) closed = 'section';
  // Escape, with nothing open: one level up the trail.
  if (closed === null && rows && goUp(state)) closed = 'section';
  if (closed === 'section') { const section = _byKey(state.section); draw(section.key, section.render, _mount()); _backToRow(row, menu); return true; }
  return false;
}

// The open row the keyboard is in (on it, or on one of the buttons under it), or null.
function _rowInHand() {
  const view = el('view');
  const active = globalThis.document?.activeElement ?? null;
  if (view === null || active === null || typeof view.querySelectorAll !== 'function') return null;
  const menu = active.closest?.('.row-acts') ?? null, owner = menu === null ? null : rowOf(menu);
  for (const row of view.querySelectorAll('.row.tap.open')) {
    const under = row.nextElementSibling;
    if (row === active || row === owner || row.contains(active) || (under !== null && !under.classList.contains('row') && under.contains(active))) return { open: row.dataset.open ?? null, ben: row.dataset.ben ?? null };
  }
  return null;
}

// After Escape closed something in that row (a question, or the row itself):
// the keyboard is on the row again, or on its Delete when only the question went.
function _backToRow(where, menu = false) {
  if (where === null) return;
  const row = [...el('view').querySelectorAll('.row.tap')].find(node => (node.dataset.open ?? null) === where.open && (node.dataset.ben ?? null) === where.ben);
  if (row === undefined) return;
  const under = row.classList.contains('open') ? row.nextElementSibling : null;
  const again = under !== null && !under.classList.contains('row') ? under.querySelector('button[data-act="delete"]') : null;
  (again ?? (menu ? row.closest('.row-w')?.querySelector('button[data-menu]') : null) ?? row).focus({ preventScroll: true });
}

// ── The browser's history ─────────────────────────────────────────────────────

// One entry per section, so Back goes to the screen before this one instead
// of out of the app. The address never changes: only the entry's state does.
function _remember(key, how, layer = false) {
  const history = globalThis.history;
  if (how === 'none' || typeof history?.pushState !== 'function') return;
  // An entry also says which place of the section it is (0.55): 'settings:rates', 'insights:debt'.
  const at = placeOf(state);
  const entry = layer ? { lg: key, layer: true, at } : { lg: key, at };
  if (!layer) _place = at;
  try {
    if (how === 'replace') history.replaceState(entry, '');
    else history.pushState(entry, '');
  } catch (_) { /* a page that may not touch its history still works */ }
}

// True while the newest history entry stands for something open, not a section.
let _layerEntry = false;
// The place the newest entry stands for, and whether its screen has been drawn with its answer: a place that
// changes before that (the server's own choice of view arriving) is the same entry; after it, a new one.
let _place = null;
let _settled = false;
// Opens a place by its link without showing it (core/places.js, handed over by main.js).
let _applyPlace = null;
export function onPlace(fn) { _applyPlace = typeof fn === 'function' ? fn : null; }

// Called after every draw: the screen is at another place of its section (another view, a section of Settings,
// a node opened in Insights), so that place gets an entry and Back returns to the one before.
function _syncPlace(replace = false) {
  const history = globalThis.history;
  if (state.locked === true || state.section === null || typeof history?.pushState !== 'function') return;
  if (!replace && (_layerEntry || layerOpen(state))) return;
  const now = placeOf(state);
  const slice = state[state.section];
  if (now !== _place) {
    const entry = history.state;
    const ours = entry !== null && typeof entry === 'object' && entry.lg === state.section && typeof entry.at === 'string';
    _remember(state.section, !replace && ours && _settled ? 'push' : 'replace');
  }
  if (slice === null || typeof slice !== 'object' || typeof slice.status !== 'string' || slice.status === 'ok') _settled = true;
}
// How many popstate events are our own doing (see _syncLayer) and mean nothing.
let _ownPops = 0;

// Called after every draw: a form or the More sheet that has just opened gets
// a history entry, so Back closes it; one that was closed on screen takes its
// entry away again.
function _syncLayer() {
  const history = globalThis.history;
  if (state.locked === true || state.section === null || typeof history?.pushState !== 'function') return;
  const open = layerOpen(state);
  if (open && !_layerEntry) { _layerEntry = true; _remember(state.section, 'push', true); return; }
  if (!open && _layerEntry) {
    _layerEntry = false;
    // What was open was left for another place (a section of Settings chosen while a row was being changed):
    // its entry becomes that place's, instead of one more.
    if (placeOf(state) !== _place) { _syncPlace(true); return; }
    _ownPops++;
    setTimeout(() => { _ownPops = 0; }, 1000);
    try { history.back(); } catch (_) { _ownPops = 0; }
  }
}

function _onPop(e) {
  if (_ownPops > 0) { _ownPops--; return; }
  if (state.locked === true || state.section === null) return;
  // Back was pressed with a form or the More sheet open: its entry has gone,
  // and so does everything that was open.
  if (_layerEntry) {
    _layerEntry = false;
    const wasMore = state.moreOpen;
    let closed = false;
    while (closeLayer(state) !== null) closed = true;
    const under = e.state !== null && typeof e.state === 'object' && typeof e.state.at === 'string' ? e.state.at : null;
    if (under !== null) _place = under;
    if (wasMore) { state.moreOpen = true; _setMore(false); }
    if (closed) { const section = _byKey(state.section); drawNav(); draw(section.key, section.render, _mount()); }
    if (wasMore && el('moreToggle') !== null) el('moreToggle').focus({ preventScroll: true });
    return;
  }
  // A question in a row is open (it has no entry of its own): Back closes it
  // and the screen stays. The entry Back just left is put back.
  if (_closeTop()) { _remember(state.section, 'push'); return; }
  const key = e.state !== null && typeof e.state === 'object' && typeof e.state.lg === 'string' ? e.state.lg : null;
  if (key === null || _byKey(key) === undefined) return;
  // The entry's own place (0.55): the view, the section of Settings or the node it stood for is opened again.
  const at = typeof e.state.at === 'string' && e.state.layer !== true ? e.state.at : null;
  if (at !== null && _applyPlace !== null) _applyPlace(at, e.state.row);
  if (at !== null) _place = at;
  showSection(key, { push: false });
  _settled = true;
  if (typeof e.state.row !== 'string') globalThis.scrollTo?.(0, 0);
}

// Puts the failed screen in place of the section on screen (main.js, for a
// throw that no draw caught).
export function failCurrent() {
  if (state.locked === true || state.section === null) return;
  failSection(state.section, _mount());
}

export function initNav() {
  // One listener for sidebar, dock and More sheet: they are redrawn on every change.
  el('appShell').addEventListener('click', e => {
    // The skip link puts the keyboard in the main region; the address (and with it the history) stays as it is.
    if (e.target.closest('#skipLink') !== null) { e.preventDefault(); el('view').focus(); return; }
    const button = e.target.closest('button');
    if (button !== null && button.id === 'moreToggle') { _toggleMore(!state.moreOpen); return; }
    if (button !== null && button.dataset.section !== undefined) { fromNav(state, button.dataset.section); showSection(button.dataset.section); window.scrollTo(0, 0); return; }
    // The rows under the sheet's sections: the theme switch leaves it open, the currency opens its own place (main.js).
    if (button !== null && button.closest('.sheet-rows') !== null) return;
    if (state.moreOpen) _toggleMore(false);
  });
  // Escape closes what is open, one thing at a time. A section that has
  // already dealt with the key (its own picker) has said so.
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (_closeTop(true)) { e.preventDefault(); return; }
    // The transaction form (0.43): Escape is its own way out, Cancel or Back,
    // with whatever that does to what was typed. Not while the page is covered.
    const out = state.locked !== true && state.section === 'add' ? el('addCancel') ?? el('addBack') : null;
    if (out !== null && out.closest('[inert]') === null) { e.preventDefault(); out.click(); }
  });
  globalThis.addEventListener?.('popstate', _onPop);
  onDraw(() => { _syncLayer(); _syncPlace(); _syncTitle(); const shown = state[state.section]; if (shown?.status === 'ok') monthsAgain(shown.data); });
}
