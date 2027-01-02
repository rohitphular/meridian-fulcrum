// =============================================================================
// LEDGER — Sheet check: rows the screens cannot count as they stand (0.51).
//
// Everything the app writes is checked first, so a row like these can only
// come from a cell changed by hand in the sheet. Such a row never breaks a
// screen: an amount that is not a number counts as nothing, a row with no
// date is in no month, one whose account or category is not in the sheet is
// in no total, and a row whose id is there twice is counted twice. Until 0.51
// nothing said so, and the figures were quietly wrong. Now each such row is an
// item under the bell and at the top of Home, first in the list, naming the
// tab and the row, until the cell is put right.
//
// Nothing is written, nothing is repaired, and no value of a row is logged or
// sent: an item names a tab, a row number and what kind of thing is wrong.
// =============================================================================

// How many rows are named one by one; the rest are counted in one more item.
const SHEET_CHECK_SHOWN = 5;

// True for a cell that holds a number: a number, or text that is one.
function sheetNumber_(value) {
  if (typeof value === 'number') return Number.isFinite(value);
  return textOf_(value) !== '' && Number.isFinite(Number(textOf_(value)));
}

// The tab's own header row has lost one of the columns every Ledger tab has
// had since it was made. Looked at only on a read, where the header row is in
// hand as the sheet has it (app-sheets.gs).
function sheetHeaderProblems_(name, section) {
  if (EXECUTION_.mode !== 'read') return [];
  const values = tabValues_(name);
  if (values === null || values.length < 2) return [];
  const headers = values[0].map(function(header) { return String(header).trim(); });
  return SYNC_COLUMNS.filter(function(column) { return headers.indexOf(column) === -1; }).map(function(column) {
    return { tab: name, row: 1, section: section, what: 'no longer has the column ' + column + ', which every row of the tab needs' };
  });
}

