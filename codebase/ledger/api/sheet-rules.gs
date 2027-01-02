// =============================================================================
// LEDGER — Sheet rules: what a row may hold, for every tab that is copied to
// PostgreSQL. The list is the local job's (jobs/database/rules.py says what
// each part means), word for word: a test holds the two together. The sheet
// has no rules of its own, so a cell changed by hand can break one; the sync
// would then stop at it, or the figures would be quietly wrong.
//
// Read by the sheet check (sheet-check.gs). Nothing is written or repaired.
// A problem names a tab, a row and a column, never what the cell holds.
// =============================================================================

// Built inside a function (load order).
function sheetRules_() {
  return {
    account_type_groups: {
      needs: ['type_key', 'type_value'],
      unique: [['type_key', ['type_key'], 'all']],
    },
    scopes: {
      needs: ['scope_key', 'scope_value'],
      unique: [['scope_key', ['scope_key'], 'all']],
    },
    category_kinds: {
      needs: ['kind_key', 'kind_value'],
      checks: [['kind_known', 'word', 'kind_key', ['income', 'spending', 'transfer', 'adjustment']]],
      unique: [['kind_key', ['kind_key'], 'all']],
    },
    category_groups: {
      needs: ['category_key', 'category_value', 'kind_key'],
      refs: { kind_key: ['category_kinds', 'kind_key'] },
      unique: [['category_key', ['category_key'], 'all']],
    },
    account_types: {
      needs: ['type_key', 'subtype_key', 'subtype_value', 'is_active'],
      refs: { type_key: ['account_type_groups', 'type_key'] },
      unique: [['subtype_key', ['subtype_key'], 'all']],
    },
    account_scopes: {
      needs: ['scope_key', 'subtype_key'],
      refs: { scope_key: ['scopes', 'scope_key'], subtype_key: ['account_types', 'subtype_key'] },
      unique: [['scope_subtype', ['scope_key', 'subtype_key'], 'live']],
    },
    categories: {
      needs: ['kind_key', 'category_key', 'subcategory_key', 'subcategory_value', 'is_active'],
      checks: [
        ['kind_known', 'word', 'kind_key', ['income', 'spending', 'transfer', 'adjustment']],
        ['necessity_known', 'word', 'necessity', ['essential', 'discretionary']],
        ['necessity_for_spending', 'only_for', 'necessity', 'kind_key', ['spending']],
      ],
      refs: { category_key: ['category_groups', 'category_key'], from_scope_key: ['scopes', 'scope_key'], to_scope_key: ['scopes', 'scope_key'] },
      same: { kind_key: ['category_key', 'category_groups', 'kind_key', 'category_key'] },
      unique: [['subcategory_key', ['subcategory_key'], 'all']],
    },
    currencies: {
      needs: ['currency_code', 'currency_value', 'is_active'],
      checks: [['decimals_whole', 'whole', 'decimals'], ['decimals_not_negative', 'at_least', 'decimals', 0]],
      unique: [['currency_code', ['currency_code'], 'all']],
    },
    beneficiaries: {
      needs: ['beneficiary_key', 'beneficiary_value', 'is_active'],
      checks: [['birth_year_whole', 'whole', 'birth_year']],
      unique: [['beneficiary_key', ['beneficiary_key'], 'all']],
    },
    exchange_rates: {
      needs: ['rate_on', 'currency_code', 'rate'],
      checks: [['rate_above_zero', 'above', 'rate', 0]],
      refs: { currency_code: ['currencies', 'currency_code'] },
      unique: [['day_currency', ['rate_on', 'currency_code'], 'live']],
    },
    settings: {
      needs: ['key'],
      unique: [['key', ['key'], 'live']],
    },
    projects: {
      needs: ['name', 'type_key'],
      checks: [
        ['type_known', 'word', 'type_key', ['property', 'trip', 'project', 'event', 'vehicle']],
        ['ends_after_start', 'not_before', 'ends_on', 'starts_on'],
      ],
      unique: [['request_id', ['request_id'], 'live']],
    },
    accounts: {
      needs: ['name', 'subtype_key', 'currency_code', 'ownership_percent', 'tracking_from', 'opening_balance', 'is_active'],
      checks: [['ownership_above_zero', 'above', 'ownership_percent', 0], ['ownership_at_most_100', 'at_most', 'ownership_percent', 100]],
      refs: { subtype_key: ['account_types', 'subtype_key'], currency_code: ['currencies', 'currency_code'], project_id: ['projects', 'id'] },
    },
    account_terms: {
      needs: ['account_id', 'valid_from'],
      checks: [
        ['interest_rate_not_negative', 'at_least', 'interest_rate', 0],
        ['rate_type_known', 'word', 'rate_type', ['fixed', 'variable']],
        ['credit_limit_not_negative', 'at_least', 'credit_limit', 0],
        ['original_principal_not_negative', 'at_least', 'original_principal', 0],
        ['statement_day_whole', 'whole', 'statement_day'],
        ['statement_day_from_1', 'at_least', 'statement_day', 1],
        ['statement_day_to_31', 'at_most', 'statement_day', 31],
        ['term_months_whole', 'whole', 'term_months'],
        ['term_months_from_1', 'at_least', 'term_months', 1],
        ['ends_after_start', 'after', 'valid_until', 'valid_from'],
      ],
      refs: { account_id: ['accounts', 'id'], linked_account_id: ['accounts', 'id'] },
      overlap: ['one_at_a_time', 'account_id', 'valid_from', 'valid_until', 'up to'],
    },
    account_valuations: {
      needs: ['account_id', 'valued_on', 'value'],
      checks: [['value_not_negative', 'at_least', 'value', 0]],
      refs: { account_id: ['accounts', 'id'] },
      unique: [['account_day', ['account_id', 'valued_on'], 'live']],
    },
    account_checkpoints: {
      needs: ['account_id', 'checkpoint_on', 'balance'],
      refs: { account_id: ['accounts', 'id'] },
    },
    reconciliations: {
      needs: ['account_id', 'statement_date', 'statement_balance', 'currency_code'],
      refs: { account_id: ['accounts', 'id'], currency_code: ['currencies', 'currency_code'] },
      same: { currency_code: ['account_id', 'accounts', 'currency_code'] },
      unique: [['account_day', ['account_id', 'statement_date'], 'live'], ['request_id', ['request_id'], 'live']],
    },
    goals: {
      needs: ['name', 'kind', 'account_id', 'target_amount', 'start_amount', 'currency_code'],
      checks: [
        ['kind_known', 'word', 'kind', ['save', 'pay-off']],
        ['target_not_negative', 'at_least', 'target_amount', 0],
        ['target_to_save_above_zero', 'above_for', 'target_amount', 0, 'kind', 'save'],
        ['start_not_negative', 'at_least', 'start_amount', 0],
      ],
      refs: { account_id: ['accounts', 'id'], currency_code: ['currencies', 'currency_code'] },
      same: { currency_code: ['account_id', 'accounts', 'currency_code'] },
      unique: [['account_open', ['account_id'], 'open'], ['request_id', ['request_id'], 'live']],
    },
    payees: {
      needs: ['name', 'is_active'],
      checks: [
        ['type_known', 'word', 'payee_type_key', ['merchant', 'employer', 'landlord', 'tenant', 'lender', 'utility', 'government', 'person', 'other']],
        ['channel_known', 'word', 'channel', ['in-person', 'online']],
      ],
      refs: { linked_account_id: ['accounts', 'id'], beneficiary_key: ['beneficiaries', 'beneficiary_key'], merged_into_id: ['payees', 'id'], project_id: ['projects', 'id'] },
    },
    recurring_transactions: {
      needs: ['name', 'subcategory_key', 'amount', 'frequency', 'start_on', 'is_active'],
      checks: [
        ['amount_above_zero', 'above', 'amount', 0],
        ['frequency_known', 'word', 'frequency', ['weekly', 'monthly', 'quarterly', 'yearly']],
        ['day_of_month_whole', 'whole', 'day_of_month'],
        ['day_of_month_from_1', 'at_least', 'day_of_month', 1],
        ['day_of_month_to_31', 'at_most', 'day_of_month', 31],
        ['day_of_month_for_frequency', 'only_for', 'day_of_month', 'frequency', ['monthly', 'quarterly', 'yearly']],
        ['day_of_week_whole', 'whole', 'day_of_week'],
        ['day_of_week_from_1', 'at_least', 'day_of_week', 1],
        ['day_of_week_to_7', 'at_most', 'day_of_week', 7],
        ['day_of_week_for_frequency', 'only_for', 'day_of_week', 'frequency', ['weekly']],
        ['month_of_year_whole', 'whole', 'month_of_year'],
        ['month_of_year_from_1', 'at_least', 'month_of_year', 1],
        ['month_of_year_to_12', 'at_most', 'month_of_year', 12],
        ['month_of_year_for_frequency', 'only_for', 'month_of_year', 'frequency', ['quarterly', 'yearly']],
        ['has_side', 'some', 'from_account_id', 'to_account_id'],
        ['sides_differ', 'differ', 'from_account_id', 'to_account_id'],
        ['ends_after_start', 'not_before', 'end_on', 'start_on'],
      ],
      refs: { subcategory_key: ['categories', 'subcategory_key'], from_account_id: ['accounts', 'id'], to_account_id: ['accounts', 'id'], payee_id: ['payees', 'id'], project_id: ['projects', 'id'] },
      unique: [['request_id', ['request_id'], 'live']],
    },
    recurring_skips: {
      needs: ['recurring_id', 'skipped_on'],
      refs: { recurring_id: ['recurring_transactions', 'id'] },
      unique: [['recurring_day', ['recurring_id', 'skipped_on'], 'live']],
    },
    budgets: {
      needs: ['subcategory_key', 'amount', 'currency_code', 'start_month'],
      checks: [
        ['amount_not_negative', 'at_least', 'amount', 0],
        ['start_month_first_day', 'first_day', 'start_month'],
        ['end_month_first_day', 'first_day', 'end_month'],
        ['ends_after_start', 'not_before', 'end_month', 'start_month'],
      ],
      refs: { subcategory_key: ['categories', 'subcategory_key'], currency_code: ['currencies', 'currency_code'] },
      unique: [['subcategory_start', ['subcategory_key', 'start_month'], 'live']],
      overlap: ['one_at_a_time', 'subcategory_key', 'start_month', 'end_month'],
    },
    transactions: {
      needs: ['occurred_at', 'timezone', 'subcategory_key'],
      checks: [
        ['from_amount_above_zero', 'above', 'from_amount', 0],
        ['to_amount_above_zero', 'above', 'to_amount', 0],
        ['from_pair', 'together', 'from_amount', 'from_account_id'],
        ['to_pair', 'together', 'to_amount', 'to_account_id'],
        ['has_side', 'some', 'from_account_id', 'to_account_id'],
        ['sides_differ', 'differ', 'from_account_id', 'to_account_id'],
      ],
      refs: { subcategory_key: ['categories', 'subcategory_key'], from_account_id: ['accounts', 'id'], to_account_id: ['accounts', 'id'], payee_id: ['payees', 'id'], recurring_id: ['recurring_transactions', 'id'], project_id: ['projects', 'id'] },
    },
    transaction_beneficiaries: {
      needs: ['transaction_id', 'beneficiary_key', 'share_percent'],
      checks: [
        ['share_above_zero', 'above', 'share_percent', 0],
        ['share_at_most_100', 'at_most', 'share_percent', 100],
        ['share_two_places', 'places', 'share_percent', 2],
      ],
      refs: { transaction_id: ['transactions', 'id'], beneficiary_key: ['beneficiaries', 'beneficiary_key'] },
      unique: [['live', ['transaction_id', 'beneficiary_key'], 'live']],
    },
    recurring_exclusions: {
      needs: ['recurring_id', 'transaction_id'],
      refs: { recurring_id: ['recurring_transactions', 'id'], transaction_id: ['transactions', 'id'] },
      unique: [['recurring_transaction', ['recurring_id', 'transaction_id'], 'live']],
    },
    owed: {
      needs: ['person', 'amount', 'currency_code', 'owed_on'],
      checks: [['amount_above_zero', 'above', 'amount', 0]],
      refs: { currency_code: ['currencies', 'currency_code'], transaction_id: ['transactions', 'id'] },
      unique: [['request_id', ['request_id'], 'live']],
    },
    owed_repayments: {
      needs: ['owed_id', 'amount', 'repaid_on'],
      checks: [['amount_above_zero', 'above', 'amount', 0]],
      refs: { owed_id: ['owed', 'id'] },
      unique: [['request_id', ['request_id'], 'live']],
    },
  };
}

