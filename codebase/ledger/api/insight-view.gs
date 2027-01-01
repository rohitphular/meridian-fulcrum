// =============================================================================
// LEDGER — Insights, one view at a time (since 0.45): view_insight.
//
// The screen shows ONE insight, chosen from a list, over one period. The
// answer carries the list of views, the list of periods, and for the view
// chosen a small tree of "nodes": the view itself and everything a click can
// drill into (a category's subcategories, a subcategory's transactions, one
// month's breakdown). So one request per view and period draws every level,
// and nothing is asked for on hover or on a click.
//
// A node is: a headline sentence that states the finding with its number, two
// to four key figures, one chart, and the same data as a table. Every number
// is sent twice: as a number (where a bar ends, how a column sorts) and as
// the text to show. The browser draws and sorts; it adds nothing up.
//
// A chart is one of three kinds:
//   hbar   ranked horizontal bars            items: [{ key, label, value, text, note, slot, drill, tip }]
//   donut  parts of a whole                  slices: the same, with center { label, text }
//   xy     columns and lines over the period series: [{ key, label, slot, type: bar | line | area }]
//                                            buckets: [{ key, label, sub, gap, gap_text, values, drill, tip }]
// `slot` is the place in the chart palette (0 to 5), never a colour; `drill`
// is the id of the node a click opens ('' for none); `tip` is what the
// pointer or the keyboard is told: { title, rows: [{ label, text, slot }], hint }.
//
// The figures are the ones view_insights works out (insightFacts_ in
// insights-core.gs): Home's own income, spending and left over, each amount at
// the rate of its own day or the latest earlier one. This file holds the
// shell, the pieces every view is built from and the list of transactions a
// drill ends in; the views are in insight-spending.gs, insight-time.gs and
// insight-changes.gs.
// =============================================================================

const INSIGHT_DEFAULT_VIEW = 'categories';
// Bars drawn in a ranked chart; the table under it lists every row.
const INSIGHT_BARS_SHOWN = 12;
// Transactions listed at the end of a drill.
const INSIGHT_ROWS_SHOWN = 200;
// Slices of a donut; what is left over is one last slice.
const INSIGHT_SLICES_SHOWN = 5;
// The palette slots (app/style/ledger-insights.css, .ch-s0 to .ch-s5).
const INSIGHT_SLOT_MAIN = 0, INSIGHT_SLOT_SECOND = 1, INSIGHT_SLOT_THIRD = 2, INSIGHT_SLOT_LINE = 3, INSIGHT_SLOT_SPEND = 4, INSIGHT_SLOT_REST = 5;   // 0 is also income, 2 debt, 4 spending: the same colour as everywhere else (0.96)

// The views offered, in the order of the list. `build` is given the facts and
// answers { root, nodes }.
function insightViews_() {
  return [
    { key: 'categories', label: 'Spending by category',          icon: 'tag',   build: insightCategoriesView_, description: 'What the money was spent on. Select a category to see what is in it, then a subcategory for its transactions.' },
    { key: 'flow',       label: 'Income and spending over time', icon: 'bars',  build: insightFlowView_,       description: 'What came in, what went out and what was left over. Select a column to see what that spending was.' },
    { key: 'year',       label: 'Year in review',                icon: 'calendar', build: insightYearView_, yearly: true, description: 'One calendar year: what came in and went out, how much debt was cleared, what it cost, and how net worth moved.' },
    { key: 'split',      label: 'Where the money went',          icon: 'users', build: insightSplitView_,      description: 'How much of the spending was essential, and who it was for.' },
    { key: 'beneficiaries', label: 'By beneficiary',             icon: 'user',  build: insightBeneficiariesView_, description: 'Who the spending was for. Select a beneficiary to see their categories, then a category for its transactions.' },
    { key: 'payees',     label: 'Top payees',                    icon: 'store', build: insightPayeesView_,     description: 'Who was paid the most. Select a payee for its transactions.' },
    { key: 'worth',      label: 'Net worth over time',           icon: 'layers',build: insightWorthView_,      description: 'What you owned minus what you owed. Select a point to see the accounts behind it.' },
    { key: 'debt',       label: 'Debt',                          icon: 'down',  build: insightDebtView_,       description: 'What you owe, what was repaid and what the debt cost in interest and fees.' },
    { key: 'changes',    label: 'What changed',                  icon: 'swap',  build: insightChangesView_,    description: 'Spending against the period of the same length just before: what rose and what fell.' },
  ];
}

