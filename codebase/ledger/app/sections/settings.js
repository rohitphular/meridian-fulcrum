import { state } from '../core/state.js';
import { LedgerAPI } from '../core/api.js';
import { el, esc } from '../core/utils.js';
import { readSession, lockNow } from '../core/auth.js';
import { pageHead, card, message, button, facts, icon } from '../core/ui.js';

let _mount = null;

export function renderSettings(mount) {
  _mount = mount;
  mount.innerHTML = pageHead('sliders', 'Settings', 'How this app is connected.') + `<div class="narrow">${_connectionCard()}</div>`;
  _attachEvents();
  if (state.connection.status === 'idle') _checkConnection();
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

function _attachEvents() {
  const retry = el('connectionRetry');
  if (retry !== null) retry.addEventListener('click', _checkConnection);
  const lock = el('lockNow');
  if (lock !== null) lock.addEventListener('click', lockNow);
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
