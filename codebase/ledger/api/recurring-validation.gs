// =============================================================================
// LEDGER — Recurring transactions: input validation. Nothing here writes.
// The accounts and the payee follow exactly the rules of a transaction
// (accountSides_, resolvePayee_), so the error codes are the same.
// =============================================================================

// A whole number from `low` to `high`, or null.
function cleanWhole_(value, low, high) {
  const text = textOf_(value);
  if (!/^\d{1,2}$/.test(text)) return null;
  const n = Number(text);
  return n >= low && n <= high ? n : null;
}

// `context`: { categories (live rows by subcategory_key), scopes (subtype keys
// by scope_key), accounts (live rows), payees (live rows), currentPayeeId (the
// payee an edited row has; '' for a new one) }.
// Returns { ok: false, error } or { ok: true, recurring, payee } where
// `recurring` holds the columns to store and `payee` is what resolvePayee_
// decided (the payee to use, add or bring back).
function validateRecurring_(body, context) {
  const fail = function(code) { return { ok: false, error: code }; };

  const name = textOf_(body.name);
  if (name === '') return fail('recurring_name_required');
  const long = textTooLong_(name, TEXT_LIMITS.name, 'The name') || textTooLong_(body.notes, TEXT_LIMITS.notes, 'The notes');
  if (long !== null) return long;

  // Any subcategory in use except an adjustment.
  const subcategoryKey = textOf_(body.subcategory_key);
  const category = Object.prototype.hasOwnProperty.call(context.categories, subcategoryKey) ? context.categories[subcategoryKey] : null;
  if (category === null || !isActive_(category) || textOf_(category.kind_key) === ADJUSTMENT_KIND) return fail('recurring_subcategory_invalid');

  // The accounts, by the subcategory's two scopes, as on a transaction.
  const checked = accountSides_(category, body, context);
  if (checked.ok !== true) return checked;
  const sides = checked.sides;
  if (sides.from !== null && sides.to !== null && String(sides.from.account.id) === String(sides.to.account.id)) return fail('same_account');

  if (textOf_(body.amount) === '') return fail('recurring_amount_invalid');
  const typed = moneyField_(body.amount, 'recurring_amount_invalid');
  if (typed.ok !== true) return typed;
  const amount = typed.value;
  if (amount <= 0) return fail('recurring_amount_invalid');

  // The schedule: the frequency, and the day, weekday and month it needs.
  // A field the frequency does not use is stored empty.
  const frequency = recurringFrequencies_().find(function(entry) { return entry.value === textOf_(body.frequency); });
  if (frequency === undefined) return fail('recurring_schedule_invalid');
  const limits = { day_of_month: [1, 31], day_of_week: [1, 7], month_of_year: [1, 12] };
  const schedule = { day_of_month: '', day_of_week: '', month_of_year: '' };
  for (const field of frequency.fields) {
    const value = cleanWhole_(body[field], limits[field][0], limits[field][1]);
    if (value === null) return fail('recurring_schedule_invalid');
    schedule[field] = value;
  }

  const startOn = cleanDay_(body.start_on);
  const endOn = textOf_(body.end_on) === '' ? '' : cleanDay_(body.end_on);
  if (startOn === '' || (textOf_(body.end_on) !== '' && endOn === '') || (endOn !== '' && endOn < startOn)) return fail('recurring_dates_invalid');
  const range = dayOutOfRange_(startOn) || dayOutOfRange_(endOn);
  if (range !== null) return range;

  // A payee on income and spending only; never on a transfer.
  const payee = resolvePayee_(body, textOf_(category.kind_key), context);
  if (payee.ok !== true) return payee;

  // The project its transactions belong to (0.61): kept as it is unless sent.
  const project = projectSent_(body, context.currentProjectId, context);
  if (project.ok !== true) return project;

  return {
    ok: true,
    payee: payee,
    recurring: {
      name: name,
      subcategory_key: subcategoryKey,
      from_account_id: sides.from === null ? '' : String(sides.from.account.id),
      to_account_id: sides.to === null ? '' : String(sides.to.account.id),
      amount: amount,
      frequency: frequency.value,
      day_of_month: schedule.day_of_month,
      day_of_week: schedule.day_of_week,
      month_of_year: schedule.month_of_year,
      start_on: startOn,
      end_on: endOn,
      payee_id: payee.payeeId,
      project_id: project.projectId,
    },
  };
}
