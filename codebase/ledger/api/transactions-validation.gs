// =============================================================================
// LEDGER — Transactions: input validation, the same for all four kinds.
// Nothing here writes. Rules 1 to 9 of the specification, in that order; the
// subcategory's two scope columns decide everything about the accounts.
// =============================================================================

// Rules 2 and 3, shared with recurring transactions: each side is required
// and eligible when the subcategory names a scope for it, and empty (account
// and amount) when it does not.
// Returns { ok: false, error } or { ok: true, sides: { from, to } } where a
// side is null or { account (the row), amountText, amount: null }.
function accountSides_(category, body, context) {
  const sides = { from: null, to: null };
  for (const side of ['from', 'to']) {
    const scopeKey = textOf_(category[side + '_scope_key']);
    const accountId = textOf_(body[side + '_account_id']);
    const amountText = textOf_(body[side + '_amount']);
    if (scopeKey === '') {
      if (accountId !== '' || amountText !== '') return { ok: false, error: side + '_account_not_allowed' };
      continue;
    }
    if (accountId === '') return { ok: false, error: side + '_account_required' };
    const account = context.accounts.find(function(row) { return String(row.id) === accountId; });
    const members = Object.prototype.hasOwnProperty.call(context.scopes, scopeKey) ? context.scopes[scopeKey] : [];
    if (account === undefined || !isActive_(account) || members.indexOf(textOf_(account.subtype_key)) === -1) return { ok: false, error: side + '_account_ineligible' };
    sides[side] = { account: account, amountText: amountText, amount: null };
  }
  return { ok: true, sides: sides };
}

// Why a transaction may not have happened at `occurredAt` (a wall time in
// `timezone`), or null: a day outside the bounds the app takes; more than a
// day ahead of `now`; in frozen history, before the cut-off a sync has set
// (window-core.gs); or before one of its accounts started being tracked.
// `accounts` are the account rows it touches; a null among them is skipped.
// Shared by validateTransaction_ and the statement import, which shows the
// same refusal on a row before any category is chosen for it.
function occurredAtFailure_(occurredAt, timezone, accounts, now) {
  const range = dayOutOfRange_(occurredAt);
  if (range !== null) return range;
  if (occurredAt > wallTimeIn_(new Date(now.getTime() + FUTURE_ALLOWANCE_MS), timezone)) return { ok: false, error: 'occurred_at_invalid' };
  const frozen = frozenFailure_(occurredAt);
  if (frozen !== null) return frozen;
  for (const account of accounts) {
    if (account === null || account === undefined) continue;
    const trackingFrom = wallTimeText_(account.tracking_from);
    if (trackingFrom !== '' && occurredAt < trackingFrom) return { ok: false, error: 'before_tracking' };
  }
  return null;
}

