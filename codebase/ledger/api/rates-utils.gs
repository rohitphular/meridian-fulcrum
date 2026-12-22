// =============================================================================
// LEDGER — Rates utils: days as text, reading the rates tab, and the one place
// conversion happens (rateOn_, convert_).
// =============================================================================

// A day as yyyy-MM-dd. Sheets hands a date cell back as a Date at midnight in
// the spreadsheet's timezone; a typed cell comes back as text.
function dayText_(value) {
  if (value === null || value === undefined || value === '') return '';
  if (Object.prototype.toString.call(value) === '[object Date]') {
    if (isNaN(value.getTime())) return '';
    return Utilities.formatDate(value, SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(), 'yyyy-MM-dd');
  }
  const text = String(value).trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : '';
}

// A local date-time as yyyy-MM-ddTHH:mm:ss, the way `*_at` columns that carry
// their own timezone are stored. Sheets may hand such a cell back as a Date.
const WALL_TIME_PATTERN = "yyyy-MM-dd'T'HH:mm:ss";
function wallTimeText_(value) {
  if (Object.prototype.toString.call(value) === '[object Date]') {
    if (isNaN(value.getTime())) return '';
    return Utilities.formatDate(value, SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(), WALL_TIME_PATTERN);
  }
  return cleanTrackingFrom_(value);
}

// The wall time in `zone` at an instant.
function wallTimeIn_(date, zone) {
  return Utilities.formatDate(date, zone, WALL_TIME_PATTERN);
}

// Today in the home timezone.
function todayText_() {
  return Utilities.formatDate(new Date(), settingValue_('home_timezone'), 'yyyy-MM-dd');
}

// Whole days from one yyyy-MM-dd to another.
function daysBetween_(from, to) {
  return Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000);
}

// "Mon 21 Dec 2026"
function dayLabel_(day) {
  const date = new Date(day + 'T00:00:00Z');
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return names[date.getUTCDay()] + ' ' + date.getUTCDate() + ' ' + months[date.getUTCMonth()] + ' ' + date.getUTCFullYear();
}

function ratesSheet_() {
  return getOrCreateSheet(EXCHANGE_RATES_SHEET, RATE_COLUMNS, { keyColumns: RATE_KEY_COLUMNS });
}

// Live rate rows as { rate_on, currency_code, rate, source }, usable ones only.
function readRates_() {
  return liveRows_(sheetToObjects(ratesSheet_())).map(function(row) {
    return { rate_on: dayText_(row.rate_on), currency_code: String(row.currency_code).trim(), rate: Number(row.rate), source: String(row.source).trim(),
      created_at: isoText_(row.created_at), id: textOf_(row.id).toLowerCase() };
  }).filter(function(row) {
    return row.rate_on !== '' && row.currency_code !== '' && Number.isFinite(row.rate) && row.rate > 0;
  });
}

// Rates by currency, each list oldest first. Read once per data version:
// a screen converting many amounts reads the tab one time.
let RATE_INDEX_ = null;
function rateIndex_() {
  const version = dataVersion_();
  if (RATE_INDEX_ !== null && RATE_INDEX_.version === version) return RATE_INDEX_.byCurrency;
  const byCurrency = {};
  readRates_().forEach(function(row) {
    if (!Object.prototype.hasOwnProperty.call(byCurrency, row.currency_code)) byCurrency[row.currency_code] = [];
    byCurrency[row.currency_code].push(row);
  });
  Object.keys(byCurrency).forEach(function(code) {
    // Two rows for one day and currency: the one made last is the rate, and
    // of two made in the same instant the one with the greater id. The copy
    // in Postgres orders them the same way (jobs/views/figures.py).
    byCurrency[code].sort(function(a, b) {
      return a.rate_on < b.rate_on ? -1 : a.rate_on > b.rate_on ? 1
        : a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
  });
  RATE_INDEX_ = { version: version, byCurrency: byCurrency };
  return byCurrency;
}

// Units of `currency` that buy one gram of gold: the latest rate on or before
// `date`. One rule covers weekends, holidays and a failed fetch.
// A date before the first stored rate is NOT given the earliest rate: a later
// rate is never used for an earlier day, so that throws `no_rate` as well.
function rateOn_(currency, date) {
  if (currency === GOLD_CODE) return 1;
  const day = dayText_(date);
  const rows = rateIndex_()[currency];
  if (rows === undefined || day === '') throw new Error('no_rate');
  for (let i = rows.length - 1; i >= 0; i--) {
    if (rows[i].rate_on <= day) return rows[i].rate;
  }
  throw new Error('no_rate');
}

// The two rates an amount is converted with: both from the same day, the
// latest day on or before `date` on which BOTH currencies have a rate. A rate
// from Friday is never crossed with one from Monday: each is the price of
// gold that day, and gold moved in between. Gold itself is always 1, so with
// gold on one side it is the other currency's latest rate.
// Throws `no_rate` when there is no such day.
function ratePair_(from, to, date) {
  if (from === GOLD_CODE) return { from: 1, to: rateOn_(to, date) };
  if (to === GOLD_CODE) return { from: rateOn_(from, date), to: 1 };
  const day = dayText_(date);
  const index = rateIndex_();
  const a = index[from], b = index[to];
  if (a === undefined || b === undefined || day === '') throw new Error('no_rate');
  let i = a.length - 1, j = b.length - 1;
  while (i >= 0 && a[i].rate_on > day) i--;
  while (j >= 0 && b[j].rate_on > day) j--;
  while (i >= 0 && j >= 0) {
    if (a[i].rate_on === b[j].rate_on) return { from: a[i].rate, to: b[j].rate };
    if (a[i].rate_on > b[j].rate_on) i--; else j--;
  }
  throw new Error('no_rate');
}

// The only place an amount changes currency.
function convert_(amount, from, to, date) {
  if (from === to) return amount;
  const pair = ratePair_(from, to, date);
  return amount * pair.to / pair.from;
}