// ── view_insight ──────────────────────────────────────────────────────────────

// Not cached, for view_insights' reason: every figure depends on the
// transactions, the rates and today. The app remembers the last answer per
// view and period, as it does for every screen.
function viewInsight_(params) {
  const display = settingValue_('display_currency');
  return { ok: true, data: buildInsightView_(textOf_(params.view), textOf_(params.span), display, todayText_()) };
}

// A view or a period the server does not offer (an older app's, a typed one)
// is answered with the default, as view_insights does for its period.
function buildInsightView_(viewKey, spanValue, display, today) {
  const views = insightViews_();
  const view = views.filter(function(entry) { return entry.key === viewKey; })[0] || views.filter(function(entry) { return entry.key === INSIGHT_DEFAULT_VIEW; })[0];
  const f = insightFacts_(spanValue, display, today, view.yearly === true);
  const built = f.empty ? { root: '', nodes: {} } : view.build(f);
  // Every value of a chart over the period is sent as its text as well, for the figure written over a column or a point.
  Object.keys(built.nodes).forEach(function(id) {
    const chart = built.nodes[id].chart;
    if (chart === null || chart.kind !== 'xy') return;
    chart.buckets.forEach(function(bucket) { bucket.texts = bucket.values.map(function(value) { return value === null ? '' : f.whole(value); }); });
  });
  return {
    title:            'Insights',
    sub:              insightSub_(f),
    display_currency: display,
    today:            today,
    view:             view.key,
    // The view the screen opens on (0.55): any other is a place below Insights, with its trail above the title.
    default_view:     INSIGHT_DEFAULT_VIEW,
    view_label:       'Show',
    views:            views.map(function(entry) { return { key: entry.key, label: entry.label, icon: entry.icon, description: entry.description, own_period: entry.yearly === true, selected: entry.key === view.key }; }),
    span:             f.span.value,
    span_label:       'Period',
    spans:            f.spans.map(function(entry) { return { value: entry.value, label: entry.label, selected: entry.value === f.span.value }; }),
    empty:            f.empty,
    empty_text:       'Nothing to show yet. Record a transaction and this page fills in: where the money goes, what is left over and how your net worth moves.',
    empty_icon:       INSIGHT_EMPTY_ICON,
    add_label:        NEW_TRANSACTION_TITLE,
    notes:            f.notes,
    root:             built.root,
    nodes:            built.nodes,
    words: {
      crumbs_label:  'Where you are',
      back_label:    'Back',
      table_title:   'The figures',
      sort_label:    'Sort by',
      sorted_up:     'smallest first',
      sorted_down:   'largest first',
      legend_label:  'What the colours stand for',
      keys_hint:     'Arrow keys move between the marks, Enter opens one, Escape goes back.',
      selected_text: 'Selected',
      // What is written before a number on a chart's axis, and after it: a currency's sign leads ("£1,500"),
      // gold's unit follows ("1,500 g", 0.58), each as moneyFormatter_ writes it.
      axis_prefix:   f.whole(0).replace(/\d.*$/, ''),
      axis_suffix:   f.whole(0).replace(/^.*\d/, ''),
    },
  };
}

// ── The pieces a view is built from ───────────────────────────────────────────

// A node with every field the screen reads; `fields` fills in what it has.
function insNode_(id, crumb, fields) {
  const node = { id: id, crumb: crumb, title: crumb, headline: '', sub: '', stats: [], tabs: [], chart: null, empty_text: '', empty_icon: '', suggest: [], notes: [], table: null };
  Object.keys(fields).forEach(function(key) { node[key] = fields[key]; });
  return node;
}

