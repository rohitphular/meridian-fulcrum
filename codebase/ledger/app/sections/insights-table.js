// The table under a chart of Insights (0.45): the same figures, every row
// named, sortable by a click on a column's heading. The rows and what each
// cell sorts by are the server's; this only puts them in order and draws.
import { esc } from '../core/utils.js';
import { slotOf } from '../core/charts-bars.js';
import { icon } from '../core/ui.js';

// `rows` in the order of column `column`: 'up' is smallest first (A to Z),
// 'down' largest first. A cell with nothing to sort by (null) stays at the
// end either way; rows that tie keep the order they were sent in. Pure.
export function sortRows(rows, column, dir) {
  const way = dir === 'up' ? 1 : -1;
  const keyOf = row => row.cells[column]?.sort ?? null;
  return rows.map((row, index) => ({ row, index })).sort((a, b) => {
    const x = keyOf(a.row), y = keyOf(b.row);
    if (x === null || y === null) return x === y ? a.index - b.index : x === null ? 1 : -1;
    const order = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' });
    return order === 0 ? a.index - b.index : order * way;
  }).map(entry => entry.row);
}

// The order a click on column `column` asks for: the other way when it is
// the column already sorted by; else largest first for figures, A to Z for names.
export function nextSort(table, sort, column) {
  if (sort !== null && sort.column === column) return { column, dir: sort.dir === 'up' ? 'down' : 'up' };
  return { column, dir: table.columns[column]?.numeric === true ? 'down' : 'up' };
}

// The table. `sort` is { column, dir } or null for the server's own order;
// `selected` is the chart mark whose rows are marked. A row that opens
// something has a button in its first cell, so the keyboard reaches it.
export function insightTable(table, { sort = null, selected = '', words = {} } = {}) {
  if (table === null || typeof table !== 'object') return '';
  const order = sort ?? table.sort;
  const rows = sort === null ? table.rows : sortRows(table.rows, sort.column, sort.dir);
  const head = table.columns.map((column, i) => {
    const on = order.column === i;
    const way = on ? (order.dir === 'up' ? 'ascending' : 'descending') : 'none';
    return `<th scope="col"${column.numeric ? ' class="n"' : ''} aria-sort="${way}"><button type="button" class="ins-sort" data-sort="${i}" title="${esc(`${words.sort_label ?? ''} ${column.label}`.trim())}">`
      + `<span>${esc(column.label)}<i class="ins-arrow${on ? ' ' + esc(order.dir) : ''}" aria-hidden="true"></i></span></button></th>`;
  }).join('');
  // A table with three columns of words (a list of transactions) is too wide for a phone (0.58): there the third
  // column is hidden and its words stand under the second's instead (ledger-insights.css).
  const words3 = table.columns.length > 3 && table.columns.slice(0, 3).every(column => column.numeric !== true);
  const cellsOf = (row, plain) => row.cells.map((cell, i) => {
    const text = esc(cell.text);
    if (words3 && i === 1) return `<td class="${esc(cell.tone)}">${text}<small class="ins-under">${esc(row.cells[2]?.text ?? '')}</small></td>`;
    if (i > 0) return `<td class="${table.columns[i]?.numeric ? 'n ' : ''}${esc(cell.tone)}">${text}</td>`;
    const swatch = Number.isInteger(row.slot) && row.slot >= 0 ? `<i class="ch-sw ch-s${slotOf(row.slot)}"></i>` : '';
    return `<th scope="row"><div class="ins-name">${swatch}${typeof row.icon === 'string' && row.icon !== '' ? icon(row.icon) : ''}${!plain && row.drill !== '' ? `<button type="button" class="link ins-open" data-drill="${esc(row.drill)}">${text}</button>` : `<span>${text}</span>`}</div></th>`;
  }).join('');
  const body = rows.map(row => `<tr data-row="${esc(row.key)}" data-mark="${esc(row.mark)}"${row.drill === '' ? '' : ` data-drill="${esc(row.drill)}"`}`
    + ` class="${row.mark !== '' && row.mark === selected ? 'sel' : ''}${row.drill === '' ? '' : ' drill'}">${cellsOf(row, false)}</tr>`).join('');
  const foot = table.foot === null || table.foot === undefined ? '' : `<tfoot><tr>${cellsOf(table.foot, true)}</tr></tfoot>`;
  return `<div class="scroll" tabindex="0" role="region" aria-label="${esc(table.caption)}"><table class="ins-table${words3 ? ' ins-words' : ''}"><caption class="vh">${esc(table.caption)}</caption>`
    + `<thead><tr>${head}</tr></thead><tbody>${body}</tbody>${foot}</table></div>`
    + (table.more_text === '' ? '' : `<p class="hint ins-more">${esc(table.more_text)}</p>`);
}
