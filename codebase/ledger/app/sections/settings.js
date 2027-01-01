import { state } from '../core/state.js';
import { draw, focusNext, byAttr, labelOf } from '../core/paint.js';
import { LedgerAPI } from '../core/api.js';
import { el, esc, runMode, settingsWide, SETTINGS_WIDE } from '../core/utils.js';
import { lockNow } from '../core/auth.js';
import { pageHead, card, message, button, icon, showMsg } from '../core/ui.js';
import { loadSettings } from '../core/header.js';
import { trailOf } from '../core/trail.js';
import { syncCard, underSection, _loadSync, _syncNow } from './settings-sync.js';
import { manyChosen, preferencesCard, appearanceCard, ratesCard, securityCard, connectionCard, importCard, problemsCard } from './settings-cards.js';
import { chooseMode, chooseTheme } from '../core/themes.js';
import { resetCard, resetTyped, openReset, closeReset, sendReset } from './settings-reset.js';

// Settings is a list of sections (0.53), each one word, and the cards of the
// one chosen. Which sections there are, what each is called and which cards
// it holds is the server's (view_settings' `sections`): nothing of that is
// written here. From 900px the list stands at the left of the section; under
// that the screen is the list, and a tap shows one section with a way back.
// The cards live beside this file (settings-cards.js, settings-sync.js); what
// they export is still imported from here. Who spending is for was a section
// here until 0.54: it is a screen of its own now (beneficiaries.js).
export { syncReadable, localStatusReadable, syncCard, syncOutcome, syncRanSince, syncAnswerLost } from './settings-sync.js';
export { preferencesCard, ratesCard, securityCard, connectionCard, importCard, problemsCard, problemsReadable } from './settings-cards.js';

let _mount = null;

// A setting or a rates action is on its way: nothing else is sent until it is answered.
let _sending = false;

// Every card the page can draw, by the key the server names it with.
const CARDS = {
  preferences: s => preferencesCard(s),
  appearance: s => appearanceCard(s),
  rates: s => ratesCard(s),
  sync: s => `<div id="syncCard">${syncCard(s, state.sync, runMode())}</div>`,
  import: s => importCard(s),
  reset: s => resetCard(s),
  security: s => securityCard(s),
  connection: s => `<div id="conCard">${connectionCard(state.connection, s)}</div>`,
  problems: s => problemsCard(s),
};

// The sections as the server lists them: the readable ones, each with the
// cards this page knows. [] from a server that sends none (before 0.53).
export function settingsSections(s) {
  const list = s?.status === 'ok' && Array.isArray(s.data?.sections) ? s.data.sections : [];
  return list.filter(one => one !== null && typeof one === 'object' && typeof one.key === 'string' && one.key !== '' && typeof one.label === 'string' && one.label !== '' && Array.isArray(one.cards))
    .map(one => ({ key: one.key, label: one.label, icon: typeof one.icon === 'string' ? one.icon : '', summary: typeof one.summary === 'string' ? one.summary : '',
      cards: one.cards.filter(key => Object.prototype.hasOwnProperty.call(CARDS, key)) }))
    .filter(one => one.cards.length > 0);
}

// What is in front: `mode` is 'wide' (the list beside a section), 'list' (a
// phone, on the list) or 'pane' (a phone, on one section); `section` is the
// one chosen, the first when none is or the one named is not there.
export function settingsShown(sections, nav, wide) {
  const named = sections.find(one => one.key === nav.key);
  const section = named ?? sections[0] ?? null;
  return { section, mode: wide ? 'wide' : nav.open === true && named !== undefined ? 'pane' : 'list' };
}

// A section that is no longer in Settings, and the screen its link opens now:
// the server's list (`moved`), and the one move there has been for a link
// followed before the settings have arrived. null for a section still here.
const MOVED = { people: 'beneficiaries' };
export function movedSection(s, key = '') {
  const moved = s?.status === 'ok' && s.data?.moved !== null && typeof s.data?.moved === 'object' ? s.data.moved : MOVED;
  return typeof key === 'string' && typeof moved[key] === 'string' && moved[key] !== '' ? moved[key] : null;
}

// Settings on one of its sections, from another screen or a link: 'settings:rates' (main.js).
// Without a name it opens as it would by itself: where it was on a wide window, the list on a phone.
export function openSettings(s, key = '') {
  if (typeof key !== 'string' || key === '') return;
  s.setNav = { key, open: true };
  s.settings.editing = null;
  focusNext(_front());
}

// The cards that are on the page now: those of the section in front, none on a phone's list.
export function cardsInFront(s) {
  if (s.status !== 'ok') return [];
  const sections = settingsSections(s);
  if (sections.length === 0) return Object.keys(CARDS);
  const shown = settingsShown(sections, state.setNav, settingsWide());
  return shown.mode === 'list' ? [] : shown.section.cards;
}

