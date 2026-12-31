import { state } from '../core/state.js';
import { draw, fill, focusNext } from '../core/paint.js';
import { LedgerAPI } from '../core/api.js';
import { el, esc } from '../core/utils.js';
import { pageHead, statStrip, disclosure, badge, badges, cardHead, progressBar, card, chip, message, emptyState, button, icon, warning } from '../core/ui.js';
import { renderAccounts, askDebtForm, debtFormOpen } from './accounts.js';

const UNREADABLE = 'The server sent an answer the app could not read. Try again.';

let _mount = null;
let _ticket = 0;

// What is owed, exactly as view_debts sends it: the four figures, one card
// per debt in the server's order, and the timeline. Every amount, sentence,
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
  return pageHead(d.title, d.sub, add === null ? '' : button(add.label, { id: 'debtAdd', iconName: add.icon, variant: 'primary' }))
    + (d.note === '' ? '' : warning(d.note, d.note_link))
    + statStrip(d.figures, { className: 'debt-figures' })
    + disclosure(d.how)
    + (d.debts.length === 0
      ? `<div class="card">${emptyState(d.empty_icon, d.empty_text, add === null ? '' : button(add.label, { iconName: add.icon, data: { add: 'debt' } }))}</div>`
      : `<div class="debts">${d.debts.map(debt => _debt(debt, s.open === debt.id, d.actions ?? [])).join('')}</div>`)
    + _planner(d.planner, s.plan ?? null)
    + _timeline(d.timeline)
    + _source(d.report);
}

// Where interest and fees so far comes from, once the sheet is a window.
function _source(report) {
  if (report === null || typeof report !== 'object' || typeof report.note !== 'string' || report.note === '') return '';
  // An old report is a warning; where a current one comes from is said behind the disclosure (0.46).
  return report.old === true ? message('warn', report.note) : '';
}

// Name and what is owed; the rate and the flags; for a card the limit used;
// then the line about its repayments and the muted line under it. Opened, what can be done with it.
function _debt(debt, open, actions) {
  const flags = badge(debt.rate_text, 'info') + badges(debt.flags);
  const limit = debt.limit;
  return `<div class="card"><div class="row tap" tabindex="0" role="button" aria-expanded="${open}" data-open="${esc(debt.id)}">${chip(debt.icon)}`
    + `<div class="body"><div class="t">${esc(debt.name)}</div><div class="m">${esc(debt.subtype)}</div></div>`
    + `<div class="amt">${esc(debt.owed_text)}<small>${esc(debt.owed_label)}</small></div><span class="more">${icon('more')}</span></div>`
    + (flags === '' ? '' : `<div class="fl debt-fl">${flags}</div>`)
    + (limit === null ? '' : `<div class="use">${progressBar({ percent: limit.percent, tone: limit.over ? 'over' : '', label: limit.label })}<span class="m">${esc(limit.text)}</span></div>`)
    + (debt.line === '' ? '' : `<p class="facts">${esc(debt.line)}</p>`)
    + (debt.more === '' ? '' : `<p class="facts mut">${esc(debt.more)}</p>`)
    + (open ? `<div class="row-acts goal-acts">${actions.map(one => button(one.label, { iconName: one.icon, data: { act: one.key, id: debt.id } })).join('')}</div>` : '')
    + '</div>';
}

// What paying more each month would do (0.84): the amount, then each debt as the server worked it out.
function _planner(words, plan) {
  if (words === null || typeof words !== 'object' || typeof words.title !== 'string') return '';
  const busy = plan?.status === 'loading', wrong = plan?.status === 'failed', answer = plan?.status === 'ok' ? plan.data : null;
  return `<div class="card" id="debtPlan">${cardHead(words.title)}<form id="planForm" class="plan-f" novalidate><div class="field"><label for="planExtra">${esc(words.label)}</label>`
    + `<input id="planExtra" inputmode="decimal" autocomplete="off" placeholder="0.00" value="${esc(plan?.extra ?? '')}" aria-describedby="planHint"${wrong ? ' aria-invalid="true"' : ''}></div>`
    + `<button type="submit" class="primary" id="planAsk"${busy ? ' disabled' : ''}>${icon('scales')}${esc(words.button)}</button></form>`
    + `<p class="facts mut" id="planHint">${esc(words.hint)}</p>`
    + (wrong ? message('err', plan.message) : '')
    + (answer === null ? '' : `<div id="planAnswer" role="status"><p class="plan-t">${esc(answer.title)}</p><p class="facts">${esc(answer.advice)}</p>${answer.note === '' ? '' : warning(answer.note, answer.note_link)}`
      + `<div class="rows">${answer.rows.map(row => _planned(row, answer.first_label)).join('')}</div>${answer.how.map(line => `<p class="facts mut">${esc(line)}</p>`).join('')}</div>`)
    + '</div>';
}

