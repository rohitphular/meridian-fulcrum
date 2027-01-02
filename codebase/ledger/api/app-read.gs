// =============================================================================
// LEDGER — Reads: how a question (a GET action and what was sent with it) is
// answered at the least cost (0.47). One path for the page's GET, for several
// questions sent together (view_batch) and for a developer read.
//
//   1. Script Properties, once: the versions (app-versions.gs).
//   2. The cache, once: the whole answer to each question, and the tabs the
//      questions are made from. An answer found is sent as it is: the sheet is
//      never opened.
//   3. For an answer not found, its handler runs. A tab it needs that the
//      cache did not have is read from the sheet, once, in two calls.
//   4. The cache, once: the answers worked out and the tabs read, stored.
//
// A whole answer is kept when its plan says so, it succeeded, and it looked at
// no tab its plan does not name (so the versions in its key cover everything
// it was made from). It is used again only on the day it was made, in the home
// timezone: a figure that depends on today is worked out again tomorrow.
// =============================================================================

// Names sent with every request that say who is asking, not what is asked.
const READ_META_FIELDS = ['token', 'ip', 'city', 'country', 'ua', 'action'];
// How many questions one view_batch may carry.
const READ_BATCH_MAX = 12;

// For each GET action: the tabs its answer may be made from, and whether the
// whole answer is kept. Built inside a function (load order). An action that
// is not here is answered from the sheet's tabs and never kept whole.
function readPlans_() {
  const lists = [SETTINGS_SHEET, ACCOUNT_TYPE_GROUPS_SHEET, SCOPES_SHEET, CATEGORY_KINDS_SHEET, CATEGORY_GROUPS_SHEET, ACCOUNT_TYPES_SHEET, ACCOUNT_SCOPES_SHEET, CATEGORIES_SHEET, CURRENCIES_SHEET, BENEFICIARIES_SHEET];
  // Every tab a figure can come from.
  const book = lists.concat([EXCHANGE_RATES_SHEET, ACCOUNTS_SHEET, ACCOUNT_TERMS_SHEET, ACCOUNT_VALUATIONS_SHEET, TRANSACTIONS_SHEET, ACCOUNT_CHECKPOINTS_SHEET,
    PAYEES_SHEET, TRANSACTION_BENEFICIARIES_SHEET, RECURRING_SHEET, RECURRING_SKIPS_SHEET, RECURRING_EXCLUSIONS_SHEET,
    BUDGETS_SHEET, GOALS_SHEET, RECONCILIATIONS_SHEET, REPORTS_SHEET, PROJECTS_SHEET, OWED_SHEET, OWED_REPAYMENTS_SHEET]);
  const kept = function(tabs) { return { tabs: tabs, keep: true }; };
  const asked = function(tabs) { return { tabs: tabs, keep: false }; };
  return {
    // Says what the server is, now: never kept, and made from no tab.
    ping:                      asked([]),
    // Checks of the sheet as it is: worked out every time.
    check_lookups:             asked(lists),
    check_balances:            asked(book),
    check_columns:             asked(book.concat([ARCHIVE_SHEET, ARCHIVE_SHEET_WAS])),
    // What a factory reset would clear, and whether one waits for the local job.
    view_reset:                asked(book),
    check_reset:               asked([]),
    // Asked as the user types, or once for a file: not worth a place in the cache.
    match_payee:               asked(book),
    get_transaction:           asked(book),
    export_transactions:       asked(book),
    // The fixed lists, and what little of the book they look at.
    view_categories:           kept(lists.concat([ACCOUNTS_SHEET])),
    // Who spending is for, and what was spent for each (a screen of its own since 0.54): figures of the whole book.
    view_beneficiaries:        kept(book),
    // Settings also shows the app's own problems.
    view_settings:             kept(book.concat([CLIENT_ERRORS_SHEET])),
    get_options:               kept(book),
    view_accounts:             kept(book),
    view_transactions:         kept(book),
    // Every month: the one answer that also reads what has left the sheet (archive-core.gs).
    view_all_transactions:     kept(book.concat([ARCHIVE_SHEET, ARCHIVE_SHEET_WAS])),
    view_months:               kept(book),
    view_payees:               kept(book),
    view_home:                 kept(book),
    view_recurring:            kept(book),
    view_suggestions:          kept(book),
    view_debts:                kept(book),
    view_budget:               kept(book),
    view_report:               kept(book),
    view_import:               kept(book),
    view_insights:             kept(book),
    view_insight:              kept(book),
    view_reconcile:            kept(book),
    view_forecast:             kept(book),
    view_goals:                kept(book),
    view_owed:                 kept(book),
    view_projects:             kept(book),
    view_project:              kept(book),
    view_explore:              kept(book),
    view_attention:            kept(book),
  };
}

