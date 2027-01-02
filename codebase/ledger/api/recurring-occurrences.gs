// =============================================================================
// LEDGER — Recurring transactions: one expected occurrence. When a recurring
// transaction falls in a month, what has become of each occurrence (confirmed,
// recorded without Confirm, skipped, still open), what a month still expects
// (expectedDays_), and the changes to one occurrence: skip and expect again,
// "Unlink" and its way back. Expected items are worked out, never
// stored. The tab and create, update and stop are in recurring-core.gs; tying
// a transaction to an occurrence (link_recurring) is in transactions-core.gs.
// =============================================================================

// How long the toast offers Undo after a skip and after "Unlink".
const UNDO_SECONDS = 10;

// ── Occurrences ───────────────────────────────────────────────────────────────

function twoDigits_(n) {
  return (n < 10 ? '0' : '') + n;
}

// The month after 'yyyy-MM'.
function nextMonth_(month) {
  const year = Number(month.slice(0, 4)), number = Number(month.slice(5, 7));
  return number === 12 ? (year + 1) + '-01' : year + '-' + twoDigits_(number + 1);
}

// The days (yyyy-MM-dd) a recurring transaction falls on in `month`
// ('yyyy-MM'), by its frequency, and never outside start_on … end_on.
//   monthly   — day_of_month; a shorter month uses its last day
//   weekly    — every day_of_week (1 = Monday … 7 = Sunday)
//   quarterly — day_of_month in month_of_year and every third month from it
//   yearly    — day_of_month in month_of_year
function occurrencesIn_(recurring, month) {
  const year = Number(month.slice(0, 4)), monthNumber = Number(month.slice(5, 7));
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const frequency = textOf_(recurring.frequency);
  const dayOfMonth = Number(recurring.day_of_month), dayOfWeek = Number(recurring.day_of_week), monthOfYear = Number(recurring.month_of_year);
  const days = [];
  if (frequency === RECURRING_WEEKLY) {
    for (let day = 1; day <= lastDay; day++) {
      const weekday = new Date(Date.UTC(year, monthNumber - 1, day)).getUTCDay();   // 0 = Sunday
      if ((weekday === 0 ? 7 : weekday) === dayOfWeek) days.push(day);
    }
  } else if (dayOfMonth >= 1 && dayOfMonth <= 31) {
    const inMonth = frequency === RECURRING_MONTHLY
      || (frequency === RECURRING_YEARLY && monthNumber === monthOfYear)
      || (frequency === RECURRING_QUARTERLY && monthOfYear >= 1 && monthOfYear <= 12 && (monthNumber - monthOfYear + 12) % 3 === 0);
    if (inMonth) days.push(Math.min(dayOfMonth, lastDay));
  }
  const start = dayText_(recurring.start_on), end = dayText_(recurring.end_on);
  return days.map(function(day) { return month + '-' + twoDigits_(day); })
    .filter(function(day) { return start !== '' && day >= start && (end === '' || day <= end); });
}

// The period an occurrence may be confirmed in, as { from, to } days: its
// week (Monday to Sunday) for a weekly one, its month for every other.
function occurrencePeriod_(recurring, date) {
  if (textOf_(recurring.frequency) === RECURRING_WEEKLY) {
    const at = Date.parse(date + 'T00:00:00Z');
    const weekday = new Date(at).getUTCDay();
    const monday = at - ((weekday === 0 ? 7 : weekday) - 1) * 86400000;
    return { from: new Date(monday).toISOString().slice(0, 10), to: new Date(monday + 6 * 86400000).toISOString().slice(0, 10) };
  }
  return { from: date.slice(0, 7) + '-01', to: date.slice(0, 7) + '-31' };
}

// The transaction that confirms the occurrence on `date`: one that is not
// deleted, carries this recurring_id and happened in the same period. The
// earliest when there are several; null when there is none.
function matchOccurrence_(recurring, date) {
  const id = String(recurring.id);
  const period = occurrencePeriod_(recurring, date);
  const subcategory = textOf_(recurring.subcategory_key);
  let found = null, foundAt = '';
  liveRows_(readTransactions_()).forEach(function(row) {
    // Only a transaction still in the item's own subcategory confirms it.
    if (textOf_(row.recurring_id) !== id || textOf_(row.subcategory_key) !== subcategory) return;
    const at = wallTimeText_(row.occurred_at);
    const day = at.slice(0, 10);
    if (day < period.from || day > period.to) return;
    if (found === null || at < foundAt) { found = row; foundAt = at; }
  });
  return found;
}

