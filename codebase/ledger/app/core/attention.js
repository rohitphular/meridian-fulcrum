// What needs attention, exactly as view_attention sends it: the bell in the
// header with its count, the drawer it opens at the right, the groups on the
// Alerts screen (sections/alerts.js), the count beside Alerts in the
// navigation, Home's Goals card, and the badge on the installed app's icon.
// The server decides what is on the list, in what groups and order, in what
// words and where each item leads; nothing is worked out here.
//
// It is asked for once after sign-in and once after every change (lg:reload),
// never with every screen that is opened.
import { state } from './state.js';
import { el, esc } from './utils.js';
import { icon, chip, trapTab, badge, cardHead, progressBar } from './ui.js';
import { keepFocus } from './paint.js';
import { LedgerAPI } from './api.js';

let _ticket = 0;

// ── Pure pieces (tested without a page) ───────────────────────────────────────

const _isItem = item => item !== null && typeof item === 'object' && typeof item.text === 'string' && typeof item.section === 'string' && typeof item.icon === 'string' && typeof item.tone === 'string';
const _isGroup = group => group !== null && typeof group === 'object' && typeof group.title === 'string' && Array.isArray(group.at);
const _isGoal = row => row !== null && typeof row === 'object' && typeof row.name === 'string' && typeof row.status_text === 'string' && typeof row.progress_text === 'string';

export function attentionReadable(data) {
  if (data === null || typeof data !== 'object' || !Number.isInteger(data.count) || data.count < 0) return false;
  if (typeof data.title !== 'string' || typeof data.count_text !== 'string' || typeof data.close_label !== 'string' || typeof data.icon !== 'string') return false;
  if (!Array.isArray(data.items) || !data.items.every(_isItem)) return false;
  if (typeof data.summary !== 'string' || !Array.isArray(data.groups) || !data.groups.every(_isGroup)) return false;
  return data.goals === null || (typeof data.goals === 'object' && Array.isArray(data.goals.rows) && data.goals.rows.every(_isGoal));
}

// What is drawn: the last readable answer, and nothing while the app is locked.
export const shownAttention = () => (state.locked === true ? null : state.attention.data);
const _shown = shownAttention;

// One item: its icon in its tone, the server's sentence, and an arrow.
// `index` is its place in the whole list.
export function attentionRow(item, index) {
  return `<li><button type="button" class="att-row" data-att data-index="${esc(index)}">${chip(item.icon, item.tone)}<span>${esc(item.text)}</span>${icon('right')}</button></li>`;
}

// The list in the server's groups: each a card on the Alerts screen ('card'),
// a heading and its rows in the drawer ('plain').
export function alertGroups(data, how) {
  return data.groups.map(group => {
    const rows = `<ul class="att-list">${group.at.map(index => (data.items[index] === undefined ? '' : attentionRow(data.items[index], index))).join('')}</ul>`;
    return how === 'card' ? `<div class="card">${cardHead(group.title)}${rows}</div>` : `<h3 class="att-group">${esc(group.title)}</h3>${rows}`;
  }).join('');
}

// Home's Goals card: the first few open goals, each with its bar, its figures
// as text and the server's one sentence. Nothing when there is no open goal.
export function goalsCard(data) {
  const goals = data === null || typeof data !== 'object' ? null : data.goals;
  if (goals === null || typeof goals !== 'object' || !Array.isArray(goals.rows) || goals.rows.length === 0) return '';
  const rows = goals.rows.map(row => `<div class="row" role="listitem">${chip(row.icon, row.tone)}<div class="body">`
    + `<div class="t">${esc(row.name)} ${badge(row.state_label, row.tone)}</div>`
    + progressBar({ percent: row.percent, tone: row.tone, label: `${row.bar_label}: ${row.percent_text}` })
    + `<div class="m">${esc(row.progress_text)} \u00b7 ${esc(row.percent_text)}</div><div class="m goal-says">${esc(row.status_text)}</div></div></div>`).join('');
  return `<div class="card home-goals">${cardHead(goals.title, { actionHtml: `<button type="button" class="link" id="homeGoals">${esc(goals.link_label)}${icon('right')}</button>` })}`
    + `<div class="list" role="list">${rows}</div>`
    + (typeof goals.more_text !== 'string' || goals.more_text === '' ? '' : `<p class="hint">${esc(goals.more_text)}</p>`)
    + '</div>';
}

// The drawer the bell opens: the title with its count in words, the groups,
// and the way to the screen that shows the same list.
export function attentionList(data) {
  return `<div class="dr-head"><div><h2 id="attentionTitle">${esc(data.title)}</h2><p class="sub">${esc(data.summary)}</p></div>`
    + `<button type="button" class="icb" data-act="close" aria-label="${esc(data.close_label)}">${icon('x')}</button></div>`
    + `<div class="dr-body">${data.count === 0 ? `<p class="mut">${esc(data.empty_text)}</p>` : alertGroups(data, 'plain')}</div>`
    + `<div class="dr-foot"><button type="button" data-act="open">${esc(data.open_label)}</button></div>`;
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
  paintCounts();
  setBadge(count);
  if (count === 0) closeAttention();
  else if (el('attentionDialog').open === true) _paintList();
}

// The count beside Alerts in the navigation (core/nav.js draws the place for
// it): the bell's own, hidden at zero.
export function paintCounts() {
  const data = _shown();
  const count = data === null ? 0 : data.count;
  for (const node of globalThis.document?.querySelectorAll?.('.nav-n') ?? []) {
    node.hidden = count === 0;
    node.textContent = count === 0 ? '' : String(count);
  }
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

// The item a press on a row means, by its place in the list.
export function itemAt(data, index) {
  const list = data === null || typeof data !== 'object' ? null : data.items;
  const item = Array.isArray(list) ? list[Number(index)] : undefined;
  return item === undefined ? null : item;
}

// ── Loading ───────────────────────────────────────────────────────────────────

// What is on screen stays until the new answer is here. An answer that was
// overtaken by a newer question, or that arrives after a lock, is dropped.
// A list that could not be loaded shows nothing: no bell, no count.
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
    // Alerts and Home's Goals card are drawn from this answer.
    document.dispatchEvent(new CustomEvent('lg:attention'));
    return state.attention;
  });
}

export function initAttention() {
  paintBell();
  el('attentionBell').addEventListener('click', openAttention);
  // One listener for the whole list: it is drawn again with every answer.
  el('attentionDialog').addEventListener('click', e => {
    // A press on the dimmed page beside the drawer closes it.
    if (e.target === el('attentionDialog')) { closeAttention(); return; }
    const b = e.target.closest('button');
    if (b === null) return;
    if (b.dataset.act === 'close') { closeAttention(); return; }
    if (b.dataset.act === 'open') { closeAttention(); document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'alerts' } })); return; }
    if (b.dataset.att !== undefined) followItem(itemAt(_shown(), b.dataset.index));
  });
  // Escape closes the list and nothing under it (core/nav.js listens on the document).
  el('attentionDialog').addEventListener('keydown', e => { if (e.key === 'Escape') e.stopPropagation(); });
  trapTab(el('attentionDialog'));
}