// The plan of an action. The settings tab is part of every kept one: it holds
// the home timezone, which says what day an answer was made on.
function readPlan_(action) {
  const plans = readPlans_();
  return Object.prototype.hasOwnProperty.call(plans, action) ? plans[action] : { tabs: [], keep: false };
}

function hexDigest_(text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)
    .map(function(byte) { return ('0' + ((byte + 256) % 256).toString(16)).slice(-2); }).join('');
}

// The key a whole answer is kept under: the app's version, the action, what
// was asked (without who asked), and the version of every tab in the plan.
function answerCacheKey_(action, params, plan) {
  const asked = Object.keys(params).filter(function(name) { return READ_META_FIELDS.indexOf(name) === -1; }).sort()
    .map(function(name) { return [name, String(params[name])]; });
  const tabs = plan.tabs.slice().sort().map(function(name) { return name + '=' + tabVersion_(name); });
  // Whether sign-in takes an authenticator code (0.53) and whether a factory reset waits for a sync (0.73) are
  // part of an answer too, as Settings says both: they are no tab's.
  return 'lg:q:' + action + ':' + hexDigest_(JSON.stringify([APP_VERSION, action, asked, tabs, versions_().totp === true, versions_().factory])).slice(0, 32);
}

function homeDay_(zone) {
  return Utilities.formatDate(new Date(), zone, 'yyyy-MM-dd');
}

// A kept answer that may be sent: made today, and whole. The entry is
// { z: home timezone, d: the day it was made, r: the answer, t: the tabs it was made from }.
function keptAnswer_(entry) {
  if (entry === null || typeof entry !== 'object' || typeof entry.z !== 'string' || typeof entry.d !== 'string' || !Array.isArray(entry.t)) return null;
  if (entry.r === null || typeof entry.r !== 'object' || entry.r.ok !== true) return null;
  let today = '';
  try { today = homeDay_(entry.z); } catch (_) { return null; }
  return today === entry.d ? entry : null;
}

// Answers each question of `questions` ([{ action, …params }]), in order.
// The execution must be a read. Never throws: a handler that fails answers
// for itself alone.
function answerReads_(questions) {
  return answerWork_(questions).map(function(item) { return item.result; });
}

// The same, with what is known about each answer: { result, tabs }. `tabs` is
// the names of the tabs the answer was made from (every tab its handler looked
// at, so nothing outside them can change it), or null for an answer that is
// never kept.
function answerWork_(questions) {
  const table = getActions_();
  const usable = cacheUsable_();
  const work = questions.map(function(params) {
    const action = params !== null && typeof params === 'object' ? params.action : '';
    const handler = lookupAction_(table, action);
    const plan = readPlan_(action);
    return { params: params, action: action, handler: handler, plan: plan, key: handler !== null && plan.keep && usable ? answerCacheKey_(action, params, plan) : null, result: null, tabs: null };
  });

  // One read of the cache for everything: the answers, and the tabs behind them.
  const tabs = [];
  work.forEach(function(item) {
    if (item.handler === null) return;
    item.plan.tabs.forEach(function(name) { if (tabs.indexOf(name) === -1 && !Object.prototype.hasOwnProperty.call(EXECUTION_.tabs, name)) tabs.push(name); });
  });
  let hits = {};
  if (usable) {
    const keys = work.filter(function(item) { return item.key !== null; }).map(function(item) { return item.key; }).concat(tabs.map(tabCacheKey_));
    if (keys.length > 0) hits = cacheGetMany_(keys.filter(function(key, at) { return keys.indexOf(key) === at; }));
    tabs.forEach(function(name) { EXECUTION_.asked[name] = true; });
  }

  const store = {};
  let tabsTaken = false;
  work.forEach(function(item) {
    if (item.handler === null) { item.result = { ok: false, error: 'unknown_action' }; return; }
    const kept = item.key !== null && Object.prototype.hasOwnProperty.call(hits, item.key) ? keptAnswer_(hits[item.key]) : null;
    if (kept !== null) { item.result = kept.r; item.tabs = kept.t; return; }
    if (!tabsTaken) { takeCachedTabs_(tabs, hits); tabsTaken = true; }
    // Nothing an earlier answer worked out is in hand: every tab this one uses is seen to be used.
    forgetIndexes_();
    EXECUTION_.seen = {};
    item.computed = true;
    try {
      item.result = timed_('handler:' + item.action, function() { return item.handler(item.params); });
    } catch (error) {
      item.result = failureResult_('answerReads_', error);
      return;
    }
    if (!item.plan.keep || item.result === null || typeof item.result !== 'object' || item.result.ok !== true) return;
    const seen = Object.keys(EXECUTION_.seen).sort();
    // A tab outside the plan was looked at: the key says nothing about it, so the answer is not kept.
    const strays = seen.filter(function(name) { return item.plan.tabs.indexOf(name) === -1; });
    if (strays.length > 0) { console.warn('answerReads_: not_kept action=' + item.action + ' tabs=' + strays.join(',')); return; }
    item.tabs = seen;
    if (item.key === null) return;
    try {
      const zone = settingValue_('home_timezone');
      store[item.key] = { z: zone, d: homeDay_(zone), r: item.result, t: seen };
    } catch (_) {
      console.warn('answerReads_: not_kept action=' + item.action);
    }
  });

  if (usable) {
    const fresh = freshTabsToCache_();
    Object.keys(fresh).forEach(function(key) { store[key] = fresh[key]; });
    cachePutMany_(store);
  }
  work.forEach(function(item) { console.log('answerReads_: action=' + item.action + ' answer=' + (item.computed === true ? 'computed' : item.result !== null && item.result.ok === true ? 'kept' : 'refused')); });
  return work;
}

