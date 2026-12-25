import { esc } from '../core/utils.js';

// The Transactions list in columns (0.43): the words over them, a row's cells,
// and the small print under its amount. Markup only. Which columns there are,
// what they are called and what stands in each is the server's
// (view_transactions: `columns`, and each row's `cells`); the stylesheet
// decides by the width of the window whether a row is read across in columns
// or stacked as title, line and amount.

// The words over the columns a wide window draws the list in (0.43), as the
// server lists them. The first stands over a row's title, the last over its
// amount, the ones between over the row's cells of the same key. Drawn only
// from a server that sends them; a narrow window keeps it out of sight and
// reads each row as title, line and amount. `tick` leaves room for a
// selection's tick boxes.
export function columnHead(data, tick = false) {
  const columns = listColumns(data);
  if (columns.length < 2) return '';
  const between = columns.slice(1, -1);
  return `<div class="tx-cols${tick ? ' pick' : ''}" aria-hidden="true"><span class="tx-cols-b"><span>${esc(columns[0].label)}</span>${between.map(column => `<span>${esc(column.label)}</span>`).join('')}</span>`
    + `<span class="tx-cols-a">${esc(columns[columns.length - 1].label)}</span></div>`;
}

// The columns as the server sends them, or none.
export function listColumns(data) {
  const columns = Array.isArray(data?.columns) ? data.columns : [];
  return columns.every(column => column !== null && typeof column === 'object' && typeof column.key === 'string' && typeof column.label === 'string') ? columns : [];
}

// A row's cells for the columns between the first and the last, and the line
// under its title on a wide window. '' for a row that carries no cells: it
// reads as title and line at every width. `tag` is the element they are made
// of (a selection's row is a label, which holds no div).
export function rowCells(row, columns, tag = 'div') {
  const cells = row.cells;
  if (cells === null || typeof cells !== 'object' || columns.length < 2) return '';
  const text = key => (typeof cells[key] === 'string' ? cells[key] : '');
  return `<${tag} class="m tx-d">${esc(text('detail'))}</${tag}>`
    + columns.slice(1, -1).map(column => `<${tag} class="tx-c">${esc(text(column.key))}</${tag}>`).join('');
}

// The small print under a row's amount: what arrived in the other currency
// when two accounts differ, and about what the amount was in the display
// currency (0.43). Both are the server's words.
const _small = text => (typeof text === 'string' && text !== '' ? `<small>${esc(text)}</small>` : '');
export function amountNotes(row) {
  return `${row.small_text === '' ? '' : `<small>${esc(row.small_text)}</small>`}${_small(row.converted_text)}`;
}
