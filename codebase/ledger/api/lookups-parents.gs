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

// ── The sheet as it was before 1.12 ───────────────────────────────────────────

// Moves the names out of the lists they were repeated in, once: under the lock,
// before any change. The new rows go in first and the old columns go last, so a
// run cut short is finished by the next one. A parent's id is made from its key,
// as jobs/migrations/0020_parent_lists.py makes it, so both stores hold one row.
function splitLists_() {
  const old = ss_().getSheetByName(CATEGORIES_SHEET);
  if (!old || rawHeaders_(old).indexOf('category_value') === -1) return;
  // What the old rows say of each parent: a category's kind is on them too.
  const moves = [
    { from: 'account_types',  to: 'account_type_groups', key: 'type_key',     columns: ['type_value'] },
    { from: 'account_scopes', to: 'scopes',              key: 'scope_key',    columns: ['scope_value'] },
    { from: 'categories',     to: 'category_kinds',      key: 'kind_key',     columns: ['kind_value'] },
    { from: 'categories',     to: 'category_groups',     key: 'category_key', columns: ['category_value', 'kind_key', 'icon'] },
  ];
  moves.forEach(function(move) {
    const sheet = lookupSheet_(move.to), have = {}, made = {};
    sheetToObjects(sheet).forEach(function(row) { have[textOf_(row[move.key])] = true; });
    const rows = sheetToObjects(lookupSheet_(move.from));
    liveRows_(rows).concat(rows).forEach(function(row) {
      const key = textOf_(row[move.key]);
      if (key === '' || have[key] === true) return;
      const created = isoText_(row.created_at), updated = isoText_(row.updated_at);
      if (!Object.prototype.hasOwnProperty.call(made, key)) {
        made[key] = { id: parentId_(move.to, key), created_at: created, updated_at: updated, deleted_at: '' };
        made[key][move.key] = key;
        move.columns.forEach(function(column) { made[key][column] = row[column]; });
      }
      if (created < made[key].created_at) made[key].created_at = created;
      if (updated > made[key].updated_at) made[key].updated_at = updated;
    });
    const keys = Object.keys(made);
    keys.forEach(function(key) { appendObject_(sheet, made[key]); });
    console.log('splitLists_: list=' + move.to + ' added=' + keys.length);
  });
  [['account_types', ['type_value']], ['account_scopes', ['scope_value']], ['categories', ['kind_value', 'icon', 'category_value']]].forEach(function(entry) {
    const sheet = ss_().getSheetByName(entry[0]);
    entry[1].forEach(function(column) {
      const at = rawHeaders_(sheet).indexOf(column);
      if (at === -1) return;
      markDirty_(entry[0]);
      sheet.deleteColumn(at + 1);
    });
    delete EXECUTION_.sheets[entry[0]];
  });
}

// jobs/migrations/0020_parent_lists.py: md5('<table>:<key>')::uuid.
function parentId_(table, key) {
  const hex = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, table + ':' + key, Utilities.Charset.UTF_8)
    .map(function(byte) { return ('0' + (byte & 0xff).toString(16)).slice(-2); }).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}
