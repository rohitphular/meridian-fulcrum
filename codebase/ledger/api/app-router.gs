// =============================================================================
// LEDGER — Router: doGet / doPost entry points
// Deploy as: Execute as Me · Anyone can access
//
// Every action except `verify` runs, in this order and never another:
//   checkLocked (address locked?) → checkSession_ (signed in?) → handler.
// `verify` is the sign-in itself (app-auth.gs).
// =============================================================================

// Action tables are built inside functions: GAS does not guarantee file load
// order, so no file may reference another file's functions at load time.
function getActions_() {
  return {
    ping: ping_,
    get_options: getOptions_,
    view_categories: viewCategories_,
    check_lookups: checkLookups_,
    view_settings: viewSettings_,
    view_accounts: viewAccounts_,
    view_transactions: viewTransactions_,
    view_months: viewMonths_,
    get_transaction: getTransaction_,
    match_payee: matchPayee_,
    view_payees: viewPayees_,
    view_beneficiaries: viewBeneficiaries_,
    view_home: viewHome_,
    view_recurring: viewRecurring_,
    view_debts: viewDebts_,
    view_budget: viewBudget_,
    check_balances: checkBalances_,
    view_report: viewReport_,
    view_import: viewImport_,
    view_insights: viewInsights_,
    view_insight: viewInsight_,
    export_transactions: exportTransactions_,
    view_reconcile: viewReconcile_,
    view_goals: viewGoals_,
    view_attention: viewAttention_,
    view_deleted_transactions: viewDeletedTransactions_,
  };
}

function postActions_() {
  return {
    seed_lookups: seedLookups_,
    fetch_rates_today: fetchRatesNow_,
    update_setting: updateSetting_,
    install_triggers: installTriggers_,
    create_account: createAccount_,
    update_account: updateAccount_,
    close_account: closeAccount_,
    reopen_account: reopenAccount_,
    create_valuation: createValuation_,
    create_transaction: createTransaction_,
    update_transaction: updateTransaction_,
    delete_transaction: deleteTransaction_,
    bulk_update_transactions: bulkUpdateTransactions_,
    bulk_delete_transactions: bulkDeleteTransactions_,
    restore_transactions: restoreTransactions_,
    create_payee: createPayee_,
    update_payee: updatePayee_,
    merge_payee: mergePayee_,
    retire_payee: retirePayee_,
    create_beneficiary: createBeneficiary_,
    update_beneficiary: updateBeneficiary_,
    retire_beneficiary: retireBeneficiary_,
    create_recurring: createRecurring_,
    update_recurring: updateRecurring_,
    stop_recurring: stopRecurring_,
    skip_recurring: skipRecurring_,
    unskip_recurring: unskipRecurring_,
    unlink_recurring: unlinkRecurring_,
    rematch_recurring: rematchRecurring_,
    link_recurring: linkRecurring_,
    set_budget: setBudget_, copy_budget: copyBudget_,
    commit_import: commitImport_,
    commit_import_file: commitImportFile_,
    save_reconciliation: saveReconciliation_,
    create_goal: createGoal_,
    update_goal: updateGoal_,
    close_goal: closeGoal_,
    delete_goal: deleteGoal_,
    restore_goal: restoreGoal_,
    clear_client_errors: clearClientErrors_,
    // The local job only (window-core.gs, reports-core.gs): each also needs the job's secret.
    write_rates: writeRates_,
    write_checkpoints: writeCheckpoints_,
    prune_before: pruneBefore_,
    write_reports: writeReports_,
    // Clears the data (reset-core.gs). Off unless the owner has switched it on.
    reset_data: resetData_,
    // Fills an empty sheet from Postgres (restore-core.gs). The local job only, and off unless the owner has switched it on.
    restore_data: restoreData_,
  };
}

// Actions that are sent as a POST because of what they carry (a whole file,
// a balance, which never goes in an address) and change nothing: answered without the lock, and the data version stays.
function postReads_() {
  return {
    preview_import: previewImport_,
    preview_import_file: previewImportFile_,
    preview_reconcile: previewReconcile_,
    preview_bulk: previewBulk_,
  };
}

// Changes that are a note in a log and alter no screen's figures: answered
// under the lock (two phones cannot interleave their rows), and the data
// version stays, so no cached view is dropped for them.
function postLogs_() {
  return {
    log_client_error: logClientError_,
  };
}