function _planned(row, first) {
  return `<div class="row plan-r">${chip(row.icon)}<div class="body"><div class="t">${esc(row.name)} ${row.first ? badge(first, 'positive') : ''}</div>`
    + row.lines.map(line => `<div class="m">${esc(line)}</div>`).join('')
    + `</div><div class="amt">${esc(row.amount_text)}<small>${esc(row.amount_note)}</small></div></div>`;
}

export function planReadable(data) {
  return data !== null && typeof data === 'object' && [data.title, data.advice, data.first_label, data.note].every(one => typeof one === 'string') && Array.isArray(data.how)
    && Array.isArray(data.rows) && data.rows.every(row => row !== null && typeof row === 'object' && typeof row.name === 'string' && Array.isArray(row.lines));
}

// One bar per debt from today to its end, and under it what that frees.
function _timeline(timeline) {
  if (!timeline.show) return '';
  const rows = timeline.rows.map(row => `<div class="tl"><span class="tl-n">${esc(row.name)}</span><div class="track"><i style="width:${esc(row.percent)}%"></i></div><span class="mut tl-e">${esc(row.end_text)}</span></div>`
    + `<p class="tl-free mut">${esc(row.text)}</p>`).join('');
  return `<div class="card">${cardHead(timeline.title, { meta: typeof timeline.meta === 'string' ? timeline.meta : '' })}${rows}</div>`;
}

// ── Events and loading ────────────────────────────────────────────────────────

function _attachEvents() {
  el('debtRoot').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b !== null && b.id === 'debtRetry') { _load(); return; }
    if (state.debts.status !== 'ok') return;
    const d = state.debts.data;
    if (b !== null) {
      if (b.id === 'debtAdd' || b.dataset.add !== undefined) _openForm(null, d.form.new_title);
      else if (b.dataset.act === 'edit') _openForm(b.dataset.id, fill(d.form.edit_title, { name: d.debts.find(debt => debt.id === b.dataset.id).name }));
      else if (b.dataset.act !== undefined) {
        // Any other action names the screen it opens, narrowed to this account.
        const action = d.actions.find(one => one.key === b.dataset.act);
        if (action !== undefined && action.section !== '') document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: action.section + b.dataset.id } }));
      }
      return;
    }
    const row = e.target.closest('.row.tap');
    if (row !== null) _toggle(row.dataset.open);
  });

  el('planForm')?.addEventListener('submit', e => { e.preventDefault(); if (state.debts.plan?.status !== 'loading') _plan(el('planExtra').value); });
  // What is typed is kept through a redraw; an answer to another amount stays until it is asked again.
  el('planExtra')?.addEventListener('input', e => { if (state.debts.plan?.status !== 'loading') state.debts.plan = { ...(state.debts.plan ?? { status: 'idle', data: null, message: '' }), extra: e.target.value }; });

  el('debtRoot').addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (!e.target.classList.contains('row') || !e.target.classList.contains('tap')) return;
    e.preventDefault();
    _toggle(e.target.dataset.open);
  });
}

async function _plan(extra) {
  const plan = { extra, status: 'loading', data: null, message: '' };
  state.debts.plan = plan;
  _repaint();
  const response = await LedgerAPI.previewPayoff(extra);
  // Asked again, or the figures were loaded again, while this was on its way.
  if (state.debts.plan !== plan) return;
  const data = response.ok === true ? response.data : null;
  state.debts.plan = planReadable(data) ? { extra, status: 'ok', data, message: '' } : { extra, status: 'failed', data: null, message: response.ok === true ? UNREADABLE : response.message };
  focusNext('#planExtra');
  _repaint();
}

function _openForm(id, title) {
  askDebtForm(id, title, state.debts.data.form.add_label);
  _repaint();
  window.scrollTo(0, 0);
}

function _toggle(id) {
  state.debts.open = state.debts.open === id ? null : id;
  _repaint();
  // The list was redrawn: put the keyboard back on the row that was used.
  [...el('debtRoot').querySelectorAll('.row.tap')].find(node => node.dataset.open === id)?.focus({ preventScroll: true });
}

async function _load() {
  const ticket = ++_ticket;
  const open = state.debts.open ?? null;
  const plan = state.debts.plan ?? null;
  state.debts = { status: 'loading', data: null, message: '', open, plan };
  _repaint();
  const response = await LedgerAPI.viewDebts(state.month ?? '');
  // The month was changed while this was on its way: the newer request draws the screen.
  if (ticket !== _ticket) return;
  const data = response.ok === true ? response.data : null;
  state.debts = debtsReadable(data)
    ? { status: 'ok', data, message: '', open: state.debts.open ?? null, plan: state.debts.plan ?? null }
    : { status: 'failed', data: null, message: response.ok === true ? UNREADABLE : response.message, open: state.debts.open ?? null, plan: null };
  _repaint();
}

// The answer may arrive after the user has moved to another section.
function _repaint() {
  if (state.section === 'debts' && _mount !== null) draw('debts', renderDebts, _mount);
}
