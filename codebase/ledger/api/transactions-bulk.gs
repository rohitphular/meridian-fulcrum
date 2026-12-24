// =============================================================================
// LEDGER — Transactions, many at once, and what was deleted (since 0.34).
//   preview_bulk               what a selection can be changed to; writes nothing
//   bulk_update_transactions   one category, or one payee, for every row chosen
//   bulk_delete_transactions   a soft delete of every row chosen
//   restore_transactions       brings back rows that were deleted (Undo, Restore)
//   view_deleted_transactions  Recently deleted
// Every row is checked exactly as update_transaction and delete_transaction
// check one (updatePlan_, deleteFailure_ in transactions-core.gs) before
// anything is written. One row that fails refuses the whole request, and the
// answer says which and why. The rows are then written together, one write
// per column that changes, however many rows there are.
// =============================================================================

// How many transactions one request takes.
const BULK_LIMIT = 200;
// How many refused rows a refusal names before it only counts them.
const BULK_NAMED = 3;
// How long the toast offers Undo after a delete.
const UNDO_SECONDS = 10;
// How long a deleted transaction is listed under Recently deleted.
const DELETED_DAYS = 30;
const DELETED_TITLE = 'Recently deleted';

const BULK_CATEGORY = 'category';
const BULK_PAYEE    = 'payee';
const BULK_DELETE   = 'delete';

// What a selection on the Transactions screen can do, and the words its bar
// shows. `count_text` has the place for how many are ticked.
function bulkOffer_() {
  return {
    limit:        BULK_LIMIT,
    limit_text:   'A selection takes at most ' + BULK_LIMIT + ' transactions. Change these first, then select the rest.',
    count_text:   '{count} selected',
    hint:         'Tick the transactions to change.',
    tick_label:   'Select {title}',
    all_label:    'Select all shown',
    clear_label:  'Clear',
    done_label:   'Done',
    actions: [
      { key: BULK_CATEGORY, label: 'Change category', icon: 'tag' },
      { key: BULK_PAYEE,    label: 'Change payee',    icon: 'store' },
      { key: BULK_DELETE,   label: 'Delete',          icon: 'trash', tone: 'danger' },
    ],
  };
}

// What the toast offers after a delete: the rows to bring back.
function undoOffer_(ids) {
  return { label: 'Undo', ids: ids, seconds: UNDO_SECONDS };
}

// ── What a request holds ──────────────────────────────────────────────────────

// The rows a request names: { ok: true, rows: [{ id, expected_updated_at }] }
// or the refusal. `idsOnly` is a restore, which names ids alone.
function bulkRows_(sent, idsOnly) {
  const bad = { ok: false, error: 'bulk_rows_invalid' };
  if (!Array.isArray(sent)) return bad;
  if (sent.length === 0) return { ok: false, error: 'bulk_nothing_chosen' };
  if (sent.length > BULK_LIMIT) return { ok: false, error: 'bulk_too_many' };
  const seen = {};
  const rows = [];
  for (const item of sent) {
    const entry = idsOnly ? { id: item, expected_updated_at: '' } : item;
    if (!isPlainObject_(entry) || typeof entry.id !== 'string' || typeof entry.expected_updated_at !== 'string') return bad;
    const id = textOf_(entry.id);
    if (id === '' || Object.prototype.hasOwnProperty.call(seen, id)) return bad;
    seen[id] = true;
    rows.push({ id: id, expected_updated_at: entry.expected_updated_at });
  }
  return { ok: true, rows: rows };
}

// Every row of the tab by id, read fresh.
function transactionsById_() {
  forgetTransactions_();
  const byId = {};
  // Deleted rows too: a restore is about exactly those.
  const every = readTransactions_();
  every.forEach(function(row) { byId[String(row.id)] = row; });
  return byId;
}

// A transaction as a refusal names it: "Tesco, 3 Dec, −£12.00".
function transactionLabel_(row, list, money) {
  const category = list.categoryOf(row);
  const entry = { row: row, at: wallTimeText_(row.occurred_at), category: category, split: [] };
  const shown = listRow_(list, entry, money);
  const day = entry.at.slice(0, 10);
  return [shown.title, day === '' ? '' : dayLabel_(day).split(' ').slice(1, 3).join(' '), shown.amount_text].filter(function(part) { return part !== ''; }).join(', ');
}