// `context`: { categories (live rows by subcategory_key), scopes (subtype keys
// by scope_key), accounts (live rows), homeTimezone, now (a Date), payees (live
// rows), currentPayeeId (the payee an edited row has; '' for a new one),
// beneficiaries (live lookup rows), currentSplit (the split an edited spend
// has; [] for a new one), currentProjectId (the project an edited row has; left
// out for a new one), recurring (the recurring transaction a new one confirms) }.
// Returns { ok: false, error } or { ok: true, transaction, from, to, payee,
// split } where from / to are the account rows touched, or null, payee is
// what resolvePayee_ decided (the payee to use, add or bring back) and split
// is who it was for ([] on anything but spending).
function validateTransaction_(body, context) {
  const fail = function(code) { return { ok: false, error: code }; };

  // 1. The subcategory exists and is active.
  const subcategoryKey = textOf_(body.subcategory_key);
  const category = Object.prototype.hasOwnProperty.call(context.categories, subcategoryKey) ? context.categories[subcategoryKey] : null;
  if (category === null || !isActive_(category)) return fail('subcategory_invalid');

  // 2 and 3. Each side: required and eligible when the subcategory names a
  // scope for it; empty (account and amount) when it does not.
  const checkedSides = accountSides_(category, body, context);
  if (checkedSides.ok !== true) return checkedSides;
  const sides = checkedSides.sides;

  // 4. An amount for each account, greater than zero. Between two currencies
  // each account has its own: when one is there and the other is not, the
  // refusal names the one that is missing.
  const twoAmounts = sides.from !== null && sides.to !== null
    && textOf_(sides.from.account.currency_code) !== textOf_(sides.to.account.currency_code);
  for (const side of ['from', 'to']) {
    if (sides[side] === null) continue;
    if (sides[side].amountText === '' && twoAmounts && sides[side === 'from' ? 'to' : 'from'].amountText !== '') {
      const account = sides[side].account;
      // Which of the two is missing is said by name: the form marks no field, so the sentence has to.
      const missing = side === 'from' ? { ok: false, error: 'from_amount_required' } : { ok: false, error: 'to_amount_required' };
      missing.message = 'Enter the amount that ' + (side === 'from' ? 'left ' : 'arrived in ') + textOf_(account.name) + ' as well, in ' + textOf_(account.currency_code)
        + ': the two accounts hold different currencies.';
      return missing;
    }
    if (sides[side].amountText === '') return fail('amount_invalid');
    const amount = moneyField_(sides[side].amountText, 'amount_invalid');
    if (amount.ok !== true) return amount;
    if (amount.value <= 0) return fail('amount_invalid');
    sides[side].amount = amount.value;
  }

  if (sides.from !== null && sides.to !== null) {
    // 5. Two different accounts.
    if (String(sides.from.account.id) === String(sides.to.account.id)) return fail('same_account');
    // 6. One currency, one amount. Two currencies: both as they really were.
    const sameCurrency = textOf_(sides.from.account.currency_code) === textOf_(sides.to.account.currency_code);
    if (sameCurrency && sides.from.amount !== sides.to.amount) return fail('amounts_differ');
  }

  // When: a readable local date-time, at most a day ahead of now in its zone.
  const timezone = textOf_(body.timezone) === '' ? context.homeTimezone : textOf_(body.timezone);
  if (!isTimezone_(timezone)) return fail('occurred_at_invalid');
  // Nothing sent is not "now": the form says when, and an empty When is refused.
  if (textOf_(body.occurred_at) === '') return fail('occurred_at_required');
  const occurredAt = cleanTrackingFrom_(body.occurred_at);
  if (occurredAt === '') return fail('occurred_at_invalid');
  // 7. Not out of range, not more than a day ahead, not in frozen history and
  // not before either account started being tracked (occurredAtFailure_).
  const when = occurredAtFailure_(occurredAt, timezone, [sides.from, sides.to].map(function(side) { return side === null ? null : side.account; }), context.now);
  if (when !== null) return when;

  // Free text has a length: nothing is cut off, a longer one is refused.
  const long = textTooLong_(body.description, TEXT_LIMITS.description, 'The description') || textTooLong_(body.area, TEXT_LIMITS.area, 'The area')
    || textTooLong_(body.city, TEXT_LIMITS.city, 'The city') || textTooLong_(body.country, TEXT_LIMITS.country, 'The country');
  if (long !== null) return long;

  // 8. A payee on income and spending only; never on a transfer or adjustment.
  const payee = resolvePayee_(body, textOf_(category.kind_key), context);
  if (payee.ok !== true) return payee;

  // 9. Who it was for: spending only, and the shares total exactly 100.
  const split = resolveSplit_(body, textOf_(category.kind_key), context);
  if (split.ok !== true) return split;

  // 10. The project it belongs to: the one sent, or worked out for a new one.
  const project = transactionProject_(body, textOf_(category.kind_key), context, sides, payee);
  if (project.ok !== true) return project;

  return {
    ok: true,
    payee: payee,
    split: split.split,
    from: sides.from === null ? null : sides.from.account,
    to: sides.to === null ? null : sides.to.account,
    transaction: {
      occurred_at: occurredAt,
      timezone: timezone,
      subcategory_key: subcategoryKey,
      from_account_id: sides.from === null ? '' : String(sides.from.account.id),
      from_amount: sides.from === null ? '' : sides.from.amount,
      to_account_id: sides.to === null ? '' : String(sides.to.account.id),
      to_amount: sides.to === null ? '' : sides.to.amount,
      payee_id: payee.payeeId,
      description: textOf_(body.description),
      area: textOf_(body.area),
      city: textOf_(body.city),
      country: textOf_(body.country),
      project_id: project.projectId,
    },
  };
}
