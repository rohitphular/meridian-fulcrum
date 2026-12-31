// New transactions that could not be sent, kept on this device until they can.
//
// This is the one place the app stores anything a person entered: localStorage
// key `lg_outbox`, a list of { body, refused }. `body` is exactly what
// create_transaction is sent, before the session is added to it: never the
// token, the PIN or a code. Each body has the request_id it was first sent
// with, so sending it again is safe: the server saves a request_id once and
// answers a repeat with the row it already has. `refused` is '' or the
// server's sentence when it would not take the entry.
//
// Only a new transaction waits here. An edit, a delete, an import and every
// other change is answered or refused there and then, as before.
import { state } from './state.js';
import { store } from './utils.js';
import { LedgerAPI, LOST_ANSWERS } from './api.js';

const KEY = 'outbox';
const ACTION = 'create_transaction';
// Never kept, whatever is handed in.
const SECRET_FIELDS = ['token', 'pin', 'totp', 'ip', 'city', 'country', 'ua'];

// The save did not reach the server, or its answer was lost: the entry may
// wait. Anything else is the server's own answer and is shown as it is.
export const WAITS = ['offline', ...LOST_ANSWERS];
// Sending stops at the first of these and tries again later: the server is
// still out of reach, or nobody is signed in.
const STOPS = [...WAITS, 'auth', 'locked', 'signed_out', 'not_configured', 'busy_retry'];   // busy_retry: another change holds the server, for minutes at worst (0.78)

// An entry that names any other action was not put here by the app (0.51): it is not listed and never sent.
const _entry = value => value !== null && typeof value === 'object' && typeof value.refused === 'string'
  && value.body !== null && typeof value.body === 'object' && typeof value.body.request_id === 'string' && value.body.request_id !== ''
  && value.body.action === ACTION;

// Everything that is waiting, oldest first. A list that cannot be read is empty.
export function waiting() {
  let list;
  try { list = JSON.parse(store.get(KEY) ?? '[]'); } catch (_) { return []; }
  return Array.isArray(list) ? list.filter(_entry) : [];
}

function _write(list) {
  if (list.length === 0) store.remove(KEY);
  else store.set(KEY, JSON.stringify(list));
  if (globalThis.document !== undefined) document.dispatchEvent(new CustomEvent('lg:outbox'));
}

// Keeps a new transaction for later. True when it is on the device (storage
// can be full or switched off: the form then keeps the entry instead).
export function keep(fields) {
  const body = { action: ACTION };
  for (const [name, value] of Object.entries(fields)) if (!SECRET_FIELDS.includes(name)) body[name] = value;
  body.action = ACTION;
  if (typeof body.request_id !== 'string' || body.request_id === '') return false;
  _write([...waiting().filter(entry => entry.body.request_id !== body.request_id), { body, refused: '' }]);
  return waiting().some(entry => entry.body.request_id === body.request_id);
}

export function discard(id) {
  _write(waiting().filter(entry => entry.body.request_id !== id));
}

function _refuse(id, sentence) {
  _write(waiting().map(entry => (entry.body.request_id === id ? { ...entry, refused: sentence } : entry)));
}

let _sending = false;

// Sends what is waiting, one at a time and in order, while someone is signed
// in. `only` is the request_id of the one entry Send now was pressed on;
// without it, every entry the server has not already refused. Answers
// { sent, refused, stopped }: how many were saved, how many the server would
// not take, and the answer that stopped the run (null when it ran to its end).
// After anything was saved the screens are drawn again from fresh data.
export async function sendWaiting(only = null) {
  const result = { sent: 0, refused: 0, stopped: null };
  if (_sending || state.locked === true) return result;
  _sending = true;
  try {
    const ids = waiting().filter(entry => (only === null ? entry.refused === '' : entry.body.request_id === only)).map(entry => entry.body.request_id);
    for (const id of ids) {
      const entry = waiting().find(item => item.body.request_id === id);
      if (entry === undefined) continue;   // discarded while an earlier one was on its way
      const response = await LedgerAPI.createTransaction(entry.body, true);
      if (response.ok === true) { discard(id); result.sent++; continue; }
      if (STOPS.includes(response.error)) { result.stopped = response; break; }
      // The server's own no: this one stays, with its sentence, and the rest go on.
      _refuse(id, response.message);
      result.refused++;
    }
  } finally {
    _sending = false;
  }
  // The add form's line that an entry is waiting has had its day.
  if (result.sent > 0 && state.add.flash !== null && state.add.flash.waiting === true) state.add.flash = null;
  // The forms that are open stay open: this ran behind whatever is on screen.
  if (result.sent > 0 && globalThis.document !== undefined) document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } }));
  return result;
}

// ── Trying again while online ─────────────────────────────────────────────────

// An entry can wait on a device that is online: its answer was lost, the
// server was slow, or Stop waiting was pressed. Nothing else would send it
// (the device never "comes back online"), so while one waits that the server
// has not refused, the outbox is tried again by itself: after RETRY_MS, then
// twice as long each time, up to RETRY_MAX_MS. Sending again is safe: the
// server saves a request_id once. `send` is main.js's sendOutbox; `later`
// is setTimeout unless a test gives its own. True when a try was booked.
export const RETRY_MS = 15000;
export const RETRY_MAX_MS = 300000;
let _retry = null;
let _tries = 0;

export function retrySoon(send, later = (fn, ms) => setTimeout(fn, ms)) {
  const due = state.locked !== true && globalThis.navigator?.onLine !== false && waiting().some(entry => entry.refused === '');
  if (!due) { if (_retry === null) _tries = 0; return false; }
  if (_retry !== null) return false;
  const wait = Math.min(RETRY_MS * 2 ** _tries, RETRY_MAX_MS);
  _tries++;
  _retry = later(async () => {
    _retry = null;
    if (state.locked !== true && globalThis.navigator?.onLine !== false) await send();
    retrySoon(send, later);
  }, wait) ?? true;
  return true;
}
