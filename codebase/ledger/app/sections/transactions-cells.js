import { esc } from '../core/utils.js';
import { recordHead } from '../core/ui.js';

// The Transactions list in columns (0.43): the words over them, a row's cells,
// and the small print under its amount. Markup only. Which columns there are,
// what they are called and what stands in each is the server's
// (view_transactions: `columns`, and each row's `cells`); the stylesheet
// decides by the width of the window whether a row is read across in columns
// or stacked as title, line and amount.

// The table itself is the shared one (_shared/records.js, 0.46).
export { listColumns, recordCells as rowCells } from '../core/ui.js';
// The words over the columns; `tick` leaves room for the tick boxes while rows are being selected.
export const columnHead = (data, tick = false) => recordHead(data, { tick });

// The small print under a row's amount: what arrived in the other currency
// when two accounts differ, and about what the amount was in the display
// currency (0.43). Both are the server's words.
const _small = text => (typeof text === 'string' && text !== '' ? `<small>${esc(text)}</small>` : '');
export function amountNotes(row) {
  return `${row.small_text === '' ? '' : `<small>${esc(row.small_text)}</small>`}${_small(row.converted_text)}`;
}
