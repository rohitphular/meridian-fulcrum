// =============================================================================
// LEDGER — Lookups: seeding, reading and the two payloads built from them
// (get_options for forms, view_categories for the Categories screen).
// =============================================================================

function lookupSheet_(name) {
  const table = lookupTables_()[name];
  return getOrCreateSheet(table.sheet, table.columns, { keyColumns: table.key });
}

// Live rows of one lookup, in sheet order, with the names of what each belongs to.
function readLookup_(name) {
  const rows = withParents_(name, liveRows_(sheetToObjects(lookupSheet_(name))));
  if (name === 'categories') rows.forEach(upgradeCategoryIcon_);
  // Savings was first seeded with a coin that showed a pound sign (0.68); an icon chosen in the sheet stays.
  if (name === 'account_types') rows.forEach(function(row) { if (textOf_(row.subtype_key) === 'savings' && textOf_(row.icon) === 'coin') row.icon = 'piggy'; });
  return rows;
}

// Icons the first seed gave two categories that no other category should
// share (0.41): Investment income had Investing's chart, and Other had the
// dot every unknown icon falls back to. A sheet seeded before 0.41 still
// holds the old name; it is read as the new one. Only the old seeded value is
// replaced, so an icon chosen in the sheet stays. jobs/views/figures.py does
// the same for the months read from Postgres.
function categoryIconUpgrades_() {
  return {
    'investment-income': { from: 'chart', to: 'coins' },
    'other':             { from: 'dot',   to: 'box' },
  };
}

function upgradeCategoryIcon_(row) {
  const upgrades = categoryIconUpgrades_();
  const key = String(row.category_key === null || row.category_key === undefined ? '' : row.category_key).trim();
  if (Object.prototype.hasOwnProperty.call(upgrades, key) && String(row.icon).trim() === upgrades[key].from) row.icon = upgrades[key].to;
}

function readLookups_() {
  const data = {};
  Object.keys(lookupTables_()).forEach(function(name) { data[name] = readLookup_(name); });
  return data;
}

function lookupKey_(table, row) {
  return table.key.map(function(column) { return String(row[column] === null || row[column] === undefined ? '' : row[column]).trim(); }).join('|');
}

// A checkbox cell comes back as a boolean; a typed cell as text.
function isActive_(row) {
  return row.is_active === true || String(row.is_active).trim().toLowerCase() === 'true';
}

function bySortOrder_(rows) {
  return rows.slice().sort(function(a, b) { return Number(a.sort_order) - Number(b.sort_order); });
}

// ── seed_lookups ──────────────────────────────────────────────────────────────

// Adds each seed row whose key is not in its tab. A row that is there is never
// changed or removed, deleted ones included, so edits made in the sheet survive.
function seedLookups_() {
  const seed = lookupSeed_();
  const tables = lookupTables_();
  const added = {};
  let total = 0;

  Object.keys(tables).forEach(function(name) {
    const table = tables[name];
    const sheet = lookupSheet_(name);
    const have = {};
    sheetToObjects(sheet).forEach(function(row) { have[lookupKey_(table, row)] = true; });
    const headers = sheetHeaders_(sheet);
    const fresh = [];
    seed[name].rows.forEach(function(values) {
      const row = {};
      seed[name].columns.forEach(function(column, i) { row[column] = values[i]; });
      const key = lookupKey_(table, row);
      if (have[key] === true) return;
      have[key] = true;
      fresh.push(rowValues_(headers, stampCreate_(row)));
    });
    if (fresh.length > 0) sheet.getRange(sheet.getLastRow() + 1, 1, fresh.length, headers.length).setValues(fresh);
    added[name] = fresh.length;
    total += fresh.length;
  });
  console.log('seedLookups_: added=' + total);

  const problems = lookupProblems_(readLookups_());
  if (problems.length > 0) {
    // Rows may have gone in before the check failed; drop cached views.
    if (total > 0) bumpDataVersion_();
    console.warn('seedLookups_: problems=' + problems.join(','));
    return { ok: false, error: problems[0], data: { added: added, problems: problems } };
  }
  return { ok: true, data: { added: added } };
}

// ── check_lookups ─────────────────────────────────────────────────────────────

function checkLookups_() {
  const data = readLookups_();
  const problems = lookupProblems_(data);
  const rows = {};
  Object.keys(data).forEach(function(name) { rows[name] = data[name].length; });
  if (problems.length > 0) return { ok: false, error: problems[0], data: { rows: rows, problems: problems } };
  return { ok: true, data: { rows: rows } };
}

// ── get_options ───────────────────────────────────────────────────────────────

function getOptions_() {
  return { ok: true, data: buildOptions_() };
}

