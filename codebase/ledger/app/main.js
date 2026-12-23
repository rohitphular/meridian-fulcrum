import { state } from './core/state.js';
import { el, store } from './core/utils.js';
import { icon, hideMsg, showLoading, hideLoading, onLoadingCancel } from './core/ui.js';
import { LedgerAPI } from './core/api.js';
import { initNav, showSection, failCurrent } from './core/nav.js';
import { nameSections } from './core/paint.js';
import { startAuth } from './core/auth.js';
import { loadSettings, paintHeader } from './core/header.js';
import { initMonths } from './core/months.js';
import { endEdit, endConfirm } from './sections/add.js';
import { SECTIONS } from './sections/sections.js';
import { FORMS } from './sections/forms.js';

const THEME_COLORS = { light: '#EEF1F5', dark: '#0D1117' };

function setTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  document.querySelector('meta[name="theme-color"]').setAttribute('content', THEME_COLORS[theme]);
  el('themeToggle').innerHTML = icon(theme === 'dark' ? 'sun' : 'moon');
}

// What is open and half typed, on every screen: taken before a reload and put
// back after it when the same person has just signed in again (their forms are
// still theirs). After a saved change the forms are done and are not put back.
export function openForms(s) {
  return {
    accounts: { form: s.accounts.form, valuing: s.accounts.valuing },
    recurring: { form: s.recurring.form },
    payees: { open: s.payees.open, mode: s.payees.mode, draft: s.payees.draft, into: s.payees.into, error: s.payees.error },
    settings: { editing: s.settings.editing, draft: s.settings.draft ?? null },
    beneficiaries: { draft: s.beneficiaries.draft, retiring: s.beneficiaries.retiring },
  };
}

export function restoreForms(s, open) {
  for (const [key, kept] of Object.entries(open)) Object.assign(s[key], kept);
}

// Everything the server sent is forgotten, on every screen: the figures, the
// lists, the header. What the user typed and has not saved stays where it is.
export function forgetData(s) {
  for (const slice of Object.values(s)) {
    if (slice === null || typeof slice !== 'object' || !('data' in slice)) continue;
    slice.data = null;
    slice.status = 'idle';
    if ('message' in slice) slice.message = '';
  }
}

// A refusal that was on screen when the session ended ("Your session ended")
// says nothing once the user is back.
function clearFormErrors(s) {
  s.add.error = '';
  if (s.accounts.form !== null) s.accounts.form.error = '';
  if (s.accounts.valuing !== null) s.accounts.valuing.error = '';
  if (s.recurring.form !== null) s.recurring.form.error = '';
  s.payees.error = '';
  s.budget.error = '';
  s.import.error = '';
}

