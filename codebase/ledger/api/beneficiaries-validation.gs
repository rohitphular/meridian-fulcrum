// =============================================================================
// LEDGER — Beneficiaries: the checks. Rule 9 of a transaction (its split), and
// the name and attributes of a beneficiary. Nothing here writes.
// =============================================================================

// 100 split evenly over `count` people in whole percents; the first takes what
// is left over. Three people: 34, 33, 33. The one place this is worked out.
function evenShares_(count) {
  const base = Math.floor(100 / count);
  const shares = [];
  for (let i = 0; i < count; i++) shares.push(i === 0 ? 100 - base * (count - 1) : base);
  return shares;
}

// The key of the active beneficiary that is you, or '' when the lookups are broken.
function selfKey_(beneficiaries) {
  const self = beneficiaries.find(function(row) { return isActive_(row) && textOf_(row.relationship_key) === SELF_RELATIONSHIP; });
  return self === undefined ? '' : textOf_(self.beneficiary_key);
}

// Rule 9: who a transaction was for.
// `context`: { beneficiaries (live lookup rows), currentSplit (the split an
// edited transaction has as spending; [] for a new one) }.
// Returns { ok: false, error } or { ok: true, split } where split is
// [{ beneficiary_key, share_percent }] in the order sent: [] on anything but
// spending.
//   - Only spending has a split; sending one on another kind is refused.
//   - Nothing sent: an edited spend keeps the split it has; otherwise
//     yourself at 100.
//   - Keys alone are split evenly (evenShares_). With shares, every share is
//     greater than 0 and they total exactly 100.
//   - A retired beneficiary stays on the transaction that already has it.
function resolveSplit_(body, kindKey, context) {
  const fail = function(code) { return { ok: false, error: code }; };
  const value = Object.prototype.hasOwnProperty.call(body, 'beneficiaries') ? body.beneficiaries : undefined;
  const nothing = value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);

  if (kindKey !== SPENDING_KIND) return nothing ? { ok: true, split: [] } : fail('beneficiaries_not_allowed');

  const beneficiaries = Array.isArray(context.beneficiaries) ? context.beneficiaries : [];
  const current = Array.isArray(context.currentSplit) ? context.currentSplit : [];
  if (nothing) {
    if (current.length > 0) return { ok: true, split: current };
    const self = selfKey_(beneficiaries);
    if (self === '') return fail('beneficiary_self_invalid');
    return { ok: true, split: [{ beneficiary_key: self, share_percent: 100 }] };
  }
  if (!Array.isArray(value)) return fail('beneficiary_invalid');

  // Each entry is a key, or { beneficiary_key, share_percent }.
  const items = value.map(function(item) {
    if (typeof item === 'string') return { key: textOf_(item), share: '' };
    if (item === null || typeof item !== 'object') return { key: '', share: '' };
    return { key: textOf_(item.beneficiary_key), share: textOf_(item.share_percent) };
  });

  const seen = {};
  for (const item of items) {
    const row = beneficiaries.find(function(entry) { return textOf_(entry.beneficiary_key) === item.key; });
    const kept = current.some(function(part) { return part.beneficiary_key === item.key; });
    if (item.key === '' || row === undefined || (!isActive_(row) && !kept)) return fail('beneficiary_invalid');
    if (seen[item.key] === true) return fail('beneficiary_duplicate');
    seen[item.key] = true;
  }

  // Keys alone: the even split.
  if (items.every(function(item) { return item.share === ''; })) {
    const shares = evenShares_(items.length);
    if (shares.some(function(share) { return share <= 0; })) return fail('beneficiary_shares_invalid');
    return { ok: true, split: items.map(function(item, i) { return { beneficiary_key: item.key, share_percent: shares[i] }; }) };
  }

  // Shares as sent, counted in hundredths of a percent so they add up exactly.
  let total = 0;
  const split = [];
  for (const item of items) {
    const share = item.share === '' ? null : parseNumber_(item.share);
    const hundredths = share === null ? 0 : Math.round(share * 100);
    if (hundredths <= 0) return fail('beneficiary_shares_invalid');
    total += hundredths;
    split.push({ beneficiary_key: item.key, share_percent: hundredths / 100 });
  }
  if (total !== 10000) return fail('beneficiary_shares_invalid');
  return { ok: true, split: split };
}

// 'Daya Ben' → 'daya-ben'. '' when the name has no letter or digit.
function beneficiaryKeyOf_(name) {
  return textOf_(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

// A yes-or-no attribute as stored: true, false, or '' for not set. Null when
// it is none of those.
function cleanYesNo_(value) {
  if (value === true || value === false) return value;
  const text = textOf_(value).toLowerCase();
  return text === '' ? '' : text === 'true' ? true : text === 'false' ? false : null;
}

// An edit of a beneficiary: only the fields sent change. The key never does.
// `context`: { beneficiaries (live lookup rows), year (this year, a number) }.
// Returns { ok: false, error } or { ok: true, changes }.
function validateBeneficiary_(body, row, context) {
  const fail = function(code) { return { ok: false, error: code }; };
  // One code for a bad attribute; the sentence says which one it was.
  const attribute = function(message) { return { ok: false, error: 'beneficiary_attribute_invalid', message: message }; };
  const sent = function(key) { return Object.prototype.hasOwnProperty.call(body, key); };
  const changes = {};

  if (sent('beneficiary_value')) {
    const name = textOf_(body.beneficiary_value);
    if (beneficiaryKeyOf_(name) === '') return fail('beneficiary_name_required');
    const long = textTooLong_(name, TEXT_LIMITS.name, 'The name');
    if (long !== null) return long;
    const clash = context.beneficiaries.some(function(other) {
      return textOf_(other.beneficiary_key) !== textOf_(row.beneficiary_key) && textOf_(other.beneficiary_value).toLowerCase() === name.toLowerCase();
    });
    if (clash) return fail('beneficiary_key_taken');
    changes.beneficiary_value = name;
  }

  if (sent('relationship_key')) {
    const relationship = textOf_(body.relationship_key);
    const isSelf = isActive_(row) && textOf_(row.relationship_key) === SELF_RELATIONSHIP;
    if (relationship !== '' && RELATIONSHIP_VALUES.indexOf(relationship) === -1) return attribute('Choose a relationship from the list.');
    // There is exactly one "you": it cannot stop being you, and nobody else can become you.
    if (isSelf && relationship !== SELF_RELATIONSHIP) return fail('beneficiary_self_required');
    if (!isSelf && relationship === SELF_RELATIONSHIP) return attribute('Only one beneficiary is you. Choose another relationship.');
    changes.relationship_key = relationship;
  }

  for (const key of ['is_dependent', 'is_household']) {
    if (!sent(key)) continue;
    const value = cleanYesNo_(body[key]);
    if (value === null) return attribute('Choose yes or no, or leave it not set.');
    changes[key] = value;
  }

  if (sent('birth_year')) {
    const text = textOf_(body.birth_year);
    if (text !== '' && (!/^\d{4}$/.test(text) || Number(text) > context.year)) return attribute('Enter the birth year as four digits. It cannot be in the future.');
    changes.birth_year = text === '' ? '' : Number(text);
  }

  if (sent('notes')) {
    const long = textTooLong_(body.notes, TEXT_LIMITS.notes, 'The notes');
    if (long !== null) return long;
    changes.notes = textOf_(body.notes);
  }
  return { ok: true, changes: changes };
}
