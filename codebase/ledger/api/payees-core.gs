// =============================================================================
// LEDGER — Payees: the tab; a payee added or brought back with a transaction;
// one added on the Payees screen (create_payee); rename, merge and retire; the
// hint under the payee field (match_payee); and what get_options needs. The
// all-time figures and the Payees screen's payload are in payees-view.gs.
// =============================================================================

function payeesSheet_() {
  return getOrCreateSheet(PAYEES_SHEET, PAYEE_COLUMNS, { keyColumns: PAYEE_KEY_COLUMNS });
}

// Every payee that has not been deleted or merged away, retired ones included.
function readPayees_() {
  return liveRows_(sheetToObjects(payeesSheet_()));
}

// Name by payee id, for rows that show who a transaction was with.
function payeeNames_() {
  const names = {};
  sheetToObjects(payeesSheet_()).forEach(function(row) { names[String(row.id)] = textOf_(row.name); });
  return names;
}

// Each payee id as the id it ends up as after merges: what the reports hold may still say the old one.
function mergedPayeeId_() {
  const mergedInto = {};
  sheetToObjects(payeesSheet_()).forEach(function(row) { if (textOf_(row.merged_into_id) !== '') mergedInto[String(row.id)] = textOf_(row.merged_into_id); });
  return function(id) {
    const seen = {};
    let current = id;
    while (Object.prototype.hasOwnProperty.call(mergedInto, current) && seen[current] !== true) { seen[current] = true; current = mergedInto[current]; }
    return current;
  };
}

// The payee in use that a merged-away payee of this name ended up as, or
// undefined. `key` is normalise_ of the name typed; `payees` are the rows in
// use. A merged payee is a deleted row with `merged_into_id`; a chain of
// merges is followed to its end, and the most recent merge wins when two
// merged payees had the same name.
// `everyRow` is every row of the tab, deleted ones included, when the caller
// has read them already (a file of many names reads the tab once).
function mergedPayeeFor_(key, payees, everyRow) {
  const every = Array.isArray(everyRow) ? everyRow : sheetToObjects(payeesSheet_());
  const mergedInto = {};
  every.forEach(function(row) { if (textOf_(row.merged_into_id) !== '') mergedInto[String(row.id)] = textOf_(row.merged_into_id); });
  let found = undefined, foundAt = '';
  every.forEach(function(row) {
    if (textOf_(row.merged_into_id) === '' || isoText_(row.deleted_at) === '' || normalise_(row.name) !== key) return;
    const seen = {};
    let current = String(row.id);
    while (Object.prototype.hasOwnProperty.call(mergedInto, current) && seen[current] !== true) { seen[current] = true; current = mergedInto[current]; }
    const kept = payees.find(function(payee) { return String(payee.id) === current; });
    const at = isoText_(row.deleted_at);
    if (kept !== undefined && (found === undefined || at > foundAt)) { found = kept; foundAt = at; }
  });
  return found;
}

function labelOf_(list, value) {
  const entry = list.find(function(item) { return item.value === value; });
  return entry === undefined ? value : entry.label;
}

// By payee id: how many transactions name it (`count`), how many per
// subcategory (`bySub`), and the most recent of them (`last`, by when it
// happened, then by when it was entered).
function payeeUsage_() {
  const usage = {};
  liveRows_(readTransactions_()).forEach(function(row) {
    const id = textOf_(row.payee_id);
    if (id === '') return;
    if (!Object.prototype.hasOwnProperty.call(usage, id)) usage[id] = { count: 0, bySub: {}, last: null, lastAt: '', lastMade: '' };
    const entry = usage[id];
    const key = textOf_(row.subcategory_key);
    entry.count++;
    entry.bySub[key] = (entry.bySub[key] || 0) + 1;
    const at = wallTimeText_(row.occurred_at), made = isoText_(row.created_at);
    if (entry.last === null || at > entry.lastAt || (at === entry.lastAt && made > entry.lastMade)) {
      entry.last = row; entry.lastAt = at; entry.lastMade = made;
    }
  });
  return usage;
}

// How many live rows of a tab name this payee.
function payeeReferences_(sheet, id) {
  return liveRows_(sheetToObjects(sheet)).filter(function(row) { return textOf_(row.payee_id) === id; }).length;
}

// ── With a transaction ────────────────────────────────────────────────────────