// The screen an item about a tab opens.
function sheetRuleSections_() {
  return {
    account_types: 'settings', account_scopes: 'settings', categories: 'categories', currencies: 'settings', beneficiaries: 'beneficiaries',
    exchange_rates: 'settings', settings: 'settings', projects: 'projects', accounts: 'accounts', account_terms: 'accounts',
    account_valuations: 'accounts', account_checkpoints: 'accounts', reconciliations: 'reconcile', goals: 'goals', payees: 'payees',
    recurring_transactions: 'recurring', recurring_skips: 'recurring', recurring_exclusions: 'recurring', budgets: 'budget', transactions: 'transactions', transaction_beneficiaries: 'transactions', owed: 'owed', owed_repayments: 'owed',
  };
}

// What is wrong with a row under one check, or ''. The same words as breaks()
// in jobs/sheets/check.py, and one more: a cell a check cannot be made of.
function brokenCheck_(rule, row) {
  const kind = rule[1], column = rule[2], other = rule[3];
  const value = textOf_(row[column]);
  const beside = typeof other === 'string' ? textOf_(row[other]) : '';
  if (kind === 'together') return (value === '') !== (beside === '') ? column + ' and ' + other + ' are not both filled' : '';
  if (kind === 'some') return value === '' && beside === '' ? column + ' and ' + other + ' are both empty' : '';
  if (kind === 'only_for') {
    if (beside === '' || (rule[4].indexOf(beside) !== -1) === (value !== '')) return '';
    return column + (value === '' ? ' is empty, which ' : ' is filled, which ') + other + ' does not allow';
  }
  if (value === '') return '';
  if (kind === 'word') return other.indexOf(value) === -1 ? column + ' is not one of ' + other.join(', ') : '';
  if (kind === 'differ') return value === beside ? column + ' and ' + other + ' are the same' : '';
  if (kind === 'first_day' || kind === 'not_before' || kind === 'after') {
    const day = dayText_(row[column]);
    if (day === '') return column + ' is not a day';
    if (kind === 'first_day') return day.slice(8) !== '01' ? column + ' is not the first day of a month' : '';
    const from = dayText_(row[other]);
    if (kind === 'after') return from !== '' && day <= from ? column + ' is not after ' + other : '';
    return from !== '' && day < from ? column + ' is before ' + other : '';
  }
  if (!sheetNumber_(row[column])) return column + ' is not a number';
  const number = Number(row[column]);
  if (kind === 'above' || (kind === 'above_for' && textOf_(row[rule[4]]) === rule[5])) return number > other ? '' : column + ' is not above ' + other;
  if (kind === 'at_least') return number < other ? column + ' is below ' + other : '';
  if (kind === 'at_most') return number > other ? column + ' is above ' + other : '';
  if (kind === 'whole') return Number.isInteger(number) ? '' : column + ' is not a whole number';
  if (kind === 'places') return Math.abs(number * Math.pow(10, other) - Math.round(number * Math.pow(10, other))) > 1e-6 ? column + ' has more than ' + other + ' decimal places' : '';
  return '';
}

