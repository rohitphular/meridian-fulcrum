// =============================================================================
// LEDGER — Payees: the tab; a payee added or brought back with a transaction;
// one added on the Payees screen (create_payee); rename, merge and retire; the hint under the payee field (match_payee); what
// get_options needs; and the Payees screen's payload.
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

// The payee in use that a merged-away payee of this name ended up as, or
// undefined. `key` is normalise_ of the name typed; `payees` are the rows in
// use. A merged payee is a deleted row with `merged_into_id`; a chain of
// merges is followed to its end, and the most recent merge wins when two
// merged payees had the same name.
function mergedPayeeFor_(key, payees) {
  const every = sheetToObjects(payeesSheet_());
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
      linked_account_id: '', beneficiary_key: '', is_active: true, merged_into_id: '', notes: '',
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
    return { ok: true, data: { name: name, match: match, is_new: isNew, last: last, hint: hint } };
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
    const people = splitOf_(used, kind, self).map(function(part) { return part.beneficiary_key; });
    const usable = people.length > 0 && !(people.length === 1 && people[0] === self) && people.every(function(key) {
      return beneficiaries.some(function(entry) { return textOf_(entry.beneficiary_key) === key && isActive_(entry); });
    });
    last = {
      subcategory_key: subKey, subcategory_value: subName,
      from_account_id: textOf_(used.from_account_id), to_account_id: textOf_(used.to_account_id),
      area: textOf_(place.area), city: textOf_(place.city), country: textOf_(place.country),
      beneficiaries: usable ? people : [],
      // What the form says when it has filled anything in from this, and the
      // button that takes the filling back.
      fill_text: 'Filled from your last ' + textOf_(row.name) + '.',
      undo_label: 'Undo',
    };
    hint += ' \u00b7 last used for ' + subName;
  }
  if (!active) hint += ' \u00b7 retired; saving brings it back';
  return answer({ id: String(row.id), name: textOf_(row.name), is_active: active }, false, last, hint);
}

// ── get_options ───────────────────────────────────────────────────────────────

