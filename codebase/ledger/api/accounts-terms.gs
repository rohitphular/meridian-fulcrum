// =============================================================================
// LEDGER — Accounts: terms over time (1.13). A set of terms is in force from
// `valid_from` up to, not including, `valid_until` (empty: still in force).
// An account's periods follow each other. Whoever needs the terms asks for
// those in force on a day (termsOn_), never for "the row of the account".
// =============================================================================

// Every account's sets of terms, earliest first: { account id: [rows] }.
function termsHistory_() {
  const history = {};
  liveRows_(sheetToObjects(termsSheet_())).forEach(function(row) {
    const id = textOf_(row.account_id);
    if (!Object.prototype.hasOwnProperty.call(history, id)) history[id] = [];
    history[id].push(row);
  });
  Object.keys(history).forEach(function(id) {
    history[id].sort(function(a, b) { const from = dayText_(a.valid_from), other = dayText_(b.valid_from); return from < other ? -1 : from > other ? 1 : 0; });
  });
  return history;
}

// The terms in force on `day`: { account id: row }. On a day before the first
// set began it is the first one: nothing earlier is known.
function termsOn_(day, history) {
  const all = history === undefined ? termsHistory_() : history, found = {};
  Object.keys(all).forEach(function(id) {
    const begun = all[id].filter(function(row) { return dayText_(row.valid_from) <= day; });
    found[id] = begun.length === 0 ? all[id][0] : begun[begun.length - 1];
  });
  return found;
}

// The day new terms began, as sent: { ok: true, day } ('' when what is stored is being corrected) or the refusal.
function termsDay_(terms, current, today) {
  const sent = terms === undefined || terms === null ? '' : textOf_(terms.changed_on);
  if (sent === '') return { ok: true, day: '' };
  const day = cleanDay_(sent);
  if (day === '') return { ok: false, error: 'terms_day_invalid' };
  if (day > today) return { ok: false, error: 'terms_day_future' };
  if (current !== null && day <= dayText_(current.valid_from)) {
    return { ok: false, error: 'terms_day_invalid', message: 'The terms on record began on ' + shortDay_(current.valid_from) + '. Enter a later day, or leave Changed on empty to correct them.' };
  }
  return { ok: true, day: day };
}

// Stores the terms sent for an account. Without a day they correct the set in
// force. With one, that set ends on the day and a new one begins, holding what
// it held and what was sent; if nothing differs there is nothing new to keep.
function saveTerms_(account, current, sent, day) {
  const sheet = termsSheet_(), keys = Object.keys(sent);
  if (current === null) {
    if (hasAnyTerm_(sent)) appendObject_(sheet, stampCreate_(Object.assign({ account_id: account.id, valid_from: day || dayText_(account.tracking_from), valid_until: '' }, sent)));
    return;
  }
  if (keys.length === 0) return;
  if (day === '') {
    writeObject_(sheet, stampUpdate_(Object.assign(current, sent)));
    return;
  }
  const text = function(key, value) { return key === 'end_on' ? dayText_(value) : textOf_(value); };
  if (keys.every(function(key) { return text(key, current[key]) === text(key, sent[key]); })) return;
  const next = { account_id: account.id, valid_from: day, valid_until: dayText_(current.valid_until) };
  termKeys_().forEach(function(key) { next[key] = Object.prototype.hasOwnProperty.call(sent, key) ? sent[key] : key === 'end_on' ? dayText_(current[key]) : current[key]; });
  // The old set ends first: a run cut short leaves one set that can be seen to have ended, never two in force.
  writeObject_(sheet, stampUpdate_(Object.assign(current, { valid_until: day })));
  appendObject_(sheet, stampCreate_(next));
  console.log('saveTerms_: id=' + account.id + ' sets=next');
}

// What the form shows when an account has terms: the day new ones began, and
// what was different before, latest first. Null without terms.
function termsChange_(sets, names, currency, money) {
  if (sets.length === 0) return null;
  const defs = termFieldDefs_();
  const say = function(key, value) {
    if (textOf_(value) === '') return 'not set';
    if (key === 'interest_rate') return fieldText_(value) + '%';
    if (key === 'credit_limit' || key === 'original_principal') return money(Number(value), currency);
    if (key === 'end_on') return shortDay_(value);
    if (key === 'linked_account_id') return names[textOf_(value)] || 'another account';
    return textOf_(value);
  };
  const before = [];
  for (let i = sets.length - 2; i >= 0; i--) {
    const parts = defs.map(function(def) {
      const was = say(def.key, sets[i][def.key]);
      return was === say(def.key, sets[i + 1][def.key]) ? '' : def.label.replace(/ \(.*\)$/, '').toLowerCase() + ' ' + was;
    }).filter(function(part) { return part !== ''; });
    if (parts.length > 0) before.push('Until ' + shortDay_(sets[i + 1].valid_from) + ': ' + parts.join(', ') + '.');
  }
  return {
    field:  { key: 'changed_on', label: 'Changed on', input: 'date' },
    hint:   'Leave empty to correct what was entered. With a day, the terms before it are kept.',
    before: before,
  };
}
