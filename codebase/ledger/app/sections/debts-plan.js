import { detailsShown, menuShown, shutMenu, withDots } from '../core/row-menu.js';
import { byAttr, focusNext } from '../core/paint.js';
import { LedgerAPI } from '../core/api.js';
import { el, esc } from '../core/utils.js';
import { badges, button, cardHead, icon, infoButton, message, progressBar, rowFacts, showMsg } from '../core/ui.js';

// The debt plan at the top of Debts (0.91), exactly as view_debts sends it
// (`plan`): the figures, this month's one instruction, what it is set by, and
// the debts in the order they are paid. Nothing is worked out here. Each
// change is sent on its own (save_debt_plan) and the screen is loaded again.
// Under it, in the same card, the one list of debts (`list`, 0.99): a row opens
// on everything there is to say about the debt.

export function planReadable(plan) {
  return plan !== null && typeof plan === 'object' && typeof plan.title === 'string' && typeof plan.advice === 'string'
    && [plan.figures, plan.warnings, plan.rows, plan.out?.rows, plan.order?.options, plan.by?.options].every(Array.isArray) && plan.extra !== null && typeof plan.extra === 'object';
}

// `s` is state.debts: open and menu (the row in hand), dating (its month is being chosen), planAll, planDraft, planBusy.
export function planCard(plan, s, list = '') {
  if (!planReadable(plan)) return list === '' ? '' : `<section class="card" id="debtPlan">${list}</section>`;
  const wrong = (s.planError ?? '') !== '';
  return `<section class="card plan" id="debtPlan" aria-label="${esc(plan.title)}"${s.planBusy === true ? ' aria-busy="true"' : ''}>${cardHead(plan.title, { actionHtml: infoButton(plan.how) })}`
    + (plan.figures.length === 0 ? '' : `<dl class="plan-fig">${plan.figures.map(one => `<div><dt>${esc(one.label)}</dt><dd><b>${esc(one.text)}</b>${one.note === '' ? '' : `<small>${esc(one.note)}</small>`}</dd></div>`).join('')}</dl>`)
    + (plan.advice === '' ? '' : `<p class="plan-do" role="status">${icon('flag')}<span>${s.planBusy === true ? 'Working it out…' : esc(plan.advice)}</span></p>`)
    + plan.warnings.map(text => message('warn', text)).join('')
    + `<div class="plan-set"><div><form id="planForm" class="plan-f" novalidate><div class="field"><label for="planExtra">${esc(plan.extra.label)}</label>`
    + `<input id="planExtra" inputmode="decimal" autocomplete="off" placeholder="0.00" value="${esc(s.planDraft ?? plan.extra.value)}"${wrong ? ' aria-invalid="true" aria-describedby="planWrong"' : ''}></div>${button(plan.extra.button, { id: 'planSave', iconName: 'check' })}</form>`
    // Beside the form, not in it: in a form a refusal takes the keyboard (core/paint.js), and here there is the one field to go back to.
    + `${wrong ? `<div id="planWrong">${message('err', s.planError)}</div>` : ''}</div>`
    + `<div class="field"><label for="planOrder">${esc(plan.order.label)}</label><select id="planOrder">${plan.order.options.map(one => `<option value="${esc(one.value)}"${one.value === plan.order.value ? ' selected' : ''}>${esc(one.label)}</option>`).join('')}</select></div></div>`
    + list + '</section>';
}

// The first few, then all of them with what is not in the plan. A debt that is open (a link to it) is never left folded.
export function debtList(list, plan, s) {
  const many = list.rows.length > list.shown + 1, hidden = many || list.out.rows.length > 0;
  const beyond = [...(many ? list.rows.slice(list.shown) : []), ...list.out.rows].some(row => row.id === s.open);
  const all = s.planAll === true || beyond, rows = all || !many ? list.rows : list.rows.slice(0, list.shown);
  const out = all ? list.out.rows : [];
  return `<div id="debtList"><div class="list plan-rows">${rows.map(row => _row(row, plan, s)).join('')}</div>`
    + (out.length === 0 ? '' : `<h3 class="plan-h">${esc(list.out.title)}</h3><div class="list plan-rows">${out.map(row => _row(row, plan, s)).join('')}</div>`)
    + (hidden ? `<button type="button" class="link" id="planAll" aria-expanded="${all}">${esc(all ? list.less_label : list.more_label)}</button>` : '') + '</div>';
}

