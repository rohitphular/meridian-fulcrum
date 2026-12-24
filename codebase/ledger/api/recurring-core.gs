// =============================================================================
// LEDGER — Recurring transactions: the tab; when one falls in a month and
// whether it has happened; create, update and stop. Expected items are worked
// out, never stored, and nothing here ever writes a transaction: an item is
// confirmed by saving one in the add form. The Recurring screen's payload is
// in recurring-view.gs.
// =============================================================================

function recurringSheet_() {
  return getOrCreateSheet(RECURRING_SHEET, RECURRING_COLUMNS, { keyColumns: RECURRING_KEY_COLUMNS });
}

// Every recurring transaction that has not been deleted, ended ones included.
function readRecurring_() {
  return liveRows_(sheetToObjects(recurringSheet_()));
}

function findRecurring_(rows, id) {
  const wanted = textOf_(id);
  return wanted === '' ? undefined : rows.find(function(row) { return String(row.id) === wanted; });
}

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

// The recurring transactions that were ever confirmed, over the whole history,
// from the recurring-use report: { current, ids: { id: true } }. `current` is
// false until a sync has written the report at the sheet's own cut-off: an
// older report (or none) cannot say what the last prune moved out.
function recurringHistory_() {
  const cutoff = currentCutoff_();
  const report = cutoff === '' ? null : reportOf_(REPORT_RECURRING, REPORT_PERIOD_ALL);
  if (report === null || textOf_(report.payload.cutoff) !== cutoff) return { current: false, ids: {} };
  const ids = {};
  (Array.isArray(report.payload.rows) ? report.payload.rows : []).forEach(function(values) {
    if (Array.isArray(values) && textOf_(values[0]) !== '' && Number(values[1]) > 0) ids[textOf_(values[0]).toLowerCase()] = true;
  });
  return { current: true, ids: ids };
}

// Whether the amount of a recurring transaction is fixed: it has been
// confirmed at least once, so past months must keep the amount that was true
// then. A transaction that confirmed it may have left the sheet with the
// months before the cut-off; the recurring-use report remembers it. When no
// report was made at this cut-off, one that started before the cut-off stays
// locked: it cannot be shown that it was never confirmed.
function recurringLocked_(row) {
  if (recurringUses_(row.id) > 0) return true;
  const cutoff = currentCutoff_();
  if (cutoff === '') return false;
  const history = recurringHistory_();
  if (!history.current) return dayText_(row.start_on) === '' || dayText_(row.start_on) < cutoff;
  return Object.prototype.hasOwnProperty.call(history.ids, textOf_(row.id).toLowerCase());
}

// A month's recurring repayments to the debts spending can be paid from
// (cards: spendableDebtSubtypes_), split card by card into what is already a
// commitment and what is not.
//   repaidBy — { account id: what the month's recurring repayments pay it }
//   spentBy  — { account id: the month's recurring spending paid from it }
// A repayment is left out of commitments only as far as recurring spending on
// that same card covers it: that spending is a commitment already, and paying
// the card for it would count it twice. The rest of the repayment pays for
// something no recurring transaction expects, so it is a commitment itself.
// Returns { cards: left out, counted: a commitment, words / countedWords: the
// kinds of account each went to, from their labels }.
function cardRepayments_(repaidBy, spentBy, accountOf) {
  let cards = 0, counted = 0;
  const kinds = {}, countedKinds = {};
  Object.keys(repaidBy).forEach(function(id) {
    const repaid = roundMoney_(repaidBy[id]);
    const covered = Math.min(repaid, roundMoney_(Object.prototype.hasOwnProperty.call(spentBy, id) ? spentBy[id] : 0));
    const rest = roundMoney_(repaid - covered);
    const subtype = textOf_(accountOf[id].subtype_key);
    if (covered > 0) { cards += covered; kinds[subtype] = true; }
    if (rest > 0) { counted += rest; countedKinds[subtype] = true; }
  });
  return { cards: roundMoney_(cards), counted: roundMoney_(counted), words: subtypeWords_(kinds), countedWords: subtypeWords_(countedKinds) };
}

// Count once, for every other debt (a loan, a mortgage): recurring interest or
// fees added to the debt itself are a commitment as spending, and the
// recurring repayment to that debt pays them. So that much of the repayment,
// debt by debt, is not a commitment a second time. Returns the amount to leave
// out, as Home leaves it out of Debt repaid (monthSums_).
//   repaidBy — { account id: what the month's recurring repayments pay it }
//   costBy   — { account id: the month's recurring interest and fees added to it }
function costRepayments_(repaidBy, costBy) {
  let covered = 0;
  Object.keys(costBy).forEach(function(id) {
    covered += Math.min(roundMoney_(costBy[id]), roundMoney_(Object.prototype.hasOwnProperty.call(repaidBy, id) ? repaidBy[id] : 0));
  });
  return roundMoney_(covered);
}