// One key figure of the strip.
function insStat_(label, text, note, tone) {
  return { label: label, text: text, note: note === undefined ? '' : note, tone: tone === undefined ? '' : tone };
}

// What a mark says when it is pointed at or reached with the keyboard.
function insTip_(title, rows, hint) {
  return { title: title, rows: rows.map(function(row) { return { label: row[0], text: row[1], slot: row.length > 2 ? row[2] : -1 }; }), hint: hint === undefined ? '' : hint };
}

// A cell: what it says, what it sorts by (a number, or text), and a tone.
function insCell_(text, sort, tone) {
  return { text: text, sort: sort === undefined ? text : sort, tone: tone === undefined ? '' : tone };
}

// A row of a table. `icon` is drawn before its name ('' or absent: none). `mark` is the chart mark it belongs to ('' for none) and
// `drill` the node a click opens; `slot` colours its swatch (-1: none).
function insRow_(key, cells, extra) {
  const row = { key: key, mark: key, drill: '', slot: -1, cells: cells };
  Object.keys(extra === undefined ? {} : extra).forEach(function(name) { row[name] = extra[name]; });
  return row;
}

// The table under a chart. `columns` is [label, numeric]; `sort` is
// [column, 'up' | 'down'], the order the rows are sent in.
function insTable_(caption, columns, rows, sort, foot, more) {
  return {
    caption: caption,
    columns: columns.map(function(column) { return { label: column[0], numeric: column[1] === true }; }),
    rows: rows,
    foot: foot === undefined ? null : foot,
    sort: { column: sort[0], dir: sort[1] },
    more_text: more === undefined ? '' : more,
  };
}

// The buckets of a chart over the period: one per piece, named as the cards
// name them. The year is written under the first month and every January.
function insBucket_(piece, i) {
  const option = insightPeriod_(piece);
  return { key: piece, label: option.tick, sub: option.unit !== 'month' ? option.tick_sub : i === 0 || piece.slice(5, 7) === '01' ? piece.slice(0, 4) : '', name: option.label, short: option.short_label };
}

// '+£12' and '−£12'; nothing in front of zero.
function insSigned_(f, amount) {
  return (amount > 0 ? '+' : amount < 0 ? '\u2212' : '') + f.whole(Math.abs(amount));
}

function insSum_(list, amountOf) {
  let total = 0;
  list.forEach(function(entry) { total += amountOf(entry); });
  return roundMoney_(total);
}

// Rows added up under a key: [{ key, label, amount, count, rows }], the
// largest first, then by name.
function insGroup_(rows, keyOf, labelOf, amountOf) {
  const found = {}, order = [];
  rows.forEach(function(row) {
    const key = keyOf(row);
    if (!Object.prototype.hasOwnProperty.call(found, key)) { found[key] = { key: key, label: labelOf(row), amount: 0, count: 0, rows: [] }; order.push(found[key]); }
    found[key].amount += amountOf === undefined ? row.amount : amountOf(row);
    found[key].count++;
    found[key].rows.push(row);
  });
  order.forEach(function(group) { group.amount = roundMoney_(group.amount); });
  return order.sort(function(a, b) { return b.amount - a.amount || a.label.toLowerCase().localeCompare(b.label.toLowerCase()); });
}

// ── The spending behind the figures ───────────────────────────────────────────

