// =============================================================================
// LEDGER — Payees: what the screen can show (0.55). The screen shows ONE thing
// at a time, chosen from a "Show" dropdown: the list of payees, the same list
// narrowed to the ones with no type, or spending added up one way (by type, by
// place, online and in person). Each of the three sums is a view of its own,
// with the width of the body: bars, and the same figures as a table. Until
// 0.55 they were three small cards beside the list. Reads only: the figures
// are worked out in payees-view.gs and handed in.
// =============================================================================

// The view the screen opens on, and the one that narrows the list to payees
// with no type (the page then asks with `unset_only`).
const PAYEE_VIEW_ALL   = 'all';
const PAYEE_VIEW_UNSET = 'unset';

// The words of the screen's forms that its fields do not carry themselves:
// the three groups the fields stand in, and the edit form's own.
function payeeFormWords_() {
  return {
    groups: { identity: 'Who it is', place: 'Type and place', links: 'What it is tied to' },
    name_label: 'Name', type_label: 'Type', channel_label: 'Channel', area_label: 'Area',
    edit: { title: 'Edit payee', hint: 'A change of name applies to every transaction of this payee.', save_label: 'Save changes', cancel_label: 'Cancel' },
  };
}

// One sum as a view: { key, label, kind: 'breakdown', title, headline, chart, table, note, empty_text }.
// `groups` is { label: amount } and `counts` { label: how many payees }; the
// largest comes first and "Not set" is always named. The chart and the table
// have the shapes Insights draws (insight-view.gs), so the page draws them
// with the same pieces.
function payeeBreakdown_(key, label, card, counts, total, noun, note) {
  const share = function(row) { return row.share_text === '' ? '\u2013' : row.share_text; };
  const countOf = function(row) { return Object.prototype.hasOwnProperty.call(counts, row.label) ? counts[row.label] : 0; };
  const top = card.rows.length > 0 ? card.rows[0] : null;
  const items = card.rows.map(function(row, i) {
    return { key: 'g' + i, label: row.label, value: Number(row.amount) || 0, text: row.amount_text, note: row.share_text, slot: row.unset ? INSIGHT_SLOT_REST : INSIGHT_SLOT_MAIN, drill: '',
      tip: insTip_(row.label, [['Spent', row.amount_text, row.unset ? INSIGHT_SLOT_REST : INSIGHT_SLOT_MAIN], ['Share', share(row)]].concat(countOf(row) > 0 ? [['Payees', String(countOf(row))]] : [])) };
  });
  const rows = card.rows.map(function(row, i) {
    return insRow_('g' + i, [insCell_(row.label, row.label.toLowerCase(), row.unset ? 'mut' : ''), insCell_(countOf(row) > 0 ? String(countOf(row)) : '\u2013', countOf(row)),
      insCell_(row.amount_text, Number(row.amount) || 0), insCell_(share(row), Number(row.amount) || 0)]);
  });
  return {
    key: key, label: label, kind: 'breakdown', title: card.title,
    // The finding in a sentence, as on Insights: where most of it went.
    headline: top === null ? '' : 'Most was spent ' + noun.most.replace('{label}', top.label) + ': ' + top.amount_text + (top.share_text === '' ? '' : ' (' + top.share_text + ')') + '.',
    chart: card.rows.length === 0 ? null : { kind: 'hbar', label: card.title, hint: '', diverging: false, items: items },
    table: card.rows.length === 0 ? null : insTable_(card.title, [[noun.column, false], ['Payees', true], ['Spent', true], ['Share', true]], rows, [2, 'down']),
    note: note, empty_text: card.empty_text,
  };
}

// What the screen can show, for view_payees: `show` is the dropdown (its word,
// its entries and the one the screen opens on) and `views` what each entry is.
// `cards` are the three sums as payees-view.gs works them out, `counts` how
// many payees stand under each label of each, `unsetCount` how many have no type.
function payeeViews_(cards, counts, unsetCount, cardsNote) {
  const byKey = {};
  cards.forEach(function(card) { byKey[card.key] = card; });
  const views = [
    { key: PAYEE_VIEW_ALL, label: 'All payees', kind: 'list' },
    payeeBreakdown_('type', 'By type', byKey.type, counts.type, 0, { column: 'Type', most: 'with payees of type {label}' }, cardsNote),
    payeeBreakdown_('place', 'By place', byKey.place, counts.place, 0, { column: 'Place', most: 'in {label}' }, cardsNote),
    payeeBreakdown_('channel', 'Online and in person', byKey.channel, counts.channel, 0, { column: 'Channel', most: 'as {label}' }, cardsNote),
    { key: PAYEE_VIEW_UNSET, label: 'Not set up', kind: 'list', count: unsetCount,
      note: unsetCount === 0 ? 'Every payee has a type.' : countText_(unsetCount, 'payee has', 'payees have') + ' no type yet. Open one and choose Edit to set it.' },
  ];
  return {
    show: { label: 'Show', default_view: PAYEE_VIEW_ALL, unset_view: PAYEE_VIEW_UNSET, table_title: 'The figures',
      options: views.map(function(view) { return { value: view.key, label: view.label + (view.key === PAYEE_VIEW_UNSET ? ' (' + unsetCount + ')' : '') }; }) },
    views: views,
  };
}
