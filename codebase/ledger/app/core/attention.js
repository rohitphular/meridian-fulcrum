// What needs attention, exactly as view_attention sends it: the bell in the
// header with its count, the full list it opens, the card at the top of Home,
// Home's Goals card, and the badge on the installed app's icon. The server
// decides what is on the list, in what order, in what words and where each
// item leads; nothing is worked out here.
//
// It is asked for once after sign-in and once after every change (lg:reload),
// never with every screen that is opened.
import { state } from './state.js';
import { el, esc } from './utils.js';
import { icon, chip, trapTab } from './ui.js';
import { keepFocus } from './paint.js';
import { LedgerAPI } from './api.js';

let _ticket = 0;

// ── Pure pieces (tested without a page) ───────────────────────────────────────

const _isItem = item => item !== null && typeof item === 'object' && typeof item.text === 'string' && typeof item.section === 'string' && typeof item.icon === 'string' && typeof item.tone === 'string';
const _isGoal = row => row !== null && typeof row === 'object' && typeof row.name === 'string' && typeof row.status_text === 'string' && typeof row.progress_text === 'string';

export function attentionReadable(data) {
  if (data === null || typeof data !== 'object' || !Number.isInteger(data.count) || data.count < 0) return false;
  if (typeof data.title !== 'string' || typeof data.count_text !== 'string' || typeof data.close_label !== 'string' || typeof data.icon !== 'string') return false;
  if (!Array.isArray(data.items) || !data.items.every(_isItem)) return false;
  if (data.home !== null && (typeof data.home !== 'object' || !Array.isArray(data.home.items) || !data.home.items.every(_isItem))) return false;
  return data.goals === null || (typeof data.goals === 'object' && Array.isArray(data.goals.rows) && data.goals.rows.every(_isGoal));
}

// What is drawn: the last readable answer, and nothing while the app is locked.
export const shownAttention = () => (state.locked === true ? null : state.attention.data);
const _shown = shownAttention;

// One item: its icon in its tone, the server's sentence, and an arrow. `from`
// says which list it is in ('home' or 'all'), `index` its place there.
export function attentionRow(item, from, index) {
  return `<li><button type="button" class="att-row" data-att="${esc(from)}" data-index="${esc(index)}">${chip(item.icon, item.tone)}<span>${esc(item.text)}</span>${icon('right')}</button></li>`;
}

// The card at the top of Home: nothing when there is nothing.
export function attentionCard(data) {
  const home = data === null || typeof data !== 'object' ? null : data.home;
  if (home === null || typeof home !== 'object' || !Array.isArray(home.items) || home.items.length === 0) return '';
  return `<div class="card home-att"><h2>${esc(home.title)}</h2><ul class="att-list">${home.items.map((item, i) => attentionRow(item, 'home', i)).join('')}</ul>`
    + (typeof home.more_text !== 'string' || home.more_text === '' ? '' : `<button type="button" class="link att-more" id="homeAttMore">${esc(home.more_text)}${icon('right')}</button>`)
    + '</div>';
}

// Home's Goals card: the first few open goals, each with its bar, its figures
// as text and the server's one sentence. Nothing when there is no open goal.
export function goalsCard(data) {
  const goals = data === null || typeof data !== 'object' ? null : data.goals;
  if (goals === null || typeof goals !== 'object' || !Array.isArray(goals.rows) || goals.rows.length === 0) return '';
  const rows = goals.rows.map(row => `<div class="row" role="listitem">${chip(row.icon, row.tone)}<div class="body">`
    + `<div class="t">${esc(row.name)} <span class="badge ${esc(row.tone)}">${esc(row.state_label)}</span></div>`
    + `<div class="bar" role="img" aria-label="${esc(row.bar_label)}: ${esc(row.percent_text)}"><i class="${esc(row.tone)}" style="width:${esc(row.percent)}%"></i></div>`
    + `<div class="m">${esc(row.progress_text)} \u00b7 ${esc(row.percent_text)}</div><div class="m goal-says">${esc(row.status_text)}</div></div></div>`).join('');
  return `<div class="card home-goals"><div class="hg-head"><h2>${esc(goals.title)}</h2><button type="button" class="link" id="homeGoals">${esc(goals.link_label)}${icon('right')}</button></div>`
    + `<div class="list" role="list">${rows}</div>`
    + (typeof goals.more_text !== 'string' || goals.more_text === '' ? '' : `<p class="hint">${esc(goals.more_text)}</p>`)
    + '</div>';
}

// The whole list, as the bell opens it.
export function attentionList(data) {
  return `<div class="ob-head"><h2 id="attentionTitle">${esc(data.title)}</h2>`
    + `<button type="button" class="icb" data-act="close" aria-label="${esc(data.close_label)}">${icon('x')}</button></div>`
    + `<ul class="att-list">${data.items.map((item, i) => attentionRow(item, 'all', i)).join('')}</ul>`;
}

