// =============================================================================
// LEDGER — Config: constants shared by every .gs file via the GAS global scope.
// Sheet names live here and nowhere else.
// =============================================================================

const APP_VERSION     = '1.15';
const APP_ENVIRONMENT = 'prod';   // there is one environment

// Every table carries these four columns around its own: the id first, the
// three times last (declaredColumns_ in app-sheets.gs).
const TIME_COLUMNS = ['created_at', 'updated_at', 'deleted_at'];
const SYNC_COLUMNS = ['id'].concat(TIME_COLUMNS);

// Script Property that says every tab has its columns in the declared order
// (orderTabs_ in app-upgrade.gs): the mark below, or that with the day of a
// try that left a tab out of order. Raise the mark when an order changes.
const COLUMN_ORDER_PROPERTY = 'LEDGER_COLUMN_ORDER';
const COLUMN_ORDER          = '1.14';
// Script Property set once the tabs nothing uses have been removed
// (removeOldTabs_ in app-upgrade.gs): nothing is ever removed again.
const OLD_TABS_PROPERTY = 'LEDGER_OLD_TABS_REMOVED';

// Columns that hold what a person typed, or a key made from it, in any tab.
// Every string written to one is stored as text exactly as typed: Sheets would
// otherwise turn `March 2026`, `7/11`, `10:30`, `50%`, `007`, `1e5` or `TRUE`
// into a date, a number or a boolean (see cellValue_). Every other column
// holds values the app makes itself: ids, keys from the fixed lists, days,
// timestamps and numbers.
const TEXT_COLUMNS = [
  'name', 'institution', 'notes', 'note', 'description', 'area', 'city', 'country',
  'beneficiary_key', 'beneficiary_value',
  'ip', 'user_agent',
  'app_version', 'message', 'stack',
];

// What marks a tab as Ledger's own when its header row is in doubt (see
// getOrCreateSheet). The old app's tabs had `id` and `updated_at` too, but
// never `deleted_at`.
const LEDGER_TAB_COLUMNS = ['id', 'updated_at', 'deleted_at'];

// Script Property holding the counter that invalidates cached views.
const DATA_VERSION_PROPERTY = 'DATA_VERSION';

// CacheService limits: 6 hours per entry, 100 KB per value, and 1,000 entries: past that it keeps the 900 that end
// last. What is kept to be quick ends well before a session does (0.78), so a run of changes never pushes out the
// session and asks for the PIN in the middle of the work.
const VIEW_CACHE_TTL_SECONDS = 3600;
const VIEW_CACHE_MAX_BYTES   = 95000;

// Sheet names. Later tasks add one constant per tab.
const AUDIT_SHEET = 'audit_access';
// The lists the next three belong to (1.12, lookups-parents.gs).
const ACCOUNT_TYPE_GROUPS_SHEET = 'account_type_groups';
const SCOPES_SHEET         = 'scopes';
const CATEGORY_KINDS_SHEET = 'category_kinds';
const CATEGORY_GROUPS_SHEET = 'category_groups';
const ACCOUNT_TYPES_SHEET  = 'account_types';
const ACCOUNT_SCOPES_SHEET = 'account_scopes';
const CATEGORIES_SHEET     = 'categories';
const CURRENCIES_SHEET     = 'currencies';
const BENEFICIARIES_SHEET  = 'beneficiaries';
const EXCHANGE_RATES_SHEET = 'exchange_rates';
const SETTINGS_SHEET       = 'settings';
const ACCOUNTS_SHEET           = 'accounts';
const ACCOUNT_TERMS_SHEET      = 'account_terms';
const ACCOUNT_VALUATIONS_SHEET = 'account_valuations';
const TRANSACTIONS_SHEET       = 'transactions';
const PAYEES_SHEET             = 'payees';
const TRANSACTION_BENEFICIARIES_SHEET = 'transaction_beneficiaries';
const RECURRING_SHEET          = 'recurring_transactions';
const RECURRING_SKIPS_SHEET    = 'recurring_skips';
const RECURRING_EXCLUSIONS_SHEET = 'recurring_exclusions';
const BUDGETS_SHEET            = 'budgets';
const ACCOUNT_CHECKPOINTS_SHEET = 'account_checkpoints';
const REPORTS_SHEET             = 'reports';
const RECONCILIATIONS_SHEET     = 'reconciliations';
const GOALS_SHEET               = 'goals';
const PROJECTS_SHEET            = 'projects';
const OWED_SHEET                = 'owed';
const OWED_REPAYMENTS_SHEET     = 'owed_repayments';
const CLIENT_ERRORS_SHEET       = 'client_errors';
const ARCHIVE_SHEET             = 'older_transactions';

