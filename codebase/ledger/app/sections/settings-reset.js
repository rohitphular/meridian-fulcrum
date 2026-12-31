import { state } from '../core/state.js';
import { LedgerAPI, LOST_ANSWERS } from '../core/api.js';
import { el, esc } from '../core/utils.js';
import { cardHead, button, icon, message, showMsg } from '../core/ui.js';
import { about } from './settings-sync.js';

// Settings → Data → Factory reset (0.73). Every word, what goes and how much
// of it, and the words to type are the server's (reset-factory.gs), which
// also checks them and the PIN. The PIN is read from its field when the
// button is pressed and is kept nowhere: not in the state, not on the device.

const _words = (from, keys) => from !== null && typeof from === 'object' && keys.every(key => typeof from[key] === 'string');
const _list = value => (Array.isArray(value) ? value.filter(line => typeof line === 'string') : []);

export const resetReadable = c => _words(c, ['title', 'hint', 'state_text', 'button']);
export const askReadable = a => _words(a, ['title', 'goes_label', 'phrase', 'phrase_label', 'pin_label', 'yes_label', 'no_label']) && a.phrase !== '' && Array.isArray(a.goes) && Array.isArray(a.notes);

// `s.reset` is null, or { ask, id, sending, message }: the question that is open.
export function resetCard(s) {
  const c = s.status === 'ok' ? s.data.reset : null;
  if (!resetReadable(c)) return '';
  const r = s.reset ?? null;
  const said = c.state_text === '' ? '' : message('warn', c.state_text);
  if (r === null) return `<div class="card" id="resetCard">${cardHead(c.title)}${said}<div class="ctl">${button(c.button, { id: 'resetOpen', iconName: 'trash', variant: 'danger' })}</div>${about(s, [c.hint])}</div>`;
  const a = r.ask, off = r.sending ? ' disabled' : '';
  return `<div class="card" id="resetCard">${cardHead(a.title)}<form id="resetForm" class="form reset-form" autocomplete="off">`
    + (r.message === '' ? '' : message('err', r.message))
    + `<p class="reset-goes"><b>${esc(a.goes_label)}</b> ${_list(a.goes).map(esc).join(' · ')}</p>`
    + `<ul class="reset-notes">${_list(a.notes).map(line => `<li>${esc(line)}</li>`).join('')}</ul>`
    + `<div class="reset-two"><div class="field"><label for="resetWords">${esc(a.phrase_label)}</label><input id="resetWords" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false"${off}></div>`
    + `<div class="field"><label for="resetPin">${esc(a.pin_label)}</label><input id="resetPin" type="password" inputmode="numeric" autocomplete="off"${off}></div></div>`
    + `<div class="ctl">${button(a.no_label, { id: 'resetNo', iconName: 'x' })}<button type="submit" class="danger" id="resetYes" disabled>${icon('trash')}${esc(a.yes_label)}</button></div></form></div>`;
}

// The button works only once both are filled in.
export const resetReady = (ask, words, pin) => words.trim() === ask.phrase && pin !== '';

export function resetTyped(s) {
  if (s.reset === null || el('resetYes') === null) return;
  el('resetYes').disabled = s.reset.sending || !resetReady(s.reset.ask, el('resetWords').value, el('resetPin').value);
}

export async function openReset(s, repaint) {
  if (s.reset !== null || s.resetOpening === true) return;
  s.resetOpening = true;
  const response = await LedgerAPI.viewReset();
  s.resetOpening = false;
  if (response.ok !== true || !askReadable(response.data)) { showMsg(response.ok === true ? 'The server sent an answer the app could not read. Try again.' : response.message, 'warn'); return; }
  // One id for this question: asked again after a lost answer, the server knows the reset it already did.
  s.reset = { ask: response.data, id: crypto.randomUUID(), sending: false, message: '' };
  repaint();
  el('resetNo')?.focus({ preventScroll: true });
}

export function closeReset(s, repaint) {
  s.reset = null;
  repaint();
  el('resetOpen')?.focus({ preventScroll: true });
}

// True when it is done: main.js then drops what waits on this device and loads the page afresh (lg:cleared).
export async function sendReset(s, repaint) {
  const r = s.reset;
  if (r === null || r.sending || !resetReady(r.ask, el('resetWords').value, el('resetPin').value)) return false;
  const sent = LedgerAPI.factoryReset({ confirm: r.ask.phrase, reset_id: r.id, pin: el('resetPin').value });
  el('resetPin').value = '';
  Object.assign(r, { sending: true, message: '' });
  repaint();
  const response = await sent;
  if (state.settings.reset !== r) return false;
  r.sending = false;
  if (response.ok === true) {
    s.reset = null;
    return true;
  }
  r.message = LOST_ANSWERS.includes(response.error) ? response.message + ' Press it again: it is never done twice.' : response.message;
  repaint();
  el('resetWords')?.focus({ preventScroll: true });
  return false;
}
