import { state } from '../core/state.js';
import { LedgerAPI } from '../core/api.js';
import { el, esc, runMode } from '../core/utils.js';
import { card, disclosure, message, button, facts, icon, showMsg, hideMsg } from '../core/ui.js';

// What a card of Settings says about itself (0.46): behind a closed
// disclosure at the foot of the card, under the server's name for it. `s` is
// state.settings; until it has loaded nothing is drawn.
export function about(s, lines) {
  return disclosure({ label: s?.data?.about_label, lines });
}

// A card of Settings stands under its section's heading. That heading is the
// page's h1 since 0.55 (it was an h2 under "Settings" in 0.53, and the cards'
// titles h3): a card's title is the h2 every card has, so nothing is changed.
// Kept as the one place the cards pass through, whole or drawn again on their own.
export const underSection = html => String(html);

// Settings → the Sync card: where the app is running, what the sheet and
// Postgres hold, and Sync now, which starts the local job and follows the run
// to its end.

let _syncPoll = null;
let _following = false;   // a run is being followed through the job's status
const SYNC_POLL_MS = 1000;
// The job has not answered this many times in a row: it is taken to have stopped.
const SYNC_SILENT_LIMIT = 10;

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
  let foot = '';
  if (local === false) foot = '';
  else if (y.status === 'unavailable') foot = message('warn', c.unavailable_text) + button(c.retry, { id: 'syncRetry', iconName: 'sync' });
  else if (y.status === 'failed') foot = message('err', y.message) + button(c.retry, { id: 'syncRetry', iconName: 'sync' });
  else if (y.status !== 'ok') foot = `<p class="mut sync-note" role="status">${esc(c.checking_text)}</p>`;
  else foot = `<div class="ctl sync-go"><button type="button" class="primary" id="syncNow"${y.running ? ' disabled' : ''}>${icon('sync')}${esc(y.running ? c.running_text : c.button)}</button></div>`;
  // What the next sync will do to the window stays beside the button that does it; where the app
  // runs, and on a phone where sync is run from, are behind the card's disclosure (0.46).
  const dueText = typeof c.due_text === 'string' ? c.due_text : '';
  const due = local && dueText !== '' ? `<p class="hint sync-due">${esc(dueText)}</p>` : '';
  return card(c.title, facts(rows) + due + foot + (local ? _syncSteps(y.steps) : '') + about(s, [m.text, local ? '' : dueText, local ? '' : m.note]));
}

function _syncPaint() {
  if (state.section === 'settings' && el('syncCard') !== null) el('syncCard').innerHTML = underSection(syncCard(state.settings, state.sync, runMode()));
}

// Asks the local job for its figures. No answer at all means it is not
// running; an answer that is a refusal (Postgres or the sheet could not be
// reached) is shown as the job worded it.
export async function _loadSync() {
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
export async function _syncNow() {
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
