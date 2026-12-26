// The one table of records (0.46), generalised from the Transactions list of
// 0.43: every list of records is drawn with it. Which columns there are, what
// they are called and what stands in each is the server's (`columns`, and each
// row's `cells`); the stylesheet decides by the width of the window whether a
// row is read across in columns (from 1280px, under a row of headings) or
// stacked as title, line and amount (a phone). Markup only.
//
// A column is { key, label, kind?, numeric? }. By position: the first column
// stands over a row's title and the last over what ends the row (its amount,
// or a bar); the ones between stand over the row's cells of the same key.
// Two kinds are set apart: `lead` (before the first: it stands over the row's
// tile, the date of a recurring transaction) and `actions` (after the last:
// room for what can be done with a row; its label is for a screen reader).
// A cell is a string, or { text, tone } for a badge.
import { esc } from './utils.js';
import { badge } from './components.js';

// The columns as the server sends them, or none.
export function listColumns(data) {
  const columns = Array.isArray(data?.columns) ? data.columns : [];
  return columns.every(column => column !== null && typeof column === 'object' && typeof column.key === 'string' && typeof column.label === 'string') ? columns : [];
}

// The columns by what they stand over.
export function columnParts(columns) {
  const lead = columns.find(column => column.kind === 'lead') ?? null;
  const actions = columns.find(column => column.kind === 'actions') ?? null;
  const main = columns.filter(column => column !== lead && column !== actions);
  return { lead, actions, main, between: main.slice(1, -1) };
}

// The words over the columns. Drawn only from a server that sends at least a
// first and a last column; a narrow window keeps it out of sight. `tick`
// leaves room for a selection's tick boxes. A column the server marks `sort`
// has a button for its heading (data-sort is its key); `sort` is the order on
// screen, { key, dir: 'up' | 'down' }, or null for the server's own.
export function recordHead(data, { tick = false, sort = null } = {}) {
  const { lead, actions, main, between } = columnParts(listColumns(data));
  if (main.length < 2) return '';
  const words = data?.sort_words !== null && typeof data?.sort_words === 'object' ? data.sort_words : {};
  const said = text => (typeof text === 'string' ? text : '');
  const word = column => {
    const cls = column.numeric === true ? ' class="n"' : '';
    if (column.sort !== true) return `<span${cls}>${esc(column.label)}</span>`;
    const on = sort !== null && sort.key === column.key;
    // The way the list is in order is said in words too, the server's (`sort_words`): the arrow alone is not read out.
    const way = on ? said(sort.dir === 'up' ? words.up : words.down) : '';
    return `<span${cls}><button type="button" class="rt-sort" data-sort="${esc(column.key)}" aria-pressed="${on}"${said(words.label) === '' ? '' : ` title="${esc(`${words.label} ${column.label}`)}"`}>${esc(column.label)}`
      + `${way === '' ? '' : `<span class="vh">, ${esc(way)}</span>`}<i class="rt-arrow${on ? ' ' + (sort.dir === 'up' ? 'up' : 'down') : ''}" aria-hidden="true"></i></button></span>`;
  };
  const sortable = main.some(column => column.sort === true);
  return `<div class="rt-head${tick ? ' pick' : ''}${lead === null ? '' : ' has-lead'}"${sortable ? '' : ' aria-hidden="true"'}>${lead === null ? '' : `<span class="rt-head-l">${esc(lead.label)}</span>`}`
    + `<span class="rt-head-b">${word(main[0])}${between.map(word).join('')}</span>`
    + `<span class="rt-head-a">${word(main[main.length - 1])}</span>`
    + (actions === null ? '' : `<span class="rt-head-x"><span class="vh">${esc(actions.label)}</span></span>`) + '</div>';
}

// One cell: its words, or a badge in the server's tone.
function _cell(cell) {
  if (typeof cell === 'string') return esc(cell);
  if (cell !== null && typeof cell === 'object' && typeof cell.text === 'string') return typeof cell.tone === 'string' ? badge(cell.text, cell.tone) : esc(cell.text);
  return '';
}

// A row's cells for the columns between the first and the last, and the line
// under its title on a wide window (`detail`). '' for a row that carries no
// cells: it reads as title and line at every width. `tag` is the element they
// are made of (a selection's row is a label, which holds no div).
export function recordCells(row, columns, tag = 'div') {
  const cells = row?.cells;
  const { main, between } = columnParts(columns);
  if (cells === null || typeof cells !== 'object' || main.length < 2) return '';
  return `<${tag} class="m rt-d">${_cell(cells.detail ?? '')}</${tag}>`
    + between.map(column => `<${tag} class="rt-c${column.numeric === true ? ' n' : ''}">${_cell(cells[column.key] ?? '')}</${tag}>`).join('');
}

// `rows` in the order a heading asks for: by each row's `sort[key]` (a number
// or a word, the server's), 'up' smallest first. A row with nothing to sort
// by stays at the end either way; rows that tie keep the order they were sent
// in. With no order asked for, the server's own. Pure.
export function sortRecords(rows, sort) {
  if (sort === null || typeof sort !== 'object' || typeof sort.key !== 'string') return rows;
  const way = sort.dir === 'up' ? 1 : -1;
  const keyOf = row => row?.sort?.[sort.key] ?? null;
  return rows.map((row, index) => ({ row, index })).sort((a, b) => {
    const x = keyOf(a.row), y = keyOf(b.row);
    if (x === null || y === null) return x === y ? a.index - b.index : x === null ? 1 : -1;
    const order = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' });
    return order === 0 ? a.index - b.index : order * way;
  }).map(entry => entry.row);
}

// The order a press on a heading asks for: the other way when it is the
// column already sorted by; else largest first for figures, A to Z for words.
export function nextSort(columns, sort, key) {
  if (sort !== null && sort.key === key) return { key, dir: sort.dir === 'up' ? 'down' : 'up' };
  return { key, dir: columns.find(column => column.key === key)?.numeric === true ? 'down' : 'up' };
}
