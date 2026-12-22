import { state } from './core/state.js';
import { el, store } from './core/utils.js';
import { icon, hideMsg, showLoading, hideLoading } from './core/ui.js';
import { LedgerAPI } from './core/api.js';
import { initNav, showSection } from './core/nav.js';
import { startAuth } from './core/auth.js';
import { loadSettings, paintHeader } from './core/header.js';
import { initMonths } from './core/months.js';
import { endEdit, endConfirm } from './sections/add.js';

const THEME_COLORS = { light: '#EEF1F5', dark: '#0D1117' };

function setTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  document.querySelector('meta[name="theme-color"]').setAttribute('content', THEME_COLORS[theme]);
  el('themeToggle').innerHTML = icon(theme === 'dark' ? 'sun' : 'moon');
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

  // Every request shows the loader until it is answered.
  LedgerAPI.onBusy(showLoading, hideLoading);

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

  // Dispatched after sign-in and after every successful change: the screen is
  // drawn again from fresh server data.
  document.addEventListener('lg:reload', () => {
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
    // state.add is kept: the form stays on its subcategory for the next entry.
    paintHeader();
    loadSettings();
    showSection(state.section ?? store.get('section'));
  });

  // Nothing is drawn or requested until there is a session.
  if (startAuth()) { loadSettings(); showSection(store.get('section')); }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
