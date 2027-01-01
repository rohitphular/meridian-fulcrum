import { menuShown, detailsShown, pressMenu, pressDetails, withDots } from '../core/row-menu.js';
import { state } from '../core/state.js';
import { draw } from '../core/paint.js';
import { LedgerAPI, LOST_ANSWERS } from '../core/api.js';
import { el, esc } from '../core/utils.js';
import { pageHead, statStrip, card, chip, message, emptyState, button, icon, facts, showMsg, badge, cardHead, progressBar, disclosure } from '../core/ui.js';
import { trailOf } from '../core/trail.js';
import { newRequestId } from './add.js';

// Answers that mean the goal on screen is out of date: the screen is loaded again.
const GONE = ['stale_write', 'goal_not_found', 'goal_closed'];
const UNREADABLE = 'The server sent an answer the app could not read. Try again.';

let _mount = null;
let _ticket = 0;
let _sending = false;

// Goals, exactly as view_goals sends them: how far along each one is, what is
// still needed, its state and the sentence about its pace are the server's,
// and so are the form's kinds, fields, accounts and limits. Nothing is added
// up, compared or projected here.
export function renderGoals(mount) {
  _mount = mount;
  _settle();
  mount.innerHTML = `<div id="goalRoot">${goalsPage(state.goals)}</div>`;
  _attachEvents();
  if (state.goals.status === 'idle') _load();
}

// ── Pure pieces (tested without a page) ───────────────────────────────────────

const _isKind = kind => kind !== null && typeof kind === 'object' && typeof kind.key === 'string' && typeof kind.label === 'string'
  && Array.isArray(kind.accounts) && kind.accounts.every(option => option !== null && typeof option === 'object')
  && Array.isArray(kind.fields) && kind.fields.every(field => field !== null && typeof field === 'object' && typeof field.key === 'string');
const _isGoal = goal => goal !== null && typeof goal === 'object' && typeof goal.id === 'string' && typeof goal.name === 'string'
  && Array.isArray(goal.facts) && goal.facts.every(fact => fact !== null && typeof fact === 'object')
  && goal.values !== null && typeof goal.values === 'object';

export function goalsReadable(data) {
  const form = data !== null && typeof data === 'object' ? data.form : null;
  return form !== null && typeof form === 'object' && typeof data.title === 'string' && typeof data.sub === 'string'
    && Array.isArray(data.goals) && data.goals.every(_isGoal)
    && Array.isArray(data.closed) && data.closed.every(row => row !== null && typeof row === 'object' && row.badge !== null && typeof row.badge === 'object')
    && data.confirm !== null && typeof data.confirm === 'object'
    && Array.isArray(form.kinds) && form.kinds.length > 0 && form.kinds.every(_isKind);
}

// What a new form starts with: the first kind the server lists, nothing typed.
export function newGoalDraft(form) {
  return { name: '', kind: form.kinds[0].key, account_id: '', target_amount: '', start_amount: '', target_on: '' };
}

// What the form holds for a goal being edited: its `values`, as the server sends them.
export function editGoalDraft(goal) {
  const v = goal.values;
  return { name: v.name, kind: v.kind, account_id: v.account_id, target_amount: v.target_amount, start_amount: v.start_amount, target_on: v.target_on };
}

// The kind the form stands on: the draft's when the server lists it, else the first.
export function chosenKind(form, draft) {
  return form.kinds.find(kind => kind.key === draft.kind) ?? form.kinds[0];
}

// What a save sends: the name, the kind, the account and the date, and the
// fields the server lists for that kind, as typed.
export function goalBody(draft, kind) {
  const body = { name: draft.name, kind: kind.key, account_id: draft.account_id, target_on: draft.target_on };
  for (const field of kind.fields) body[field.key] = draft[field.key] ?? '';
  return body;
}

