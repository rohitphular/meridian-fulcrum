// =============================================================================
// LEDGER — Owed to you (0.85): what other people have to pay back.
//   view_owed     who owes what, what has come back, and what the forms draw
//   create_owed   someone owes you (the same create sent twice is one row)
//   update_owed   changes it
//   repay_owed    some or all of it came back
//   delete_owed   takes out what is owed, or one payback
//   restore_owed  brings either back (the Undo of delete_owed)
// It is a count beside the books: spending, income, balances and net worth do
// not change. No name and no amount is ever logged.
// =============================================================================

function owedSheet_() {
  return getOrCreateSheet(OWED_SHEET, OWED_COLUMNS, { keyColumns: OWED_KEY_COLUMNS });
}

// Every row that is not deleted. Asking never makes the tab.
function readOwed_() {
  return accountMemo_('owed', function() {
    if (existingSheet_(OWED_SHEET) === null) return [];
    return liveRows_(sheetToObjects(owedSheet_())).filter(function(row) { return textOf_(row.id) !== ''; });
  });
}

function owedRepaymentsSheet_() {
  return getOrCreateSheet(OWED_REPAYMENTS_SHEET, OWED_REPAYMENT_COLUMNS, { keyColumns: OWED_REPAYMENT_KEY_COLUMNS });
}

// Every payback that is not deleted.
function readRepayments_() {
  return accountMemo_('owed_repayments', function() {
    if (existingSheet_(OWED_REPAYMENTS_SHEET) === null) return [];
    return liveRows_(sheetToObjects(owedRepaymentsSheet_())).filter(function(row) { return textOf_(row.id) !== ''; });
  });
}

function forgetOwed_() {
  delete ACCOUNT_MEMO_.owed;
  delete ACCOUNT_MEMO_.owed_repayments;
}

// What is owed, each with what came back against it. A payback whose own row
// was deleted counts nowhere until that row is brought back.
//   [{ row, paid: [rows, oldest first], amount, back, left }]
function owedClaims_() {
  const paid = {};
  readRepayments_().forEach(function(row) {
    const id = textOf_(row.owed_id);
    if (!Object.prototype.hasOwnProperty.call(paid, id)) paid[id] = [];
    paid[id].push(row);
  });
  return readOwed_().map(function(row) {
    const own = Object.prototype.hasOwnProperty.call(paid, String(row.id)) ? paid[String(row.id)] : [];
    own.sort(function(a, b) { return dayText_(a.repaid_on) < dayText_(b.repaid_on) ? -1 : dayText_(a.repaid_on) > dayText_(b.repaid_on) ? 1 : 0; });
    const amount = roundMoney_(Number(row.amount) || 0);
    const back = roundMoney_(own.reduce(function(sum, one) { return sum + (Number(one.amount) || 0); }, 0));
    return { row: row, paid: own, amount: amount, back: back, left: Math.max(0, roundMoney_(amount - back)) };
  });
}

function findClaim_(id) {
  const wanted = textOf_(id);
  return wanted === '' ? undefined : owedClaims_().find(function(claim) { return String(claim.row.id) === wanted; });
}

// ── What a request holds ──────────────────────────────────────────────────────

function owedAmount_(value) {
  const typed = moneyField_(value, 'amount_invalid');
  return typed.ok !== true ? typed : typed.value > 0 ? typed : { ok: false, error: 'amount_invalid' };
}

// A day that has come: { ok: true, day } or the refusal.
function owedDay_(value) {
  const day = cleanDay_(value);
  if (day === '') return { ok: false, error: 'owed_date_invalid' };
  const range = dayOutOfRange_(day);
  if (range !== null) return range;
  return day > todayText_() ? { ok: false, error: 'owed_date_invalid' } : { ok: true, day: day };
}

// The fields of what is owed, checked. `claim` is the one being changed, or null.
function validateOwed_(body, claim) {
  const person = textOf_(body.person), reason = textOf_(body.reason);
  if (person === '') return { ok: false, error: 'owed_person_required' };
  const long = textTooLong_(person, TEXT_LIMITS.name, 'The name') || textTooLong_(reason, TEXT_LIMITS.description, 'What for');
  if (long) return long;
  const amount = owedAmount_(body.amount);
  if (amount.ok !== true) return amount;
  const currency = textOf_(body.currency_code);
  if (currency === GOLD_CODE || !activeCurrencies_().some(function(row) { return textOf_(row.currency_code) === currency; })) return { ok: false, error: 'account_currency_invalid' };
  const day = owedDay_(body.owed_on);
  if (day.ok !== true) return day;
  if (claim !== null && claim.back > 0) {
    const money = moneyFormatter_(), was = textOf_(claim.row.currency_code);
    if (currency !== was) return { ok: false, error: 'owed_currency_fixed' };
    if (amount.value < claim.back) return { ok: false, error: 'owed_amount_low', message: money(claim.back, was) + ' of it has been paid back already, so the amount cannot be less than that.' };
  }
  // A payment it comes from has to be there; one it already has is kept, whatever became of it.
  const kept = claim === null ? '' : textOf_(claim.row.transaction_id);
  const from = Object.prototype.hasOwnProperty.call(body, 'transaction_id') ? textOf_(body.transaction_id) : kept;
  if (from !== '' && from !== kept && findTransaction_(from) === undefined) return { ok: false, error: 'transaction_not_found' };
  return { ok: true, values: { person: person, reason: reason, amount: amount.value, currency_code: currency, owed_on: day.day, transaction_id: from } };
}