// Every spending transaction the sheet holds whose moment `pieceOf` places in
// a piece ('' for none), in the display currency at the rate of its own day:
// what Home counts as Spending, row by row. A row with no rate is left out,
// as it is from the totals (the note above the page says so).
function insightSpendRows_(f, pieceOf) {
  const has = function(object, key) { return Object.prototype.hasOwnProperty.call(object, key); };
  const payeeName = {};
  readPayees_().forEach(function(row) { payeeName[String(row.id)] = textOf_(row.name); });
  const rows = [];
  f.transactions.forEach(function(row) {
    const at = wallTimeText_(row.occurred_at);
    const piece = pieceOf(at);
    if (piece === '' || piece === undefined) return;
    const key = textOf_(row.subcategory_key);
    if (!has(f.categories, key) || textOf_(f.categories[key].kind_key) !== SPENDING_KIND) return;
    const account = has(f.accountOf, String(row.from_account_id)) ? f.accountOf[String(row.from_account_id)] : null;
    if (account === null) return;
    let amount;
    try { amount = roundMoney_(convert_(Number(row.from_amount) || 0, textOf_(account.currency_code), f.display, at.slice(0, 10))); }
    catch (error) { if (error.message !== 'no_rate') throw error; return; }
    const category = f.categories[key];
    const split = splitOf_(row, SPENDING_KIND, f.selfKey);
    const payee = textOf_(row.payee_id);
    rows.push({
      id: String(row.id), at: at, day: at.slice(0, 10), piece: piece, amount: amount,
      cat: textOf_(category.category_key), catLabel: textOf_(category.category_value), sub: key, subLabel: textOf_(category.subcategory_value),
      need: textOf_(category.necessity), payee: payee, payeeLabel: payee === '' ? '' : has(payeeName, payee) ? payeeName[payee] : 'A payee that was removed',
      description: textOf_(row.description), account: textOf_(account.name),
      parts: beneficiaryAmounts_(amount, split).map(function(part, i) { return { who: split[i].beneficiary_key, amount: part }; }),
    });
  });
  return rows;
}

// The pieces of the period the sheet still holds: a list of transactions can
// only be drawn for those. `pieceOf` places a moment in one of them.
function insightListed_(f) {
  const listed = {};
  f.listMonths.forEach(function(piece) { listed[piece] = true; });
  return {
    pieces: f.listMonths,
    partial: f.listMonths.length < f.months.length,
    pieceOf: function(at) { const piece = f.keyOf(at); return Object.prototype.hasOwnProperty.call(listed, piece) ? piece : ''; },
  };
}

// 'in Nov 2026', 'from Sep 2026 to Dec 2026', 'from 24 Nov to 23 Dec 2026', 'on 9 Dec 2026'.
function insIn_(pieces) {
  if (pieces.length === 0) return '';
  const range = insightRange_(pieces);
  return (range.indexOf(' to ') !== -1 ? 'from ' : pieces[0].length === 10 ? 'on ' : 'in ') + range;
}

// Said under a chart that covers fewer pieces than the period: the months
// that have left the sheet are kept as totals only.
function insightPartialNote_(f) {
  return 'This covers ' + insightRange_(f.listMonths) + ': the transactions of earlier months have left the sheet, and only their totals are kept.';
}