// The refusal of a whole request: which rows, and why. `what` ends the
// sentence "Nothing was …". The first few are named, the rest counted.
// `reload` tells the screen its list is out of date.
function bulkRefusal_(failures, total, what) {
  const list = transactionListContext_();
  const money = moneyFormatter_();
  const gone = ['stale_write', 'transaction_not_found'];
  const named = failures.slice(0, BULK_NAMED).map(function(failure) {
    const sentence = typeof failure.message === 'string' && failure.message !== '' ? failure.message : errorMessage_(failure.error);
    return (failure.row === null ? '' : transactionLabel_(failure.row, list, money) + ': ') + sentence;
  });
  const more = failures.length - named.length;
  console.warn('bulkRefusal_: error=bulk_refused failed=' + failures.length + ' of=' + total);
  return {
    ok: false, error: 'bulk_refused',
    message: (total === 1 ? 'Not ' + what + '. ' : 'Nothing was ' + what + ', because ' + failures.length + ' of the ' + total + ' cannot be. ') + named.join(' ')
      + (more === 0 ? '' : ' And ' + more + ' more.'),
    data: {
      failed: failures.length,
      reload: failures.some(function(failure) { return gone.indexOf(failure.error) !== -1; }),
      failures: failures.map(function(failure) {
        return { id: failure.id, error: failure.error, message: typeof failure.message === 'string' && failure.message !== '' ? failure.message : errorMessage_(failure.error) };
      }),
    },
  };
}

// A transaction as update_transaction would be sent it with nothing changed:
// what it holds now. No payee and no people are named, so it keeps the ones
// it has. The change of a selection is laid over this.
function rowAsBody_(row, expectedUpdatedAt) {
  const body = {
    id: String(row.id), expected_updated_at: expectedUpdatedAt,
    subcategory_key: textOf_(row.subcategory_key), occurred_at: wallTimeText_(row.occurred_at), timezone: textOf_(row.timezone),
    description: textOf_(row.description), area: textOf_(row.area), city: textOf_(row.city), country: textOf_(row.country),
  };
  ['from', 'to'].forEach(function(side) {
    if (textOf_(row[side + '_account_id']) === '') return;
    body[side + '_account_id'] = textOf_(row[side + '_account_id']);
    body[side + '_amount'] = amountText_(row[side + '_amount']);
  });
  return body;
}

// The kind a transaction is now, by its category; '' when the lists no longer have it.
function rowKind_(row, categories) {
  const key = textOf_(row.subcategory_key);
  return Object.prototype.hasOwnProperty.call(categories, key) ? textOf_(categories[key].kind_key) : '';
}

// One row of a selection given another category, checked: the refusal, or
// what updatePlan_ returned. A category of another kind is refused here, in
// words: a spending category cannot be put on income. Everything else (the
// accounts each side may use, the payee, the people) is update_transaction's
// own check of the row with that category.
function categoryPlan_(row, expectedUpdatedAt, key, context) {
  const categories = context.categories;
  const target = Object.prototype.hasOwnProperty.call(categories, key) ? categories[key] : null;
  const kind = rowKind_(row, categories);
  if (target !== null && isActive_(target) && textOf_(target.kind_key) !== kind) {
    const names = {};
    Object.keys(categories).forEach(function(k) { names[textOf_(categories[k].kind_key)] = textOf_(categories[k].kind_value); });
    return {
      ok: false, error: 'bulk_category_kind',
      message: (kind === '' ? 'Its category is no longer in the lists' : 'It is ' + names[kind].toLowerCase()) + ', and ' + textOf_(target.subcategory_value)
        + ' is a category for ' + names[textOf_(target.kind_key)].toLowerCase() + '.',
    };
  }
  return updatePlan_(row, Object.assign(rowAsBody_(row, expectedUpdatedAt), { subcategory_key: key }), context);
}

