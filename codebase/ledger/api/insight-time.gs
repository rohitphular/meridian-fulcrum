// =============================================================================
// LEDGER — Insights, the views over time (since 0.45): income and spending,
// net worth, and debt. Each is given the facts (insightFacts_) and answers
// { root, nodes } for view_insight (insight-view.gs has the shell and the
// pieces). The sentences about net worth and debt are the ones the cards of
// view_insights say (insights-cards.gs), so the two never disagree.
// =============================================================================

// ── Income and spending over time ─────────────────────────────────────────────

// Income and Spending as two columns per piece and Left over as a line, with
// Home's own definitions. A column opens that piece's spending by category,
// and (while the piece is in the sheet) a category opens its transactions.
function insightFlowView_(f, id) {
  const nodes = {}, root = id === undefined ? 'flow' : id, crumb = 'Income and spending over time';
  const months = f.months, flows = f.flows, known = f.known, unit = f.unit, whole = f.whole;
  let income = 0, spending = 0, left = 0, cards = 0, count = 0;
  known.forEach(function(flow) { income += flow.income; spending += flow.spending; left += flow.left; cards += flow.cards; count += flow.count; });
  income = roundMoney_(income); spending = roundMoney_(spending); left = roundMoney_(left); cards = roundMoney_(cards);
  if (known.every(function(flow) { return flow.income === 0 && flow.spending === 0 && flow.left === 0; })) {
    nodes[root] = insBare_(root, crumb, (count === 0 ? 'Nothing was recorded ' : 'No income or spending was recorded ') + insIn_(months) + '.');
    return { root: root, nodes: nodes };
  }
  const rate = savingsRate_(income, spending), kept = roundMoney_(income - spending), short = shortAfterKeeping_(income, spending, left, whole);
  const over = insightOver_(months, known.length, unit);
  const listed = insightListed_(f);
  const rows = insightSpendRows_(f, listed.pieceOf);
  const series = [
    { key: 'income', label: 'Income', slot: INSIGHT_SLOT_MAIN, type: 'bar' },
    { key: 'spending', label: 'Spending', slot: INSIGHT_SLOT_SPEND, type: 'bar' },
    { key: 'left', label: 'Left over', slot: INSIGHT_SLOT_LINE, type: 'line' },
  ];
  const words = subtypeWords_(f.cardKinds);
  const rateOf = function(flow) { const text = savingsRate_(flow.income, flow.spending); return text === '' ? '\u2013' : text; };
  nodes[root] = insNode_(root, crumb, {
    headline: !(income > 0) ? whole(spending) + ' was spent over ' + over + ', and no income was recorded.'
      : short !== null ? 'Spending took ' + short.took + ' of your income, and after debt repayments and investing you were ' + short.short + ' short over ' + over + ': ' + whole(income) + ' came in and ' + whole(spending) + ' was spent.'
      : kept >= 0 ? 'You kept ' + (rate === '' ? whole(kept) : rate) + ' of your income over ' + over + ': ' + whole(income) + ' came in and ' + whole(spending) + ' was spent.'
      : 'You spent ' + whole(-kept) + ' more than came in over ' + over + ': ' + whole(income) + ' came in and ' + whole(spending) + ' was spent.',
    stats: [
      insStat_('Income', whole(income)),
      insStat_('Spending', whole(spending)),
      explained_(insStat_('Left over', whole(left), 'After debt repayments and investing', left < 0 ? 'neg' : ''), insightLeftInfo_()),
      explained_(insStat_('Savings rate', rate === '' ? '\u2013' : rate, '(Income \u2212 Spending) \u00f7 Income'), savingsRateInfo_()),
    ],
    chart: {
      kind: 'xy', label: 'Income, spending and what was left over, ' + unit.by, hint: 'Select a column to see what that spending was.', series: series,
      buckets: flows.map(function(flow, i) {
        const bucket = insBucket_(flow.month, i);
        if (flow.gap) return { key: flow.month, label: bucket.label, sub: bucket.sub, gap: true, gap_text: 'No figures', drill: '', values: [null, null, null], tip: insTip_(bucket.name, [], 'No figures for this ' + unit.one + '.') };
        const drill = flow.spending > 0 ? root + '/' + flow.month : '';
        return {
          key: flow.month, label: bucket.label, sub: bucket.sub, gap: false, gap_text: '', drill: drill, values: [flow.income, flow.spending, flow.left],
          tip: insTip_(bucket.name, [['Income', whole(flow.income), INSIGHT_SLOT_MAIN], ['Spending', whole(flow.spending), INSIGHT_SLOT_SPEND], ['Left over', whole(flow.left), INSIGHT_SLOT_LINE], ['Savings rate', rateOf(flow)]],
            drill === '' ? '' : 'Select to see what the spending was.'),
        };
      }),
    },
    notes: [{ tone: '', text: 'Left over is what remains after debt repayments and investing as well, as on Home.' }]
      .concat(cards > 0 ? [{ tone: '', text: whole(cards) + ' paid to ' + (words === '' ? 'card accounts' : words) + ' is not taken off Left over: what was bought on them is already in Spending.' }] : []),
    table: insTable_('Income, spending, left over and savings rate by ' + unit.one, [[unit.head, false], ['Income', true], ['Spending', true], ['Left over', true], ['Savings rate', true]], flows.map(function(flow, i) {
      const label = insightPeriod_(flow.month).short_label;
      if (flow.gap) return insRow_(flow.month, [insCell_(label, i), insCell_('No figures', null, 'mut'), insCell_('', null), insCell_('', null), insCell_('', null)]);
      return insRow_(flow.month, [insCell_(label, i), insCell_(whole(flow.income), flow.income), insCell_(whole(flow.spending), flow.spending), insCell_(whole(flow.left), flow.left, flow.left < 0 ? 'neg' : ''),
        insCell_(rateOf(flow), savingsRateMeans_(flow.income, flow.spending) ? (flow.income - flow.spending) / flow.income : null)], { drill: flow.spending > 0 ? root + '/' + flow.month : '' });
    }), [0, 'up'], insRow_('_total', [insCell_('Total'), insCell_(whole(income)), insCell_(whole(spending)), insCell_(whole(left), left, left < 0 ? 'neg' : ''), insCell_(rate === '' ? '\u2013' : rate)])),
  });

  // One piece: its spending by category, then a category's transactions.
  flows.forEach(function(flow, i) {
    if (flow.gap || !(flow.spending > 0)) return;
    const id = root + '/' + flow.month, bucket = insBucket_(flow.month, i);
    const when = (f.unit.key === 'day' ? 'on ' : f.unit.key === 'week' ? 'from ' : 'in ') + bucket.name;
    const inPiece = rows.filter(function(row) { return row.piece === flow.month; });
    const counted = insGroup_(inPiece, function(row) { return row.cat; }, function(row) { return row.catLabel; });
    const countOf = {};
    counted.forEach(function(group) { countOf[group.key] = group; });
    const has = function(key) { return Object.prototype.hasOwnProperty.call(countOf, key); };
    const groups = Object.keys(flow.groups).map(function(key) { return { key: key, label: flow.groups[key].label, amount: roundMoney_(flow.groups[key].amount), count: has(key) ? countOf[key].count : 0 }; })
      .filter(function(group) { return group.amount > 0; })
      .sort(function(a, b) { return b.amount - a.amount || a.label.toLowerCase().localeCompare(b.label.toLowerCase()); });
    if (groups.length === 0) return;
    nodes[id] = insRanked_(f, {
      id: id, crumb: bucket.short, groups: groups, total: flow.spending, column: 'Category', things: ['category', 'categories'], counts: flow.source === 'sheet',
      headline: whole(flow.spending) + ' was spent ' + when + (groups.length === 1 ? ', all of it on ' + groups[0].label : ', most of it on ' + groups[0].label + ' (' + insightShare_(groups[0].amount, flow.spending) + ')')
        + '. ' + whole(flow.income) + ' came in.',
      hint: 'Select a category to see its transactions.',
      drillOf: function(group) { return has(group.key) ? id + '/' + group.key : ''; },
      stats: [insStat_('Left over', whole(flow.left), '', flow.left < 0 ? 'neg' : '')],
    });
    counted.forEach(function(group) { nodes[id + '/' + group.key] = insLeaf_(f, id + '/' + group.key, group.label, group.rows, [flow.month], 'on ' + group.label + ' ' + when); });
  });
  return { root: root, nodes: nodes };
}

