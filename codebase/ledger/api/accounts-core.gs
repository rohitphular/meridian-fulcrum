// =============================================================================
// LEDGER — Accounts: the three tabs, the balance and net-worth functions every
// later screen uses, and the five mutations. What get_options needs, the
// Accounts screen's payload and check_balances are in accounts-view.gs.
// =============================================================================

function accountsSheet_() {
  return getOrCreateSheet(ACCOUNTS_SHEET, ACCOUNT_COLUMNS, { keyColumns: ACCOUNT_KEY_COLUMNS });
}

function termsSheet_() {
  return getOrCreateSheet(ACCOUNT_TERMS_SHEET, TERMS_COLUMNS, { keyColumns: TERMS_KEY_COLUMNS });
}

function valuationsSheet_() {
  return getOrCreateSheet(ACCOUNT_VALUATIONS_SHEET, VALUATION_COLUMNS, { keyColumns: VALUATION_KEY_COLUMNS });
}

// Every account that has not been deleted, closed ones included.
function readAccounts_() {
  return liveRows_(sheetToObjects(accountsSheet_()));
}

// A value read once per data version, however often it is asked for: a screen
// with many accounts reads each tab one time.
const ACCOUNT_MEMO_ = {};
function accountMemo_(key, read) {
  const version = dataVersion_();
  if (!Object.prototype.hasOwnProperty.call(ACCOUNT_MEMO_, key) || ACCOUNT_MEMO_[key].version !== version) {
    ACCOUNT_MEMO_[key] = { version: version, value: read() };
  }
  return ACCOUNT_MEMO_[key].value;
}

// Live account_types rows by subtype_key, retired ones included.
function subtypeIndex_() {
  return accountMemo_('subtypes', function() {
    const index = {};
    readLookup_('account_types').forEach(function(row) { index[textOf_(row.subtype_key)] = row; });
    return index;
  });
}

// cash-bank | investment | liability, or '' for a subtype that is not known.
function accountTypeKey_(account) {
  const subtype = subtypeIndex_()[textOf_(account.subtype_key)];
  return subtype === undefined ? '' : textOf_(subtype.type_key);
}

// The debts spending can be paid from (a credit card, buy now pay later), as
// { subtype_key: true }: a liability subtype that is in an account group some
// spending category names as where it is paid from. Read from the lookups, as
// the Add form's "Paid from" is, so a subtype added to such a group in the
// sheet is one of them. The cost of a debt itself (interest and fees, which
// any debt can add to itself) is not something bought with it and decides
// nothing. What is bought on such a debt is Spending on the day it is bought,
// so paying it off is not counted a second time (Home, Recurring, planned
// surplus).
function spendableDebtSubtypes_(categoryRows) {
  const has = function(object, key) { return Object.prototype.hasOwnProperty.call(object, key); };
  const members = scopeMembers_();
  const subtypes = subtypeIndex_();
  // A caller that has read the categories already (categoryIndex_) hands them over.
  const categories = categoryRows === undefined ? categoryIndex_() : categoryRows;
  const found = {};
  Object.keys(categories).forEach(function(key) {
    if (textOf_(categories[key].kind_key) !== SPENDING_KIND || textOf_(categories[key].category_key) === DEBT_COST_CATEGORY) return;
    const scope = textOf_(categories[key].from_scope_key);
    (has(members, scope) ? members[scope] : []).forEach(function(subtype) {
      if (has(subtypes, subtype) && textOf_(subtypes[subtype].type_key) === LIABILITY_TYPE) found[subtype] = true;
    });
  });
  return found;
}

// Whether `account` (a row, or null) is one of them. `spendable` is
// spendableDebtSubtypes_().
function isSpendableDebt_(account, spendable) {
  return account !== null && account !== undefined && Object.prototype.hasOwnProperty.call(spendable, textOf_(account.subtype_key));
}