// Each scope with its display name and its subtypes, in account-type order.
function resolveScopes_(scopeRows, typeRows) {
  const order = {};
  bySortOrder_(typeRows).forEach(function(row, i) { order[String(row.subtype_key)] = i; });
  const scopes = [];
  const byKey = {};
  scopeRows.forEach(function(row) {
    const key = String(row.scope_key);
    if (!Object.prototype.hasOwnProperty.call(byKey, key)) {
      byKey[key] = { scope_key: key, scope_value: String(row.scope_value), subtype_keys: [] };
      scopes.push(byKey[key]);
    }
    byKey[key].subtype_keys.push(String(row.subtype_key));
  });
  scopes.forEach(function(scope) {
    scope.subtype_keys.sort(function(a, b) { return (order[a] === undefined ? 9999 : order[a]) - (order[b] === undefined ? 9999 : order[b]); });
  });
  return scopes;
}

function pick_(row, columns) {
  const out = {};
  columns.forEach(function(column) { out[column] = row[column]; });
  return out;
}

function buildOptions_() {
  const data = readLookups_();
  const active = function(rows) { return rows.filter(isActive_); };
  const categories = bySortOrder_(active(data.categories));
  const kinds = [];
  categories.forEach(function(row) {
    if (!kinds.some(function(kind) { return kind.kind_key === row.kind_key; })) kinds.push({ kind_key: row.kind_key, kind_value: row.kind_value });
  });
  const accounts = accountOptions_();
  const scopes = resolveScopes_(data.account_scopes, data.account_types).map(function(scope) {
    scope.account_ids = eligibleAccountIds_(scope, accounts);
    return scope;
  });
  const payees = payeeOptions_();
  return {
    account_types: bySortOrder_(active(data.account_types)).map(function(row) {
      return pick_(row, ['type_key', 'type_value', 'subtype_key', 'subtype_value', 'icon']);
    }),
    account_scopes: scopes,
    accounts: accounts,
    add_form: addFormOptions_(categories, scopes, accounts, payees),
    // The longest each text field may be: the forms' maxlength values.
    limits: textLimits_(),
    // Active payees by name. The add form's own copy says which lead per subcategory.
    payees: payees.list,
    account_form: accountFormOptions_(bySortOrder_(active(data.account_types)), active(data.currencies), accounts),
    // The subcategories a budget target can be set on, grouped by category.
    budget_form: { groups: budgetGroups_(categories) },
    kinds: kinds,
    categories: categories.map(function(row) {
      return pick_(row, ['kind_key', 'kind_value', 'category_key', 'category_value', 'subcategory_key', 'subcategory_value',
        'from_scope_key', 'to_scope_key', 'necessity', 'description', 'icon']);
    }),
    currencies: active(data.currencies).map(function(row) {
      return pick_(row, ['currency_code', 'currency_value', 'symbol', 'decimals']);
    }),
    beneficiaries: bySortOrder_(active(data.beneficiaries)).map(function(row) {
      return pick_(row, ['beneficiary_key', 'beneficiary_value', 'relationship_key', 'is_dependent', 'is_household', 'birth_year']);
    }),
    relationships: RELATIONSHIP_VALUES.slice(),
  };
}

// ── view_categories ───────────────────────────────────────────────────────────

function viewCategories_() {
  return { ok: true, data: buildCategoriesView_() };
}