// How a value is compared with another row's: a day as a day, however the cell holds it.
function ruleKey_(column, value) {
  return /_(on|date|month)$/.test(column) ? dayText_(value) : textOf_(value);
}

// Every row that breaks a rule: [{ tab, row, column, what }], tab by tab. A tab
// that is not in the sheet has no rows. What a row names is looked for among
// the sheet's own rows; a transaction is not, because a split may outlast it
// (a prune removes the transactions first: window-schema.gs).
function brokenRules_() {
  const found = [], rules = sheetRules_(), tabs = {};
  const rowsOf = function(name) {
    if (!Object.prototype.hasOwnProperty.call(tabs, name)) tabs[name] = existingSheet_(name) === null ? [] : sheetToObjects(existingSheet_(name));
    return tabs[name];
  };
  const isLive = function(row) { return isoText_(row.deleted_at) === ''; };
  Object.keys(rules).forEach(function(tab) {
    const rule = rules[tab], rows = rowsOf(tab);
    const note = function(row, column, what) { found.push({ tab: tab, row: row._row, column: column, what: what }); };
    if (rows.length === 0) return;
    rows.forEach(function(row) {
      (rule.needs || []).concat(['created_at']).forEach(function(column) { if (textOf_(row[column]) === '') note(row, column, column + ' is empty'); });
      (rule.checks || []).forEach(function(check) {
        const what = brokenCheck_(check, row);
        if (what !== '') note(row, check[2], what);
      });
    });
    Object.keys(rule.refs || {}).forEach(function(column) {
      const target = rule.refs[column];
      if (target[0] === TRANSACTIONS_SHEET) return;
      const known = {};
      rowsOf(target[0]).forEach(function(row) { known[textOf_(row[target[1]])] = true; });
      rows.forEach(function(row) {
        const named = textOf_(row[column]);
        if (named !== '' && known[named] !== true) note(row, column, column + ' is not in ' + target[0]);
      });
    });
    Object.keys(rule.same || {}).forEach(function(column) {
      const by = rule.same[column][0], target = rule.same[column][1], theirs = rule.same[column][2], key = rule.same[column][3] || 'id', values = {};
      rowsOf(target).forEach(function(row) { values[textOf_(row[key])] = textOf_(row[theirs]); });
      rows.forEach(function(row) {
        const named = textOf_(row[by]), value = textOf_(row[column]);
        if (value !== '' && Object.prototype.hasOwnProperty.call(values, named) && values[named] !== value) note(row, column, column + ' is not that of the row in ' + target);
      });
    });
    const repeats = function(among, columns, keyOf) {
      const first = {};
      among.forEach(function(row) {
        const values = keyOf(row);
        if (values.some(function(value) { return value === ''; })) return;
        const key = JSON.stringify(values);
        if (Object.prototype.hasOwnProperty.call(first, key)) note(row, columns[0], columns.join(' and ') + (columns.length === 1 ? ' is' : ' are') + ' the same as on row ' + first[key]);
        else first[key] = row._row;
      });
    };
    const live = rows.filter(isLive);
    (rule.unique || []).forEach(function(unique) {
      const among = unique[2] === 'all' ? rows : unique[2] === 'open' ? live.filter(function(row) { return textOf_(row.closed_on) === ''; }) : live;
      repeats(among, unique[1], function(row) { return unique[1].map(function(column) { return ruleKey_(column, row[column]); }); });
    });
    if (rule.overlap !== undefined) brokenPeriods_(rule.overlap, live, note);
    // What PostgreSQL has no rule for, because only the app compares names as it does.
    if (tab === PAYEES_SHEET || tab === PROJECTS_SHEET) {
      repeats(live.filter(function(row) { return textOf_(row.merged_into_id) === ''; }), ['name'], function(row) { return [normalise_(row.name)]; });
    }
    if (tab === ACCOUNTS_SHEET) repeats(live.filter(isActive_), ['name'], function(row) { return [textOf_(row.name).toLowerCase()]; });
    if (tab === TRANSACTIONS_SHEET) {
      // Confirm all and an import write several transactions with one id, on purpose.
      repeats(live.filter(function(row) { return textOf_(row.recurring_id) === '' && (textOf_(row.import_ref) === '' || textOf_(row.import_ref).indexOf(IMPORT_APP_REF_PREFIX) === 0); }), ['request_id'], function(row) { return [textOf_(row.request_id)]; });
      brokenSplits_(live, rowsOf(TRANSACTION_BENEFICIARIES_SHEET).filter(isLive), rowsOf(CATEGORIES_SHEET), note);
    }
  });
  return found;
}

