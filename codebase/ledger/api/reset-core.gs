// =============================================================================
// LEDGER — Reset: clears every tab of data so that real use starts from empty
// (task 18). With prune_before, the only place that physically removes rows.
//
// reset_data is switched off unless the owner has just switched it on:
//   1. the request carries a session (the router) and runs under the lock;
//   2. its `confirm` field is exactly RESET_CONFIRM_TEXT;
//   3. the Script Property RESET_ALLOWED_PROPERTY is exactly `yes`.
// A run that succeeds removes that property, so the next request is refused.
// The app has no button for it: `make reset` in jobs/ sends it.
// =============================================================================

// The tabs that are emptied, header row kept, in the order they are emptied:
// rows that point at others go before the rows they point at. Built inside a
// function: GAS does not guarantee file load order.
function resetDataTabs_() {
  return [
    { name: TRANSACTION_BENEFICIARIES_SHEET, sheet: splitsSheet_ },
    { name: TRANSACTIONS_SHEET,              sheet: transactionsSheet_ },
    { name: RECURRING_SHEET,                 sheet: recurringSheet_ },
    { name: BUDGETS_SHEET,                   sheet: budgetsSheet_ },
    { name: PAYEES_SHEET,                    sheet: payeesSheet_ },
    { name: ACCOUNT_VALUATIONS_SHEET,        sheet: valuationsSheet_ },
    { name: ACCOUNT_TERMS_SHEET,             sheet: termsSheet_ },
    { name: ACCOUNT_CHECKPOINTS_SHEET,       sheet: checkpointsSheet_ },
    { name: RECONCILIATIONS_SHEET,           sheet: reconciliationsSheet_ },
    { name: GOALS_SHEET,                     sheet: goalsSheet_ },
    { name: REPORTS_SHEET,                   sheet: reportsSheet_ },
    { name: ACCOUNTS_SHEET,                  sheet: accountsSheet_ },
    { name: PROJECTS_SHEET,                  sheet: projectsSheet_ },
  ];
}

// The tabs reset_data never touches.
function resetKeptTabs_() {
  return [EXCHANGE_RATES_SHEET, SETTINGS_SHEET, AUDIT_SHEET, CLIENT_ERRORS_SHEET];
}

// Removes every row under the header. Returns how many went.
function emptySheet_(sheet) {
  const count = sheet.getLastRow() - 1;
  if (count <= 0) return 0;
  const rows = [];
  for (let row = 2; row <= count + 1; row++) rows.push(row);
  deleteSheetRows_(sheet, rows);
  return count;
}

// Empties the data tabs, puts the five lookup tabs back to the seed, and
// leaves exchange_rates, settings, audit_access and client_errors as they are.
function resetData_(body) {
  if (typeof body.confirm !== 'string' || body.confirm !== RESET_CONFIRM_TEXT) {
    console.warn('resetData_: error=reset_not_confirmed');
    return { ok: false, error: 'reset_not_confirmed' };
  }
  const resetId = textOf_(body.reset_id).toLowerCase();
  if (resetId !== '' && !REQUEST_ID_PATTERN.test(resetId)) return { ok: false, error: 'request_id_invalid' };
  const properties = PropertiesService.getScriptProperties();
  if (properties.getProperty(RESET_ALLOWED_PROPERTY) !== RESET_ALLOWED_VALUE) {
    // The same reset asked for again: it was done, and its answer was lost on
    // the way back. Said again, with nothing touched.
    if (resetId !== '' && properties.getProperty(RESET_LAST_PROPERTY) === resetId) {
      console.log('resetData_: already_done=true');
      return { ok: true, data: { emptied: {}, seeded: 0, kept: resetKeptTabs_(), already_done: true } };
    }
    console.warn('resetData_: error=reset_not_allowed');
    return { ok: false, error: 'reset_not_allowed' };
  }

  // Every tab is reached before any row goes: a tab whose header row has been
  // damaged stops the request here (sheet_header_damaged), with nothing removed.
  const data = resetDataTabs_().map(function(tab) { return { name: tab.name, sheet: tab.sheet() }; });
  const lookups = Object.keys(lookupTables_()).map(function(name) { return { name: name, sheet: lookupSheet_(name) }; });

  // Rows are about to go. The data version moves first, so that a run cut
  // short cannot leave a cached screen that still shows them. The router
  // bumps it again at the end.
  bumpDataVersion_();
  const emptied = {};
  let rows = 0;
  data.concat(lookups).forEach(function(tab) {
    emptied[tab.name] = emptySheet_(tab.sheet);
    rows += emptied[tab.name];
  });
  Object.keys(ACCOUNT_MEMO_).forEach(function(key) { delete ACCOUNT_MEMO_[key]; });

  const seeded = seedLookups_();
  if (seeded.ok !== true) {
    // The data is gone and the lists are not right. The property stays, so
    // the same command can be run again once the seed is put right.
    console.error('resetData_: error=' + seeded.error + ' rows=' + rows);
    return seeded;
  }
  if (resetId !== '') properties.setProperty(RESET_LAST_PROPERTY, resetId);
  properties.deleteProperty(RESET_ALLOWED_PROPERTY);
  console.log('resetData_: tabs=' + (data.length + lookups.length) + ' rows=' + rows);
  return { ok: true, data: { emptied: emptied, seeded: seeded.data.added, kept: resetKeptTabs_() } };
}
