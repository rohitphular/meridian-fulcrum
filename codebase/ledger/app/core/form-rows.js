// Every row of a form is full (0.69): the last field of a row that is not
// takes what is left of it. A grid cannot say that of fields that come and go
// with what is chosen, so it is worked out from the grid itself after each
// draw and when the window changes. No form names its rows, and a new form
// needs nothing.

// How far each field reaches, from how far they would ([{ span, starts }] in order, `starts` for one that begins a
// row whatever stands before it) in a grid of `columns`: the span of each. Pure.
export function filledSpans(columns, fields) {
  const spans = fields.map(field => Math.min(field.span, columns));
  let used = 0;
  spans.forEach((span, i) => {
    if (used > 0 && (used + span > columns || fields[i].starts === true)) { spans[i - 1] += columns - used; used = 0; }
    used = (used + span) % columns;
  });
  if (used > 0) spans[spans.length - 1] += columns - used;
  return spans;
}

const _spanOf = (style, columns) => {
  const text = `${style.gridColumnStart} ${style.gridColumnEnd}`;
  if (/^1 -1$/.test(text)) return { span: columns, starts: true };
  return { span: Number(/span (\d+)/.exec(text)?.[1] ?? 1), starts: false };
};

export function fillRows(root = globalThis.document) {
  if (typeof root?.querySelectorAll !== 'function' || typeof globalThis.getComputedStyle !== 'function') return;
  for (const form of root.querySelectorAll('.form')) {
    const fields = [...form.children].filter(node => node.getClientRects().length > 0);
    for (const node of fields) node.style.gridColumn = '';
    // (A track that nothing stands in, of a grid that fits as many as it can, is 0px wide.)
    const columns = globalThis.getComputedStyle(form).gridTemplateColumns.split(' ').filter(track => parseFloat(track) > 0).length;
    if (columns < 2 || fields.length === 0) continue;
    const meant = fields.map(node => _spanOf(globalThis.getComputedStyle(node), columns));
    filledSpans(columns, meant).forEach((span, i) => { if (span !== Math.min(meant[i].span, columns)) fields[i].style.gridColumn = `span ${span}`; });
  }
}

globalThis.addEventListener?.('resize', () => fillRows());