// Called once a transaction has passed every check (`checked` is what
// validateTransaction_ returned) and before it is written: adds the payee that
// was typed for the first time, or brings a retired one back, and puts the id
// on the transaction. Returns null, or { id, name, created, revived }.
function savePayeeFor_(checked) {
  const payee = checked.payee;
  const transaction = checked.transaction;
  if (payee.create !== null) {
    // Only a name, and where the transaction was when that was given.
    const row = stampCreate_({
      name: payee.create.name, payee_type_key: '', channel: '',
      area: transaction.area, city: transaction.city, country: transaction.country,
      linked_account_id: '', beneficiary_key: '', is_active: true, merged_into_id: '', notes: '', project_id: '',
    });
    appendObject_(payeesSheet_(), row);
    transaction.payee_id = row.id;
    console.log('savePayeeFor_: created=' + row.id);
    return { id: row.id, name: payee.create.name, created: true, revived: false };
  }
  if (payee.row === null) return null;
  if (payee.revive) {
    payee.row.is_active = true;
    writeObject_(payeesSheet_(), stampUpdate_(payee.row));
    console.log('savePayeeFor_: revived=' + payee.row.id);
  }
  return { id: String(payee.row.id), name: textOf_(payee.row.name), created: false, revived: payee.revive };
}

// What the save's message says about the payee, after its first word.
function payeeSentence_(saved) {
  if (saved === null) return '';
  if (saved.created) return ' New payee \u201c' + saved.name + '\u201d added.';
  if (saved.revived) return ' ' + saved.name + ' is back in the payee list.';
  return '';
}

// The people a transaction was for, when it was not just for you and every one of them is still in use; else [].
function sharedWith_(row, kind, beneficiaries, self) {
  const people = splitOf_(row, kind, self).map(function(part) { return part.beneficiary_key; });
  const usable = people.length > 0 && !(people.length === 1 && people[0] === self) && people.every(function(key) {
    return beneficiaries.some(function(entry) { return textOf_(entry.beneficiary_key) === key && isActive_(entry); });
  });
  return usable ? people : [];
}

// ── match_payee ───────────────────────────────────────────────────────────────

// The hint under the payee field: whether the typed name is a payee already
// (after normalising), and what it was last used for. `last` is what a fresh
// form may start from: the category, the accounts and the people of the most
// recent transaction with that payee. This is the one place the app keeps
// "what a payee remembers": nothing is stored for it, it is read from the
// transactions each time. Not cached: it is asked for as the user types.
function matchPayee_(params) {
  const name = textOf_(params.name);
  const key = normalise_(name);
  const answer = function(match, isNew, last, hint) {
    // `usual` (1.6): what is usually recorded with it, for the form's suggestions; null when there is none.
    return { ok: true, data: { name: name, match: match, is_new: isNew, last: last, hint: hint, usual: match === null || !match.is_active ? null : suggestedFor_(match.id) } };
  };
  if (key === '') return answer(null, false, null, PAYEE_HINT);
  const payees = readPayees_();
  const live = payees.find(function(payee) { return normalise_(payee.name) === key; });
  // A name that was merged away is the payee it was merged into.
  const row = live !== undefined ? live : mergedPayeeFor_(key, payees);
  if (row === undefined) return answer(null, true, null, 'New payee. Saving will add \u201c' + name + '\u201d.');

  const active = isActive_(row);
  const usage = payeeUsage_()[String(row.id)];
  let last = null;
  let hint = 'Existing payee: ' + textOf_(row.name) + (live !== undefined ? '' : ' (that name was merged into it)');
  if (usage !== undefined) {
    const used = usage.last;
    const categories = categoryIndex_();
    const subKey = textOf_(used.subcategory_key);
    const subName = Object.prototype.hasOwnProperty.call(categories, subKey) ? textOf_(categories[subKey].subcategory_value) : subKey;
    // Where the payee is, when it has a place; else where it was last used.
    const place = textOf_(row.area) !== '' || textOf_(row.city) !== '' || textOf_(row.country) !== '' ? row : used;
    // Who that spend was for, when it was not just for you and everyone it
    // names is still in use: the form's Who for row may start from it.
    const beneficiaries = readLookup_('beneficiaries');
    const self = selfKey_(beneficiaries);
    const kind = Object.prototype.hasOwnProperty.call(categories, subKey) ? textOf_(categories[subKey].kind_key) : '';
    last = {
      subcategory_key: subKey, subcategory_value: subName,
      from_account_id: textOf_(used.from_account_id), to_account_id: textOf_(used.to_account_id),
      area: textOf_(place.area), city: textOf_(place.city), country: textOf_(place.country),
      beneficiaries: sharedWith_(used, kind, beneficiaries, self),
      // What the form says when it has filled anything in from this, and the
      // button that takes the filling back.
      fill_text: 'Filled from your last ' + textOf_(row.name) + '.',
      undo_label: 'Undo',
    };
    hint += ' \u00b7 last used for ' + subName;
  }
  if (!active) hint += ' \u00b7 retired; saving brings it back';
  return answer({ id: String(row.id), name: textOf_(row.name), is_active: active, project_id: openProjectId_(row.project_id) }, false, last, hint);
}

