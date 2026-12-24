// =============================================================================
// LEDGER — Accounts: the three tabs, the balance and net-worth functions every
// later screen uses, the four mutations and the Accounts screen's payload.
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
  const share = valueOf_(account, date) * Number(account.ownership_percent) / 100;
  return roundMoney_(convert_(share, textOf_(account.currency_code), display, date));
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

function createAccount_(body) {
  const request = requestIdOf_(body);
  if (request.ok !== true) return request;
  const recalled = recalledRequest_('create_account', request.id);
  if (recalled !== null) return recalled;
  const accounts = readAccounts_();
  const checked = validateAccount_(body, null, accountContext_(accounts));
  if (checked.ok !== true) return checked;

  const row = stampCreate_(Object.assign({ opened_on: '', closed_on: '', notes: '', is_active: true }, checked.account));
  appendObject_(accountsSheet_(), row);
  const withTerms = hasAnyTerm_(checked.terms);
  if (withTerms) appendObject_(termsSheet_(), stampCreate_(Object.assign({ account_id: row.id }, checked.terms)));
  console.log('createAccount_: id=' + row.id + ' terms=' + withTerms);
  rememberRequest_('create_account', request.id, { id: row.id });
  return { ok: true, data: { id: row.id, message: 'Account added.' } };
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
  context.inUse = hasTransactions_(row) || context.checkpointed;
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
  return { ok: true, data: { id: row.id } };
}

// An account is never deleted. It is closed, and only at a balance of zero, so
// a debt cannot vanish from net worth.
function closeAccount_(body) {
  const row = findAccount_(readAccounts_(), body.id);
  if (row === undefined) return { ok: false, error: 'account_not_found' };
  if (!isActive_(row)) return { ok: false, error: 'account_closed' };
  const stale = checkFresh_(row, body.updated_at);
  if (stale !== null) return stale;
  const balance = balanceOf_(row);
  if (balance !== 0) {
    return {
      ok: false, error: 'account_not_settled',
      message: textOf_(row.name) + ' still has a balance of ' + moneyFormatter_()(balance, textOf_(row.currency_code)) + '. Bring it to zero before closing.',
    };
  }
  // An investment is worth its valuation, not its balance: both are zero
  // before it can be closed, or its value would leave net worth unrecorded.
  const value = valueOf_(row, todayText_());
  if (value !== 0) {
    return {
      ok: false, error: 'account_still_valued',
      message: textOf_(row.name) + ' is still valued at ' + moneyFormatter_()(value, textOf_(row.currency_code)) + '. Add a valuation of 0 dated today before closing it.',
    };
  }
  row.is_active = false;
  row.closed_on = todayText_();
  writeObject_(accountsSheet_(), stampUpdate_(row));
  console.log('closeAccount_: id=' + row.id);
  return { ok: true, data: { id: row.id, closed_on: row.closed_on } };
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
  return { ok: true, data: { id: id } };
}

// ── get_options, view_categories: what they need from accounts ────────────────

// Active accounts for forms, in account-type order, then by name.
function accountOptions_() {
  const subtypes = subtypeIndex_();
  const order = function(row) {
    const subtype = subtypes[textOf_(row.subtype_key)];
    return subtype === undefined ? 9999 : Number(subtype.sort_order);
  };
  return readAccounts_().filter(isActive_).sort(function(a, b) {
    return order(a) - order(b) || textOf_(a.name).toLowerCase().localeCompare(textOf_(b.name).toLowerCase());
  }).map(function(row) {
    return { id: String(row.id), name: textOf_(row.name), subtype_key: textOf_(row.subtype_key), currency_code: textOf_(row.currency_code) };
  });
}

// Ids of the accounts a scope allows: active, with a subtype in the scope.
function eligibleAccountIds_(scope, accounts) {
  return accounts.filter(function(account) { return scope.subtype_keys.indexOf(account.subtype_key) !== -1; })
    .map(function(account) { return account.id; });
}

