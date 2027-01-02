// =============================================================================
// LEDGER — Insights, "Year in review" (0.87): one calendar year on one page.
// Income and spending are the ones of "Income and spending over time", whose
// chart and months this view opens; what is owed and net worth are the ones of
// Debt and of Net worth. Nothing is worked out a second way.
//
// Debt and net worth are measured from the end of the December before. In the
// first year with records there is none: they are measured from the end of the
// first month with a figure, so that opening balances are neither a gain nor a
// debt. Debt cleared is how much less is owed: interest added to a debt and
// money borrowed since take away from it.
// =============================================================================

function insightYearView_(f) {
  const built = insightFlowView_(f, 'year'), node = built.nodes.year;
  const whole = f.whole, year = f.span.year;
  node.crumb = 'Year in review';
  node.title = year + (f.span.current === true ? ' so far' : '') + ' in review';
  if (node.chart === null) return built;

  const costOf = function(flow) { return Object.prototype.hasOwnProperty.call(flow.groups, DEBT_COST_CATEGORY) ? flow.groups[DEBT_COST_CATEGORY].amount : 0; };
  const income = insSum_(f.known, function(flow) { return flow.income; }), spending = insSum_(f.known, function(flow) { return flow.spending; });
  const cost = insSum_(f.known, costOf), kept = roundMoney_(income - spending);
  const groups = {};
  f.known.forEach(function(flow) {
    Object.keys(flow.groups).forEach(function(key) {
      if (!Object.prototype.hasOwnProperty.call(groups, key)) groups[key] = { label: flow.groups[key].label, amount: 0 };
      groups[key].amount += flow.groups[key].amount;
    });
  });
  const top = Object.keys(groups).map(function(key) { return groups[key]; }).sort(function(a, b) { return b.amount - a.amount; })[0];

  const worths = f.worths.filter(function(worth) { return !worth.gap; });
  const from = f.eveOfYear !== null && !f.eveOfYear.gap ? f.eveOfYear : worths[0], to = worths[worths.length - 1];
  const measured = worths.length > 0 && from !== to;
  const change = measured ? roundMoney_(to.net - from.net) : 0, cleared = measured ? roundMoney_(from.owed - to.owed) : 0;
  const since = measured ? 'Since ' + insightWhen_(from.month, f.today) : 'Needs two month ends';

  node.headline = 'In ' + year + ' ' + whole(income) + ' came in and ' + whole(spending) + ' was spent'
    + (!(income > 0) ? '' : kept >= 0 ? ', so you kept ' + whole(kept) : ', ' + whole(-kept) + ' more than came in') + '.'
    + (!measured ? '' : ' Net worth ' + (change === 0 ? 'did not change' : (change > 0 ? 'rose ' : 'fell ') + whole(Math.abs(change)))
      + (cleared === 0 ? '.' : cleared > 0 ? ' and you owe ' + whole(cleared) + ' less.' : ' and you owe ' + whole(-cleared) + ' more.'));
  node.stats = [
    insStat_('Income', whole(income)),
    insStat_('Spending', whole(spending), top === undefined || !(top.amount > 0) ? '' : 'Most on ' + top.label + ', ' + insightShare_(top.amount, spending)),
    explained_(insStat_(cleared < 0 ? 'Debt added' : 'Debt cleared', measured ? whole(Math.abs(cleared)) : '\u2013', since, cleared < 0 ? 'neg' : ''), debtClearedInfo_(cleared < 0)),
    explained_(insStat_('Interest and fees', whole(cost), 'Counted in Spending'), interestInfo_()),
    explained_(insStat_('Net worth', measured ? change === 0 ? 'No change' : insSigned_(f, change) : '\u2013', since, change < 0 ? 'neg' : ''), netWorthChangeInfo_()),
  ];
  node.notes = [{ tone: '', text: 'Debt cleared is how much less you owe, cards included. Interest added to a debt and new borrowing take away from it.' }].concat(node.notes);

  const last = f.months.length - 1;
  node.table = insTable_('The year month by month', [['Month', false], ['Income', true], ['Spending', true], ['Owed', true], ['Net worth', true]], f.months.map(function(month, i) {
    const flow = f.flows[i], worth = f.worths[i];
    return insRow_(month, [insCell_(insightPeriod_(month).short_label, i)]
      .concat(flow.gap ? [insCell_('No figures', null, 'mut'), insCell_('', null)] : [insCell_(whole(flow.income), flow.income), insCell_(whole(flow.spending), flow.spending)])
      .concat(worth.gap ? [insCell_('No figure', null, 'mut'), insCell_('', null)] : [insCell_(whole(worth.owed), worth.owed), insCell_(whole(worth.net), worth.net, worth.net < 0 ? 'neg' : '')]),
      { drill: !flow.gap && flow.spending > 0 ? 'year/' + month : '' });
  }), [0, 'up'], insRow_('_total', [insCell_('The year'), insCell_(whole(income)), insCell_(whole(spending)),
    insCell_(f.worths[last].gap ? '' : whole(f.worths[last].owed)), insCell_(f.worths[last].gap ? '' : whole(f.worths[last].net), 0, !f.worths[last].gap && f.worths[last].net < 0 ? 'neg' : '')]));
  return built;
}
