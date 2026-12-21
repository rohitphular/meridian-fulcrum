import { state } from '../core/state.js';
import { LedgerAPI } from '../core/api.js';
import { el, esc } from '../core/utils.js';
import { pageHead, card, message, button, facts, icon } from '../core/ui.js';

let _mount = null;

export function renderSettings(mount) {
  _mount = mount;
  mount.innerHTML = pageHead('sliders', 'Settings', 'How this app is connected.') + _connectionCard();
  _attachEvents();
  if (state.connection.status === 'idle') _checkConnection();
}

function _connectionCard() {
  const c = state.connection;
  if (c.status === 'ok') {
    return card('Connection', facts([
      ['Backend', `<span class="pos">${icon('check')} Connected</span>`],
      ['Environment', esc(c.data.environment)],
      ['Version', esc(c.data.version)],
    ]));
  }
  if (c.status === 'failed') {
    return card('Connection', message('err', c.message) + button('Try again', { id: 'connectionRetry', iconName: 'sync', variant: 'primary' }));
  }
  return card('Connection', '<p class="mut" role="status">Checking the connection…</p>');
}

function _attachEvents() {
  const retry = el('connectionRetry');
  if (retry !== null) retry.addEventListener('click', _checkConnection);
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
