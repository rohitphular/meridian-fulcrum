// =============================================================================
// LEDGER — Beneficiaries: the split tab (who each spend was for) and how it is
// written and read; add, edit and retire a beneficiary; what the add form and
// the Settings card need.
// =============================================================================

function splitsSheet_() {
  return getOrCreateSheet(TRANSACTION_BENEFICIARIES_SHEET, SPLIT_COLUMNS, { keyColumns: SPLIT_KEY_COLUMNS });
}

// ── Reading a split ───────────────────────────────────────────────────────────

// The live split rows by transaction id, each [{ beneficiary_key,
// share_percent }] in the order written. Read once per data version; a handler
// that writes a split calls forgetSplits_ before it reads one again.
function splitIndex_() {
  return accountMemo_('splits', function() {
    const index = {};
    liveRows_(sheetToObjects(splitsSheet_())).forEach(function(row) {
      const id = textOf_(row.transaction_id);
      if (!Object.prototype.hasOwnProperty.call(index, id)) index[id] = [];
      index[id].push({ beneficiary_key: textOf_(row.beneficiary_key), share_percent: Number(row.share_percent) || 0 });
    });
    return index;
  });
}

function forgetSplits_() {
  delete ACCOUNT_MEMO_.splits;
}

// Who a transaction was for. Only spending has a split: on any other kind the
// rows it may still have do not count. Spending with no rows was saved before
// splits existed and reads as yourself at 100; nothing is backfilled.
// `selfKey` is selfKey_() of the beneficiaries, read once by the caller.
function splitOf_(row, kindKey, selfKey) {
  if (kindKey !== SPENDING_KIND) return [];
  const index = splitIndex_();
  const id = textOf_(row.id);
  if (Object.prototype.hasOwnProperty.call(index, id)) return index[id];
  return selfKey === '' ? [] : [{ beneficiary_key: selfKey, share_percent: 100 }];
}

// Each beneficiary's part of an amount, in the split's order: amount × share
// ÷ 100, to the penny. The parts always add up to the amount exactly; a penny
// lost or gained in rounding goes to the first. £10.00 at 34, 33, 33 is
// 3.40, 3.30, 3.30. No part is ever less than nothing: when rounding gave
// out more pennies than the first has (2p between four people is 1p each,
// 4p in all), the rest come off the next in turn.
function beneficiaryAmounts_(amount, split) {
  const whole = Math.round(roundMoney_(amount) * 100);
  const parts = split.map(function(part) { return Math.round(whole * part.share_percent / 100); });
  let over = parts.reduce(function(sum, part) { return sum + part; }, 0) - whole;
  if (parts.length > 0 && over < 0) parts[0] -= over;
  for (let i = 0; i < parts.length && over > 0; i++) {
    const taken = Math.min(over, Math.max(parts[i], 0));
    parts[i] -= taken;
    over -= taken;
  }
  return parts.map(function(part) { return roundMoney_(part / 100); });
}

// 34 → '34', 33.33 → '33.33'.
function percentText_(share) {
  return String(Number(Number(share).toFixed(2)));
}

// Display name by beneficiary_key, retired ones included. `rows` are the live
// lookup rows when the caller has read them already.
function beneficiaryNames_(rows) {
  const names = {};
  (Array.isArray(rows) ? rows : readLookup_('beneficiaries')).forEach(function(row) { names[textOf_(row.beneficiary_key)] = textOf_(row.beneficiary_value); });
  return names;
}

// 'Rohit 34%, Reena 33%, Aryan 33%'. One person at 100 is 'Reena 100%'.
function splitText_(split, names) {
  return split.map(function(part) {
    const name = Object.prototype.hasOwnProperty.call(names, part.beneficiary_key) ? names[part.beneficiary_key] : part.beneficiary_key;
    return name + ' ' + percentText_(part.share_percent) + '%';
  }).join(', ');
}

// What a list shows under "who for": nothing when it was just for you; the
// name when it was all for one other person; else the split.
function whoForText_(split, names, selfKey) {
  if (split.length === 0) return '';
  if (split.length === 1) {
    const key = split[0].beneficiary_key;
    return key === selfKey ? '' : (Object.prototype.hasOwnProperty.call(names, key) ? names[key] : key);
  }
  return splitText_(split, names);
}

// ── Writing a split ───────────────────────────────────────────────────────────

// Replaces a transaction's split rows as a set: the rows it had are marked
// deleted and the new ones appended. `split` is what resolveSplit_ returned;
// [] (a transaction that is no longer spending) leaves it with none. A split
// that is already exactly this one is left alone. Called only after every
// check has passed.
function saveSplit_(transactionId, split) {
  const sheet = splitsSheet_();
  const id = textOf_(transactionId);
  const had = liveRows_(sheetToObjects(sheet)).filter(function(row) { return textOf_(row.transaction_id) === id; });
  const same = had.length === split.length && had.every(function(row, i) {
    return textOf_(row.beneficiary_key) === split[i].beneficiary_key && Number(row.share_percent) === split[i].share_percent;
  });
  if (same) return;
  had.forEach(function(row) { writeObject_(sheet, softDelete_(row)); });
  // Each row is stamped a millisecond after the one before it. The copy in
  // Postgres cannot know the order of rows in the sheet, and the order matters:
  // it is the order shown, and the first part takes the rounding penny.
  splitRows_(id, split).forEach(function(row) { appendObject_(sheet, row); });
  forgetSplits_();
}

