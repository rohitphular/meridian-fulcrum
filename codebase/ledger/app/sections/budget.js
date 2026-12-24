import { state } from '../core/state.js';
import { draw } from '../core/paint.js';
import { LedgerAPI, LOST_ANSWERS } from '../core/api.js';
import { loadOptions } from '../core/options.js';
import { el, esc } from '../core/utils.js';
import { pageHead, toolbar, statStrip, card, chip, message, emptyState, button, showMsg } from '../core/ui.js';

const UNREADABLE = 'The server sent an answer the app could not read. Try again.';

let _mount = null;
// A change is on its way: nothing else is sent until it is answered.
let _sending = false;
let _ticket = 0;

// Spending against target for the month, exactly as view_budget sends it:
// every amount, sentence, bar width and the place of the pace line is the
// server's. The subcategories a target can be set on come from get_options.
// Nothing is added up or compared here.
export function renderBudget(mount) {
  _mount = mount;
  mount.innerHTML = `<div id="budRoot">${budgetPage(state.budget, state.options)}</div>`;
  _attachEvents();
  if (state.budget.status === 'idle') { _load(); return; }
  // Categories → Budget target: the amount is ready to type.
  if (state.budget.focus && el('budAmount') !== null) {
    state.budget.focus = false;
    el('budAmount').focus();
  }
}

// ── Pure pieces (tested without a page) ───────────────────────────────────────

export function budgetReadable(data) {
  const people = data !== null && typeof data === 'object' ? data.beneficiaries : null;
  return data !== null && typeof data === 'object' && typeof data.title === 'string' && typeof data.sub === 'string' && typeof data.note === 'string'
    && typeof data.month === 'string' && typeof data.pace_percent === 'string' && typeof data.invite === 'string'
    && data.form !== null && typeof data.form === 'object' && typeof data.form.button === 'string'
    && Array.isArray(data.groups) && data.groups.every(group => group !== null && typeof group === 'object' && Array.isArray(group.rows))
    && people !== null && typeof people === 'object' && Array.isArray(people.rows);
}

export function budgetGroupsReadable(options) {
  const groups = options?.data?.budget_form?.groups;
  return Array.isArray(groups) && groups.every(group => group !== null && typeof group === 'object' && Array.isArray(group.options));
}

export function budgetPage(b, options) {
  if (b.status === 'failed') {
    return pageHead('Budget') + card('', message('err', b.message) + button('Try again', { id: 'budRetry', iconName: 'sync', variant: 'primary' }));
  }
  if (b.status !== 'ok' || !budgetGroupsReadable(options)) return pageHead('Budget') + card('', '<p class="mut" role="status">Loading the budget…</p>');
  const d = b.data;
  return pageHead(d.title, d.sub)
    + (d.note === '' ? '' : message('warn', d.note))
    + (b.error === '' ? '' : message('err', b.error))
    + _form(d.form, options.data.budget_form.groups, b)
    + plannedCard(d.planned)
    + `<div class="two"><div class="card">${_list(d)}</div>${_people(d.beneficiaries)}</div>`;
}

// Planned surplus, as the server worked it out: the figure in the ink of money
// (red only when the plan does not cover itself), then how it was reached.
// With no expected income the server sends the sentence and no figure; with
// nothing planned, or from a server that does not send it, nothing is drawn.
export function plannedCard(planned) {
  if (planned === null || typeof planned !== 'object' || planned.show !== true) return '';
  // One line (0.41): the figure, and beside it how it was reached.
  return statStrip([{ label: planned.title, text: planned.has_figure ? planned.text : '', tone: planned.tone, note: [planned.line, planned.note] }], { className: 'one bud-plan' });
}

// Choose a subcategory, type an amount, Set target. What was chosen and typed
// is drawn back in, so a refusal keeps both.
function _form(form, groups, b) {
  const choices = groups.map(group => `<optgroup label="${esc(group.label)}">${group.options.map(option =>
    `<option value="${esc(option.value)}"${option.value === b.sub ? ' selected' : ''}>${esc(option.label)}</option>`).join('')}</optgroup>`).join('');
  // The screen's toolbar (0.41): the row is as wide as the page, the
  // subcategory takes the spare width and the hint ends the same line.
  return toolbar(`<select id="budSub" aria-label="${esc(form.subcategory_label)}">${choices}</select>`
    + `<input id="budAmount" inputmode="decimal" autocomplete="off" aria-label="${esc(form.amount_label)}" aria-describedby="budHint" enterkeyhint="done" placeholder="${esc(form.amount_label)}" value="${esc(b.amount)}">`
    + button(form.button, { id: 'budSet', iconName: 'target', variant: 'primary' })
    + `<span class="hint" id="budHint">${esc(form.hint)}</span>`, '', { className: 'bud-set' });
}

// Each category, then its subcategories indented under it.
function _list(d) {
  if (d.groups.length === 0) return emptyState(d.empty_icon, d.empty_text);
  return (d.invite === '' ? '' : `<p class="mut bud-invite">${esc(d.invite)}</p>`)
    + `<div class="list">${d.groups.map(group => _line(group, d, false) + group.rows.map(row => _line(row, d, true)).join('')).join('')}</div>`;
}