export function goalsPage(g) {
  if (g.status === 'failed') {
    return pageHead('Goals') + card('', message('err', g.message) + button('Try again', { id: 'goalRetry', iconName: 'sync', variant: 'primary' }));
  }
  if (g.status !== 'ok') return pageHead('Goals') + card('', '<p class="mut" role="status">Loading your goals…</p>');
  const d = g.data;
  const forming = g.form !== null && g.form.draft !== null;
  // The form of a goal (0.55) is a place below Goals: its name is the title, the trail the way back.
  if (forming) {
    const title = g.form.id === null ? d.form.new_title : d.form.edit_title;
    const goal = g.form.id === null ? undefined : d.goals.find(one => one.id === g.form.id);
    return pageHead(title, '', '', trailOf('goals', [...(goal === undefined ? [] : [{ label: goal.name, go: 'goals:open:' + goal.id }]), { label: title }], d.title)) + _form(g, d);
  }
  // The title with New goal beside it (gone while the form is open), the
  // server's count of goals by state in one strip, then the goals.
  return pageHead(d.title, d.sub, forming ? '' : button(d.add_label, { id: 'goalAdd', iconName: 'plus', variant: 'primary' }))
    + statStrip(d.figures, { className: 'goal-strip' })
    + disclosure(d.how)
    + (forming ? _form(g, d) : '')
    + (d.goals.length === 0
      ? (forming ? '' : `<div class="card">${emptyState(d.icon, d.empty_text, button(d.add_label, { iconName: 'plus', data: { add: 'goal' } }))}</div>`)
      : `<div class="goals">${d.goals.map(goal => goalCard(goal, g, d)).join('')}</div>`)
    + _closed(d, g);
}

// One goal: its name and state, the bar with its figures as text beside it,
// and the server's sentence. Opened, it shows its facts and its actions.
export function goalCard(goal, g, d) {
  const open = detailsShown(g, goal.id), menu = menuShown(g, goal.id);
  const line = [goal.kind_label, goal.account_name, goal.date_text].filter(part => typeof part === 'string' && part !== '').join(' \u00b7 ');
  const figures = [goal.progress_text, goal.needed_text].filter(part => typeof part === 'string' && part !== '').join(' \u00b7 ');
  const acts = g.closing !== goal.id
    ? button(d.edit_label, { iconName: 'pencil', data: { act: 'edit', id: goal.id } }) + button(goal.close_label, { iconName: 'check', data: { act: 'close', id: goal.id } }) + _deleteButton(d, goal.id)
    : g.asking === 'delete' ? _deleteAsk(d, goal.id)
    : `<span class="acc-ask">${esc(d.confirm.text)}</span>${button(d.confirm.yes_label, { iconName: 'check', variant: 'primary', data: { act: 'close-yes', id: goal.id } })}${button(d.confirm.no_label, { iconName: 'x', data: { act: 'close-no', id: goal.id } })}`;
  return `<div class="card goal">`
    + withDots(`<div class="row tap" tabindex="0" role="button" aria-expanded="${open}" data-open="${esc(goal.id)}">${chip(goal.icon, goal.tone)}`
    + `<div class="body"><div class="t">${esc(goal.name)}</div><div class="m">${esc(line)}</div></div>`
    + `<div class="amt">${esc(goal.percent_text)}<small>${badge(goal.state_label, goal.tone)}</small></div><span class="more">${icon('more')}</span></div>`, goal.name, goal.id, menu)
    + `<div class="use">${progressBar({ percent: goal.percent, tone: goal.tone, label: `${goal.bar_label}: ${goal.percent_text}` })}<span class="m">${esc(figures)}</span></div>`
    + (goal.equivalent_text === '' ? '' : `<p class="facts mut">${esc(goal.equivalent_text)}</p>`)
    + `<p class="facts goal-says">${esc(goal.status_text)}</p>`
    + (open ? facts(goal.facts.map(fact => [fact.label, esc(fact.text)])) : '') + (menu ? `<div class="row-acts goal-acts">` + (g.error_id === goal.id && g.error !== '' ? message('err', g.error) : '') + `${acts}</div>` : '')
    + '</div>';
}

// Whether the server offers to delete a goal: its button and its question.
const _canDelete = d => typeof d.delete_label === 'string' && d.delete_label !== '' && d.delete_confirm !== null && typeof d.delete_confirm === 'object';

// Delete, as the server names it, and the question it asks first. The same
// two for an open goal and for a closed one.
function _deleteButton(d, id) {
  return _canDelete(d) ? button(d.delete_label, { iconName: 'trash', data: { act: 'delete', id } }) : '';
}

function _deleteAsk(d, id) {
  return `<span class="acc-ask">${esc(d.delete_confirm.text)}</span>${button(d.delete_confirm.yes_label, { iconName: 'trash', variant: 'danger', data: { act: 'delete-yes', id } })}${button(d.delete_confirm.no_label, { iconName: 'x', data: { act: 'delete-no', id } })}`;
}

