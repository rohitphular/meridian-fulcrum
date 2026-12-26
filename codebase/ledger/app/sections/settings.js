import { state } from '../core/state.js';
import { draw, focusNext, byAttr } from '../core/paint.js';
import { LedgerAPI } from '../core/api.js';
import { el, esc, runMode } from '../core/utils.js';
import { readSession, lockNow } from '../core/auth.js';
import { cardHead, badge, pageHead, card, message, button, facts, icon, showMsg } from '../core/ui.js';
import { loadSettings } from '../core/header.js';
import { syncCard, about, _loadSync, _syncNow } from './settings-sync.js';
import { beneficiariesCard, _attachBeneficiaryEvents, _loadBeneficiaries } from './settings-beneficiaries.js';

// Two of the cards live beside this file: Sync (settings-sync.js) and
// Beneficiaries (settings-beneficiaries.js). Everything they export is still
// imported from here.
export { syncReadable, localStatusReadable, syncCard, syncOutcome, syncRanSince, syncAnswerLost } from './settings-sync.js';
export { beneficiaryBody, beneficiariesCard } from './settings-beneficiaries.js';

let _mount = null;

// A setting or a rates action is on its way: nothing else is sent until it is answered.
let _sending = false;

export function renderSettings(mount) {
  _mount = mount;
  mount.innerHTML = pageHead('Settings') + `<div class="set-cols" id="setRoot">${_connectionCard()}<div id="syncCard">${syncCard(state.settings, state.sync, runMode())}</div>${_ratesCard()}<div id="benCard">${beneficiariesCard(state.beneficiaries)}</div>${importCard(state.settings)}${problemsCard(state.settings)}</div>`;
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
      // In the server's words, in plain ink either way: off is a choice, not a fault (0.46).
      ['Authenticator code', esc(typeof c.data.totp_text === 'string' ? c.data.totp_text : '')],
    ];
    return card('Connection', facts(rows) + `<div class="ctl" style="margin-top:12px">${button('Lock now', { id: 'lockNow', iconName: 'lock' })}</div>`);
  }
  if (c.status === 'failed') {
    // Lock now is here whatever the server says: a device that is offline can still be locked (0.51).
    return card('Connection', message('err', c.message) + `<div class="ctl">${button('Try again', { id: 'connectionRetry', iconName: 'sync', variant: 'primary' })}${button('Lock now', { id: 'lockNow', iconName: 'lock' })}</div>`);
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
  rows.push(['Rates as of', `<span${r.stale === true ? ' class="neg"' : ''}>${esc(r.as_of_text)}</span>${r.source === '' ? '' : ' ' + badge(r.source)}`
    + (r.stale === true ? `<br><span class="mut">${esc(r.stale_text)}</span>` : '')]);
  // The server says whether there is something to fetch, and what the button is called (0.49).
  const canFetch = typeof r.can_fetch === 'boolean' ? r.can_fetch : r.has_today !== true;
  const missing = typeof r.missing_text === 'string' && r.missing_text !== '' ? message('warn', r.missing_text) : '';
  const actions = (canFetch ? button(typeof r.fetch_label === 'string' && r.fetch_label !== '' ? r.fetch_label : 'Fetch today\u2019s rates', { id: 'ratesFetch', iconName: 'sync' }) : '')
    + (s.data.daily_fetch === true ? '' : button('Turn on the daily fetch', { id: 'ratesDaily', iconName: 'repeat' }));
  const table = r.rows.length === 0
    ? `<p class="mut">${esc(r.empty_text)}</p>`
    : `<div class="scroll"><table><thead><tr><th>Currency</th><th class="n">Per gram of gold</th><th class="n">${esc(r.base_label)}</th></tr></thead><tbody>${r.rows.map(row => `<tr><td>${esc(row.currency_code)}</td><td class="n">${esc(row.per_gram_text)}</td><td class="n">${esc(row.per_base_text)}</td></tr>`).join('')}</tbody></table></div>`;
  return card('Currency and rates', facts(rows) + missing
    + (actions === '' ? '' : `<div class="ctl" style="margin-top:12px">${actions}</div>`)
    + `<h3 style="margin-top:18px">Latest rates</h3>${table}` + about(s, [`Rates are stored against one gram of gold; any pair is one division. Source: ${r.source_name}.`]));
}

// ── The way into Import ───────────────────────────────────────────────────────

// The card that opens Import (0.40). Every word, and the screen its button
// opens, is the server's; an answer without the card draws nothing.
export function importCard(s) {
  const c = s.status === 'ok' ? s.data.import : null;
  if (c === null || typeof c !== 'object' || typeof c.title !== 'string' || typeof c.hint !== 'string' || c.action === null || typeof c.action !== 'object') return '';
  return `<div class="card" id="setImport">${cardHead(c.title)}`
    + `<div class="ctl">${button(c.action.label, { iconName: c.action.icon, data: { go: c.action.section } })}</div>${about(s, [c.hint])}</div>`;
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
  return `<div class="card prob" id="probCard">${cardHead(p.title)}`
    + `<p class="prob-count">${esc(p.rows.length === 0 ? p.empty_text : p.count_text)}</p>`
    + (rows === '' ? '' : `<ul class="list prob-list" aria-label="${esc(p.list_label)}">${rows}</ul>`)
    + clear + about(s, [p.hint]) + '</div>';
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
  focusNext('button' + byAttr('data-edit', key));   // back on the row's Change button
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
    if (b.dataset.go !== undefined) { document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: b.dataset.go } })); return; }
    if (b.dataset.edit !== undefined) { state.settings.editing = b.dataset.edit; state.settings.draft = null; _repaint(); el('setValue').focus(); return; }
    if (b.id === 'setCancel') { state.settings.editing = null; state.settings.draft = null; _repaint(); return; }
    if (b.id === 'setSave') { _save(b.dataset.key); return; }
    if (b.id === 'settingsRetry') { state.settings.status = 'idle'; _repaint(); return; }
    // The server's own sentence follows when it also fetched the rates of earlier dates (0.47).
    if (b.id === 'ratesFetch') { _run(LedgerAPI.fetchRatesToday, data => (data.added > 0 ? 'Today\u2019s rates are in.' : 'Today\u2019s rates were already there.') + (typeof data.message === 'string' && data.message !== '' ? ' ' + data.message : '')); return; }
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