// Name and spent of target; with a target, the bar with the pace line across
// it, then what is left or over. Red only when over.
function _line(line, d, sub) {
  const top = `<div class="bud-top"><span class="bud-n">${esc(line.name)}${line.badge === '' ? '' : ` <span class="badge">${esc(line.badge)}</span>`}</span>`
    + `<span class="bud-v"><b>${esc(line.spent_text)}</b>${line.has_target ? ` ${esc(line.of_text)}` : ''}</span></div>`;
  const progress = !line.has_target ? ''
    : `<div class="bar" role="img" aria-label="${esc(d.pace_label)}"><i${line.over ? ' class="over"' : ''} style="width:${esc(line.bar_percent)}%"></i><u style="left:${esc(d.pace_percent)}%"></u></div>`
      + `<div class="bud-left${line.over ? ' neg' : ''}">${esc(line.left_text)}</div>`;
  return `<div class="bud${sub ? ' sub' : ''}">${top}${progress}</div>`;
}

// Who the month's spending was for, largest first, then the two totals; under
// them the same people over all time, once a report has been written.
function _people(people) {
  const rows = people.rows.map(person => `<div class="row">${chip(person.icon)}`
    + `<div class="body"><div class="t">${esc(person.name)}</div><div class="m">${esc(person.relationship_text)}</div></div>`
    + `<div class="amt">${esc(person.text)}<small>${esc(person.percent_text)}</small></div></div>`).join('');
  return `<div class="card bud-people"><h2>${esc(people.title)}</h2>`
    + (people.rows.length === 0 ? `<p class="mut bud-none">${esc(people.empty_text)}</p>`
      : `<div class="list">${rows}</div><p class="hint bud-note">${esc(people.note)} ${esc(people.split_text)}</p>`)
    + peopleAllTime(people.all_time)
    + '</div>';
}

// What was spent for each person over the whole history, from the report the
// last sync wrote. Not drawn until the server says there is one.
export function peopleAllTime(all) {
  if (all === null || typeof all !== 'object' || all.show !== true || !Array.isArray(all.rows)) return '';
  const rows = all.rows.map(person => `<div class="row">${chip(person.icon)}`
    + `<div class="body"><div class="t">${esc(person.name)}</div><div class="m">${esc(person.line)}</div></div>`
    + `<div class="amt">${esc(person.text)}<small>${esc(person.percent_text)}</small></div></div>`).join('');
  return `<div class="bud-all"><h3>${esc(all.title)}</h3><p class="sub">${esc(all.sub)}</p>`
    + (all.old ? message('warn', all.old_text) : '')
    + (all.note === '' ? '' : message('warn', all.note))
    + (all.rows.length === 0 ? `<p class="mut bud-none">${esc(all.empty_text)}</p>` : `<div class="list">${rows}</div>`)
    + '</div>';
}

// ── Events and loading ────────────────────────────────────────────────────────

function _attachEvents() {
  const root = el('budRoot');
  root.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b === null) return;
    if (b.id === 'budRetry') _load();
    if (b.id === 'budSet') _set();
  });
  root.addEventListener('change', e => { if (e.target.id === 'budSub') state.budget.sub = e.target.value; });
  root.addEventListener('input', e => { if (e.target.id === 'budAmount') state.budget.amount = e.target.value; });
  root.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'budAmount') { e.preventDefault(); _set(); } });
}

// The server decides whether the amount is one and what an empty one means.
async function _set() {
  if (_sending || el('budSub') === null) return;
  const sub = el('budSub').value;
  _sending = true;
  const response = await LedgerAPI.setBudget(sub, state.budget.amount, state.budget.data.month);
  _sending = false;
  if (response.ok === true) {
    state.budget = { ...state.budget, sub, amount: '', error: '' };
    showMsg(response.data.message);
    document.dispatchEvent(new CustomEvent('lg:reload'));
    return;
  }
  // The answer was lost, so nobody knows whether the target was set: what is
  // typed stays, and the month is asked for again to show what is there.
  if (LOST_ANSWERS.includes(response.error)) {
    state.budget.error = response.message;
    document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } }));
    return;
  }
  state.budget.error = response.message;
  _repaint();
}

async function _load() {
  const ticket = ++_ticket;
  state.budget = { ...state.budget, status: 'loading', data: null, message: '' };
  _repaint();
  // A failed load of the lists is asked for again.
  if (state.options.status === 'failed') state.options.status = 'idle';
  const [response, options] = await Promise.all([LedgerAPI.viewBudget(state.month ?? ''), loadOptions()]);
  // The month was changed while this was on its way: the newer request draws the screen.
  if (ticket !== _ticket) return;
  const data = response.ok === true ? response.data : null;
  const problem = response.ok !== true ? response.message : !budgetReadable(data) ? UNREADABLE
    : options.status !== 'ok' ? options.message : !budgetGroupsReadable(options) ? UNREADABLE : '';
  state.budget = problem === ''
    ? { ...state.budget, status: 'ok', data, message: '' }
    : { ...state.budget, status: 'failed', data: null, message: problem };
  _repaint();
}

// The answer may arrive after the user has moved to another section.
function _repaint() {
  if (state.section === 'budget' && _mount !== null) draw('budget', renderBudget, _mount);
}
