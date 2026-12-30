// =============================================================================
// LEDGER — Insights, "What changed" (since 0.45): spending in the period
// against the period of the same length just before it, category by category.
// What rose is drawn to the right of the line and what fell to the left.
//
// The period before:
//   a period of days    the same number of days, ending the day before it begins
//   Last month          the calendar month before that one
//   a period of months  the same number of months, just before the first
// It is worked out from the sheet while the sheet holds it, and from the
// monthly report for a month that has left it (categories only). When it lies
// before the first record there is nothing to compare with, and the view says
// so and offers a shorter period that has one.
// =============================================================================

// The pieces of the period before, as { pieces (months, or one piece of days),
// from, to, words (after "than in"), range }.
function insightBefore_(f) {
  const months = f.months;
  const from = insightPeriod_(months[0]).from, to = insightPeriod_(months[months.length - 1]).to;
  if (!f.short) {
    const pieces = [];
    let month = months[0];
    for (let n = 0; n < months.length; n++) { month = previousMonth_(month); pieces.unshift(month); }
    return { pieces: pieces, from: pieces[0] + '-01', to: monthEnd_(pieces[pieces.length - 1]), words: pieces.length === 1 ? monthOption_(pieces[0]).label : 'the ' + pieces.length + ' months before', range: insightRange_(pieces) };
  }
  if (f.span.value === 'last_month') {
    const month = previousMonth_(from.slice(0, 7));
    return { pieces: [month], from: month + '-01', to: monthEnd_(month), words: monthOption_(month).label, range: monthOption_(month).short_label };
  }
  const days = daysBetween_(from, to) + 1;
  const first = insightDayPlus_(from, -days), last = insightDayPlus_(from, -1);
  return { pieces: [first + '/' + last], from: first, to: last, words: 'the ' + days + ' days before', range: insightDayRange_(first, last) };
}

// A month's spending by category from the monthly report: { spending, groups }
// or null when there is none that can be used.
function insightReportMonth_(f, month) {
  if (!Object.prototype.hasOwnProperty.call(f.monthly, month)) return null;
  const payload = f.monthly[month].payload;
  if (reportCurrency_(payload, f.display).mismatch || reportAmount_(payload.spending) === null) return null;
  const groups = {};
  (Array.isArray(payload.categories) ? payload.categories : []).forEach(function(entry) {
    if (!isPlainObject_(entry) || textOf_(entry.key) === '' || reportAmount_(entry.amount) === null) return;
    groups[textOf_(entry.key)] = { label: textOf_(entry.label) === '' ? textOf_(entry.key) : textOf_(entry.label), amount: reportAmount_(entry.amount) };
  });
  return { spending: reportAmount_(payload.spending), groups: groups };
}

