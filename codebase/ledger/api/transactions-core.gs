// =============================================================================
// LEDGER — Transactions: the tab, create_transaction, the month list and the
// Transactions screen's payload, and what the add form needs from get_options.
// =============================================================================

function transactionsSheet_() {
  return getOrCreateSheet(TRANSACTIONS_SHEET, TRANSACTION_COLUMNS, { keyColumns: TRANSACTION_KEY_COLUMNS });
}

// Live category rows by subcategory_key, retired ones included.
function categoryIndex_() {
  const index = {};
  readLookup_('categories').forEach(function(row) { index[textOf_(row.subcategory_key)] = row; });
  return index;
}

// Subtype keys by scope_key.
function scopeMembers_() {
  const members = {};
  readLookup_('account_scopes').forEach(function(row) {
    const key = textOf_(row.scope_key);
    if (!Object.prototype.hasOwnProperty.call(members, key)) members[key] = [];
    members[key].push(textOf_(row.subtype_key));
  });
  return members;
}

// credit_limit by account id, for the accounts that have one.
function creditLimits_() {
  const limits = {};
  liveRows_(sheetToObjects(termsSheet_())).forEach(function(row) {
    if (textOf_(row.credit_limit) !== '' && Number.isFinite(Number(row.credit_limit))) limits[String(row.account_id)] = Number(row.credit_limit);
  });
  return limits;
}

// ── create_transaction ────────────────────────────────────────────────────────

function createTransaction_(body) {
  const accounts = readAccounts_();
  const checked = validateTransaction_(body, {
    categories: categoryIndex_(), scopes: scopeMembers_(), accounts: accounts,
    homeTimezone: settingValue_('home_timezone'), now: new Date(),
  });
  if (checked.ok !== true) return checked;

  const row = stampCreate_(Object.assign({ payee_id: '', recurring_id: '' }, checked.transaction));
  appendObject_(transactionsSheet_(), row);
  forgetTransactions_();

  // The new balance of each account touched, and what is worth a second look:
  // a debt that money went into and is now above zero; an account that money
  // left and is now past its credit limit.
  const money = moneyFormatter_();
  const limits = creditLimits_();
  const texts = transactionWarnings_();
  const balances = [];
  const warnings = [];
  const sentences = [];
  [['from', checked.from], ['to', checked.to]].forEach(function(pair) {
    const side = pair[0], account = pair[1];
    if (account === null) return;
    const id = String(account.id);
    const balance = balanceOf_(account);
    const text = money(balance, textOf_(account.currency_code));
    balances.push({ account_id: id, name: textOf_(account.name), balance: amountText_(balance), balance_text: text });
    sentences.push(textOf_(account.name) + ' is now ' + text + '.');
    if (side === 'to' && accountTypeKey_(account) === LIABILITY_TYPE && balance > 0) warnings.push('liability_above_zero');
    if (side === 'from' && Object.prototype.hasOwnProperty.call(limits, id) && -balance > limits[id]) warnings.push('over_credit_limit');
  });

  console.log('createTransaction_: id=' + row.id + ' warnings=' + warnings.length);
  return {
    ok: true,
    data: {
      id: row.id,
      transaction: {
        id: row.id, created_at: row.created_at, updated_at: row.updated_at,
        occurred_at: row.occurred_at, timezone: row.timezone, subcategory_key: row.subcategory_key,
        from_account_id: row.from_account_id, from_amount: row.from_amount === '' ? '' : amountText_(row.from_amount),
        to_account_id: row.to_account_id, to_amount: row.to_amount === '' ? '' : amountText_(row.to_amount),
        description: row.description,
      },
      month: row.occurred_at.slice(0, 7),
      balances: balances,
      warnings: warnings,
      message: 'Saved. ' + sentences.join(' '),
      warning_text: warnings.map(function(code) { return texts[code]; }).join(' '),
    },
  };
}

// ── get_options: the add form ─────────────────────────────────────────────────