// Everything the account form draws: its lists, which terms each subtype
// shows, the hints and the values a new account starts with.
function accountFormOptions_(typeRows, currencyRows, accounts) {
  const guide = termGuide_();
  const types = [];
  typeRows.forEach(function(row) {
    const typeKey = textOf_(row.type_key);
    let type = types.find(function(t) { return t.type_key === typeKey; });
    if (type === undefined) {
      type = { type_key: typeKey, type_value: textOf_(row.type_value), opening_hint: openingHint_(typeKey), subtypes: [] };
      types.push(type);
    }
    const subtypeKey = textOf_(row.subtype_key);
    type.subtypes.push({
      subtype_key: subtypeKey,
      subtype_value: textOf_(row.subtype_value),
      term_fields: Object.prototype.hasOwnProperty.call(guide, subtypeKey) ? guide[subtypeKey] : [],
    });
  });
  const currencies = currencyRows.filter(function(row) { return textOf_(row.currency_code) !== GOLD_CODE; }).map(function(row) {
    return { value: textOf_(row.currency_code), label: textOf_(row.currency_code) + ' \u00b7 ' + textOf_(row.currency_value) };
  });
  const display = settingValue_('display_currency');
  const unset = { value: '', label: 'Not set' };
  const termFields = termFieldDefs_().map(function(field) {
    const out = { key: field.key, label: field.label, input: field.input };
    if (field.key === 'rate_type') {
      out.options = [unset].concat(RATE_TYPE_VALUES.map(function(v) { return { value: v, label: v.charAt(0).toUpperCase() + v.slice(1) }; }));
    }
    if (field.key === 'linked_account_id') {
      out.options = [unset].concat(accounts.filter(function(a) { return a.subtype_key === PROPERTY_SUBTYPE; })
        .map(function(a) { return { value: a.id, label: a.name }; }));
    }
    return out;
  });
  return {
    types: types,
    currencies: currencies,
    term_fields: termFields,
    terms_hint: 'Optional. The monthly payment is not here: it is set on Recurring.',
    tracking_hint: 'The day the opening balance was true.',
    ownership_hint: '100 unless jointly owned or owed.',
    defaults: {
      subtype_key: types.length > 0 && types[0].subtypes.length > 0 ? types[0].subtypes[0].subtype_key : '',
      currency_code: currencies.some(function(c) { return c.value === display; }) ? display : (currencies.length > 0 ? currencies[0].value : ''),
      ownership_percent: '100',
      opening_balance: '0',
    },
  };
}

// ── view_accounts ─────────────────────────────────────────────────────────────

// "1 Sep 2026"
function shortDay_(day) {
  return dayLabel_(day).split(' ').slice(1).join(' ');
}

// A stored number as the text a form field holds.
function fieldText_(value) {
  return textOf_(value) === '' ? '' : String(Number(value));
}