function insightChangesView_(f) {
  const has = function(object, key) { return Object.prototype.hasOwnProperty.call(object, key); };
  const nodes = {}, root = 'changes', crumb = 'What changed';
  const whole = f.whole, months = f.months;
  const before = insightBefore_(f);
  const range = insightRange_(months);

  // Where the records begin: nothing before that day can be compared with.
  let firstDay = '';
  f.transactions.forEach(function(row) { const day = transactionDay_(row); if (day !== '' && (firstDay === '' || day < firstDay)) firstDay = day; });
  const reported = before.pieces.some(function(piece) { return piece.length === 7 && insightReportMonth_(f, piece) !== null; });
  const inSheet = function(piece) { return f.inSheet(piece.slice(0, 7)); };
  const usable = before.pieces.every(function(piece) { return inSheet(piece) || (piece.length === 7 && insightReportMonth_(f, piece) !== null); });
  if ((firstDay === '' || before.to < firstDay) && !reported) {
    // A shorter period whose "before" has records in it, the longest first.
    const offers = f.spans.filter(function(span) { return span.days > 0 && span.value !== f.span.value; }).map(function(span) {
      const range = insightDays_(span, f.today);
      const start = span.value === 'last_month' ? previousMonth_(range.from.slice(0, 7)) + '-01' : insightDayPlus_(range.from, -(daysBetween_(range.from, range.to) + 1));
      return { span: span, start: start };
    }).filter(function(offer) { return firstDay !== '' && offer.start >= firstDay; }).sort(function(a, b) { return a.start < b.start ? -1 : 1; }).slice(0, 2);
    nodes[root] = insBare_(root, crumb, 'Nothing to compare with yet. This sets ' + range + ' against ' + before.words + ' (' + before.range + ')'
      + (firstDay === '' ? ', and nothing is recorded.' : ', and your records start on ' + shortDay_(firstDay) + '.')
      + (offers.length > 0 ? ' A shorter period can be compared:' : ''), { suggest: offers.map(function(offer) { return { span: offer.span.value, label: offer.span.label }; }) });
    return { root: root, nodes: nodes };
  }
  if (!usable) {
    nodes[root] = insBare_(root, crumb, 'There are no figures for ' + before.words + ' (' + before.range + '): they have left the sheet and there is no report for them. Sync from your machine to bring them back.');
    return { root: root, nodes: nodes };
  }

  // This period: the totals of the flows (a month from a report included), and its rows while they are in the sheet.
  const listed = insightListed_(f);
  const nowRows = insightSpendRows_(f, listed.pieceOf);
  const now = {};
  let nowTotal = 0;
  f.known.forEach(function(flow) {
    nowTotal += flow.spending;
    Object.keys(flow.groups).forEach(function(key) {
      if (!has(now, key)) now[key] = { label: flow.groups[key].label, amount: 0 };
      now[key].amount += flow.groups[key].amount;
      if (flow.source === 'sheet') now[key].label = flow.groups[key].label;
    });
  });
  nowTotal = roundMoney_(nowTotal);

  // The period before: rows from the sheet, totals from the report for a month that has left it.
  const wanted = {};
  before.pieces.filter(inSheet).forEach(function(piece) { wanted[piece] = true; });
  const pieceOfBefore = before.pieces.length === 1 && before.pieces[0].length !== 7
    ? function(at) { const day = at.slice(0, 10); return day >= before.from && day <= before.to && has(wanted, before.pieces[0]) ? before.pieces[0] : ''; }
    : function(at) { return has(wanted, at.slice(0, 7)) ? at.slice(0, 7) : ''; };
  const beforeRows = insightSpendRows_(f, pieceOfBefore);
  const was = {};
  let beforeTotal = insSum_(beforeRows, function(row) { return row.amount; });
  beforeRows.forEach(function(row) {
    if (!has(was, row.cat)) was[row.cat] = { label: row.catLabel, amount: 0 };
    was[row.cat].amount += row.amount;
  });
  before.pieces.filter(function(piece) { return !inSheet(piece); }).forEach(function(piece) {
    const report = insightReportMonth_(f, piece);
    beforeTotal += report.spending;
    Object.keys(report.groups).forEach(function(key) {
      if (!has(was, key)) was[key] = { label: report.groups[key].label, amount: 0 };
      was[key].amount += report.groups[key].amount;
    });
  });
  beforeTotal = roundMoney_(beforeTotal);
  // Subcategories can be compared only when both periods are rows of the sheet.
  const detailed = !listed.partial && before.pieces.every(inSheet);

  // One level of the comparison: `entries` is [{ key, label, now, before }].
  const level = function(id, name, entries, nowSum, beforeSum, things, column, drillOf, hint, extraNotes) {
    const list = entries.map(function(entry) { return { key: entry.key, label: entry.label, now: roundMoney_(entry.now), before: roundMoney_(entry.before), change: roundMoney_(entry.now - entry.before) }; })
      .filter(function(entry) { return entry.now !== 0 || entry.before !== 0; })
      .sort(function(a, b) { return b.change - a.change || a.label.toLowerCase().localeCompare(b.label.toLowerCase()); });
    const ups = list.filter(function(entry) { return entry.change > 0; }), downs = list.filter(function(entry) { return entry.change < 0; });
    const half = INSIGHT_BARS_SHOWN / 2;
    const drawn = ups.slice(0, Math.max(half, INSIGHT_BARS_SHOWN - downs.length)).concat(downs.slice(-Math.max(half, INSIGHT_BARS_SHOWN - ups.length)));
    const drawnKey = {};
    drawn.forEach(function(entry) { drawnKey[entry.key] = true; });
    const diff = roundMoney_(nowSum - beforeSum);
    const lead = ups.length > 0 && diff >= 0 ? ups[0] : downs.length > 0 ? downs[downs.length - 1] : ups.length > 0 ? ups[0] : null;
    const subject = id === root ? 'You spent ' : whole(nowSum) + ' went on ' + name + ': ';
    // (Under half a percent is "under 1%", never "0%" beside a difference that is not nothing.)
    const percent = beforeSum > 0 ? (Math.round(Math.abs(diff) / beforeSum * 100) === 0 ? 'under 1%' : Math.round(Math.abs(diff) / beforeSum * 100) + '%') : '';
    return insNode_(id, name, {
      headline: (diff === 0 ? (id === root ? 'You spent the same as in ' + before.words + ': ' + whole(nowSum) + '.' : subject + 'the same as in ' + before.words + '.')
        : subject + whole(Math.abs(diff)) + (diff > 0 ? ' more' : ' less') + ' than in ' + before.words + (id === root ? ': ' + whole(nowSum) + ' against ' + whole(beforeSum) + '.' : ' (' + whole(beforeSum) + ').'))
        + (lead === null || list.length < 2 ? '' : ' ' + lead.label + (lead.change > 0 ? ' rose' : ' fell') + ' the most (' + insSigned_(f, lead.change) + ').'),
      sub: 'This period is ' + range + '; before is ' + before.range + '.',
      stats: [
        insStat_('This period', whole(nowSum)),
        insStat_('Before', whole(beforeSum), before.range),
        insStat_('Difference', diff === 0 ? 'No change' : insSigned_(f, diff), percent === '' || diff === 0 ? '' : percent + (diff > 0 ? ' more' : ' less')),
      ].concat(lead === null ? [] : [insStat_(lead.change > 0 ? 'Rose the most' : 'Fell the most', insSigned_(f, lead.change), lead.label)]),
      chart: drawn.length === 0 ? null : {
        kind: 'hbar', label: name + ': change in spending by ' + things[0] + ', against ' + before.words, hint: drawn.some(function(entry) { return drillOf(entry) !== ''; }) ? hint : '', diverging: true,
        items: drawn.map(function(entry) {
          const slot = entry.change > 0 ? INSIGHT_SLOT_SECOND : INSIGHT_SLOT_MAIN;
          return { key: entry.key, label: entry.label, icon: insIcon_(f, things, entry.key), value: entry.change, text: insSigned_(f, entry.change), note: whole(entry.now) + ' now', slot: slot, drill: drillOf(entry),
            tip: insTip_(entry.label, [['This period', whole(entry.now)], ['Before', whole(entry.before)], ['Change', insSigned_(f, entry.change), slot]], drillOf(entry) === '' ? '' : hint) };
        }),
      },
      empty_text: drawn.length === 0 ? 'Nothing rose and nothing fell: every ' + things[0] + ' came to the same as in ' + before.words + '.' : '',
      notes: extraNotes,
      table: insTable_(name + ': spending by ' + things[0] + ', this period and before', [[column, false], ['This period', true], ['Before', true], ['Change', true]], list.map(function(entry) {
        return insRow_(entry.key, [insCell_(entry.label), insCell_(whole(entry.now), entry.now), insCell_(whole(entry.before), entry.before), insCell_(entry.change === 0 ? 'No change' : insSigned_(f, entry.change), entry.change)],
          { icon: insIcon_(f, things, entry.key), mark: drawnKey[entry.key] === true ? entry.key : '', drill: drillOf(entry) });
      }), [3, 'down'], insRow_('_total', [insCell_('Total'), insCell_(whole(nowSum)), insCell_(whole(beforeSum)), insCell_(diff === 0 ? 'No change' : insSigned_(f, diff))])),
    });
  };

  const keys = {};
  Object.keys(now).forEach(function(key) { keys[key] = true; });
  Object.keys(was).forEach(function(key) { keys[key] = true; });
  const lastTo = insightPeriod_(months[months.length - 1]).to;
  const notes = (lastTo >= f.today ? [{ tone: '', text: 'This period is not over (today is ' + insightDayWords_(f.today) + '), so it can still catch up with the one before.' }] : [])
    .concat(detailed ? [] : [{ tone: '', text: 'Subcategories can be compared only while both periods are in the sheet.' }]);
  const nowByCat = {};
  insGroup_(nowRows, function(row) { return row.cat; }, function(row) { return row.catLabel; }).forEach(function(group) { nowByCat[group.key] = group; });
  const wasByCat = {};
  insGroup_(beforeRows, function(row) { return row.cat; }, function(row) { return row.catLabel; }).forEach(function(group) { wasByCat[group.key] = group; });
  nodes[root] = level(root, crumb, Object.keys(keys).map(function(key) {
    return { key: key, label: has(now, key) ? now[key].label : was[key].label, now: has(now, key) ? now[key].amount : 0, before: has(was, key) ? was[key].amount : 0 };
  }), nowTotal, beforeTotal, ['category', 'categories'], 'Category', function(entry) { return detailed && (has(nowByCat, entry.key) || has(wasByCat, entry.key)) ? root + '/' + entry.key : ''; },
  'Select a category to compare its subcategories.', notes);

  if (!detailed) return { root: root, nodes: nodes };
  Object.keys(keys).forEach(function(key) {
    const nowGroup = has(nowByCat, key) ? nowByCat[key] : null, wasGroup = has(wasByCat, key) ? wasByCat[key] : null;
    if (nowGroup === null && wasGroup === null) return;
    const id = root + '/' + key, subs = {};
    const add = function(rows, side) {
      rows.forEach(function(row) {
        if (!has(subs, row.sub)) subs[row.sub] = { key: row.sub, label: row.subLabel, now: 0, before: 0, rows: [] };
        subs[row.sub][side] += row.amount;
        if (side === 'now') subs[row.sub].rows.push(row);
      });
    };
    add(nowGroup === null ? [] : nowGroup.rows, 'now');
    add(wasGroup === null ? [] : wasGroup.rows, 'before');
    nodes[id] = level(id, (nowGroup === null ? wasGroup : nowGroup).label, Object.keys(subs).map(function(sub) { return subs[sub]; }), nowGroup === null ? 0 : nowGroup.amount, wasGroup === null ? 0 : wasGroup.amount,
      ['subcategory', 'subcategories'], 'Subcategory', function(entry) { return has(subs, entry.key) && subs[entry.key].rows.length > 0 ? id + '/' + entry.key : ''; }, 'Select a subcategory to see this period\u2019s transactions.', []);
    Object.keys(subs).forEach(function(sub) {
      if (subs[sub].rows.length > 0) nodes[id + '/' + sub] = insLeaf_(f, id + '/' + sub, subs[sub].label, subs[sub].rows, listed.pieces, 'on ' + subs[sub].label + ' in this period');
    });
  });
  return { root: root, nodes: nodes };
}
