// =============================================================================
// LEDGER — Insights: the six cards, one question each. Each function is given
// the months and their figures by buildInsightsView_ (insights-core.gs) and
// answers with one card: its sentence, figures, series and bar positions.
// =============================================================================

// ── 1. Am I spending less than I earn? ────────────────────────────────────────

// Income, Spending and Left over for each month, as Home has them, and the
// savings rate: what was kept of the income, (income − spending) ÷ income;
// a dash where income was too small for one to mean anything (savingsRate_).
// Left over is Home's: what remains after debt repayments and investing too.
function insightEarning_(months, flows, known, cardKinds, whole, unit) {
  const series = [
    { key: 'income',   label: 'Income',    tone: 'teal' },
    { key: 'spending', label: 'Spending',  tone: 'ember' },
    { key: 'left',     label: 'Left over', tone: 'slate' },
  ];
  let income = 0, spending = 0, left = 0, cards = 0;
  known.forEach(function(flow) { income += flow.income; spending += flow.spending; left += flow.left; cards += flow.cards; });
  income = roundMoney_(income); spending = roundMoney_(spending); left = roundMoney_(left); cards = roundMoney_(cards);
  const rate = savingsRate_(income, spending);
  const over = insightOver_(months, known.length, unit);
  const words = subtypeWords_(cardKinds);
  const cardsLine = { text: whole(cards) + ' paid to ' + (words === '' ? 'card accounts' : words) + ' is not taken off Left over: what was bought on them is already in Spending.' };
  // Over a period of days with no income, no spending and nothing left over
  // in any of its pieces, a chart would be a row of empty columns: the card
  // says so in words instead.
  let count = 0;
  known.forEach(function(flow) { count += flow.count; });
  if (unit.key !== 'month' && known.every(function(flow) { return flow.income === 0 && flow.spending === 0 && flow.left === 0; })) {
    return { key: 'earning', title: 'Am I spending less than I earn?', sub: '',
      needs_text: (count === 0 ? 'Nothing was recorded in ' : 'No income or spending was recorded in ') + insightRange_(months) + '.',
      lines: cards > 0 ? [cardsLine] : [], legend: [], charts: [], stack: null, lists: [], tables: [] };
  }
  const kept = roundMoney_(income - spending);
  const short = shortAfterKeeping_(income, spending, left, whole);
  return {
    key:   'earning',
    title: 'Am I spending less than I earn?',
    sub:   'Income, Spending and Left over as on Home. Left over is what remains after debt repayments and investing as well.',
    needs_text: '',
    lines: [
      { text: 'Over ' + over + ': income ' + whole(income) + ', spending ' + whole(spending) + ', left over ' + whole(left) + '.' },
      { text: !(income > 0) ? 'No income was recorded, so there is no savings rate.'
        : rate === '' ? 'You spent ' + whole(-kept) + ' more than came in. With so little income in the period, a savings rate would mean nothing.'
        : short !== null ? 'Spending took ' + short.took + ' of your income; after debt repayments and investing you were ' + short.short + ' short.'
        : kept >= 0 ? 'You kept ' + rate + ' of your income: ' + whole(kept) + ' more came in than was spent.'
        : 'You spent ' + whole(-kept) + ' more than came in: a savings rate of ' + rate + '.' },
    ].concat(cards > 0 ? [cardsLine] : []),
    legend: series.map(function(entry) { return { key: entry.key, label: entry.label, tone: entry.tone, text: whole(entry.key === 'income' ? income : entry.key === 'spending' ? spending : left), share_text: '' }; }),
    charts: [insightChart_('', 'Income, spending and what was left over, ' + unit.by, series, flows.map(function(flow) {
      return flow.gap ? { month: flow.month, gap: true } : { month: flow.month, gap: false, values: [flow.income, flow.spending, flow.left], texts: [whole(flow.income), whole(flow.spending), whole(flow.left)] };
    }), 'No figures')],
    stack: null,
    lists: [],
    tables: [insightTable_('Income, spending, left over and savings rate by ' + unit.one, [unit.head, 'Income', 'Spending', 'Left over', 'Savings rate'], flows.map(function(flow) {
      const label = insightPeriod_(flow.month).short_label;
      if (flow.gap) return { label: label, cells: [insightCell_('No figures', 'mut'), insightCell_(''), insightCell_(''), insightCell_('')] };
      const monthRate = savingsRate_(flow.income, flow.spending);
      return { label: label, cells: [insightCell_(whole(flow.income)), insightCell_(whole(flow.spending)), insightCell_(whole(flow.left), flow.left < 0 ? 'neg' : ''), insightCell_(monthRate === '' ? '\u2013' : monthRate)] };
    }).concat([{ label: 'Total', cells: [insightCell_(whole(income)), insightCell_(whole(spending)), insightCell_(whole(left), left < 0 ? 'neg' : ''), insightCell_(rate === '' ? '\u2013' : rate)] }]))],
  };
}