// How many transactions that are not deleted carry this recurring_id.
function recurringUses_(id) {
  const wanted = String(id);
  return liveRows_(readTransactions_()).filter(function(row) { return textOf_(row.recurring_id) === wanted; }).length;
}

// ── Skipped, and recorded without Confirm ─────────────────────────────────────

function recurringSkipsSheet_() {
  return getOrCreateSheet(RECURRING_SKIPS_SHEET, RECURRING_SKIP_COLUMNS, { keyColumns: RECURRING_SKIP_COLUMNS });
}

function recurringExclusionsSheet_() {
  return getOrCreateSheet(RECURRING_EXCLUSIONS_SHEET, RECURRING_EXCLUSION_COLUMNS, { keyColumns: RECURRING_EXCLUSION_COLUMNS });
}

// The live rows of one of the two tabs by the recurring transaction they are
// of: { id: [row] }. Asking never makes the tab.
function recurringDetails_(name, open) {
  return accountMemo_(name, function() {
    const index = {};
    if (existingSheet_(name) === null) return index;
    liveRows_(sheetToObjects(open())).forEach(function(row) {
      const id = textOf_(row.recurring_id);
      if (!Object.prototype.hasOwnProperty.call(index, id)) index[id] = [];
      index[id].push(row);
    });
    return index;
  });
}

function recurringSkips_(row) {
  const index = recurringDetails_(RECURRING_SKIPS_SHEET, recurringSkipsSheet_);
  return Object.prototype.hasOwnProperty.call(index, String(row.id)) ? index[String(row.id)] : [];
}

function recurringExclusions_(row) {
  const index = recurringDetails_(RECURRING_EXCLUSIONS_SHEET, recurringExclusionsSheet_);
  return Object.prototype.hasOwnProperty.call(index, String(row.id)) ? index[String(row.id)] : [];
}

// Before and after a change to either: nothing read earlier is trusted.
function forgetRecurringDetails_() {
  delete ACCOUNT_MEMO_[RECURRING_SKIPS_SHEET];
  delete ACCOUNT_MEMO_[RECURRING_EXCLUSIONS_SHEET];
}

// The days a recurring transaction was skipped on, oldest first.
function skippedDays_(row) {
  return recurringSkips_(row).map(function(skip) { return dayText_(skip.skipped_on); }).filter(function(day) { return day !== ''; }).sort();
}

function isSkipped_(row, date) {
  return skippedDays_(row).indexOf(date) !== -1;
}

// The transactions the user said are not this one ("Unlink"), as
// { id: true }. A lower-case id each, however the cell was typed.
function notMatched_(row) {
  const ids = {};
  recurringExclusions_(row).forEach(function(one) { ids[textOf_(one.transaction_id).toLowerCase()] = true; });
  return ids;
}

// The one rule for what a month still expects of a recurring transaction
// (0.43): the days it falls on in `month` (occurrencesIn_), without the days
// it was skipped on. Recurring's figures, Budget's plan (monthPlan_), what
// needs attention, Debts' payments left and a goal's projected month all
// count from here, so a skip is left out of every one of them alike.
// `confirmed(date)` (optional) says a transaction confirms that day all the
// same: the money moved, so the day counts although it was skipped.
function expectedDays_(recurring, month, confirmed) {
  const skipped = skippedDays_(recurring);
  return occurrencesIn_(recurring, month).filter(function(date) {
    return skipped.indexOf(date) === -1 || (typeof confirmed === 'function' && confirmed(date) === true);
  });
}

// Whether `date` is a day this recurring transaction falls on.
function isOccurrence_(row, date) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && occurrencesIn_(row, date.slice(0, 7)).indexOf(date) !== -1;
}

