// The one load of get_options: the lists every form draws from.
import { state } from './state.js';
import { LedgerAPI } from './api.js';

let _loading = null;

// One request however many callers ask while it is on its way; none once loaded.
export function loadOptions() {
  if (state.options.status === 'ok') return Promise.resolve(state.options);
  if (_loading !== null) return _loading;
  state.options = { status: 'loading', data: null, message: '' };
  _loading = LedgerAPI.getOptions().then(response => {
    _loading = null;
    const data = response.ok === true ? response.data : null;
    const form = data !== null && typeof data === 'object' ? data.account_form : null;
    const readable = form !== null && typeof form === 'object' && Array.isArray(form.types) && Array.isArray(form.currencies)
      && Array.isArray(form.term_fields) && form.defaults !== null && typeof form.defaults === 'object';
    state.options = readable
      ? { status: 'ok', data, message: '' }
      : { status: 'failed', data: null, message: response.ok === true ? 'The server sent an answer the app could not read. Try again.' : response.message };
    return state.options;
  });
  return _loading;
}