// The rows of a request that are in the sheet and not deleted, with the
// failures of the ones that are not: { found: [{ row, expected }], failures }.
function bulkFound_(rows) {
  const byId = transactionsById_();
  const found = [], failures = [];
  rows.forEach(function(entry) {
    const row = Object.prototype.hasOwnProperty.call(byId, entry.id) ? byId[entry.id] : undefined;
    if (row === undefined || isoText_(row.deleted_at) !== '') failures.push({ id: entry.id, row: null, error: 'transaction_not_found' });
    else found.push({ row: row, expected: entry.expected_updated_at });
  });
  return { found: found, failures: failures };
}

// ── preview_bulk ──────────────────────────────────────────────────────────────

// What the selection can be changed to, for the action pressed (`change`: one
// of the keys bulkOffer_ lists). Writes nothing. A row that could not be
// changed at all (changed somewhere else, a closed account) refuses, as the
// change itself would. Otherwise the answer is the form to draw:
//   category  only the categories that fit every row chosen; when the rows
//             are of more than one kind there is none, and `blocked_text`
//             says so
//   payee     a name; `blocked_text` when a row chosen takes no payee
//   delete    the question
function previewBulk_(body) {
  const sent = bulkRows_(body.rows, false);
  if (sent.ok !== true) return sent;
  const change = textOf_(body.change);
  if ([BULK_CATEGORY, BULK_PAYEE, BULK_DELETE].indexOf(change) === -1) return { ok: false, error: 'bulk_change_invalid' };

  const context = editContext_();
  const located = bulkFound_(sent.rows);
  const failures = located.failures;
  located.found.forEach(function(entry) {
    const refused = deleteFailure_(entry.row, entry.expected, context.accounts);
    if (refused !== null) failures.push({ id: String(entry.row.id), row: entry.row, error: refused.error, message: refused.message });
  });
  const count = sent.rows.length;
  if (failures.length > 0) return bulkRefusal_(failures, count, 'changed');
  const many = countText_(count, 'transaction', 'transactions');
  const form = { change: change, count: count, title: '', hint: '', field: null, blocked_text: '', confirm_label: '', cancel_label: 'Cancel', tone: '',
    // `remove`: confirming sends bulk_delete_transactions. Otherwise it sends bulk_update_transactions
    // with `change` { [field.name]: the value chosen or typed }.
    remove: false };

  if (change === BULK_DELETE) {
    return { ok: true, data: Object.assign(form, {
      title: 'Delete ' + many + '?',
      hint: 'Deleted transactions are listed under ' + DELETED_TITLE + ' for ' + DELETED_DAYS + ' days, where each can be restored.',
      confirm_label: 'Yes, delete ' + count, cancel_label: 'Keep', tone: 'danger', remove: true,
    }) };
  }

  const categories = context.categories;
  const kinds = {};
  located.found.forEach(function(entry) { kinds[rowKind_(entry.row, categories)] = true; });

  if (change === BULK_PAYEE) {
    const fields = payeeFields_();
    const without = Object.keys(kinds).filter(function(kind) { return !Object.prototype.hasOwnProperty.call(fields, kind); });
    if (without.length > 0) {
      return { ok: true, data: Object.assign(form, {
        title: 'Change the payee of ' + many,
        blocked_text: 'Only income and spending have a payee. Untick the transfers and adjustments, then change the payee.',
      }) };
    }
    const only = Object.keys(kinds).length === 1 ? fields[Object.keys(kinds)[0]] : fields[SPENDING_KIND];
    return { ok: true, data: Object.assign(form, {
      title: 'Change the payee of ' + many,
      hint: 'Type a name. One that is not a payee yet is added.',
      field: { type: 'text', name: 'payee_name', label: only.label, placeholder: only.placeholder, max_length: TEXT_LIMITS.name,
        options: readPayees_().filter(isActive_).map(function(row) { return textOf_(row.name); }).sort(function(a, b) { return a.toLowerCase().localeCompare(b.toLowerCase()); }) },
      confirm_label: 'Change ' + count,
    }) };
  }

  // A category: only one kind of transaction can be given one, and only a
  // category every row passes with is offered.
  const title = 'Change the category of ' + many;
  if (Object.keys(kinds).length > 1) {
    return { ok: true, data: Object.assign(form, { title: title,
      blocked_text: 'The selection mixes kinds of transaction (spending, income, transfers), and no category fits them all. Select one kind at a time.' }) };
  }
  const kind = Object.keys(kinds)[0];
  const groups = [];
  bySortOrder_(readLookup_('categories').filter(isActive_)).forEach(function(category) {
    if (textOf_(category.kind_key) !== kind) return;
    const key = textOf_(category.subcategory_key);
    if (!located.found.every(function(entry) { return categoryPlan_(entry.row, entry.expected, key, context).ok === true; })) return;
    const label = textOf_(category.category_value);
    let group = groups.find(function(g) { return g.label === label; });
    if (group === undefined) { group = { label: label, options: [] }; groups.push(group); }
    group.options.push({ value: key, label: textOf_(category.subcategory_value) });
  });
  if (groups.length === 0) {
    return { ok: true, data: Object.assign(form, { title: title,
      blocked_text: 'No category fits every transaction selected: their accounts differ too much. Select fewer, or change them one at a time.' }) };
  }
  return { ok: true, data: Object.assign(form, {
    title: title,
    hint: 'Only the categories that fit every transaction selected are listed.',
    field: { type: 'select', name: 'subcategory_key', label: 'Category', placeholder: 'Choose a category', groups: groups },
    confirm_label: 'Change ' + count,
  }) };
}