// The goals that were closed: kept, and never changed again. One opens to the
// one thing that can still be done with it: deleting it.
function _closed(d, g) {
  if (d.closed.length === 0) return '';
  const offered = _canDelete(d);
  const rows = d.closed.map(row => {
    const open = offered && g.open === row.id, menu = offered && menuShown(g, row.id);
    const body = `${chip(row.icon)}<div class="body"><div class="t">${esc(row.name)}</div><div class="m">${esc(row.text)}</div></div>`
      + `<div class="amt">${badge(row.badge.label, row.badge.tone)}</div>${offered ? `<span class="more">${icon('more')}</span>` : ''}</div>`;
    // From a server that offers nothing for a closed goal, the plain list it always was.
    if (!offered) return `<div class="row" role="listitem">${body}`;
    return `<div class="row tap${open ? ' open' : ''}" tabindex="0" role="button" aria-expanded="${menu}" data-open="${esc(row.id)}">${body}`
      + (menu ? `<div class="row-acts goal-acts">${g.error_id === row.id && g.error !== '' ? message('err', g.error) : ''}`
        + `${g.closing === row.id && g.asking === 'delete' ? _deleteAsk(d, row.id) : _deleteButton(d, row.id)}</div>` : '');
  }).join('');
  return `<div class="card">${cardHead(d.closed_title, { meta: String(d.closed.length) })}<div class="list"${offered ? '' : ' role="list"'}>${rows}</div></div>`;
}

function _options(list, chosen) {
  return list.map(option => `<option value="${esc(option.id)}"${option.id === chosen ? ' selected' : ''}>${esc(option.label)}</option>`).join('');
}

function _form(g, d) {
  const f = g.form;
  const info = d.form;
  const draft = f.draft;
  const kind = chosenKind(info, draft);
  const none = kind.accounts.length === 0;
  const max = Number.isInteger(info.name_max) && info.name_max > 0 ? ` maxlength="${info.name_max}"` : '';
  return `<form class="card acc-form form-card" id="goalForm" novalidate autocomplete="off">`
    + (f.error === '' ? '' : message('err', f.error))
    + '<div class="form">'
    + `<div class="field"><label for="goalName">${esc(info.name_label)}</label><input id="goalName" data-field="name" autocapitalize="sentences"${max} value="${esc(draft.name)}"></div>`
    + `<div class="field"><label for="goalKind">${esc(info.kind_label)}</label><select id="goalKind" data-field="kind">`
    + info.kinds.map(option => `<option value="${esc(option.key)}"${option.key === kind.key ? ' selected' : ''}>${esc(option.label)}</option>`).join('')
    + `</select><span class="hint">${esc(kind.hint)}</span></div>`
    + (none
      ? `<div class="field wide">${message('warn', kind.no_accounts_text)}<div class="ctl">${button(info.accounts_label, { iconName: 'wallet', data: { go: 'accounts' } })}</div></div>`
      : `<div class="field"><label for="goalAccount">${esc(kind.account_label)}</label><select id="goalAccount" data-field="account_id">${_options(kind.accounts, draft.account_id)}</select></div>`)
    + kind.fields.map(field => `<div class="field"><label for="goal-${esc(field.key)}">${esc(field.label)}</label>`
      + `<input id="goal-${esc(field.key)}" data-field="${esc(field.key)}" inputmode="decimal" autocomplete="off" placeholder="0.00" value="${esc(draft[field.key] ?? '')}">`
      + `<span class="hint">${esc(field.hint)}</span></div>`).join('')
    + `<div class="field"><label for="goalDate">${esc(info.date_label)}</label><input id="goalDate" data-field="target_on" type="date" min="${esc(info.date_min)}" max="${esc(info.date_max)}" value="${esc(draft.target_on)}">`
    + `<span class="hint">${esc(info.date_hint)}</span></div>`
    + `<div class="field wide"><span class="hint">${esc(info.note)}</span><div class="ctl">`
    + `<button type="submit" class="primary" id="goalSave"${none ? ' disabled' : ''}>${icon('check')}${esc(f.id === null ? info.add_save_label : info.save_label)}</button>${button(info.cancel_label, { id: 'goalCancel', iconName: 'x' })}</div></div>`
    + '</div></form>';
}

// ── The form's state ──────────────────────────────────────────────────────────

const _goal = id => state.goals.data.goals.find(goal => goal.id === id);
// A goal by id, open or closed: either can be deleted.
const _anyGoal = id => _goal(id) ?? state.goals.data.closed.find(row => row.id === id);

// Before the screen is drawn: a new form gets its draft once the lists are
// there; a form, an open row or a question about a goal that is no longer in
// the list is put away.
function _settle() {
  const g = state.goals;
  if (g.status !== 'ok') return;
  if (g.closing !== null && _anyGoal(g.closing) === undefined) g.closing = null;
  const f = g.form;
  if (f === null) return;
  if (f.id !== null && _goal(f.id) === undefined) { g.form = null; return; }
  if (f.draft === null) f.draft = f.id === null ? newGoalDraft(g.data.form) : editGoalDraft(_goal(f.id));
}

