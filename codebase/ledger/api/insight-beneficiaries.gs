// =============================================================================
// LEDGER — Insights, "By beneficiary" (0.54): who the spending was for, as a
// ring with its legend and the same figures in a table, each person set
// against the period of the same length just before. A beneficiary opens
// their categories, a category its transactions.
//
// Count once: a transaction split between several people is each person's
// share and no more (beneficiaryAmounts_, to the penny), so the people add up
// to the spending exactly, and to what Budget's By beneficiary says for the
// same month. It covers the months the sheet holds, as every view that lists
// transactions does.
// =============================================================================

// Each person's part of every row, as a row of its own: `amount` is the part
// and `full` the whole transaction.
function insightShares_(rows) {
  const shares = [];
  rows.forEach(function(row) {
    row.parts.forEach(function(part) { if (part.amount !== 0) shares.push(Object.assign({}, row, { amount: part.amount, full: row.amount, who: part.who })); });
  });
  return shares;
}

function insightBeneficiariesView_(f) {
  const has = function(object, key) { return Object.prototype.hasOwnProperty.call(object, key); };
  const nodes = {}, root = 'beneficiaries', crumb = 'By beneficiary';
  const listed = insightListed_(f);
  const rows = insightSpendRows_(f, listed.pieceOf);
  const total = insSum_(rows, function(row) { return row.amount; });
  if (!(total > 0)) {
    nodes[root] = insBare_(root, crumb, 'No spending was recorded ' + (listed.pieces.length === 0 ? 'in these ' + f.unit.many : insIn_(listed.pieces)) + '.');
    return { root: root, nodes: nodes };
  }
  const nameOf = function(row) { return has(f.names, row.who) ? f.names[row.who] : row.who; };
  const people = insGroup_(insightShares_(rows), function(row) { return row.who; }, nameOf);
  const range = insIn_(listed.pieces);

  // The period before, person by person: only while every piece of both periods is rows of the sheet.
  const before = insightBefore_(f);
  // Where the records begin: a period that ends before that day has nothing in it to compare with.
  let firstDay = '';
  f.transactions.forEach(function(row) { const day = transactionDay_(row); if (day !== '' && (firstDay === '' || day < firstDay)) firstDay = day; });
  const comparable = !listed.partial && firstDay !== '' && before.to >= firstDay && before.pieces.every(function(piece) { return f.inSheet(piece.slice(0, 7)); });
  const was = {};
  if (comparable) {
    const wanted = {};
    before.pieces.forEach(function(piece) { wanted[piece] = true; });
    const pieceOfBefore = before.pieces.length === 1 && before.pieces[0].length !== 7
      ? function(at) { const day = at.slice(0, 10); return day >= before.from && day <= before.to ? before.pieces[0] : ''; }
      : function(at) { return has(wanted, at.slice(0, 7)) ? at.slice(0, 7) : ''; };
    insightShares_(insightSpendRows_(f, pieceOfBefore)).forEach(function(row) { was[row.who] = (has(was, row.who) ? was[row.who] : 0) + row.amount; });
  }
  // '+£12', '−£12', 'no change', 'new' (nothing before), or a dash when there is nothing to compare with.
  const change = function(group) {
    if (!comparable) return insCell_('\u2013', 0);
    const earlier = roundMoney_(has(was, group.key) ? was[group.key] : 0);
    const moved = roundMoney_(group.amount - earlier);
    if (earlier === 0) return insCell_('new', moved, 'neg');
    return insCell_(moved === 0 ? 'no change' : insSigned_(f, moved) + (moved > 0 ? ' more' : ' less'), moved, moved > 0 ? 'neg' : moved < 0 ? 'pos' : '');
  };

  const drawn = people.slice(0, INSIGHT_SLICES_SHOWN), folded = people.slice(INSIGHT_SLICES_SHOWN);
  const hint = 'Select a beneficiary to see their categories.';
  const slices = drawn.map(function(group, i) {
    return { key: group.key, label: group.label, value: group.amount, text: f.whole(group.amount), note: insightShare_(group.amount, total), slot: i, drill: root + '/' + group.key,
      tip: insTip_(group.label, [['Spent', f.whole(group.amount), i], ['Share', insightShare_(group.amount, total)], ['Transactions', String(group.count)]]
        .concat(comparable ? [['Against ' + before.words, change(group).text]] : []), hint) };
  });
  if (folded.length > 0) {
    const rest = insSum_(folded, function(group) { return group.amount; });
    const label = countText_(folded.length, 'other', 'others');
    slices.push({ key: '_rest', label: label, value: rest, text: f.whole(rest), note: insightShare_(rest, total), slot: INSIGHT_SLOT_REST, drill: '',
      tip: insTip_(label, [['Spent', f.whole(rest), INSIGHT_SLOT_REST], ['Share', insightShare_(rest, total)]], 'Each is named in the table.') });
  }
  const first = people[0];
  const notes = (listed.partial ? [{ tone: '', text: insightPartialNote_(f) }] : [])
    .concat([{ tone: '', text: 'A transaction split between several people counts each person\u2019s share once, so the people add up to the spending.'
      + (comparable ? ' Change is against ' + before.words + ' (' + before.range + ').' : ' There is nothing in the sheet to set ' + before.words + ' against, so Change is left empty.') }]);
  nodes[root] = insNode_(root, crumb, {
    headline: people.length === 1 ? 'All of the ' + f.whole(total) + ' spent ' + range + ' was for ' + first.label + '.'
      : 'Most of the ' + f.whole(total) + ' spent ' + range + ' was for ' + first.label + ': ' + f.whole(first.amount) + ' (' + insightShare_(first.amount, total) + ').',
    stats: [insStat_('Spent', f.whole(total)), insStat_('Most for', f.whole(first.amount), first.label + ' \u00b7 ' + insightShare_(first.amount, total))]
      .concat(people.length > 1 ? [insStat_('Then', f.whole(people[1].amount), people[1].label + ' \u00b7 ' + insightShare_(people[1].amount, total))] : [])
      .concat([insStat_('Beneficiaries', String(people.length))]),
    notes: notes,
    chart: { kind: 'donut', label: 'Spending by beneficiary', hint: hint, center: { label: 'Spent', text: f.whole(total) }, slices: slices },
    table: insTable_('Spending by beneficiary', [['Beneficiary', false], ['Spent', true], ['Share', true], ['Transactions', true], ['Change', true]], people.map(function(group, i) {
      return insRow_(group.key, [insCell_(group.label), insCell_(f.whole(group.amount), group.amount), insCell_(insightShare_(group.amount, total), group.amount / total), insCell_(String(group.count), group.count), change(group)],
        { mark: i < INSIGHT_SLICES_SHOWN ? group.key : '_rest', drill: root + '/' + group.key, slot: i < INSIGHT_SLICES_SHOWN ? i : INSIGHT_SLOT_REST });
    }), [1, 'down'], insRow_('_total', [insCell_('Total'), insCell_(f.whole(total), total), insCell_('100%', 1), insCell_(String(rows.length)), insCell_('')])),
  });

  people.forEach(function(group) {
    const under = root + '/' + group.key;
    const categories = insGroup_(group.rows, function(row) { return row.cat; }, function(row) { return row.catLabel; });
    nodes[under] = insRanked_(f, {
      id: under, crumb: group.label, groups: categories, total: group.amount, column: 'Category', things: ['category', 'categories'],
      headline: f.whole(group.amount) + ' was for ' + group.label + ' ' + range
        + (categories.length === 1 ? ', all of it on ' + categories[0].label + '.' : ', most of it on ' + categories[0].label + ' (' + insightShare_(categories[0].amount, group.amount) + ').'),
      hint: 'Select a category to see its transactions.',
      drillOf: function(category) { return under + '/' + category.key; },
      stats: [insStat_('Of all spending', insightShare_(group.amount, total))],
    });
    categories.forEach(function(category) {
      nodes[under + '/' + category.key] = insLeaf_(f, under + '/' + category.key, category.label, category.rows, listed.pieces, 'on ' + category.label + ' for ' + group.label);
    });
  });
  return { root: root, nodes: nodes };
}