// Everything the add form draws. `categories` are the active rows in list
// order, `scopes` the resolved scopes with their eligible account ids,
// `accounts` the active accounts. Each subcategory carries the accounts its
// two sides may use, so the form never decides eligibility.
function addFormOptions_(categories, scopes, accounts) {
  const scopeOf = {};
  scopes.forEach(function(scope) { scopeOf[scope.scope_key] = scope; });
  const subtypes = subtypeIndex_();
  const subtypeName = function(key) { return Object.prototype.hasOwnProperty.call(subtypes, key) ? textOf_(subtypes[key].subtype_value) : key; };
  const icons = kindIcons_();
  const rules = kindRules_();

  // When each subcategory was last recorded.
  const lastUsed = {};
  liveRows_(readTransactions_()).forEach(function(row) {
    const key = textOf_(row.subcategory_key), at = isoText_(row.created_at);
    if (!Object.prototype.hasOwnProperty.call(lastUsed, key) || at > lastUsed[key]) lastUsed[key] = at;
  });

  const side = function(label, scopeKey) {
    if (scopeKey === '' || !Object.prototype.hasOwnProperty.call(scopeOf, scopeKey)) return null;
    const scope = scopeOf[scopeKey];
    return {
      label: label,
      account_ids: scope.account_ids,
      hint: scope.scope_value + ': ' + scope.subtype_keys.map(subtypeName).join(', ') + '.',
      empty_text: 'You have no account of this kind yet.',
    };
  };

  const kinds = [];
  let rows = [];
  ADD_FORM_KINDS.forEach(function(kindKey) {
    const ofKind = categories.filter(function(row) { return textOf_(row.kind_key) === kindKey; });
    if (ofKind.length === 0) return;
    kinds.push({ kind_key: kindKey, kind_value: textOf_(ofKind[0].kind_value), icon: icons[kindKey] });
    // Recently used first, then the rest in list order.
    const recent = ofKind.filter(function(row) { return Object.prototype.hasOwnProperty.call(lastUsed, textOf_(row.subcategory_key)); })
      .sort(function(a, b) { const x = lastUsed[textOf_(a.subcategory_key)], y = lastUsed[textOf_(b.subcategory_key)]; return x < y ? 1 : x > y ? -1 : 0; })
      .slice(0, RECENT_SUBCATEGORIES);
    rows = rows.concat(recent, ofKind.filter(function(row) { return recent.indexOf(row) === -1; }));
  });

  return {
    kinds: kinds,
    default_kind: kinds.some(function(kind) { return kind.kind_key === ADD_FORM_DEFAULT_KIND; }) ? ADD_FORM_DEFAULT_KIND : (kinds.length > 0 ? kinds[0].kind_key : ''),
    categories: rows.map(function(row) {
      const labels = sideLabels_(textOf_(row.kind_key));
      return {
        subcategory_key:   textOf_(row.subcategory_key),
        subcategory_value: textOf_(row.subcategory_value),
        category_key:      textOf_(row.category_key),
        category_value:    textOf_(row.category_value),
        kind_key:          textOf_(row.kind_key),
        kind_value:        textOf_(row.kind_value),
        necessity:         textOf_(row.necessity),
        description:       textOf_(row.description),
        icon:              textOf_(row.icon),
        from:              side(labels.from, textOf_(row.from_scope_key)),
        to:                side(labels.to, textOf_(row.to_scope_key)),
        rule_text:         Object.prototype.hasOwnProperty.call(rules, textOf_(row.kind_key)) ? rules[textOf_(row.kind_key)] : '',
      };
    }),
    accounts: accounts.map(function(account) {
      return {
        id: account.id,
        label: account.name + ' \u00b7 ' + subtypeName(account.subtype_key) + ' \u00b7 ' + account.currency_code,
        amount_label: 'Amount (' + account.currency_code + ')',
        // A transfer between two currencies asks for both amounts.
        currency_code:  account.currency_code,
        sent_label:     'Amount sent (' + account.currency_code + ')',
        received_label: 'Amount received (' + account.currency_code + ')',
      };
    }),
    amount_label: 'Amount',
    // Shown under the second amount: a hint about what was typed, never stored.
    rate_text: 'Implied rate: 1 {from} = {rate} {to}',
    rate_hint: 'Enter both amounts as they really were. No rate is stored.',
    other_empty_text: 'You have no second account of this kind yet.',
    timezone: settingValue_('home_timezone'),
    empty_text: 'The category lists have not been set up yet. Set them up on Categories first.',
    accounts_link: 'Add an account',
  };
}

// ── view_months ───────────────────────────────────────────────────────────────

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// 'yyyy-MM' as { month, label: 'December 2026', short_label: 'Dec 2026' }.
function monthOption_(month) {
  const name = MONTH_NAMES[Number(month.slice(5, 7)) - 1];
  return { month: month, label: name + ' ' + month.slice(0, 4), short_label: name.slice(0, 3) + ' ' + month.slice(0, 4) };
}

function isMonth_(value) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(textOf_(value));
}

function currentMonth_() {
  return todayText_().slice(0, 7);
}

// The months that have transactions, newest first, for the month picker. The
// current month is always there, so the picker has somewhere to stand.
// Not cached: it depends on today.
function viewMonths_() {
  const current = currentMonth_();
  const seen = {};
  seen[current] = true;
  liveRows_(readTransactions_()).forEach(function(row) {
    const month = wallTimeText_(row.occurred_at).slice(0, 7);
    if (isMonth_(month)) seen[month] = true;
  });
  return { ok: true, data: { current: current, months: Object.keys(seen).sort().reverse().map(monthOption_) } };
}

// ── view_transactions ─────────────────────────────────────────────────────────