// Every subcategory, retired ones included, with the words the screen shows.
function buildCategoriesView_() {
  const categories = bySortOrder_(readLookup_('categories'));
  const types = readLookup_('account_types');
  const scopes = resolveScopes_(readLookup_('account_scopes'), types);

  const scopeName = {};
  scopes.forEach(function(scope) { scopeName[scope.scope_key] = scope.scope_value; });
  const subtypeName = {};
  types.forEach(function(row) { subtypeName[String(row.subtype_key)] = String(row.subtype_value); });
  const nameOf = function(key) { return Object.prototype.hasOwnProperty.call(scopeName, key) ? scopeName[key] : key; };

  const accounts = accountOptions_();
  const actions = categoryActions_();
  const kinds = [];
  const categoryKeys = {};
  const rows = categories.map(function(row) {
    const from = String(row.from_scope_key).trim(), to = String(row.to_scope_key).trim();
    const accounts = from !== '' && to !== '' ? nameOf(from) + ' → ' + nameOf(to)
      : from !== '' ? 'From: ' + nameOf(from)
      : to !== '' ? 'Into: ' + nameOf(to) : '';
    if (!kinds.some(function(kind) { return kind.kind_key === row.kind_key; })) kinds.push({ kind_key: row.kind_key, kind_value: row.kind_value });
    categoryKeys[String(row.category_key)] = true;
    return {
      subcategory_key:   row.subcategory_key,
      subcategory_value: row.subcategory_value,
      category_key:      row.category_key,
      category_value:    row.category_value,
      kind_key:          row.kind_key,
      kind_value:        row.kind_value,
      icon:              row.icon,
      accounts_text:     accounts,
      kind_tone:         kindBadgeTone_(row.kind_key),
      necessity:         row.necessity,
      description:       row.description,
      is_active:         isActive_(row),
      actions:           actions.filter(function(action) { return action.kinds.indexOf(String(row.kind_key)) !== -1; }).map(function(action) { return action.key; }),
      // `add` is never offered on a retired row (nor on a kind the add form does not record);
      // nor are `recurring` and `budget`.
      // Transactions and Explore, a retired one's too (app-links.gs, 0.93).
      links:             categoryLinks_(textOf_(row.subcategory_key), String(row.kind_key)),
      actions_later:     (ADD_FORM_KINDS.indexOf(String(row.kind_key)) === -1 || !isActive_(row) ? ['add'] : []).concat(isActive_(row) ? [] : ['recurring', 'budget']),
    };
  });

  // What a row says (0.46): only what differs from the rest of its kind. The
  // accounts most rows of a kind use are that kind's default, said once behind
  // the disclosure; a row names its accounts only when they are others. Its
  // necessity is a badge.
  const usual = {};
  kinds.forEach(function(kind) {
    const counts = {};
    let best = '';
    rows.forEach(function(row) {
      if (row.kind_key !== kind.kind_key || row.accounts_text === '') return;
      counts[row.accounts_text] = (counts[row.accounts_text] || 0) + 1;
      if (best === '' || counts[row.accounts_text] > counts[best]) best = row.accounts_text;
    });
    usual[kind.kind_key] = best;
  });
  rows.forEach(function(row) {
    const necessity = textOf_(row.necessity);
    row.line = row.accounts_text === usual[row.kind_key] ? '' : row.accounts_text;
    row.badges = row.is_active ? [] : [screenBadge_('retired', 'warning')];
  });

  const categoryCount = Object.keys(categoryKeys).length;
  const tree = categoryTree_(kinds, rows);
  // Essential or discretionary is said on the category; on a subcategory only where the category holds both (1.1).
  const mixed = {};
  tree.categories.forEach(function(category) { mixed[category.category_key] = category.badge !== null && category.badge.label === CATEGORY_MIXED; });
  rows.forEach(function(row) {
    const necessity = textOf_(row.necessity);
    if (necessity !== '' && mixed[row.category_key] === true) row.badges.unshift(screenBadge_(necessity, necessity === BUDGET_DISCRETIONARY ? 'info' : 'neutral'));
  });
  return {
    total:   rows.length,
    // The three levels (0.55, lookups-tree.gs): the types with how much is in each, the categories of each type as
    // the headings the subcategories stand under, and the words of the screen that shows them.
    title:      'Categories',
    show:       tree.show,
    types:      tree.types,
    categories: tree.categories,
    words:      tree.words,
    summary: rows.length + (rows.length === 1 ? ' subcategory in ' : ' subcategories in ') + categoryCount + (categoryCount === 1 ? ' category' : ' categories'),
    // The subtitle while the list is narrowed: {shown} of them.
    narrowed_text: '{shown} of ' + rows.length + (rows.length === 1 ? ' subcategory' : ' subcategories'),
    how: screenHow_(tree.lines.concat(kinds.filter(function(kind) { return usual[kind.kind_key] !== ''; }).map(function(kind) {
      return kind.kind_value + ': ' + usual[kind.kind_key].replace(/^(From|Into): /, function(whole, word) { return word.toLowerCase() + ' '; }) + ', unless a row says otherwise.';
    })).concat(['A row opens on what can be done with it.'])),
    kinds:   kinds,
    actions: actions.map(function(action) { return { key: action.key, label: action.label, icon: action.icon }; }),
    rows:    rows,
    // The fold under the list (0.48): its title, its one sentence and the headings of its table.
    scopes_fold: { title: 'Account groups', text: 'A category names a group; the form then offers only the accounts in it.', columns: ['Group', 'Kinds of account', 'Your accounts'] },
    scopes:  scopes.map(function(scope) {
      const eligible = eligibleAccountIds_(scope, accounts).length;
      return {
        scope_value:    scope.scope_value,
        subtypes_text:  scope.subtype_keys.map(function(key) { return Object.prototype.hasOwnProperty.call(subtypeName, key) ? subtypeName[key] : key; }).join(', '),
        accounts_count: eligible,
        accounts_text:  eligible === 0 ? 'None yet' : eligible + (eligible === 1 ? ' account' : ' accounts'),
      };
    }),
  };
}