// ── bulk_update_transactions ──────────────────────────────────────────────────

// `change` is { subcategory_key } or { payee_name }: one of them, never both.
// In this order, with nothing written until the last step:
//   1. the same request sent again (its answer was lost) is answered with
//      what the first one did;
//   2. every row is checked as update_transaction checks one, with the change
//      laid over what the row holds. One that fails refuses them all;
//   3. a payee typed for the first time is added (or a retired one brought
//      back) once, then every row is written: one write per column.
// A transaction's people are never touched: a category of the same kind and a
// payee both leave the split as it is.
function bulkUpdateTransactions_(body) {
  const request = requestIdOf_(body);
  if (request.ok !== true) return request;
  const recalled = recalledRequest_('bulk_update_transactions', request.id);
  if (recalled !== null) return recalled;
  const sent = bulkRows_(body.rows, false);
  if (sent.ok !== true) return sent;
  const change = isPlainObject_(body.change) ? body.change : {};
  const key = typeof change.subcategory_key === 'string' ? textOf_(change.subcategory_key) : '';
  const name = typeof change.payee_name === 'string' ? textOf_(change.payee_name) : '';
  if ((key === '') === (name === '') || Object.keys(change).length !== 1) return { ok: false, error: 'bulk_change_invalid' };

  const context = editContext_();
  const located = bulkFound_(sent.rows);
  const failures = located.failures;
  const plans = [];
  located.found.forEach(function(entry) {
    const plan = key !== ''
      ? categoryPlan_(entry.row, entry.expected, key, context)
      : updatePlan_(entry.row, Object.assign(rowAsBody_(entry.row, entry.expected), { payee_name: name }), context);
    if (plan.ok !== true) failures.push({ id: String(entry.row.id), row: entry.row, error: plan.error, message: plan.message });
    else plans.push({ row: entry.row, plan: plan });
  });
  if (failures.length > 0) return bulkRefusal_(failures, sent.rows.length, 'changed');

  // Every check has passed. The payee is decided once: the plan that adds it
  // or brings it back if there is one, and every row then carries its id.
  let payee = null;
  if (name !== '') {
    const first = plans.find(function(entry) { return entry.plan.checked.payee.create !== null || entry.plan.checked.payee.revive === true; });
    payee = savePayeeFor_((first === undefined ? plans[0] : first).plan.checked);
  }
  const rows = plans.map(function(entry) {
    const row = entry.row;
    if (key !== '') row.subcategory_key = key;
    if (payee !== null) row.payee_id = payee.id;
    row.recurring_id = entry.plan.recurringId;
    return stampUpdate_(row);
  });
  writeColumns_(transactionsSheet_(), rows, ['subcategory_key', 'payee_id', 'recurring_id', 'updated_at']);
  forgetTransactions_();
  console.log('bulkUpdateTransactions_: changed=' + rows.length + ' change=' + (key !== '' ? BULK_CATEGORY : BULK_PAYEE));

  const many = countText_(rows.length, 'transaction', 'transactions');
  const data = {
    changed: rows.length, ids: rows.map(function(row) { return String(row.id); }),
    message: key !== ''
      ? 'Changed ' + many + ' to ' + textOf_(context.categories[key].subcategory_value) + '.'
      : 'Changed the payee of ' + many + ' to ' + payee.name + '.' + payeeSentence_(payee),
  };
  rememberRequest_('bulk_update_transactions', request.id, data);
  return { ok: true, data: data };
}