function _navHtml(sections, shown, label) {
  return `<nav class="set-nav" id="setNav" aria-label="${esc(label)}">` + sections.map(one =>
    `<button type="button" data-set="${esc(one.key)}" aria-current="${shown.mode === 'wide' && one.key === shown.section.key ? 'true' : 'false'}">${icon(one.icon)}`
    + `<span class="set-w"><span class="set-l">${esc(one.label)}</span>`
    + `${one.summary === '' ? '' : `<small class="set-s">${esc(one.summary)}</small>`}</span>${icon('right')}</button>`).join('') + '</nav>';
}

const _cards = (s, keys) => underSection(keys.map(key => CARDS[key](s)).join(''));

export function settingsHtml(s) {
  const title = labelOf('settings') || 'Settings';
  let head = pageHead(title);
  // Lock now is here whatever the server says: a device that is offline can still be locked (0.51).
  if (s.status === 'failed') return head + `<div id="setRoot">${card('', message('err', s.message) + `<div class="ctl">${button('Try again', { id: 'settingsRetry', iconName: 'sync', variant: 'primary' })}${button('Lock now', { id: 'lockNow', iconName: 'lock' })}</div>`)}</div>`;
  if (s.status !== 'ok') return head + `<div id="setRoot">${card('', '<p class="mut" role="status">Loading settings…</p>')}</div>`;
  const sections = settingsSections(s);
  // A server that names no section: every card, as one page.
  if (sections.length === 0) return head + `<div class="set-cols" id="setRoot">${Object.keys(CARDS).map(key => CARDS[key](s)).join('')}</div>`;
  const shown = settingsShown(sections, state.setNav, settingsWide());
  // A section in front (0.55) is a place below Settings: the trail says so above the title, which is the
  // section's own name, and is the way back to the list (a phone shows it as one link).
  if (shown.mode !== 'list') head = pageHead(shown.section.label, '', '', trailOf('settings', [{ label: shown.section.label }]), { id: 'setTitle' });
  return head + `<div class="set" id="setRoot" data-mode="${shown.mode}">`
    + (shown.mode === 'pane' ? '' : _navHtml(sections, shown, typeof s.data.nav_label === 'string' ? s.data.nav_label : ''))
    + (shown.mode === 'list' ? '' : `<section class="set-pane" id="setPane" data-section="${esc(shown.section.key)}" aria-labelledby="setTitle" tabindex="-1">`
      + `<div class="set-cols${shown.section.cards.length === 1 ? ' set-one' : ''}">${_cards(s, shown.section.cards)}</div></section>`)
    + '</div>';
}

export function renderSettings(mount) {
  _mount = mount;
  _watchWidth();
  mount.innerHTML = settingsHtml(state.settings);
  // While the settings are asked for again the screen keeps what it showed, with the listeners it has (core/paint.js).
  if (state.settings.status === 'ok' || state.settings.status === 'failed') _attachEvents();
  if (state.settings.status === 'idle' || state.settings.status === 'loading') loadSettings().then(_repaint);
  if (runMode() === 'local' && state.sync.status === 'idle') _loadSync();
  // The connection is checked when its card is there to be seen (About), not before.
  if (cardsInFront(state.settings).includes('connection') && state.connection.status === 'idle') _checkConnection();
}

// A window made wider or narrower across the line: the screen is drawn the other way.
let _watching = false;
function _watchWidth() {
  if (_watching) return;
  _watching = true;
  globalThis.matchMedia?.(SETTINGS_WIDE).addEventListener?.('change', _repaint);
}

// The mode or the theme was changed, here or by the button in the bar (core/themes.js).
globalThis.document?.addEventListener?.('lg:theme', () => _repaint());

// What takes the keyboard when a section comes to the front. On a phone its title, at the top of the screen. On a
// wide window the section itself, which that title names: the title stands above the list there (0.55), and Tab
// from it would walk the whole list again before it reached the cards. The ring is drawn on the title either way
// (ledger-pages.css).
const _front = () => (settingsWide() ? '#setPane' : '#setTitle');

// One section is chosen from the list: its cards are drawn, and it takes the keyboard.
function _choose(key) {
  state.setNav = { key, open: true };
  Object.assign(state.settings, { editing: null, draft: null, clearing: false, reset: null });
  focusNext(_front());
  _repaint();
  if (!settingsWide()) globalThis.scrollTo?.(0, 0);
}

async function _clearProblems() {
  if (_sending) return;
  _sending = true;
  const response = await LedgerAPI.clearClientErrors();
  _sending = false;
  state.settings.clearing = false;
  if (response.ok !== true) { showMsg(response.message, 'warn'); _repaint(); return; }
  showMsg(response.data.message);
  document.dispatchEvent(new CustomEvent('lg:reload'));
}

// The field of the setting being changed: one control, or the first of several ticks.
const _field = () => el('setValue') ?? el('setMany')?.querySelector('input') ?? null;

