// =============================================================================
// LEDGER — Insights, the views about what was spent (since 0.45): by
// category, essential or not and who for, and by payee. Each is given the
// facts (insightFacts_) and answers { root, nodes } for view_insight
// (insight-view.gs has the shell and the pieces).
// =============================================================================

// How many days of the period have gone by: its first day to its last, or to
// today when the period is not over.
function insightDaysSoFar_(f) {
  const from = insightPeriod_(f.months[0]).from, to = insightPeriod_(f.months[f.months.length - 1]).to;
  return daysBetween_(from, to > f.today ? f.today : to) + 1;
}

// ── Spending by category ──────────────────────────────────────────────────────

// The top level is Home's own spending by category for every piece that has
// figures, a month read from a report included. Subcategories and
// transactions exist only while a month is in the sheet, so the two levels
// under it cover those months and say so when that is fewer.
function insightCategoriesView_(f) {
  const has = function(object, key) { return Object.prototype.hasOwnProperty.call(object, key); };
  const nodes = {}, root = 'categories', crumb = 'Spending by category';
  const listed = insightListed_(f);
  const rows = insightSpendRows_(f, listed.pieceOf);
  const totals = {}, labels = {};
  let spending = 0;
  f.known.forEach(function(flow) {
    spending += flow.spending;
    Object.keys(flow.groups).forEach(function(key) {
      totals[key] = (has(totals, key) ? totals[key] : 0) + flow.groups[key].amount;
      if (!has(labels, key) || flow.source === 'sheet') labels[key] = flow.groups[key].label;
    });
  });
  spending = roundMoney_(spending);
  if (!(spending > 0)) {
    nodes[root] = insBare_(root, crumb, 'No spending was recorded ' + insIn_(f.months) + '.');
    return { root: root, nodes: nodes };
  }
  const byCategory = insGroup_(rows, function(row) { return row.cat; }, function(row) { return row.catLabel; });
  const countOf = {};
  byCategory.forEach(function(group) { countOf[group.key] = group; });
  const groups = Object.keys(totals).map(function(key) { return { key: key, label: labels[key], amount: roundMoney_(totals[key]), count: has(countOf, key) ? countOf[key].count : 0 }; })
    .filter(function(group) { return group.amount > 0; })
    .sort(function(a, b) { return b.amount - a.amount || a.label.toLowerCase().localeCompare(b.label.toLowerCase()); });
  const over = insightOver_(f.months, f.known.length, f.unit);
  const top = groups[0];
  nodes[root] = insRanked_(f, {
    id: root, crumb: crumb, groups: groups, total: spending, column: 'Category', things: ['category', 'categories'], counts: !listed.partial,
    headline: f.whole(spending) + ' spent over ' + over + (groups.length === 1 ? ', all of it on ' + top.label + '.' : ', most of it on ' + top.label + ' (' + insightShare_(top.amount, spending) + ').'),
    hint: 'Select a category to see what is in it.',
    drillOf: function(group) { return has(countOf, group.key) ? root + '/' + group.key : ''; },
    stats: [explained_(insStat_('A day on average', f.whole(roundMoney_(spending / insightDaysSoFar_(f)))), dailyAverageInfo_())],
    notes: listed.partial ? [{ tone: '', text: 'Subcategories and transactions can be opened for ' + insightRange_(f.listMonths) + ': the transactions of earlier months have left the sheet, and only their totals are kept.' }] : [],
  });
  const listedOver = insightOver_(listed.pieces, listed.pieces.length, f.unit);
  byCategory.forEach(function(category) {
    const id = root + '/' + category.key;
    const subs = insGroup_(category.rows, function(row) { return row.sub; }, function(row) { return row.subLabel; });
    nodes[id] = insRanked_(f, {
      id: id, crumb: category.label, groups: subs, total: category.amount, column: 'Subcategory', things: ['subcategory', 'subcategories'],
      headline: f.whole(category.amount) + ' went on ' + category.label + ' over ' + listedOver
        + (subs.length === 1 ? ', all of it on ' + subs[0].label + '.' : ', most of it on ' + subs[0].label + ' (' + insightShare_(subs[0].amount, category.amount) + ').'),
      hint: 'Select a subcategory to see its transactions.',
      drillOf: function(group) { return id + '/' + group.key; },
      stats: [insStat_('Of all spending', insightShare_(category.amount, insSum_(rows, function(row) { return row.amount; })))],
    });
    subs.forEach(function(sub) { nodes[id + '/' + sub.key] = insLeaf_(f, id + '/' + sub.key, sub.label, sub.rows, listed.pieces, 'on ' + sub.label); });
  });
  return { root: root, nodes: nodes };
}

// ── Where the money went: essential or not, and who for ───────────────────────