// ── Net worth over time ───────────────────────────────────────────────────────

// The kinds of account, in the order of the lists, with their own names.
function insightAccountKinds_() {
  const kinds = [], seen = {};
  readLookup_('account_types').forEach(function(row) {
    const key = textOf_(row.type_key);
    if (key === '' || seen[key] === true) return;
    seen[key] = true;
    kinds.push({ key: key, label: textOf_(row.type_value) === '' ? key : textOf_(row.type_value) });
  });
  return kinds;
}

// Net worth at the end of each piece (today, for the one that is not over),
// as one line; and the same split by kind of account. A point opens the
// accounts behind it. A month read from a report has its net worth and what
// was owed, not its accounts.
function insightWorthView_(f) {
  const nodes = {}, root = 'worth', kindsId = 'worth/kinds', crumb = 'Net worth over time';
  const months = f.months, worths = f.worths, unit = f.unit, whole = f.whole, opening = f.opening;
  const known = worths.filter(function(worth) { return !worth.gap; });
  const tabs = function(selected) { return [{ node: root, label: 'Net worth', selected: selected === root }, { node: kindsId, label: 'By kind of account', selected: selected === kindsId }]; };
  if (known.length === 0) {
    nodes[root] = insBare_(root, crumb, 'There is no net worth figure for these ' + unit.many + ' yet.');
    return { root: root, nodes: nodes };
  }
  const card = insightWorth_(months, worths, f.flows, f.ratesMissing, f.today, whole, unit, opening);
  const last = known[known.length - 1], first = opening === null ? known[0] : opening;
  const change = roundMoney_(last.net - first.net);
  const lastWhen = insightWhen_(last.month, f.today);
  const firstWhen = opening === null ? insightWhen_(first.month, f.today) : insightDayWords_(opening.day);
  const single = known.length === 1 && opening === null;
  const notes = card.lines.slice(1).map(function(line) { return { tone: '', text: line.text }; })
    .concat(unit.key === 'month' && known.length < 3 ? [{ tone: '', text: 'Only ' + countText_(known.length, 'month', 'months') + ' of history so far, so this is a short line. It fills in as the months go by.' }] : []);
  const stats = [
    explained_(insStat_('Net worth', whole(last.net), lastWhen.charAt(0).toUpperCase() + lastWhen.slice(1), last.net < 0 ? 'neg' : ''), insightNetWorthInfo_()),
    insStat_('Change', single ? '\u2013' : insSigned_(f, change), single ? 'Needs two ' + unit.many : 'Since ' + firstWhen),
    insStat_('Owned', whole(roundMoney_(last.net + last.owed))),
    insStat_('Owed', whole(last.owed)),
  ];
  const before = function(i) { return insightComparedWith_(worths, i, opening); };
  const changeText = function(worth, i) {
    const earlier = before(i);
    if (earlier === null) return '\u2013';
    const moved = roundMoney_(worth.net - earlier.net);
    return moved === 0 ? 'No change' : insSigned_(f, moved);
  };
  const drillOf = function(worth) { return !worth.gap && worth.accounts !== null && worth.accounts.length > 0 ? root + '/' + worth.month : ''; };
  const bucketOf = function(worth, i, values, rowsOf) {
    const bucket = insBucket_(worth.month, i);
    if (worth.gap) return { key: worth.month, label: bucket.label, sub: bucket.sub, gap: true, gap_text: 'No figure', drill: '', values: values.map(function() { return null; }), tip: insTip_(bucket.name, [], 'No figure for this ' + unit.one + '.') };
    return { key: worth.month, label: bucket.label, sub: bucket.sub, gap: false, gap_text: '', drill: drillOf(worth), values: values, tip: insTip_(bucket.name, rowsOf(), drillOf(worth) === '' ? '' : 'Select to see the accounts.') };
  };
  nodes[root] = insNode_(root, crumb, {
    headline: card.lines.length > 0 ? card.lines[0].text : 'Net worth is ' + whole(last.net) + ' ' + lastWhen + '. How it changes shows from the second ' + unit.one + ' on.',
    sub: 'What you owned minus what you owed ' + unit.ends + ', at that day\u2019s exchange rate.',
    stats: stats, tabs: tabs(root), notes: notes,
    chart: {
      kind: 'xy', label: 'Net worth ' + unit.ends, hint: 'Select a point to see the accounts behind it.', series: [{ key: 'net', label: 'Net worth', slot: INSIGHT_SLOT_MAIN, type: 'area' }],
      buckets: worths.map(function(worth, i) { return bucketOf(worth, i, [worth.gap ? null : worth.net], function() { return [['Net worth', whole(worth.net), INSIGHT_SLOT_MAIN], ['Change', changeText(worth, i)], ['Owned', whole(roundMoney_(worth.net + worth.owed))], ['Owed', whole(worth.owed)]]; }); }),
    },
    table: insTable_('Net worth by ' + unit.one, [[unit.head, false], ['Net worth', true], ['Change', true], ['Owned', true], ['Owed', true]], worths.map(function(worth, i) {
      const label = insightPeriod_(worth.month).short_label;
      if (worth.gap) return insRow_(worth.month, [insCell_(label, i), insCell_('No figure', null, 'mut'), insCell_('', null), insCell_('', null), insCell_('', null)]);
      const earlier = before(i);
      return insRow_(worth.month, [insCell_(label, i), insCell_(whole(worth.net), worth.net, worth.net < 0 ? 'neg' : ''), insCell_(changeText(worth, i), earlier === null ? null : roundMoney_(worth.net - earlier.net)),
        insCell_(whole(roundMoney_(worth.net + worth.owed)), worth.net + worth.owed), insCell_(whole(worth.owed), worth.owed)], { drill: drillOf(worth) });
    }), [0, 'up']),
  });

  // By kind of account: one line each. What is owed counts against you, so its line runs below zero.
  const kinds = insightAccountKinds_().filter(function(kind) { return known.some(function(worth) { return worth.types !== null && Object.prototype.hasOwnProperty.call(worth.types, kind.key); }); });
  const typeOf = function(worth, kind) { return worth.types !== null && Object.prototype.hasOwnProperty.call(worth.types, kind.key) ? worth.types[kind.key] : worth.types === null ? null : 0; };
  const lastKinds = known.filter(function(worth) { return worth.types !== null; }).slice(-1)[0];
  nodes[kindsId] = kinds.length === 0 || lastKinds === undefined
    ? insBare_(kindsId, crumb, 'The split by kind of account is kept only while a month is in the sheet, and none of these is.', { tabs: tabs(kindsId), stats: stats })
    : insNode_(kindsId, crumb, {
      headline: (lastKinds === last ? lastWhen.charAt(0).toUpperCase() + lastWhen.slice(1) : 'At ' + insightWhen_(lastKinds.month, f.today)) + ': '
        + insightList_(kinds.map(function(kind) { return kind.label + ' ' + whole(typeOf(lastKinds, kind)); })) + ', a net worth of ' + whole(lastKinds.net) + '.',
      sub: 'Each kind of account ' + unit.ends + '. What you owe counts against you, so its line runs below zero.',
      stats: stats, tabs: tabs(kindsId), notes: notes,
      chart: {
        kind: 'xy', label: 'What each kind of account was worth ' + unit.ends, hint: 'Select a point to see the accounts behind it.',
        series: kinds.map(function(kind, n) { return { key: kind.key, label: kind.label, slot: n === 0 ? INSIGHT_SLOT_MAIN : n === 1 ? INSIGHT_SLOT_SECOND : n === 2 ? INSIGHT_SLOT_THIRD : INSIGHT_SLOT_REST, type: 'line' }; }),
        buckets: worths.map(function(worth, i) {
          return bucketOf(worth, i, kinds.map(function(kind) { return worth.gap ? null : typeOf(worth, kind); }), function() {
            return kinds.map(function(kind, n) { const value = typeOf(worth, kind); return [kind.label, value === null ? 'Not kept' : whole(value), n < 3 ? n : INSIGHT_SLOT_REST]; }).concat([['Net worth', whole(worth.net)]]);
          });
        }),
      },
      table: insTable_('What each kind of account was worth, by ' + unit.one, [[unit.head, false]].concat(kinds.map(function(kind) { return [kind.label, true]; })).concat([['Net worth', true]]), worths.map(function(worth, i) {
        const label = insightPeriod_(worth.month).short_label;
        if (worth.gap) return insRow_(worth.month, [insCell_(label, i), insCell_('No figure', null, 'mut')].concat(kinds.slice(1).map(function() { return insCell_('', null); })).concat([insCell_('', null)]));
        return insRow_(worth.month, [insCell_(label, i)].concat(kinds.map(function(kind) { const value = typeOf(worth, kind); return value === null ? insCell_('Not kept', null, 'mut') : insCell_(whole(value), value, value < 0 ? 'neg' : ''); }))
          .concat([insCell_(whole(worth.net), worth.net, worth.net < 0 ? 'neg' : '')]), { drill: drillOf(worth) });
      }), [0, 'up']),
    });

  // One point: the accounts it is made of, what is owned to the right of zero and what is owed to the left.
  const kindLabel = {};
  insightAccountKinds_().forEach(function(kind) { kindLabel[kind.key] = kind.label; });
  worths.forEach(function(worth, i) {
    if (drillOf(worth) === '') return;
    const id = root + '/' + worth.month, bucket = insBucket_(worth.month, i);
    const when = insightWhen_(worth.month, f.today);
    const accounts = worth.accounts.filter(function(account) { return account.amount !== 0; }).sort(function(a, b) { return b.amount - a.amount || a.name.toLowerCase().localeCompare(b.name.toLowerCase()); });
    const shown = accounts.length === 0 ? worth.accounts : accounts;
    nodes[id] = insNode_(id, bucket.short, {
      headline: 'Net worth was ' + whole(worth.net) + ' ' + (when.indexOf('today') === 0 ? when : 'at ' + when) + ': ' + whole(roundMoney_(worth.net + worth.owed)) + ' owned and ' + whole(worth.owed) + ' owed, across ' + countText_(shown.length, 'account', 'accounts') + '.',
      stats: [insStat_('Net worth', whole(worth.net), '', worth.net < 0 ? 'neg' : ''), insStat_('Owned', whole(roundMoney_(worth.net + worth.owed))), insStat_('Owed', whole(worth.owed)), insStat_('Accounts', String(shown.length))],
      chart: {
        kind: 'hbar', label: 'What each account was worth ' + (when.indexOf('today') === 0 ? when : 'at ' + when), hint: '', diverging: true,
        items: shown.slice(0, INSIGHT_BARS_SHOWN).map(function(account) {
          const kind = Object.prototype.hasOwnProperty.call(kindLabel, account.type) ? kindLabel[account.type] : account.type;
          return { key: account.id, label: account.name, value: account.amount, text: whole(account.amount), note: kind, slot: account.amount < 0 ? INSIGHT_SLOT_THIRD : INSIGHT_SLOT_MAIN, drill: '',
            tip: insTip_(account.name, [[account.amount < 0 ? 'Owed' : 'Worth', whole(Math.abs(account.amount)), account.amount < 0 ? INSIGHT_SLOT_THIRD : INSIGHT_SLOT_MAIN], ['Kind', kind]]) };
        }),
      },
      notes: shown.length > INSIGHT_BARS_SHOWN ? [{ tone: '', text: 'The ' + INSIGHT_BARS_SHOWN + ' largest are drawn; the table names every account.' }] : [],
      table: insTable_('Accounts ' + (when.indexOf('today') === 0 ? when : 'at ' + when), [['Account', false], ['Kind', false], ['Value', true]], shown.map(function(account, n) {
        return insRow_(account.id, [insCell_(account.name), insCell_(Object.prototype.hasOwnProperty.call(kindLabel, account.type) ? kindLabel[account.type] : account.type), insCell_(whole(account.amount), account.amount, account.amount < 0 ? 'neg' : '')],
          { mark: n < INSIGHT_BARS_SHOWN ? account.id : '' });
      }), [2, 'down'], insRow_('_total', [insCell_('Net worth'), insCell_(''), insCell_(whole(worth.net), worth.net, worth.net < 0 ? 'neg' : '')])),
    });
  });
  return { root: root, nodes: nodes };
}