// Not cached: it depends on today and on the latest rates.
function viewAccounts_() {
  const settings = readSettings_();
  const display = settings.display_currency;
  const today = Utilities.formatDate(new Date(), settings.home_timezone, 'yyyy-MM-dd');
  const money = moneyFormatter_();
  const subtypes = subtypeIndex_();
  const typeRows = bySortOrder_(readLookup_('account_types'));
  const actions = accountActions_();

  const termsOf = {};
  liveRows_(sheetToObjects(termsSheet_())).forEach(function(row) { termsOf[String(row.account_id)] = row; });

  const groups = [];
  typeRows.forEach(function(row) {
    const key = textOf_(row.type_key);
    if (!groups.some(function(group) { return group.type_key === key; })) {
      groups.push({ type_key: key, type_value: textOf_(row.type_value), sum: 0, empty_text: 'None yet.', accounts: [] });
    }
  });

  const noRate = {};
  let count = 0;
  const order = function(row) { const s = subtypes[textOf_(row.subtype_key)]; return s === undefined ? 9999 : Number(s.sort_order); };
  readAccounts_().filter(isActive_).sort(function(a, b) {
    return order(a) - order(b) || textOf_(a.name).toLowerCase().localeCompare(textOf_(b.name).toLowerCase());
  }).forEach(function(row) {
    const subtype = subtypes[textOf_(row.subtype_key)];
    const typeKey = accountTypeKey_(row);
    const group = groups.find(function(g) { return g.type_key === typeKey; });
    if (subtype === undefined || group === undefined) return;   // its subtype was removed from the sheet

    const currency = textOf_(row.currency_code);
    const share = Number(row.ownership_percent);
    const balance = balanceOf_(row);
    const valuation = latestValuation_(row, today);
    const value = valuation === null ? balance : valuedAt_(row, valuation);
    const terms = Object.prototype.hasOwnProperty.call(termsOf, String(row.id)) ? termsOf[String(row.id)] : null;
    const limit = terms === null || textOf_(terms.credit_limit) === '' ? null : Number(terms.credit_limit);

    let contribution = null;
    try { contribution = netWorthContribution_(row, today, display); }
    catch (error) { if (error.message !== 'no_rate') throw error; noRate[currency] = true; }
    if (contribution !== null) group.sum += contribution;

    const flags = [];
    if (share < 100) flags.push({ key: 'joint', label: fieldText_(share) + '% yours', tone: '' });
    if (typeKey === LIABILITY_TYPE && balance > 0) flags.push({ key: 'above_zero', label: 'Above zero', tone: 'warn' });
    if (typeKey === CASH_BANK_TYPE && balance < 0) flags.push({ key: 'negative', label: 'Negative', tone: 'warn' });
    if (limit !== null && -balance > limit) flags.push({ key: 'over_limit', label: 'Over limit', tone: 'warn' });

    const inDisplay = currency === display && share >= 100 ? ''
      : contribution === null ? 'no rate for ' + currency + ' yet'
      : money(contribution, display, 0) + (currency === display ? ' yours' : ' in ' + display);
    const gain = valuation === null ? 0 : roundMoney_(value - balance);
    const line = [textOf_(row.institution), textOf_(subtype.subtype_value)];
    if (valuation !== null) {
      line.push('valued ' + shortDay_(valuation.valued_on));
      if (gain !== 0) line.push((gain > 0 ? 'gain ' : 'loss ') + money(Math.abs(gain), currency, 0));
      if (inDisplay !== '') line.push(inDisplay);
    }

    const reconcile = reconcileStatus_(row, money);
    const checkpointed = hasCheckpoint_(row);
    const inUse = hasTransactions_(row) || checkpointed;
    const formTerms = {};
    TERMS_COLUMNS.forEach(function(key) {
      if (key === 'account_id') return;
      const stored = terms === null ? '' : terms[key];
      formTerms[key] = key === 'end_on' ? dayText_(stored) : (key === 'rate_type' || key === 'linked_account_id') ? textOf_(stored) : fieldText_(stored);
    });

    count++;
    group.accounts.push({
      id:            String(row.id),
      updated_at:    isoText_(row.updated_at),
      name:          textOf_(row.name),
      line:          line.filter(function(part) { return part !== ''; }).join(' \u00b7 '),
      icon:          textOf_(subtype.icon),
      currency_code: currency,
      balance:       amountText_(balance),
      value:         amountText_(value),
      value_text:    money(value, currency),
      small_text:    valuation !== null ? 'paid in ' + money(balance, currency, 0) : inDisplay,
      gain:          valuation === null ? '' : amountText_(gain),
      contribution:  contribution === null ? '' : amountText_(contribution),
      flags:         flags,
      // Its latest reconciliation: null, or { tone, text } (reconcile-core.gs).
      reconcile:     reconcile === null ? null : { tone: reconcile.tone, text: reconcile.text },
      alert:         flags.some(function(flag) { return flag.key === 'negative' || flag.key === 'over_limit'; }),
      actions:       actions.filter(function(action) { return action.types.indexOf(typeKey) !== -1; }).map(function(action) { return action.key; }),
      locked_fields: checkpointed ? ['subtype_key', 'currency_code', 'tracking_from', 'opening_balance'] : inUse ? ['subtype_key', 'currency_code'] : [],
      locked_reason: checkpointed ? CHECKPOINTED_ACCOUNT_TEXT : inUse ? 'Fixed: this account has transactions.' : '',
      form: {
        name:              textOf_(row.name),
        institution:       textOf_(row.institution),
        subtype_key:       textOf_(row.subtype_key),
        subtype_value:     textOf_(subtype.subtype_value),
        currency_code:     currency,
        ownership_percent: fieldText_(row.ownership_percent),
        tracking_from:     dayText_(row.tracking_from),
        opening_balance:   fieldText_(row.opening_balance),
        terms:             formTerms,
      },
    });
  });

  let netWorth = 0;
  groups.forEach(function(group) { netWorth += group.sum; });
  const missing = Object.keys(noRate);
  return {
    ok: true,
    data: {
      display_currency: display,
      today:            today,
      count:            count,
      empty_text:       'No accounts yet. Add the first one to see what you own and what you owe.',
      net_worth:        { label: 'Net worth today', amount: amountText_(netWorth), text: money(netWorth, display, 0) },
      note:             missing.length === 0 ? '' : 'There is no exchange rate for ' + missing.join(', ') + ' yet, so those accounts are left out of the totals. Fetch today\u2019s rates in Settings.',
      actions:          actions.map(function(action) {
        const out = { key: action.key, label: action.label, icon: action.icon };
        if (action.section !== undefined) out.section = action.section;
        return out;
      }),
      // The earliest day a new valuation takes: the cut-off once history has
      // left the sheet, else the app's first day. The date field starts there.
      valuation_form:   {
        date_label: 'Valued on', value_label: 'Worth today',
        earliest_on: currentCutoff_() === '' ? EARLIEST_DAY : currentCutoff_(),
        hint: currentCutoff_() === '' ? '' : 'On or after ' + cutoffLabel_(currentCutoff_()) + ': earlier history has left the sheet.',
      },
      groups:           groups.map(function(group) {
        return {
          type_key:    group.type_key,
          type_value:  group.type_value,
          total:       amountText_(group.sum),
          total_text:  money(group.sum, display, 0),
          empty_text:  group.empty_text,
          accounts:    group.accounts,
        };
      }),
    },
  };
}

// ── check_balances ────────────────────────────────────────────────────────────

// Every account's balance as the sheet works it out, as exact decimal text.
// The local sync job compares these with the balances it computes in Postgres
// (Verify). Closed accounts are included; deleted ones are not.
function checkBalances_() {
  return {
    ok: true,
    data: {
      balances: readAccounts_().map(function(account) {
        return { account_id: textOf_(account.id), balance: amountText_(balanceOf_(account)) };
      }),
    },
  };
}