// ── bulk_delete_transactions ──────────────────────────────────────────────────

// Every row is checked as delete_transaction checks one; one that fails
// refuses them all. Then all are marked deleted in one write per column. The
// answer carries `undo`, as a single delete's does.
function bulkDeleteTransactions_(body) {
  const request = requestIdOf_(body);
  if (request.ok !== true) return request;
  const recalled = recalledRequest_('bulk_delete_transactions', request.id);
  if (recalled !== null) return recalled;
  const sent = bulkRows_(body.rows, false);
  if (sent.ok !== true) return sent;

  const accounts = readAccounts_();
  const located = bulkFound_(sent.rows);
  const failures = located.failures;
  located.found.forEach(function(entry) {
    const refused = deleteFailure_(entry.row, entry.expected, accounts);
    if (refused !== null) failures.push({ id: String(entry.row.id), row: entry.row, error: refused.error, message: refused.message });
  });
  if (failures.length > 0) return bulkRefusal_(failures, sent.rows.length, 'deleted');

  const rows = located.found.map(function(entry) { return softDelete_(entry.row); });
  writeColumns_(transactionsSheet_(), rows, ['updated_at', 'deleted_at']);
  forgetTransactions_();
  console.log('bulkDeleteTransactions_: deleted=' + rows.length);
  const ids = rows.map(function(row) { return String(row.id); });
  const data = { deleted: rows.length, ids: ids, message: 'Deleted ' + countText_(rows.length, 'transaction', 'transactions') + '.', undo: undoOffer_(ids) };
  rememberRequest_('bulk_delete_transactions', request.id, data);
  return { ok: true, data: data };
}

// ── restore_transactions ──────────────────────────────────────────────────────

// What every check of a restore reads, read once.
function restoreContext_() {
  const refs = {}, requests = {};
  liveRows_(readTransactions_()).forEach(function(row) {
    const ref = textOf_(row.import_ref), request = textOf_(row.request_id).toLowerCase();
    if (ref !== '') refs[ref] = true;
    // A row brought in from a statement carries its import's id there: many rows share it.
    else if (request !== '') requests[request] = true;
  });
  return {
    accounts: readAccounts_(), payees: sheetToObjects(payeesSheet_()),
    // Through existingSheet_, so a restore never makes the tab: with none, nothing recurs.
    recurring: existingSheet_(RECURRING_SHEET) === null ? [] : readRecurring_(),
    homeTimezone: settingValue_('home_timezone'), now: new Date(), refs: refs, requests: requests, confirmed: {},
  };
}

