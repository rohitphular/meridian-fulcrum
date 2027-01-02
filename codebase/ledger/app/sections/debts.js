import { pressMenu, pressDetails } from '../core/row-menu.js';
import { state } from '../core/state.js';
import { draw, fill, focusNext } from '../core/paint.js';
import { LedgerAPI } from '../core/api.js';
import { el, esc } from '../core/utils.js';
import { pageHead, statStrip, badge, card, message, emptyState, button, icon, warning } from '../core/ui.js';
import { planCard, debtList, attachPlan } from './debts-plan.js';
import { renderAccounts, askDebtForm, debtFormOpen } from './accounts.js';

const UNREADABLE = 'The server sent an answer the app could not read. Try again.';

let _mount = null;
let _ticket = 0;

// What is owed, exactly as view_debts sends it: the four figures, the plan
// with the one list of debts under it, and the timeline. Every amount, sentence,
// flag and bar width is the server's. Nothing is added up or compared here.
export function renderDebts(mount) {
  _mount = mount;
  // A debt is an account: its form is the one of Accounts, drawn here (0.77).
  if (debtFormOpen()) { renderAccounts(mount); return; }
  mount.innerHTML = `<div id="debtRoot">${debtsPage(state.debts)}</div>`;
  // (While it loads, a form that was just saved here may be kept on screen: core/paint.js.)
  if (el('debtRoot') !== null) _attachEvents();
  if (state.debts.status === 'idle') _load();
}

// ── Pure pieces (tested without a page) ───────────────────────────────────────

export function debtsReadable(data) {
  return data !== null && typeof data === 'object' && typeof data.title === 'string' && typeof data.sub === 'string' && typeof data.note === 'string'
    && Array.isArray(data.figures) && Array.isArray(data.debts)
    && data.timeline !== null && typeof data.timeline === 'object' && Array.isArray(data.timeline.rows);
}

export function debtsPage(s) {
  if (s.status === 'failed') {
    return pageHead('Debts') + card('', message('err', s.message) + button('Try again', { id: 'debtRetry', iconName: 'sync', variant: 'primary' }));
  }
  if (s.status !== 'ok') return pageHead('Debts') + card('', '<p class="mut" role="status">Loading what is owed…</p>');
  const d = s.data;
  const add = d.add_action ?? null;
  return pageHead(d.title, d.sub, add === null ? '' : button(add.label, { id: 'debtAdd', iconName: add.icon, variant: 'primary' }), [], { how: d.how })
    + (d.note === '' ? '' : warning(d.note, d.note_link))
    + statStrip(d.figures, { className: 'debt-figures' })
    + (d.debts.length === 0
      ? `<div class="card">${emptyState(d.empty_icon, d.empty_text, add === null ? '' : button(add.label, { iconName: add.icon, data: { add: 'debt' } }))}</div>`
      : planCard(d.plan ?? null, s, debtList(listOf(d), d.plan ?? null, s)))
    + _timeline(d.timeline, s.endsOpen === true)
    + _source(d.report);
}

// Where interest and fees so far comes from, once the sheet is a window.
function _source(report) {
  if (report === null || typeof report !== 'object' || typeof report.note !== 'string' || report.note === '') return '';
  // An old report is a warning; where a current one comes from is said behind the disclosure (0.46).
  return report.old === true ? message('warn', report.note) : '';
}