// ── 2. Where is the money going? ──────────────────────────────────────────────

// Spending by category group: one bar per month, as long as that month's
// spending against the largest month's, cut into the groups. The groups with
// the most spending over the span are named; the rest are one last group.
function insightGroups_(months, flows, known, whole, unit) {
  const totals = {}, labels = {};
  let spending = 0;
  known.forEach(function(flow) {
    spending += flow.spending;
    Object.keys(flow.groups).forEach(function(key) {
      totals[key] = (Object.prototype.hasOwnProperty.call(totals, key) ? totals[key] : 0) + flow.groups[key].amount;
      // The sheet's name for a group wins over a report's older one.
      if (!Object.prototype.hasOwnProperty.call(labels, key) || flow.source === 'sheet') labels[key] = flow.groups[key].label;
    });
  });
  spending = roundMoney_(spending);
  const ranked = Object.keys(totals).map(function(key) { return { key: key, label: labels[key], amount: roundMoney_(totals[key]) }; })
    .filter(function(group) { return group.amount > 0; })
    .sort(function(a, b) { return b.amount - a.amount || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0); });
  const tones = insightGroupTones_();
  const shown = ranked.slice(0, INSIGHT_GROUPS_SHOWN).map(function(group, i) { return { key: group.key, label: group.label, amount: group.amount, tone: tones[i % tones.length] }; });
  let named = 0;
  shown.forEach(function(group) { named += group.amount; });
  // What is in no named group, a category that could not be read included.
  const other = roundMoney_(spending - named);
  const groups = shown.concat(other > 0 ? [{ key: INSIGHT_OTHER_KEY, label: 'Everything else', amount: other, tone: 'muted' }] : []);
  const amountIn = function(flow, group) {
    if (group.key !== INSIGHT_OTHER_KEY) return Object.prototype.hasOwnProperty.call(flow.groups, group.key) ? flow.groups[group.key].amount : 0;
    let rest = flow.spending;
    shown.forEach(function(one) { rest -= Object.prototype.hasOwnProperty.call(flow.groups, one.key) ? flow.groups[one.key].amount : 0; });
    return roundMoney_(rest);
  };
  let largest = 0;
  known.forEach(function(flow) { largest = Math.max(largest, flow.spending); });
  const none = spending <= 0;
  return {
    key:   'groups',
    title: 'Where is the money going?',
    sub:   none ? '' : 'Spending by category. Each bar is one ' + unit.one + ', as long as its spending against the largest ' + unit.one + '.',
    needs_text: none ? 'No spending has been recorded in these ' + unit.many + '.' : '',
    lines: none ? [] : [{ text: whole(spending) + ' spent' + (ranked.length === 0 ? '.' : ', most of it on ' + ranked[0].label + ' (' + insightShare_(ranked[0].amount, spending) + ').') }],
    legend: none ? [] : groups.map(function(group) { return { key: group.key, label: group.label, tone: group.tone, text: whole(group.amount), share_text: insightShare_(group.amount, spending) }; }),
    charts: [],
    stack: none ? null : {
      label: 'Spending by category, ' + unit.by,
      rows: flows.map(function(flow) {
        const option = insightPeriod_(flow.month);
        if (flow.gap) return { month: flow.month, label: option.short_label, gap: true, gap_text: 'No figures', text: option.label + ': No figures', total_text: '', percent: '0.00', segments: [] };
        const parts = groups.map(function(group) { return { group: group, amount: amountIn(flow, group) }; }).filter(function(part) { return part.amount > 0; });
        return {
          month: flow.month, label: option.short_label, gap: false, gap_text: '',
          text: option.label + ': ' + whole(flow.spending) + (parts.length === 0 ? '' : ' (' + parts.map(function(part) { return part.group.label + ' ' + whole(part.amount); }).join(', ') + ')'),
          total_text: whole(flow.spending),
          percent: (largest > 0 ? Math.max(0, flow.spending) / largest * 100 : 0).toFixed(2),
          segments: parts.map(function(part) {
            return { key: part.group.key, label: part.group.label, tone: part.group.tone, text: whole(part.amount), percent: (flow.spending > 0 ? part.amount / flow.spending * 100 : 0).toFixed(2) };
          }),
        };
      }),
    },
    lists: [],
    tables: none ? [] : [insightTable_('Spending by category and ' + unit.one, [unit.head].concat(groups.map(function(group) { return group.label; })).concat(['Total']), flows.map(function(flow) {
      const label = insightPeriod_(flow.month).short_label;
      if (flow.gap) return { label: label, cells: [insightCell_('No figures', 'mut')].concat(groups.map(function() { return insightCell_(''); })) };
      return { label: label, cells: groups.map(function(group) { return insightCell_(whole(amountIn(flow, group))); }).concat([insightCell_(whole(flow.spending))]) };
    }).concat([{ label: 'Total', cells: groups.map(function(group) { return insightCell_(whole(group.amount)); }).concat([insightCell_(whole(spending))]) }]))],
  };
}