// The words for the kinds of account in `found` ({ subtype_key: true }), from
// their own labels in the lookups, in list order: 'credit card accounts',
// 'credit card and buy now pay later accounts'. '' when there are none. So a
// sentence about repayments names what was really paid, and a subtype added
// in the sheet reads by the label it was given there.
function subtypeWords_(found) {
  const subtypes = subtypeIndex_();
  const labels = bySortOrder_(Object.keys(found).filter(function(key) { return Object.prototype.hasOwnProperty.call(subtypes, key); }).map(function(key) { return subtypes[key]; }))
    .map(function(row) { return textOf_(row.subtype_value) === '' ? textOf_(row.subtype_key) : textOf_(row.subtype_value).toLowerCase(); });
  Object.keys(found).sort().forEach(function(key) { if (!Object.prototype.hasOwnProperty.call(subtypes, key)) labels.push(key); });
  if (labels.length === 0) return '';
  return (labels.length === 1 ? labels[0] : labels.slice(0, -1).join(', ') + ' and ' + labels[labels.length - 1]) + ' accounts';
}

// ── Balance, value, net worth ─────────────────────────────────────────────────

// Every row of the transactions tab, deleted ones included (callers pass them
// through liveRows_). Read once per data version; a handler that writes a
// transaction calls forgetTransactions_ before it reads balances again.
function readTransactions_() {
  return accountMemo_('transactions', function() { return sheetToObjects(transactionsSheet_()); });
}

function forgetTransactions_() {
  delete ACCOUNT_MEMO_.transactions;
}

// When the account's earliest transaction happened (wall time), or ''.
function firstTransactionAt_(account) {
  const id = String(account.id);
  let first = '';
  liveRows_(readTransactions_()).forEach(function(row) {
    if (String(row.to_account_id) !== id && String(row.from_account_id) !== id) return;
    const at = wallTimeText_(row.occurred_at);
    if (at !== '' && (first === '' || at < first)) first = at;
  });
  return first;
}

// opening_balance + everything received − everything sent, over transactions
// that are not deleted. One formula for every type of account.
// Once a sync has moved older history out of the sheet, the same sum starts
// from the account's checkpoint instead (window-core.gs), with the same result.
function balanceOf_(account) {
  return balanceUsing_(account, readCheckpoints_().byAccount);
}

function hasTransactions_(account) {
  const id = String(account.id);
  return liveRows_(readTransactions_()).some(function(row) {
    return String(row.to_account_id) === id || String(row.from_account_id) === id;
  });
}

// Whether a goal or a checked statement names the account. Both keep its currency
// with their amounts, and PostgreSQL holds the two together (migration 0017),
// so deleted ones count too: they are copied like any other row.
function isNamed_(account) {
  const named = accountMemo_('named', function() {
    const ids = {};
    [GOALS_SHEET, RECONCILIATIONS_SHEET].forEach(function(name) {
      const sheet = existingSheet_(name);
      if (sheet !== null) sheetToObjects(sheet).forEach(function(row) { ids[textOf_(row.account_id)] = true; });
    });
    return ids;
  });
  return Object.prototype.hasOwnProperty.call(named, String(account.id));
}

// Valuations by account, each list oldest first.
function valuationIndex_() {
  return accountMemo_('valuations', function() {
    const index = {};
    liveRows_(sheetToObjects(valuationsSheet_())).forEach(function(row) {
      const entry = { valued_on: dayText_(row.valued_on), value: Number(row.value) };
      const id = String(row.account_id);
      if (entry.valued_on === '' || !Number.isFinite(entry.value)) return;
      if (!Object.prototype.hasOwnProperty.call(index, id)) index[id] = [];
      index[id].push(entry);
    });
    Object.keys(index).forEach(function(id) {
      index[id].sort(function(a, b) { return a.valued_on < b.valued_on ? -1 : a.valued_on > b.valued_on ? 1 : 0; });
    });
    return index;
  });
}

// The latest valuation of an investment on or before `date` (any date when it
// is left out), or null. Other types of account are never valued.
function latestValuation_(account, date) {
  if (accountTypeKey_(account) !== INVESTMENT_TYPE) return null;
  const rows = valuationIndex_()[String(account.id)];
  if (rows === undefined) return null;
  const day = dayText_(date);
  for (let i = rows.length - 1; i >= 0; i--) {
    if (day === '' || rows[i].valued_on <= day) return rows[i];
  }
  return null;
}

// What the account is worth, in its own currency, before the ownership share.
function valueOf_(account, date) {
  const valuation = latestValuation_(account, date);
  return valuation === null ? balanceOf_(account) : valuedAt_(account, valuation);
}

