// =============================================================================
// LEDGER — Lookups: integrity checks. The lists are edited by hand in the
// sheet, so they are checked as a whole instead of row by row on write.
// =============================================================================

// `data` is { account_types: [...], account_scopes: [...], categories: [...],
// currencies: [...], beneficiaries: [...] } of live rows. Returns the error
// codes that apply, in a fixed order; an empty list means the lookups are sound.
function lookupProblems_(data) {
  const problems = [];
  const text = function(value) { return String(value === null || value === undefined ? '' : value).trim(); };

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
  const iconOfCategory = {};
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

    const icon = text(row.icon), category = text(row.category_key);
    if (icon === '') iconBad = true;
    else if (!Object.prototype.hasOwnProperty.call(iconOfCategory, category)) iconOfCategory[category] = icon;
    else if (iconOfCategory[category] !== icon) iconBad = true;
  });
  data.account_types.forEach(function(row) { if (text(row.icon) === '') iconBad = true; });

  if (unknownScope) problems.push('category_unknown_scope');
  if (duplicate)    problems.push('duplicate_subcategory_key');
  if (mismatch)     problems.push('category_scope_mismatch');
  if (necessity)    problems.push('category_necessity_invalid');

  const selves = data.beneficiaries.filter(function(row) { return isActive_(row) && text(row.relationship_key) === 'self'; });
  if (selves.length !== 1) problems.push('beneficiary_self_invalid');

  if (iconBad) problems.push('lookup_icon_invalid');
  return problems;
}
