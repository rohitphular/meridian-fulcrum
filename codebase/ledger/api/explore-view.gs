// =============================================================================
// LEDGER — Explore (0.64): the screen's payload, view_explore. One measure over
// one period, grouped by one thing and narrowed by any others; every row opens
// into the next. Reads only; every choice, word and bar is worked out here.
// =============================================================================

const EXPLORE_TITLE = 'Explore';
const EXPLORE_DEFAULTS = { measure: 'spending', by: 'group', span: '6m' };
// Rows listed by name; the ones after them are one row, so the list always adds up to the total.
const EXPLORE_ROWS_SHOWN = 60;
// Transactions listed under a figure that has been narrowed.
const EXPLORE_LATEST_SHOWN = 10;

function viewExplore_(params) {
  const asked = params === undefined || params === null ? {} : params;
  const pick = function(list, value, fallback) { return list.filter(function(one) { return one.value === textOf_(value); })[0] || list.filter(function(one) { return one.value === fallback; })[0]; };
  const context = transactionListContext_(), display = context.display;
  const dims = exploreDims_(context), filters = exploreFilters_(asked, dims);
  const by = pick(dims, asked.by, EXPLORE_DEFAULTS.by), dated = /_/.test(textOf_(asked.span)) ? EXPLORE_CUSTOM : asked.span, span = pick(exploreSpans_(), dated, EXPLORE_DEFAULTS.span);
  // Only spending is shared out between people: by or for one of them there is nothing else to add up.
  const perPerson = by.value === 'person' || filters.some(function(filter) { return filter.dim.value === 'person'; });
  const measures = exploreMeasures_().filter(function(one) { return !perPerson || one.value === 'spending'; });
  const measure = pick(measures, asked.measure, EXPLORE_DEFAULTS.measure);
  const exact = function(pence) { return context.money(roundMoney_(pence / 100), display); };
  const whole = function(pence) { return context.money(roundMoney_(pence / 100), display, 0); };

  // ── The lines asked about ───────────────────────────────────────────────────
  const book = bookLines_(display), current = currentMonth_();
  const first = book.lines.reduce(function(least, line) { return least === '' || line.month < least ? line.month : least; }, '');
  const last = book.lines.reduce(function(most, line) { return line.month > most ? line.month : most; }, '');
  const cutoffDay = currentCutoff_(), dates = span.custom === true ? exploreDates_(textOf_(asked.span), cutoffDay, first) : null;
  const period = dates === null ? exploreMonths_(span, current, first, last) : { months: dates.months, before: dates.before === null ? [] : [dates.before.from.slice(0, 7), dates.before.to.slice(0, 7)] };
  // Its months there can be anything in: none before the first recorded, none still to come.
  const recorded = period.months.filter(function(month) { return (first === '' || month >= first) && month <= (last > current ? last : current); });
  const inside = function(months) {
    const wanted = {};
    months.forEach(function(month) { wanted[month] = true; });
    return book.lines.filter(function(line) { return wanted[line.month] === true; });
  };
  // By the day, a line of the sheet is in when its day is; one that has left it when its month is, whole by then.
  const between = function(days) {
    return book.lines.filter(function(line) { return line.day === undefined ? line.month + '-01' >= days.from && monthEnd_(line.month) <= days.to : line.day >= days.from && line.day <= days.to; });
  };
  const narrowed = function(lines) {
    return lines.filter(function(line) { return filters.every(function(filter) { return exploreKey_(filter.dim, line) === filter.key; }); });
  };
  const counts = function(line) { return measure.flows.indexOf(line.flow) !== -1 || measure.less.indexOf(line.flow) !== -1; };
  const lines = narrowed(dates === null ? inside(period.months) : between(dates)), counted = lines.filter(counts);
  // A chosen month, or a list by month, has no period before it to be set against.
  const compared = by.value !== 'month' && !filters.some(function(filter) { return filter.dim.value === 'month'; }) ? period.before : [];
  const past = compared.length === 0 ? [] : narrowed(dates === null ? inside(compared) : between(dates.before)), earlier = past.filter(counts);

  // ── The rows ────────────────────────────────────────────────────────────────
  const grouped = function(list) {
    const sums = {};
    list.forEach(function(line) { const key = exploreKey_(by, line); if (!Object.prototype.hasOwnProperty.call(sums, key)) sums[key] = []; sums[key].push(line); });
    Object.keys(sums).forEach(function(key) { sums[key] = explorePence_(sums[key], measure); });
    return sums;
  };
  const now = grouped(counted), then = grouped(earlier), of = function(sums, key) { return Object.prototype.hasOwnProperty.call(sums, key) ? sums[key] : 0; };
  // By month, a month with nothing in it is still a month.
  if (by.value === 'month' && counted.length > 0) {
    recorded.filter(function(month) { return !filters.some(function(filter) { return filter.dim.value === 'month'; }); }).forEach(function(month) { now[month] = of(now, month); });
  }
  const nameOf = function(dim, key) { return key === EXPLORE_NONE ? dim.none : dim.name(key); };
  const total = explorePence_(counted, measure), before = explorePence_(earlier, measure);
  const keys = Object.keys(now).concat(Object.keys(then).filter(function(key) { return !Object.prototype.hasOwnProperty.call(now, key); }));
  const all = keys.map(function(key) { return { key: key, name: nameOf(by, key), now: of(now, key), then: of(then, key) }; });
  all.sort(by.value === 'month' ? function(a, b) { return a.key < b.key ? 1 : -1; }
    : function(a, b) { return b.now - a.now || b.then - a.then || (a.name < b.name ? -1 : 1); });
  const shown = all.slice(0, EXPLORE_ROWS_SHOWN), rest = all.slice(EXPLORE_ROWS_SHOWN);
  const most = shown.reduce(function(size, row) { return Math.max(size, Math.abs(row.now)); }, 0);
  const next = exploreNext_(by, filters, dims);
  const isFiltered = filters.some(function(filter) { return filter.dim.value === by.value; });
  const change = function(pence) { return pence === 0 ? 'same' : (pence > 0 ? '+' : '') + exact(pence); };
  // A share of a total some rows take from means nothing.
  const shares = measure.less.length === 0 && total > 0;
  const rowOf = function(row, open) {
    const share = shares ? insightShare_(row.now, total) || '0%' : '';
    return { key: row.key, name: row.name, icon: row.key === EXPLORE_NONE || row.key === 'rest' ? NO_ICON : by.icon(row.key), amount: amountText_(roundMoney_(row.now / 100)), amount_text: exact(row.now),
      line: [share, compared.length === 0 ? '' : row.now === row.then ? 'same as before' : exact(Math.abs(row.now - row.then)) + (row.now > row.then ? ' more' : ' less') + ' than before'].filter(function(text) { return text !== ''; }).join(' \u00b7 '),
      cells: { share: share, before: exact(row.then), change: change(row.now - row.then) },
      bar: screenBar_(most === 0 ? 0 : Math.abs(row.now) / most * 100, row.now < 0 ? 'warn' : 'share', ''),
      // What a press asks for: this row as a filter, grouped by what comes next.
      open: open && !isFiltered ? { filter: by.value, by: next === '' ? by.value : next, label: next === '' ? 'Only ' + row.name : row.name + ', by ' + dims.filter(function(dim) { return dim.value === next; })[0].label.toLowerCase() } : null };
  };
  const rows = shown.map(function(row) { return rowOf(row, true); });
  if (rest.length > 0) {
    const sum = function(name) { return rest.reduce(function(amount, row) { return amount + row[name]; }, 0); };
    rows.push(rowOf({ key: 'rest', name: countText_(rest.length, 'other', 'others'), now: sum('now'), then: sum('then') }, false));
  }

  // ── What can be chosen ──────────────────────────────────────────────────────
  const list = function(options, chosen) { return options.map(function(one) { return { value: one.value, label: one.label, selected: one.value === chosen }; }); };
  // The values there are in this period with the other filters on, by name.
  const offered = dims.filter(function(dim) { return !filters.some(function(filter) { return filter.dim.value === dim.value; }); }).map(function(dim) {
    const seen = {};
    lines.filter(function(line) { return exploreMeasures_().some(function(one) { return one.flows.indexOf(line.flow) !== -1; }) && (dim.value !== 'person' || line.person !== ''); })
      .forEach(function(line) { seen[exploreKey_(dim, line)] = true; });
    const options = Object.keys(seen).map(function(key) { return { value: dim.value + '=' + key, label: nameOf(dim, key), key: key }; });
    options.sort(function(a, b) { return dim.value === 'month' ? (a.key < b.key ? 1 : -1) : (a.key === EXPLORE_NONE) !== (b.key === EXPLORE_NONE) ? (a.key === EXPLORE_NONE ? 1 : -1) : a.label.toLowerCase() < b.label.toLowerCase() ? -1 : 1; });
    return { key: dim.value, label: dim.label, by: dim.value === by.value ? exploreNext_(dim, filters, dims) || dim.value : by.value, options: options.map(function(one) { return { value: one.value, label: one.label }; }) };
  }).filter(function(entry) { return entry.options.length > 0; });

  // ── What is said about it ───────────────────────────────────────────────────
  // Only for the days this looks at: a period that begins after the cut-off is whole.
  const cutoff = cutoffDay.slice(0, 7), looked = period.before.concat(period.months)[0];
  // Some of the transactions behind the figure have left the sheet, so the ones here are not all of them.
  const partly = cutoff !== '' && period.months[0] < cutoff;
  const missing = missingRates_(lines.concat(past));
  const range = dates === null ? insightRange_(period.months) : exploreRange_(dates.from, dates.to);
  const rangeBefore = compared.length === 0 ? '' : dates === null ? insightRange_(compared) : exploreRange_(dates.before.from, dates.before.to);
  const notes = [dates !== null && dates.widened ? 'Days before ' + shortDay_(cutoffDay) + ' are kept as whole months, so this counts ' + range + '.' : '', book.gap_text !== '' && (span.all === true || looked < cutoff) ? book.gap_text : '',
    missing.length === 0 ? '' : 'There is no exchange rate for ' + missing.join(', ') + ' on some of these dates, so those amounts are left out.'].filter(function(text) { return text !== ''; });
  const months = recorded.length;
  const oneMonth = filters.some(function(filter) { return filter.dim.value === 'month'; });
  const bare = all.length === 0;
  const figures = bare ? [] : [screenStat_('total', measure.label, whole(total), { amount: amountText_(roundMoney_(total / 100)), note: range })];
  if (!bare && compared.length > 0) {
    figures.push(screenStat_('before', 'The period before', whole(before), { amount: amountText_(roundMoney_(before / 100)), note: rangeBefore }));
    figures.push(screenStat_('change', 'Change', total === before ? 'same' : (total > before ? '+' : '') + whole(total - before), { note: before > 0 && total !== before ? (insightShare_(Math.abs(total - before), before) + (total > before ? ' more' : ' less')) : '' }));
  }
  if (!bare && months > 1 && !oneMonth && (dates === null || dates.whole)) figures.push(screenStat_('average', 'A month', whole(Math.round(total / months)), { note: 'on average' }));

  // The transactions behind a figure that has been narrowed, of the days the sheet holds.
  const ids = {};
  if (filters.length > 0) counted.forEach(function(line) { if (line.id !== undefined) ids[line.id] = true; });
  const found = filters.length === 0 ? [] : matchingTransactions_(context, transactionFilter_({}, context), '').filter(function(entry) { return ids[String(entry.row.id)] === true; });

  const columns = [screenColumn_('name', by.label)]
    .concat(shares ? [screenColumn_('share', 'Share', { numeric: true })] : [])
    .concat(compared.length === 0 ? [] : [screenColumn_('before', 'Before', { numeric: true }), screenColumn_('change', 'Change', { numeric: true })])
    .concat([screenColumn_('amount', measure.label, { numeric: true }), screenColumn_('open', 'What it opens', { kind: 'actions' })]);
  return { ok: true, data: {
    title: EXPLORE_TITLE,
    sub:   screenFacts_([measure.label + ' by ' + by.label.toLowerCase(), range]),
    display_currency: display,
    measure: { label: 'Show',     value: measure.value, options: list(measures, measure.value) },
    by:      { label: 'Group by', value: by.value,      options: list(dims, by.value) },
    span:    { label: 'Period',   value: span.value,    options: list(exploreSpans_(), span.value) },
    // The two days of a custom period, to change; null for any other.
    dates:   dates === null ? null : { from: { label: 'From', value: dates.from }, to: { label: 'To', value: dates.to } },
    narrow:  { label: 'Filter',   prompt: 'Add a filter', groups: offered },
    filters: filters.map(function(filter) { return { key: filter.dim.value, value: filter.key, label: filter.dim.label + ': ' + nameOf(filter.dim, filter.key) }; }),
    remove_label: 'Remove this filter',
    figures: figures,
    how: screenHow_([
      { spending: 'Spending is everything spent, from an account or on a card, with the interest and fees added to loans.', in: 'Money in is income.',
        out: 'Money out is what you paid: spending, and repayments to a loan or a mortgage.', cost: 'Real cost is everything spent, with the interest and fees of loans, less income. It says most about one project.' }[measure.value],
      'Paying a card, moving money between your own accounts, investing and borrowing are not counted.',
      perPerson ? 'Only spending is shared out between beneficiaries, so it is all that can be shown for them.' : '',
      by.value === 'account' || filters.some(function(filter) { return filter.dim.value === 'account'; }) ? 'A repayment is under the account it was paid from. Interest is under the loan it was added to.' : '',
      compared.length === 0 ? '' : 'Before is the same number of ' + (dates === null || dates.whole ? 'months' : 'days') + ' just before: ' + rangeBefore + '.' + (dates !== null ? '' : period.months[period.months.length - 1] === current ? ' This month is not over yet.' : ''),
      'Each amount is in ' + display + ' at the rate of its own day.',
    ].filter(function(text) { return text !== ''; })),
    note:      notes.join(' '),
    note_link: missing.length > 0 ? ratesLink_() : null,
    list: { title: measure.label + ' by ' + by.label.toLowerCase(), columns: columns, rows: rows },
    latest: found.length === 0 ? null : { title: partly ? 'Newest transactions' : found.length > EXPLORE_LATEST_SHOWN ? 'Newest ' + EXPLORE_LATEST_SHOWN + ' of ' + found.length + ' transactions' : countText_(found.length, 'transaction', 'transactions'),
      rows: found.slice(0, EXPLORE_LATEST_SHOWN).map(function(entry) { return briefRow_(context, entry); }) },
    empty_text: filters.length > 0 ? 'Nothing here with these filters. Remove one, or choose a longer period.' : 'Nothing recorded in this period yet.',
    empty_icon: 'compass',
  } };
}
