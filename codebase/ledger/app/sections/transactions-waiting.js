import { state } from '../core/state.js';
import { el, esc } from '../core/utils.js';
import { chip } from '../core/ui.js';
import { waiting } from '../core/outbox.js';
import { WORDS, waitingWords } from '../core/offline.js';

// The new transactions that are waiting on this device to be sent (0.43), at
// the top of the Transactions list and marked as waiting: without them the
// list looked as if what had just been saved offline was lost. Each is shown
// as it was typed (core/offline.js draws the same entries in the header's
// list): the page knows no currency and no name, so nothing is formatted or
// looked up, and they are in no total. A press opens the list they can be
// sent or discarded from. The words are the page's own (WORDS): they are about
// the server being out of reach.

// One waiting entry as a row of the list.
export function waitingListRow(entry) {
  const { amount, words, when } = waitingWords(entry);
  return `<div class="row tap tx-wait" data-waiting="${esc(entry.body.request_id)}" role="button" tabindex="0" title="${esc(WORDS.waiting_open)}">`
    + chip('sync')
    + `<div class="body"><div class="t">${esc(words)}</div><div class="m">${esc(when === '' ? WORDS.waiting_line : when + ' \u00b7 ' + WORDS.waiting_line)}</div>`
    + `<div class="fl"><span class="badge ${entry.refused === '' ? 'warn' : 'neg'}">${esc(WORDS.waiting)}</span></div></div>`
    + `<div class="amt">${esc(amount)}</div></div>`;
}

// Everything that is waiting, under its own heading; '' when nothing is, and
// while the app is locked.
export function waitingBlock(entries = state.locked === true ? [] : waiting()) {
  if (entries.length === 0) return '';
  return `<div class="card tx-waiting" id="txWaiting"><div class="day"><span>${esc(WORDS.list_title)}</span><span>${esc(`${entries.length} ${WORDS.pill}`)}</span></div>`
    + entries.map(waitingListRow).join('') + '</div>';
}

// A press on a waiting row: the header's list of what is waiting opens.
export function openWaiting() {
  const pill = el('outboxPill');
  if (pill !== null && pill.hidden !== true) pill.click();
}

// True when this device says it has no connection.
export const offline = () => globalThis.navigator?.onLine === false;
