// =============================================================================
// LEDGER — Config: constants shared by every .gs file via the GAS global scope.
// Sheet names live here and nowhere else.
// =============================================================================

const APP_VERSION     = '0.1';
const APP_ENVIRONMENT = 'prod';   // there is one environment

// Every table carries these four columns after its own (see getOrCreateSheet).
const SYNC_COLUMNS = ['id', 'created_at', 'updated_at', 'deleted_at'];

// Script Property holding the counter that invalidates cached views.
const DATA_VERSION_PROPERTY = 'DATA_VERSION';

// CacheService limits: 6 hours per entry, 100 KB per value.
const VIEW_CACHE_TTL_SECONDS = 21600;
const VIEW_CACHE_MAX_BYTES   = 95000;

// Sheet names. Later tasks add one constant per tab.
