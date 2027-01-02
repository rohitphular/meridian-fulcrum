// =============================================================================
// LEDGER — Lookups: the lists the other lists belong to (1.12). The name of a
// kind, a category, a type or a group of accounts is in one row, and the rows
// under it hold its key. A reader gets a row with the names filled in, so only
// this file and the seed know that they are kept apart.
// =============================================================================

// For each list: what it belongs to, the column that says which, and what is
// taken from there. Built inside a function (load order).
function lookupParents_() {
  return {
    account_types:   [{ tab: 'account_type_groups', key: 'type_key', columns: ['type_value'] }],
    account_scopes:  [{ tab: 'scopes', key: 'scope_key', columns: ['scope_value'] }],
    category_groups: [{ tab: 'category_kinds', key: 'kind_key', columns: [] }],
    categories:      [{ tab: 'category_groups', key: 'category_key', columns: ['category_value', 'icon'] },
      { tab: 'category_kinds', key: 'kind_key', columns: ['kind_value'] }],
  };
}

function parentsOf_(name) {
  const parents = lookupParents_();
  return Object.prototype.hasOwnProperty.call(parents, name) ? parents[name] : [];
}

// The rows of one list with what their parents hold filled in. A row whose
// parent is missing keeps what it has itself, or an empty name (check_lookups
// says so).
function withParents_(name, rows) {
  parentsOf_(name).forEach(function(parent) {
    if (parent.columns.length === 0) return;
    const index = {};
    liveRows_(sheetToObjects(lookupSheet_(parent.tab))).forEach(function(row) { index[textOf_(row[parent.key])] = row; });
    rows.forEach(function(row) {
      const key = textOf_(row[parent.key]), known = Object.prototype.hasOwnProperty.call(index, key);
      parent.columns.forEach(function(column) { row[column] = known ? index[key][column] : textOf_(row[column]); });
    });
  });
  return rows;
}
