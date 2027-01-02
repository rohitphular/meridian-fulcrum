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
    view_all_transactions: viewAllTransactions_,
    view_months: viewMonths_,
    get_transaction: getTransaction_,
    match_payee: matchPayee_,
    view_suggestions: viewSuggestions_,
    view_payees: viewPayees_,
    view_beneficiaries: viewBeneficiaries_,
    view_home: viewHome_,
    view_recurring: viewRecurring_,
    view_debts: viewDebts_,
    view_budget: viewBudget_,
    check_balances: checkBalances_,
    check_columns: checkColumns_,
    check_reset: checkReset_,
    view_reset: viewReset_,
    view_report: viewReport_,
    view_import: viewImport_,
    view_insights: viewInsights_,
    view_insight: viewInsight_,
    export_transactions: exportTransactions_,
    view_reconcile: viewReconcile_,
    view_forecast: viewForecast_,
    view_goals: viewGoals_,
    view_owed: viewOwed_,
    view_projects: viewProjects_,
    view_project: viewProject_,
    view_explore: viewExplore_,
    view_attention: viewAttention_,
  };
}

function postActions_() {
  return {
    seed_lookups: seedLookups_,
    fetch_rates_today: fetchRatesNow_,
    update_setting: updateSetting_,
    save_debt_plan: saveDebtPlan_,
    save_quote: saveQuote_,
    delete_quote: deleteQuote_,
    install_triggers: installTriggers_,
    remove_triggers: removeTriggers_,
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
    confirm_recurring_all: confirmRecurringAll_,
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
    create_owed: createOwed_,
    update_owed: updateOwed_,
    repay_owed: repayOwed_,
    delete_owed: deleteOwed_,
    restore_owed: restoreOwed_,
    create_project: createProject_,
    update_project: updateProject_,
    close_project: closeProject_,
    reopen_project: reopenProject_,
    remove_project: removeProject_,
    clear_client_errors: clearClientErrors_,
    // The local job only (window-core.gs, reports-core.gs): each also needs the job's secret.
    write_rates: writeRates_,
    write_checkpoints: writeCheckpoints_,
    prune_before: pruneBefore_,
    write_reports: writeReports_,
    write_archive: writeArchive_,
    // Clears the data (reset-core.gs). Off unless the owner has switched it on.
    reset_data: resetData_,
    // The button in Settings, and the job saying the database is done (reset-factory.gs).
    factory_reset: factoryReset_,
    finish_reset: finishReset_,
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
  // What the app may have written by now itself says nothing of what the owner saved.
  const keys = PropertiesService.getScriptProperties().getKeys().filter(function(key) { return key !== COLUMN_ORDER_PROPERTY && key !== OLD_TABS_PROPERTY; });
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
    upgradeSheet_();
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
