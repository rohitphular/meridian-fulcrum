// =============================================================================
// LEDGER — Lookups: integrity checks. The lists are edited by hand in the
// sheet, so they are checked as a whole instead of row by row on write.
// =============================================================================

// `data` is { <list>: [...] } of live rows, one entry per list. Returns the error
// codes that apply, in a fixed order; an empty list means the lookups are sound.
function lookupProblems_(data) {
  const problems = [];
  const text = function(value) { return String(value === null || value === undefined ? '' : value).trim(); };

  // What a row belongs to is in its list, and a category's subcategories are of its kind.
  const parents = lookupParents_();
  let unknownParent = false, otherKind = false;
  Object.keys(parents).forEach(function(name) {
    parents[name].forEach(function(parent) {
      const known = {};
      data[parent.tab].forEach(function(row) { known[text(row[parent.key])] = true; });
      data[name].forEach(function(row) { if (known[text(row[parent.key])] !== true) unknownParent = true; });
    });
  });
  const kindOf = {};
  data.category_groups.forEach(function(row) { kindOf[text(row.category_key)] = text(row.kind_key); });
  data.categories.forEach(function(row) {
    const kind = kindOf[text(row.category_key)];
    if (kind !== undefined && kind !== text(row.kind_key)) otherKind = true;
  });
  if (unknownParent) problems.push('lookup_unknown_parent');
  if (otherKind) problems.push('category_kind_mismatch');

  const subtypes = {};
  data.account_types.forEach(function(row) { subtypes[text(row.subtype_key)] = true; });
  const scopes = {};
  let unknownSubtype = false;
  data.account_scopes.forEach(function(row) {
    scopes[text(row.scope_key)] = true;
    if (subtypes[text(row.subtype_key)] !== true) unknownSubtype = true;
  });
  if (unknownSubtype) problems.push('scope_unknown_subtype');

  const rules = categoryKindRules_();
  const seen = {};
  let unknownScope = false, duplicate = false, mismatch = false, necessity = false, iconBad = false;

  data.categories.forEach(function(row) {
    const from = text(row.from_scope_key), to = text(row.to_scope_key), kind = text(row.kind_key);
    if ((from !== '' && scopes[from] !== true) || (to !== '' && scopes[to] !== true)) unknownScope = true;

    const key = text(row.subcategory_key);
    if (key === '' || seen[key] === true) duplicate = true;
    seen[key] = true;

    const rule = Object.prototype.hasOwnProperty.call(rules, kind) ? rules[kind] : null;
    if (rule === null) mismatch = true;
    else if (rule.one === true) { if ((from !== '') === (to !== '')) mismatch = true; }
    else if ((from !== '') !== rule.from || (to !== '') !== rule.to) mismatch = true;

    const need = text(row.necessity);
    if (kind === 'spending' ? NECESSITY_VALUES.indexOf(need) === -1 : need !== '') necessity = true;
  });
  data.category_groups.concat(data.account_types).forEach(function(row) { if (text(row.icon) === '') iconBad = true; });

  if (unknownScope) problems.push('category_unknown_scope');
  if (duplicate)    problems.push('duplicate_subcategory_key');
  if (mismatch)     problems.push('category_scope_mismatch');
  if (necessity)    problems.push('category_necessity_invalid');

  const selves = data.beneficiaries.filter(function(row) { return isActive_(row) && text(row.relationship_key) === 'self'; });
  if (selves.length !== 1) problems.push('beneficiary_self_invalid');

  if (iconBad) problems.push('lookup_icon_invalid');
  return problems;
}