// The end of a drill: the transactions themselves. The chart is what they
// came to in each piece of the period; a row belongs to the column of its
// day. A row's `amount` is the part that counts here and `full` the whole
// transaction when that is more (a person's share of it). `subject` ends the
// headline: 'on Groceries', 'with Tesco', 'for Reena on Food'.
function insLeaf_(f, id, crumb, rows, pieces, subject) {
  const total = insSum_(rows, function(row) { return row.amount; });
  const sorted = rows.slice().sort(function(a, b) { return a.at < b.at ? 1 : a.at > b.at ? -1 : 0; });
  const shown = sorted.slice(0, INSIGHT_ROWS_SHOWN);
  const byAmount = rows.slice().sort(function(a, b) { return b.amount - a.amount || (a.at < b.at ? 1 : -1); });
  const largest = byAmount.length > 0 ? byAmount[0] : null;
  const drawn = {};
  byAmount.slice(0, INSIGHT_BARS_SHOWN).forEach(function(row) { drawn[row.id] = true; });
  const buckets = pieces.map(function(piece, i) {
    const bucket = insBucket_(piece, i);
    const inPiece = rows.filter(function(row) { return row.piece === piece; });
    const amount = insSum_(inPiece, function(row) { return row.amount; });
    return {
      key: piece, label: bucket.label, sub: bucket.sub, gap: false, gap_text: '', drill: '', values: [amount],
      tip: insTip_(bucket.name, [['Spent', f.whole(amount), INSIGHT_SLOT_MAIN], ['Transactions', String(inPiece.length)]]),
    };
  });
  return insNode_(id, crumb, {
    headline: countText_(rows.length, 'transaction', 'transactions') + ' ' + subject + ' came to ' + f.whole(total)
      + (rows.length > 1 ? ', ' + f.whole(roundMoney_(total / rows.length)) + ' each on average.' : '.'),
    stats: [
      insStat_('Spent', f.whole(total)),
      insStat_('Transactions', String(rows.length)),
      insStat_('Average', f.whole(rows.length === 0 ? 0 : roundMoney_(total / rows.length))),
      insStat_('Largest', largest === null ? '\u2013' : f.whole(largest.amount), largest === null ? '' : shortDay_(largest.day)),
    ],
    // Over one piece there is nothing to draw over time: the largest transactions are drawn instead.
    chart: pieces.length < 2 ? { kind: 'hbar', label: 'The largest transactions ' + subject, hint: '', diverging: false, items: byAmount.slice(0, INSIGHT_BARS_SHOWN).map(function(row) {
      const name = row.payeeLabel !== '' ? row.payeeLabel : row.description !== '' ? row.description : row.subLabel;
      return { key: row.id, label: name, value: row.amount, text: f.money(row.amount, f.display), note: insightDayWords_(row.day), slot: INSIGHT_SLOT_MAIN, drill: '',
        tip: insTip_(name, [['Spent', f.money(row.amount, f.display), INSIGHT_SLOT_MAIN], ['Date', shortDay_(row.day)], ['Category', row.subLabel]]) };
    }) }
      : { kind: 'xy', label: 'Spending ' + subject + ', ' + f.unit.by, hint: '', series: [{ key: 'spent', label: 'Spent', slot: INSIGHT_SLOT_MAIN, type: 'bar' }], buckets: buckets },
    table: insTable_('Transactions ' + subject, [['Date', false], ['Payee', false], ['Category', false], ['Amount', true]], shown.map(function(row) {
      const full = row.full === undefined ? row.amount : row.full;
      return insRow_(row.id, [
        insCell_(shortDay_(row.day), row.at),
        insCell_(row.payeeLabel === '' ? (row.description === '' ? '\u2013' : row.description) : row.payeeLabel + (row.description === '' ? '' : ' \u00b7 ' + row.description)),
        insCell_(row.subLabel),
        insCell_(f.money(row.amount, f.display) + (full === row.amount ? '' : ' of ' + f.money(full, f.display)), row.amount),
      ], { mark: pieces.length < 2 ? (drawn[row.id] === true ? row.id : '') : row.piece });
    }), [0, 'down'], undefined, sorted.length > shown.length ? 'The ' + shown.length + ' most recent of ' + sorted.length + ' transactions are listed.' : ''),
  });
}

// A ranked breakdown: one bar per group, the largest first, and the same
// groups as a table. `o` is { id, crumb, groups: [{ key, label, amount,
// count }], total, headline, column (the table's first heading), things (what
// the groups are, for the third figure: ['category', 'categories']), drillOf
// (group → node id or ''), hint, notes, counts (false: no Transactions column) }.
// Past INSIGHT_BARS_SHOWN the smaller groups are one last bar; the table
// still names each of them.
// What a ranked breakdown is called: "Food: spending by subcategory"; the view's own name when that already says it.
function insRankedName_(o) {
  const by = 'spending by ' + o.things[0];
  return o.crumb.toLowerCase() === by ? o.crumb : o.crumb + ': ' + by;
}