// What has become of every expected occurrence, worked out once from the
// transactions in the sheet. Nothing is stored. `of(row, date)` answers
// { state, transaction, possible } for the occurrence of `row` on `date`:
//   confirmed  a transaction carries its recurring_id, in its subcategory, in
//              the same month (the same week for a weekly one): saved from
//              Confirm, or tied to it by link_recurring. `transaction` is it.
//   recorded   no transaction carries its id, but one that carries none is in
//              its subcategory, on the same account(s), for exactly the
//              expected amount, and dated within RECURRING_MATCH_DAYS of the
//              day it was due: typed in or imported without Confirm.
//              `transaction` is it. Confirming it again would record it twice.
//   skipped    the user said it will not happen (skip_recurring)
//   open       none of those: still expected. `possible` is then null, or a
//              transaction that may be it and is not sure to be: one that
//              carries no id, in its subcategory, on the same account(s), in
//              the same month (week), whatever its amount and day. Confirm
//              warns about it and offers to tie it (link_recurring).
// One transaction stands for at most one occurrence, and is offered as
// `possible` to at most one: occurrences take theirs in date order, each the
// transaction nearest its day. One that is switched off expects nothing, so
// it is only ever confirmed or open. `recordedFor(id)` says whether any
// occurrence of that recurring transaction is recorded.
function occurrenceBook_(recurring) {
  const tied = {}, loose = [];
  let first = '', last = '';
  liveRows_(readTransactions_()).forEach(function(row) {
    const at = wallTimeText_(row.occurred_at), day = at.slice(0, 10);
    if (day === '') return;
    const id = textOf_(row.recurring_id), key = textOf_(row.subcategory_key);
    if (id !== '') {
      if (!Object.prototype.hasOwnProperty.call(tied, id)) tied[id] = [];
      tied[id].push({ row: row, at: at, day: day, key: key });
      return;
    }
    if (first === '' || day < first) first = day;
    if (last === '' || day > last) last = day;
    loose.push({ row: row, at: at, day: day, key: key, from: textOf_(row.from_account_id), to: textOf_(row.to_account_id), used: false });
  });

  const confirmedBy = function(row, date) {
    const id = String(row.id);
    if (!Object.prototype.hasOwnProperty.call(tied, id)) return null;
    const period = occurrencePeriod_(row, date), key = textOf_(row.subcategory_key);
    let found = null;
    tied[id].forEach(function(entry) {
      if (entry.key !== key || entry.day < period.from || entry.day > period.to) return;
      if (found === null || entry.at < found.at) found = entry;
    });
    return found === null ? null : found.row;
  };

  // Every occurrence that is still to be accounted for, over the months the
  // loose transactions span and one either side.
  const open = [];
  if (loose.length > 0) {
    const months = [];
    for (let month = previousMonth_(first.slice(0, 7)); month <= nextMonth_(last.slice(0, 7)); month = nextMonth_(month)) months.push(month);
    recurring.forEach(function(row) {
      if (!isActive_(row)) return;
      const skipped = skippedDays_(row);
      const from = textOf_(row.from_account_id), to = textOf_(row.to_account_id);
      const notThese = notMatched_(row);
      months.forEach(function(month) {
        occurrencesIn_(row, month).forEach(function(date) {
          if (skipped.indexOf(date) !== -1 || confirmedBy(row, date) !== null) return;
          open.push({ row: row, date: date, id: String(row.id), key: textOf_(row.subcategory_key), from: from, to: to, amount: roundMoney_(Number(row.amount) || 0), notThese: notThese });
        });
      });
    });
    open.sort(function(a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0; });
  }
  // The loose transaction nearest the occurrence's day that `fits`; the
  // earlier one, then the lower id, when two are as near.
  const nearest = function(occurrence, fits) {
    let found = null, foundAway = 0;
    loose.forEach(function(entry) {
      if (entry.used || entry.key !== occurrence.key || entry.from !== occurrence.from || entry.to !== occurrence.to || !fits(entry)) return;
      const away = Math.abs(daysBetween_(occurrence.date, entry.day));
      if (found === null || away < foundAway || (away === foundAway && (entry.at < found.at || (entry.at === found.at && String(entry.row.id) < String(found.row.id))))) { found = entry; foundAway = away; }
    });
    return found;
  };
  const recorded = {}, possible = {}, recordedIds = {}, recordedRows = {};
  open.forEach(function(occurrence) {
    const found = nearest(occurrence, function(entry) {
      // "Unlink" (unlink_recurring): that transaction never stands for
      // this recurring transaction by matching alone. It may still be offered
      // as `possible` below, so Confirm's "It is this one" is the way back.
      if (occurrence.notThese[String(entry.row.id).toLowerCase()] === true) return false;
      const amount = roundMoney_(Number(occurrence.from !== '' ? entry.row.from_amount : entry.row.to_amount) || 0);
      return amount === occurrence.amount && Math.abs(daysBetween_(occurrence.date, entry.day)) <= RECURRING_MATCH_DAYS;
    });
    if (found === null) return;
    found.used = true;
    recorded[occurrence.id + ':' + occurrence.date] = found.row;
    recordedIds[occurrence.id] = true;
    if (!Object.prototype.hasOwnProperty.call(recordedRows, occurrence.id)) recordedRows[occurrence.id] = [];
    recordedRows[occurrence.id].push(found.row);
  });
  open.forEach(function(occurrence) {
    if (Object.prototype.hasOwnProperty.call(recorded, occurrence.id + ':' + occurrence.date)) return;
    const period = occurrencePeriod_(occurrence.row, occurrence.date);
    const found = nearest(occurrence, function(entry) { return entry.day >= period.from && entry.day <= period.to; });
    if (found === null) return;
    found.used = true;
    possible[occurrence.id + ':' + occurrence.date] = found.row;
  });

  return {
    of: function(row, date) {
      const confirmed = confirmedBy(row, date);
      if (confirmed !== null) return { state: 'confirmed', transaction: confirmed, possible: null };
      if (!isActive_(row)) return { state: 'open', transaction: null, possible: null };
      const place = String(row.id) + ':' + date;
      if (isSkipped_(row, date)) return { state: 'skipped', transaction: null, possible: null };
      if (Object.prototype.hasOwnProperty.call(recorded, place)) return { state: 'recorded', transaction: recorded[place], possible: null };
      return { state: 'open', transaction: null, possible: Object.prototype.hasOwnProperty.call(possible, place) ? possible[place] : null };
    },
    recordedFor: function(id) { return recordedIds[String(id)] === true; },
    // The transactions that stand for its occurrences without Confirm.
    recordedBy: function(id) { return Object.prototype.hasOwnProperty.call(recordedRows, String(id)) ? recordedRows[String(id)] : []; },
  };
}

