// What the page says and shows when the server cannot be reached: the line on
// the sign-in gate, the notice over a screen drawn from the last answer, and
// the pill and list of the transactions waiting to be sent (core/outbox.js).
//
// Every other sentence in the app is the server's. These cannot be, because
// they are about the server being out of reach, so the page owns them, and
// they are all here (WORDS) and nowhere else.
import { state } from './state.js';
import { el, esc } from './utils.js';
import { fill, keepFocus } from './paint.js';
import { icon, button, message, trapTab } from './ui.js';
import { waiting, discard, sendWaiting } from './outbox.js';

export const WORDS = {
  gate:        'You are offline. Ledger needs a connection to unlock.',
  notice:      'Showing what was loaded at {time}. You are offline.',
  // The device is online and the server still gave no answer the app could use (0.51).
  notice_online: 'Showing what was loaded at {time}. The server could not be reached just now.',
  kept:        'Saved on this device. It will be sent when you are back online.',
  kept_online: 'Saved on this device: the server did not answer. It is sent again by itself in a moment, and is never saved twice.',
  // An edit whose answer was lost, and which the server then says was changed (0.51).
  edit_lost:   'Your earlier save may have gone through after all: its answer was lost. The form now shows what the server has. Check it, and save again only if something is still to change.',
  pill:        'waiting to send',
  list_title:  'Waiting to send',
  list_hint:   'Saved on this device only. Each is sent when the server can be reached and you are signed in.',
  no_text:     'No description',
  send:        'Send now',
  discard:     'Discard',
  discard_ask: 'Discard this transaction? It was never sent.',
  discard_yes: 'Yes, discard',
  discard_no:  'Keep',
  close:       'Close',
  sent_one:    'The waiting transaction was sent.',
  sent_many:   '{count} waiting transactions were sent.',
  refused:     'The server did not take it. Its answer is shown with the transaction.',
  // In the Transactions list (sections/transactions-waiting.js, 0.43).
  waiting:      'waiting',
  waiting_line: 'Saved on this device only',
  waiting_open: 'Show what is waiting to send',
  edit_offline: 'This device is offline. A transaction can be changed once you are back online.',
};

// ── The sign-in gate ──────────────────────────────────────────────────────────

// Signing in needs the server. While this device is offline the gate says so
// before anything is typed.
export function paintGate() {
  const offline = globalThis.navigator?.onLine === false;
  el('gateOfflineText').textContent = offline ? WORDS.gate : '';
  el('gateOffline').classList.toggle('hidden', !offline);
}

// ── The notice over a remembered screen ───────────────────────────────────────

// 'HH:MM' on this device's clock.
export function clockTime(at) {
  const date = new Date(at);
  return String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0');
}

export const noticeText = (at, online = globalThis.navigator?.onLine !== false) => fill(online ? WORDS.notice_online : WORDS.notice, { time: clockTime(at) });
// What the add form says about an entry it has just kept for later.
export const keptText = (online = globalThis.navigator?.onLine !== false) => (online ? WORDS.kept_online : WORDS.kept);

// `at` is when the answer on screen arrived; null takes the notice away.
export function paintNotice(at) {
  const show = at !== null && at !== undefined && state.locked !== true;
  el('staleText').textContent = show ? noticeText(at) : '';
  el('staleNote').classList.toggle('hidden', !show);
}

// ── The outbox: the pill in the header ────────────────────────────────────────

export const pillText = count => `${count} ${WORDS.pill}`;

export function paintPill() {
  const count = state.locked === true ? 0 : waiting().length;
  const pill = el('outboxPill');
  pill.hidden = count === 0;
  // The count always shows; beside a month picker on a narrow phone the words give way (ledger.css) and are still read out.
  pill.setAttribute('aria-label', count === 0 ? '' : pillText(count));
  pill.innerHTML = count === 0 ? '' : icon('sync') + `<b>${esc(count)}</b><span>${esc(WORDS.pill)}</span>`;
}

// ── The outbox: the list ──────────────────────────────────────────────────────

// What is open in the list: `asking` is the request_id of the entry asking
// "Discard?", `note` a line about the last Send now ({ tone, text } or null).
const _list = { asking: null, note: null, busy: false };

// What an entry says wherever it is listed (here and in the Transactions
// list): the amount, the date and the words as they were typed.
export function waitingWords(entry) {
  const body = entry.body;
  return {
    amount: body.from_amount ?? body.to_amount ?? '',
    words: [body.description, body.payee_name].find(text => typeof text === 'string' && text !== '') ?? WORDS.no_text,
    when: String(body.occurred_at ?? '').replace('T', ' '),
  };
}