// The icon of what a ranked list is of (0.68, app-icons.gs), by the word for one of them; '' for what has none.
function insIcon_(f, things, key) {
  if (f.icons === undefined) f.icons = { category: categoryIcons_(f.categories), payee: payeeIcons_() };
  if (things[0] === 'subcategory') return subcategoryIcon_(f.categories, key);
  if (!Object.prototype.hasOwnProperty.call(f.icons, things[0])) return '';
  return Object.prototype.hasOwnProperty.call(f.icons[things[0]], key) ? f.icons[things[0]][key] : NO_ICON;
}

function insRanked_(f, o) {
  const groups = o.groups, total = o.total, counts = o.counts !== false;
  const top = groups.length > 0 ? groups[0] : null;
  const drawn = groups.slice(0, INSIGHT_BARS_SHOWN), folded = groups.slice(INSIGHT_BARS_SHOWN);
  const item = function(group) {
    const drill = o.drillOf(group);
    return {
      key: group.key, label: group.label, icon: insIcon_(f, o.things, group.key), value: group.amount, text: f.whole(group.amount), note: insightShare_(group.amount, total), slot: INSIGHT_SLOT_MAIN, drill: drill,
      tip: insTip_(group.label, [['Spent', f.whole(group.amount), INSIGHT_SLOT_MAIN], ['Share', insightShare_(group.amount, total)]].concat(counts ? [['Transactions', String(group.count)]] : []), drill === '' ? '' : o.hint),
    };
  };
  const items = drawn.map(item);
  if (folded.length > 0) {
    const rest = insSum_(folded, function(group) { return group.amount; });
    items.push({ key: '_rest', label: countText_(folded.length, 'smaller ' + o.things[0], 'smaller ' + o.things[1]), value: rest, text: f.whole(rest), note: insightShare_(rest, total), slot: INSIGHT_SLOT_REST, drill: '',
      tip: insTip_(countText_(folded.length, 'smaller ' + o.things[0], 'smaller ' + o.things[1]), [['Spent', f.whole(rest), INSIGHT_SLOT_REST], ['Share', insightShare_(rest, total)]], 'Each is named in the table.') });
  }
  const columns = [[o.column, false], ['Spent', true], ['Share', true]].concat(counts ? [['Count', true]] : []);
  return insNode_(o.id, o.crumb, {
    headline: o.headline,
    stats: [
      insStat_('Spent', f.whole(total)),
      insStat_('Largest', top === null ? '\u2013' : f.whole(top.amount), top === null ? '' : top.label + ' \u00b7 ' + insightShare_(top.amount, total)),
      insStat_(o.things[1].charAt(0).toUpperCase() + o.things[1].slice(1), String(groups.length)),
    ].concat(o.stats === undefined ? [] : o.stats),
    chart: { kind: 'hbar', label: insRankedName_(o), hint: items.some(function(entry) { return entry.drill !== ''; }) ? o.hint : '', diverging: false, items: items },
    notes: o.notes === undefined ? [] : o.notes,
    table: insTable_(insRankedName_(o), columns, groups.map(function(group, i) {
      return insRow_(group.key, [insCell_(group.label), insCell_(f.whole(group.amount), group.amount), insCell_(insightShare_(group.amount, total), total > 0 ? group.amount / total : 0)]
        .concat(counts ? [insCell_(String(group.count), group.count)] : []), { icon: insIcon_(f, o.things, group.key), mark: i < INSIGHT_BARS_SHOWN ? group.key : '_rest', drill: o.drillOf(group) });
    }), [1, 'down'], insRow_('_total', [insCell_('Total'), insCell_(f.whole(total), total), insCell_(total > 0 ? '100%' : '', 1)].concat(counts ? [insCell_(String(insSum_(groups, function(group) { return group.count; })))] : []))),
  });
}

// A view with nothing in it: the sentence, drawn where the chart would be.
function insBare_(id, crumb, text, extra) {
  return insNode_(id, crumb, Object.assign({ empty_text: text, empty_icon: INSIGHT_EMPTY_ICON }, extra === undefined ? {} : extra));
}
