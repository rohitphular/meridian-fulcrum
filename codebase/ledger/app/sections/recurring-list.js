import { confirmAllBar } from './recurring-confirm-all.js';
import { menuShown, detailsShown, withDots } from '../core/row-menu.js';
import { esc } from '../core/utils.js';
import { badge, badges, button, groupHead, icon, kindChip, listColumns, recordCells, recordHead, rowFacts } from '../core/ui.js';

// The rows of Recurring (0.99), exactly as view_recurring sends them: the
// month's items in the server's groups, and everything that is set up. A row
// is a name, its account and its amount; pressed, it says the rest. Its dots
// hold what can be done with it. Nothing is worked out here.

const _list = value => (Array.isArray(value) ? value : []);

// Open as it was left, else as the server says; a row that is open (a link to it) is never behind a closed group.
export const groupShown = (r, group) => r.groups?.[group.key] ?? (group.open === true || group.rows.includes(r.open));

export function recurringList(r, d) {
  const head = recordHead(d), rowOf = key => d.rows.find(row => row.key === key);
  // (An answer kept from before the groups is one plain list.)
  const body = !Array.isArray(d.groups) ? d.rows.map(row => _row(row, r, d)).join('')
    : d.groups.map(group => {
      const open = groupShown(r, group);
      return groupHead(group, open) + (open && d.confirm_all?.group === group.key ? confirmAllBar(r, d) : '') + (open ? group.rows.map(rowOf).filter(row => row !== undefined).map(row => _row(row, r, d)).join('') : '');
    }).join('');
  return `<div class="list rec-list${listColumns(d).length < 2 ? '' : ' rt rt-recurring'}">${head}${body}</div>`;
}

function _acts(keys, d, id) {
  return d.actions.filter(action => keys.includes(action.key)).map(action => button(action.label, { iconName: action.icon, data: { act: action.key, id } })).join('');
}

// What can be done with one occurrence beside Confirm (the server's `acts`:
// skip it, or expect it again), each naming the recurring transaction and the day.
export function occurrenceActs(row) {
  return _list(row.acts).filter(act => act !== null && typeof act === 'object' && typeof act.key === 'string' && typeof act.label === 'string')
    .map(act => button(act.label, { iconName: typeof act.icon === 'string' ? act.icon : '', data: { act: act.key, id: row.id, date: row.date } })).join('');
}

// One expected item. Confirm, on a row that is due, stands beside it without a
// tap: on a phone a round tick where the others have their date.
function _row(row, r, d) {
  const menu = menuShown(r, row.key), details = detailsShown(r, row.key), flag = row.flag === undefined ? row.badge : row.flag;
  const item = d.all.items.find(one => one.id === row.id);
  const show = row.show !== null && typeof row.show === 'object' && typeof row.show.label === 'string' ? button(row.show.label, { iconName: row.show.icon, data: { show: row.key } }) : '';
  const all = menu ? occurrenceActs(row) + show + (item === undefined ? '' : _acts(item.actions, d, row.id)) : '';
  const small = row.end_small ?? row.small_text, due = row.confirm !== null;
  return `<div class="rec-item${r.open === row.key ? ' open' : ''}${due ? ' is-due' : ''}">`
    + withDots(`<div class="row tap${r.open === row.key ? ' open' : ''}" data-open="${esc(row.key)}" role="button" tabindex="0" aria-expanded="${details}">`
    + `<span class="datechip" title="${esc(row.day_label)}"><b>${esc(row.day)}</b>${esc(row.month_short)}</span>`
    + `<div class="body"><div class="t">${esc(row.name)}${flag === null ? '' : ' ' + badge(flag.label, flag.tone)}</div><div class="m">${due ? `<span class="rec-d">${esc(row.day)} ${esc(row.month_short)} \u00b7 </span>` : ''}${esc(row.short ?? row.line)}</div>${recordCells(row, listColumns(d))}</div>`
    + `<div class="amt ${esc(row.tone)}">${esc(row.amount_text)}${small === '' ? '' : `<small>${esc(small)}</small>`}</div><span class="more">${icon('more')}</span></div>`
    + (!due ? '' : `<div class="row-acts due">${button(row.confirm.label, { iconName: row.confirm.icon, data: { confirm: row.key }, name: `${row.confirm.label} ${row.name}` })}</div>`), row.name, row.key, menu)
    + (details ? rowFacts(row.facts) + (typeof row.note === 'string' && row.note !== '' ? `<p class="row-note">${esc(row.note)}</p>` : '') : '')
    + (all === '' ? '' : `<div class="row-acts">${all}</div>`) + '</div>';
}

// One of everything that is set up, whether or not it falls in this month.
export function itemRow(item, r, d) {
  const key = 'all:' + item.id, menu = menuShown(r, key), details = detailsShown(r, key), flags = badges(item.flags);
  return withDots(`<div class="row tap${r.open === key ? ' open' : ''}" data-open="${esc(key)}" role="button" tabindex="0" aria-expanded="${details}">`
    + kindChip(item.icon, { key: item.kind_key, label: item.kind_value, icon: item.kind_icon })
    + `<div class="body"><div class="t">${esc(item.name)}${flags === '' ? '' : ' ' + flags}</div><div class="m">${esc(item.short ?? item.line)}</div></div>`
    + `<div class="amt ${esc(item.tone)}">${esc(item.amount_text)}</div><span class="more">${icon('more')}</span></div>`, item.name, key, menu)
    + (details ? rowFacts(item.facts) : '') + (menu ? `<div class="row-acts">${_acts(item.actions, d, item.id)}</div>` : '');
}