// The rows a new split is stored as, stamped and in order: the first a
// millisecond before the second, and so on. Shared with the statement import,
// which writes the splits of every row it brings in as one write.
function splitRows_(transactionId, split) {
  let base = null;
  return split.map(function(part, i) {
    const row = stampCreate_({ transaction_id: textOf_(transactionId), beneficiary_key: part.beneficiary_key, share_percent: part.share_percent });
    if (base === null) base = new Date(row.created_at).getTime();
    row.created_at = new Date(base + i).toISOString();
    row.updated_at = row.created_at;
    return row;
  });
}

// ── get_options: the Who for row ──────────────────────────────────────────────

// The chips of the add form, the keys that start selected (you), and the even
// split for every number of people that can be chosen, so the hint under the
// chips shows exactly what the server will store without working it out.
function whoForOptions_() {
  const rows = readLookup_('beneficiaries');
  const active = bySortOrder_(rows.filter(isActive_));
  const self = selfKey_(rows);
  const splits = [];
  for (let count = 1; count <= rows.length; count++) splits.push(evenShares_(count));
  return {
    label: WHO_FOR_LABEL,
    chips: active.map(function(row) { return { beneficiary_key: textOf_(row.beneficiary_key), beneficiary_value: textOf_(row.beneficiary_value) }; }),
    default_keys: self === '' ? [] : [self],
    even_splits: splits,
    split_text: WHO_FOR_SPLIT_TEXT,
  };
}

// ── create_beneficiary, update_beneficiary, retire_beneficiary ────────────────

function findBeneficiary_(rows, key) {
  const wanted = textOf_(key);
  return wanted === '' ? undefined : rows.find(function(row) { return textOf_(row.beneficiary_key) === wanted; });
}

// A row typed straight into the sheet has no updated_at yet: there is nothing
// to be stale against. Otherwise the usual check.
function staleBeneficiary_(row, expectedUpdatedAt) {
  if (isoText_(row.updated_at) === '' && isoText_(expectedUpdatedAt) === '') return null;
  return checkFresh_(row, expectedUpdatedAt);
}

// A new beneficiary: a name only. Its key is the name in lowercase with
// hyphens, and no row of the tab, retired or deleted, may have it already:
// a key is never used twice. The attributes start not set.
function createBeneficiary_(body) {
  const request = requestIdOf_(body);
  if (request.ok !== true) return request;
  const recalled = recalledRequest_('create_beneficiary', request.id);
  if (recalled !== null) return recalled;
  const name = textOf_(body.beneficiary_value);
  const key = beneficiaryKeyOf_(name);
  if (key === '') return { ok: false, error: 'beneficiary_name_required' };
  const long = textTooLong_(name, TEXT_LIMITS.name, 'The name');
  if (long !== null) return long;
  const sheet = lookupSheet_('beneficiaries');
  const rows = sheetToObjects(sheet);
  const taken = rows.some(function(row) {
    return textOf_(row.beneficiary_key) === key || (isoText_(row.deleted_at) === '' && textOf_(row.beneficiary_value).toLowerCase() === name.toLowerCase());
  });
  if (taken) return { ok: false, error: 'beneficiary_key_taken' };

  let last = 0;
  rows.forEach(function(row) { if (Number(row.sort_order) > last) last = Number(row.sort_order); });
  appendObject_(sheet, stampCreate_({
    beneficiary_key: key, beneficiary_value: name, relationship_key: '', is_dependent: '', is_household: '',
    birth_year: '', sort_order: last + 10, is_active: true, notes: '',
  }));
  // The key is the person's name: it stays out of the log.
  console.log('createBeneficiary_: added=1');
  rememberRequest_('create_beneficiary', request.id, { beneficiary_key: key, beneficiary_value: name });
  return { ok: true, data: { beneficiary_key: key, beneficiary_value: name, message: 'Added ' + name + '. Set the relationship when you know it.' } };
}

// The display name and the attributes. The key never changes, so every split
// and payee that names this beneficiary shows the new name at once.
function updateBeneficiary_(body) {
  const sheet = lookupSheet_('beneficiaries');
  const rows = liveRows_(sheetToObjects(sheet));
  const row = findBeneficiary_(rows, body.beneficiary_key);
  if (row === undefined) return { ok: false, error: 'beneficiary_invalid' };
  const stale = staleBeneficiary_(row, body.expected_updated_at);
  if (stale !== null) return stale;
  const checked = validateBeneficiary_(body, row, { beneficiaries: rows, year: Number(todayText_().slice(0, 4)) });
  if (checked.ok !== true) return checked;

  writeObject_(sheet, stampUpdate_(Object.assign(row, checked.changes)));
  console.log('updateBeneficiary_: fields=' + Object.keys(checked.changes).length);
  return { ok: true, data: { beneficiary_key: textOf_(row.beneficiary_key), updated_at: row.updated_at, message: 'Saved.' } };
}