function _row(row, plan, s) {
  const menu = menuShown(s, row.id), details = detailsShown(s, row.id), flags = badges(row.flags), limit = row.limit ?? null;
  return withDots(`<div class="row tap${s.open === row.id ? ' open' : ''}" tabindex="0" role="button" aria-expanded="${details}" data-open="${esc(row.id)}"><span class="plan-n" aria-hidden="true">${row.n === '' ? icon(row.icon) : esc(row.n)}</span>`
    + `<div class="body"><div class="t">${esc(row.name)}${flags === '' ? '' : ' ' + flags}</div><div class="m">${esc(row.short)}</div></div>`
    + `<div class="amt">${esc(row.end_text)}</div><span class="more">${icon('more')}</span></div>`, row.name, row.id, menu)
    + (details ? rowFacts(row.facts) + (limit === null ? '' : `<div class="use plan-use">${progressBar({ percent: limit.percent, tone: limit.over ? 'over' : '', label: limit.label })}<span class="m">${esc(limit.text)}</span></div>`) : '')
    + (menu ? `<div class="row-acts goal-acts">${s.dating === row.id ? _date(row, plan.by, s.datingBy ?? row.by) : row.actions.map(one => button(one.label, { iconName: one.icon, data: { act: one.key, id: row.id } })).join('')}</div>` : '');
}

const _date = (row, by, at) => `<div class="field"><label for="planBy">${esc(by.label)}</label><select id="planBy">${[{ value: '', label: by.none }, ...by.options].map(one => `<option value="${esc(one.value)}"${one.value === at ? ' selected' : ''}>${esc(one.label)}</option>`).join('')}</select></div>`
  + button(by.save, { iconName: 'check', variant: 'primary', data: { act: 'plan-by-yes', id: row.id } }) + button(by.cancel, { iconName: 'x', data: { act: 'plan-by-no', id: row.id } });

// ── Events ────────────────────────────────────────────────────────────────────

const _MOVES = { 'plan-first': 'first', 'plan-up': 'up', 'plan-down': 'down' };
const _rowOf = id => '#debtPlan .row.tap' + byAttr('data-open', id);

// Its own listeners, each time it is drawn. `s` answers state.debts as it is then; `repaint` draws the screen.
export function attachPlan(s, repaint) {
  const card = el('debtPlan');
  if (card === null) return;
  card.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b === null) return;
    const d = s(), act = b.dataset.act ?? '', id = b.dataset.id;
    if (b.id === 'planAll') { d.planAll = b.getAttribute('aria-expanded') !== 'true'; shutMenu(d); d.open = null; repaint(); el('planAll').focus({ preventScroll: true }); return; }
    // (No button of the app sends its form by itself.)
    if (b.id === 'planSave') el('planForm').requestSubmit();
    else if (act in _MOVES) _send(s, repaint, { change: 'move', value: _MOVES[act], id }, _rowOf(id));
    else if (act === 'plan-out' || act === 'plan-in') _send(s, repaint, { change: 'out', value: act === 'plan-out', id }, _rowOf(id));
    else if (act === 'plan-by') { d.dating = id; d.datingBy = null; repaint(); el('planBy').focus({ preventScroll: true }); }
    else if (act === 'plan-by-no') { d.dating = null; repaint(); card.ownerDocument.querySelector('#debtPlan .row-acts button[data-act="plan-by"]')?.focus({ preventScroll: true }); }
    else if (act === 'plan-by-yes') _send(s, repaint, { change: 'by', value: el('planBy').value, id }, _rowOf(id));
  });
  if (el('planForm') === null) return;
  el('planForm').addEventListener('submit', e => { e.preventDefault(); _send(s, repaint, { change: 'extra', value: el('planExtra').value }, '#planExtra'); });
  // What is typed, and the month chosen for a debt, are kept through a redraw until they are saved.
  card.addEventListener('change', e => { if (e.target.id === 'planBy') s().datingBy = e.target.value; });
  el('planExtra').addEventListener('input', e => { s().planDraft = e.target.value; });
  el('planOrder').addEventListener('change', e => _send(s, repaint, { change: 'order', value: e.target.value }, '#planOrder'));
}

// The keyboard goes back to `after` once the new plan is drawn.
async function _send(s, repaint, fields, after) {
  if (s().planBusy === true) return;
  Object.assign(s(), { planBusy: true, planError: '', dating: null, menu: '' });
  // Its menu is done with, and its details were not asked for. One that leaves the first few is followed: the list is shown whole.
  if (fields.id !== undefined) s().open = null;
  if (fields.change === 'out' || fields.value === 'down') s().planAll = true;
  repaint();
  const response = await LedgerAPI.saveDebtPlan(fields);
  Object.assign(s(), { planBusy: false });
  if (response.ok !== true) {
    if (fields.change === 'extra') s().planError = response.message; else showMsg(response.message, 'warn');
    focusNext(after); repaint(); return;
  }
  if (fields.change === 'extra') s().planDraft = null;
  focusNext(after);
  document.dispatchEvent(new CustomEvent('lg:reload'));
}
