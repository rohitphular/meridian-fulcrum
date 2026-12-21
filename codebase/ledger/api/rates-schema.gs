// =============================================================================
// LEDGER — Rates: table shape and the source the daily fetch reads.
// A rate is the units of a currency that buy one gram of gold on a day.
// =============================================================================

const RATE_COLUMNS = ['rate_on', 'currency_code', 'rate', 'source'];
const RATE_KEY_COLUMNS = ['rate_on', 'currency_code'];
const RATE_DECIMALS = 8;
const RATE_SOURCE_SCRIPT = 'script';   // rows written by the daily fetch here

// Gold is the base: it has no rows and its rate is always 1.
const GOLD_CODE = 'XAU';

// Yahoo Finance, the source the forex job uses. No key.
//   GC=F    gold, US dollars per troy ounce
//   <CCY>=X units of CCY per US dollar
const RATES_SOURCE_NAME = 'Yahoo Finance';
const RATES_SOURCE_URL = 'https://query1.finance.yahoo.com/v8/finance/chart/';
const RATES_GOLD_SYMBOL = 'GC=F';
const RATES_QUOTE_CURRENCY = 'USD';
const GRAMS_PER_TROY_OUNCE = 31.1034768;

// The newest rate set is stale when it is more than this many days old.
const RATES_STALE_AFTER_DAYS = 2;

// The daily trigger: this handler, at this hour in the script's timezone.
const RATES_TRIGGER_HANDLER = 'dailyRates';
const RATES_TRIGGER_HOUR = 6;