// Whether a recurring transaction adds interest or a fee to a debt itself
// (not a card: its repayments are no commitment at all). `category` is its
// categories row or null, `from` the account it is paid from or null.
function addsDebtCost_(category, from, cardLike) {
  return category !== null && from !== null && textOf_(category.kind_key) === SPENDING_KIND && textOf_(category.category_key) === DEBT_COST_CATEGORY
    && accountTypeKey_(from) === LIABILITY_TYPE && !isSpendableDebt_(from, cardLike);
}

// What `month` expects from the recurring transactions, as the Recurring
// screen counts it: income, commitments (spending and debt repayments), and
// the spending subcategories that have a commitment (`committed`). A
// repayment to a card is a commitment only for the part that recurring
// spending on that card does not cover (cardRepayments_): `cards` is the part
// left out, `cardsCounted` the part inside `commitments`, each with the words
// for the accounts it went to. A repayment to any other debt is left out as
// far as it pays recurring interest and fees added to that debt
// (costRepayments_): `costRepaid`. Each occurrence counts at its expected amount;
// one that was switched off counts only where it was confirmed.
// `inPlan(amount, currency)` gives the amount in the currency of the plan, to
// the penny.
function monthPlan_(month, inPlan) {
  const categories = categoryIndex_();
  const accountOf = {};
  readAccounts_().forEach(function(row) { accountOf[String(row.id)] = row; });
  const display = settingValue_('display_currency');
  const cardLike = spendableDebtSubtypes_();
  let income = 0, commitments = 0, count = 0;
  const committed = {}, repaidBy = {}, spentBy = {}, loanRepaidBy = {}, costBy = {};
  readRecurring_().forEach(function(row) {
    const key = textOf_(row.subcategory_key);
    const category = Object.prototype.hasOwnProperty.call(categories, key) ? categories[key] : null;
    const kind = category === null ? '' : textOf_(category.kind_key);
    const from = Object.prototype.hasOwnProperty.call(accountOf, String(row.from_account_id)) ? accountOf[String(row.from_account_id)] : null;
    const to = Object.prototype.hasOwnProperty.call(accountOf, String(row.to_account_id)) ? accountOf[String(row.to_account_id)] : null;
    const holder = textOf_(row.from_account_id) !== '' && from !== null ? from : to;
    const currency = holder === null ? display : textOf_(holder.currency_code);
    const amount = roundMoney_(Number(row.amount) || 0);
    occurrencesIn_(row, month).forEach(function(date) {
      if (!isActive_(row) && matchOccurrence_(row, date) === null) return;
      count++;
      if (kind === INCOME_KIND) income += inPlan(amount, currency);
      if (key === RECURRING_DEBT_REPAYMENT && isSpendableDebt_(to, cardLike)) repaidBy[String(to.id)] = (repaidBy[String(to.id)] || 0) + inPlan(amount, currency);
      else if (kind === SPENDING_KIND || key === RECURRING_DEBT_REPAYMENT) commitments += inPlan(amount, currency);
      if (kind === SPENDING_KIND) committed[key] = (committed[key] || 0) + inPlan(amount, currency);
      if (kind === SPENDING_KIND && isSpendableDebt_(from, cardLike)) spentBy[String(from.id)] = (spentBy[String(from.id)] || 0) + inPlan(amount, currency);
      if (key === RECURRING_DEBT_REPAYMENT && to !== null && !isSpendableDebt_(to, cardLike)) loanRepaidBy[String(to.id)] = (loanRepaidBy[String(to.id)] || 0) + inPlan(amount, currency);
      if (addsDebtCost_(category, from, cardLike)) costBy[String(from.id)] = (costBy[String(from.id)] || 0) + inPlan(amount, currency);
    });
  });
  const split = cardRepayments_(repaidBy, spentBy, accountOf);
  const costRepaid = costRepayments_(loanRepaidBy, costBy);
  return {
    income: roundMoney_(income), commitments: roundMoney_(commitments + split.counted - costRepaid), costRepaid: costRepaid, cards: split.cards, cardsWords: split.words,
    cardsCounted: split.counted, cardsCountedWords: split.countedWords, committed: committed, count: count,
  };
}

// ── Words ─────────────────────────────────────────────────────────────────────