// One entry as it was typed: the amount, then the date and the description.
// Nothing is formatted or looked up: the page knows no currency and no name.
export function waitingRow(entry, asking) {
  const id = entry.body.request_id;
  const { amount, words, when } = waitingWords(entry);
  const acts = asking
    ? `<span class="ob-ask">${esc(WORDS.discard_ask)}</span>`
      + button(WORDS.discard_yes, { iconName: 'trash', variant: 'danger', data: { id, act: 'yes' } })
      + button(WORDS.discard_no, { iconName: 'x', data: { id, act: 'keep' } })
    : button(WORDS.send, { iconName: 'sync', data: { id, act: 'send' } })
      + button(WORDS.discard, { iconName: 'trash', data: { id, act: 'discard' } });
  return `<div class="ob-row" role="listitem"><div class="ob-what"><b>${esc(amount)}</b><span>${esc(when)}</span></div>`
    + `<p class="ob-text">${esc(words)}</p>`
    + (entry.refused === '' ? '' : message('err', entry.refused))
    + `<div class="ob-acts">${acts}</div></div>`;
}

export function listPage(entries, list) {
  return `<div class="ob-head"><h2 id="outboxTitle">${esc(WORDS.list_title)}</h2>`
    + `<button type="button" class="icb" data-act="close" aria-label="${esc(WORDS.close)}">${icon('x')}</button></div>`
    + `<p class="sub">${esc(WORDS.list_hint)}</p>`
    + (list.note === null ? '' : message(list.note.tone, list.note.text))
    + `<div class="ob-list" role="list">${entries.map(entry => waitingRow(entry, list.asking === entry.body.request_id)).join('')}</div>`;
}

function _paintList() {
  const entries = waiting();
  const dialog = el('outboxDialog');
  // Nothing is waiting any more: the list has nothing to show.
  if (entries.length === 0 || state.locked === true) { closeList(); return; }
  keepFocus(el('outboxBody'), () => { el('outboxBody').innerHTML = listPage(entries, _list); });
  for (const control of el('outboxBody').querySelectorAll('button[data-act="send"]')) control.disabled = _list.busy;
  if (dialog.open !== true) dialog.showModal();
}

export function closeList() {
  _list.asking = null;
  _list.note = null;
  const dialog = el('outboxDialog');
  if (dialog.open === true) dialog.close();
  el('outboxBody').innerHTML = '';
}

export const sentText = count => (count === 1 ? WORDS.sent_one : fill(WORDS.sent_many, { count }));

// Send now on one entry. What happened is said in the list, where it is read.
async function _sendOne(id) {
  if (_list.busy) return;
  _list.busy = true;
  _list.note = null;
  _paintList();
  const result = await sendWaiting(id);
  _list.busy = false;
  _list.note = result.sent > 0 ? { tone: 'ok', text: sentText(result.sent) }
    : result.stopped !== null ? { tone: 'err', text: result.stopped.message }
    : result.refused > 0 ? { tone: 'err', text: WORDS.refused } : null;
  if (el('outboxDialog').open !== true) return;
  _paintList();
  // The line about it is at the top of the list.
  if (_list.note !== null) el('outboxDialog').scrollTop = 0;
}

export function initOffline() {
  el('gateOfflineIco').innerHTML = icon('info');
  el('staleIco').innerHTML = icon('info');
  paintGate();
  paintPill();

  el('outboxPill').addEventListener('click', () => { _list.asking = null; _list.note = null; _paintList(); });
  // One listener for the whole list: it is drawn again on every change.
  el('outboxDialog').addEventListener('click', e => {
    // A press on the dimmed page around the list closes it.
    if (e.target === el('outboxDialog')) { closeList(); return; }
    const b = e.target.closest('button');
    if (b === null) return;
    const { act, id } = b.dataset;
    if (act === 'close') { closeList(); return; }
    if (act === 'send') { _sendOne(id); return; }
    if (act === 'discard') { _list.asking = id; _list.note = null; _paintList(); return; }
    if (act === 'keep') { _list.asking = null; _paintList(); return; }
    if (act === 'yes') { _list.asking = null; discard(id); }
  });
  // Escape closes the list and nothing under it (core/nav.js listens on the document).
  el('outboxDialog').addEventListener('keydown', e => { if (e.key === 'Escape') e.stopPropagation(); });
  trapTab(el('outboxDialog'));
  el('outboxDialog').addEventListener('close', () => { _list.asking = null; _list.note = null; });

  // The outbox changed (kept, sent, discarded, refused).
  document.addEventListener('lg:outbox', () => {
    paintPill();
    if (el('outboxDialog').open === true) _paintList();
  });
}
