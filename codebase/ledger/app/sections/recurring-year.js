import { esc } from '../core/utils.js';
import { badge, chip } from '../core/ui.js';

// Part of Recurring (recurring.js): what the subscriptions take in a year
// (0.86), as the server worked it out. null when there are none.

export const subscriptionsReadable = part => part === null || (typeof part === 'object' && Array.isArray(part.rows));

// Shut until asked for; the total stands on its title.
export function subscriptionsCard(part, open) {
  if (part === null) return '';
  return `<details class="card fold" id="recYear"${open ? ' open' : ''}><summary>${esc(part.title)} ${badge(part.count_text)}</summary><p class="sub">${esc(part.text)}</p>`
    + `<div class="list">${part.rows.map(row => `<div class="row">${chip(row.icon)}<div class="body"><div class="t">${esc(row.name)}</div><div class="m">${esc(row.line)}</div></div><div class="amt">${esc(row.amount_text)}</div></div>`).join('')}</div></details>`;
}