async function _save(key) {
  const field = _field();
  if (_sending || field === null) return;
  _sending = true;
  const response = await LedgerAPI.updateSetting(key, field.id === 'setValue' ? field.value : manyChosen());
  _sending = false;
  if (response.ok !== true) { showMsg(response.message, 'warn'); return; }
  showMsg('Saved.');
  focusNext('button' + byAttr('data-edit', key));   // back on the row's Change button
  document.dispatchEvent(new CustomEvent('lg:reload'));
}

async function _run(call, done) {
  if (_sending) return;
  _sending = true;
  const response = await call();
  _sending = false;
  if (response.ok !== true) { showMsg(response.message, 'warn'); return; }
  showMsg(done(response.data));
  document.dispatchEvent(new CustomEvent('lg:reload'));
}

function _attachEvents() {
  // One listener for the whole screen: its parts are redrawn on every change.
  el('setRoot').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b === null) return;
    if (b.dataset.set !== undefined) { _choose(b.dataset.set); return; }
    if (b.dataset.mode !== undefined) { focusNext('button' + byAttr('data-mode', b.dataset.mode)); chooseMode(b.dataset.mode); return; }
    if (b.dataset.swatch !== undefined) { focusNext('#themePick'); chooseTheme(b.dataset.swatch); return; }
    if (b.id === 'lockNow') { lockNow(); return; }
    if (b.id === 'connectionRetry') { _checkConnection(); return; }
    if (b.dataset.go !== undefined) { document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: b.dataset.go } })); return; }
    if (b.dataset.edit !== undefined) { state.settings.editing = b.dataset.edit; state.settings.draft = null; _repaint(); _field()?.focus(); return; }
    if (b.id === 'setCancel') { state.settings.editing = null; state.settings.draft = null; _repaint(); return; }
    if (b.id === 'setSave') { _save(b.dataset.key); return; }
    if (b.id === 'settingsRetry') { state.settings.status = 'idle'; _repaint(); return; }
    // The server's own sentence follows when it also fetched the rates of earlier dates (0.47).
    if (b.id === 'ratesFetch') { _run(LedgerAPI.fetchRatesToday, data => (data.added > 0 ? 'Today\u2019s rates are in.' : 'Today\u2019s rates were already there.') + (typeof data.message === 'string' && data.message !== '' ? ' ' + data.message : '')); return; }
    if (b.id === 'ratesDaily') { _run(LedgerAPI.installTriggers, () => 'The daily fetch is on.'); return; }
    if (b.id === 'syncRetry') { _loadSync(); return; }
    // App problems: Clear asks first; the answer goes back to the button that asked.
    if (b.id === 'probClear') { state.settings.clearing = true; _repaint(); el('probNo')?.focus({ preventScroll: true }); return; }
    if (b.id === 'probNo') { state.settings.clearing = false; _repaint(); el('probClear')?.focus({ preventScroll: true }); return; }
    if (b.id === 'probYes') { _clearProblems(); return; }
    if (b.id === 'syncNow') { _syncNow(); return; }
    if (b.id === 'resetOpen') { openReset(state.settings, _repaint); return; }
    if (b.id === 'resetNo') closeReset(state.settings, _repaint);
  });
  el('setRoot').addEventListener('submit', async e => {
    e.preventDefault();
    if (e.target.id === 'resetForm' && await sendReset(state.settings, _repaint)) document.dispatchEvent(new CustomEvent('lg:cleared'));
  });
  // What is typed in the setting's field is kept as it is typed; Enter saves
  // it (Escape closes it: see nav.js).
  const typed = e => { if (e.target.id === 'setValue') state.settings.draft = e.target.value; else if (e.target.dataset.many !== undefined) state.settings.draft = manyChosen(); else resetTyped(state.settings); };
  el('setRoot').addEventListener('input', typed);
  el('setRoot').addEventListener('change', typed);
  el('setRoot').addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.id === 'setValue' && e.target.tagName === 'INPUT' && state.settings.editing !== null) { e.preventDefault(); _save(state.settings.editing); }
  });
  el('setRoot').addEventListener('keydown', e => {
    // The list of sections: the arrows move along it, Home and End to its ends (Tab does too; Enter chooses).
    const item = e.target.closest?.('#setNav button[data-set]') ?? null;
    if (item === null || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const items = [...el('setNav').querySelectorAll('button[data-set]')];
    const at = items.indexOf(item);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    e.preventDefault();
    items[next].focus();
  });
}

async function _checkConnection() {
  state.connection = { status: 'loading', data: null, message: '' };
  _repaint();
  const response = await LedgerAPI.ping();
  const data = response.ok === true ? response.data : null;
  state.connection = data !== null && typeof data === 'object' && typeof data.environment === 'string' && typeof data.version === 'string'
    ? { status: 'ok', data, message: '' }
    : { status: 'failed', data: null, message: response.ok === true ? 'The server sent an answer the app could not read. Try again.' : response.message };
  _repaint();
}

// The answer may arrive after the user has moved to another section.
function _repaint() {
  if (state.section === 'settings' && _mount !== null) draw('settings', renderSettings, _mount);
}