// The row an earlier send of the same save made, as the answer to give, or null.
function owedSaved_(requestId, rows) {
  const saved = requestId === '' ? undefined : rows.find(function(row) { return textOf_(row.request_id).toLowerCase() === requestId; });
  return saved === undefined ? null : { ok: true, data: { id: String(saved.id), updated_at: isoText_(saved.updated_at), already_saved: true, message: 'Already saved.' } };
}

// ── The changes ───────────────────────────────────────────────────────────────

function createOwed_(body) {
  const request = requestIdOf_(body);
  if (request.ok !== true) return request;
  // Read again, under the lock: never from what an earlier request saw.
  forgetOwed_();
  const saved = owedSaved_(request.id, readOwed_());
  if (saved !== null) return saved;
  const checked = validateOwed_(body, null);
  if (checked.ok !== true) return checked;
  const row = appendObject_(owedSheet_(), stampCreate_(Object.assign({ request_id: request.id }, checked.values)));
  forgetOwed_();
  console.log('createOwed_: id=' + row.id);
  return { ok: true, data: { id: String(row.id), updated_at: row.updated_at, message: 'Saved: ' + row.person + ' owes you ' + moneyFormatter_()(row.amount, row.currency_code) + '.' } };
}

function updateOwed_(body) {
  forgetOwed_();
  const claim = findClaim_(body.id);
  if (claim === undefined) return { ok: false, error: 'owed_not_found' };
  const stale = checkFresh_(claim.row, body.expected_updated_at);
  if (stale !== null) return stale;
  const checked = validateOwed_(body, claim);
  if (checked.ok !== true) return checked;
  const row = Object.assign(claim.row, checked.values);
  writeObject_(owedSheet_(), stampUpdate_(row));
  forgetOwed_();
  console.log('updateOwed_: id=' + row.id);
  return { ok: true, data: { id: String(row.id), updated_at: row.updated_at, message: 'Saved.' } };
}

// body: { id (what is owed), amount, paid_on, request_id }. Never more than is left.
function repayOwed_(body) {
  const request = requestIdOf_(body);
  if (request.ok !== true) return request;
  forgetOwed_();
  const saved = owedSaved_(request.id, readRepayments_());
  if (saved !== null) return saved;
  const claim = findClaim_(body.id);
  if (claim === undefined) return { ok: false, error: 'owed_not_found' };
  const amount = owedAmount_(body.amount);
  if (amount.ok !== true) return amount;
  const money = moneyFormatter_(), currency = textOf_(claim.row.currency_code), person = textOf_(claim.row.person);
  if (amount.value > claim.left) {
    return { ok: false, error: 'owed_too_much', message: claim.left === 0 ? 'All of it has been paid back already.' : 'Only ' + money(claim.left, currency) + ' is still owed. Enter that or less.' };
  }
  const day = owedDay_(body.paid_on);
  if (day.ok !== true) return day;
  const row = appendObject_(owedRepaymentsSheet_(), stampCreate_({ owed_id: String(claim.row.id), amount: amount.value, repaid_on: day.day, request_id: request.id }));
  forgetOwed_();
  const left = roundMoney_(claim.left - amount.value);
  console.log('repayOwed_: id=' + row.id);
  return { ok: true, data: { id: String(row.id), updated_at: row.updated_at, message: left === 0 ? person + ' has paid it all back.' : 'Saved. ' + person + ' still owes ' + money(left, currency) + ' of it.' } };
}

// What is owed or one payback: the row stays in the sheet, marked deleted.
function deleteOwed_(body) {
  forgetOwed_();
  const wanted = textOf_(body.id);
  const named = function(one) { return wanted !== '' && String(one.id) === wanted; };
  const owed = readOwed_().find(named), row = owed === undefined ? readRepayments_().find(named) : owed;
  if (row === undefined) return { ok: false, error: 'owed_not_found' };
  const stale = checkFresh_(row, body.expected_updated_at);
  if (stale !== null) return stale;
  writeObject_(owed === undefined ? owedRepaymentsSheet_() : owedSheet_(), softDelete_(row));
  forgetOwed_();
  console.log('deleteOwed_: id=' + row.id);
  return { ok: true, data: { id: String(row.id), message: 'Deleted.', undo_label: owedWords_().undo_label } };
}

function restoreOwed_(body) {
  forgetOwed_();
  const wanted = textOf_(body.id);
  const find = function(name, open) {
    return wanted === '' || existingSheet_(name) === null ? undefined : sheetToObjects(open()).find(function(one) { return String(one.id) === wanted; });
  };
  const owed = find(OWED_SHEET, owedSheet_), row = owed === undefined ? find(OWED_REPAYMENTS_SHEET, owedRepaymentsSheet_) : owed;
  if (row === undefined || isoText_(row.deleted_at) === '') return { ok: false, error: 'owed_not_found' };
  // A payback comes back only while there is that much left to pay back.
  if (owed === undefined) {
    const claim = findClaim_(row.owed_id);
    if (claim === undefined) return { ok: false, error: 'owed_not_found' };
    if (roundMoney_(Number(row.amount) || 0) > claim.left) return { ok: false, error: 'owed_too_much' };
  }
  row.deleted_at = '';
  writeObject_(owed === undefined ? owedRepaymentsSheet_() : owedSheet_(), stampUpdate_(row));
  forgetOwed_();
  console.log('restoreOwed_: id=' + row.id);
  return { ok: true, data: { id: String(row.id), updated_at: row.updated_at, message: 'It is back.' } };
}
