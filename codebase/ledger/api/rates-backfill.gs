// =============================================================================
// LEDGER — Rates: the days the book needs a rate for and has none (0.47).
//
// A statement imported from last year brings transactions dated before the
// first rate the sheet holds. Nothing can convert them ("There is no exchange
// rate for INR on some of these dates") until those days have a rate. The
// server fetches them itself: after every import, with the daily fetch, and
// when Settings fetches today's rates. Nothing here depends on a sync.
//
// The rule does not change: an amount is converted at the rate of its day,
// else at the latest earlier one. A day is "uncovered" when a transaction in
// a currency other than the display currency is dated on it and no day on or
// before it holds a rate for both. The source is asked once per symbol for the
// span from a week before the first uncovered day to the last one (the week
// finds the trading day before a weekend or a holiday), and every day in that
// span the source has a whole set for, and the sheet has none, is written:
// all of a day or nothing, and a rate that exists is never changed.
// Same source, symbols and arithmetic as the daily fetch (rates-core.gs) and
// the local job (jobs/rates/source.py).
// =============================================================================

// The longest span one run asks the source for. Older uncovered days wait for
// the next run, and are counted in what the run answers.
const RATES_BACKFILL_MAX_DAYS = 800;
// Days asked for before the first uncovered day.
const RATES_BACKFILL_LEAD_DAYS = 7;
// A run stops asking the source once it has spent this long.
const RATES_BACKFILL_MAX_MS = 90000;

function addDays_(day, count) {
  return new Date(Date.parse(day + 'T00:00:00Z') + count * 86400000).toISOString().slice(0, 10);
}

// The days no amount of the book can be converted on, oldest first.
function uncoveredRateDays_() {
  const display = settingValue_('display_currency');
  const currencyOf = {};
  readAccounts_().forEach(function(account) { currencyOf[String(account.id)] = textOf_(account.currency_code); });
  const days = {};
  liveRows_(readTransactions_()).forEach(function(row) {
    const day = wallTimeText_(row.occurred_at).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Object.prototype.hasOwnProperty.call(days, day)) return;
    [row.from_account_id, row.to_account_id].forEach(function(id) {
      const currency = currencyOf[String(id)];
      if (currency === undefined || currency === '' || currency === display) return;
      try { ratePair_(currency, display, day); }
      catch (_) { days[day] = true; }
    });
  });
  return Object.keys(days).sort();
}

// One symbol's closes by trading day (the exchange's own day), or null. Never throws.
function fetchCloses_(symbol, first, last) {
  const from = Math.floor(Date.parse(addDays_(first, -1) + 'T00:00:00Z') / 1000);
  const to = Math.floor(Date.parse(addDays_(last, 2) + 'T00:00:00Z') / 1000);
  let response;
  try {
    response = UrlFetchApp.fetch(RATES_SOURCE_URL + encodeURIComponent(symbol) + '?interval=1d&period1=' + from + '&period2=' + to, { muteHttpExceptions: true });
  } catch (error) {
    console.warn('fetchCloses_: symbol=' + symbol + ' error=fetch_failed');
    return null;
  }
  if (response.getResponseCode() !== 200) {
    console.warn('fetchCloses_: symbol=' + symbol + ' status=' + response.getResponseCode());
    return null;
  }
  let body;
  try { body = JSON.parse(response.getContentText()); }
  catch (error) { console.warn('fetchCloses_: symbol=' + symbol + ' error=invalid_json'); return null; }
  const result = body !== null && typeof body === 'object' && body.chart && Array.isArray(body.chart.result) ? body.chart.result[0] : null;
  const zone = result && result.meta ? result.meta.exchangeTimezoneName : null;
  const stamps = result && Array.isArray(result.timestamp) ? result.timestamp : [];
  const quote = result && result.indicators && Array.isArray(result.indicators.quote) ? result.indicators.quote[0] : null;
  const closes = quote && Array.isArray(quote.close) ? quote.close : [];
  if (result === null || typeof zone !== 'string' || !isTimezone_(zone)) {
    console.warn('fetchCloses_: symbol=' + symbol + ' error=not_a_chart');
    return null;
  }
  const days = {};
  stamps.forEach(function(stamp, at) {
    const close = closes[at];
    if (typeof stamp !== 'number' || typeof close !== 'number' || !Number.isFinite(close) || close <= 0) return;
    // Later bars of the same day replace earlier ones.
    days[Utilities.formatDate(new Date(stamp * 1000), zone, 'yyyy-MM-dd')] = close;
  });
  return days;
}