function doGet(e) {
  try {
    newExecution_('read');
    const params = e !== null && e !== undefined && e.parameter ? e.parameter : {};
    const refused = refuseUnlessSignedIn_(extractMeta(params), params.token);
    if (refused !== null) return fail_(refused);
    // Several questions in one request (app-read.gs).
    if (params.action === 'view_batch') return json(withMessage_(viewBatch_(params)));
    if (lookupAction_(getActions_(), params.action) === null) return fail_('unknown_action');
    return json(withMessage_(answerReads_([params])[0]));
  } catch (error) {
    return requestFailure_('doGet', error);
  } finally {
    newExecution_(null);
  }
}

function doPost(e) {
  try {
    newExecution_('write');
    let body;
    try { body = JSON.parse(e.postData.contents); }
    catch (_) { return fail_('invalid_json'); }
    if (body === null || typeof body !== 'object' || Array.isArray(body)) return fail_('invalid_request');

    const meta = extractMeta(body);
    // What the page asks next, sent in the address (0.52): answered after the change, in the same request.
    let then = null; try { then = JSON.parse(e.parameter.then); } catch (_) { then = null; }
    if (body.action === 'verify') return underLock_(function() { return verify_(body, meta); }, false, then);

    if (body.action === 'dev_read') return underLock_(function() { return devRead_(body, meta); }, false);

    const refused = refuseUnlessSignedIn_(meta, body.token);
    if (refused !== null) return fail_(refused);
    if (body.action === 'sign_out') { endSession_(body.token); return json({ ok: true }); }

    const reader = lookupAction_(postReads_(), body.action);
    if (reader !== null) {
      // A read like any other: each tab once, from the cache when it has it, and nothing written.
      EXECUTION_.mode = 'read';
      return json(withMessage_(readWithTabs_(function() { return reader(body); })));
    }

    const logger = lookupAction_(postLogs_(), body.action);
    if (logger !== null) return underLock_(function() { return logger(body); }, false);

    const handler = lookupAction_(postActions_(), body.action);
    if (handler === null) return fail_('unknown_action');
    return underLock_(function() { return handler(body); }, true, then);
  } catch (error) {
    return requestFailure_('doPost', error);
  } finally {
    newExecution_(null);
  }
}

// The error code to answer with, or null when the request may go ahead.
// The order is fixed: a locked address is refused before its session is looked at.
// Both are answered from one read of the cache (authCache_ in app-auth.gs):
// the session, and whether this address was lately seen not to be locked.
function refuseUnlessSignedIn_(meta, token) {
  const known = authCache_(meta.ip, token);
  if (checkLocked(meta.ip, known)) return 'locked';
  if (!checkSession_(token, known)) return 'auth';
  return null;
}

// The developer's key: reads, and only reads, without a session. Off unless
// the owner has set the Script Property LEDGER_DEV_KEY (32 characters or
// more); deleting the property switches it off. The key travels in the body
// of a POST, never in an address, and is never logged. A locked address is
// refused first, and a wrong key counts towards the lock like a wrong PIN.
// `read` names one of the GET actions; `params` are its parameters, as text.
function devRead_(body, meta) {
  if (checkLocked(meta.ip)) return { ok: false, error: 'locked' };
  const stored = PropertiesService.getScriptProperties().getProperty(DEV_KEY_PROPERTY);
  if (stored === null || String(stored).length < DEV_KEY_MIN_LENGTH) {
    console.warn('devRead_: error=dev_key_off');
    return devKeyOff_(stored);
  }
  if (typeof body.dev_key !== 'string' || !_constantTimeEqual(body.dev_key, String(stored))) {
    console.warn('devRead_: error=auth ip=' + meta.ip);
    noteVerifyFailure_();
    recordAccess(meta, false);
    return { ok: false, error: 'auth' };
  }
  const params = body.params === undefined ? {} : body.params;
  if (params === null || typeof params !== 'object' || Array.isArray(params)) return { ok: false, error: 'invalid_request' };
  const text = {};
  for (const key of Object.keys(params)) {
    if (typeof params[key] !== 'string') return { ok: false, error: 'invalid_request' };
    text[key] = params[key];
  }
  if (body.read !== 'view_batch' && lookupAction_(getActions_(), body.read) === null) return { ok: false, error: 'unknown_action' };
  console.log('devRead_: read=' + body.read);
  text.action = body.read;
  // Answered the way the page's own GET is (app-read.gs), so what is measured
  // is what the page waits for. `timings` says where the time went
  // (app-timing.gs): it is added here and nowhere else, so it never reaches the page.
  EXECUTION_.mode = 'read';
  const result = body.read === 'view_batch' ? viewBatch_(text) : answerReads_([text])[0];
  if (result === null || typeof result !== 'object') return result;
  const answer = Object.assign({}, result);
  timed_('serialise', function() { answer.bytes = JSON.stringify(result).length; });
  answer.timings = timingsReport_();
  return answer;
}