// ── 3. What changed this month? ───────────────────────────────────────────────

// This month so far against the average of the earlier months of the span
// that have figures, per category group: the biggest increases and decreases,
// each as a sentence. A difference of less than one unit of the currency says
// nothing and is left out.
function insightChanges_(flows, current, whole) {
  const latest = flows[flows.length - 1];
  const earlier = flows.slice(0, -1).filter(function(flow) { return !flow.gap; });
  const card = { key: 'changes', title: 'What changed this month?', sub: '', needs_text: '', lines: [], legend: [], charts: [], stack: null, lists: [], tables: [] };
  const name = monthOption_(current).label.split(' ')[0];
  if (latest.gap || earlier.length < INSIGHT_MIN_EARLIER) {
    card.needs_text = 'Not enough history yet: this compares ' + name + ' with the average of at least ' + INSIGHT_MIN_EARLIER + ' earlier months, and there '
      + (earlier.length === 1 ? 'is 1' : 'are ' + (earlier.length === 0 ? 'none' : earlier.length)) + ' so far.';
    return card;
  }
  const keys = {}, labels = {};
  [latest].concat(earlier).forEach(function(flow) {
    Object.keys(flow.groups).forEach(function(key) { keys[key] = true; if (!Object.prototype.hasOwnProperty.call(labels, key)) labels[key] = flow.groups[key].label; });
  });
  const amountIn = function(flow, key) { return Object.prototype.hasOwnProperty.call(flow.groups, key) ? flow.groups[key].amount : 0; };
  const changes = Object.keys(keys).map(function(key) {
    let sum = 0;
    earlier.forEach(function(flow) { sum += amountIn(flow, key); });
    const usual = roundMoney_(sum / earlier.length), now = amountIn(latest, key);
    // The difference is said in whole units, between the two figures as they
    // are shown, so the sentence adds up when it is read.
    return { key: key, label: labels[key], now: now, usual: usual, change: roundMoney_(now - usual), shown: Math.abs(Number(now.toFixed(0)) - Number(usual.toFixed(0))) };
  }).filter(function(change) { return Math.abs(change.change) >= 1 && change.shown > 0; });
  const byLabel = function(a, b) { return a.label < b.label ? -1 : a.label > b.label ? 1 : 0; };
  const up = changes.filter(function(change) { return change.change > 0; }).sort(function(a, b) { return b.change - a.change || byLabel(a, b); }).slice(0, INSIGHT_CHANGES_SHOWN);
  const down = changes.filter(function(change) { return change.change < 0; }).sort(function(a, b) { return a.change - b.change || byLabel(a, b); }).slice(0, INSIGHT_CHANGES_SHOWN);
  const row = function(change) {
    const more = change.change > 0;
    return {
      key: change.key, label: change.label, icon: more ? 'chart' : 'down', tone: '',
      text: change.usual < 1 ? change.label + ' ' + whole(change.now) + ', where you usually spend nothing'
        : change.now < 1 ? 'Nothing on ' + change.label + ' so far, against your usual ' + whole(change.usual)
        : change.label + ' ' + whole(change.now) + ', ' + whole(change.shown) + (more ? ' more' : ' less') + ' than your usual ' + whole(change.usual),
      amount_text: (more ? '+' : '\u2212') + whole(change.shown), share_text: '', percent: '',
    };
  };
  card.sub = name + ' so far, against the average of ' + insightRange_(earlier.map(function(flow) { return flow.month; }))
    + (earlier.length === flows.length - 1 ? '' : ' (the ' + earlier.length + ' months with figures)') + '. The month is not over, so a category can still catch up.';
  card.lists = [
    { key: 'up', title: 'More than usual', note: '', empty_text: 'Nothing is running above its usual level.', rows: up.map(row) },
    { key: 'down', title: 'Less than usual', note: '', empty_text: 'Nothing is running below its usual level.', rows: down.map(row) },
  ];
  return card;
}