// ── Debt ──────────────────────────────────────────────────────────────────────

// What was owed at the end of each piece, and what went to the debt in it:
// what paid down the amount owed (Home's Debt repaid) and what it cost in
// interest and fees. Each is counted once: interest and fees are Spending;
// paying down what is owed is not; a repayment to a card is neither, because
// what was bought on the card is Spending already.
function insightDebtView_(f) {
  const nodes = {}, root = 'debt', paidId = 'debt/paid', crumb = 'Debt';
  const months = f.months, worths = f.worths, flows = f.flows, unit = f.unit, whole = f.whole, opening = f.opening;
  const costOf = function(flow) { return Object.prototype.hasOwnProperty.call(flow.groups, DEBT_COST_CATEGORY) ? flow.groups[DEBT_COST_CATEGORY].amount : 0; };
  const owedKnown = worths.filter(function(worth) { return !worth.gap; }), paidKnown = flows.filter(function(flow) { return !flow.gap; });
  let cost = 0, repaid = 0, cards = 0, repaidKnown = true;
  paidKnown.forEach(function(flow) { cost += costOf(flow); cards += flow.cards; if (flow.repaid === null || flow.repaid === undefined) repaidKnown = false; else repaid += flow.repaid; });
  cost = roundMoney_(cost); repaid = roundMoney_(repaid); cards = roundMoney_(cards);
  if (!owedKnown.some(function(worth) { return worth.owed !== 0; }) && cost === 0 && repaid === 0) {
    nodes[root] = insBare_(root, crumb, 'No debt in these ' + unit.many + ': nothing was owed, nothing was repaid and no interest or fees were recorded.', { empty_icon: DEBT_EMPTY_ICON });
    return { root: root, nodes: nodes };
  }
  const tabs = function(selected) { return [{ node: root, label: 'What you owe', selected: selected === root }, { node: paidId, label: 'Repaid and what it cost', selected: selected === paidId }]; };
  const card = insightDebt_(months, worths, flows, whole, unit, opening);
  const last = owedKnown.length > 0 ? owedKnown[owedKnown.length - 1] : null;
  const first = owedKnown.length === 0 ? null : opening === null ? owedKnown[0] : opening;
  const change = last === null ? 0 : roundMoney_(last.owed - first.owed);
  const single = owedKnown.length < 2 && opening === null;
  const over = insightOver_(months, paidKnown.length, unit);
  const words = subtypeWords_(f.cardKinds);
  const stats = [
    insStat_('Owed', last === null ? '\u2013' : whole(last.owed), last === null ? '' : (function(when) { return when.charAt(0).toUpperCase() + when.slice(1); })(insightWhen_(last.month, f.today))),
    insStat_('Change', last === null || single ? '\u2013' : change === 0 ? 'No change' : insSigned_(f, change), last === null || single ? '' : 'Since ' + (opening === null ? insightWhen_(first.month, f.today) : insightDayWords_(opening.day))),
    explained_(insStat_('Repaid', repaidKnown ? whole(repaid) : '\u2013', repaidKnown ? 'Paid off what you owe' : 'Not kept for every ' + unit.one), repaidInfo_()),
    explained_(insStat_('Interest and fees', whole(cost), 'Counted in Spending'), interestInfo_()),
  ];
  const notes = [{ tone: '', text: 'Each pound is counted once. Interest and fees are spending, so they are in Spending. Paying down what you owe is not spending: it is Debt repaid.' }]
    .concat(cards > 0 ? [{ tone: '', text: whole(cards) + ' paid to ' + (words === '' ? 'card accounts' : words) + ' is in neither: what was bought on them is already in Spending.' }] : []);
  const liabilities = function(worth) { return worth.gap || worth.accounts === null ? [] : worth.accounts.filter(function(account) { return account.type === LIABILITY_TYPE && account.amount !== 0; }); };
  const drillOf = function(worth) { return liabilities(worth).length > 0 ? root + '/' + worth.month : ''; };
  const repaidText = function(flow) { return flow.repaid === null || flow.repaid === undefined ? 'Not kept' : whole(flow.repaid); };
  const table = insTable_('What was owed, what was repaid and what the debt cost, by ' + unit.one, [[unit.head, false], ['Owed', true], ['Repaid', true], ['Interest and fees', true]], months.map(function(month, i) {
    const flow = flows[i], worth = worths[i];
    return insRow_(month, [insCell_(insightPeriod_(month).short_label, i),
      worth.gap ? insCell_('No figure', null, 'mut') : insCell_(whole(worth.owed), worth.owed),
      flow.gap ? insCell_('No figures', null, 'mut') : insCell_(repaidText(flow), flow.repaid === null || flow.repaid === undefined ? null : flow.repaid),
      flow.gap ? insCell_('', null) : insCell_(whole(costOf(flow)), costOf(flow))], { drill: drillOf(worth) });
  }), [0, 'up'], insRow_('_total', [insCell_('Total'), insCell_(''), insCell_(repaidKnown ? whole(repaid) : '\u2013'), insCell_(whole(cost))]));
  const bucket = function(i, gap, values, rowsOf, drill) {
    const named = insBucket_(months[i], i);
    if (gap) return { key: months[i], label: named.label, sub: named.sub, gap: true, gap_text: 'No figure', drill: '', values: values.map(function() { return null; }), tip: insTip_(named.name, [], 'No figure for this ' + unit.one + '.') };
    return { key: months[i], label: named.label, sub: named.sub, gap: false, gap_text: '', drill: drill, values: values, tip: insTip_(named.name, rowsOf(), drill === '' ? '' : 'Select to see each debt.') };
  };
  const tipRows = function(i) {
    return (worths[i].gap ? [] : [['Owed', whole(worths[i].owed), INSIGHT_SLOT_THIRD]]).concat(flows[i].gap ? [] : [['Repaid', repaidText(flows[i]), INSIGHT_SLOT_MAIN], ['Interest and fees', whole(costOf(flows[i])), INSIGHT_SLOT_SPEND]]);
  };
  nodes[root] = insNode_(root, crumb, {
    headline: card.lines.length > 0 && last !== null ? card.lines[0].text : 'There is no figure for what was owed in these ' + unit.many + '.',
    sub: 'What you owed ' + unit.ends + ', at that day\u2019s exchange rate.',
    stats: stats, tabs: tabs(root), notes: notes, table: table,
    chart: last === null ? null : {
      kind: 'xy', label: 'What was owed ' + unit.ends, hint: 'Select a point to see each debt.', series: [{ key: 'owed', label: 'Owed', slot: INSIGHT_SLOT_THIRD, type: 'area' }],
      buckets: worths.map(function(worth, i) { return bucket(i, worth.gap, [worth.gap ? null : worth.owed], function() { return tipRows(i); }, drillOf(worth)); }),
    },
    empty_text: last === null ? 'There is no figure for what was owed in these ' + unit.many + '.' : '',
  });
  const went = roundMoney_(repaid + cost);
  nodes[paidId] = insNode_(paidId, crumb, {
    headline: went === 0 ? 'Nothing was repaid and no interest or fees were recorded over ' + over + '.'
      : whole(went) + ' went to debt over ' + over + ': ' + whole(repaid) + ' paid down what you owe and ' + whole(cost) + ' was interest and fees.',
    sub: 'What paid down the amount owed, and what the debt cost, ' + unit.each + '.',
    stats: stats, tabs: tabs(paidId), notes: notes, table: table,
    chart: {
      kind: 'xy', label: 'What was repaid and what the debt cost ' + unit.each, hint: '',
      series: [{ key: 'repaid', label: 'Repaid', slot: INSIGHT_SLOT_MAIN, type: 'bar' }, { key: 'cost', label: 'Interest and fees', slot: INSIGHT_SLOT_SPEND, type: 'bar' }],
      buckets: flows.map(function(flow, i) { return bucket(i, flow.gap, [flow.gap || flow.repaid === null || flow.repaid === undefined ? null : flow.repaid, flow.gap ? null : costOf(flow)], function() { return tipRows(i); }, drillOf(worths[i])); }),
    },
  });

  // One point: each debt, the largest first.
  worths.forEach(function(worth, i) {
    const debts = liabilities(worth).map(function(account) { return { id: account.id, name: account.name, owed: roundMoney_(-account.amount) }; })
      .sort(function(a, b) { return b.owed - a.owed || a.name.toLowerCase().localeCompare(b.name.toLowerCase()); });
    if (debts.length === 0) return;
    const id = root + '/' + worth.month, named = insBucket_(worth.month, i);
    const when = insightWhen_(worth.month, f.today), at = when.indexOf('today') === 0 ? when : 'at ' + when;
    nodes[id] = insNode_(id, named.short, {
      headline: 'You owed ' + whole(worth.owed) + ' ' + at + (debts.length === 1 ? ', all of it on ' + debts[0].name + '.' : ' on ' + countText_(debts.length, 'debt', 'debts') + ', most of it on ' + debts[0].name + ' (' + insightShare_(debts[0].owed, worth.owed) + ').'),
      stats: [insStat_('Owed', whole(worth.owed)), insStat_('Largest', whole(debts[0].owed), debts[0].name), insStat_('Debts', String(debts.length))],
      chart: { kind: 'hbar', label: 'What was owed on each debt ' + at, hint: '', diverging: false,
        items: debts.slice(0, INSIGHT_BARS_SHOWN).map(function(debt) {
          return { key: debt.id, label: debt.name, value: debt.owed, text: whole(debt.owed), note: insightShare_(debt.owed, worth.owed), slot: INSIGHT_SLOT_THIRD, drill: '',
            tip: insTip_(debt.name, [['Owed', whole(debt.owed), INSIGHT_SLOT_THIRD], ['Share', insightShare_(debt.owed, worth.owed)]]) };
        }) },
      table: insTable_('What was owed on each debt ' + at, [['Debt', false], ['Owed', true], ['Share', true]], debts.map(function(debt, n) {
        return insRow_(debt.id, [insCell_(debt.name), insCell_(whole(debt.owed), debt.owed), insCell_(insightShare_(debt.owed, worth.owed), worth.owed > 0 ? debt.owed / worth.owed : 0)], { mark: n < INSIGHT_BARS_SHOWN ? debt.id : '' });
      }), [1, 'down'], insRow_('_total', [insCell_('Total'), insCell_(whole(worth.owed)), insCell_('')])),
    });
  });
  return { root: root, nodes: nodes };
}
