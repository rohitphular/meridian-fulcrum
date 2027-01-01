import { LedgerAPI, LOST_ANSWERS } from '../core/api.js';
import { focusNext } from '../core/paint.js';
import { button, message, showMsg } from '../core/ui.js';
import { esc } from '../core/utils.js';
import { newRequestId } from './add.js';

// Confirm all (1.2): everything waiting to be confirmed, recorded in one
// press. The server says which they are, what is left out and why
// (`confirm_all`); the question lists them, and nothing is sent before its yes.

const _all = d => (d.confirm_all !== null && typeof d.confirm_all === 'object' && Array.isArray(d.confirm_all.items) ? d.confirm_all : null);

// The question is about one month: on another it is not open.
export const askingAll = (r, d) => _all(d) !== null && (r.asking ?? null) !== null && r.asking.month === d.month;

export function confirmAllBar(r, d) {
  const all = _all(d);
  if (all === null) return '';
  if (!askingAll(r, d)) return `<div class="rec-all">${button(all.label, { id: 'recAllAsk', iconName: all.icon })}</div>`;
  return `<div class="rec-all is-open" role="group" aria-label="${esc(all.ask)}"><p class="acc-ask">${esc(all.ask)}</p>`
    + `<ul>${all.items.map(item => `<li><span>${esc(item.name)}</span><small>${esc(item.day_text)}</small><b class="${esc(item.tone)}">${esc(item.amount_text)}</b></li>`).join('')}</ul>`
    + (all.left === '' ? '' : `<p class="mut">${esc(all.left)}</p>`)
    + (r.asking.error === '' ? '' : message('err', r.asking.error))
    + `<div class="ctl">${button(all.yes, { id: 'recAllYes', iconName: all.icon, variant: 'primary' })}${button(all.no, { id: 'recAllNo', iconName: 'x' })}</div></div>`;
}

const _sent = all => all.items.map(item => ({ id: item.id, date: item.date, updated_at: item.updated_at }));

// A question still open when the list comes back: it goes when there is nothing left to ask, and about another
// list it is another request, so an id that was used is never sent for something else.
export function settleAsking(r) {
  if ((r.asking ?? null) === null || r.status !== 'ok') return;
  if (!askingAll(r, r.data)) { r.asking = null; return; }
  const about = JSON.stringify(_sent(_all(r.data)));
  if (r.asking.about !== about) Object.assign(r.asking, { about, requestId: newRequestId() });
}

// Opens the question or puts it away. It takes the keyboard on No, and gives it back to the button that asked.
export function askAll(r, open) {
  r.asking = open ? { month: r.data.month, about: JSON.stringify(_sent(_all(r.data))), requestId: newRequestId(), error: '' } : null;
  focusNext(open ? '#recAllNo' : '#recAllAsk');
}

// Sends them. An answer that was lost keeps the question and its id: sent again it is still recorded once. What went
// wrong is said in the question and in a message, since the question may have nothing left to ask when it comes back.
export async function sendAll(r, again) {
  const asking = r.asking, all = _all(r.data);
  const response = await LedgerAPI.confirmRecurringAll(asking.month, _sent(all), asking.requestId);
  if (response.ok === true) {
    r.asking = null;
    focusNext('#view h1');
    showMsg(response.data.message, 'success');
  } else {
    asking.error = response.message;
    showMsg(response.message, 'warn');
    focusNext('#recAllNo');
    if (!LOST_ANSWERS.includes(response.error) && response.error !== 'recurring_confirm_stale') { again(); return; }
  }
  document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } }));
}