// ── 4. Who gets the money? ────────────────────────────────────────────────────

// The payees most was spent with, and what was spent for each person, over
// the months of the span the sheet holds. A payee's share is of all spending
// in those months; spending with no payee is its own row, so the rows add up.
function insightPeople_(listMonths, months, spentWith, spentFor, noPayee, total, names, whole, unit) {
  const has = function(object, key) { return Object.prototype.hasOwnProperty.call(object, key); };
  const payeeName = {};
  readPayees_().forEach(function(row) { payeeName[String(row.id)] = textOf_(row.name); });
  const bar = function(amount, largest) { return (largest > 0 ? Math.max(0, amount) / largest * 100 : 0).toFixed(2); };
  const ranked = Object.keys(spentWith).map(function(id) { return { key: id, label: has(payeeName, id) ? payeeName[id] : 'A payee that was removed', amount: roundMoney_(spentWith[id]) }; })
    .filter(function(entry) { return entry.amount > 0; })
    .sort(function(a, b) { return b.amount - a.amount || a.label.toLowerCase().localeCompare(b.label.toLowerCase()); });
  const top = ranked.slice(0, INSIGHT_PAYEES_SHOWN);
  let rest = 0;
  ranked.slice(INSIGHT_PAYEES_SHOWN).forEach(function(entry) { rest += entry.amount; });
  rest = roundMoney_(rest);
  const without = roundMoney_(noPayee);
  const payeeIcon = payeeIcons_();
  const payees = top.map(function(entry) { return { key: entry.key, label: entry.label, icon: Object.prototype.hasOwnProperty.call(payeeIcon, entry.key) ? payeeIcon[entry.key] : PAYEE_ICON, amount: entry.amount }; })
    .concat(rest > 0 ? [{ key: '_rest', label: countText_(ranked.length - top.length, 'other payee', 'other payees'), icon: PAYEE_ICON, amount: rest }] : [])
    .concat(without > 0 ? [{ key: '_none', label: 'No payee recorded', icon: NO_ICON, amount: without }] : []);
  const people = Object.keys(spentFor).map(function(key) { return { key: key, label: has(names, key) ? names[key] : key, icon: BUDGET_BENEFICIARY_ICON, amount: roundMoney_(spentFor[key]) }; })
    .filter(function(entry) { return entry.amount > 0; })
    .sort(function(a, b) { return b.amount - a.amount || a.label.toLowerCase().localeCompare(b.label.toLowerCase()); });
  const rows = function(entries) {
    let largest = 0;
    entries.forEach(function(entry) { largest = Math.max(largest, entry.amount); });
    return entries.map(function(entry) {
      return { key: entry.key, label: entry.label, icon: entry.icon, tone: '', text: entry.label, amount_text: whole(entry.amount), share_text: insightShare_(entry.amount, total), percent: bar(entry.amount, largest) };
    });
  };
  const partial = listMonths.length < months.length;
  const none = !(total > 0);
  return {
    key:   'people',
    title: 'Who gets the money?',
    sub:   none ? '' : whole(total) + ' spent in ' + insightRange_(listMonths) + '.'
      + (partial ? ' Payees and people are kept month by month only while a month is in the sheet, so earlier months are not in these two lists.' : ''),
    needs_text: none ? 'No spending has been recorded in ' + (listMonths.length === 0 ? 'these ' + unit.many : insightRange_(listMonths)) + '.' : '',
    lines: [],
    legend: [],
    charts: [],
    stack: null,
    lists: none ? [] : [
      { key: 'payees', title: 'Top payees', note: '', empty_text: 'No spending names a payee.', rows: rows(payees) },
      { key: 'people', title: 'Who it was for', note: '', empty_text: 'No spending says who it was for.', rows: rows(people) },
    ],
    tables: [],
  };
}