// is_active = false: no longer offered on the form; every split that names it
// stays as it is. You cannot retire yourself.
function retireBeneficiary_(body) {
  const sheet = lookupSheet_('beneficiaries');
  const rows = liveRows_(sheetToObjects(sheet));
  const row = findBeneficiary_(rows, body.beneficiary_key);
  if (row === undefined) return { ok: false, error: 'beneficiary_invalid' };
  if (isActive_(row) && textOf_(row.relationship_key) === SELF_RELATIONSHIP) return { ok: false, error: 'beneficiary_self_required' };
  const stale = staleBeneficiary_(row, body.expected_updated_at);
  if (stale !== null) return stale;

  row.is_active = false;
  writeObject_(sheet, stampUpdate_(row));
  console.log('retireBeneficiary_: retired=1');
  return { ok: true, data: { beneficiary_key: textOf_(row.beneficiary_key), updated_at: row.updated_at,
    message: 'Retired ' + textOf_(row.beneficiary_value) + '. What was recorded for them stays.' } };
}

// ── view_beneficiaries ────────────────────────────────────────────────────────

function viewBeneficiaries_() {
  return { ok: true, data: cachedView_('view_beneficiaries', buildBeneficiariesView_) };
}

// 'true' | 'false' | '' for a yes-or-no cell, whatever Sheets handed back.
function yesNoText_(value) {
  const clean = cleanYesNo_(value);
  return clean === true ? 'true' : clean === false ? 'false' : '';
}

// The Settings card: every beneficiary in list order, retired ones last, with
// the words the screen shows. A value that has not been set is sent as '' and
// named "Not set"; it is never given a default.
function buildBeneficiariesView_() {
  const rows = bySortOrder_(readLookup_('beneficiaries'));
  const ordered = rows.filter(isActive_).concat(rows.filter(function(row) { return !isActive_(row); }));
  return {
    count:         ordered.length,
    summary:       'Who spending can be for. A change is saved as you make it.',
    empty_text:    'No beneficiaries yet.',
    // You are the one "self"; nobody else can be given that relationship.
    relationships: [{ value: '', label: BENEFICIARY_NOT_SET }].concat(RELATIONSHIP_VALUES.filter(function(key) { return key !== SELF_RELATIONSHIP; })
      .map(function(key) { return { value: key, label: relationshipLabel_(key) }; })),
    yes_no:        yesNoOptions_(),
    not_set:       BENEFICIARY_NOT_SET,
    hints:         { is_dependent: 'You support them financially.', is_household: 'They live with you.', birth_year: 'Four digits. Only for reports by age.' },
    add:           { label: 'New beneficiary', placeholder: 'Name', button: 'Add' },
    limits:        textLimits_(),
    rows: ordered.map(function(row) {
      const name = textOf_(row.beneficiary_value);
      const active = isActive_(row);
      const relationship = textOf_(row.relationship_key);
      const isSelf = active && relationship === SELF_RELATIONSHIP;
      const dependent = yesNoText_(row.is_dependent), household = yesNoText_(row.is_household);
      const birthYear = textOf_(row.birth_year);
      return {
        beneficiary_key: textOf_(row.beneficiary_key),
        updated_at:      isoText_(row.updated_at),
        name:            name,
        icon:            'user',
        is_active:       active,
        is_self:         isSelf,
        flags:           (isSelf ? [{ label: 'You', tone: '' }] : []).concat(active ? [] : [{ label: 'Retired', tone: '' }]),
        // Only what has been set is said; nothing is assumed.
        line: [relationship === '' ? 'Relationship not set' : relationshipLabel_(relationship),
          dependent === '' ? '' : dependent === 'true' ? 'dependent' : 'not a dependent',
          household === '' ? '' : household === 'true' ? 'lives with you' : 'lives elsewhere',
          birthYear === '' ? '' : 'born ' + birthYear,
        ].filter(function(part) { return part !== ''; }).join(' \u00b7 '),
        form:            { beneficiary_value: name, relationship_key: relationship, is_dependent: dependent, is_household: household, birth_year: birthYear },
        relationship_text: isSelf ? relationshipLabel_(relationship) + ': this is you.' : '',
        // A retired beneficiary is history: shown, not edited.
        editable:        active,
        note:            active ? '' : 'Retired: no longer offered when you add a transaction. What was recorded stays.',
        retire:          !active || isSelf ? null : { label: 'Retire', ask: 'Retire ' + name + '? They stop being offered when you add a transaction; what was recorded stays.', yes: 'Yes, retire' },
      };
    }),
  };
}
