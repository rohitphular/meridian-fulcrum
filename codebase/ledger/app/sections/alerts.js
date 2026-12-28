import { state } from '../core/state.js';
import { draw } from '../core/paint.js';
import { el } from '../core/utils.js';
import { pageHead, card, message, button, emptyState } from '../core/ui.js';
import { alertGroups, followItem, itemAt, loadAttention, shownAttention } from '../core/attention.js';

let _mount = null;

// The whole list of what needs attention (0.56), in the server's groups and
// words: the same answer the bell's drawer shows (core/attention.js), which
// asks for it. This screen asks only when the last question failed.
export function renderAlerts(mount) {
  _mount = mount;
  mount.innerHTML = `<div id="alertsRoot">${alertsPage(state.attention, shownAttention())}</div>`;
  _attachEvents();
}

export function alertsPage(attention, data) {
  if (data === null) {
    return pageHead('Alerts') + (attention.status === 'failed'
      ? card('', message('err', attention.message) + button('Try again', { id: 'alertsRetry', iconName: 'sync', variant: 'primary' }))
      : card('', '<p class="mut" role="status">Loading alerts…</p>'));
  }
  return pageHead(data.title, data.summary) + (data.count === 0 ? card('', emptyState('check', data.empty_text)) : alertGroups(data, 'card'));
}

function _attachEvents() {
  el('alertsRoot').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b === null) return;
    if (b.id === 'alertsRetry') { loadAttention(); _repaint(); return; }
    if (b.dataset.att !== undefined) followItem(itemAt(shownAttention(), b.dataset.index));
  });
}

// "Loading…" stands where the failure was; the answer redraws the screen (lg:attention, main.js).
function _repaint() {
  if (state.section === 'alerts' && _mount !== null) draw('alerts', renderAlerts, _mount);
}
