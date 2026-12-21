import { state } from '../core/state.js';
import { LedgerAPI } from '../core/api.js';
import { el, esc } from '../core/utils.js';
import { readSession, lockNow } from '../core/auth.js';
import { pageHead, card, message, button, facts, icon, showMsg } from '../core/ui.js';
import { loadSettings } from '../core/header.js';

let _mount = null;

export function renderSettings(mount) {
  _mount = mount;
  mount.innerHTML = pageHead('Settings') + `<div class="narrow" id="setRoot">${_connectionCard()}${_ratesCard()}</div>`;
  _attachEvents();
  if (state.connection.status === 'idle') _checkConnection();
  if (state.settings.status === 'idle' || state.settings.status === 'loading') loadSettings().then(_repaint);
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

function _shown(row) {
  return `${esc(row.text)}${row.input === '' ? '' : ` <button type="button" class="link" data-edit="${esc(row.key)}">Change</button>`}`;
}

// The field for one setting; its choices come from the server.
function _editor(row) {
  const field = row.input === 'choice'
    ? `<select id="setValue" aria-label="${esc(row.label)}">${row.options.map(o => `<option value="${esc(o.value)}"${o.value === row.value ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`
    : `<input id="setValue" inputmode="decimal" autocomplete="off" aria-label="${esc(row.label)}" value="${esc(row.value)}">`;
  return `<div class="ctl">${field}${button('Save', { id: 'setSave', variant: 'primary', data: { key: row.key } })}${button('Cancel', { id: 'setCancel' })}</div>`
    + (typeof row.hint === 'string' && row.hint !== '' ? `<p class="hint">${esc(row.hint)}</p>` : '');
}

async function _save(key) {
  const response = await LedgerAPI.updateSetting(key, el('setValue').value);
  if (response.ok !== true) { showMsg(response.message, 'warn'); return; }
  showMsg('Saved.');
  document.dispatchEvent(new CustomEvent('lg:reload'));
}

async function _run(call, done) {
  const response = await call();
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
    if (b.dataset.edit !== undefined) { state.settings.editing = b.dataset.edit; _repaint(); el('setValue').focus(); return; }
    if (b.id === 'setCancel') { state.settings.editing = null; _repaint(); return; }
    if (b.id === 'setSave') { _save(b.dataset.key); return; }
    if (b.id === 'settingsRetry') { state.settings.status = 'idle'; _repaint(); return; }
    if (b.id === 'ratesFetch') { _run(LedgerAPI.fetchRatesToday, data => (data.added > 0 ? 'Today\u2019s rates are in.' : 'Today\u2019s rates were already there.')); return; }
    if (b.id === 'ratesDaily') _run(LedgerAPI.installTriggers, () => 'The daily fetch is on.');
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
  if (state.section === 'settings' && _mount !== null) renderSettings(_mount);
}