// ── get_options ───────────────────────────────────────────────────────────────

// Active payees by name (`list`), and for each subcategory the ones used with
// it, most used first (`bySub`): the form lists those first.
function payeeOptions_() {
  const byName = function(a, b) { return a.name.toLowerCase().localeCompare(b.name.toLowerCase()); };
  const list = readPayees_().filter(isActive_).map(function(row) { return { id: String(row.id), name: textOf_(row.name), project_id: openProjectId_(row.project_id) }; }).sort(byName);
  const usage = payeeUsage_();
  const bySub = {};
  list.forEach(function(payee) {
    if (!Object.prototype.hasOwnProperty.call(usage, payee.id)) return;
    Object.keys(usage[payee.id].bySub).forEach(function(key) {
      if (!Object.prototype.hasOwnProperty.call(bySub, key)) bySub[key] = [];
      bySub[key].push({ id: payee.id, name: payee.name, count: usage[payee.id].bySub[key] });
    });
  });
  Object.keys(bySub).forEach(function(key) {
    bySub[key] = bySub[key].sort(function(a, b) { return b.count - a.count || byName(a, b); }).map(function(entry) { return entry.id; });
  });
  return { list: list, bySub: bySub };
}

// ── create_payee ──────────────────────────────────────────────────────────────

// The empty form the Payees screen opens for a new payee, and what a new
// payee's checks start from: nothing set, nothing linked.
function blankPayee_() {
  return { name: '', payee_type_key: '', channel: '', area: '', beneficiary_key: '', linked_account_id: '', project_id: '' };
}

// Everything create_payee checks, with nothing written: the refusal, or
// { ok: true, name, changes (the attributes to store), revive (the retired
// payee that comes back, or null), merged (true when the name was merged into
// that payee) }. `context`: { payees (live rows), accounts (live rows),
// beneficiaries (live lookup rows), everyPayee (optional, as resolvePayee_) }.
// Shared with the import of a payees file (import-table-rows.gs).
function newPayeePlan_(body, context) {
  const payees = context.payees;
  const name = textOf_(body.name);
  const key = normalise_(name);
  if (key === '') return { ok: false, error: 'payee_name_required' };
  const long = textTooLong_(name, TEXT_LIMITS.name, 'The name');
  if (long !== null) return long;
  // Everything but the name, checked as an edit of a payee with nothing set.
  const rest = Object.assign({}, body);
  delete rest.name;
  const checked = validatePayee_(rest, blankPayee_(), { payees: payees, accounts: context.accounts, beneficiaries: context.beneficiaries, projects: context.projects });
  if (checked.ok !== true) return checked;

  const live = payees.find(function(payee) { return normalise_(payee.name) === key; });
  const row = live !== undefined ? live : mergedPayeeFor_(key, payees, context.everyPayee);
  const quoted = '\u201c' + name + '\u201d';
  if (row !== undefined && isActive_(row)) {
    const kept = textOf_(row.name);
    const which = { payee: { id: String(row.id), name: kept } };
    if (live !== undefined) return { ok: false, error: 'payee_name_taken', message: quoted + ' matches the existing payee ' + kept + '. Use that one.', data: which };
    return { ok: false, error: 'payee_name_merged', message: quoted + ' was merged into ' + kept + '. Use ' + kept + '.', data: which };
  }
  return { ok: true, name: name, changes: checked.changes, revive: row === undefined ? null : row, merged: row !== undefined && live === undefined };
}

// The row a new payee is stored as, stamped and not yet written.
function newPayeeRow_(plan) {
  return stampCreate_(Object.assign({
    payee_type_key: '', channel: '', area: '', city: '', country: '',
    linked_account_id: '', beneficiary_key: '', is_active: true, merged_into_id: '', notes: '', project_id: '',
  }, plan.changes, { name: plan.name }));
}