// One month, newest first, grouped by day, every row ready to render. A month
// is decided by occurred_at as it was written, in its own timezone: 23:30 on
// the 31st belongs to that month wherever the server is.
// Not cached: totals depend on the rates and the display currency.
function viewTransactions_(params) {
  const display = settingValue_('display_currency');
  const month = isMonth_(params.month) ? textOf_(params.month) : currentMonth_();
  const money = moneyFormatter_();
  const categories = categoryIndex_();
  const accountOf = {};
  readAccounts_().forEach(function(row) { accountOf[String(row.id)] = row; });

  const rows = liveRows_(readTransactions_()).map(function(row) {
    return { row: row, at: wallTimeText_(row.occurred_at) };
  }).filter(function(entry) {
    return entry.at.slice(0, 7) === month;
  }).sort(function(a, b) {
    if (a.at !== b.at) return a.at < b.at ? 1 : -1;
    const x = isoText_(a.row.created_at), y = isoText_(b.row.created_at);
    return x < y ? 1 : x > y ? -1 : 0;
  });

  const noRate = {};
  // An amount in the display currency at the rate on its own date, or null.
  const inDisplay = function(amount, currency, day) {
    try { return convert_(amount, currency, display, day); }
    catch (error) { if (error.message !== 'no_rate') throw error; noRate[currency] = true; return null; }
  };

  let income = 0, spending = 0;
  const days = [];
  rows.forEach(function(entry) {
    const row = entry.row;
    const day = entry.at.slice(0, 10);
    const key = textOf_(row.subcategory_key);
    const category = Object.prototype.hasOwnProperty.call(categories, key) ? categories[key] : null;
    const kind = category === null ? '' : textOf_(category.kind_key);
    const from = Object.prototype.hasOwnProperty.call(accountOf, String(row.from_account_id)) ? accountOf[String(row.from_account_id)] : null;
    const to = Object.prototype.hasOwnProperty.call(accountOf, String(row.to_account_id)) ? accountOf[String(row.to_account_id)] : null;
    const fromCurrency = from === null ? '' : textOf_(from.currency_code);
    const toCurrency = to === null ? '' : textOf_(to.currency_code);
    const fromAmount = Number(row.from_amount) || 0, toAmount = Number(row.to_amount) || 0;
    const hasFrom = textOf_(row.from_account_id) !== '', hasTo = textOf_(row.to_account_id) !== '';

    let group = days.length > 0 ? days[days.length - 1] : null;
    if (group === null || group.day !== day) {
      group = { day: day, label: dayLabel_(day).split(' ').slice(0, 3).join(' '), spent: 0, rows: [] };
      days.push(group);
    }

    if (kind === INCOME_KIND && to !== null) {
      const amount = inDisplay(toAmount, toCurrency, day);
      if (amount !== null) income += amount;
    }
    if (kind === SPENDING_KIND && from !== null) {
      const amount = inDisplay(fromAmount, fromCurrency, day);
      if (amount !== null) { spending += amount; group.spent += amount; }
    }

    // One account: money in is +, money out is −. Two accounts: no sign.
    const sign = hasFrom && hasTo ? '' : hasFrom ? '\u2212' : '+';
    const subcategory = category === null ? key : textOf_(category.subcategory_value);
    const description = textOf_(row.description);
    const accountsText = [from, to].filter(function(a) { return a !== null; }).map(function(a) { return textOf_(a.name); }).join(' \u2192 ');
    group.rows.push({
      id:          String(row.id),
      updated_at:  isoText_(row.updated_at),
      kind_key:    kind,
      icon:        category === null ? 'dot' : textOf_(category.icon),
      title:       description === '' ? subcategory : description,
      line:        (description === '' ? [accountsText] : [subcategory, accountsText]).filter(function(part) { return part !== ''; }).join(' \u00b7 '),
      amount_text: sign + (hasFrom ? money(fromAmount, fromCurrency) : money(toAmount, toCurrency)),
      small_text:  hasFrom && hasTo && fromCurrency !== toCurrency ? '\u2192 ' + money(toAmount, toCurrency) : '',
      tone:        kind === INCOME_KIND ? 'pos' : '',
    });
  });

  const missing = Object.keys(noRate);
  const count = rows.length;
  return {
    ok: true,
    data: {
      month:            month,
      month_label:      monthOption_(month).label,
      display_currency: display,
      count:            count,
      summary:          count === 0 ? '' : count + (count === 1 ? ' transaction' : ' transactions') + ' \u00b7 in ' + money(income, display, 0) + ' \u00b7 out ' + money(spending, display, 0),
      note:             missing.length === 0 ? '' : 'There is no exchange rate for ' + missing.join(', ') + ' on some of these dates, so those amounts are left out of the totals.',
      empty_text:       'Nothing recorded in ' + monthOption_(month).label + '.',
      totals: {
        income:   { amount: amountText_(income), text: money(income, display, 0) },
        spending: { amount: amountText_(spending), text: money(spending, display, 0) },
      },
      days: days.map(function(group) {
        return { day: group.day, label: group.label, spent_text: group.spent === 0 ? '' : 'spent ' + money(group.spent, display), rows: group.rows };
      }),
    },
  };
}
