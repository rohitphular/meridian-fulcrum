// =============================================================================
// LEDGER — Recurring transactions: the tab; whether an amount is fixed; what a
// month expects (monthPlan_); create, update and stop. Nothing here ever adds
// a transaction: an item is confirmed by saving one in the add form. When one
// falls in a month and what has become of each occurrence is in
// recurring-occurrences.gs; the Recurring screen's payload in recurring-view.gs.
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

// Whether the amount of a recurring transaction is fixed, and by what:
// { locked, by } with `by` 'confirmed' (a transaction carries its id: saved
// from Confirm or tied by link_recurring), 'recorded' (a transaction stands
// for one of its occurrences without Confirm: `book`, an occurrenceBook_,
// knows) or 'history' (nothing can show it was never confirmed). Past months
// must keep the amount that was true then. A transaction that confirmed it may
// have left the sheet with the months before the cut-off; the recurring-use
// report remembers it. One that only stood for it (recorded) leaves its day on
// the recurring row as it goes (recorded_on, keepRecordedLocks_, 0.43), so the
// rule is the same before and after a prune. When no report was made at this
// cut-off, one that started before the cut-off stays locked: it cannot be
// shown that it was never confirmed.
function recurringLock_(row, book) {
  if (recurringUses_(row.id) > 0) return { locked: true, by: 'confirmed' };
  const cutoff = currentCutoff_();
  const history = cutoff === '' ? { current: false, ids: {} } : recurringHistory_();
  if (history.current && Object.prototype.hasOwnProperty.call(history.ids, textOf_(row.id).toLowerCase())) return { locked: true, by: 'confirmed' };
  // Recorded without Confirm fixes it as well: with another amount, that
  // month would be expected all over again.
  if ((book === undefined ? occurrenceBook_(readRecurring_()) : book).recordedFor(row.id) || dayText_(row.recorded_on) !== '') return { locked: true, by: 'recorded' };
  if (cutoff !== '' && !history.current && (dayText_(row.start_on) === '' || dayText_(row.start_on) < cutoff)) return { locked: true, by: 'history' };
  return { locked: false, by: '' };
}

function recurringLocked_(row, book) {
  return recurringLock_(row, book).locked;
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
// screen counts it: income, commitments (spending and debt repayments), the
// spending subcategories that have a commitment (`committed`), the days of each
// (`bills`: { subcategory: [date] }) and the debts that are repaid
// (`repayments`: [{ id, days: [{ row, date, worth }], covered }], `covered` the
// part left out because it is spending already). A
// repayment to a card is a commitment only for the part that recurring
// spending on that card does not cover (cardRepayments_): `cards` is the part
// left out, `cardsCounted` the part inside `commitments`, each with the words
// for the accounts it went to. A repayment to any other debt is left out as
// far as it pays recurring interest and fees added to that debt
// (costRepayments_): `costRepaid`. Each occurrence counts at its expected amount;
// one that was switched off counts only where it was confirmed, and one that
// was skipped (skip_recurring) does not count at all.
// `inPlan(amount, currency)` gives the amount in the currency of the plan, to
// the penny.
function monthPlan_(month, inPlan) {
  const categories = categoryIndex_();
  const accountOf = {};
  readAccounts_().forEach(function(row) { accountOf[String(row.id)] = row; });
  const display = settingValue_('display_currency');
  const cardLike = spendableDebtSubtypes_();
  let income = 0, commitments = 0, count = 0;
  const committed = {}, bills = {}, daysOf = {}, repaidBy = {}, spentBy = {}, loanRepaidBy = {}, costBy = {};
  readRecurring_().forEach(function(row) {
    const key = textOf_(row.subcategory_key);
    const category = Object.prototype.hasOwnProperty.call(categories, key) ? categories[key] : null;
    const kind = category === null ? '' : textOf_(category.kind_key);
    const from = Object.prototype.hasOwnProperty.call(accountOf, String(row.from_account_id)) ? accountOf[String(row.from_account_id)] : null;
    const to = Object.prototype.hasOwnProperty.call(accountOf, String(row.to_account_id)) ? accountOf[String(row.to_account_id)] : null;
    const holder = textOf_(row.from_account_id) !== '' && from !== null ? from : to;
    const currency = holder === null ? display : textOf_(holder.currency_code);
    const amount = roundMoney_(Number(row.amount) || 0);
    // One that was skipped is not expected: it is in no figure (expectedDays_).
    expectedDays_(row, month, function(date) { return matchOccurrence_(row, date) !== null; }).forEach(function(date) {
      if (!isActive_(row) && matchOccurrence_(row, date) === null) return;
      count++;
      if (kind === INCOME_KIND) income += inPlan(amount, currency);
      if (key === RECURRING_DEBT_REPAYMENT && isSpendableDebt_(to, cardLike)) repaidBy[String(to.id)] = (repaidBy[String(to.id)] || 0) + inPlan(amount, currency);
      else if (kind === SPENDING_KIND || key === RECURRING_DEBT_REPAYMENT) commitments += inPlan(amount, currency);
      if (kind === SPENDING_KIND) { committed[key] = (committed[key] || 0) + inPlan(amount, currency); bills[key] = (bills[key] || []).concat(date); }
      if (key === RECURRING_DEBT_REPAYMENT && to !== null) daysOf[String(to.id)] = (daysOf[String(to.id)] || []).concat({ row: row, date: date, worth: inPlan(amount, currency) });
      if (kind === SPENDING_KIND && isSpendableDebt_(from, cardLike)) spentBy[String(from.id)] = (spentBy[String(from.id)] || 0) + inPlan(amount, currency);
      if (key === RECURRING_DEBT_REPAYMENT && to !== null && !isSpendableDebt_(to, cardLike)) loanRepaidBy[String(to.id)] = (loanRepaidBy[String(to.id)] || 0) + inPlan(amount, currency);
      if (addsDebtCost_(category, from, cardLike)) costBy[String(from.id)] = (costBy[String(from.id)] || 0) + inPlan(amount, currency);
    });
  });
  const split = cardRepayments_(repaidBy, spentBy, accountOf);
  const costRepaid = costRepayments_(loanRepaidBy, costBy);
  const coveredOf = function(id) {
    const card = Object.prototype.hasOwnProperty.call(repaidBy, id), all = roundMoney_((card ? repaidBy : loanRepaidBy)[id]);
    return Math.min(all, roundMoney_((card ? spentBy : costBy)[id] || 0));
  };
  return {
    bills: bills, repayments: Object.keys(daysOf).map(function(id) { return { id: id, name: textOf_(accountOf[id].name), days: daysOf[id], covered: coveredOf(id) }; }),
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

function recurringContext_(currentPayeeId, currentProjectId) {
  return { categories: categoryIndex_(), scopes: scopeMembers_(), accounts: readAccounts_(), payees: readPayees_(), currentPayeeId: currentPayeeId, currentProjectId: currentProjectId };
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
  const checked = validateRecurring_(body, recurringContext_('', ''));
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
  const checked = validateRecurring_(body, recurringContext_(textOf_(row.payee_id), textOf_(row.project_id)));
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