// Copies what is in the fields into the draft, so a redraw (another kind, a
// refused save) never loses what was typed.
function _capture() {
  const f = state.goals.form;
  if (f === null || f.draft === null || el('goalForm') === null) return;
  el('goalForm').querySelectorAll('[data-field]').forEach(input => { f.draft[input.dataset.field] = input.value.trim(); });
}

function _openForm(id) {
  const g = state.goals;
  if (id !== null && _goal(id) === undefined) return;
  g.form = { id, draft: null, error: '', requestId: '', sent: null };
  g.closing = null;
  _repaint();
  if (el('goalForm') === null) return;
  el('goalForm').scrollIntoView({ block: 'start' });
  el('goalName').focus({ preventScroll: true });
}

function _toggle(id, menu = false) {
  const g = state.goals;
  if (menu || g.data.closed.some(row => row.id === id)) pressMenu(g, id); else pressDetails(g, id);
  g.closing = null;
  g.error = '';
  _repaint();
  // The list was redrawn: put the keyboard back on the row that was used.
  const used = [...el('goalRoot').querySelectorAll(menu ? 'button[data-menu]' : '.row.tap')].find(node => (node.dataset.open ?? node.dataset.menu) === id);
  if (used !== undefined) used.focus({ preventScroll: true });
}

// ── Saving ────────────────────────────────────────────────────────────────────

function _saved(text) {
  showMsg(text);
  document.dispatchEvent(new CustomEvent('lg:reload'));
}

export const GOAL_CORRECTION_TEXT = 'This was already saved the first time, before you changed it. Your changes are still here: press Save changes to apply them.';

// Pure: true when the server answered "already saved" for a new goal whose
// form has been changed since it was first sent.
export function goalCorrectionLost(form, data, sentNow) {
  return data !== null && typeof data === 'object' && data.already_saved === true && typeof data.id === 'string'
    && typeof form.sent === 'string' && form.sent !== sentNow;
}

function _refused(response) {
  // Changed or closed somewhere else: show what is there now.
  if (GONE.includes(response.error)) { showMsg(response.message, 'warn'); document.dispatchEvent(new CustomEvent('lg:reload')); return; }
  const f = state.goals.form;
  if (f === null) return;
  f.error = response.message;
  // The answer was lost, so nobody knows whether it was saved: the form stays
  // as it is and the list is asked for again. Saving again is safe: a new
  // goal carries its draft's id, and the server answers with the one it has.
  if (LOST_ANSWERS.includes(response.error)) { document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } })); return; }
  _repaint();
  if (el('goalForm') !== null) el('goalForm').scrollIntoView({ block: 'start' });
}

async function _save() {
  const g = state.goals;
  const f = g.form;
  if (_sending || f === null || f.draft === null) return;
  const body = goalBody(f.draft, chosenKind(g.data.form, f.draft));
  _sending = true;
  // A new goal's draft has an id of its own: saved twice (the first answer
  // was lost) it is still one goal. What it held the first time is kept, to
  // tell a plain second press from a correction.
  const sentNow = JSON.stringify(body);
  if (f.id === null && (typeof f.requestId !== 'string' || f.requestId === '')) { f.requestId = newRequestId(); f.sent = sentNow; }
  const response = f.id === null
    ? await LedgerAPI.createGoal({ ...body, request_id: f.requestId })
    : await LedgerAPI.updateGoal({ id: f.id, expected_updated_at: _goal(f.id).updated_at, ...body });
  _sending = false;
  if (response.ok === true && f.id === null && goalCorrectionLost(f, response.data, sentNow)) {
    // The first save went through after all: the form becomes an edit of that
    // goal, with the changes kept, once the list has it.
    f.id = response.data.id;
    f.requestId = '';
    f.sent = null;
    f.error = GOAL_CORRECTION_TEXT;
    document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } }));
    return;
  }
  if (response.ok === true) { _saved(response.data.message); return; }
  _refused(response);
}

async function _close(id) {
  const g = state.goals;
  const goal = _goal(id);
  if (_sending || goal === undefined) return;
  _sending = true;
  const response = await LedgerAPI.closeGoal(id, goal.updated_at);
  _sending = false;
  if (response.ok === true) { _saved(response.data.message); return; }
  if (GONE.includes(response.error) || LOST_ANSWERS.includes(response.error)) { showMsg(response.message, 'warn'); document.dispatchEvent(new CustomEvent('lg:reload')); return; }
  g.closing = null;
  g.error = response.message;
  g.error_id = id;
  _repaint();
}

