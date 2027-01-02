// =============================================================================
// LEDGER — Accounts: input validation. Nothing here writes; each function
// returns { ok: false, error } or { ok: true, ...clean values to store }.
// Order: required, enum, numeric, dates, cross-field, cross-entity.
// =============================================================================

// A real calendar day as yyyy-MM-dd, or '' when it is not one.
function cleanDay_(value) {
  const text = textOf_(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return '';
  const date = new Date(text + 'T00:00:00Z');
  return !isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text ? text : '';
}

// A local date-time as yyyy-MM-ddTHH:mm:ss, or '' when unreadable. A day alone
// means the start of it.
function cleanWallTime_(value) {
  const match = /^(\d{4}-\d{2}-\d{2})(?:[T ]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?)?$/.exec(textOf_(value));
  if (match === null || cleanDay_(match[1]) === '') return '';
  return match[1] + 'T' + (match[2] || '00') + ':' + (match[3] || '00') + ':' + (match[4] || '00');
}

// The terms sent, cleaned. Only keys present in `terms` are returned, so an
// update leaves the others as they are; '' clears a term.
// `context.accounts` are the live account rows; `context.accountId` is the
// account being saved ('' on create).
function validateTerms_(terms, context) {
  const bad = { ok: false, error: 'terms_invalid' };
  if (terms === undefined || terms === null) return { ok: true, terms: {} };
  if (typeof terms !== 'object' || Array.isArray(terms)) return bad;
  const clean = {};
  const given = function(key) { return Object.prototype.hasOwnProperty.call(terms, key); };
  const has = function(key) { return given(key) && textOf_(terms[key]) !== ''; };
  TERMS_COLUMNS.forEach(function(key) { if (key !== 'account_id' && given(key)) clean[key] = ''; });

  // enum
  if (has('rate_type')) {
    if (RATE_TYPE_VALUES.indexOf(textOf_(terms.rate_type)) === -1) return bad;
    clean.rate_type = textOf_(terms.rate_type);
  }
  // numeric
  if (has('interest_rate')) {
    const rate = parseNumber_(terms.interest_rate);
    if (rate === null || rate < 0) return bad;
    clean.interest_rate = rate;
  }
  for (const key of ['credit_limit', 'original_principal']) {
    if (!has(key)) continue;
    const amount = moneyField_(terms[key], 'terms_invalid');
    if (amount.ok !== true) return amount;
    if (amount.value < 0) return bad;
    clean[key] = amount.value;
  }
  if (has('statement_day')) {
    const day = parseNumber_(terms.statement_day);
    if (day === null || !Number.isInteger(day) || day < 1 || day > 31) return bad;
    clean.statement_day = day;
  }
  if (has('term_months')) {
    const months = parseNumber_(terms.term_months);
    if (months === null || !Number.isInteger(months) || months < 1) return bad;
    clean.term_months = months;
  }
  // dates
  if (has('end_on')) {
    clean.end_on = cleanDay_(terms.end_on);
    if (clean.end_on === '') return bad;
    const range = dayOutOfRange_(clean.end_on);
    if (range !== null) return range;
  }
  // cross-entity
  if (has('linked_account_id')) {
    const linkedId = textOf_(terms.linked_account_id);
    const linked = context.accounts.find(function(row) { return String(row.id) === linkedId; });
    if (linked === undefined || linkedId === context.accountId || textOf_(linked.subtype_key) !== PROPERTY_SUBTYPE) return bad;
    clean.linked_account_id = linkedId;
  }
  return { ok: true, terms: clean };
}

// `existing` is the stored row on update, null on create.
// `context`: { accounts (live rows), subtypes (by key), currencies (active
// rows), today, inUse (the account has transactions, a checkpoint, a goal or a checked statement),
// checkpointed (it has a checkpoint), firstTransactionAt (wall time of its
// earliest transaction, or '') }.
function validateAccount_(body, existing, context) {
  const fail = function(code) { return { ok: false, error: code }; };
  const same = function(column, value) { return existing !== null && textOf_(existing[column]) === value; };

  // required
  const name = textOf_(body.name);
  if (name === '') return fail('account_name_required');
  const long = textTooLong_(name, TEXT_LIMITS.name, 'The name') || textTooLong_(body.institution, TEXT_LIMITS.institution, 'The institution')
    || textTooLong_(body.notes, TEXT_LIMITS.notes, 'The notes');
  if (long !== null) return long;
  if (textOf_(body.tracking_from) === '') return fail('account_tracking_invalid');
  if (textOf_(body.opening_balance) === '') return fail('account_opening_invalid');

  // enum. A retired subtype or currency may stay on the account that has it.
  const subtypeKey = textOf_(body.subtype_key);
  const subtype = Object.prototype.hasOwnProperty.call(context.subtypes, subtypeKey) ? context.subtypes[subtypeKey] : null;
  if (subtype === null || (!isActive_(subtype) && !same('subtype_key', subtypeKey))) return fail('account_subtype_invalid');
  const currency = textOf_(body.currency_code);
  const currencyKnown = context.currencies.some(function(row) { return textOf_(row.currency_code) === currency; });
  if (currency === GOLD_CODE || (!currencyKnown && !same('currency_code', currency))) return fail('account_currency_invalid');

  // numeric
  const ownership = textOf_(body.ownership_percent) === '' ? 100 : parseNumber_(body.ownership_percent);
  // Above 0 (0.52): an account of which nothing is yours adds nothing to any
  // figure and is not yours to list. Create, update and import all pass here.
  if (ownership === null || !(ownership > 0) || ownership > 100) return fail('account_ownership_invalid');
  const openingTyped = moneyField_(body.opening_balance, 'account_opening_invalid');
  if (openingTyped.ok !== true) return openingTyped;
  const opening = openingTyped.value;

  // dates
  // The day counting starts, from its first minute. Before 1.10 it was stored
  // with a time, always 00:00: dayText_ reads both.
  const trackingFrom = cleanDay_(body.tracking_from);
  if (trackingFrom === '' || trackingFrom > context.today) return fail('account_tracking_invalid');
  // The day it is stored with may stay; a new one has to be a real year.
  const trackingRange = existing !== null && trackingFrom === dayText_(existing.tracking_from) ? null : dayOutOfRange_(trackingFrom);
  if (trackingRange !== null) return trackingRange;
  const openedGiven = body.opened_on !== undefined && body.opened_on !== null;
  const openedOn = openedGiven ? cleanDay_(body.opened_on) : '';
  if (openedGiven && textOf_(body.opened_on) !== '' && openedOn === '') return fail('account_opened_invalid');
  if (openedGiven && dayOutOfRange_(openedOn) !== null) return dayOutOfRange_(openedOn);

  // cross-field
  const liability = textOf_(subtype.type_key) === LIABILITY_TYPE;
  if (liability ? opening > 0 : opening < 0) return fail('account_opening_sign');

  // cross-entity
  const id = existing === null ? '' : String(existing.id);
  const taken = context.accounts.some(function(row) {
    return isActive_(row) && String(row.id) !== id && textOf_(row.name).toLowerCase() === name.toLowerCase();
  });
  if (taken) return fail('account_name_taken');
  if (existing !== null && context.inUse && (!same('subtype_key', subtypeKey) || !same('currency_code', currency))) return fail('account_in_use');
  // A checkpoint was worked out from the opening balance and the day it was
  // true: neither can change once the account has one.
  if (existing !== null && context.checkpointed === true
      && (trackingFrom !== dayText_(existing.tracking_from) || roundMoney_(opening) !== roundMoney_(Number(existing.opening_balance) || 0))) {
    return { ok: false, error: 'account_in_use', message: 'Tracking from and the opening balance are fixed once older history has left the sheet. To correct the balance, record an adjustment dated today.' };
  }
  // History starts at tracking_from: it may move back freely, but never past
  // a transaction that is already recorded.
  if (existing !== null && textOf_(context.firstTransactionAt) !== '' && trackingFrom > context.firstTransactionAt) return fail('account_tracking_in_use');
  const terms = validateTerms_(body.terms, { accounts: context.accounts, accountId: id });
  if (terms.ok !== true) return terms;

  const account = {
    name: name,
    institution: textOf_(body.institution),
    subtype_key: subtypeKey,
    currency_code: currency,
    ownership_percent: ownership,
    tracking_from: trackingFrom,
    opening_balance: roundMoney_(opening),
  };
  // Not on the form yet: kept as stored unless sent.
  if (openedGiven) account.opened_on = openedOn;
  if (body.notes !== undefined && body.notes !== null) account.notes = textOf_(body.notes);
  // The project what happens on it belongs to (0.61): kept as stored unless sent.
  if (Object.prototype.hasOwnProperty.call(body, 'project_id')) {
    const project = projectSent_(body, existing === null ? '' : existing.project_id, context);
    if (project.ok !== true) return project;
    account.project_id = project.projectId;
  }
  return { ok: true, account: account, terms: terms.terms };
}

// `account` is the live row for body.account_id, or undefined. Each rule has a
// code and a sentence of its own (app-router.gs), so a refusal says only the
// rule that was broken.
function validateValuation_(body, account, context) {
  const fail = function(code) { return { ok: false, error: code }; };
  if (account === undefined) return fail('account_not_found');
  if (!isActive_(account)) return fail('account_closed');
  const subtype = context.subtypes[textOf_(account.subtype_key)];
  if (subtype === undefined || textOf_(subtype.type_key) !== INVESTMENT_TYPE) return fail('valuation_not_investment');
  if (textOf_(body.value) === '') return fail('valuation_value_invalid');
  const typed = moneyField_(body.value, 'valuation_value_invalid');
  if (typed.ok !== true) return typed;
  const value = typed.value;
  if (value < 0) return fail('valuation_value_invalid');
  const valuedOn = cleanDay_(body.valued_on);
  if (valuedOn === '') return fail('valuation_date_invalid');
  if (valuedOn > context.today) return fail('valuation_date_future');
  const range = dayOutOfRange_(valuedOn);
  if (range !== null) return range;
  const long = textTooLong_(body.note, TEXT_LIMITS.note, 'The note');
  if (long !== null) return long;
  return { ok: true, valuation: { account_id: String(account.id), valued_on: valuedOn, value: value, note: textOf_(body.note) } };
}
