// The header badge (Phone or Local, the display currency, and a note when rates are old) and the
// one load of view_settings that the Settings screen also draws from.
import { state } from './state.js';
import { el, runMode } from './utils.js';
import { LedgerAPI } from './api.js';

let _loading = null;

// "Local · GBP": where the app was opened from, in the server's word for it,
// then the display currency.
export function badgeText(data, mode) {
  const label = data.sync?.modes?.[mode]?.label;
  return (typeof label === 'string' && label !== '' ? label + ' \u00b7 ' : '') + data.header.display_currency;
}

export function paintHeader() {
  const header = state.settings.status === 'ok' ? state.settings.data.header : null;
  const badge = el('ccyBadge');
  const note = el('ratesNote');
  badge.textContent = header === null ? '' : badgeText(state.settings.data, runMode());
  badge.hidden = header === null;
  note.textContent = header === null ? '' : header.note;
  note.hidden = header === null || header.note === '';
}

// One request however many callers ask while it is on its way.
export function loadSettings() {
  if (_loading !== null) return _loading;
  state.settings = { ...state.settings, status: 'loading', message: '' };
  _loading = LedgerAPI.viewSettings().then(response => {
    _loading = null;
    const data = response.ok === true ? response.data : null;
    const readable = data !== null && typeof data === 'object' && Array.isArray(data.settings) && data.rates !== null && typeof data.rates === 'object' && Array.isArray(data.rates.rows) && data.header !== null && typeof data.header === 'object';
    state.settings = readable
      ? { ...state.settings, status: 'ok', data, message: '' }
      : { ...state.settings, status: 'failed', data: null, message: response.ok === true ? 'The server sent an answer the app could not read. Try again.' : response.message };
    paintHeader();
    return state.settings;
  });
  return _loading;
}
