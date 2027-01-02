import { state } from '../core/state.js';
import { draw, focusNext } from '../core/paint.js';
import { LedgerAPI, LOST_ANSWERS } from '../core/api.js';
import { loadOptions } from '../core/options.js';
import { el, esc } from '../core/utils.js';
import { importButton } from './import-table.js';
import { pageHead, toolbar, statStrip, badge, cardHead, progressBar, card, chip, message, emptyState, button, icon, showMsg, listColumns, recordHead, recordCells, meterCard, warning } from '../core/ui.js';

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
  if (state.budget.status === 'ok' && budgetGroupsReadable(state.options)) _prefill(state.budget, state.options.data.budget_form.groups);
  mount.innerHTML = `<div id="budRoot">${budgetPage(state.budget, state.options)}</div>`;
  _attachEvents();
  if (state.budget.status === 'idle') { _load(); return; }
  // The amount cannot take the keyboard in a form that is folded.
  if (state.budget.focus && state.budget.open !== true) { state.budget.open = true; renderBudget(mount); return; }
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

// The subcategory the set-target row stands on: the one chosen, else the first listed.
export function chosenSub(b, groups) {
  const values = groups.flatMap(group => group.options.map(option => option.value));
  return values.includes(b.sub) ? b.sub : values[0] ?? '';
}

// The target a subcategory has in the month on screen, as the amount field
// takes it (view_budget's `form.targets`); '' when it has none.
export function presentTarget(form, sub) {
  const targets = form !== null && typeof form === 'object' && form.targets !== null && typeof form.targets === 'object' ? form.targets : {};
  return typeof targets[sub] === 'string' ? targets[sub] : '';
}

// The notes of that target (0.62), '' when it has none.
export const presentNotes = (form, sub) => presentTarget({ targets: form?.notes }, sub);

// The two fields show the present target of the subcategory chosen and its
// notes, so a change starts from what is there and an empty amount plainly
// means remove. Never over something typed: only while a field is empty or
// still holds what it was filled with (`b.filled`, `b.notesFilled`).
function _prefill(b, groups) {
  const sub = chosenSub(b, groups);
  if (b.amount === '' || b.amount === b.filled) { b.amount = presentTarget(b.data.form, sub); b.filled = b.amount; }
  if (b.notes === '' || b.notes === b.notesFilled) { b.notes = presentNotes(b.data.form, sub); b.notesFilled = b.notes; }
}

export function budgetPage(b, options) {
  if (b.status === 'failed') {
    return pageHead('Budget') + card('', message('err', b.message) + button('Try again', { id: 'budRetry', iconName: 'sync', variant: 'primary' }));
  }
  if (b.status !== 'ok' || !budgetGroupsReadable(options)) return pageHead('Budget') + card('', '<p class="mut" role="status">Loading the budget…</p>');
  const d = b.data;
  // Copy and Import end the title's row, as Import does on every screen (0.62): the toolbar is the form. Its hint is in the disclosure, and read out with the amount.
  return pageHead(d.title, d.sub, _openButton(d, b) + _copyButton(d.copy_action) + importButton(d.import_action), [], { how: d.how })
    + (d.note === '' ? '' : warning(d.note, d.note_link))
    + (b.error === '' ? '' : message('err', b.error))
    + _form(d, options.data.budget_form.groups, b)
    + `<p class="vh" id="budHint">${esc(d.form.hint)}</p>`
    + budgetStrip(d)
    + extraCard(d.extra ?? null, b)
    + `<div class="two bud-two"><div class="card">${_list(d, b)}</div><div class="bud-side">${meterCard(d.split)}${meterCard(d.progress, 'wide-only')}${_people(d.beneficiaries)}</div></div>`;
}

// The screen's figures (0.46): the one strip every screen has. Planned surplus
// leads, in the ink of money (red only when the plan does not cover itself);
// how it was reached is behind the disclosure under the strip. A server that
// sends no figures (an older one) has its planned surplus drawn alone.
export function budgetStrip(d) {
  if (Array.isArray(d.figures)) return statStrip(d.figures, { className: 'bud-figures' });
  const planned = d.planned;
  if (planned === null || typeof planned !== 'object' || planned.show !== true) return '';
  return statStrip([{ label: planned.title, text: planned.has_figure ? planned.text : '', tone: planned.tone }], { className: 'bud-figures' });
}