// History is about to leave the sheet (pruneBefore_ in window-core.gs, with
// `leaving` the transactions it removes). A recurring transaction whose
// occurrence one of them stands for without Confirm is found by matching, so
// with the transaction gone nothing would say it ever happened, and its amount
// would stop being fixed. The latest such day is written on the recurring row
// first (recorded_on), and recurringLock_ reads it. Returns how many rows
// were marked.
function keepRecordedLocks_(leaving) {
  if (existingSheet_(RECURRING_SHEET) === null) return 0;
  const gone = {};
  liveRows_(leaving).forEach(function(row) { gone[String(row.id)] = wallTimeText_(row.occurred_at).slice(0, 10); });
  if (Object.keys(gone).length === 0) return 0;
  const sheet = recurringSheet_();
  const rows = liveRows_(sheetToObjects(sheet));
  const book = occurrenceBook_(rows);
  let marked = 0;
  rows.forEach(function(row) {
    let latest = dayText_(row.recorded_on);
    const before = latest;
    book.recordedBy(row.id).forEach(function(transaction) {
      const id = String(transaction.id);
      if (Object.prototype.hasOwnProperty.call(gone, id) && gone[id] > latest) latest = gone[id];
    });
    if (latest === before) return;
    row.recorded_on = latest;
    writeObject_(sheet, stampUpdate_(row));
    marked++;
  });
  if (marked > 0) console.log('keepRecordedLocks_: marked=' + marked);
  return marked;
}

// ── skip_recurring, unskip_recurring, unlink_recurring, rematch_recurring ─────

// The recurring transaction and the occurrence a request names: { ok: true,
// row, date } or the refusal. `date` must be a day it falls on.
function occurrenceRequest_(body) {
  forgetRecurringDetails_();
  const sheet = recurringSheet_();
  const row = findRecurring_(liveRows_(sheetToObjects(sheet)), body.id);
  if (row === undefined) return { ok: false, error: 'recurring_not_found' };
  const date = cleanDay_(body.date);
  if (date === '' || !isOccurrence_(row, date) || (currentCutoff_() !== '' && date < currentCutoff_())) return { ok: false, error: 'recurring_occurrence_invalid' };
  return { ok: true, row: row, date: date };
}