// Why a deleted transaction may not live again, or null. A restore puts the
// row back exactly as it was, so it is refused where that row could not be
// recorded now:
//   - one of its accounts is closed (it was closed at zero and stays there),
//     or is no longer there;
//   - its date is in frozen history, or before the day one of its accounts
//     is now tracked from;
//   - it has been recorded again since: a live row carries its statement
//     line (import_ref), or the id of the draft it was saved from (request_id);
//   - it confirmed a recurring transaction, and that occurrence has been
//     confirmed by another since.
// `context` is restoreContext_(); a row that passes is noted in it, so two
// rows of one request cannot both take the same place.
function restoreFailure_(row, context) {
  const accounts = [];
  for (const side of ['from', 'to']) {
    const id = textOf_(row[side + '_account_id']);
    if (id === '') continue;
    const account = findAccount_(context.accounts, id);
    if (account === undefined) return { ok: false, error: 'account_not_found', message: 'One of its accounts is no longer there.' };
    if (!isActive_(account)) return { ok: false, error: 'account_closed', message: textOf_(account.name) + ' is closed, so it cannot be brought back. A closed account stays at zero.' };
    accounts.push(account);
  }
  const at = wallTimeText_(row.occurred_at);
  const timezone = textOf_(row.timezone) === '' ? context.homeTimezone : textOf_(row.timezone);
  const when = at === '' ? { ok: false, error: 'occurred_at_invalid' } : occurredAtFailure_(at, timezone, accounts, context.now);
  if (when !== null) return when;

  const ref = textOf_(row.import_ref), request = textOf_(row.request_id).toLowerCase();
  if (ref !== '' && context.refs[ref] === true) return { ok: false, error: 'restore_duplicate', message: 'The same line of the statement has been imported again since it was deleted.' };
  if (ref === '' && request !== '' && context.requests[request] === true) return { ok: false, error: 'restore_duplicate', message: 'The same entry has been saved again since it was deleted.' };

  const recurringId = textOf_(row.recurring_id);
  const item = recurringId === '' ? undefined : findRecurring_(context.recurring, recurringId);
  let place = '';
  if (item !== undefined && textOf_(item.subcategory_key) === textOf_(row.subcategory_key)) {
    const day = at.slice(0, 10);
    place = recurringId + '|' + occurrencePeriod_(item, day).from;
    if (matchOccurrence_(item, day) !== null || context.confirmed[place] === true) {
      return { ok: false, error: 'recurring_already_confirmed',
        message: textOf_(item.name) + ' has been confirmed again for that ' + (textOf_(item.frequency) === RECURRING_WEEKLY ? 'week' : 'month') + ' since this was deleted.' };
    }
  }
  if (ref !== '') context.refs[ref] = true;
  else if (request !== '') context.requests[request] = true;
  if (place !== '') context.confirmed[place] = true;
  return null;
}

// The payee a restored transaction names. While it was deleted its payee may
// have been merged into another, or removed because nothing used it any
// more. Returns the id the row should carry: the payee it was merged into;
// else a payee in use of the same name; else its own, brought back
// (`context.revived` collects those rows, to be written).
function restoredPayeeId_(row, context) {
  const id = textOf_(row.payee_id);
  const find = function(wanted) { return context.payees.find(function(payee) { return String(payee.id) === wanted; }); };
  let payee = id === '' ? undefined : find(id);
  if (payee === undefined || isoText_(payee.deleted_at) === '') return id;
  const seen = {};
  while (payee !== undefined && isoText_(payee.deleted_at) !== '' && textOf_(payee.merged_into_id) !== '' && seen[String(payee.id)] !== true) {
    seen[String(payee.id)] = true;
    payee = find(textOf_(payee.merged_into_id));
  }
  if (payee !== undefined && isoText_(payee.deleted_at) === '') return String(payee.id);
  const own = find(id);
  const key = normalise_(own.name);
  const same = context.payees.find(function(other) { return isoText_(other.deleted_at) === '' && normalise_(other.name) === key; });
  if (same !== undefined) return String(same.id);
  own.deleted_at = '';
  own.merged_into_id = '';
  stampUpdate_(own);
  context.revived.push(own);
  return id;
}