// What goes to the debts each month on top of their repayments (1.5), a line of its own: it is no target. Pressed, its amount is a field.
export function extraCard(extra, b) {
  if (extra === null || typeof extra !== 'object' || typeof extra.title !== 'string') return '';
  const open = b.extraOpen === true, wrong = (b.extraError ?? '') !== '', dayWrong = wrong && b.extraDayWrong === true;
  const marked = on => `aria-describedby="budExtraHint${on ? ' budExtraWrong" aria-invalid="true' : ''}"`;
  return `<section class="card bud-extra" id="budExtraCard" aria-label="${esc(extra.title)}"><div class="row">${chip(extra.icon)}<div class="body"><div class="t">${esc(extra.title)}</div><div class="m">${esc(extra.line)}</div></div>`
    + `<div class="amt">${esc(extra.text)}</div>${open ? '' : button(extra.edit, { id: 'budExtraEdit', iconName: 'pencil' })}</div>`
    + (!open ? '' : `<form id="budExtraForm" class="plan-f" novalidate><div class="field"><label for="budExtra">${esc(extra.label)}</label>`
      + `<input id="budExtra" inputmode="decimal" autocomplete="off" enterkeyhint="done" placeholder="0.00" value="${esc(b.extraDraft ?? extra.value)}" ${marked(wrong && !dayWrong)}></div>`
      + ((extra.day_label ?? '') === '' ? '' : `<div class="field"><label for="budExtraDay">${esc(extra.day_label)}</label><input id="budExtraDay" inputmode="numeric" autocomplete="off" enterkeyhint="done" value="${esc(b.extraDay ?? extra.day)}" ${marked(dayWrong)}></div>`)
      + button(extra.button, { id: 'budExtraSave', iconName: 'check', variant: 'primary' }) + button(extra.cancel, { id: 'budExtraCancel', iconName: 'x' }) + '</form>'
      + `<p class="hint" id="budExtraHint">${esc(extra.hint)}</p>${wrong ? `<div id="budExtraWrong">${message('err', b.extraError)}</div>` : ''}`)
    + '</section>';
}

// (The small card of measures beside the list is `meterCard`, shared with Accounts since 0.48: _shared/components.js.)
export { meterCard };

// Choose a subcategory, type an amount and, if there is something to say, its notes, then Set target. What was
// chosen and typed is drawn back in, so a refusal keeps it.
function _form(d, groups, b) {
  const form = d.form;
  const choices = groups.map(group => `<optgroup label="${esc(group.label)}">${group.options.map(option =>
    `<option value="${esc(option.value)}"${option.value === b.sub ? ' selected' : ''}>${esc(option.label)}</option>`).join('')}</optgroup>`).join('');
  // The screen's toolbar (0.41): the row is as wide as the page, the
  // subcategory and the notes take the spare width; the hint is read out with the amount.
  return toolbar(`<select id="budSub" aria-label="${esc(form.subcategory_label)}">${choices}</select>`
    + `<input id="budAmount" inputmode="decimal" autocomplete="off" aria-label="${esc(form.amount_label)}" aria-describedby="budHint" enterkeyhint="done" placeholder="${esc(form.amount_label)}" value="${esc(b.amount)}">`
    + (typeof form.notes_label !== 'string' ? '' : `<input id="budNotes" autocomplete="off" aria-label="${esc(form.notes_label)}" enterkeyhint="done" maxlength="${esc(form.notes_max)}" placeholder="${esc(form.notes_label)}" value="${esc(b.notes ?? '')}">`)
    + button(form.button, { id: 'budSet', iconName: 'check', variant: 'primary' }), '', { className: 'bud-set' + (_open(d, b) ? ' open' : '') });
}

// On a phone the form is folded under a button beside the title (0.71); it is open while the month has no target. A wider screen always shows it.
const _open = (d, b) => b.open ?? Object.keys(d.form.targets ?? {}).length === 0;
const _openButton = (d, b) => `<button type="button" class="primary phone-only" id="budOpen" aria-expanded="${_open(d, b)}">${icon('plus')}${esc(d.form.button)}</button>`;

// Fill the month from the one before it, as the server words it (0.60); nothing
// when a server that has no such change sends none.
function _copyButton(action) {
  if (action === null || typeof action !== 'object' || typeof action.label !== 'string' || typeof action.icon !== 'string') return '';
  return button(action.label, { id: 'budCopy', iconName: action.icon });
}