// ── The badge on the installed app's icon ─────────────────────────────────────

// Where the browser can do it, and silently where it cannot or will not.
export function setBadge(count) {
  const nav = globalThis.navigator;
  try {
    const done = count > 0
      ? (typeof nav?.setAppBadge === 'function' ? nav.setAppBadge(count) : null)
      : (typeof nav?.clearAppBadge === 'function' ? nav.clearAppBadge() : null);
    if (done !== null && done !== undefined && typeof done.catch === 'function') done.catch(() => {});
  } catch (_) { /* a browser that refuses still runs the app */ }
}

// ── The bell ──────────────────────────────────────────────────────────────────

// Hidden at zero. The count is the server's, and so is what a screen reader hears.
let _said = 0;
export function paintBell() {
  const data = _shown();
  const count = data === null ? 0 : data.count;
  const bell = el('attentionBell');
  bell.hidden = count === 0;
  bell.setAttribute('aria-label', count === 0 ? '' : data.count_text);
  // A count that has changed is said once, politely; the same count again is not.
  if (count !== _said && count > 0 && el('announcer') !== null) el('announcer').textContent = data.count_text;
  _said = count;
  bell.innerHTML = count === 0 ? '' : icon(data.icon) + `<b>${esc(count)}</b>`;
  setBadge(count);
  if (count === 0) closeAttention();
  else if (el('attentionDialog').open === true) _paintList();
}

function _paintList() {
  const data = _shown();
  if (data === null || data.count === 0) { closeAttention(); return; }
  keepFocus(el('attentionBody'), () => { el('attentionBody').innerHTML = attentionList(data); });
  const dialog = el('attentionDialog');
  if (dialog.open !== true) dialog.showModal();
}

export function openAttention() {
  _paintList();
}

export function closeAttention() {
  const dialog = el('attentionDialog');
  if (dialog.open === true) dialog.close();
  el('attentionBody').innerHTML = '';
}

// ── Where an item leads ───────────────────────────────────────────────────────

// Opens the section the server named, on the month it named when it names
// one, with the row it named showing. The page decides none of the three.
export function followItem(item) {
  if (!_isItem(item)) return;
  closeAttention();
  if (typeof item.month === 'string' && item.month !== '' && item.month !== state.month) {
    state.month = item.month;
    document.dispatchEvent(new CustomEvent('lg:month'));
  }
  const slice = state[item.section];
  if (slice !== null && typeof slice === 'object' && 'open' in slice && typeof item.open === 'string' && item.open !== '') slice.open = item.open;
  document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: item.section } }));
}

// The item a press on a row means: by the list it is in and its place there.
export function itemAt(data, from, index) {
  const list = data === null || typeof data !== 'object' ? null : from === 'home' ? data.home?.items : data.items;
  const item = Array.isArray(list) ? list[Number(index)] : undefined;
  return item === undefined ? null : item;
}

// ── Loading ───────────────────────────────────────────────────────────────────

// What is on screen stays until the new answer is here. An answer that was
// overtaken by a newer question, or that arrives after a lock, is dropped.
// A list that could not be loaded shows nothing: no bell, no cards.
export function loadAttention() {
  const ticket = ++_ticket;
  state.attention = { ...state.attention, status: 'loading' };
  return LedgerAPI.viewAttention().then(response => {
    if (ticket !== _ticket || state.locked === true) return state.attention;
    const data = response.ok === true ? response.data : null;
    state.attention = attentionReadable(data)
      ? { status: 'ok', data, message: '' }
      : { status: 'failed', data: null, message: response.ok === true ? 'The server sent an answer the app could not read. Try again.' : response.message };
    paintBell();
    // Home draws its two cards from this answer.
    document.dispatchEvent(new CustomEvent('lg:attention'));
    return state.attention;
  });
}

export function initAttention() {
  paintBell();
  el('attentionBell').addEventListener('click', openAttention);
  // One listener for the whole list: it is drawn again with every answer.
  el('attentionDialog').addEventListener('click', e => {
    // A press on the dimmed page around the list closes it.
    if (e.target === el('attentionDialog')) { closeAttention(); return; }
    const b = e.target.closest('button');
    if (b === null) return;
    if (b.dataset.act === 'close') { closeAttention(); return; }
    if (b.dataset.att !== undefined) followItem(itemAt(_shown(), b.dataset.att, b.dataset.index));
  });
  // Escape closes the list and nothing under it (core/nav.js listens on the document).
  el('attentionDialog').addEventListener('keydown', e => { if (e.key === 'Escape') e.stopPropagation(); });
  trapTab(el('attentionDialog'));
}