// What a valued account is worth: the valuation, plus what was paid in and
// less what was taken out on the days after it. Money added since the last
// valuation is still there; without this it would vanish from net worth
// until the next valuation is typed.
// Movements between the valuation and the cut-off have left the sheet; the
// local job writes their sum in the `valuation-carry` report at every sync.
// The report says which cut-off it was made for: it stands for every day
// before that one, and the sheet's own rows are counted from that day on. So
// the figure stays right while a run is half done (the checkpoint moved, the
// older rows not yet removed, the report not yet replaced).
function valuedAt_(account, valuation) {
  const id = String(account.id);
  const carry = valuationCarry_(id, valuation.valued_on);
  let moved = carry.moved;
  liveRows_(readTransactions_()).forEach(function(row) {
    const to = String(row.to_account_id) === id, sent = String(row.from_account_id) === id;
    if (!to && !sent) return;
    const day = transactionDay_(row);
    if (day <= valuation.valued_on || (carry.before !== '' && day < carry.before)) return;
    if (to) moved += Number(row.to_amount) || 0;
    if (sent) moved -= Number(row.from_amount) || 0;
  });
  return roundMoney_(valuation.value + moved);
}

// What moved on an account after `valuedOn` and before the cut-off the local
// job's report was made for: { before: that cut-off, moved }. The report
// carries the figure for the account's latest valuation before the cut-off
// (`valued_on`, `moved`) and for each one before that (`earlier`, by day), so
// when the latest is deleted in the sheet the one before it is still right
// without waiting for a sync. { before: '', moved: 0 } when there is no
// report, or it has nothing for this valuation: every row the sheet holds
// after the valuation then counts.
function valuationCarry_(accountId, valuedOn) {
  const none = { before: '', moved: 0 };
  const report = reportOf_(REPORT_VALUATION_CARRY, REPORT_PERIOD_ALL);
  if (report === null || !isPlainObject_(report.payload.accounts)) return none;
  const cutoff = textOf_(report.payload.cutoff);
  const entry = report.payload.accounts[accountId];
  if (cleanDay_(cutoff) === '' || !isPlainObject_(entry)) return none;
  let carried;
  if (textOf_(entry.valued_on) === valuedOn) carried = entry.moved;
  else if (isPlainObject_(entry.earlier) && Object.prototype.hasOwnProperty.call(entry.earlier, valuedOn)) carried = entry.earlier[valuedOn];
  else return none;
  const moved = reportAmount_(carried);
  return moved === null ? none : { before: cutoff, moved: moved };
}

// Your share of the account's value, in the display currency at `date`,
// rounded to the penny before it is added to anything: half of an odd penny,
// or a converted amount, is not a whole number of pence, and a total of such
// parts rounds differently depending on the order they are added in. Home,
// Accounts and the job's net-worth report each add in their own order, and
// must show one figure. Throws `no_rate` when the conversion has no rate, as
// convert_ does.
function netWorthContribution_(account, date, displayCurrency) {
  const display = displayCurrency === undefined ? settingValue_('display_currency') : displayCurrency;
  const share = valueOf_(account, date) * ownershipOf_(account) / 100;
  return roundMoney_(convert_(share, textOf_(account.currency_code), display, date));
}

// Your share of an account, as a number. A cell that holds text (typed by hand
// in the sheet) counts as the whole account, never as "not a number": no
// figure made from it can be NaN, and the sheet check says which row it is
// (sheet-check.gs, 0.51). Every number is used as it is, as before and as the
// job reads it from Postgres (jobs/views/figures.py): an empty cell is 0.
function ownershipOf_(account) {
  const share = Number(account.ownership_percent);
  return Number.isFinite(share) ? share : 100;
}

// ── Mutations ─────────────────────────────────────────────────────────────────

// Why an account's start cannot change once a checkpoint stands in for its
// older history: the checkpoint was worked out from it.
const CHECKPOINTED_ACCOUNT_TEXT = 'Fixed: older history has left the sheet. To correct the balance, record an adjustment dated today.';

function accountContext_(accounts) {
  return { accounts: accounts, subtypes: subtypeIndex_(), currencies: activeCurrencies_(), today: todayText_(), inUse: false, checkpointed: false, firstTransactionAt: '' };
}