// Every problem found, in the order the tabs are read: [{ tab, row, section, what }].
// `what` finishes the sentence "Row N of the X tab …".
function sheetProblems_() {
  const found = [];
  const note = function(tab, row, section, what) { found.push({ tab: tab, row: row._row, section: section, what: what }); };
  const seenTwice = function(rows, tab, section) {
    const first = {};
    rows.forEach(function(row) {
      const id = textOf_(row.id);
      if (id === '') { note(tab, row, section, 'has no id, so it cannot be changed or synced'); return; }
      if (Object.prototype.hasOwnProperty.call(first, id)) note(tab, row, section, 'has the same id as row ' + first[id] + ', so it is counted twice');
      else first[id] = row._row;
    });
  };

  // Accounts: the columns a balance and net worth are made from.
  const accounts = liveRows_(sheetToObjects(accountsSheet_()));
  const accountIds = {};
  const currencies = {};
  readLookup_('currencies').forEach(function(row) { currencies[textOf_(row.currency_code)] = true; });
  const subtypes = subtypeIndex_();
  sheetHeaderProblems_(ACCOUNTS_SHEET, 'accounts').forEach(function(problem) { found.push(problem); });
  seenTwice(accounts, ACCOUNTS_SHEET, 'accounts');
  accounts.forEach(function(row) {
    accountIds[textOf_(row.id)] = true;
    if (!Object.prototype.hasOwnProperty.call(subtypes, textOf_(row.subtype_key))) note(ACCOUNTS_SHEET, row, 'accounts', 'has a type that is not in account_types, so the account is left off Accounts');
    if (Object.keys(currencies).length > 0 && !Object.prototype.hasOwnProperty.call(currencies, textOf_(row.currency_code))) note(ACCOUNTS_SHEET, row, 'accounts', 'has a currency that is not in currencies, so its money is left out of the totals');
    if (textOf_(row.opening_balance) !== '' && !sheetNumber_(row.opening_balance)) note(ACCOUNTS_SHEET, row, 'accounts', 'has an opening balance that is not a number, so it counts as nothing');
    if (textOf_(row.ownership_percent) === '') note(ACCOUNTS_SHEET, row, 'accounts', 'has no share, so none of it is counted in net worth');
    else if (!sheetNumber_(row.ownership_percent)) note(ACCOUNTS_SHEET, row, 'accounts', 'has a share that is not a number, so the whole account is counted');
    else if (!(Number(row.ownership_percent) > 0 && Number(row.ownership_percent) <= 100)) note(ACCOUNTS_SHEET, row, 'accounts', 'has a share that is not above 0 and up to 100, so its part of net worth is wrong');
  });

  // Transactions: a date, a category the sheet knows, and for each account named an amount above zero.
  if (existingSheet_(TRANSACTIONS_SHEET) !== null) {
    const categories = categoryIndex_();
    const transactions = liveRows_(readTransactions_());
    sheetHeaderProblems_(TRANSACTIONS_SHEET, 'transactions').forEach(function(problem) { found.push(problem); });
    seenTwice(transactions, TRANSACTIONS_SHEET, 'transactions');
    transactions.forEach(function(row) {
      if (wallTimeText_(row.occurred_at) === '') note(TRANSACTIONS_SHEET, row, 'transactions', 'has a date the app cannot read, so it is in no month');
      if (!Object.prototype.hasOwnProperty.call(categories, textOf_(row.subcategory_key))) note(TRANSACTIONS_SHEET, row, 'transactions', 'has a category that is not in categories, so it is in no total');
      const sides = [['from_account_id', 'from_amount'], ['to_account_id', 'to_amount']].filter(function(side) { return textOf_(row[side[0]]) !== ''; });
      if (sides.length === 0) note(TRANSACTIONS_SHEET, row, 'transactions', 'names no account, so it moves no balance');
      sides.forEach(function(side) {
        if (!Object.prototype.hasOwnProperty.call(accountIds, textOf_(row[side[0]]))) note(TRANSACTIONS_SHEET, row, 'transactions', 'names an account that is not in accounts, so it is left out of the figures');
        if (!sheetNumber_(row[side[1]]) || !(Number(row[side[1]]) > 0)) note(TRANSACTIONS_SHEET, row, 'transactions', 'has an amount that is not a number above zero, so it is counted wrongly');
      });
    });
  }

  // Rates: a row that cannot be read is left out, and the day falls back to an earlier rate.
  liveRows_(sheetToObjects(ratesSheet_())).forEach(function(row) {
    if (dayText_(row.rate_on) === '' || textOf_(row.currency_code) === '' || !sheetNumber_(row.rate) || !(Number(row.rate) > 0)) {
      note(EXCHANGE_RATES_SHEET, row, 'settings', 'is not a day, a currency and a rate above zero, so it is not used');
    }
  });

  // Every other rule, in every tab (sheet-rules.gs). A row already named above is not named twice.
  const named = {};
  found.forEach(function(problem) { named[problem.tab + ':' + problem.row] = true; });
  const sections = sheetRuleSections_();
  brokenRules_().forEach(function(problem) {
    if (named[problem.tab + ':' + problem.row] === true) return;
    found.push({ tab: problem.tab, row: problem.row, section: sections[problem.tab], what: 'cannot be kept as it stands: ' + problem.what });
  });
  return found;
}

