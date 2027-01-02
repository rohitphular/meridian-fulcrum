import { state } from '../core/state.js';
import { draw, focusNext, byAttr, labelOf } from '../core/paint.js';
import { LedgerAPI } from '../core/api.js';
import { el, esc, runMode, settingsWide, SETTINGS_WIDE } from '../core/utils.js';
import { lockNow } from '../core/auth.js';
import { pageHead, card, message, button, icon, segmented, showMsg, raiseMsg } from '../core/ui.js';
import { loadSettings } from '../core/header.js';
import { syncCard, underSection, _loadSync, _syncNow } from './settings-sync.js';
import { manyChosen, choiceCard, ratesCard, aboutCard, sessionText } from './settings-cards.js';
import { THEMES, MODES, chosenMode, chosenTheme, shownMode, chooseMode, chooseTheme } from '../core/themes.js';
import { quotesCard, quoteTyped, quotePressed, saveQuoteForm } from './settings-quotes.js';
import { resetCard, resetTyped, openReset, closeReset, sendReset } from './settings-reset.js';

// Settings is one page (1.7): rows in groups, each a name, its value and one
// control. Which rows there are and what each says is the server's
// (view_settings' `groups`); the two about the look of this device say what
// the device holds. A row that opens shows its cards beside the list from
// 900px, where one is always open; under that in a sheet from the bottom.
// The cards live beside this file (settings-cards.js, settings-sync.js); what
// they export is still imported from here.
export { syncReadable, localStatusReadable, syncCard, syncOutcome, syncRanSince, syncAnswerLost } from './settings-sync.js';
export { choiceCard, ratesCard, aboutCard, problemsCard, problemsReadable } from './settings-cards.js';

let _mount = null;

// A setting or a rates action is on its way: nothing else is sent until it is answered.
let _sending = false;

// Every card the page can draw, by the key the server names it with.
const CARDS = {
  display_currency: s => choiceCard(s, 'display_currency'),
  everyday_accounts: s => choiceCard(s, 'everyday_accounts'),
  pay_income: s => choiceCard(s, 'pay_income'),
  rates: s => ratesCard(s),
  quotes: s => quotesCard(s),
  sync: s => `<div id="syncCard">${syncCard(s, state.sync, runMode())}</div>`,
  about: s => aboutCard(s, state.connection) + resetCard(s),
};

// The sections as the server lists them: the readable ones, each with the
// cards this page knows.
export function settingsSections(s) {
  const list = s?.status === 'ok' && Array.isArray(s.data?.sections) ? s.data.sections : [];
  return list.filter(one => one !== null && typeof one === 'object' && typeof one.key === 'string' && one.key !== '' && typeof one.label === 'string' && one.label !== '' && Array.isArray(one.cards))
    .map(one => ({ key: one.key, label: one.label, cards: one.cards.filter(key => Object.prototype.hasOwnProperty.call(CARDS, key)) }))
    .filter(one => one.cards.length > 0);
}

// The groups of rows, the readable ones.
export function settingsGroups(s) {
  const list = s?.status === 'ok' && Array.isArray(s.data?.groups) ? s.data.groups : [];
  return list.filter(one => one !== null && typeof one === 'object' && typeof one.label === 'string' && Array.isArray(one.rows))
    .map(one => ({ label: one.label, rows: one.rows.filter(row => row !== null && typeof row === 'object' && ['key', 'label', 'icon', 'control', 'value', 'note', 'setting', 'section'].every(key => typeof row[key] === 'string')) }));
}