// Deletes a goal, open or closed. The toast offers to take it back, under the
// server's word for it, for as long as it shows.
async function _delete(id) {
  const g = state.goals;
  const goal = _anyGoal(id);
  if (_sending || goal === undefined) return;
  _sending = true;
  const response = await LedgerAPI.deleteGoal(id, goal.updated_at);
  _sending = false;
  if (response.ok === true) {
    const undo = typeof response.data.undo_label === 'string' && response.data.undo_label !== '' ? { label: response.data.undo_label, run: () => _restore(id) } : null;
    showMsg(response.data.message, 'success', undo);
    document.dispatchEvent(new CustomEvent('lg:reload'));
    return;
  }
  if (GONE.includes(response.error) || LOST_ANSWERS.includes(response.error)) { showMsg(response.message, 'warn'); document.dispatchEvent(new CustomEvent('lg:reload')); return; }
  g.closing = null;
  g.error = response.message;
  g.error_id = id;
  _repaint();
}

// The toast's Undo: the goal is back as it was, or the server says why not.
async function _restore(id) {
  if (_sending) return;
  _sending = true;
  const response = await LedgerAPI.restoreGoal(id);
  _sending = false;
  if (response.ok === true) { _saved(response.data.message); return; }
  showMsg(response.message, 'warn');
}

// ── Events ────────────────────────────────────────────────────────────────────

function _attachEvents() {
  const root = el('goalRoot');

  root.addEventListener('click', e => {
    const g = state.goals;
    const b = e.target.closest('button');
    if (b !== null && b.id === 'goalRetry') { _load(); return; }
    if (g.status !== 'ok') return;
    _capture();
    if (b !== null) {
      if (b.dataset.go !== undefined) { document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: b.dataset.go } })); return; }
      if (b.id === 'goalAdd' || b.dataset.add !== undefined) { _openForm(null); return; }
      if (b.id === 'goalCancel') { g.form = null; _repaint(); return; }
      if (b.dataset.menu !== undefined) { _toggle(b.dataset.menu, true); return; }
      const { act, id } = b.dataset;
      if (act === 'edit') { _openForm(id); return; }
      // A question takes the keyboard, on the answer that changes nothing; that answer gives it back to the button that asked (0.50).
      const ask = ['close', 'delete'].find(word => act === word || act === word + '-no');
      if (ask !== undefined) {
        g.closing = act === ask ? id : null; g.asking = ask; g.error = ''; _repaint();
        [...el('goalRoot').querySelectorAll(`button[data-act="${act === ask ? ask + '-no' : ask}"]`)].find(node => node.dataset.id === id)?.focus({ preventScroll: true });
        return;
      }
      if (act === 'close-yes') _close(id);
      if (act === 'delete-yes') _delete(id);
      return;
    }
    if (e.target.closest('.row-acts') !== null) return;
    const row = e.target.closest('.row.tap');
    if (row !== null) _toggle(row.dataset.open);
  });

  root.addEventListener('submit', e => {
    e.preventDefault();
    const g = state.goals;
    if (g.status !== 'ok' || g.form === null || el('goalSave') === null || el('goalSave').disabled) return;
    _capture();
    _save();
  });

  // Another kind has other fields and other accounts.
  root.addEventListener('change', e => {
    const f = state.goals.form;
    if (f === null || e.target.closest('#goalForm') === null || e.target.dataset.field !== 'kind') return;
    _capture();
    f.draft.account_id = '';
    _repaint();
    if (el('goalKind') !== null) el('goalKind').focus({ preventScroll: true });
  });

  // Every keystroke is in the draft at once: whatever redraws the screen, or
  // locks the app, finds what was typed.
  root.addEventListener('input', e => {
    if (state.goals.form !== null && e.target.dataset.field !== undefined) _capture();
  });

  root.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (!e.target.classList.contains('row') || !e.target.classList.contains('tap')) return;
    e.preventDefault();
    _capture();
    _toggle(e.target.dataset.open);
  });
}

// ── Loading ───────────────────────────────────────────────────────────────────

async function _load() {
  const ticket = ++_ticket;
  state.goals = { ...state.goals, status: 'loading', data: null, message: '' };
  _repaint();
  const response = await LedgerAPI.viewGoals();
  if (ticket !== _ticket) return;
  const data = response.ok === true ? response.data : null;
  state.goals = goalsReadable(data)
    // A form that is open stays in hand: it is shown again when the list is.
    ? { ...state.goals, status: 'ok', data, message: '' }
    : { ...state.goals, status: 'failed', data: null, message: response.ok === true ? UNREADABLE : response.message };
  _repaint();
}

// The answer may arrive after the user has moved to another section.
function _repaint() {
  if (state.section === 'goals' && _mount !== null) draw('goals', renderGoals, _mount);
}
