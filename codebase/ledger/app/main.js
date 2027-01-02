import { state } from './core/state.js';
import { el, store } from './core/utils.js';
import { initInfo, icon, hideMsg, showMsg, showLoading, hideLoading, onLoadingCancel } from './core/ui.js';
import { LedgerAPI } from './core/api.js';
import { initNav, rowHolder, shutRowMenu, showSection, failCurrent, onOpen, redrawSection, onPlace, closeAll } from './core/nav.js';
import { applyPlace, toRow, keepRow } from './core/places.js';
import { nameSections, initPress } from './core/paint.js';
import { initCombo } from './core/combo.js';
import { initThemes, switchMode } from './core/themes.js';
import { initRowMenu } from './core/row-menu.js';
import { startAuth } from './core/auth.js';
import { loadSettings, paintHeader } from './core/header.js';
import { initMonths } from './core/months.js';
import { sendWaiting, retrySoon, waiting, discard } from './core/outbox.js';
import { initOffline, paintGate, paintNotice, paintPill, closeList, sentText } from './core/offline.js';
import { initAttention, loadAttention, paintBell } from './core/attention.js';
import { initReporting } from './core/report.js';
import { prefetchSoon, prefetchNear, stopPrefetch } from './core/prefetch.js';
import { endEdit, endConfirm } from './sections/add.js';
import { endSelection } from './sections/transactions.js';
import { startProject } from './sections/project-field.js';
import { SECTIONS } from './sections/sections.js';
import { FORMS } from './sections/forms.js';

// What is open and half typed, on every screen: taken before a reload and put
// back after it when the same person has just signed in again (their forms are
// still theirs). After a saved change the forms are done and are not put back.
export function openForms(s) {
  return {
    accounts: { form: s.accounts.form, valuing: s.accounts.valuing },
    recurring: { form: s.recurring.form, asking: s.recurring.asking ?? null },
    goals: { form: s.goals.form },
    owed: { form: s.owed.form, from: s.owed.from },
    payees: { open: s.payees.open, mode: s.payees.mode, draft: s.payees.draft, into: s.payees.into, error: s.payees.error },
    settings: { editing: s.settings.editing, draft: s.settings.draft ?? null },
    beneficiaries: { open: s.beneficiaries.open, mode: s.beneficiaries.mode, draft: s.beneficiaries.draft, error: s.beneficiaries.error },
    projects: { open: s.projects.open, mode: s.projects.mode, draft: s.projects.draft, error: s.projects.error },
  };
}

export function restoreForms(s, open) {
  for (const [key, kept] of Object.entries(open)) Object.assign(s[key], kept);
}

// Everything the server sent is forgotten, on every screen: the figures, the
// lists, the header, and the last answers the app remembers (core/api.js).
// What the user typed and has not saved stays where it is.
export function forgetData(s) {
  LedgerAPI.forget();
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
  if (s.goals.form !== null) s.goals.form.error = '';
  if (s.owed.form !== null) s.owed.form.error = '';
  s.payees.error = '';
  s.beneficiaries.error = '';
  s.projects.error = '';
  s.budget.error = '';
  s.import.error = '';
  s.reconcile.error = '';
}

// The screens that are a list or a view of the data. The header, the form
// lists and the month list are not among them.
const VIEWS = ['categories', 'accounts', 'home', 'recurring', 'debts', 'owed', 'budget', 'forecast', 'insights', 'explore', 'transactions', 'payees', 'beneficiaries', 'projects', 'projectPage', 'import', 'goals', 'reconcile'];

// Each of them goes back to "not asked for yet", so it asks again the next
// time it is drawn. Everything else about it stays: the form that is open,
// what is typed in it, the filter. This is for a screen that is drawn again
// from the answer the app remembers (core/api.js), not because something was
// saved (that is lg:reload, below).
export function refreshViews(s) {
  for (const key of VIEWS) s[key] = { ...s[key], status: 'idle', data: null, message: '' };
}

// A screen that was seen before is drawn again where it is, from the answer
// the app remembers: no "Loading…" is seen, the keyboard stays where it was
// (core/paint.js) and so does the place the page was scrolled to.
function redrawRemembered() {
  if (state.locked || state.section === null) return;
  const y = globalThis.scrollY;
  refreshViews(state);
  if (state.add.suggest !== null) state.add.suggest = { ...state.add.suggest, status: 'idle' };
  redrawSection();
  // The draw passes through a short page, which pulls the scroll up; it is put
  // back once the draw is over (it ends within this turn), before the next frame.
  let done = false;
  const back = () => { if (!done && typeof y === 'number' && globalThis.scrollY !== y) globalThis.scrollTo(0, y); done = true; };
  setTimeout(back, 0);
  if (typeof globalThis.requestAnimationFrame === 'function') globalThis.requestAnimationFrame(back);
}