// 1st, 2nd, 3rd, 4th … 11th, 12th, 13th … 21st.
function ordinal_(n) {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return n + 'th';
  return n + (n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th');
}

// 'Monthly on the 24th', 'Every Monday', 'Every three months on the 1st, from
// March', 'Yearly on 5 April'.
function scheduleText_(recurring) {
  const frequency = textOf_(recurring.frequency);
  const day = Number(recurring.day_of_month);
  const monthName = MONTH_NAMES[Number(recurring.month_of_year) - 1] || '';
  if (frequency === RECURRING_WEEKLY) return 'Every ' + (WEEKDAY_NAMES[Number(recurring.day_of_week) - 1] || 'week');
  if (frequency === RECURRING_QUARTERLY) return 'Every three months on the ' + ordinal_(day) + ', from ' + monthName;
  if (frequency === RECURRING_YEARLY) return 'Yearly on ' + day + ' ' + monthName;
  return 'Monthly on the ' + ordinal_(day);
}

// ── create_recurring, update_recurring, stop_recurring ────────────────────────

function recurringContext_(currentPayeeId) {
  return { categories: categoryIndex_(), scopes: scopeMembers_(), accounts: readAccounts_(), payees: readPayees_(), currentPayeeId: currentPayeeId };
}

// The row a new recurring transaction is stored as, stamped and not yet
// written. `checked` is what validateRecurring_ returned, after savePayeeFor_
// has put the payee on it. Shared with the import of a recurring file.
function newRecurringRow_(checked, notes, requestId) {
  return stampCreate_(Object.assign({ is_active: true, notes: textOf_(notes) }, checked.recurring, { request_id: requestId }));
}

function createRecurring_(body) {
  // A draft that was already saved is answered with the row it became, and
  // nothing is written: Save pressed again after its answer was lost.
  const requestId = textOf_(body.request_id).toLowerCase();
  if (requestId !== '' && !REQUEST_ID_PATTERN.test(requestId)) return { ok: false, error: 'request_id_invalid' };
  if (requestId !== '') {
    const saved = liveRows_(readRecurring_()).find(function(row) { return textOf_(row.request_id).toLowerCase() === requestId; });
    if (saved !== undefined) {
      console.log('createRecurring_: already_saved=' + saved.id);
      return { ok: true, data: { id: String(saved.id), updated_at: isoText_(saved.updated_at), already_saved: true, message: 'Already saved.' } };
    }
  }
  const checked = validateRecurring_(body, recurringContext_(''));
  if (checked.ok !== true) return checked;

  // Every check has passed: a payee typed for the first time is added now.
  const payee = savePayeeFor_({ payee: checked.payee, transaction: checked.recurring });
  const row = newRecurringRow_(checked, body.notes, requestId);
  appendObject_(recurringSheet_(), row);
  console.log('createRecurring_: id=' + row.id);
  return { ok: true, data: { id: row.id, updated_at: row.updated_at, message: 'Added ' + row.name + '.' + payeeSentence_(payee) } };
}

// The whole row is replaced in place, with the same validation as a new one.
// The amount of one that has been confirmed cannot change: past months must
// keep the amount that was true then, so it is stopped and added again.
function updateRecurring_(body) {
  const sheet = recurringSheet_();
  const row = findRecurring_(liveRows_(sheetToObjects(sheet)), body.id);
  if (row === undefined) return { ok: false, error: 'recurring_not_found' };
  const stale = checkFresh_(row, body.expected_updated_at);
  if (stale !== null) return stale;
  const checked = validateRecurring_(body, recurringContext_(textOf_(row.payee_id)));
  if (checked.ok !== true) return checked;
  if (checked.recurring.amount !== roundMoney_(Number(row.amount) || 0) && recurringLocked_(row)) return { ok: false, error: 'recurring_amount_locked' };

  const payee = savePayeeFor_({ payee: checked.payee, transaction: checked.recurring });
  Object.assign(row, checked.recurring);
  if (Object.prototype.hasOwnProperty.call(body, 'notes')) row.notes = textOf_(body.notes);
  writeObject_(sheet, stampUpdate_(row));
  console.log('updateRecurring_: id=' + row.id);
  return { ok: true, data: { id: String(row.id), updated_at: row.updated_at, message: 'Saved ' + row.name + '.' + payeeSentence_(payee) } };
}

// Ends it today: past months still show it, later ones do not.
function stopRecurring_(body) {
  const sheet = recurringSheet_();
  const row = findRecurring_(liveRows_(sheetToObjects(sheet)), body.id);
  if (row === undefined) return { ok: false, error: 'recurring_not_found' };
  const stale = checkFresh_(row, body.expected_updated_at);
  if (stale !== null) return stale;
  const today = todayText_();
  const endOn = dayText_(row.end_on);
  // Stopping one that has already ended would bring it back up to today.
  const startOn = dayText_(row.start_on);
  if (endOn !== '' && (endOn <= today || (!isActive_(row) && endOn === startOn))) return { ok: false, error: 'recurring_stopped' };

  // One that has not started yet cannot end today: an end before the start
  // is not a span of days. It ends on its first day and is switched off, so
  // nothing is expected from it.
  const notStarted = startOn > today;
  row.end_on = notStarted ? startOn : today;
  if (notStarted) row.is_active = false;
  writeObject_(sheet, stampUpdate_(row));
  console.log('stopRecurring_: id=' + row.id);
  return { ok: true, data: { id: String(row.id), updated_at: row.updated_at, end_on: row.end_on,
    message: notStarted ? textOf_(row.name) + ' is stopped before it started. Nothing is expected from it.' : textOf_(row.name) + ' ends today. Past months still show it.' } };
}
