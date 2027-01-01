// =============================================================================
// LEDGER — Recurring: Confirm all (1.2). What is waiting to be confirmed in a
// month, recorded in one go when the owner presses it, each as its own Confirm
// would record it. What needs a look first is left out and named. Nothing is
// ever recorded by itself.
// =============================================================================

const RECURRING_CONFIRM_MAX = 100;

// Why one that is due is confirmed by itself, in words for the list of what is left out, or ''.
function confirmAlone_(amount, from, to, possible, payeeRetired) {
  if (possible !== null) return 'may be recorded already';
  if (!(amount > 0)) return 'has no amount';
  if (from !== null && to !== null && textOf_(from.currency_code) !== textOf_(to.currency_code)) return 'is in two currencies';
  return payeeRetired ? 'has a retired payee' : '';
}

// `rows` are the month's rows as view_recurring sends them. Null while there are not two to record at once.
function recurringConfirmAll_(rows) {
  const due = rows.filter(function(row) { return row.status === 'due'; });
  const ready = due.filter(function(row) { return row.confirm !== null && row.confirm.alone === ''; });
  if (ready.length < 2 || ready.length > RECURRING_CONFIRM_MAX) return null;
  const left = due.filter(function(row) { return ready.indexOf(row) === -1; })
    .map(function(row) { return row.name + ' ' + (row.confirm === null ? 'needs editing' : row.confirm.alone); });
  return {
    group: 'due',   // the group of the list it stands in (recurring-groups.gs)
    label: 'Confirm all ' + ready.length,
    icon:  'check',
    ask:   'Record these ' + ready.length + ' as expected?',
    yes:   'Record ' + ready.length,
    no:    'Not now',
    left:  left.length === 0 ? '' : 'Left out, to confirm one by one: ' + left.join('; ') + '.',
    items: ready.map(function(row) {
      return { id: row.id, date: row.date, updated_at: row.confirm.updated_at, name: row.name, day_text: shortDay_(row.date), amount_text: row.amount_text, tone: row.tone };
    }),
  };
}

// What saving the form of one would send (add-draft.js): the amount on each side it has, its payee by name, the
// moment now for one that is due today. A project only when it has one of its own; otherwise a save works it out.
function confirmBody_(prefill, now) {
  const body = { recurring_id: prefill.recurring_id, subcategory_key: prefill.subcategory_key, description: prefill.description,
    occurred_at: prefill.occurred_at === '' ? now : prefill.occurred_at };
  ['from', 'to'].forEach(function(side) {
    if (prefill[side + '_account_id'] === '') return;
    body[side + '_account_id'] = prefill[side + '_account_id'];
    body[side + '_amount'] = prefill.amount;
  });
  if (prefill.payee_name !== '') body.payee_name = prefill.payee_name;
  if (prefill.project_id !== '') body.project_id = prefill.project_id;
  return body;
}

// The occurrences a request names: { ok: true, items } or the refusal.
function confirmItems_(sent) {
  const bad = { ok: false, error: 'recurring_confirm_invalid' };
  if (!Array.isArray(sent) || sent.length === 0 || sent.length > RECURRING_CONFIRM_MAX) return bad;
  const seen = {};
  for (const item of sent) {
    if (!isPlainObject_(item) || typeof item.id !== 'string' || typeof item.date !== 'string' || typeof item.updated_at !== 'string') return bad;
    const key = item.id + ':' + item.date;
    if (Object.prototype.hasOwnProperty.call(seen, key)) return bad;
    seen[key] = true;
  }
  return { ok: true, items: sent };
}

// Records the occurrences named, all or none. In this order, with nothing written until the last step:
//   1. the same request sent again (its answer was lost) is answered with what the first one did;
//   2. each has to be offered by the screen now, and its recurring transaction as it was when it was shown;
//   3. each is checked as a transaction added by hand is, and as the confirmation of what it confirms.
function confirmRecurringAll_(body) {
  const request = requestIdOf_(body);
  if (request.ok !== true) return request;
  if (request.id === '') return { ok: false, error: 'request_id_invalid' };
  forgetTransactions_();
  const saved = liveRows_(readTransactions_()).filter(function(row) { return textOf_(row.request_id).toLowerCase() === request.id; }).length;
  if (saved > 0) {
    console.log('confirmRecurringAll_: already_saved=' + saved);
    return { ok: true, data: { count: saved, already_saved: true, message: 'Already recorded, so nothing was added again.' } };
  }
  const sent = confirmItems_(body.items);
  if (sent.ok !== true) return sent;
  if (!isMonth_(body.month)) return { ok: false, error: 'recurring_confirm_invalid' };

  const view = viewRecurring_({ month: body.month }).data;
  const offered = {}, rowOf = {};
  (view.confirm_all === null ? [] : view.confirm_all.items).forEach(function(item) { offered[item.id + ':' + item.date] = item; });
  view.rows.forEach(function(row) { rowOf[row.key] = row; });
  const fresh = sent.items.every(function(item) {
    const key = item.id + ':' + item.date;
    return Object.prototype.hasOwnProperty.call(offered, key) && offered[key].updated_at === item.updated_at;
  });
  if (!fresh) return { ok: false, error: 'recurring_confirm_stale' };

  const timezone = settingValue_('home_timezone'), moment = new Date(), now = wallTimeIn_(moment, timezone);
  const recurring = readRecurring_();
  const context = {
    categories: categoryIndex_(), scopes: scopeMembers_(), accounts: readAccounts_(), homeTimezone: timezone, now: moment,
    payees: readPayees_(), currentPayeeId: '', beneficiaries: readLookup_('beneficiaries'), currentSplit: [],
  };
  const accepted = [];
  for (const item of sent.items) {
    const row = rowOf[item.id + ':' + item.date], rule = findRecurring_(recurring, item.id);
    const checked = validateTransaction_(confirmBody_(row.confirm.prefill, now), Object.assign({}, context, { recurring: rule }));
    const refused = checked.ok !== true ? checked : confirmationFailure_(rule, checked.transaction, '');
    if (refused !== null) {
      console.warn('confirmRecurringAll_: error=' + refused.error + ' id=' + item.id);
      return { ok: false, error: 'recurring_confirm_refused', message: row.name + ': ' + importSentence_(refused) + ' Nothing was recorded.' };
    }
    accepted.push({ row: { ref: '' }, checked: checked, payeeKey: '', recurringId: item.id });
  }

  const written = importWrite_(accepted, {}, request.id).transactions;
  console.log('confirmRecurringAll_: recorded=' + written.length);
  return { ok: true, data: { count: written.length, already_saved: false, message: 'Recorded ' + written.length + ' transactions.' } };
}