// What is in front: `mode` is 'wide' (the list beside a section), 'list' (under
// 900px, the list alone) or 'sheet' (a section over it); `section` is the one
// chosen, the first when none is or the one named is not there.
export function settingsShown(sections, nav, wide) {
  const named = sections.find(one => one.key === nav.key);
  const section = named ?? sections[0] ?? null;
  return { section, mode: wide ? 'wide' : nav.open === true && named !== undefined ? 'sheet' : 'list' };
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
// Without a name it opens as it would by itself: where it was on a wide window, the list alone under that.
export function openSettings(s, key = '') {
  if (typeof key !== 'string' || key === '') return;
  s.setNav = { key, open: true };
  s.settings.editing = null;
  focusNext('#setPane');
}

// The cards that are on the page now: those of the section in front, none under 900px while the list is alone.
export function cardsInFront(s) {
  if (s.status !== 'ok') return [];
  const sections = settingsSections(s);
  if (sections.length === 0) return [];
  const shown = settingsShown(sections, state.setNav, settingsWide());
  return shown.mode === 'list' ? [] : shown.section.cards;
}

// ── The rows ──────────────────────────────────────────────────────────────────

const _dots = label => `<span class="dots" role="radiogroup" aria-label="${esc(label)}">${THEMES.map(theme => `<button type="button" role="radio" aria-checked="${theme.key === chosenTheme()}" data-swatch="${esc(theme.key)}" aria-label="${esc(theme.label)}" title="${esc(theme.label)}"><i data-theme="${esc(shownMode())}" data-palette="${esc(theme.key)}"></i></button>`).join('')}</span>`;

// A row: what it is, what it stands on, and its one control.
function _row(row, shown) {
  const body = (note = row.note, tag = 'span') => `${icon(row.icon)}<${tag} class="set-w"><span class="set-l" id="setL_${esc(row.key)}">${esc(row.label)}</span>${note === '' ? '' : `<small class="set-s">${esc(note)}</small>`}</${tag}>`;
  const value = row.value === '' ? '' : `<span class="set-v${row.tone === 'warn' ? ' warn' : ''}">${esc(row.value)}</span>`;
  if (row.control === 'open') return `<button type="button" class="set-r" data-set="${esc(row.key)}" aria-current="${shown.mode !== 'list' && row.key === shown.section.key}">${body()}${value}${icon('right')}</button>`;
  if (row.control === 'go') return `<button type="button" class="set-r" data-go="${esc(row.section)}">${body()}${value}${icon('right')}</button>`;
  if (row.control === 'lock') return `<button type="button" class="set-r" id="lockNow">${body(sessionText())}</button>`;
  if (row.control === 'switch') return `<button type="button" class="set-r" role="switch" aria-checked="${row.on === true}" data-switch="${esc(row.setting)}">${body()}<i class="switch"></i></button>`;
  if (row.control === 'mode') return `<div class="set-r set-look">${body()}${segmented(MODES, { value: chosenMode(), name: 'mode', label: row.label, id: 'modePick' })}</div>`;
  if (row.control === 'colour') return `<div class="set-r set-look">${body()}${_dots(row.label)}</div>`;
  return '';
}

const _listHtml = (groups, shown) => `<div class="set-nav" id="setNav">${groups.map((group, at) => `<section class="set-g" aria-labelledby="setG${at}"><h2 id="setG${at}">${esc(group.label)}</h2>${group.rows.map(row => _row(row, shown)).join('')}</section>`).join('')}</div>`;

// The section in front: its name, then its cards.
const _paneHtml = (s, section, close) => `<div class="set-pane-h"><h2 id="setTitle">${esc(section.label)}</h2>${close}</div>${underSection(section.cards.map(key => CARDS[key](s)).join(''))}`;

export function settingsHtml(s) {
  const title = labelOf('settings') || 'Settings';
  const head = pageHead(title);
  // Lock now is here whatever the server says: a device that is offline can still be locked (0.51).
  if (s.status === 'failed') return head + `<div id="setRoot">${card('', message('err', s.message) + `<div class="ctl">${button('Try again', { id: 'settingsRetry', iconName: 'sync', variant: 'primary' })}${button('Lock now', { id: 'lockNow', iconName: 'lock' })}</div>`)}</div>`;
  if (s.status !== 'ok') return head + `<div id="setRoot">${card('', '<p class="mut" role="status">Loading settings…</p>')}</div>`;
  const sections = settingsSections(s);
  if (sections.length === 0) return head + `<div id="setRoot">${card('', message('err', 'The server sent an answer the app could not read. Try again.') + `<div class="ctl">${button('Try again', { id: 'settingsRetry', iconName: 'sync', variant: 'primary' })}${button('Lock now', { id: 'lockNow', iconName: 'lock' })}</div>`)}</div>`;
  const shown = settingsShown(sections, state.setNav, settingsWide());
  const at = `data-section="${esc(shown.section.key)}" aria-labelledby="setTitle" tabindex="-1"`;
  return head + `<div class="set" id="setRoot" data-mode="${shown.mode}">${_listHtml(settingsGroups(s), shown)}`
    + (shown.mode === 'wide' ? `<section class="card set-pane" id="setPane" ${at}>${_paneHtml(s, shown.section, '')}</section>` : '')
    + (shown.mode === 'sheet' ? `<dialog class="set-sheet" id="setSheet" aria-labelledby="setTitle"><div class="set-pane" id="setPane" ${at}>${_paneHtml(s, shown.section, `<button type="button" class="set-x" id="setClose" aria-label="${esc(typeof s.data.close_label === 'string' ? s.data.close_label : 'Close')}">${icon('x')}</button>`)}</div></dialog>` : '')
    + '</div>';
}

export function renderSettings(mount) {
  _mount = mount;
  _watchWidth();
  const was = el('setSheet')?.scrollTop ?? null;
  mount.innerHTML = settingsHtml(state.settings);
  // While the settings are asked for again the screen keeps what it showed, with the listeners it has (core/paint.js).
  if (state.settings.status === 'ok' || state.settings.status === 'failed') _attachEvents();
  _openSheet(was);
  if (state.settings.status === 'idle' || state.settings.status === 'loading') loadSettings().then(_repaint);
  if (runMode() === 'local' && state.sync.status === 'idle') _loadSync();
  // The connection is checked when its card is there to be seen (About), not before.
  if (cardsInFront(state.settings).includes('about') && state.connection.status === 'idle') _checkConnection();
}

// The sheet over the list: the page behind it is out of reach, and a press beside it or Escape shuts it.
function _openSheet(was) {
  const sheet = el('setSheet');
  if (sheet === null || typeof sheet.showModal !== 'function') return;
  sheet.classList.toggle('still', was !== null);   // drawn again while open: it does not slide up a second time
  sheet.showModal();
  // Drawn again, the keyboard goes back to where it was (core/paint.js), not to the sheet's first control.
  if (was !== null) document.activeElement?.blur?.();
  raiseMsg();
  sheet.scrollTop = was ?? 0;   // opening it puts the keyboard on its first control, and would scroll to it
  sheet.addEventListener('cancel', e => { e.preventDefault(); });   // Escape is the app's (core/nav.js): it shuts what is open inside first
  sheet.addEventListener('close', () => { if (sheet.isConnected) _shut(); });
  sheet.addEventListener('click', e => { if (e.target === sheet) _shut(); });
}

function _shut() {
  const key = state.setNav.key;
  state.setNav = { key, open: false };
  Object.assign(state.settings, { editing: null, draft: null, clearing: false, reset: null, quote: null });
  focusNext('#setNav ' + byAttr('data-set', key));
  _repaint();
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

// One row that opens is chosen: its cards are drawn, and they take the keyboard.
function _choose(key) {
  state.setNav = { key, open: true };
  Object.assign(state.settings, { editing: null, draft: null, clearing: false, reset: null, quote: null });
  focusNext('#setPane');
  _repaint();
  // Beside the rows, with the page scrolled down to a low one: its name is brought clear of the bar at the top.
  if (settingsWide() && el('setPane')?.getBoundingClientRect?.()?.top < 75) el('setPane').scrollIntoView?.({ block: 'start', behavior: 'instant' });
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

// One setting is saved: the list says the new value, and the sheet it was chosen in is done.
async function _save(key, value) {
  if (_sending) return;
  _sending = true;
  const response = await LedgerAPI.updateSetting(key, value);
  _sending = false;
  if (response.ok !== true) { showMsg(response.message, 'warn'); _repaint(); return; }
  showMsg('Saved.');
  Object.assign(state.settings, { editing: null, draft: null });
  if (settingsWide()) focusNext(`[data-key="${key}"][aria-checked="true"],#setSave`);
  else { focusNext('#setNav ' + byAttr('data-set', state.setNav.key)); state.setNav = { key: state.setNav.key, open: false }; _repaint(); }
  document.dispatchEvent(new CustomEvent('lg:reload'));
}

// A switch: the daily rates have a trigger of their own on the server; the others are settings that are on or off.
function _switch(b) {
  const on = b.getAttribute('aria-checked') !== 'true', setting = b.dataset.switch;
  focusNext('#setNav ' + byAttr('data-switch', setting));
  if (setting === 'daily_fetch') { _run(on ? LedgerAPI.installTriggers : LedgerAPI.removeTriggers, () => (on ? 'The rates are updated every day.' : 'The rates are updated only when you ask.')); return; }
  _run(() => LedgerAPI.updateSetting(setting, on ? 'on' : 'off'), () => 'Saved.');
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
    if (b === null || quotePressed(state.settings, b, _repaint)) return;
    if (b.dataset.set !== undefined) { _choose(b.dataset.set); return; }
    if (b.dataset.mode !== undefined) { focusNext('button' + byAttr('data-mode', b.dataset.mode)); chooseMode(b.dataset.mode); return; }
    if (b.dataset.swatch !== undefined) { focusNext('button' + byAttr('data-swatch', b.dataset.swatch)); chooseTheme(b.dataset.swatch); return; }
    if (b.dataset.switch !== undefined) { _switch(b); return; }
    if (b.id === 'setClose') { _shut(); return; }
    if (b.dataset.choose !== undefined) { if (b.getAttribute('aria-checked') !== 'true') _save(b.dataset.key, b.dataset.choose); else if (!settingsWide()) _shut(); return; }
    if (b.id === 'lockNow') { lockNow(); return; }
    if (b.id === 'connectionRetry') { _checkConnection(); return; }
    if (b.dataset.go !== undefined) { document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: b.dataset.go } })); return; }
    if (b.id === 'setSave') { _save(b.dataset.key, manyChosen()); return; }
    if (b.id === 'settingsRetry') { state.settings.status = 'idle'; _repaint(); return; }
    // The server's own sentence follows when it also fetched the rates of earlier dates (0.47).
    if (b.id === 'ratesFetch') { _run(LedgerAPI.fetchRatesToday, data => (data.added > 0 ? 'Today\u2019s rates are in.' : 'Today\u2019s rates were already there.') + (typeof data.message === 'string' && data.message !== '' ? ' ' + data.message : '')); return; }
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
    if (e.target.id === 'quoteForm') { saveQuoteForm(state.settings, _repaint); return; }
    if (e.target.id === 'resetForm' && await sendReset(state.settings, _repaint)) document.dispatchEvent(new CustomEvent('lg:cleared'));
  });
  // What is ticked is kept until it is saved, whatever redraws the screen.
  const typed = e => { if (e.target.closest('#quoteForm') !== null) quoteTyped(state.settings); else if (e.target.id === 'quoteEvery') { if (e.type === 'change') quotePressed(state.settings, e.target, _repaint); } else if (e.target.dataset.many !== undefined) Object.assign(state.settings, { editing: e.target.closest('[data-of]').dataset.of, draft: manyChosen() }); else resetTyped(state.settings); };
  el('setRoot').addEventListener('input', typed);
  el('setRoot').addEventListener('change', typed);
  el('setRoot').addEventListener('keydown', e => {
    // The rows: the arrows move along them, Home and End to their ends (Tab does too; Enter chooses).
    const item = e.target.closest?.('#setNav button.set-r') ?? null;
    if (item === null || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const items = [...el('setNav').querySelectorAll('button.set-r')];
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