// Says why the key is off (names and lengths, never a value), so it can be
// fixed without guessing.
function devKeyOff_(stored) {
  const keys = PropertiesService.getScriptProperties().getKeys();
  const near = keys.filter(function(key) { return key !== DEV_KEY_PROPERTY && key.trim().toUpperCase() === DEV_KEY_PROPERTY; });
  const why = stored !== null ? ' The property exists but its value has ' + String(stored).length + ' characters; it needs ' + DEV_KEY_MIN_LENGTH + ' or more.'
    : near.length > 0 ? ' A property with almost that name exists: check for a space or different capitals.'
    : keys.length === 0 ? ' This Apps Script project has no Script Properties at all: check they were saved, and on this project.'
    : ' This project has ' + keys.length + ' other Script Properties, and none has that name.';
  return { ok: false, error: 'dev_key_off', message: 'The developer key is switched off on the server (Script Property ' + DEV_KEY_PROPERTY + ').' + why };
}

// One write at a time: two phones cannot interleave writes to a tab.
// `changesData` bumps the data version after a success, which drops cached views.
// When it ends, the version of every tab it wrote to moves (commitVersions_
// in app-versions.gs), whether it succeeded, was refused half way or threw. A
// change that succeeded and wrote something answers with `changed`: the names
// of those tabs, which tell the page what it remembers that is no longer true.
function underLock_(fn, changesData, then) {
  // What the page would ask next is answered in the same round trip (0.52, thenAnswered_ in app-read.gs).
  return json(withMessage_(thenAnswered_(lockedResult_(fn, changesData), then)));
}

function lockedResult_(fn, changesData) {
  const lock = LockService.getScriptLock();
  let held = false;
  timed_('lock', function() { held = lock.tryLock(10000); });
  if (!held) return { ok: false, error: 'busy_retry' };
  try {
    recoverUnfinishedWrite_();
    const result = fn();
    const saved = changesData && result !== null && typeof result === 'object' && result.ok === true;
    const changed = commitVersions_(saved, false);
    // What the page must forget: the tabs written to, or '*' when the handler moved everything.
    const answered = result !== null && typeof result === 'object' && result.ok === true;
    if (answered && (changed.length > 0 || EXECUTION_.all)) result.changed = EXECUTION_.all ? ['*'] : changed;
    return result;
  } catch (error) {
    // A handler may have written rows before throwing; what it wrote to is invalidated.
    try { commitVersions_(changesData, false); } catch (_) { console.error('doPost: error=data_version_bump_failed'); }
    return failureResult_('doPost', error);
  } finally {
    lock.releaseLock();
  }
}

// Own-property lookup only, so `constructor` or `toString` is never an action.
function lookupAction_(table, action) {
  if (typeof action !== 'string' || action === '') return null;
  return Object.prototype.hasOwnProperty.call(table, action) && typeof table[action] === 'function' ? table[action] : null;
}

function fail_(code) {
  return json(withMessage_({ ok: false, error: code }));
}

// Every failure carries a sentence the app can show as it is.
function withMessage_(result) {
  if (result === null || typeof result !== 'object') return { ok: false, error: 'request_failed', message: errorMessage_('request_failed') };
  if (result.ok === false && (typeof result.message !== 'string' || result.message === '')) result.message = errorMessage_(result.error);
  return result;
}