// Two faces of the same spending, each a donut: how much was essential (each
// category says which it is, in the categories tab), and who it was for (a
// transaction's Who for; one for nobody else is for you). A slice opens its
// categories, a category its transactions. Both cover the months in the sheet.
function insightSplitView_(f) {
  const nodes = {}, root = 'split', who = 'split/who';
  const listed = insightListed_(f);
  const rows = insightSpendRows_(f, listed.pieceOf);
  const total = insSum_(rows, function(row) { return row.amount; });
  const range = insIn_(listed.pieces);
  const tabs = function(selected) {
    return [{ node: root, label: 'Essential or not', selected: selected === root }, { node: who, label: 'Who it was for', selected: selected === who }];
  };
  const notes = listed.partial ? [{ tone: '', text: insightPartialNote_(f) }] : [];
  if (!(total > 0)) {
    const none = 'No spending was recorded ' + (listed.pieces.length === 0 ? 'in these ' + f.unit.many : range) + '.';
    nodes[root] = insBare_(root, 'Where the money went', none, { tabs: tabs(root) });
    nodes[who] = insBare_(who, 'Where the money went', none, { tabs: tabs(who) });
    return { root: root, nodes: nodes };
  }

  // A donut of `groups` with its table; a slice opens the categories in it.
  const donut = function(id, groups, headline, stats, column, label, subjectOf, leafWords) {
    const drawn = groups.slice(0, INSIGHT_SLICES_SHOWN), folded = groups.slice(INSIGHT_SLICES_SHOWN);
    const slices = drawn.map(function(group, i) {
      return { key: group.key, label: group.label, value: group.amount, text: f.whole(group.amount), note: insightShare_(group.amount, total), slot: i, drill: id + '/' + group.key,
        tip: insTip_(group.label, [['Spent', f.whole(group.amount), i], ['Share', insightShare_(group.amount, total)], ['Transactions', String(group.count)]], 'Select to see its categories.') };
    });
    if (folded.length > 0) {
      const rest = insSum_(folded, function(group) { return group.amount; });
      slices.push({ key: '_rest', label: countText_(folded.length, 'other', 'others'), value: rest, text: f.whole(rest), note: insightShare_(rest, total), slot: INSIGHT_SLOT_REST, drill: '',
        tip: insTip_(countText_(folded.length, 'other', 'others'), [['Spent', f.whole(rest), INSIGHT_SLOT_REST], ['Share', insightShare_(rest, total)]], 'Each is named in the table.') });
    }
    nodes[id] = insNode_(id, 'Where the money went', {
      headline: headline, stats: stats, tabs: tabs(id), notes: notes,
      chart: { kind: 'donut', label: label, hint: 'Select a slice to see its categories.', center: { label: 'Spent', text: f.whole(total) }, slices: slices },
      table: insTable_(label, [[column, false], ['Spent', true], ['Share', true], ['Count', true]], groups.map(function(group, i) {
        return insRow_(group.key, [insCell_(group.label), insCell_(f.whole(group.amount), group.amount), insCell_(insightShare_(group.amount, total), group.amount / total), insCell_(String(group.count), group.count)],
          { mark: i < INSIGHT_SLICES_SHOWN ? group.key : '_rest', drill: id + '/' + group.key, slot: i < INSIGHT_SLICES_SHOWN ? i : INSIGHT_SLOT_REST });
      }), [1, 'down'], insRow_('_total', [insCell_('Total'), insCell_(f.whole(total), total), insCell_('100%', 1), insCell_('')])),
    });
    groups.forEach(function(group) {
      const under = id + '/' + group.key;
      const categories = insGroup_(group.rows, function(row) { return row.cat; }, function(row) { return row.catLabel; });
      nodes[under] = insRanked_(f, {
        id: under, crumb: group.label, groups: categories, total: group.amount, column: 'Category', things: ['category', 'categories'],
        headline: f.whole(group.amount) + ' ' + subjectOf(group) + ' ' + range
          + (categories.length === 1 ? ', all of it on ' + categories[0].label + '.' : ', most of it on ' + categories[0].label + ' (' + insightShare_(categories[0].amount, group.amount) + ').'),
        hint: 'Select a category to see its transactions.',
        drillOf: function(category) { return under + '/' + category.key; },
        stats: [insStat_('Of all spending', insightShare_(group.amount, total))],
      });
      categories.forEach(function(category) {
        nodes[under + '/' + category.key] = insLeaf_(f, under + '/' + category.key, category.label, category.rows, listed.pieces, 'on ' + category.label + leafWords(group));
      });
    });
  };

  // Essential or not. The order is fixed, so a colour always means the same.
  const needLabel = {};
  needLabel[HOME_ESSENTIAL] = 'Essential'; needLabel[HOME_DISCRETIONARY] = 'Discretionary';
  const needKey = function(row) { return Object.prototype.hasOwnProperty.call(needLabel, row.need) ? row.need : '_unmarked'; };
  const found = insGroup_(rows, needKey, function(row) { return Object.prototype.hasOwnProperty.call(needLabel, row.need) ? needLabel[row.need] : 'Not marked either way'; });
  const needs = [HOME_ESSENTIAL, HOME_DISCRETIONARY, '_unmarked'].map(function(key) { return found.filter(function(group) { return group.key === key; })[0]; }).filter(function(group) { return group !== undefined; });
  const amountOf = function(key) { const group = needs.filter(function(entry) { return entry.key === key; })[0]; return group === undefined ? 0 : group.amount; };
  const essential = amountOf(HOME_ESSENTIAL), discretionary = amountOf(HOME_DISCRETIONARY);
  donut(root, needs,
    discretionary === 0 && essential === total ? 'All of the ' + f.whole(total) + ' spent ' + range + ' was essential.'
      : essential === 0 && discretionary === total ? 'None of the ' + f.whole(total) + ' spent ' + range + ' was essential: all of it was discretionary.'
      : insightShare_(essential, total) + ' of the ' + f.whole(total) + ' spent ' + range + ' was essential: ' + f.whole(essential) + '. ' + f.whole(discretionary) + ' was discretionary.',
    [explained_(insStat_('Essential', f.whole(essential), insightShare_(essential, total) + ' of spending'), necessityInfo_()), insStat_('Discretionary', f.whole(discretionary), insightShare_(discretionary, total) + ' of spending'), insStat_('Spent', f.whole(total))],
    'Kind', 'Spending that was essential and spending that was not', function(group) { return 'was ' + group.label.toLowerCase(); }, function(group) { return ' (' + group.label.toLowerCase() + ')'; });

  // Who it was for: each person's part of a transaction is a row of its own.
  const shares = [];
  rows.forEach(function(row) {
    row.parts.forEach(function(part) { if (part.amount !== 0) shares.push(Object.assign({}, row, { amount: part.amount, full: row.amount, who: part.who })); });
  });
  const people = insGroup_(shares, function(row) { return row.who; }, function(row) { return Object.prototype.hasOwnProperty.call(f.names, row.who) ? f.names[row.who] : row.who; });
  const first = people[0];
  donut(who, people,
    people.length === 1 ? 'All of the ' + f.whole(total) + ' spent ' + range + ' was for ' + first.label + '.'
      : 'Most of the ' + f.whole(total) + ' spent ' + range + ' was for ' + first.label + ': ' + f.whole(first.amount) + ' (' + insightShare_(first.amount, total) + ').',
    [insStat_('Most for', f.whole(first.amount), first.label + ' \u00b7 ' + insightShare_(first.amount, total))]
      .concat(people.length > 1 ? [insStat_('Then', f.whole(people[1].amount), people[1].label + ' \u00b7 ' + insightShare_(people[1].amount, total))] : [])
      .concat([insStat_('People', String(people.length)), insStat_('Spent', f.whole(total))]),
    'Who for', 'Spending by who it was for', function(group) { return 'was for ' + group.label; }, function(group) { return ' for ' + group.label; });
  return { root: root, nodes: nodes };
}

