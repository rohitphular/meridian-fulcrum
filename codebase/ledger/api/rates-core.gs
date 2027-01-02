// =============================================================================
// LEDGER — Rates: the daily fetch and its trigger.
// A day is all or nothing, and a rate that exists is never changed.
// =============================================================================

// One quote from the source, or null. Never throws.
function fetchQuote_(symbol) {
  let response;
  try {
    response = UrlFetchApp.fetch(RATES_SOURCE_URL + encodeURIComponent(symbol) + '?interval=1d&range=5d', { muteHttpExceptions: true });
  } catch (error) {
    console.warn('fetchQuote_: symbol=' + symbol + ' error=fetch_failed');
    return null;
  }
  if (response.getResponseCode() !== 200) {
    console.warn('fetchQuote_: symbol=' + symbol + ' status=' + response.getResponseCode());
    return null;
  }
  let body;
  try { body = JSON.parse(response.getContentText()); }
  catch (error) { console.warn('fetchQuote_: symbol=' + symbol + ' error=invalid_json'); return null; }
  const result = body !== null && typeof body === 'object' && body.chart && Array.isArray(body.chart.result) ? body.chart.result[0] : null;
  const price = result && result.meta ? Number(result.meta.regularMarketPrice) : NaN;
  if (!Number.isFinite(price) || price <= 0) {
    console.warn('fetchQuote_: symbol=' + symbol + ' error=no_price');
    return null;
  }
  return price;
}

// Units per gram of gold for every active currency except gold, or null when
// any one of them cannot be derived.
function deriveRates_(codes) {
  const goldPerOunce = fetchQuote_(RATES_GOLD_SYMBOL);
  if (goldPerOunce === null) return null;
  const goldPerGram = goldPerOunce / GRAMS_PER_TROY_OUNCE;
  const rates = {};
  for (let i = 0; i < codes.length; i++) {
    const code = codes[i];
    const perQuote = code === RATES_QUOTE_CURRENCY ? 1 : fetchQuote_(code + '=X');
    if (perQuote === null) {
      console.warn('deriveRates_: missing_currency=' + code);
      return null;
    }
    rates[code] = Number((goldPerGram * perQuote).toFixed(RATE_DECIMALS));
    if (!(rates[code] > 0)) return null;
  }
  return rates;
}

// What Settings' button does: today's set, then the earlier dates the book
// needs a rate for and has none (rates-backfill.gs).
function fetchRatesNow_() {
  const result = fetchRatesToday_();
  if (result.ok === true) withBackfilledRates_(result.data);
  return result;
}

// Adds today's set when it is missing: the whole set in one write, or nothing.
function fetchRatesToday_() {
  const today = todayText_();
  const codes = readLookup_('currencies').filter(isActive_)
    .map(function(row) { return String(row.currency_code).trim(); })
    .filter(function(code) { return code !== '' && code !== GOLD_CODE; });
  if (codes.length === 0) return { ok: true, data: { rate_on: today, added: 0 } };

  const sheet = ratesSheet_();
  const have = {};
  sheetToObjects(sheet).forEach(function(row) {
    if (dayText_(row.rate_on) === today) have[String(row.currency_code).trim()] = true;
  });
  // Written once: a day that has any row is left as it is.
  if (Object.keys(have).length > 0) return { ok: true, data: { rate_on: today, added: 0 } };

  const rates = deriveRates_(codes);
  if (rates === null) return { ok: false, error: 'rates_fetch_failed' };

  const headers = sheetHeaders_(sheet);
  const rows = codes.map(function(code) {
    return rowValues_(headers, stampCreate_({ rate_on: today, currency_code: code, rate: rates[code], source: RATE_SOURCE_SCRIPT }));
  });
  sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, headers.length).setValues(rows);
  console.log('fetchRatesToday_: rate_on=' + today + ' added=' + rows.length);
  return { ok: true, data: { rate_on: today, added: rows.length } };
}

// Run by the daily trigger. Takes the same lock as every other write.
function dailyRates() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) { console.warn('dailyRates: error=busy_retry'); return; }
  let added = false;
  try {
    newExecution_('write');
    recoverUnfinishedWrite_();
    // Switched off in Settings while the trigger stays for the email reminders (1.7): nothing is fetched.
    if (dailyRatesOn_() || PropertiesService.getScriptProperties().getProperty(RATES_TRIGGER_PROPERTY) === null) {
      const result = fetchRatesToday_();
      added = result.ok === true && result.data.added > 0;
      if (result.ok !== true) console.warn('dailyRates: error=' + result.error);
      // And the earlier dates the book needs a rate for (rates-backfill.gs).
      if (backfillRates_().added > 0) added = true;
    }
  } catch (error) {
    console.error('dailyRates: error=request_failed');
  } finally {
    // Whatever was written, its tab's version moves.
    try { commitVersions_(added, false); } catch (_) { console.error('dailyRates: error=data_version_bump_failed'); }
    lock.releaseLock();
  }
  dailyReminders_();   // reminders-core.gs: off until the owner allows it
}

function dailyRatesOn_() {
  return PropertiesService.getScriptProperties().getProperty(RATES_TRIGGER_PROPERTY) === 'true';
}

// Installs the daily trigger unless one is there. Safe to run again.
function installTriggers_() {
  const result = ensureDailyTrigger_();
  if (result.ok !== true) return result;
  PropertiesService.getScriptProperties().setProperty(RATES_TRIGGER_PROPERTY, 'true');
  // Settings says whether the daily fetch is on: what it showed is out of date.
  markDirty_(SETTINGS_SHEET);
  return result;
}

// Settings → "Update rates every day", switched off (1.7). The trigger goes, unless the email reminders need it.
function removeTriggers_() {
  if (settingValue_(REMINDERS_SETTING) !== 'on') {
    try { ScriptApp.getProjectTriggers().forEach(function(trigger) { if (trigger.getHandlerFunction() === RATES_TRIGGER_HANDLER) ScriptApp.deleteTrigger(trigger); }); }
    catch (error) { console.warn('removeTriggers_: error=triggers_not_authorized'); return { ok: false, error: 'triggers_not_authorized' }; }
  }
  PropertiesService.getScriptProperties().setProperty(RATES_TRIGGER_PROPERTY, 'false');
  markDirty_(SETTINGS_SHEET);
  console.log('removeTriggers_: daily_fetch=off');
  return { ok: true, data: { daily_fetch: false } };
}

function ensureDailyTrigger_() {
  let existing;
  try { existing = ScriptApp.getProjectTriggers(); }
  catch (error) { console.warn('ensureDailyTrigger_: error=triggers_not_authorized'); return { ok: false, error: 'triggers_not_authorized' }; }
  const found = existing.some(function(trigger) { return trigger.getHandlerFunction() === RATES_TRIGGER_HANDLER; });
  if (!found) {
    try { ScriptApp.newTrigger(RATES_TRIGGER_HANDLER).timeBased().everyDays(1).atHour(RATES_TRIGGER_HOUR).create(); }
    catch (error) { console.warn('ensureDailyTrigger_: error=triggers_not_authorized'); return { ok: false, error: 'triggers_not_authorized' }; }
  }
  console.log('ensureDailyTrigger_: installed=' + (found ? 0 : 1));
  return { ok: true, data: { installed: found ? 0 : 1 } };
}