// What is waiting on this device is sent (core/outbox.js), and it is said
// when something was. Answers how many were sent.
async function sendOutbox() {
  const result = await sendWaiting();
  if (result.sent > 0) showMsg(sentText(result.sent));
  return result.sent;
}

function init() {
  if (location.protocol === 'file:') return;

  // index.html has already applied what is remembered.
  initThemes();
  // The button in the bar; on a phone, the switch in the More sheet (0.57).
  el('themeToggle').addEventListener('click', switchMode);
  el('moreTheme').addEventListener('click', switchMode);
  el('moreThemeIco').innerHTML = icon('moon');
  el('moreCcyIco').innerHTML = icon('coins');
  el('moreCcy').addEventListener('click', () => document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'settings:currency' } })));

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
  // What a screen, the header, the month list and the bell ask in the same moment goes as one request (0.47).
  LedgerAPI.batchReads();
  onLoadingCancel(() => LedgerAPI.cancelWrites());

  // What goes wrong from here on is noted for the owner (Settings → App problems).
  initReporting(entry => LedgerAPI.logClientError(entry));

  nameSections([...SECTIONS, ...FORMS]);
  initNav();
  // A tap that lands while a screen is drawn again still counts (core/paint.js).
  initPress();
  initCombo();
  initRowMenu(rowHolder, shutRowMenu);
  initInfo(document);
  initMonths();
  initOffline();
  initAttention();

  // Another section is opened: what it showed last is drawn at once, and the
  // server is asked again behind it (a thin bar shows that it is).
  // And what that screen is likely to be asked for next (the months beside this one) is asked for behind it.
  onOpen(() => { paintNotice(null); LedgerAPI.recheck(); refreshViews(state); prefetchNear(); });
  // How that went: a newer answer is drawn in place; one that could not be
  // fetched leaves the screen as it is, with the time it was loaded.
  LedgerAPI.onRemembered((outcome, at) => {
    if (outcome === 'unreached') { paintNotice(at); return; }
    paintNotice(null);
    if (outcome === 'changed') redrawRemembered();
  });
  // Back online: what waited on this device is sent. When nothing was, the
  // screen in front is looked up again (a send draws every screen again itself).
  globalThis.addEventListener('online', async () => {
    paintGate();
    if (state.locked) return;
    if (await sendOutbox() > 0 || state.locked) return;
    LedgerAPI.recheck();
    redrawRemembered();
  });
  globalThis.addEventListener('offline', paintGate);
  // An entry that waits while the device is online (its answer was lost) is tried again by itself (0.51).
  document.addEventListener('lg:outbox', () => retrySoon(sendOutbox));
  retrySoon(sendOutbox);
  // After a factory reset: what waits here was entered against accounts that are gone, and nothing drawn from the old data stays.
  document.addEventListener('lg:cleared', () => { for (const entry of waiting()) discard(entry.body.request_id); location.reload(); });
  // The app is in front again (a phone woken up): the same as being opened.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !state.locked) sendOutbox(); });

  // A section asks for another one (Categories → the add form; a field with
  // no account → Accounts) without importing the navigation.
  // A screen that takes something to open on is named with it after a colon
  // ('import:accounts': Import, on a file of accounts); Import alone is the statement.
  // Every such link is read in one place (core/places.js), which the browser's Back and Forward use too.
  // Where a screen stands after Back is the app's: its top, or the row that was left. The browser would put its own position over it.
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  // (`row`: the one a link was pressed in, when it was left by one.)
  onPlace((link, row) => { const key = applyPlace(state, link, { exact: true, back: true }); if (typeof row === 'string') toRow(state, key, row); });
  document.addEventListener('lg:open', e => {
    // A figure of another month (a column on Home, 0.56): that month first, as the header's picker would.
    const { month, from } = e.detail;
    if (typeof month === 'string' && month !== '' && month !== state.month) { state.month = month; document.dispatchEvent(new CustomEvent('lg:month', { detail: { leaving: true } })); }
    const key = applyPlace(state, e.detail.section, { exact: e.detail.exact === true });
    state.came = from === 'home' ? key : '';
    // (A row that was asked for is brought into sight by the draw.)
    window.scrollTo(0, 0);
    showSection(key);
  });
  // A crumb of the trail above a title (`crumbs` in _shared/components.js): whatever is open on the screen is
  // put away, and the place the crumb names is opened as it is written.
  el('view').addEventListener('click', e => {
    const crumb = e.target.closest?.('a[data-crumb]') ?? null;
    if (crumb === null) return;
    e.preventDefault();
    if (crumb.dataset.crumb === '') return;
    closeAll(state);
    document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: crumb.dataset.crumb, exact: true } }));
  });
  // Add a project, under the Project field of any form that has none to choose.
  el('view').addEventListener('click', e => { if (e.target.closest?.('button[data-new-project]')) startProject(); });
  // A warning's way to the screen that deals with it (`warning` in _shared/components.js), on whichever screen it is.
  el('view').addEventListener('click', e => {
    const way = e.target.closest?.('button[data-jump]') ?? null;
    if (way === null) return;
    keepRow(way.dataset.id);
    document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: way.dataset.jump } }));
  });
  // The header's month changed: the month screens are drawn again for it.
  // (`leaving`: another screen is opened next, on that month; the one in front is not drawn for it.)
  document.addEventListener('lg:month', e => {
    paintNotice(null);
    LedgerAPI.recheck();
    state.home = { status: 'idle', data: null, message: '' };
    state.transactions = { ...state.transactions, status: 'idle', data: null, message: '', open: null, deleting: null, exporting: false, span: '' };
    // Another month is another list: what was ticked is put away.
    endSelection(state);
    // A form that is open stays open: its lists do not depend on the month.
    state.recurring = { ...state.recurring, status: 'idle', data: null, message: '', open: null, asking: null };
    // What is chosen and typed in the set-target row stays.
    state.budget = { ...state.budget, status: 'idle', data: null, message: '' };
    if (e.detail?.leaving === true) return;
    showSection(state.section);
    // The months on either side of this one are asked for behind it.
    prefetchNear();
  });
  // What needs attention has arrived (core/attention.js): Alerts is
  // drawn from it, and Home's Goals card.
  document.addEventListener('lg:attention', () => { if (state.section === 'home' || state.section === 'alerts') redrawSection(); });
  // The form of Transactions was left while it held a transaction being edited:
  // the edit is dropped, so it is a new entry the next time it is opened.
  document.addEventListener('lg:leave', e => { if (e.detail.section === 'add') endEdit(state.add); });
  // Debts opens on the extra in the budget, whatever was being tried there (1.5).
  document.addEventListener('lg:leave', e => { if (e.detail.section === 'debts') state.debts = { ...state.debts, ...((state.debts.tried ?? '') === '' ? {} : { status: 'idle', data: null }), tried: '', planDraft: null, planError: '' }; });
  // What was typed for the extra and not saved goes with the screen.
  document.addEventListener('lg:leave', e => { if (e.detail.section === 'budget') Object.assign(state.budget, { extraOpen: false, extraDraft: null, extraDay: null, extraError: '' }); });
  // The same for an expected item being confirmed there (Recurring → Confirm).
  document.addEventListener('lg:leave', e => { if (e.detail.section === 'add') endConfirm(state.add); });
  // Transactions was left with rows ticked: it opens as the month's list again.
  document.addEventListener('lg:leave', e => { if (e.detail.section === 'transactions') endSelection(state); });
  // Insights was left: it opens on the view itself again, not on what was opened inside it.
  document.addEventListener('lg:leave', e => { if (e.detail.section === 'insights') Object.assign(state.insights, { path: [], selected: '', sort: null }); });
  // Settings was left: on a phone it opens on its list of sections again (the section chosen is still the one a wide window shows).
  document.addEventListener('lg:leave', e => { if (e.detail.section === 'settings') state.setNav.open = false; });
  // And the keyboard is no longer waiting to go back to its New transaction button.
  document.addEventListener('lg:leave', e => { if (e.detail.section === 'transactions') state.transactions.focusNew = false; });

  // The app is being locked (Lock now, or the session ran out). Every field
  // has already been copied into its draft as it was typed, so nothing typed
  // is lost; everything the server sent is forgotten, and nothing is drawn
  // again until someone signs in.
  document.addEventListener('lg:lock', () => {
    state.locked = true;
    stopPrefetch();
    state.moreOpen = false;
    for (const node of document.querySelectorAll('#appShell > .skip, #appShell > .side, #appShell > .main')) node.inert = false;
    el('moreSheet').hidden = true;
    forgetData(state);
    hideMsg();
    paintHeader();
    // Neither the notice nor what is waiting to be sent is shown at the gate.
    paintNotice(null);
    closeList();
    paintPill();
    // The bell goes, its list closes and the app's badge is cleared.
    paintBell();
    paintGate();
    document.title = 'Ledger';
    if (el('announcer') !== null) el('announcer').textContent = '';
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
    // Nothing remembered from before the change is shown as current.
    LedgerAPI.afterChange();
    paintNotice(null);
    state.connection = { status: 'idle', data: null, message: '' };
    state.categories = { ...state.categories, status: 'idle', data: null, message: '', open: null };
    state.settings = { status: 'idle', data: null, message: '', clearing: false, reset: null, editing: null };
    // The local job is asked again (what is waiting has changed); the steps
    // of the last run, and a run in hand, stay.
    state.sync = { ...state.sync, status: 'idle', data: null, message: '' };
    state.options = { status: 'idle', data: null, message: '' };
    state.accounts = { status: 'idle', data: null, message: '', open: null, form: null, valuing: null, want: null, groups: state.accounts.groups };
    state.months = { status: 'idle', data: null };
    if (state.add.suggest !== null) state.add.suggest = { ...state.add.suggest, status: 'idle' };
    state.home = { status: 'idle', data: null, message: '' };
    state.recurring = { ...state.recurring, status: 'idle', data: null, message: '', open: null, form: null, asking: null };
    // What is typed for the plan and not saved stays, and so does its whole list (0.97).
    state.debts = { status: 'idle', data: null, message: '', open: null, planDraft: state.debts.planDraft ?? null, tried: state.debts.tried ?? '', planAll: state.debts.planAll === true, endsOpen: state.debts.endsOpen === true };
    state.budget = { ...state.budget, status: 'idle', data: null, message: '' };
    // The same view and period stay chosen, and so does the place in the view.
    state.insights = { ...state.insights, status: 'idle', data: null, message: '' };
    // What Explore was asked stays, and its figures are asked for again.
    state.explore = { ...state.explore, status: 'idle', data: null, message: '' };
    state.forecast = { ...state.forecast, status: 'idle', data: null, message: '' };
    state.owed = { ...state.owed, status: 'idle', data: null, message: '', asking: null, form: null, from: '', error: '' };
    // The list comes back on the same month and filter.
    state.transactions = { ...state.transactions, status: 'idle', data: null, message: '', open: null, deleting: null, exporting: false };
    // What is ticked stays ticked (the list says which rows are still there).
    // The list comes back on the same search and filter.
    state.payees = { ...state.payees, status: 'idle', data: null, message: '', open: null, mode: null, draft: null, into: '', error: '' };
    // The list comes back on the same search.
    state.beneficiaries = { ...state.beneficiaries, status: 'idle', data: null, message: '', open: null, mode: null, draft: null, error: '' };
    state.projects = { ...state.projects, status: 'idle', data: null, message: '', open: null, mode: null, draft: null, error: '' };
    // The page of a project stays in front, with its figures asked for again.
    state.projectPage = { ...state.projectPage, status: 'idle', data: null, message: '' };
    // The import keeps its file and what was chosen; its lists are asked for again.
    state.import = { ...state.import, status: 'idle', data: null, message: '' };
    // What was typed for a reconciliation stays; what the server said about it is asked for again.
    state.reconcile = { ...state.reconcile, status: 'idle', data: null, message: '', preview: null };
    // The goal that was open stays open; a question about closing one is put away.
    state.goals = { ...state.goals, status: 'idle', data: null, message: '', closing: null, form: null, error: '', error_id: null };
    // state.add is kept: the form stays on its subcategory for the next entry.
    if (keepForms) restoreForms(state, open);
    paintHeader();
    paintPill();
    loadSettings();
    // What needs attention is asked for again: what is shown stays until it answers.
    loadAttention();
    // Unlocked while it stayed open, it is where it was; opened anew, it is on Home (0.65).
    showSection(e.detail?.section ?? state.section ?? 'home');
    // Signed in again: what waited on this device is sent.
    if (signedIn) sendOutbox();
    // The screens likely to be opened next are asked for behind this one.
    prefetchSoon();
  });

  // The last line of defence: something threw where no draw could catch it (a
  // tapped row, an answer handled after a wait). The section says it could not
  // be shown and offers Try again, instead of staying as it was for ever.
  globalThis.addEventListener('error', e => { if (e.error instanceof Error) failCurrent(); });
  globalThis.addEventListener('unhandledrejection', e => { if (e.reason instanceof Error) failCurrent(); });

  // Nothing is drawn or requested until there is a session.
  if (startAuth()) { state.locked = false; paintPill(); loadSettings(); loadAttention(); showSection('home'); sendOutbox(); }
  // The screens likely to be opened next are asked for behind the first one.
  if (!state.locked) prefetchSoon();
}

if (globalThis.document !== undefined) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
}