// Writes what newPayeePlan_ decided: the retired payee comes back as it was,
// or a new one is added. Answers what create_payee answers with.
function saveNewPayee_(sheet, plan) {
  const quoted = '\u201c' + plan.name + '\u201d';
  if (plan.revive !== null) {
    const row = plan.revive;
    row.is_active = true;
    writeObject_(sheet, stampUpdate_(row));
    console.log('createPayee_: revived=' + row.id);
    const kept = textOf_(row.name);
    return { id: String(row.id), name: kept, created: false, revived: true,
      message: (plan.merged ? quoted + ' was merged into ' + kept + ', which was retired' : kept + ' was retired') + '. '
        + kept + ' is back in the payee list, as it was.' };
  }
  const made = newPayeeRow_(plan);
  appendObject_(sheet, made);
  console.log('createPayee_: created=' + made.id);
  return { id: made.id, name: plan.name, created: true, revived: false, message: 'Added ' + plan.name + '. It is offered when you add a transaction.' };
}

// A payee added on the Payees screen, before any transaction names it: a name
// and, when given, the attributes the edit form saves, under the same checks.
// The name follows the rule a name typed with a transaction follows:
//   - a payee in use has it: refused, and the answer names that payee;
//   - a payee of that name was merged into one in use: refused, and the
//     answer names the payee it became;
//   - a retired payee has it (or is what a merged one became): it comes back
//     as it was, as it does when its name is typed with a transaction. No
//     second payee of that name is made, and its own attributes are kept.
// The same request sent again (its answer was lost) is answered "Already
// saved." with the first answer. The name is never logged.
function createPayee_(body) {
  const request = requestIdOf_(body);
  if (request.ok !== true) return request;
  const recalled = recalledRequest_('create_payee', request.id);
  if (recalled !== null) return recalled;

  const sheet = payeesSheet_();
  const payees = liveRows_(sheetToObjects(sheet));
  const plan = newPayeePlan_(body, { payees: payees, accounts: readAccounts_(), beneficiaries: readLookup_('beneficiaries') });
  if (plan.ok !== true) return plan;
  const data = saveNewPayee_(sheet, plan);
  rememberRequest_('create_payee', request.id, { id: data.id, name: data.name, created: data.created, revived: data.revived });
  return { ok: true, data: data };
}

// ── update_payee, merge_payee, retire_payee ───────────────────────────────────

function findPayee_(rows, id) {
  const wanted = textOf_(id);
  return wanted === '' ? undefined : rows.find(function(row) { return String(row.id) === wanted; });
}

// Name and attributes. Every transaction shows a new name at once, because
// they hold the id. A name that matches another payee is refused: merge.
function updatePayee_(body) {
  const sheet = payeesSheet_();
  const rows = liveRows_(sheetToObjects(sheet));
  const row = findPayee_(rows, body.id);
  if (row === undefined) return { ok: false, error: 'payee_not_found' };
  const stale = checkFresh_(row, body.expected_updated_at);
  if (stale !== null) return stale;
  const checked = validatePayee_(body, row, { payees: rows, accounts: readAccounts_(), beneficiaries: readLookup_('beneficiaries') });
  if (checked.ok !== true) return checked;

  const was = textOf_(row.name);
  writeObject_(sheet, stampUpdate_(Object.assign(row, checked.changes)));
  console.log('updatePayee_: id=' + row.id);
  const name = textOf_(row.name);
  return { ok: true, data: { id: String(row.id), updated_at: row.updated_at, name: name,
    message: 'Saved ' + name + (was === name ? '' : ' (was ' + was + ')') + '. Every transaction shows it.' } };
}