// Periods of the same thing that run into each other: two budgets for one category in one month.
function brokenPeriods_(rule, rows, note) {
  const column = rule[1], start = rule[2], end = rule[3], upTo = rule[4] === 'up to', last = {};
  rows.map(function(row) { return { row: row, key: textOf_(row[column]), from: dayText_(row[start]), to: dayText_(row[end]) || '9999-12-31' }; })
    .filter(function(period) { return period.key !== '' && period.from !== ''; })
    .sort(function(a, b) { return a.from < b.from ? -1 : a.from > b.from ? 1 : 0; })
    .forEach(function(period) {
      const before = Object.prototype.hasOwnProperty.call(last, period.key) ? last[period.key] : null;
      if (before !== null && (upTo ? period.from < before.to : period.from <= before.to)) note(period.row, start, start + ' is inside the period of row ' + before.row._row);
      if (before === null || period.to > before.to) last[period.key] = period;
    });
}

// A spending transaction says who it was for, and the shares come to 100.
function brokenSplits_(transactions, splits, categories, note) {
  const spending = {}, shares = {};
  categories.forEach(function(row) { if (textOf_(row.kind_key) === SPENDING_KIND) spending[textOf_(row.subcategory_key)] = true; });
  splits.forEach(function(row) { const id = textOf_(row.transaction_id); shares[id] = (shares[id] || 0) + Math.round(Number(row.share_percent) * 100); });
  transactions.forEach(function(row) {
    const id = textOf_(row.id);
    if (spending[textOf_(row.subcategory_key)] !== true || shares[id] === 10000) return;
    note(row, 'id', shares[id] === undefined ? 'it has no live row in transaction_beneficiaries' : 'its shares in transaction_beneficiaries do not come to 100');
  });
}