function findAccount_(accounts, id) {
  const wanted = textOf_(id);
  if (wanted === '') return undefined;
  return accounts.find(function(row) { return String(row.id) === wanted; });
}

function hasAnyTerm_(terms) {
  return Object.keys(terms).some(function(key) { return terms[key] !== ''; });
}

// The rows a new account is stored as, stamped and not yet written: `account`,
// and `terms` (null when it has none). `checked` is what validateAccount_
// returned. Shared by create_account and the import of an accounts file
// (import-table-rows.gs), so an account is stored one way only.
function newAccountRows_(checked) {
  const account = stampCreate_(Object.assign({ opened_on: '', closed_on: '', notes: '', is_active: true, project_id: '' }, checked.account));
  return { account: account, terms: hasAnyTerm_(checked.terms) ? stampCreate_(Object.assign({ account_id: account.id }, checked.terms)) : null };
}

function createAccount_(body) {
  const request = requestIdOf_(body);
  if (request.ok !== true) return request;
  const recalled = recalledRequest_('create_account', request.id);
  if (recalled !== null) return recalled;
  const accounts = readAccounts_();
  const checked = validateAccount_(body, null, accountContext_(accounts));
  if (checked.ok !== true) return checked;

  const made = newAccountRows_(checked);
  const row = made.account;
  appendObject_(accountsSheet_(), row);
  const withTerms = made.terms !== null;
  if (withTerms) appendObject_(termsSheet_(), made.terms);
  console.log('createAccount_: id=' + row.id + ' terms=' + withTerms);
  rememberRequest_('create_account', request.id, { id: row.id });
  return { ok: true, data: { id: row.id, message: accountWords_().added_text } };
}

function updateAccount_(body) {
  const accounts = readAccounts_();
  const row = findAccount_(accounts, body.id);
  if (row === undefined) return { ok: false, error: 'account_not_found' };
  if (!isActive_(row)) return { ok: false, error: 'account_closed' };
  const stale = checkFresh_(row, body.updated_at);
  if (stale !== null) return stale;
  const context = accountContext_(accounts);
  // An account whose older history has left the sheet is in use even when no
  // transaction of the window names it.
  context.checkpointed = hasCheckpoint_(row);
  context.inUse = hasTransactions_(row) || context.checkpointed || isNamed_(row);
  context.firstTransactionAt = firstTransactionAt_(row);
  const checked = validateAccount_(body, row, context);
  if (checked.ok !== true) return checked;

  writeObject_(accountsSheet_(), stampUpdate_(Object.assign(row, checked.account)));
  // At most one terms row per account: it is changed in place once it exists.
  const termsSheet = termsSheet_();
  const termsRow = liveRows_(sheetToObjects(termsSheet)).find(function(r) { return String(r.account_id) === String(row.id); });
  if (termsRow !== undefined) {
    if (Object.keys(checked.terms).length > 0) writeObject_(termsSheet, stampUpdate_(Object.assign(termsRow, checked.terms)));
  } else if (hasAnyTerm_(checked.terms)) {
    appendObject_(termsSheet, stampCreate_(Object.assign({ account_id: row.id }, checked.terms)));
  }
  console.log('updateAccount_: id=' + row.id);
  return { ok: true, data: { id: row.id, message: accountWords_().saved_text } };
}

// Why an open account cannot be closed now, as the refusal close_account
// answers with, or null when it can. An account is closed only at a balance
// of zero, so a debt cannot vanish from net worth. The Accounts screen is told
// the same thing with the row (view_accounts), before anything is asked.
function closeRefusal_(row, today, money) {
  const balance = balanceOf_(row);
  if (balance !== 0) {
    return {
      ok: false, error: 'account_not_settled',
      message: textOf_(row.name) + ' still has a balance of ' + money(balance, textOf_(row.currency_code)) + '. Bring it to zero before closing.',
    };
  }
  // An investment is worth its valuation, not its balance: both are zero
  // before it can be closed, or its value would leave net worth unrecorded.
  const value = valueOf_(row, today);
  if (value !== 0) {
    return {
      ok: false, error: 'account_still_valued',
      message: textOf_(row.name) + ' is still valued at ' + money(value, textOf_(row.currency_code)) + '. Add a valuation of 0 dated today before closing it.',
    };
  }
  return null;
}

