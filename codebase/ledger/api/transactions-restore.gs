// =============================================================================
// LEDGER — Transactions: what was deleted (since 0.34).
//   restore_transactions       brings back rows that were deleted (Undo, Restore)
//   view_deleted_transactions  Recently deleted
// A row comes back only if everything it names is still there; one that cannot
// says why. The words and the limits (DELETED_DAYS, DELETED_TITLE) are in
// transactions-bulk.gs.
// =============================================================================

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