// The one list (0.99). An answer kept from before it has none: its debts are
// drawn in the same rows, in the order it had.
export function listOf(d) {
  if (d.list !== null && typeof d.list === 'object' && Array.isArray(d.list.rows) && Array.isArray(d.list.out?.rows)) return d.list;
  return { rows: d.debts.map(debt => ({ id: debt.id, n: '', name: debt.name, icon: debt.icon, flags: [], short: debt.rate_text, end_text: debt.owed_text, limit: debt.limit, by: '', actions: d.actions ?? [],
    facts: [{ label: debt.subtype, text: debt.line }] })), shown: d.debts.length, more_label: '', less_label: '', out: { title: '', rows: [] } };
}
// One bar per debt from today to its end, and under it what that frees.
function _timeline(timeline, open) {
  if (!timeline.show) return '';
  const rows = timeline.rows.map(row => `<div class="tl"><span class="tl-n">${esc(row.name)}</span><div class="track"><i style="width:${esc(row.percent)}%"></i></div><span class="mut tl-e">${esc(row.end_text)}</span></div>`
    + `<p class="tl-free mut">${esc(row.text)}</p>`).join('');
  return `<details class="card fold" id="debtEnds"${open ? ' open' : ''}><summary>${esc(timeline.title)} ${badge(typeof timeline.meta === 'string' ? timeline.meta : '')}</summary>${rows}</details>`;
}

// ── Events and loading ────────────────────────────────────────────────────────

function _attachEvents() {
  el('debtRoot').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b !== null && b.id === 'debtRetry') { _load(); return; }
    if (state.debts.status !== 'ok') return;
    const d = state.debts.data;
    if (b !== null) {
      if (b.dataset.menu !== undefined) { _toggle(b.dataset.menu, pressMenu); return; }
      if (b.id === 'debtAdd' || b.dataset.add !== undefined) _openForm(null, d.form.new_title);
      else if (b.dataset.act?.startsWith('plan-')) return;
      else if (b.dataset.act === 'edit') _openForm(b.dataset.id, fill(d.form.edit_title, { name: d.debts.find(debt => debt.id === b.dataset.id).name }));
      else if (b.dataset.act !== undefined) {
        // Any other action names the screen it opens, narrowed to this account.
        const action = d.actions.find(one => one.key === b.dataset.act);
        if (action !== undefined && action.section !== '') document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: action.section + b.dataset.id } }));
      }
      return;
    }
    const row = e.target.closest('.row.tap');
    if (row !== null) _toggle(row.dataset.open, pressDetails);
  });
  // `toggle` does not bubble.
  el('debtRoot').addEventListener('toggle', e => { if (e.target.id === 'debtEnds') state.debts.endsOpen = e.target.open; }, true);

  attachPlan(() => state.debts, _repaint);

  el('debtRoot').addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (!e.target.classList.contains('row') || !e.target.classList.contains('tap')) return;
    e.preventDefault();
    _toggle(e.target.dataset.open, pressDetails);
  });
}

function _openForm(id, title) {
  askDebtForm(id, title, state.debts.data.form.add_label);
  _repaint();
  window.scrollTo(0, 0);
}

function _toggle(id, press) {
  press(state.debts, id);
  state.debts.dating = null;
  _repaint();
  // The list was redrawn: put the keyboard back on the row that was used.
  [...el('debtRoot').querySelectorAll('.row.tap')].find(node => node.dataset.open === id)?.closest('.row-w').querySelector(press === pressMenu ? '.more-b' : '.row.tap').focus({ preventScroll: true });
}

async function _load() {
  const ticket = ++_ticket;
  // What is in hand on the screen stays through a load: the open row, and the plan's own (debts-plan.js).
  const { status, data: old, message: said, ...kept } = state.debts;
  state.debts = { open: null, menu: '', ...kept, status: 'loading', data: null, message: '' };
  _repaint();
  const response = await LedgerAPI.viewDebts(state.debts.tried ?? '');
  // It was asked for again while this was on its way: the newer request draws the screen.
  if (ticket !== _ticket) return;
  const data = response.ok === true ? response.data : null;
  state.debts = debtsReadable(data)
    ? { ...state.debts, status: 'ok', data, message: '' }
    : { ...state.debts, status: 'failed', data: null, message: response.ok === true ? UNREADABLE : response.message };
  _repaint();
}

// The answer may arrive after the user has moved to another section.
function _repaint() {
  if (state.section === 'debts' && _mount !== null) draw('debts', renderDebts, _mount);
}