// Each category on its own line; pressed, its subcategories are indented under
// it (0.99): one table of records (0.46), in the server's columns on a wide window.
export const groupOpen = (b, d, group) => b.groups?.[group.key] ?? (d.fold ?? null) === null;

function _list(d, b) {
  if (d.groups.length === 0) return emptyState(d.empty_icon, d.empty_text);
  const columns = listColumns(d);
  const head = recordHead(d);
  const all = d.groups.every(group => groupOpen(b, d, group)), fold = d.fold ?? null;
  return (fold === null ? '' : cardHead(fold.title, { actionHtml: `<button type="button" class="link" id="budAll" aria-pressed="${all}">${esc(all ? fold.close : fold.open)}</button>` }))
    + `<div class="list bud-list${head === '' ? '' : ' rt rt-budget'}">${head}${d.groups.map(group => {
      const open = groupOpen(b, d, group);
      return _line(group, columns, open) + (open ? group.rows.map(row => _line(row, columns, null)).join('') : '');
    }).join('')}</div>`;
}

// One line: its name (and badge), what is left of it on a phone, its cells
// for a wide window, and its bar. `open` is null on a subcategory. With a target the bar is how much of it is
// spent, with the pace line across it, red only when over; without one it is
// the line's share of the month's spending.
function _line(line, columns, open) {
  const sub = open === null, alert = line.alert ?? null, short = line.short ?? line.line;
  return `<div class="row compact bud${sub ? ' bud-sub"' : ` tap" role="button" tabindex="0" aria-expanded="${open}" data-group="${esc(line.key)}"`}><div class="body"><div class="t">${sub ? '' : icon(line.icon)}${esc(line.name)}${line.badge === '' ? '' : ' ' + badge(line.badge)}${alert === null || open ? '' : ' ' + badge(alert.label, alert.tone)}</div>`
    + `${sub || open ? `<div class="m">${esc(short)}</div>` : ''}${sub || open ? recordCells(line, columns) : recordCells({ cells: { ...line.cells, detail: '' } }, columns)}</div>`
    + `<div class="bud-end${line.over === true ? ' neg' : ''}">${esc(line.end_text ?? '')}</div>${sub ? '' : '<i class="chev"></i>'}<div class="amt">${progressBar(line.bar)}</div></div>`;
}

// Who the month's spending was for, largest first, then the two totals; under
// them the same people over all time, once a report has been written.
function _people(people) {
  const rows = people.rows.map(person => `<div class="row">${chip(person.icon)}`
    + `<div class="body"><div class="t">${esc(person.name)}</div><div class="m">${esc(person.relationship_text)}</div></div>`
    + `<div class="amt">${esc(person.text)}<small>${esc(person.percent_text)}</small></div></div>`).join('');
  return `<div class="card bud-people">${cardHead(people.title)}`
    + (people.rows.length === 0 ? `<p class="mut bud-none">${esc(people.empty_text)}</p>` : `<div class="list">${rows}</div>`)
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
  return `<div class="bud-all">${cardHead(all.title, { level: 3 })}<p class="hint bud-all-sub">${esc(all.sub)}</p>`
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
    if (b === null) { _press(e.target.closest('.row.tap')); return; }
    if (b.id === 'budRetry') _load();
    if (b.id === 'budAll') {
      const s = state.budget, open = b.getAttribute('aria-pressed') !== 'true';
      s.groups = Object.fromEntries(s.data.groups.map(group => [group.key, open]));
      _repaint();
      el('budAll').focus({ preventScroll: true });
    }
    if (b.id === 'budSet') _set();
    if (b.id === 'budOpen') { state.budget.open = !_open(state.budget.data, state.budget); _repaint(); el(state.budget.open ? 'budAmount' : 'budOpen').focus({ preventScroll: true }); }
    if (b.id === 'budCopy') _copy();
    if (b.id === 'budExtraEdit' || b.id === 'budExtraCancel') {
      const open = b.id === 'budExtraEdit';
      Object.assign(state.budget, { extraOpen: open, extraDraft: null, extraDay: null, extraError: '' });
      _repaint();
      el(open ? 'budExtra' : 'budExtraEdit').focus({ preventScroll: true });
    }
    if (b.id === 'budExtraSave') el('budExtraForm').requestSubmit();
    if (b.dataset.go !== undefined) document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: b.dataset.go } }));
  });
  root.addEventListener('submit', e => { if (e.target.id === 'budExtraForm') { e.preventDefault(); _saveExtra(); } });
  // Another subcategory: the fields show the target that one has now (_prefill).
  root.addEventListener('change', e => {
    if (e.target.id !== 'budSub') return;
    const b = state.budget;
    b.sub = e.target.value;
    _prefill(b, state.options.data.budget_form.groups);
    if (el('budAmount') !== null) el('budAmount').value = b.amount;
    if (el('budNotes') !== null) el('budNotes').value = b.notes;
  });
  root.addEventListener('input', e => { if (e.target.id === 'budAmount') state.budget.amount = e.target.value; if (e.target.id === 'budNotes') state.budget.notes = e.target.value; });
  root.addEventListener('input', e => { if (e.target.id === 'budExtra') state.budget.extraDraft = e.target.value; else if (e.target.id === 'budExtraDay') state.budget.extraDay = e.target.value; });
  root.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset?.group !== undefined) { e.preventDefault(); _press(e.target); } });
  root.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.target.id === 'budAmount' || e.target.id === 'budNotes')) { e.preventDefault(); _set(); } });
  // A form of two fields and no submit button is not sent by Enter on its own.
  root.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.target.id === 'budExtra' || e.target.id === 'budExtraDay')) { e.preventDefault(); _saveExtra(); } });
}