// Leaves one occurrence out: it is no longer expected, asks for nothing and is
// in no figure of its month. Only one that is still expected can be skipped;
// unskip_recurring takes it back. The day is kept on the recurring row.
function skipRecurring_(body) {
  const request = occurrenceRequest_(body);
  if (request.ok !== true) return request;
  const row = request.row, date = request.date;
  if (!isActive_(row)) return { ok: false, error: 'recurring_occurrence_invalid' };
  const state = occurrenceBook_(readRecurring_()).of(row, date).state;
  if (state === 'skipped') return { ok: false, error: 'recurring_already_skipped' };
  if (state !== 'open') return { ok: false, error: 'recurring_occurrence_done' };

  appendObject_(recurringSkipsSheet_(), stampCreate_({ recurring_id: String(row.id), skipped_on: date }));
  forgetRecurringDetails_();
  console.log('skipRecurring_: id=' + row.id + ' date=' + date);
  return { ok: true, data: { id: String(row.id), date: date, updated_at: isoText_(row.updated_at),
    message: 'Skipped ' + textOf_(row.name) + ' for ' + shortDay_(date) + '. It is left out of what ' + monthOption_(date.slice(0, 7)).label + ' expects.',
    undo: { label: 'Undo', seconds: UNDO_SECONDS } } };
}

// Takes a skip back: the occurrence is expected again.
function unskipRecurring_(body) {
  const request = occurrenceRequest_(body);
  if (request.ok !== true) return request;
  const row = request.row, date = request.date;
  const skips = recurringSkips_(row).filter(function(skip) { return dayText_(skip.skipped_on) === date; });
  if (skips.length === 0) return { ok: false, error: 'recurring_not_skipped' };

  skips.forEach(function(skip) { writeObject_(recurringSkipsSheet_(), softDelete_(skip)); });
  forgetRecurringDetails_();
  console.log('unskipRecurring_: id=' + row.id + ' date=' + date);
  return { ok: true, data: { id: String(row.id), date: date, updated_at: isoText_(row.updated_at),
    message: textOf_(row.name) + ' is expected again for ' + shortDay_(date) + '.' } };
}

// "Unlink" on an occurrence a transaction stands for by matching alone
// (recorded): that transaction is not this recurring transaction. Its id is
// kept beside it (recurring_exclusions), so the answer survives a reload, a
// sync and a restore; the occurrence is expected again, with Confirm. The
// transaction itself is not touched. rematch_recurring takes it back.
function unlinkRecurring_(body) {
  const request = occurrenceRequest_(body);
  if (request.ok !== true) return request;
  const row = request.row, date = request.date;
  const found = occurrenceBook_(readRecurring_()).of(row, date);
  if (found.state !== 'recorded') return { ok: false, error: 'recurring_not_recorded' };
  const transaction = found.transaction;
  const day = wallTimeText_(transaction.occurred_at).slice(0, 10);

  appendObject_(recurringExclusionsSheet_(), stampCreate_({ recurring_id: String(row.id), transaction_id: String(transaction.id) }));
  forgetRecurringDetails_();
  console.log('unlinkRecurring_: id=' + row.id + ' date=' + date);
  return { ok: true, data: { id: String(row.id), date: date, transaction_id: String(transaction.id), updated_at: isoText_(row.updated_at),
    message: textOf_(row.name) + ' is expected again for ' + shortDay_(date) + '. The transaction of ' + shortDay_(day) + ' stays as it is.',
    undo: { label: 'Undo', seconds: UNDO_SECONDS } } };
}

// Takes "Unlink" back: the transaction may stand for this recurring
// transaction again.
function rematchRecurring_(body) {
  forgetRecurringDetails_();
  const row = findRecurring_(readRecurring_(), body.id);
  if (row === undefined) return { ok: false, error: 'recurring_not_found' };
  const wanted = textOf_(body.transaction_id).toLowerCase();
  const said = recurringExclusions_(row).filter(function(one) { return wanted !== '' && textOf_(one.transaction_id).toLowerCase() === wanted; });
  if (said.length === 0) return { ok: false, error: 'recurring_not_unlinked' };

  said.forEach(function(one) { writeObject_(recurringExclusionsSheet_(), softDelete_(one)); });
  forgetRecurringDetails_();
  console.log('rematchRecurring_: id=' + row.id);
  return { ok: true, data: { id: String(row.id), updated_at: isoText_(row.updated_at), message: 'The transaction counts for ' + textOf_(row.name) + ' again.' } };
}