// A tab the book cannot be read without is no longer in the sheet (0.52). A
// read never makes a tab and reads a missing one as empty, which is right for
// a new book and silently wrong for one whose tab was deleted or renamed by
// hand: every screen then reads as if nothing had been recorded. A missing
// tab is told from a new book by what else the sheet holds, never by a guess:
//   accounts      any tab whose rows each belong to an account has rows
//   transactions  transaction_beneficiaries or account_checkpoints has rows:
//                 the first is written with every spending transaction, the
//                 second when history leaves the sheet
//   categories    accounts or transactions has rows (the lists are seeded
//                 together, before the first account can be made)
// A book with accounts and no transaction yet has no transactions tab, and
// that is in order. The settings tab first appears with the first setting
// changed, so nothing else in the sheet says whether there was one: a change
// that found it wrote that down (0.58, `s` in app-versions.gs). Nothing is
// written, made or repaired here.
function sheetMissingTabs_() {
  const rows = {};
  // -1 for no such tab, otherwise how many rows it has under its header.
  const count = function(name) {
    if (!Object.prototype.hasOwnProperty.call(rows, name)) {
      const sheet = existingSheet_(name);
      rows[name] = sheet === null ? -1 : Math.max(0, sheet.getLastRow() - 1);
    }
    return rows[name];
  };
  const some = function(names) { return names.some(function(name) { return count(name) > 0; }); };
  const ofAccounts = [TRANSACTIONS_SHEET, TRANSACTION_BENEFICIARIES_SHEET, ACCOUNT_TERMS_SHEET, ACCOUNT_VALUATIONS_SHEET, RECURRING_SHEET, GOALS_SHEET, RECONCILIATIONS_SHEET, ACCOUNT_CHECKPOINTS_SHEET];
  const found = [];
  if (count(ACCOUNTS_SHEET) === -1 && some(ofAccounts)) {
    found.push({ tab: ACCOUNTS_SHEET, section: 'accounts', what: 'so every screen reads as if there were no accounts' });
  }
  if (count(TRANSACTIONS_SHEET) === -1 && some([TRANSACTION_BENEFICIARIES_SHEET, ACCOUNT_CHECKPOINTS_SHEET])) {
    found.push({ tab: TRANSACTIONS_SHEET, section: 'transactions', what: 'so every screen reads as if nothing had been recorded' });
  }
  if (count(CATEGORIES_SHEET) === -1 && some([ACCOUNTS_SHEET, TRANSACTIONS_SHEET])) {
    found.push({ tab: CATEGORIES_SHEET, section: 'categories', what: 'so no transaction has a category and the totals leave them all out' });
  }
  if (count(SETTINGS_SHEET) === -1 && versions_().settings === true) {
    found.push({ tab: SETTINGS_SHEET, section: 'settings', what: 'so every setting, the main currency and the home timezone among them, is back at its first value' });
  }
  return found;
}

// The same as items for the bell and Home (attention-core.gs): the first few
// row by row, the rest counted. A check that fails says nothing: it is never
// the reason a screen does not load.
function attentionSheet_() {
  const item = function(key, text, section, at) {
    return { key: 'sheet:' + key, kind: 'sheet', tone: 'warn', icon: 'alert', text: text, section: section, open: '', month: '', _rank: -1, _date: String(1000 + at), _name: '' };
  };
  // A tab that is gone is said alone (0.52): rows that name what was in it
  // (a transaction's account, its category) are its consequence, not more faults.
  let missing = [];
  try { missing = sheetMissingTabs_(); }
  catch (error) { console.warn('attentionSheet_: error=missing_tabs_failed'); }
  if (missing.length > 0) {
    console.warn('attentionSheet_: missing_tabs=' + missing.length);
    return missing.map(function(tab, at) {
      return item('missing:' + tab.tab, 'The ' + tab.tab + ' tab is missing from the sheet, ' + tab.what
        + '. Restore it from the sheet\u2019s version history (File, Version history) before you record anything new, or give the tab its name back if it was renamed.', tab.section, at);
    });
  }
  let found = [];
  try { found = sheetProblems_(); }
  catch (error) {
    // A header that is damaged is said by every screen that reads the tab.
    console.warn('attentionSheet_: error=sheet_check_failed');
    return [];
  }
  if (found.length > 0) console.warn('attentionSheet_: problems=' + found.length);
  const items = found.slice(0, SHEET_CHECK_SHOWN).map(function(problem, at) {
    return item(problem.tab + ':' + problem.row + ':' + at,
      'In the sheet, row ' + problem.row + ' of the ' + problem.tab + ' tab ' + problem.what + '. Correct it in the sheet.', problem.section, at);
  });
  const more = found.length - items.length;
  if (more > 0) items.push(item('more', countText_(more, 'more row', 'more rows') + ' in the sheet cannot be read as ' + (more === 1 ? 'it stands' : 'they stand') + '. Correct the ones above first; the rest are listed after.', found[items.length].section, SHEET_CHECK_SHOWN));
  return items;
}