function init() {
  if (location.protocol === 'file:') return;

  // index.html has already applied the remembered (or system) theme.
  setTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
  el('themeToggle').addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    store.set('theme', next);
    setTheme(next);
  });

  el('markSide').innerHTML = el('markTop').innerHTML = icon('logo');
  el('monthPrev').innerHTML = icon('left');
  el('monthNext').innerHTML = icon('right');
  el('msgClose').innerHTML = icon('x');
  el('msgClose').addEventListener('click', hideMsg);

  el('pinChip').innerHTML = icon('lock');
  el('pinErrorIco').innerHTML = icon('alert');
  el('pinSubmitIco').innerHTML = icon('unlock');

  // A change covers the page until it is answered (after a moment, and with a
  // way to stop waiting); a read only shows that the app is working.
  LedgerAPI.onBusy(showLoading, hideLoading);
  onLoadingCancel(() => LedgerAPI.cancelWrites());

  nameSections([...SECTIONS, ...FORMS]);
  initNav();
  initMonths();

  // A section asks for another one (Categories → the add form; a field with
  // no account → Accounts) without importing the navigation.
  document.addEventListener('lg:open', e => { showSection(e.detail.section); window.scrollTo(0, 0); });
  // The header's month changed: the month screens are drawn again for it.
  document.addEventListener('lg:month', () => {
    state.home = { status: 'idle', data: null, message: '' };
    state.transactions = { ...state.transactions, status: 'idle', data: null, message: '', open: null, deleting: null };
    // A form that is open stays open: its lists do not depend on the month.
    state.recurring = { ...state.recurring, status: 'idle', data: null, message: '', open: null };
    state.debts = { status: 'idle', data: null, message: '' };
    // What is chosen and typed in the set-target row stays.
    state.budget = { ...state.budget, status: 'idle', data: null, message: '' };
    showSection(state.section);
  });
  // The add form was left while it held a transaction being edited: the edit
  // is dropped, so Add is a new entry the next time it is opened.
  document.addEventListener('lg:leave', e => { if (e.detail.section === 'add') endEdit(state.add); });
  // The same for an expected item being confirmed there (Recurring → Confirm).
  document.addEventListener('lg:leave', e => { if (e.detail.section === 'add') endConfirm(state.add); });

  // The app is being locked (Lock now, or the session ran out). Every field
  // has already been copied into its draft as it was typed, so nothing typed
  // is lost; everything the server sent is forgotten, and nothing is drawn
  // again until someone signs in.
  document.addEventListener('lg:lock', () => {
    state.locked = true;
    state.moreOpen = false;
    for (const node of document.querySelectorAll('#appShell > .side, #appShell > .main')) node.inert = false;
    el('moreSheet').hidden = true;
    forgetData(state);
    hideMsg();
    paintHeader();
  });

  // Dispatched after sign-in and after every successful change: the screen is
  // drawn again from fresh server data. After sign-in (detail.signedIn) the
  // forms that were open are still open, with what was typed in them. The
  // same holds when a section asks for it (detail.keepForms): the answer to a
  // change was lost, and the form must still be there when the fresh data is.
  document.addEventListener('lg:reload', e => {
    const signedIn = e.detail?.signedIn === true;
    const keepForms = signedIn || e.detail?.keepForms === true;
    if (signedIn) { state.locked = false; clearFormErrors(state); }
    if (state.locked) return;
    const open = openForms(state);
    state.connection = { status: 'idle', data: null, message: '' };
    state.categories = { ...state.categories, status: 'idle', data: null, message: '', open: null };
    state.settings = { status: 'idle', data: null, message: '', editing: null };
    // The local job is asked again (what is waiting has changed); the steps
    // of the last run, and a run in hand, stay.
    state.sync = { ...state.sync, status: 'idle', data: null, message: '' };
    state.options = { status: 'idle', data: null, message: '' };
    state.accounts = { status: 'idle', data: null, message: '', open: null, form: null, valuing: null };
    state.months = { status: 'idle', data: null };
    state.home = { status: 'idle', data: null, message: '' };
    state.recurring = { ...state.recurring, status: 'idle', data: null, message: '', open: null, form: null };
    state.debts = { status: 'idle', data: null, message: '' };
    state.budget = { ...state.budget, status: 'idle', data: null, message: '' };
    // The list comes back on the same month and filter.
    state.transactions = { ...state.transactions, status: 'idle', data: null, message: '', open: null, deleting: null };
    // The list comes back on the same search and filter.
    state.payees = { ...state.payees, status: 'idle', data: null, message: '', open: null, mode: null, draft: null, into: '', error: '' };
    // The row that was open stays open: its values are saved one at a time.
    state.beneficiaries = { ...state.beneficiaries, status: 'idle', data: null, message: '', draft: null, error: '', retiring: false, addError: '' };
    // The import keeps its file and what was chosen; its lists are asked for again.
    state.import = { ...state.import, status: 'idle', data: null, message: '' };
    // state.add is kept: the form stays on its subcategory for the next entry.
    if (keepForms) restoreForms(state, open);
    paintHeader();
    loadSettings();
    showSection(state.section ?? store.get('section'));
  });

  // The last line of defence: something threw where no draw could catch it (a
  // tapped row, an answer handled after a wait). The section says it could not
  // be shown and offers Try again, instead of staying as it was for ever.
  globalThis.addEventListener('error', e => { if (e.error instanceof Error) failCurrent(); });
  globalThis.addEventListener('unhandledrejection', e => { if (e.reason instanceof Error) failCurrent(); });

  // Nothing is drawn or requested until there is a session.
  if (startAuth()) { state.locked = false; loadSettings(); showSection(store.get('section')); }
}

if (globalThis.document !== undefined) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
}