// Runs a read that is not one of the GET actions (a preview sent as a POST),
// with every tab it may need asked of the cache in one call first.
function readWithTabs_(fn) {
  const usable = cacheUsable_();
  if (usable) loadCachedTabs_(readPlan_('view_home').tabs);
  const result = fn();
  if (usable) cachePutMany_(freshTabsToCache_());
  return result;
}

// ── view_batch ────────────────────────────────────────────────────────────────

// Several questions in one request: `q` is a JSON list of { action, …fields },
// every value text. Answers { answers: [...] }, one per question and in their
// order, each exactly what its own GET would have answered, with `tabs`: the
// names of the tabs it was made from (what a change's `changed` is held
// against by the page; absent when the answer must always be asked for again).
function viewBatch_(params) {
  let questions = null;
  try { questions = JSON.parse(params.q); } catch (_) { questions = null; }
  if (!batchReadable_(questions)) return { ok: false, error: 'invalid_request' };
  return { ok: true, data: { answers: batchAnswers_(questions) } };
}

// True for a list of questions one request may carry: 1 to READ_BATCH_MAX of { action, …text fields }.
function batchReadable_(questions) {
  if (!Array.isArray(questions) || questions.length === 0 || questions.length > READ_BATCH_MAX) return false;
  return questions.every(function(question) {
    return question !== null && typeof question === 'object' && !Array.isArray(question) && typeof question.action === 'string' && question.action !== 'view_batch'
      && Object.keys(question).every(function(name) { return typeof question[name] === 'string' && READ_META_FIELDS.indexOf(name) === -1 || name === 'action'; });
  });
}

function batchAnswers_(questions) {
  return answerWork_(questions).map(function(item) {
    const answer = Object.assign({}, withMessage_(item.result));
    if (item.tabs !== null && answer.ok === true) answer.tabs = item.tabs.slice();
    return answer;
  });
}

// ── A change that answers what the page asks next (0.52) ──────────────────────

// A change (or a sign-in) may carry `then`: the questions the page would send
// the moment it is answered (the screen in front, the header, the bell). They
// are answered here, after the change has been written, its versions have
// moved and the lock is released: a read like any other, in an execution of
// its own, so each answer is exactly what a GET sent next would have been
// told. One round trip to Google instead of two. Only a change that succeeded
// is followed; a `then` that cannot be read, or a read that fails, leaves the
// change's own answer as it is (the page then asks for itself, as before).
function thenAnswered_(result, then) {
  if (result === null || typeof result !== 'object' || result.ok !== true || !batchReadable_(then)) return result;
  // Only what a screen is drawn from: nothing that is a file or a check.
  const views = then.every(function(question) { return question.action === 'get_options' || question.action.indexOf('view_') === 0; });
  if (!views) return result;
  try {
    newExecution_('read');
    result.then = batchAnswers_(then);
  } catch (_) {
    console.error('thenAnswered_: error=request_failed');
    delete result.then;
  }
  return result;
}