// Whole sets by day: only the days that have gold and every currency.
function deriveRateSets_(gold, perQuote, codes) {
  const sets = {};
  Object.keys(gold).forEach(function(day) {
    const gram = gold[day] / GRAMS_PER_TROY_OUNCE;
    const rates = {};
    for (let i = 0; i < codes.length; i++) {
      const price = codes[i] === RATES_QUOTE_CURRENCY ? 1 : perQuote[codes[i]][day];
      if (price === undefined) return;
      const rate = Number((gram * price).toFixed(RATE_DECIMALS));
      if (!(rate > 0)) return;
      rates[codes[i]] = rate;
    }
    sets[day] = rates;
  });
  return sets;
}

// Fetches and writes what is missing. Answers
//   { wanted, added, remaining, failed }
// wanted: uncovered days found; added: days written; remaining: uncovered days
// still without a rate after this run (older than one run reaches, or days
// the source could not give); failed: the source could not be read.
// Never throws, and never fails the change it runs inside.
function backfillRates_() {
  const none = { wanted: 0, added: 0, remaining: 0, failed: false };
  try {
    const uncovered = uncoveredRateDays_();
    if (uncovered.length === 0) return none;
    const today = todayText_();
    const codes = readLookup_('currencies').filter(isActive_)
      .map(function(row) { return String(row.currency_code).trim(); })
      .filter(function(code) { return code !== '' && code !== GOLD_CODE; });
    if (codes.length === 0) return none;

    const last = uncovered[uncovered.length - 1];
    const earliest = addDays_(uncovered[0], -RATES_BACKFILL_LEAD_DAYS);
    const reach = addDays_(last, -RATES_BACKFILL_MAX_DAYS);
    const first = earliest < reach ? reach : earliest;

    const started = Date.now();
    const gold = fetchCloses_(RATES_GOLD_SYMBOL, first, last);
    const perQuote = {};
    let read = gold !== null;
    for (let i = 0; read && i < codes.length; i++) {
      if (codes[i] === RATES_QUOTE_CURRENCY) continue;
      if (Date.now() - started > RATES_BACKFILL_MAX_MS) { console.warn('backfillRates_: error=out_of_time'); read = false; break; }
      perQuote[codes[i]] = fetchCloses_(codes[i] + '=X', first, last);
      if (perQuote[codes[i]] === null) read = false;
    }
    if (!read) {
      console.warn('backfillRates_: error=rates_fetch_failed wanted=' + uncovered.length);
      return { wanted: uncovered.length, added: 0, remaining: uncovered.length, failed: true };
    }

    const sets = deriveRateSets_(gold, perQuote, codes);
    const sheet = ratesSheet_();
    const have = {};
    sheetToObjects(sheet).forEach(function(row) { have[dayText_(row.rate_on)] = true; });
    const headers = sheetHeaders_(sheet);
    const rows = [];
    let added = 0;
    Object.keys(sets).sort().forEach(function(day) {
      // Today's set is the daily fetch's own; a day that has any row is left as it is.
      if (day < first || day > last || day >= today || Object.prototype.hasOwnProperty.call(have, day)) return;
      added++;
      codes.forEach(function(code) {
        rows.push(rowValues_(headers, stampCreate_({ rate_on: day, currency_code: code, rate: sets[day][code], source: RATE_SOURCE_SCRIPT })));
      });
    });
    if (rows.length > 0) sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, headers.length).setValues(rows);
    RATE_INDEX_ = null;
    const remaining = uncoveredRateDays_().length;
    console.log('backfillRates_: wanted=' + uncovered.length + ' added_days=' + added + ' rows=' + rows.length + ' remaining=' + remaining);
    return { wanted: uncovered.length, added: added, remaining: remaining, failed: false };
  } catch (error) {
    console.error('backfillRates_: error=request_failed');
    return { wanted: 0, added: 0, remaining: 0, failed: true };
  }
}

// Run at the end of a change that may have left dates without a rate. Adds
// to its answer, and only when there was something to fetch: `rates`
// ({ added, remaining }) and one more sentence on `message`.
function withBackfilledRates_(data) {
  const result = backfillRates_();
  if (result.wanted === 0) return data;
  const again = 'tried again with the daily fetch, or when you fetch today\u2019s rates in Settings.';
  let text;
  if (result.failed) {
    text = ' The exchange rates for ' + countText_(result.wanted, 'earlier date', 'earlier dates') + ' could not be fetched, so those amounts are left out of the totals for now. They are ' + again;
  } else {
    text = (result.added === 0 ? '' : ' Exchange rates were added for ' + countText_(result.added, 'earlier day', 'earlier days') + '.')
      + (result.remaining === 0 ? '' : ' ' + countText_(result.remaining, 'date still has', 'dates still have') + ' no rate, so those amounts are left out of the totals. ' + (result.remaining === 1 ? 'It is ' : 'They are ') + again);
  }
  data.rates = { added: result.added, remaining: result.remaining };
  if (typeof data.message === 'string') data.message += text;
  else data.message = text.trim();
  return data;
}