// Active payees by name (`list`), and for each subcategory the ones used with
// it, most used first (`bySub`): the form lists those first.
function payeeOptions_() {
  const byName = function(a, b) { return a.name.toLowerCase().localeCompare(b.name.toLowerCase()); };
  const list = readPayees_().filter(isActive_).map(function(row) { return { id: String(row.id), name: textOf_(row.name) }; }).sort(byName);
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
  return { name: '', payee_type_key: '', channel: '', area: '', beneficiary_key: '', linked_account_id: '' };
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
  const name = textOf_(body.name);
  const key = normalise_(name);
  if (key === '') return { ok: false, error: 'payee_name_required' };
  const long = textTooLong_(name, TEXT_LIMITS.name, 'The name');
  if (long !== null) return long;
  // Everything but the name, checked as an edit of a payee with nothing set.
  const rest = Object.assign({}, body);
  delete rest.name;
  const checked = validatePayee_(rest, blankPayee_(), { payees: payees, accounts: readAccounts_(), beneficiaries: readLookup_('beneficiaries') });
  if (checked.ok !== true) return checked;

  const live = payees.find(function(payee) { return normalise_(payee.name) === key; });
  const row = live !== undefined ? live : mergedPayeeFor_(key, payees);
  const quoted = '\u201c' + name + '\u201d';
  if (row !== undefined && isActive_(row)) {
    const kept = textOf_(row.name);
    const which = { payee: { id: String(row.id), name: kept } };
    if (live !== undefined) return { ok: false, error: 'payee_name_taken', message: quoted + ' matches the existing payee ' + kept + '. Use that one.', data: which };
    return { ok: false, error: 'payee_name_merged', message: quoted + ' was merged into ' + kept + '. Use ' + kept + '.', data: which };
  }

  let data;
  if (row !== undefined) {
    row.is_active = true;
    writeObject_(sheet, stampUpdate_(row));
    console.log('createPayee_: revived=' + row.id);
    const kept = textOf_(row.name);
    data = { id: String(row.id), name: kept, created: false, revived: true,
      message: (live !== undefined ? kept + ' was retired' : quoted + ' was merged into ' + kept + ', which was retired') + '. '
        + kept + ' is back in the payee list, as it was.' };
  } else {
    const made = stampCreate_(Object.assign({
      payee_type_key: '', channel: '', area: '', city: '', country: '',
      linked_account_id: '', beneficiary_key: '', is_active: true, merged_into_id: '', notes: '',
    }, checked.changes, { name: name }));
    appendObject_(sheet, made);
    console.log('createPayee_: created=' + made.id);
    data = { id: made.id, name: name, created: true, revived: false, message: 'Added ' + name + '. It is offered when you add a transaction.' };
  }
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

// ── All-time figures ──────────────────────────────────────────────────────────

// Each payee's figures over the whole history, from the payee-totals report:
//   { inUse, current, exact, byId, generated_at, payload }
//   byId[id] — { used, spent, received, first_on, last_on } as the report had
//              them when it was made, and `before`: { used, spent, received }
//              over the transactions dated before the report's cut-off.
// The report names every payee that was ever used, over as many rows as that
// takes. A payee that has since been merged away counts as the payee it was
// merged into, so the history follows the merge at once.
//   inUse   — older months have left the sheet and the whole report was read;
//             until then the sheet's own totals are the all-time ones.
//   current — the report was made at the sheet's own cut-off, so `before` is
//             exactly what the sheet no longer holds: all time is `before`
//             plus what the sheet holds now.
//   exact   — current, and in the display currency, so amounts can be added.
function payeeAllTime_() {
  const none = { inUse: false, current: false, exact: false, byId: {}, generated_at: '', payload: null };
  const cutoff = currentCutoff_();
  const report = cutoff === '' ? null : reportPages_(REPORT_PAYEES);
  if (report === null) return none;
  const columns = Array.isArray(report.payload.columns) ? report.payload.columns : [];
  const at = function(name) { return columns.indexOf(name); };
  const amount = function(values, name) { const found = at(name) === -1 ? null : reportAmount_(values[at(name)]); return found === null ? 0 : found; };
  // Each payee id as the id it ends up as after merges.
  const mergedInto = {};
  sheetToObjects(payeesSheet_()).forEach(function(row) { if (textOf_(row.merged_into_id) !== '') mergedInto[String(row.id)] = textOf_(row.merged_into_id); });
  const kept = function(id) {
    const seen = {};
    let current = id;
    while (Object.prototype.hasOwnProperty.call(mergedInto, current) && seen[current] !== true) { seen[current] = true; current = mergedInto[current]; }
    return current;
  };
  const byId = {};
  report.rows.forEach(function(values) {
    if (!Array.isArray(values)) return;
    const id = textOf_(values[at('id')]), used = Number(values[at('used')]);
    const spent = reportAmount_(values[at('spent')]), received = reportAmount_(values[at('received')]);
    if (id === '' || !(used > 0) || spent === null || received === null) return;
    const usedBefore = at('used_before') === -1 ? 0 : Number(values[at('used_before')]);
    const entry = { used: used, spent: spent, received: received, first_on: dayText_(values[at('first_on')]), last_on: dayText_(values[at('last_on')]),
      before: { used: usedBefore > 0 ? usedBefore : 0, spent: amount(values, 'spent_before'), received: amount(values, 'received_before') } };
    const target = kept(id);
    if (!Object.prototype.hasOwnProperty.call(byId, target)) { byId[target] = entry; return; }
    const sum = byId[target];
    sum.used += entry.used; sum.spent = roundMoney_(sum.spent + entry.spent); sum.received = roundMoney_(sum.received + entry.received);
    if (entry.first_on !== '' && (sum.first_on === '' || entry.first_on < sum.first_on)) sum.first_on = entry.first_on;
    if (entry.last_on > sum.last_on) sum.last_on = entry.last_on;
    sum.before.used += entry.before.used;
    sum.before.spent = roundMoney_(sum.before.spent + entry.before.spent);
    sum.before.received = roundMoney_(sum.before.received + entry.before.received);
  });
  const current = at('used_before') !== -1 && textOf_(report.payload.cutoff) === cutoff;
  const exact = current && !reportCurrency_(report.payload, settingValue_('display_currency')).mismatch;
  return { inUse: true, current: current, exact: exact, byId: byId, generated_at: report.generated_at, payload: report.payload };
}

// How many of a payee's transactions are no longer in the sheet. `inSheet` is
// how many the sheet holds now. Exactly the report's count before the cut-off
// when the report is current; else what the report counted beyond the sheet.
function payeeOlderUses_(allTime, id, inSheet) {
  const entry = Object.prototype.hasOwnProperty.call(allTime.byId, id) ? allTime.byId[id] : null;
  if (entry === null) return 0;
  return allTime.current ? entry.before.used : Math.max(0, entry.used - inSheet);
}

// Whether a payee has history the sheet no longer holds, as far as can be
// known. Before any cut-off the sheet holds everything. With a cut-off and no
// report made at it, nothing can be shown either way, so the answer is yes:
// a payee is then retired, never removed.
function payeeHasHistory_(allTime, id) {
  if (currentCutoff_() === '') return false;
  if (!allTime.current) return true;
  return payeeOlderUses_(allTime, id, 0) > 0;
}

// ── view_payees ───────────────────────────────────────────────────────────────

// One summary card: spending added up by a label, largest first. Nothing is
// dropped: a payee with the attribute empty counts under "Not set", and rows
// past `limit` are added up in one last row.
function payeeCard_(key, title, groups, total, money, display, limit) {
  let rows = Object.keys(groups).filter(function(label) { return groups[label] > 0; })
    .map(function(label) { return { label: label, amount: groups[label], unset: label === PAYEE_NOT_SET }; })
    .sort(function(a, b) { return b.amount - a.amount || a.label.localeCompare(b.label); });
  if (limit !== undefined && rows.length > limit) {
    // "Not set" is always named, never folded into the rest.
    const kept = rows.filter(function(row, i) { return i < limit || row.unset; });
    const rest = rows.filter(function(row) { return kept.indexOf(row) === -1; });
    const other = rest.reduce(function(sum, row) { return sum + row.amount; }, 0);
    rows = kept.concat(rest.length === 0 ? [] : [{ label: PAYEE_OTHER_PLACES, amount: other, unset: false }]);
  }
  return {
    key: key, title: title, empty_text: 'No spending with a payee yet.',
    rows: rows.map(function(row) {
      return { label: row.label, unset: row.unset, amount: amountText_(row.amount), amount_text: money(row.amount, display, 0),
        share_text: total > 0 ? Math.round(row.amount / total * 100) + '%' : '' };
    }),
  };
}

// The Payees screen: three summaries of spending (by type, by place, online
// and in person) over every payee, and the list, most spent first. `q` narrows
// the list by name (normalised, so punctuation and capitals do not matter);
// `unset_only` keeps payees with no type. A payee's own total covers every
// transaction in the sheet, each converted at the rate on its own date; the
// summaries, and the line under a total, cover all time once a report says
// what has left the sheet.
// Not cached: the totals depend on the rates and the display currency.
function viewPayees_(params) {
  const display = settingValue_('display_currency');
  const money = moneyFormatter_();
  const categories = categoryIndex_();
  const accountOf = {};
  readAccounts_().forEach(function(row) { accountOf[String(row.id)] = row; });
  const types = payeeTypes_(), channels = payeeChannels_();
  const payees = readPayees_();
  // The people a payee can be: the ones in use, and a retired one a payee still names.
  const linked = {};
  payees.forEach(function(row) { linked[textOf_(row.beneficiary_key)] = true; });
  const beneficiaryName = {};
  const beneficiaries = [{ value: '', label: PAYEE_NOT_SET }];
  // What a new payee can be given: only what is in use now.
  const newBeneficiaries = [{ value: '', label: PAYEE_NOT_SET }], newDebts = [{ value: '', label: PAYEE_NOT_SET }];
  bySortOrder_(readLookup_('beneficiaries')).forEach(function(row) {
    const key = textOf_(row.beneficiary_key);
    beneficiaryName[key] = textOf_(row.beneficiary_value);
    if (isActive_(row)) { beneficiaries.push({ value: key, label: beneficiaryName[key] }); newBeneficiaries.push({ value: key, label: beneficiaryName[key] }); }
    else if (linked[key] === true) beneficiaries.push({ value: key, label: beneficiaryName[key] + ' (retired)' });
  });
  // The debts a payee's interest and fees can belong to: the open ones, and a
  // closed one a payee still names.
  const linkedDebt = {};
  payees.forEach(function(row) { linkedDebt[textOf_(row.linked_account_id)] = true; });
  const debts = [{ value: '', label: PAYEE_NOT_SET }];
  Object.keys(accountOf).map(function(id) { return accountOf[id]; }).filter(function(account) {
    return accountTypeKey_(account) === LIABILITY_TYPE && (isActive_(account) || linkedDebt[String(account.id)] === true);
  }).sort(function(a, b) {
    return textOf_(a.name).toLowerCase().localeCompare(textOf_(b.name).toLowerCase());
  }).forEach(function(account) {
    debts.push({ value: String(account.id), label: textOf_(account.name) + (isActive_(account) ? '' : ' (closed)') });
    if (isActive_(account)) newDebts.push({ value: String(account.id), label: textOf_(account.name) });
  });

  const noRate = {};
  // Each row is rounded to the penny before it is added, as on Home.
  const inDisplay = function(amount, account, day) {
    if (account === undefined) return null;
    const currency = textOf_(account.currency_code);
    try { return roundMoney_(convert_(amount, currency, display, day)); }
    catch (error) { if (error.message !== 'no_rate') throw error; noRate[currency] = true; return null; }
  };

  const stats = {};
  liveRows_(readTransactions_()).forEach(function(row) {
    const id = textOf_(row.payee_id);
    if (id === '') return;
    if (!Object.prototype.hasOwnProperty.call(stats, id)) stats[id] = { used: 0, spent: 0, received: 0, lastDay: '', firstDay: '' };
    const entry = stats[id];
    const key = textOf_(row.subcategory_key);
    const kind = Object.prototype.hasOwnProperty.call(categories, key) ? textOf_(categories[key].kind_key) : '';
    const day = wallTimeText_(row.occurred_at).slice(0, 10);
    entry.used++;
    if (day > entry.lastDay) entry.lastDay = day;
    if (day !== '' && (entry.firstDay === '' || day < entry.firstDay)) entry.firstDay = day;
    if (kind === SPENDING_KIND) {
      const amount = inDisplay(Number(row.from_amount) || 0, accountOf[String(row.from_account_id)], day);
      if (amount !== null) entry.spent += amount;
    }
    if (kind === INCOME_KIND) {
      const amount = inDisplay(Number(row.to_amount) || 0, accountOf[String(row.to_account_id)], day);
      if (amount !== null) entry.received += amount;
    }
  });
  // How many recurring transactions name each payee: one that is expected
  // again is in use, even before its first transaction.
  const recurringUses = {};
  readRecurring_().forEach(function(row) {
    const id = textOf_(row.payee_id);
    if (id !== '') recurringUses[id] = (recurringUses[id] || 0) + 1;
  });
  // All-time figures beside the sheet's own, once the sheet is a window.
  const allTime = payeeAllTime_();
  const reportAge = reportAge_(allTime.generated_at, todayText_());
  const reportCurrency = allTime.inUse ? reportCurrency_(allTime.payload, display) : { code: display, mismatch: false, text: '' };
  const cutoff = currentCutoff_();
  const statOf = function(row) {
    const id = String(row.id);
    return Object.prototype.hasOwnProperty.call(stats, id) ? stats[id] : { used: 0, spent: 0, received: 0, lastDay: '', firstDay: '' };
  };
  // A payee over the whole history, or null when there is nothing beyond the
  // sheet to say. With a report made at the sheet's own cut-off and in the
  // display currency: what the report has before the cut-off plus what the
  // sheet holds now, so a transaction added today counts at once. Otherwise
  // the report's own line, as of the day it was made.
  const allOf = function(row, stat) {
    const id = String(row.id);
    const entry = Object.prototype.hasOwnProperty.call(allTime.byId, id) ? allTime.byId[id] : null;
    if (!allTime.exact) return entry;
    const before = entry === null ? { used: 0, spent: 0, received: 0 } : entry.before;
    if (before.used + stat.used === 0) return null;
    // The first day is the report's when anything is before the cut-off. The
    // last day is the sheet's; with nothing in the sheet, the report's when
    // that is before the cut-off.
    const first = before.used > 0 ? entry.first_on : stat.firstDay;
    const last = stat.used > 0 ? stat.lastDay : entry !== null && entry.last_on < cutoff ? entry.last_on : '';
    return { used: before.used + stat.used, spent: roundMoney_(before.spent + stat.spent), received: roundMoney_(before.received + stat.received), first_on: first, last_on: last };
  };

  // The summaries are of every payee, whatever the list is narrowed to. They
  // cover all time once the sheet is a window and a report has been read.
  const byType = {}, byPlace = {}, byChannel = {};
  let total = 0;
  const addTo = function(groups, label, amount) { groups[label] = (groups[label] || 0) + amount; };
  const cardCode = allTime.inUse ? reportCurrency.code : display;
  payees.forEach(function(row) {
    const all = allTime.inUse ? allOf(row, statOf(row)) : null;
    const spent = allTime.inUse ? (all === null ? 0 : all.spent) : statOf(row).spent;
    total += spent;
    addTo(byType, textOf_(row.payee_type_key) === '' ? PAYEE_NOT_SET : labelOf_(types, textOf_(row.payee_type_key)), spent);
    addTo(byPlace, textOf_(row.area) === '' ? PAYEE_NOT_SET : textOf_(row.area), spent);
    addTo(byChannel, textOf_(row.channel) === '' ? PAYEE_NOT_SET : labelOf_(channels, textOf_(row.channel)), spent);
  });

  const search = textOf_(params.q);
  const needle = normalise_(search);
  const unsetOnly = textOf_(params.unset_only) === 'true';
  const filtered = needle !== '' || unsetOnly;
  const unsetCount = payees.filter(function(row) { return textOf_(row.payee_type_key) === ''; }).length;
  const targets = payees.filter(isActive_).map(function(row) { return { id: String(row.id), name: textOf_(row.name) }; })
    .sort(function(a, b) { return a.name.toLowerCase().localeCompare(b.name.toLowerCase()); });

  const rows = payees.filter(function(row) {
    if (unsetOnly && textOf_(row.payee_type_key) !== '') return false;
    return needle === '' || normalise_(row.name).indexOf(needle) !== -1;
  }).map(function(row) { return { row: row, stat: statOf(row) }; }).sort(function(a, b) {
    return b.stat.spent - a.stat.spent || b.stat.received - a.stat.received
      || textOf_(a.row.name).toLowerCase().localeCompare(textOf_(b.row.name).toLowerCase());
  }).map(function(entry) {
    const row = entry.row, stat = entry.stat;
    const name = textOf_(row.name);
    const active = isActive_(row);
    const typeKey = textOf_(row.payee_type_key), channel = textOf_(row.channel), area = textOf_(row.area);
    const person = textOf_(row.beneficiary_key);
    const spent = roundMoney_(stat.spent), received = roundMoney_(stat.received);
    const account = textOf_(row.linked_account_id) === '' ? undefined : accountOf[textOf_(row.linked_account_id)];
    const uses = countText_(stat.used, 'transaction', 'transactions');
    const expected = recurringUses[String(row.id)] || 0;
    const all = allOf(row, stat);
    const older = payeeOlderUses_(allTime, String(row.id), stat.used);
    const unused = stat.used === 0 && expected === 0 && all === null && !payeeHasHistory_(allTime, String(row.id));
    const everUsed = countText_(stat.used + older, 'transaction', 'transactions');
    // Said only when the whole history differs from what the sheet holds.
    const more = all !== null && (reportCurrency.mismatch || all.used !== stat.used || all.spent !== spent || all.received !== received);
    const actions = [{ key: 'edit', label: 'Edit', icon: 'pencil' }];
    if (targets.some(function(target) { return target.id !== String(row.id); })) actions.push({ key: 'merge', label: 'Merge into\u2026', icon: 'merge' });
    if (unused) actions.push({ key: 'retire', label: 'Remove', icon: 'trash' });
    else if (active) actions.push({ key: 'retire', label: 'Retire', icon: 'stop' });
    return {
      id:          String(row.id),
      updated_at:  isoText_(row.updated_at),
      name:        name,
      icon:        typeKey === '' ? PAYEE_ICON : types.find(function(type) { return type.value === typeKey; }).icon,
      is_active:   active,
      flags:       active ? [] : [{ label: 'Retired', tone: '' }],
      // Type, channel, place, times used, last used: the muted line.
      line:        [typeKey === '' ? 'No type' : labelOf_(types, typeKey), channel === '' ? '' : labelOf_(channels, channel), area,
        stat.used === 0 ? (all === null ? 'not used' : 'nothing in the sheet') : 'used ' + (stat.used === 1 ? 'once' : stat.used + ' times'),
        stat.lastDay === '' ? '' : 'last ' + shortDay_(stat.lastDay),
        !more ? '' : 'all time: used ' + (all.used === 1 ? 'once' : all.used + ' times') + (all.first_on === '' ? '' : ', first ' + shortDay_(all.first_on)),
        expected === 0 ? '' : 'on ' + countText_(expected, 'recurring transaction', 'recurring transactions'),
        account === undefined ? '' : 'debt: ' + textOf_(account.name),
        // Paid directly to a beneficiary: the payee is one of the people you spend on.
        person === '' ? '' : 'paid directly to ' + (Object.prototype.hasOwnProperty.call(beneficiaryName, person) ? beneficiaryName[person] : person),
      ].filter(function(part) { return part !== ''; }).join(' \u00b7 '),
      used:        stat.used,
      spent:       amountText_(spent),
      received:    amountText_(received),
      // Spent is the figure; what was received sits under it, or stands alone.
      amount_text: spent > 0 ? money(spent, display) : received > 0 ? '+' + money(received, display) : '',
      small_text:  spent > 0 && received > 0 ? '+' + money(received, display) + ' received' : spent > 0 ? '' : received > 0 ? 'received' : '',
      tone:        spent > 0 || received === 0 ? '' : 'pos',
      // The same payee over the whole history, from the report; null when the
      // report has no line for it. `amount_text` is spent, or what was
      // received when nothing was spent, in the report's currency; '' when
      // it would only repeat the sheet's own total.
      all_time:    all === null ? null : {
        used:        all.used,
        spent:       amountText_(all.spent),
        received:    amountText_(all.received),
        first_on:    all.first_on,
        last_on:     all.last_on,
        amount_text: !more ? '' : 'all time ' + (all.spent > 0 || all.received === 0 ? money(all.spent, reportCurrency.code) : '+' + money(all.received, reportCurrency.code)),
      },
      form:        { name: name, payee_type_key: typeKey, channel: channel, area: area, beneficiary_key: person, linked_account_id: account === undefined ? '' : String(account.id) },
      actions:     actions,
      // Every transaction that names the payee, the ones Postgres alone holds included.
      merge:       { label: 'Merge ' + everUsed, note: older === 0
        ? uses + ' will move to the payee you choose, and ' + name + ' is removed. This cannot be undone.'
        : everUsed + ' will move to the payee you choose: ' + stat.used + ' in the sheet now, and ' + older + ' no longer in the sheet at the next sync. '
          + name + ' is removed. This cannot be undone.' },
      retire:      unused
        ? { ask: 'Remove ' + name + '? It was never used.', yes: 'Yes, remove' }
        : { ask: 'Retire ' + name + '? It stops being suggested when you add a transaction; its history stays.', yes: 'Yes, retire' },
    };
  });

  const missing = Object.keys(noRate);
  return {
    ok: true,
    data: {
      display_currency: display,
      count:       payees.length,
      summary:     payees.length === 0 ? '' : countText_(payees.length, 'payee', 'payees') + '. '
        + (cutoff === '' ? 'Totals cover everything recorded.'
          : allTime.inUse ? 'Totals cover the months in the sheet; all-time totals come from the report generated ' + reportAge.generated_day_text + '.'
          : 'Totals cover the months in the sheet.'),
      // What to know about the all-time figures: where they are when there are
      // none yet, that the report is old, or that it is in another currency.
      report: {
        exists: allTime.inUse,
        old:    allTime.inUse && reportAge.old,
        note:   payees.length === 0 ? ''
          : allTime.inUse ? [reportAge.old_text, reportCurrency.text].filter(function(part) { return part !== ''; }).join(' ')
          : cutoff !== '' ? 'All-time totals appear after the next sync.'
          : readReports_().count === 0 ? 'All-time figures appear after the first sync.' : '',
      },
      note:        missing.length === 0 ? '' : 'There is no exchange rate for ' + missing.join(', ') + ' on some dates, so those amounts are left out of the totals.',
      // What the three summaries cover, once the sheet is a window.
      cards_note:  payees.length === 0 || cutoff === '' ? ''
        : !allTime.inUse ? 'The three summaries cover the months in the sheet.'
        : allTime.exact ? 'The three summaries cover all time.'
        : 'The three summaries cover all time up to the report generated ' + reportAge.generated_day_text + '.',
      cards: [
        payeeCard_('type', 'Spending by payee type', byType, total, money, cardCode),
        payeeCard_('place', 'Spending by place', byPlace, total, money, cardCode, PAYEE_PLACES_SHOWN),
        payeeCard_('channel', 'Online and in person', byChannel, total, money, cardCode),
      ],
      filtered:     filtered,
      filter:       { q: search, unset_only: unsetOnly },
      search_label: 'Search payees',
      limits:       textLimits_(),
      unset:        { label: 'No type set (' + unsetCount + ')', count: unsetCount },
      empty_text:   filtered ? 'No payee matches.' : 'No payees yet. Add one here, or type a name in the Payee field when you add a transaction.',
      // Adding a payee here (create_payee): the button, and the form it opens.
      // The form is the edit form, empty; its lists of people and debts hold
      // only what is in use now.
      add: {
        label:         'New payee',
        title:         'New payee',
        hint:          'Only the name is needed. The rest can be set now or later.',
        save_label:    'Add payee',
        cancel_label:  'Cancel',
        form:          blankPayee_(),
        beneficiaries: newBeneficiaries,
        debts:         newDebts,
      },
      // The edit form's lists, each starting with "Not set".
      types:        [{ value: '', label: PAYEE_NOT_SET }].concat(types.map(function(type) { return { value: type.value, label: type.label }; })),
      channels:     [{ value: '', label: PAYEE_NOT_SET }].concat(channels),
      beneficiaries: beneficiaries,
      beneficiary_label: 'Paid directly to',
      beneficiary_hint:  'Set when this payee is one of the people you spend on.',
      debts:        debts,
      debt_label:   'Interest and fees belong to',
      debt_hint:    'Set on a lender whose interest or fees leave your bank. Debts then counts them against that debt.',
      area_placeholder: 'No single place',
      merge_targets: targets,
      rows:         rows,
    },
  };
}