// Brings back transactions that were deleted: `ids`. Each is checked
// (restoreFailure_); one that may not live again refuses them all. A row that
// is already back is left alone, so the same request sent twice restores
// once. Then deleted_at is cleared on all of them, in one write per column.
// The row is otherwise as it was: its amounts, its people (the split rows
// were never touched), the recurring transaction it confirmed, the statement
// line it came from. Balances, a reconciliation that had stopped matching, a
// goal's pace and the duplicate check of an import all read the live rows, so
// they are as they were before the delete.
function restoreTransactions_(body) {
  const sent = bulkRows_(body.ids, true);
  if (sent.ok !== true) return sent;
  const byId = transactionsById_();
  const context = restoreContext_();
  context.revived = [];
  const failures = [], rows = [];
  let already = 0;
  sent.rows.forEach(function(entry) {
    const row = Object.prototype.hasOwnProperty.call(byId, entry.id) ? byId[entry.id] : undefined;
    if (row === undefined) { failures.push({ id: entry.id, row: null, error: 'restore_gone' }); return; }
    if (isoText_(row.deleted_at) === '') { already++; return; }
    const refused = restoreFailure_(row, context);
    if (refused !== null) failures.push({ id: entry.id, row: row, error: refused.error, message: refused.message });
    else rows.push(row);
  });
  if (failures.length > 0) return bulkRefusal_(failures, sent.rows.length, 'restored');

  rows.forEach(function(row) {
    row.payee_id = restoredPayeeId_(row, context);
    row.deleted_at = '';
    stampUpdate_(row);
  });
  context.revived.forEach(function(payee) { writeObject_(payeesSheet_(), payee); });
  writeColumns_(transactionsSheet_(), rows, ['payee_id', 'updated_at', 'deleted_at']);
  forgetTransactions_();
  console.log('restoreTransactions_: restored=' + rows.length + ' already=' + already + ' payees_back=' + context.revived.length);
  const count = rows.length + already;
  return { ok: true, data: {
    restored: rows.length, ids: sent.rows.map(function(entry) { return entry.id; }),
    message: (rows.length === 0 ? 'Already restored: ' : 'Restored ') + countText_(count, 'transaction', 'transactions') + '.',
  } };
}

// ── view_deleted_transactions ─────────────────────────────────────────────────

// Recently deleted: the transactions deleted in the last DELETED_DAYS days
// that are still in the sheet, last deleted first, each as the list draws a
// row. One that may be brought back offers Restore; one that may not says why
// (`locked_text`). Nothing is ever removed for good from here.
// Not cached: it depends on now.
function viewDeletedTransactions_() {
  const list = transactionListContext_();
  const money = moneyFormatter_();
  const now = new Date();
  const since = new Date(now.getTime() - DELETED_DAYS * 86400000).toISOString();
  const zone = settingValue_('home_timezone');
  const context = restoreContext_();
  const every = readTransactions_();
  const rows = every.filter(function(row) {
    const at = isoText_(row.deleted_at);
    return at !== '' && at >= since;
  }).sort(function(a, b) {
    const x = isoText_(a.deleted_at), y = isoText_(b.deleted_at);
    if (x !== y) return x < y ? 1 : -1;
    const i = textOf_(a.id), j = textOf_(b.id);
    return i < j ? -1 : i > j ? 1 : 0;
  }).map(function(row) {
    const category = list.categoryOf(row);
    const at = wallTimeText_(row.occurred_at);
    const shown = listRow_(list, { row: row, at: at, category: category, split: splitOf_(row, category === null ? '' : textOf_(category.kind_key), list.self) }, money);
    // Each row is judged on its own: what another row of the list would take is not held against it.
    const refused = restoreFailure_(row, Object.assign({}, context, { refs: Object.assign({}, context.refs), requests: Object.assign({}, context.requests), confirmed: {} }));
    const day = at.slice(0, 10);
    shown.line = [day === '' ? '' : dayLabel_(day).split(' ').slice(0, 3).join(' '), shown.line].filter(function(part) { return part !== ''; }).join(' \u00b7 ');
    shown.deleted_text = 'Deleted ' + shortDay_(wallTimeIn_(new Date(isoText_(row.deleted_at)), zone).slice(0, 10));
    shown.locked_text = refused === null ? '' : (typeof refused.message === 'string' && refused.message !== '' ? refused.message : errorMessage_(refused.error));
    shown.actions = refused === null ? [{ key: 'restore', label: 'Restore', icon: 'undo' }] : [];
    return shown;
  });
  return {
    ok: true,
    data: {
      title:      DELETED_TITLE,
      count:      rows.length,
      summary:    rows.length === 0 ? '' : countText_(rows.length, 'transaction', 'transactions') + ' deleted in the last ' + DELETED_DAYS + ' days',
      hint:       'Restore puts a transaction back exactly as it was. After ' + DELETED_DAYS + ' days a deleted transaction is no longer listed here.',
      empty_text: 'Nothing was deleted in the last ' + DELETED_DAYS + ' days.',
      back_label: 'Back to Transactions',
      rows:       rows,
    },
  };
}