function errorMessage_(code) {
  const known = {
    unknown_action:  'The app asked for something the server does not know. Reload the app.',
    invalid_json:    'The request could not be read. Try again.',
    invalid_request: 'The request could not be read. Try again.',
    busy_retry:      'Another change is being saved. Try again in a moment.',
    stale_write:     'This was changed somewhere else. Reload and try again.',
    request_failed:  'Something went wrong on the server. Try again.',
    sheet_header_damaged: 'The header row of a tab has been changed, so the app cannot read it. Put the column names back in row 1, then try again.',
    auth:            'You are no longer signed in. Unlock again.',
    locked:          'Locked after ' + MAX_FAILURES + ' wrong attempts. It stays locked until you unlock it in the sheet.',
    too_many_attempts: 'Too many wrong attempts. Wait 15 minutes and try again.',
    not_setup:       'Sign-in has not been set up on the server yet.',
    scope_unknown_subtype:      'The account_scopes tab names an account subtype that is not in account_types.',
    category_unknown_scope:     'The categories tab names an account group that is not in account_scopes.',
    duplicate_subcategory_key:  'Two rows in the categories tab have the same subcategory_key, or one has none.',
    category_scope_mismatch:    'A row in the categories tab has account groups that do not fit its kind.',
    category_necessity_invalid: 'In the categories tab, necessity must be essential or discretionary on spending rows and empty on all others.',
    beneficiary_self_invalid:   'The beneficiaries tab must have exactly one active row with relationship_key self.',
    lookup_icon_invalid:        'A row in account_types or categories has no icon, or a category has two different icons.',
    rates_fetch_failed:         'Today\'s rates could not be fetched. Nothing was saved; try again later.',
    no_rate:                    'There is no exchange rate for that currency on or before that date.',
    setting_unknown:            'The server does not know that setting.',
    setting_invalid:            'That value is not valid for this setting.',
    triggers_not_authorized:    'The daily fetch could not be turned on: the Apps Script project is not yet allowed to create its daily trigger. Open the project in the Apps Script editor (script.google.com), run the function authorize once and choose Allow when Google asks. Then press this again.',
    account_name_required:      'An account needs a name.',
    account_name_taken:         'Another active account already has this name.',
    account_subtype_invalid:    'Choose a type from the list.',
    account_currency_invalid:   'Choose a currency from the list.',
    account_ownership_invalid:  'Your share is a number above 0, up to 100.',
    account_tracking_invalid:   'Enter the day the opening balance was true. It cannot be in the future.',
    account_opening_invalid:    'Opening balance must be a number.',
    account_opened_invalid:     'The opening date is not a valid date.',
    account_opening_sign:       'A debt\'s opening balance is zero or negative. Any other account\'s is zero or more.',
    account_in_use:             'The type and currency cannot change once the account has transactions.',
    history_frozen:             'That date is in frozen history, which has left the sheet. Record an adjustment dated today instead, with the reason in its description.',
    dev_key_off:                'The developer key is switched off on the server (Script Property LEDGER_DEV_KEY).',
    job_not_setup:              'The local job\'s secret has not been set on the server yet (Script Property LEDGER_JOB_SECRET).',
    job_only:                   'Only the local sync job can do that.',
    checkpoint_invalid:         'The checkpoints sent were not valid, so nothing was written.',
    checkpoint_mismatch:        'The checkpoints would change a balance, so nothing was written.',
    prune_not_checkpointed:     'History can be removed only up to the date every checkpoint carries. Nothing was removed.',
    prune_not_verified:         'A row before the cut-off is not in Postgres exactly as the sheet has it, so nothing was removed. Sync again.',
    prune_row_differs:          'A row before the cut-off is not the same in the sheet and in Postgres, so nothing was removed.',
    prune_would_change_balance: 'Removing that history would change a balance, so nothing was removed.',
    rates_invalid:              'The rates sent were not valid, so nothing was written.',
    reports_invalid:            'The reports sent were not valid, so nothing was written.',
    reset_not_confirmed:        'Nothing was cleared. The confirmation words were missing or not exactly right.',
    reset_not_allowed:          'Nothing was cleared. Clearing the data is switched off; to allow it once, set the Script Property LEDGER_RESET_ALLOWED to yes.',
    restore_not_confirmed:      'Nothing was written. The confirmation words were missing or not exactly right.',
    restore_not_allowed:        'Nothing was written. Restoring the sheet is switched off; to allow it once, set the Script Property LEDGER_RESTORE_ALLOWED to yes.',
    restore_invalid:            'Nothing was written. The rows sent for the restore were not what a restore may write.',
    restore_not_empty:          'Nothing was written. A restore only fills tabs that are empty under their header row.',
    report_missing:             'That report has not been made yet. Reports are made by a sync from your machine.',
    account_tracking_in_use:    'Tracking cannot start after the account\'s first transaction. Choose that day or an earlier one.',
    subcategory_invalid:        'Choose a category from the list.',
    from_account_required:      'Choose the account the money left.',
    from_account_not_allowed:   'This category does not take money from an account.',
    from_account_ineligible:    'That account cannot be used to pay for this category.',
    to_account_required:        'Choose the account the money went into.',
    to_account_not_allowed:     'This category does not put money into an account.',
    to_account_ineligible:      'That account cannot receive money for this category.',
    request_id_invalid:         'The app could not name this save. Reload the app and try again.',
    amount_invalid:             'Enter an amount greater than zero.',
    amount_decimals:            'An amount has at most two decimal places. Enter it to the penny.',
    amount_too_large:           'That amount is too large. Enter less than 10,000,000,000.',
    from_amount_required:       'Enter the amount that left the first account as well: the two accounts hold different currencies.',
    to_amount_required:         'Enter the amount that arrived in the second account as well: the two accounts hold different currencies.',
    occurred_at_required:       'Enter when it happened.',
    date_out_of_range:          'Enter a date between 1 January 2000 and 31 December 2100.',
    text_too_long:              'That text is too long. Shorten it and save again.',
    same_account:               'The two accounts must be different.',
    amounts_differ:             'Both accounts hold the same currency, so the two amounts must be equal.',
    before_tracking:            'That is before the account\'s Tracking from date. Use a later date, or move Tracking from back on Accounts.',
    occurred_at_invalid:        'Enter when it happened. It cannot be more than a day ahead.',
    transaction_not_found:      'That transaction is no longer there. It may have been deleted somewhere else.',
    payee_not_allowed:          'A transfer or an adjustment has no payee: both sides are your own accounts.',
    payee_invalid:              'That payee is no longer in use. Choose another, or type its name.',
    payee_name_required:        'A payee needs a name with at least one letter or digit.',
    payee_name_taken:           'That name matches another payee. Merge instead.',
    payee_name_merged:          'That name was merged into another payee. Use that payee.',
    payee_merge_invalid:        'Choose a different payee that is still in use to merge into.',
    payee_link_invalid:         'A payee can be linked only to a debt account that is open, and to a beneficiary that is in use.',
    payee_type_invalid:         'Choose a type from the list.',
    payee_channel_invalid:      'Choose a channel from the list.',
    payee_not_found:            'That payee is no longer there. It may have been merged or removed somewhere else.',
    beneficiaries_not_allowed:  'Only spending says who it was for. Income, transfers and adjustments do not.',
    beneficiary_invalid:        'One of the people chosen is no longer in use. Choose again.',
    beneficiary_duplicate:      'The same person is named twice.',
    beneficiary_shares_invalid: 'The shares must each be more than 0 and add up to exactly 100.',
    beneficiary_key_taken:      'There is already a beneficiary with that name.',
    beneficiary_name_required:  'A beneficiary needs a name with at least one letter or digit.',
    beneficiary_self_required:  'One beneficiary is you. It cannot be retired or given another relationship.',
    beneficiary_attribute_invalid: 'Choose a relationship from the list, yes or no, and a birth year of four digits that is not in the future.',
    recurring_name_required:    'A recurring transaction needs a name.',
    recurring_amount_invalid:   'Enter an expected amount greater than zero.',
    recurring_schedule_invalid: 'Choose how often it happens, and the day it falls on: a day of the month from 1 to 31, a weekday, or a month.',
    recurring_dates_invalid:    'Enter the first day it can fall on. If it ends, the end cannot be before the start.',
    recurring_subcategory_invalid: 'Choose a category that is in use. An adjustment cannot recur.',
    recurring_amount_locked:    'This one has already been confirmed, so its amount stays as it was. Stop it from today and add a new one with the new amount.',
    recurring_not_found:        'That recurring transaction is no longer there. Reload and try again.',
    recurring_stopped:          'This one has already ended.',
    recurring_subcategory_mismatch: 'A confirmation keeps the category of what it confirms. To record something else, add it as a transaction of its own.',
    recurring_already_confirmed: 'That one is already confirmed for this period. Edit the transaction that confirmed it, or add this one as a transaction of its own.',
    recurring_occurrence_invalid: 'That is not a day this one is expected on. Reload and try again.',
    recurring_occurrence_done:  'That one is already recorded, so there is nothing to skip or confirm.',
    recurring_already_skipped:  'That one is already skipped. Choose Expect again to bring it back.',
    recurring_not_skipped:      'That one is not skipped, so it is expected already.',
    recurring_not_recorded:     'No transaction stands for that one any more, so there is nothing to undo. It is expected, or already confirmed.',
    recurring_not_unlinked:     'That transaction was not set apart from this recurring transaction, so there is nothing to take back.',
    recurring_link_taken:       'That transaction already confirms a recurring transaction, so it cannot confirm another.',
    recurring_link_period:      'That transaction is in another month or week than the one being confirmed.',
    budget_subcategory_invalid: 'Choose a spending subcategory that is in use.',
    budget_amount_invalid:      'A target is a number, zero or more. Leave it empty to remove the target.',
    budget_month_invalid:       'Choose the month the target starts in.',
    account_not_found:          'That account is no longer there. Reload and try again.',
    account_closed:             'That account is closed.',
    account_not_closed:         'That account is already open.',
    account_not_settled:        'The account still has a balance. Bring it to zero before closing.',
    account_still_valued:       'The account still has a value. Add a valuation of 0 dated today before closing it.',
    valuation_frozen:           'A new valuation cannot be dated in frozen history. Enter what it is worth on a later day.',
    terms_invalid:              'One of the terms is not valid. Check the numbers, the statement day (1 to 31), the rate type and the end date.',
    import_account_invalid:     'Choose an open account from the list to import into.',
    import_account_no_statement: 'A bank statement can be imported only into a bank or cash account, or a debt such as a credit card. Choose one of those.',
    import_file_empty:          'Choose a statement file first: a CSV file from your bank with at least one row.',
    import_too_large:           'That file is larger than ' + importSizeText_() + '. Split it into smaller files, for example one per month, and import them one at a time.',
    import_too_many_rows:       'That file has more than ' + IMPORT_MAX_ROWS + ' rows. Split it into smaller files, for example one per month, and import them one at a time.',
    import_not_text:            'That file is not plain text: it looks like a spreadsheet, a PDF or a file saved in another encoding. Save or download it as CSV (UTF-8), then choose it again.',
    import_unreadable:          'That file could not be read as a CSV statement. Download it again from your bank as CSV, then choose it again.',
    import_mapping_invalid:     'Choose the date column, the description column, and either one amount column or the money out and money in columns. No column can be used twice.',
    import_preview_stale:       'The file or its columns changed since the preview. Preview it again, then import.',
    import_choices_invalid:     'The rows chosen could not be read. Preview the file again, then import.',
    import_nothing_chosen:      'Tick at least one row that has a category, then import.',
    import_row_invalid:         'One of the rows chosen cannot be imported, so nothing was imported.',
    import_type_invalid:        'Choose what to import from the list.',
    import_table_empty:         'Choose a file first: a CSV file with the column names in its first row and at least one row under them.',
    import_table_unreadable:    'That file could not be read as CSV. Save it again as CSV (comma separated), then choose it again.',
    import_columns_missing:     'This file does not have the columns this kind of import needs. Download the template to see them.',
    import_table_stale:         'Something changed since the preview, so nothing was imported. Preview the file again, then import.',
    import_nothing_new:         'No row of this file can be imported: each is already there or refused.',
    export_nothing:             'There is nothing to export.',
    export_too_many:            'That is more than one file takes: at most ' + EXPORT_MAX_ROWS + ' transactions. Narrow the list, or export one month at a time.',
    reconcile_account_valued:   'That account is known by its valuations, not by a statement balance. Add a valuation on Accounts instead.',
    reconcile_date_invalid:     'Enter the date the statement closes on.',
    reconcile_date_future:      'A statement cannot close in the future. Enter a date up to today.',
    reconcile_before_tracking:  'That is before the account\'s Tracking from date. Enter a later statement date, or move Tracking from back on Accounts.',
    reconcile_frozen:           'That date is in frozen history, which has left the sheet, so a statement that closes then cannot be compared. Enter a later date.',
    reconcile_balance_invalid:  'Enter the closing balance the statement shows.',
    reconcile_before_previous:  'The account is already reconciled to a later date. Enter a later date, or choose to replace the latest reconciliation.',
    reconcile_not_matching:     'Ledger does not match the statement, so nothing was recorded. Correct the transactions, then compare again.',
    goal_name_required:         'A goal needs a name.',
    goal_kind_invalid:          'Choose what kind of goal it is: saving up, or paying off a debt.',
    goal_account_required:      'Choose the account this goal is measured by.',
    goal_account_invalid:       'That account cannot back this kind of goal. Saving up is linked to a bank, cash or investment account; paying off is linked to a debt.',
    goal_account_taken:         'That account already backs another open goal. An account backs one open goal at a time, so its balance is never counted twice.',
    goal_target_invalid:        'Enter the amount to save: a number greater than zero.',
    goal_start_invalid:         'The starting amount is a number, zero or more. Leave it empty to count the whole balance.',
    goal_nothing_to_repay:      'That debt already owes no more than the amount entered, so there is nothing to pay off.',
    goal_date_invalid:          'Enter the day to reach it by, or leave the date empty.',
    goal_date_past:             'The day to reach it by has to be after today. Enter a later date, or leave it empty.',
    goal_not_found:             'That goal is no longer there. Reload and try again.',
    goal_closed:                'That goal is already closed, so it can no longer be changed.',
    goal_not_deleted:           'That goal cannot be brought back: it is not among the deleted ones.',
    bulk_rows_invalid:          'The transactions selected could not be read. Reload the app and select them again.',
    bulk_nothing_chosen:        'Tick at least one transaction first.',
    bulk_too_many:              'That is more than one change takes: at most ' + BULK_LIMIT + ' transactions. Select fewer, and change the rest after.',
    bulk_change_invalid:        'Choose what to change them to: a category from the list, or a payee\'s name.',
    bulk_category_kind:         'That category is for another kind of transaction.',
    bulk_refused:               'One of the transactions selected cannot be changed, so nothing was changed.',
    restore_duplicate:          'It has been recorded again since it was deleted.',
    restore_gone:               'A transaction that is no longer in the sheet cannot be restored.',
    client_error_invalid:       'That report could not be read, so nothing was logged.',
    valuation_not_investment:   'Only investments are valued. This account is known by its balance.',
    valuation_value_invalid:    'Enter what it is worth: a number, zero or more.',
    valuation_date_invalid:     'Enter the day it was valued.',
    valuation_date_future:      'A valuation cannot be dated in the future. Enter a day up to today.',
  };
  if (Object.prototype.hasOwnProperty.call(known, code)) return known[code];
  const text = (code === undefined || code === null || String(code) === '' ? 'request_failed' : String(code)).replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1) + '.';
}

// Unexpected errors are logged by handler name only and never returned raw.
// A failure raised with knownFailure_ carries its own code and sentence.
function requestFailure_(handler, error) {
  return json(withMessage_(failureResult_(handler, error)));
}

function failureResult_(handler, error) {
  if (error !== undefined && error !== null && error.ledgerFailure !== undefined && error.ledgerFailure !== null) {
    console.error(handler + ': error=' + error.ledgerFailure.error);
    return { ok: false, error: error.ledgerFailure.error, message: error.ledgerFailure.message };
  }
  console.error(handler + ': error=request_failed');
  return { ok: false, error: 'request_failed' };
}

// ── Actions ───────────────────────────────────────────────────────────────────

function ping_() {
  return {
    ok: true,
    data: {
      environment:  APP_ENVIRONMENT,
      version:      APP_VERSION,
      data_version: dataVersion_(),
      totp_enabled: versions_().totp,
      // What Settings says about the authenticator code. Off is a choice, said plainly (0.46).
      totp_text:    versions_().totp ? 'Required at sign-in' : 'Off',
      server_time:  nowIso_(),
    },
  };
}
