// =============================================================================
// LEDGER — Upgrade: what the sheet needs once after a release that changes its
// shape. It runs under the lock, before any change, and finds nothing to do
// from then on. A release that no longer needs it empties it.
// =============================================================================

// Both stores make the same rows and days: jobs/migrations/0020 and 0021.
function upgradeSheet_() {
  splitLists_();
  dateTerms_();
  orderTabs_();
  removeOldTabs_();
}

// 1.15: the tabs of the old app and of trials that nothing here reads, which
// the owner said to remove (2 January 2027). Each by its name, and only while
// it holds the number of rows it held when they said so: one that has changed
// is in use after all, and stays. It runs once, whatever it found.
function removeOldTabs_() {
  if (versions_().oldTabs !== '') return;
  const agreed = { dummy: 0, computed_insights: 0, rates: 4, subscriptions: 18, old_categories: 94, old_transactions: 164, old_accounts: 19 };
  // The mark goes first: a run cut short leaves a tab, and never comes back for one of that name made later.
  PropertiesService.getScriptProperties().setProperty(OLD_TABS_PROPERTY, nowIso_());
  EXECUTION_.versions.oldTabs = nowIso_();
  const removed = [], kept = [];
  Object.keys(agreed).forEach(function(name) {
    const sheet = ss_().getSheetByName(name);
    if (sheet === null) return;
    if (filledRows_(sheet).length !== agreed[name]) { kept.push(name); return; }
    ss_().deleteSheet(sheet);
    removed.push(name);
  });
  if (removed.length + kept.length > 0) console.log('removeOldTabs_: removed=' + removed.join(',') + ' kept=' + kept.join(','));
}

// Every tab that has an order, with the function that opens it.
function orderedTabs_() {
  return restoreTabs_().concat([{ name: REPORTS_SHEET, sheet: reportsSheet_ }]);
}

// 1.14: every tab's columns in the declared order, once (jobs/migrations/0025
// does the same to the tables). Opening a tab orders it (getOrCreateSheet), so
// all this adds is opening each. A tab that is not there is not made. When one
// cannot be put in order the rest are, and it is tried again the next day, not
// at every change: each try opens every tab.
function orderTabs_() {
  const tried = COLUMN_ORDER + ' tried ' + nowIso_().slice(0, 10);
  if ([COLUMN_ORDER, tried].indexOf(versions_().order) !== -1) return;
  let left = 0;
  orderedTabs_().forEach(function(tab) {
    // A damaged header row stops the change that needs that tab, not this one.
    try { tab.sheet(); } catch (_) { left++; return; }
    const sheet = ss_().getSheetByName(tab.name);
    if (sheet !== null && !inOrder_(rawHeaders_(sheet), EXECUTION_.declared[tab.name])) left++;
  });
  const mark = left === 0 ? COLUMN_ORDER : tried;
  PropertiesService.getScriptProperties().setProperty(COLUMN_ORDER_PROPERTY, mark);
  EXECUTION_.versions.order = mark;
  console.log('orderTabs_: left=' + left);
}

// check_columns: the tabs whose columns are not as declared, for the check
// after a release. Names of tabs and columns only.
function checkColumns_() {
  const wrong = [], missing = [];
  let checked = 0;
  orderedTabs_().forEach(function(tab) {
    const values = tabValues_(tab.name);
    if (values === null || values.length === 0) { missing.push(tab.name); return; }
    try { tab.sheet(); } catch (_) { wrong.push({ tab: tab.name, has: values[0], should: [] }); return; }
    checked++;
    const should = EXECUTION_.declared[tab.name];
    if (values[0].map(String).join('|') !== should.join('|')) wrong.push({ tab: tab.name, has: values[0], should: should });
  });
  return { ok: true, data: { checked: checked, wrong: wrong, missing: missing } };
}

// 1.13: a set of terms from before says since when it has been in force: the
// day its account is counted from.
function dateTerms_() {
  const old = ss_().getSheetByName(ACCOUNT_TERMS_SHEET);
  if (!old || rawHeaders_(old).indexOf('account_id') === -1) return;
  const sheet = termsSheet_();
  const open = sheetToObjects(sheet).filter(function(row) { return textOf_(row.id) !== '' && dayText_(row.valid_from) === ''; });
  if (open.length === 0) return;
  const from = {};
  sheetToObjects(accountsSheet_()).forEach(function(row) { from[String(row.id)] = dayText_(row.tracking_from); });
  open.forEach(function(row) {
    row.valid_from = from[String(row.account_id)] || '';
    if (row.valid_from !== '') writeObject_(sheet, row);
  });
  console.log('dateTerms_: terms=' + open.length);
}

// 1.12. Moves the names out of the lists they were repeated in, once: under the lock,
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