// Points every live row of a tab that names `fromId` at `intoId`, in two
// writes however many rows there are. Returns how many rows moved.
function repointPayee_(sheet, fromId, intoId) {
  const values = sheet.getDataRange().getValues();
  if (values.length <= 1) return 0;
  const headers = values[0];
  const payeeCol = headers.indexOf('payee_id'), updatedCol = headers.indexOf('updated_at'), deletedCol = headers.indexOf('deleted_at');
  if (payeeCol === -1) return 0;
  const payeeCells = [], updatedCells = [];
  let moved = 0;
  values.slice(1).forEach(function(row) {
    const live = deletedCol === -1 || isoText_(row[deletedCol]) === '';
    if (live && textOf_(row[payeeCol]) === fromId) {
      moved++;
      row[payeeCol] = intoId;
      if (updatedCol !== -1) row[updatedCol] = stampUpdate_({ updated_at: row[updatedCol] }).updated_at;
    }
    payeeCells.push([row[payeeCol]]);
    if (updatedCol !== -1) updatedCells.push([row[updatedCol]]);
  });
  if (moved === 0) return 0;
  sheet.getRange(2, payeeCol + 1, payeeCells.length, 1).setValues(payeeCells);
  if (updatedCol !== -1) sheet.getRange(2, updatedCol + 1, updatedCells.length, 1).setValues(updatedCells);
  return moved;
}

function countText_(n, one, many) {
  return n + ' ' + (n === 1 ? one : many);
}

// A into B: every transaction and recurring transaction that names A names B,
// then A is marked deleted with `merged_into_id` = B. B keeps its own
// attributes. All under the router's one script lock. Cannot be undone.
function mergePayee_(body) {
  const fromId = textOf_(body.from_id), intoId = textOf_(body.into_id);
  const sheet = payeesSheet_();
  const rows = liveRows_(sheetToObjects(sheet));
  const from = findPayee_(rows, fromId);
  if (from === undefined) return { ok: false, error: 'payee_not_found' };
  const into = findPayee_(rows, intoId);
  if (fromId === intoId || into === undefined || !isActive_(into)) return { ok: false, error: 'payee_merge_invalid' };
  const stale = checkFresh_(from, body.expected_updated_at);
  if (stale !== null) return stale;

  // Read before anything moves: the merged payee's older history, which only
  // Postgres holds, follows at the next sync.
  const older = payeeOlderUses_(payeeAllTime_(), fromId, payeeReferences_(transactionsSheet_(), fromId));
  const moved = repointPayee_(transactionsSheet_(), fromId, intoId);
  forgetTransactions_();
  // Through existingSheet_, so a merge never makes the tab; it is there once
  // anything recurring has been looked at or saved.
  const recurring = existingSheet_(RECURRING_SHEET);
  const movedRecurring = recurring === null ? 0 : repointPayee_(recurring, fromId, intoId);
  softDelete_(from);
  from.merged_into_id = intoId;
  writeObject_(sheet, from);
  console.log('mergePayee_: from=' + fromId + ' into=' + intoId + ' moved=' + moved + ' recurring=' + movedRecurring);
  return { ok: true, data: { from_id: fromId, into_id: intoId, moved: moved, moved_recurring: movedRecurring, older: older,
    message: 'Merged ' + textOf_(from.name) + ' into ' + textOf_(into.name) + ': ' + countText_(moved, 'transaction', 'transactions') + ' moved'
      + (movedRecurring === 0 ? '' : ', and ' + countText_(movedRecurring, 'recurring transaction', 'recurring transactions')) + '.'
      + (older === 0 ? '' : ' ' + countText_(older, 'older transaction', 'older transactions') + ' no longer in the sheet ' + (older === 1 ? 'follows' : 'follow') + ' at the next sync.') } };
}

// How many transactions and recurring transactions name this payee.
function payeeUses_(id) {
  const recurring = existingSheet_(RECURRING_SHEET);
  return payeeReferences_(transactionsSheet_(), id) + (recurring === null ? 0 : payeeReferences_(recurring, id));
}

// A payee with history leaves the picker and keeps its history. One that was
// never used is removed (marked deleted; no row is ever physically deleted).
function retirePayee_(body) {
  const sheet = payeesSheet_();
  const row = findPayee_(liveRows_(sheetToObjects(sheet)), body.id);
  if (row === undefined) return { ok: false, error: 'payee_not_found' };
  const stale = checkFresh_(row, body.expected_updated_at);
  if (stale !== null) return stale;

  // A payee with history that has left the sheet is retired, not removed.
  const removed = payeeUses_(String(row.id)) === 0 && !payeeHasHistory_(payeeAllTime_(), String(row.id));
  if (removed) softDelete_(row);
  else { row.is_active = false; stampUpdate_(row); }
  writeObject_(sheet, row);
  console.log('retirePayee_: id=' + row.id + ' removed=' + removed);
  const name = textOf_(row.name);
  return { ok: true, data: { id: String(row.id), removed: removed,
    message: removed ? name + ' removed.' : name + ' retired. Its history stays.' } };
}