// A category was pressed: its subcategories are shown, or put away.
function _press(row) {
  if (row === null || row.dataset.group === undefined) return;
  const s = state.budget, key = row.dataset.group;
  s.groups = { ...s.groups, [key]: row.getAttribute('aria-expanded') !== 'true' };
  _repaint();
  [...el('budRoot').querySelectorAll('.bud.tap')].find(node => node.dataset.group === key)?.focus({ preventScroll: true });
}

// The server decides whether the amount is one and what an empty one means.
async function _set() {
  if (_sending || el('budSub') === null) return;
  const sub = el('budSub').value;
  _sending = true;
  const response = await LedgerAPI.setBudget(sub, state.budget.amount, state.budget.data.month, el('budNotes') === null ? undefined : state.budget.notes);
  _sending = false;
  if (response.ok === true) {
    state.budget = { ...state.budget, sub, amount: '', filled: '', notes: '', notesFilled: '', error: '', show: sub };
    showMsg(response.data.message);
    // The keyboard stays in the form, ready for the next target (0.43).
    focusNext('#budAmount');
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

// The extra for debts: the server keeps it with the debt plan.
async function _saveExtra() {
  if (_sending) return;
  _sending = true;
  const response = await LedgerAPI.saveDebtPlan({ change: 'extra', value: el('budExtra').value, day: el('budExtraDay')?.value });
  _sending = false;
  if (response.ok === true) {
    Object.assign(state.budget, { extraOpen: false, extraDraft: null, extraDay: null, extraError: '' });
    showMsg(response.data.message);
    focusNext('#budExtraEdit');
    document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } }));
    return;
  }
  Object.assign(state.budget, { extraError: response.message, extraDayWrong: response.error === 'plan_day_invalid' });
  focusNext(state.budget.extraDayWrong ? '#budExtraDay' : '#budExtra');
  if (LOST_ANSWERS.includes(response.error)) document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } }));
  else _repaint();
}

// The server says which targets the month was missing and gives it those.
async function _copy() {
  if (_sending) return;
  _sending = true;
  const response = await LedgerAPI.copyBudget(state.budget.data.month);
  _sending = false;
  if (response.ok === true) {
    state.budget.error = '';
    showMsg(response.data.message);
    focusNext('#budCopy');
    document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } }));
    return;
  }
  state.budget.error = response.message;
  if (LOST_ANSWERS.includes(response.error)) document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } }));
  else _repaint();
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
  // The category of the target just set is open, with the new target in it.
  const set = problem === '' && state.budget.show ? data.groups.find(group => group.rows.some(row => row.key === state.budget.show)) : undefined;
  if (set !== undefined) Object.assign(state.budget, { show: null, groups: { ...state.budget.groups, [set.key]: true } });
  _repaint();
}

// The answer may arrive after the user has moved to another section.
function _repaint() {
  if (state.section === 'budget' && _mount !== null) draw('budget', renderBudget, _mount);
}