// An account is never deleted. It is closed, and only at a balance of zero
// (closeRefusal_). A closed account can be opened again (reopen_account).
function closeAccount_(body) {
  const row = findAccount_(readAccounts_(), body.id);
  if (row === undefined) return { ok: false, error: 'account_not_found' };
  if (!isActive_(row)) return { ok: false, error: 'account_closed' };
  const stale = checkFresh_(row, body.updated_at);
  if (stale !== null) return stale;
  const refusal = closeRefusal_(row, todayText_(), moneyFormatter_());
  if (refusal !== null) return refusal;
  row.is_active = false;
  row.closed_on = todayText_();
  writeObject_(accountsSheet_(), stampUpdate_(row));
  console.log('closeAccount_: id=' + row.id);
  return { ok: true, data: { id: row.id, closed_on: row.closed_on, message: textOf_(row.name) + ' is closed. Its history stays.' } };
}

// Why a closed account cannot be opened again now, as the refusal
// reopen_account answers with, or null when it can: its type must still be in
// the lists, and no open account may have taken its name meanwhile.
// `accounts` are the live rows, `subtypes` subtypeIndex_().
function reopenRefusal_(row, accounts, subtypes) {
  if (!Object.prototype.hasOwnProperty.call(subtypes, textOf_(row.subtype_key))) {
    return { ok: false, error: 'account_subtype_invalid', message: 'The type of ' + textOf_(row.name) + ' is no longer in the lists, so it cannot be reopened.' };
  }
  const name = textOf_(row.name).toLowerCase();
  const taken = accounts.some(function(other) { return isActive_(other) && String(other.id) !== String(row.id) && textOf_(other.name).toLowerCase() === name; });
  if (taken) {
    return { ok: false, error: 'account_name_taken', message: 'An open account is now called ' + textOf_(row.name) + '. Rename that one first, then reopen this one.' };
  }
  return null;
}

// Opens a closed account again: it is back in net worth, on Accounts and on
// every form, with the history it always had.
function reopenAccount_(body) {
  const accounts = readAccounts_();
  const row = findAccount_(accounts, body.id);
  if (row === undefined) return { ok: false, error: 'account_not_found' };
  if (isActive_(row)) return { ok: false, error: 'account_not_closed' };
  const stale = checkFresh_(row, body.updated_at);
  if (stale !== null) return stale;
  const refusal = reopenRefusal_(row, accounts, subtypeIndex_());
  if (refusal !== null) return refusal;
  row.is_active = true;
  row.closed_on = '';
  writeObject_(accountsSheet_(), stampUpdate_(row));
  console.log('reopenAccount_: id=' + row.id);
  return { ok: true, data: { id: row.id, message: textOf_(row.name) + ' is open again.' } };
}

// A valuation is a dated statement of worth: a new day is a new row and old
// rows are kept. One row per account and day, so a second valuation for a day
// already there corrects that row.
function createValuation_(body) {
  const account = findAccount_(readAccounts_(), body.account_id);
  const checked = validateValuation_(body, account, { subtypes: subtypeIndex_(), today: todayText_() });
  if (checked.ok !== true) return checked;

  const sheet = valuationsSheet_();
  const sameDay = liveRows_(sheetToObjects(sheet)).find(function(row) {
    return String(row.account_id) === checked.valuation.account_id && dayText_(row.valued_on) === checked.valuation.valued_on;
  });
  // A new valuation dated in frozen history is refused: what moved between
  // that day and the cut-off has left the sheet, so its value today could
  // not be worked out. Correcting the amount of one that is there is fine.
  const cutoff = currentCutoff_();
  if (sameDay === undefined && cutoff !== '' && checked.valuation.valued_on < cutoff) {
    return { ok: false, error: 'valuation_frozen',
      message: 'A new valuation cannot be dated before ' + cutoffLabel_(cutoff) + ': that history has left the sheet. Enter what it is worth on a later day.' };
  }
  let id;
  if (sameDay === undefined) id = appendObject_(sheet, stampCreate_(checked.valuation)).id;
  else id = writeObject_(sheet, stampUpdate_(Object.assign(sameDay, checked.valuation))).id;
  console.log('createValuation_: account_id=' + checked.valuation.account_id + ' replaced=' + (sameDay !== undefined));
  return { ok: true, data: { id: id, message: accountWords_().valued_text } };
}