// ── 5. Is my net worth growing? ───────────────────────────────────────────────

// Net worth at each month end (today, for this month), and how it changed
// from the first month that has a figure to the last. The change is split in
// two when every month in between has its income and spending and no rate is
// missing: the part from saving is income − spending over the months after
// the first, and the rest is everything else (what investments are worth,
// exchange rates, adjustments, opening balances of accounts added, and the
// part of a shared account that is not yours). Without those figures the
// split is left out and the card says why.
// Over a period of days `opening` is the net worth the evening before it
// began, and the change is measured from there, so that the whole period's
// income and spending are in it; over months it is null.
function insightWorth_(months, worths, flows, ratesMissing, today, whole, unit, opening) {
  const series = [{ key: 'net', label: 'Net worth', tone: 'teal' }];
  const known = worths.filter(function(worth) { return !worth.gap; });
  const when = function(worth) { return insightWhen_(worth.month, today); };
  const lines = [];
  if (known.length >= (opening === null ? 2 : 1)) {
    const first = opening === null ? known[0] : opening, last = known[known.length - 1];
    const firstWhen = opening === null ? when(first) : insightDayWords_(opening.day);
    const change = roundMoney_(last.net - first.net), begins = opening !== null && opening.starts ? ', when your records begin,' : '';
    lines.push({ text: change === 0 ? 'Net worth is the same as at ' + firstWhen + (begins === '' ? '' : ', when your records begin') + ': ' + whole(last.net) + '.'
      : 'Net worth ' + (change > 0 ? 'rose' : 'fell') + ' by ' + whole(Math.abs(change)) + ' between ' + firstWhen + begins + ' and ' + when(last) + ', to ' + whole(last.net) + '.' });
    const from = opening === null ? months.indexOf(first.month) : -1, to = months.indexOf(last.month);
    const between = flows.slice(from + 1, to + 1);
    if (between.some(function(flow) { return flow.gap; })) lines.push({ text: 'How much of that came from saving is left out: a ' + unit.one + ' in between has no income and spending figures.' });
    else if (ratesMissing) lines.push({ text: 'How much of that came from saving is left out: an exchange rate is missing, so the figures would not add up.' });
    else {
      let saved = 0;
      between.forEach(function(flow) { saved += flow.income - flow.spending; });
      saved = roundMoney_(saved);
      const rest = roundMoney_(change - saved);
      const signed = function(amount) { return (amount < 0 ? '\u2212' : '+') + whole(Math.abs(amount)); };
      // Over months the saving is that of the months after the first one, so they are named (0.43: "since Oct" read as "from October on").
      const savedOver = opening === null ? 'in ' + insightRange_(months.slice(from + 1, to + 1)) : 'since ' + firstWhen;
      lines.push({ text: signed(saved) + ' from saving (income minus spending ' + savedOver + '), and ' + signed(rest)
        + ' from everything else: what investments are worth, exchange rates, adjustments, accounts added, and the part of a shared account that is not yours.' });
    }
  }
  return {
    key:   'worth',
    title: 'Is my net worth growing?',
    sub:   'What you owned minus what you owed ' + unit.ends + ', at that day\u2019s exchange rate.',
    needs_text: known.length === 0 ? 'There is no net worth figure for these ' + unit.many + ' yet.' : known.length === 1 && opening === null ? 'The change in net worth needs two ' + unit.many + '. This is the first.' : '',
    lines: lines,
    legend: [],
    charts: known.length === 0 ? [] : [insightChart_('', 'Net worth ' + unit.ends, series, worths.map(function(worth) {
      return worth.gap ? { month: worth.month, gap: true } : { month: worth.month, gap: false, values: [worth.net], texts: [whole(worth.net)] };
    }), 'No figure')],
    stack: null,
    lists: [],
    tables: known.length === 0 ? [] : [insightTable_('Net worth by ' + unit.one, [unit.head, 'Net worth', 'Change'], worths.map(function(worth, i) {
      const label = insightPeriod_(worth.month).short_label;
      if (worth.gap) return { label: label, cells: [insightCell_('No figure', 'mut'), insightCell_('')] };
      const before = insightComparedWith_(worths, i, opening);
      const change = before === null ? null : roundMoney_(worth.net - before.net);
      return { label: label, cells: [insightCell_(whole(worth.net), worth.net < 0 ? 'neg' : ''),
        insightCell_(change === null ? '\u2013' : change === 0 ? 'No change' : (change > 0 ? '+' : '\u2212') + whole(Math.abs(change)))] };
    }))],
  };
}