// ── Top payees ────────────────────────────────────────────────────────────────

// Who the spending went to, over the months the sheet holds. Spending with no
// payee is a row of its own, so the rows add up to all of it.
function insightPayeesView_(f) {
  const nodes = {}, root = 'payees', crumb = 'Top payees';
  const listed = insightListed_(f);
  const rows = insightSpendRows_(f, listed.pieceOf);
  const total = insSum_(rows, function(row) { return row.amount; });
  if (!(total > 0)) {
    nodes[root] = insBare_(root, crumb, 'No spending was recorded ' + (listed.pieces.length === 0 ? 'in these ' + f.unit.many : insIn_(listed.pieces)) + '.');
    return { root: root, nodes: nodes };
  }
  const groups = insGroup_(rows, function(row) { return row.payee === '' ? '_none' : row.payee; }, function(row) { return row.payee === '' ? 'No payee recorded' : row.payeeLabel; });
  const named = groups.filter(function(group) { return group.key !== '_none'; });
  const range = insIn_(listed.pieces);
  nodes[root] = insRanked_(f, {
    id: root, crumb: crumb, groups: groups, total: total, column: 'Payee', things: ['payee', 'payees'],
    headline: named.length === 0 ? f.whole(total) + ' was spent ' + range + ', none of it with a payee recorded.'
      : f.whole(total) + ' was spent ' + range + ' with ' + countText_(named.length, 'payee', 'payees') + ', most of it with ' + named[0].label + ': ' + f.whole(named[0].amount) + ' (' + insightShare_(named[0].amount, total) + ').',
    hint: 'Select a payee to see its transactions.',
    drillOf: function(group) { return root + '/' + group.key; },
    notes: listed.partial ? [{ tone: '', text: insightPartialNote_(f) }] : [],
  });
  groups.forEach(function(group) {
    nodes[root + '/' + group.key] = insLeaf_(f, root + '/' + group.key, group.label, group.rows, listed.pieces, group.key === '_none' ? 'with no payee recorded' : 'with ' + group.label);
  });
  return { root: root, nodes: nodes };
}