// Script Property set once the daily rates trigger is installed.
const RATES_TRIGGER_PROPERTY = 'RATES_TRIGGER_INSTALLED';

// Clearing every tab of data (reset_data in reset-core.gs). The action answers
// only while this Script Property holds exactly RESET_ALLOWED_VALUE, and
// removes the property itself after a run, so it is off unless the owner has
// just switched it on. The request must also carry RESET_CONFIRM_TEXT, typed
// out, as its `confirm` field.
const RESET_ALLOWED_PROPERTY = 'LEDGER_RESET_ALLOWED';
const RESET_ALLOWED_VALUE    = 'yes';
const RESET_CONFIRM_TEXT     = 'CLEAR ALL LEDGER DATA';
// The id the local job gave the last reset that finished, written by
// reset_data itself. The same id sent again is answered as done, with nothing
// touched: the job asks again when the answer to its first request was lost,
// and must know whether to clear Postgres. Never set by hand.
const RESET_LAST_PROPERTY   = 'LEDGER_LAST_RESET';

// The mark a factory reset leaves for the local job (reset-factory.gs), until
// the job has emptied the database. Never set by hand.
const FACTORY_RESET_PROPERTY = 'LEDGER_FACTORY_RESET';

// Writing the sheet's tabs again from Postgres (restore_data in
// restore-core.gs), for a sheet that was lost or damaged. Armed the same way
// as the reset: the action answers only while this Script Property holds
// exactly RESTORE_ALLOWED_VALUE, removes it after one success, and needs
// RESTORE_CONFIRM_TEXT, typed out, as its `confirm` field. It only ever fills
// tabs that are empty under their header row.
const RESTORE_ALLOWED_PROPERTY = 'LEDGER_RESTORE_ALLOWED';
const RESTORE_ALLOWED_VALUE    = 'yes';
const RESTORE_CONFIRM_TEXT     = 'RESTORE LEDGER SHEET';

// A tab left by the old expense tracker under a name Ledger needs is renamed
// with this prefix, never changed or deleted (see getOrCreateSheet).
const OLD_SHEET_PREFIX = 'old_';

// ── Sign-in ───────────────────────────────────────────────────────────────────

// Script Properties. The same names are used by the Python jobs' environment file.
const PIN_PROPERTY          = 'MERIDIAN_FULCRUM_PIN';
const TOTP_SECRET_PROPERTY  = 'MERIDIAN_FULCRUM_SECRET';
const TOTP_ENABLED_PROPERTY = 'TOTP_ENABLED';
// The names these two had before they were renamed. The prod project still
// holds them under the old names, so both are read: new name first.
const PIN_PROPERTY_OLD         = 'PIN_SECRET';
const TOTP_SECRET_PROPERTY_OLD = 'TOTP_SECRET';

// One row per address. A log, not a table: no sync columns, never synced.
const AUDIT_COLUMNS = [
  'ip', 'city', 'country', 'user_agent',
  'first_seen', 'last_seen',
  'total_attempts', 'success_count', 'failure_count', 'last_failed_at',
  'is_locked', 'locked_at'
];

// What went wrong in the app on a device, as the app reported it (0.35,
// client-errors-core.gs). A log like audit_access: no sync columns, never
// synced, never restored, kept by a reset. Never an amount, a name or a token:
// the app scrubs what it sends and the server scrubs it again.
const CLIENT_ERROR_COLUMNS = [
  'logged_at', 'occurred_at', 'app_version', 'section', 'action', 'kind',
  'message', 'stack', 'viewport', 'online', 'user_agent',
];
// The tab keeps this many rows, the newest; older ones go as new ones arrive.
const CLIENT_ERRORS_KEEP = 500;

// Consecutive wrong sign-ins from one address before it is locked.
const MAX_FAILURES = 3;

// A session lasts 6 hours (also the longest CacheService will hold an entry).
const SESSION_TTL_SECONDS = 21600;

// Wrong sign-ins from anywhere, within the window, before sign-in pauses for
// everyone. The address above is reported by the browser and can be faked;
// this limit cannot.
const VERIFY_MAX_FAILURES    = 5;
const VERIFY_WINDOW_SECONDS  = 900;

// The developer's read-only key (app-router.gs, devRead_). Off while the property is missing.
const DEV_KEY_PROPERTY   = 'LEDGER_DEV_KEY';
const DEV_KEY_MIN_LENGTH = 32;