// What piece `i` is compared with: the one before it, or for the first that has a figure what the period opened with.
function insightComparedWith_(worths, i, opening) {
  if (i > 0 && !worths[i - 1].gap) return worths[i - 1];
  return opening !== null && worths.slice(0, i).every(function(worth) { return worth.early === true; }) ? opening : null;
}

// ── 6. Debt ───────────────────────────────────────────────────────────────────

// What was owed at each month end (Debts' Total owed, for today), and the
// cost of debt in each month: spending in the cost-of-debt category, interest
// and fees, as Debts adds it up.
function insightDebt_(months, worths, flows, whole, unit, opening) {
  const costOf = function(flow) { return Object.prototype.hasOwnProperty.call(flow.groups, DEBT_COST_CATEGORY) ? flow.groups[DEBT_COST_CATEGORY].amount : 0; };
  const owedKnown = worths.filter(function(worth) { return !worth.gap; });
  const costKnown = flows.filter(function(flow) { return !flow.gap; });
  let cost = 0, anyOwed = false;
  costKnown.forEach(function(flow) { cost += costOf(flow); });
  cost = roundMoney_(cost);
  owedKnown.forEach(function(worth) { if (worth.owed !== 0) anyOwed = true; });
  const card = { key: 'debt', title: 'Debt', sub: '', needs_text: '', lines: [], legend: [], charts: [], stack: null, lists: [], tables: [] };
  if (!anyOwed && cost === 0) { card.needs_text = 'No debt in these ' + unit.many + ': nothing was owed, and no interest or fees were recorded.'; return card; }
  card.sub = 'What you owed ' + unit.ends + ', and what the debt cost you in interest and fees each ' + unit.one + '.';
  if (owedKnown.length > 0) {
    // Over a period of days, against the evening before it began.
    const first = opening === null ? owedKnown[0] : opening, last = owedKnown[owedKnown.length - 1];
    const asAt = opening === null ? insightAsAt_(first.month) : 'on ' + insightDayWords_(opening.day);
    const change = roundMoney_(last.owed - first.owed);
    card.lines.push({ text: 'You owe ' + whole(last.owed) + (owedKnown.length < 2 && opening === null ? '.' : change === 0 ? ', the same as ' + asAt + '.'
      : ', ' + whole(Math.abs(change)) + (change < 0 ? ' less' : ' more') + ' than ' + asAt + '.') });
    card.charts.push(insightChart_('Total owed', 'What was owed ' + unit.ends, [{ key: 'owed', label: 'Owed', tone: 'slate' }], worths.map(function(worth) {
      return worth.gap ? { month: worth.month, gap: true } : { month: worth.month, gap: false, values: [worth.owed], texts: [whole(worth.owed)] };
    }), 'No figure'));
  }
  if (costKnown.length > 0) {
    card.lines.push({ text: cost === 0 ? 'No interest or fees were recorded in these ' + unit.many + '.'
      : 'Interest and fees came to ' + whole(cost) + ' over ' + insightOver_(flows.map(function(flow) { return flow.month; }), costKnown.length, unit) + '.' });
    // Over a period of days with no cost at all, the sentence is enough: no chart of empty columns.
    if (unit.key === 'month' || cost !== 0) card.charts.push(insightChart_('Cost of debt', 'Interest and fees ' + unit.each, [{ key: 'cost', label: 'Interest and fees', tone: 'amber' }], flows.map(function(flow) {
      return flow.gap ? { month: flow.month, gap: true } : { month: flow.month, gap: false, values: [costOf(flow)], texts: [whole(costOf(flow))] };
    }), 'No figures'));
  }
  card.tables = [insightTable_('What was owed and what the debt cost, by ' + unit.one, [unit.head, 'Owed', 'Interest and fees'], months.map(function(month, i) {
    return { label: insightPeriod_(month).short_label, cells: [
      worths[i].gap ? insightCell_('No figure', 'mut') : insightCell_(whole(worths[i].owed)),
      flows[i].gap ? insightCell_('No figures', 'mut') : insightCell_(whole(costOf(flows[i]))),
    ] };
  }))];
  return card;
}
