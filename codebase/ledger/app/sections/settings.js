import { state } from '../core/state.js';
import { draw, tieHints } from '../core/paint.js';
import { LedgerAPI, LOST_ANSWERS } from '../core/api.js';
import { el, esc, runMode, maxLength } from '../core/utils.js';
import { newRequestId } from './add.js';
import { readSession, lockNow } from '../core/auth.js';
import { pageHead, card, chip, message, emptyState, button, facts, icon, showMsg, hideMsg } from '../core/ui.js';
import { loadSettings } from '../core/header.js';

let _mount = null;
let _benSending = false;
// A setting or a rates action is on its way: nothing else is sent until it is answered.
let _sending = false;
let _syncPoll = null;
let _following = false;   // a run is being followed through the job's status
const SYNC_POLL_MS = 1000;
// The job has not answered this many times in a row: it is taken to have stopped.
const SYNC_SILENT_LIMIT = 10;

export function renderSettings(mount) {
  _mount = mount;
  mount.innerHTML = pageHead('Settings') + `<div class="narrow" id="setRoot">${_connectionCard()}<div id="syncCard">${syncCard(state.settings, state.sync, runMode())}</div>${_ratesCard()}<div id="benCard">${beneficiariesCard(state.beneficiaries)}</div>${problemsCard(state.settings)}</div>`;
  _attachEvents();
  _attachBeneficiaryEvents(el('setRoot'));
  if (state.connection.status === 'idle') _checkConnection();
  if (state.settings.status === 'idle' || state.settings.status === 'loading') loadSettings().then(_repaint);
  if (state.beneficiaries.status === 'idle') _loadBeneficiaries();
  if (runMode() === 'local' && state.sync.status === 'idle') _loadSync();
}

function _connectionCard() {
  const c = state.connection;
  if (c.status === 'ok') {
    const rows = [
      ['Backend', `<span class="pos">${icon('check')} Connected</span>`],
      ['Environment', esc(c.data.environment)],
      ['Version', esc(c.data.version)],
      ['Session', esc(_sessionText())],
      ['Authenticator code', c.data.totp_enabled === true ? 'Required at sign-in' : '<span class="neg">Not enforced on the server</span>'],
    ];
    return card('Connection', facts(rows) + `<div class="ctl" style="margin-top:12px">${button('Lock now', { id: 'lockNow', iconName: 'lock' })}</div>`);
  }
  if (c.status === 'failed') {
    return card('Connection', message('err', c.message) + button('Try again', { id: 'connectionRetry', iconName: 'sync', variant: 'primary' }));
  }
  return card('Connection', '<p class="mut" role="status">Checking the connection…</p>');
}

// Display only: how long the session on this device has left.
function _sessionText() {
  const session = readSession();
  if (session === null) return 'Locked';
  const minutes = Math.max(0, Math.floor((Date.parse(session.expires_at) - Date.now()) / 60000));
  const hours = Math.floor(minutes / 60);
  return `Unlocked · ends in ${hours > 0 ? `${hours} h ` : ''}${minutes % 60} min`;
}

// ── Currency and rates ────────────────────────────────────────────────────────

function _ratesCard() {
  const s = state.settings;
  if (s.status === 'failed') return card('Currency and rates', message('err', s.message) + button('Try again', { id: 'settingsRetry', iconName: 'sync', variant: 'primary' }));
  if (s.status !== 'ok') return card('Currency and rates', '<p class="mut" role="status">Loading settings…</p>');
  const r = s.data.rates;
  const rows = s.data.settings.map(row => [row.label, s.editing === row.key ? _editor(row) : _shown(row)]);
  rows.push(['Rates as of', `<span${r.stale === true ? ' class="neg"' : ''}>${esc(r.as_of_text)}</span>${r.source === '' ? '' : ` <span class="badge">${esc(r.source)}</span>`}`
    + (r.stale === true ? `<br><span class="mut">${esc(r.stale_text)}</span>` : '')]);
  const actions = (r.has_today === true ? '' : button('Fetch today\u2019s rates', { id: 'ratesFetch', iconName: 'sync' }))
    + (s.data.daily_fetch === true ? '' : button('Turn on the daily fetch', { id: 'ratesDaily', iconName: 'repeat' }));
  const table = r.rows.length === 0
    ? `<p class="mut">${esc(r.empty_text)}</p>`
    : `<div class="scroll"><table><thead><tr><th>Currency</th><th class="n">Per gram of gold</th><th class="n">${esc(r.base_label)}</th></tr></thead><tbody>${r.rows.map(row => `<tr><td>${esc(row.currency_code)}</td><td class="n">${esc(row.per_gram_text)}</td><td class="n">${esc(row.per_base_text)}</td></tr>`).join('')}</tbody></table></div>`;
  return card('Currency and rates', facts(rows)
    + (actions === '' ? '' : `<div class="ctl" style="margin-top:12px">${actions}</div>`)
    + `<h3 style="margin-top:18px">Latest rates</h3>${table}<p class="hint">Rates are stored against one gram of gold; any pair is one division. Source: ${esc(r.source_name)}.</p>`);
}

