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

const _isList = data => data !== null && typeof data === 'object' && Array.isArray(data.items) && Number.isInteger(data.first);

// What the New transaction form suggests (view_suggestions, 1.6), asked for once after every change and on every new
// day; what was there stays until the answer is here. Without an answer there is simply nothing to suggest.
export function loadSuggestions() {
  const day = new Date().toDateString(), was = state.add.suggest ?? null;
  if (was !== null && was.status !== 'idle' && was.day === day) return Promise.resolve();
  const mine = state.add.suggest = { status: 'loading', day, data: was?.data ?? null };
  return LedgerAPI.viewSuggestions().then(response => { Object.assign(mine, { status: 'ok', data: response.ok === true && _isList(response.data) ? response.data : null }); });
}