// ── App problems ──────────────────────────────────────────────────────────────

export function problemsReadable(p) {
  return p !== null && typeof p === 'object' && ['title', 'hint', 'list_label', 'empty_text', 'count_text'].every(key => typeof p[key] === 'string') && Number.isInteger(p.count)
    && Array.isArray(p.rows) && p.rows.every(row => row !== null && typeof row === 'object' && typeof row.message === 'string' && typeof row.meta_text === 'string')
    && (p.clear === null || (typeof p.clear === 'object' && ['label', 'ask', 'yes_label', 'no_label'].every(key => typeof p.clear[key] === 'string')));
}

// What went wrong in the app lately, as the server lists it (0.35): how many
// in the last days, the latest few, and Clear. Every word is the server's; an
// answer without the card (an older server) draws nothing.
export function problemsCard(s) {
  if (s.status !== 'ok' || !problemsReadable(s.data.problems)) return '';
  const p = s.data.problems;
  const rows = p.rows.map(row => `<li class="row"><div class="body"><div class="t">${esc(row.message)}</div><div class="m">${esc(row.meta_text)}</div></div></li>`).join('');
  const clear = p.clear === null ? ''
    : s.clearing === true
      ? `<div class="row-acts prob-acts"><span class="tx-ask" id="probAsk">${esc(p.clear.ask)}</span>${button(p.clear.yes_label, { id: 'probYes', iconName: 'trash', variant: 'danger' })}${button(p.clear.no_label, { id: 'probNo', iconName: 'x' })}</div>`
      : `<div class="row-acts prob-acts">${button(p.clear.label, { id: 'probClear', iconName: 'trash' })}</div>`;
  return `<div class="card prob" id="probCard"><h2>${esc(p.title)}</h2><p class="hint prob-sub">${esc(p.hint)}</p>`
    + `<p class="prob-count">${esc(p.rows.length === 0 ? p.empty_text : p.count_text)}</p>`
    + (rows === '' ? '' : `<ul class="list prob-list" aria-label="${esc(p.list_label)}">${rows}</ul>`)
    + clear + '</div>';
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

function _shown(row) {
  return `${esc(row.text)}${row.input === '' ? '' : ` <button type="button" class="link" data-edit="${esc(row.key)}" aria-label="Change ${esc(row.label)}">${icon('pencil')}Change</button>`}`;
}

// The field for one setting; its choices come from the server.
function _editor(row) {
  // What has been typed or chosen so far (kept through a redraw), else the stored value.
  const value = typeof state.settings.draft === 'string' ? state.settings.draft : row.value;
  const hinted = typeof row.hint === 'string' && row.hint !== '';
  const tied = hinted ? ' aria-describedby="setHint"' : '';
  const field = row.input === 'choice'
    ? `<select id="setValue" aria-label="${esc(row.label)}"${tied}>${row.options.map(o => `<option value="${esc(o.value)}"${o.value === value ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`
    : `<input id="setValue" inputmode="decimal" autocomplete="off" aria-label="${esc(row.label)}"${tied} enterkeyhint="done" value="${esc(value)}">`;
  return `<div class="ctl">${field}${button('Save', { id: 'setSave', iconName: 'check', variant: 'primary', data: { key: row.key } })}${button('Cancel', { id: 'setCancel', iconName: 'x' })}</div>`
    + (hinted ? `<p class="hint" id="setHint">${esc(row.hint)}</p>` : '');
}

async function _save(key) {
  if (_sending || el('setValue') === null) return;
  _sending = true;
  const response = await LedgerAPI.updateSetting(key, el('setValue').value);
  _sending = false;
  if (response.ok !== true) { showMsg(response.message, 'warn'); return; }
  showMsg('Saved.');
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
  const retry = el('connectionRetry');
  if (retry !== null) retry.addEventListener('click', _checkConnection);
  const lock = el('lockNow');
  if (lock !== null) lock.addEventListener('click', lockNow);
  // One listener for the rates card: it is redrawn on every change.
  el('setRoot').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b === null) return;
    if (b.dataset.edit !== undefined) { state.settings.editing = b.dataset.edit; state.settings.draft = null; _repaint(); el('setValue').focus(); return; }
    if (b.id === 'setCancel') { state.settings.editing = null; state.settings.draft = null; _repaint(); return; }
    if (b.id === 'setSave') { _save(b.dataset.key); return; }
    if (b.id === 'settingsRetry') { state.settings.status = 'idle'; _repaint(); return; }
    if (b.id === 'ratesFetch') { _run(LedgerAPI.fetchRatesToday, data => (data.added > 0 ? 'Today\u2019s rates are in.' : 'Today\u2019s rates were already there.')); return; }
    if (b.id === 'ratesDaily') { _run(LedgerAPI.installTriggers, () => 'The daily fetch is on.'); return; }
    if (b.id === 'syncRetry') { _loadSync(); return; }
    // App problems: Clear asks first; the answer goes back to the button that asked.
    if (b.id === 'probClear') { state.settings.clearing = true; _repaint(); el('probNo')?.focus({ preventScroll: true }); return; }
    if (b.id === 'probNo') { state.settings.clearing = false; _repaint(); el('probClear')?.focus({ preventScroll: true }); return; }
    if (b.id === 'probYes') { _clearProblems(); return; }
    if (b.id === 'syncNow') _syncNow();
  });
  // What is typed in the setting's field is kept as it is typed; Enter saves
  // it (Escape closes it: see nav.js).
  const typed = e => { if (e.target.id === 'setValue') state.settings.draft = e.target.value; };
  el('setRoot').addEventListener('input', typed);
  el('setRoot').addEventListener('change', typed);
  el('setRoot').addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.id === 'setValue' && e.target.tagName === 'INPUT' && state.settings.editing !== null) { e.preventDefault(); _save(state.settings.editing); }
  });
}

// ── Sync ──────────────────────────────────────────────────────────────────────

// How a step's status is drawn. The statuses, names and sentences are the
// local job's; an unknown status is drawn muted.
const STEP_TONES = { done: { tone: 'pos', icon: 'check' }, failed: { tone: 'neg', icon: 'alert' }, running: { tone: 'mut', icon: 'sync' } };

export function syncReadable(card) {
  const mode = m => m !== null && typeof m === 'object' && typeof m.label === 'string' && typeof m.icon === 'string' && typeof m.text === 'string';
  return card !== null && typeof card === 'object' && card.modes !== null && typeof card.modes === 'object'
    && mode(card.modes.phone) && mode(card.modes.local) && Array.isArray(card.rows);
}

export function localStatusReadable(data) {
  return data !== null && typeof data === 'object' && Array.isArray(data.rows)
    && data.sync !== null && typeof data.sync === 'object' && Array.isArray(data.sync.steps);
}

function _syncSteps(steps) {
  if (steps.length === 0) return '';
  return `<div class="scroll sync-steps"><table class="kvt"><tbody>${steps.map(step => {
    const look = STEP_TONES[step.status] ?? { tone: 'mut', icon: '' };
    return `<tr data-step="${esc(step.status)}"><td>${esc(step.name)}</td><td><div class="sync-res ${look.tone}">${look.icon === '' ? '' : icon(look.icon)}<span>${esc(step.text)}</span></div></td></tr>`;
  }).join('')}</tbody></table></div>`;
}

// A figure of the card. A row may carry a tone (the balance check: pos when
// the sheet and Postgres agree, neg when they do not).
function _syncRow(row) {
  const tone = row.tone === 'pos' || row.tone === 'neg' ? row.tone : '';
  return [row.label, tone === '' ? esc(row.text) : `<span class="sync-res ${tone}">${icon(tone === 'pos' ? 'check' : 'alert')}<span>${esc(row.text)}</span></span>`];
}

// Where the app is running, what the sheet and Postgres hold, and Sync now.
// `s` is state.settings (the server's words and the sheet's figure), `y` is
// state.sync (the local job's figures and steps), `mode` is phone or local.
// On a phone there is no local job: the sheet's figure and one sentence.
export function syncCard(s, y, mode) {
  if (s.status !== 'ok' || !syncReadable(s.data.sync)) return '';
  const c = s.data.sync;
  const m = c.modes[mode];
  const local = mode === 'local';
  const rows = [[c.mode_label, `<span class="sync-mode">${icon(m.icon)}${esc(m.label)}</span>`]]
    .concat(c.rows.map(_syncRow))
    .concat(local && y.status === 'ok' ? y.data.rows.map(_syncRow) : []);
  // What the next sync will do to the window, when it will move it.
  const due = typeof c.due_text === 'string' && c.due_text !== '' ? `<p class="hint sync-due">${esc(c.due_text)}</p>` : '';
  let foot = '';
  if (!local) foot = `<p class="mut sync-note">${esc(m.note)}</p>`;
  else if (y.status === 'unavailable') foot = message('warn', c.unavailable_text) + button(c.retry, { id: 'syncRetry', iconName: 'sync' });
  else if (y.status === 'failed') foot = message('err', y.message) + button(c.retry, { id: 'syncRetry', iconName: 'sync' });
  else if (y.status !== 'ok') foot = `<p class="mut sync-note" role="status">${esc(c.checking_text)}</p>`;
  else foot = `<div class="ctl sync-go"><button type="button" class="primary" id="syncNow"${y.running ? ' disabled' : ''}>${icon('sync')}${esc(y.running ? c.running_text : c.button)}</button></div>`;
  return card(c.title, `<p class="hint sync-sub">${esc(m.text)}</p>` + facts(rows) + due + foot + (local ? _syncSteps(y.steps) : ''));
}

function _syncPaint() {
  if (state.section === 'settings' && el('syncCard') !== null) el('syncCard').innerHTML = syncCard(state.settings, state.sync, runMode());
}

// Asks the local job for its figures. No answer at all means it is not
// running; an answer that is a refusal (Postgres or the sheet could not be
// reached) is shown as the job worded it.
async function _loadSync() {
  state.sync = { ...state.sync, status: 'checking', data: null, message: '' };
  _syncPaint();
  const response = await LedgerAPI.localStatus();
  const now = state.sync;
  if (response.ok === true && localStatusReadable(response.data)) {
    // A run in hand (started here, or still going after a reload) keeps its own steps.
    const steps = now.running || response.data.sync.steps.length === 0 ? now.steps : response.data.sync.steps;
    state.sync = { ...now, status: 'ok', data: response.data, message: '', steps };
    // The job is in the middle of a run this page did not start (the page was
    // reloaded, or its request was lost): follow it to its end.
    if (response.data.sync.running === true && !now.running) { _syncPaint(); _syncFollow(); return; }
  } else if (response.ok === false && response.error !== 'connection_error' && response.error !== 'request_timeout' && response.error !== 'offline') {
    state.sync = { ...now, status: 'failed', data: null, message: response.message };
  } else {
    state.sync = { ...now, status: 'unavailable', data: null, message: '' };
  }
  _syncPaint();
}

// What a finished run is, from its steps: `passed` when every step is done.
export function syncOutcome(run) {
  const steps = Array.isArray(run?.steps) ? run.steps : [];
  return {
    steps,
    passed: steps.length > 0 && steps.every(step => step.status === 'done'),
    message: typeof run?.message === 'string' && run.message !== '' ? run.message : 'The sync has stopped. Its steps are below.',
  };
}

// Whether the job has started a run since `before` (its count of runs when it
// last answered). Unknown counts say nothing.
export function syncRanSince(before, now) {
  return Number.isInteger(before) && Number.isInteger(now) && now > before;
}

// A request to the local job that got no answer: the connection dropped or
// the wait ran out. The run itself may well be going on.
export function syncAnswerLost(response) {
  return response.ok === false && ['connection_error', 'request_timeout', 'offline', 'invalid_response', 'sync_running'].includes(response.error);
}

// The end of a run, however its result arrived. A sync changes the sheet too
// (missing rates, a new cut-off, older months removed, new reports):
// everything is asked for again, which also clears the header's note about
// old rates. The steps of this run stay on the card.
function _syncEnd(outcome) {
  clearInterval(_syncPoll);
  _syncPoll = null;
  state.sync = { ...state.sync, running: false, steps: outcome.steps };
  showMsg(outcome.message, outcome.passed ? 'success' : 'warn');
  // The sync ended while another screen is in front: what is open and half
  // typed there stays, and the fresh figures arrive around it.
  if (state.section !== 'settings') { document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } })); return; }
  document.dispatchEvent(new CustomEvent('lg:reload'));
}

// Follows a run through the job's status until it stops, then shows its real
// result. Used when the answer to Sync now was lost while the job went on,
// and when the page is opened in the middle of a run. The job is asked for as
// long as it says it is running; it is given up on only after it has not
// answered at all several times in a row.
async function _syncFollow() {
  if (_following) return;
  _following = true;
  state.sync = { ...state.sync, running: true };
  _syncPaint();
  let silent = 0;
  try {
    for (;;) {
      await new Promise(resolve => setTimeout(resolve, SYNC_POLL_MS));
      const progress = await LedgerAPI.localStatus();
      if (progress.ok === true && localStatusReadable(progress.data)) {
        silent = 0;
        if (progress.data.sync.running === true) {
          state.sync = { ...state.sync, steps: progress.data.sync.steps };
          _syncPaint();
          continue;
        }
        _syncEnd(syncOutcome(progress.data.sync));
        return;
      }
      // A refusal while idle (Postgres or the sheet unreachable) means the run is over.
      silent = progress.ok === false && !syncAnswerLost(progress) ? SYNC_SILENT_LIMIT : silent + 1;
      if (silent >= SYNC_SILENT_LIMIT) {
        state.sync = { ...state.sync, running: false };
        showMsg('The local job stopped answering, so the result of this sync is not known. Start it again and check the Sync card.', 'warn');
        _loadSync();
        return;
      }
    }
  } finally {
    _following = false;
  }
}

// One press, one run. While it runs the button is off and the steps are
// drawn as the job reports them; its last answer is the final word. The
// request has no time limit. If it fails anyway while the job is running, the
// run is followed to its end instead of being reported as failed.
async function _syncNow() {
  if (state.sync.running || state.sync.status !== 'ok') return;
  state.sync = { ...state.sync, running: true, steps: [] };
  hideMsg();
  _syncPaint();
  clearInterval(_syncPoll);
  // How many runs the job had started when it last answered: a higher number
  // afterwards is this run, even when it was over before anyone saw it running.
  const runsBefore = state.sync.data?.sync?.runs;
  let sawRunning = false;
  _syncPoll = setInterval(async () => {
    const progress = await LedgerAPI.localStatus();
    if (!state.sync.running || _following || progress.ok !== true || !localStatusReadable(progress.data) || progress.data.sync.running !== true) return;
    sawRunning = true;
    state.sync = { ...state.sync, steps: progress.data.sync.steps };
    _syncPaint();
  }, SYNC_POLL_MS);
  const response = await LedgerAPI.localSync();
  clearInterval(_syncPoll);
  _syncPoll = null;
  if (response.ok === true && response.data !== null && typeof response.data === 'object' && Array.isArray(response.data.steps)) {
    _syncEnd({ steps: response.data.steps, passed: response.data.passed === true, message: response.data.message });
    return;
  }
  // No answer, but the job is (or was just seen) running: the run goes on.
  if (syncAnswerLost(response)) {
    const status = await LedgerAPI.localStatus();
    const readable = status.ok === true && localStatusReadable(status.data);
    if (readable && status.data.sync.running === true) { _syncFollow(); return; }
    // It finished between the lost answer and this question.
    if (readable && status.data.sync.steps.length > 0 && (sawRunning || syncRanSince(runsBefore, status.data.sync.runs))) { _syncEnd(syncOutcome(status.data.sync)); return; }
  }
  state.sync = { ...state.sync, running: false };
  showMsg(response.ok === true ? 'The local job sent an answer the app could not read. Try again.' : response.message, 'warn');
  // The figures may have moved: what is in Postgres, what is waiting, when it last ran.
  _loadSync();
}

// ── Beneficiaries ─────────────────────────────────────────────────────────────

// What a change of one field sends: that field alone, and the updated_at the
// row had when it was drawn.
export function beneficiaryBody(row, field, value) {
  return { beneficiary_key: row.beneficiary_key, expected_updated_at: row.updated_at, [field]: value };
}

const _options = (list, value) => list.map(o => `<option value="${esc(o.value)}"${o.value === value ? ' selected' : ''}>${esc(o.label)}</option>`).join('');

// Who spending can be for, as the server sends them. Tapping a row shows its
// fields; each is saved as it is changed. A value that was never set shows as
// the server's words for that, never as a default.
export function beneficiariesCard(b) {
  const title = 'Beneficiaries';
  if (b.status === 'failed') return card(title, message('err', b.message) + button('Try again', { id: 'benRetry', iconName: 'sync', variant: 'primary' }));
  if (b.status !== 'ok') return card(title, '<p class="mut" role="status">Loading beneficiaries…</p>');
  const d = b.data;
  return card(title, `<p class="hint ben-sub">${esc(d.summary)}</p>`
    + (d.rows.length === 0 ? emptyState('users', d.empty_text) : d.rows.map(row => _benRow(b, row)).join(''))
    + `<form class="ben-add" id="benAdd" novalidate autocomplete="off">${b.addError === '' ? '' : message('err', b.addError)}`
    + `<div class="ctl"><input id="benName" aria-label="${esc(d.add.label)}" autocapitalize="words"${maxLength(d.limits, 'name')} placeholder="${esc(d.add.label)}" value="${esc(b.name)}">`
    + `<button type="submit" id="benAddSave">${icon('plus')}${esc(d.add.button)}</button></div></form>`);
}

function _benRow(b, row) {
  const open = b.open === row.beneficiary_key;
  const flags = row.flags.map(flag => `<span class="badge ${esc(flag.tone)}">${esc(flag.label)}</span>`).join('');
  return `<div class="row tap${open ? ' open' : ''}" data-ben="${esc(row.beneficiary_key)}" role="button" tabindex="0" aria-expanded="${open}">`
    + chip(row.icon)
    + `<div class="body"><div class="t">${esc(row.name)}</div><div class="m">${esc(row.line)}</div>${flags === '' ? '' : `<div class="fl">${flags}</div>`}</div></div>`
    + (!open ? '' : row.editable ? _benEdit(b, row) : `<div class="row-acts"><span class="tx-ask">${esc(row.note)}</span></div>`);
}

// The fields of the open row. Each control names its column (data-ben-field).
function _benEdit(b, row) {
  const d = b.data;
  const f = b.draft ?? row.form;
  const pick = (id, field, label, list, hint) => `<div class="field"><label for="${id}">${label}</label><select id="${id}" data-ben-field="${field}">${_options(list, f[field])}</select>${hint === '' ? '' : `<span class="hint">${esc(hint)}</span>`}</div>`;
  const retire = row.retire === null ? ''
    : b.retiring
      ? `<div class="row-acts"><span class="tx-ask">${esc(row.retire.ask)}</span>${button(row.retire.yes, { iconName: 'check', variant: 'danger', data: { benact: 'retire-yes' } })}${button('Keep', { iconName: 'x', data: { benact: 'keep' } })}</div>`
      : `<div class="row-acts">${button(row.retire.label, { iconName: 'stop', data: { benact: 'retire' } })}</div>`;
  return `<div class="pay-edit ben-edit" id="benEdit">${b.error === '' ? '' : message('err', b.error)}<div class="form">`
    + `<div class="field"><label for="benValue">Name</label><input id="benValue" data-ben-field="beneficiary_value" autocapitalize="words" autocomplete="off"${maxLength(d.limits, 'name')} value="${esc(f.beneficiary_value)}"></div>`
    + (row.is_self
      ? `<div class="field"><span class="eyebrow">Relationship</span><p class="ben-fixed">${esc(row.relationship_text)}</p></div>`
      : pick('benRelationship', 'relationship_key', 'Relationship', d.relationships, ''))
    + pick('benDependent', 'is_dependent', 'Dependent', d.yes_no, d.hints.is_dependent)
    + pick('benHousehold', 'is_household', 'Household', d.yes_no, d.hints.is_household)
    + `<div class="field"><label for="benBirth">Birth year</label><input id="benBirth" data-ben-field="birth_year" inputmode="numeric" autocomplete="off" maxlength="4" placeholder="${esc(d.not_set)}" value="${esc(f.birth_year)}"><span class="hint">${esc(d.hints.birth_year)}</span></div>`
    + `</div>${retire}</div>`;
}

const _benFind = key => state.beneficiaries.data.rows.find(row => row.beneficiary_key === key);

// The open row's values as they stand in its fields.
function _benCapture() {
  const draft = {};
  el('benEdit').querySelectorAll('[data-ben-field]').forEach(input => { draft[input.dataset.benField] = input.value.trim(); });
  return draft;
}

function _benPaint() {
  if (state.section === 'settings' && el('benCard') !== null) el('benCard').innerHTML = tieHints(beneficiariesCard(state.beneficiaries));
}

function _benToggle(key) {
  const b = state.beneficiaries;
  b.open = b.open === key ? null : key;
  b.draft = null;
  b.error = '';
  b.retiring = false;
  _benPaint();
  const row = [...el('benCard').querySelectorAll('.row.tap')].find(node => node.dataset.ben === key);
  if (row !== undefined) row.focus({ preventScroll: true });
}

// One change at a time. A success says so briefly and loads everything again,
// the row still open; a refusal shows in the row, which keeps what was typed.
async function _benSend(call) {
  const b = state.beneficiaries;
  const row = _benFind(b.open);
  if (row === undefined || _benSending) return;
  const draft = _benCapture();
  _benSending = true;
  const response = await call(row);
  _benSending = false;
  if (response.ok === true) {
    if (response.data.retired === true) { state.beneficiaries.open = null; state.beneficiaries.draft = null; state.beneficiaries.retiring = false; }
    showMsg(response.data.message);
    // One value was saved; the row is still being worked on. What is typed in
    // its other fields, a question that is open in it ("Retire?") and a name
    // being typed in the add field all stay through the reload.
    document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } }));
    return;
  }
  // Changed somewhere else: show what is there now.
  if (response.error === 'stale_write') { showMsg(response.message, 'warn'); document.dispatchEvent(new CustomEvent('lg:reload')); return; }
  // The answer was lost, so nobody knows whether it was saved: the row stays
  // as it is typed and everything is asked for again.
  if (LOST_ANSWERS.includes(response.error)) { showMsg(response.message, 'warn'); state.beneficiaries.draft = draft; document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } })); return; }
  // The last "Saved." must not sit beside a refusal.
  hideMsg();
  state.beneficiaries.draft = draft;
  state.beneficiaries.error = response.message;
  state.beneficiaries.retiring = false;
  _benPaint();
}

async function _benAdd() {
  const b = state.beneficiaries;
  if (_benSending || el('benName') === null) return;
  b.name = el('benName').value.trim();
  const name = b.name;
  // The name being added has an id of its own, sent with it: added twice (the
  // first answer was lost) it is still one person. Another name is another id.
  if (b.request === null || b.request === undefined || b.request.name !== name) b.request = { id: newRequestId(), name };
  _benSending = true;
  const response = await LedgerAPI.createBeneficiary(name, b.request.id);
  _benSending = false;
  if (response.ok === true) {
    // Typed on while it was saved: only the name that was sent is cleared.
    if (state.beneficiaries.name.trim() === name) state.beneficiaries.name = '';
    state.beneficiaries.request = null;
    showMsg(response.data.message);
    document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } }));
    return;
  }
  // The answer was lost: the name stays in the field, and the list is asked
  // for again. If the person is in it by then, that is said (_loadBeneficiaries).
  if (LOST_ANSWERS.includes(response.error)) {
    showMsg(response.message, 'warn');
    state.beneficiaries.recheck = name;
    document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } }));
    return;
  }
  hideMsg();
  state.beneficiaries.addError = response.message;
  _benPaint();
  if (el('benName') !== null) el('benName').focus({ preventScroll: true });
}

function _benReadable(data) {
  return data !== null && typeof data === 'object' && Array.isArray(data.rows) && Array.isArray(data.relationships) && Array.isArray(data.yes_no)
    && data.hints !== null && typeof data.hints === 'object' && data.add !== null && typeof data.add === 'object'
    && data.rows.every(row => Array.isArray(row?.flags) && row.form !== null && typeof row.form === 'object');
}

async function _loadBeneficiaries() {
  state.beneficiaries = { ...state.beneficiaries, status: 'loading', data: null, message: '' };
  const response = await LedgerAPI.viewBeneficiaries();
  const data = response.ok === true ? response.data : null;
  const now = state.beneficiaries;
  if (_benReadable(data) && typeof now.recheck === 'string') {
    const wanted = now.recheck.toLowerCase();
    if (data.rows.some(row => String(row.name).trim().toLowerCase() === wanted)) {
      if (now.name.trim().toLowerCase() === wanted) now.name = '';
      now.request = null;
      showMsg(now.recheck + ' was added.');
    }
    now.recheck = null;
  }
  state.beneficiaries = _benReadable(data)
    ? { ...now, status: 'ok', data, message: '', open: data.rows.some(row => row.beneficiary_key === now.open) ? now.open : null }
    : { ...now, status: 'failed', data: null, message: response.ok === true ? 'The server sent an answer the app could not read. Try again.' : response.message };
  _benPaint();
}

function _attachBeneficiaryEvents(root) {
  root.addEventListener('click', e => {
    if (e.target.closest('#benCard') === null) return;
    const b = e.target.closest('button');
    if (b !== null && b.id === 'benRetry') { _loadBeneficiaries(); _benPaint(); return; }
    if (state.beneficiaries.status !== 'ok') return;
    if (b !== null && b.dataset.benact !== undefined) {
      if (b.dataset.benact === 'retire-yes') { _benSend(row => LedgerAPI.retireBeneficiary(row.beneficiary_key, row.updated_at).then(response => (response.ok === true ? { ...response, data: { ...response.data, retired: true } } : response))); return; }
      state.beneficiaries.draft = _benCapture();
      state.beneficiaries.retiring = b.dataset.benact === 'retire';
      _benPaint();
      const next = el('benCard').querySelector(`button[data-benact="${state.beneficiaries.retiring ? 'keep' : 'retire'}"]`);
      if (next !== null) next.focus({ preventScroll: true });
      return;
    }
    if (b !== null) return;
    const row = e.target.closest('.row.tap');
    if (row !== null && row.dataset.ben !== undefined) _benToggle(row.dataset.ben);
  });
  // Every keystroke is in the state at once: whatever redraws the card, or
  // locks the app, finds what was typed.
  root.addEventListener('input', e => {
    if (e.target.id === 'benName') { state.beneficiaries.name = e.target.value; return; }
    if (e.target.dataset.benField !== undefined && el('benEdit') !== null) state.beneficiaries.draft = _benCapture();
  });
  // A field changed: that one value is saved.
  root.addEventListener('change', e => {
    const field = e.target.dataset.benField;
    if (field === undefined) return;
    const value = e.target.value.trim();
    _benSend(row => LedgerAPI.updateBeneficiary(beneficiaryBody(row, field, value)));
  });
  root.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (!e.target.classList.contains('row') || e.target.dataset.ben === undefined) return;
    e.preventDefault();
    _benToggle(e.target.dataset.ben);
  });
  root.addEventListener('submit', e => {
    if (e.target.id !== 'benAdd') return;
    e.preventDefault();
    _benAdd();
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
