// =============================================================================
// LEDGER — Settings: key and value rows, and the Settings screen's payload.
// =============================================================================

// Every setting the app knows. There is no fixed exchange rate among them:
// every figure is converted at the rate of its day (rateOn_).
function settingDefs_() {
  return {
    display_currency: { label: 'Show amounts in', fallback: 'GBP', input: 'choice' },
    home_timezone:    { label: 'Home timezone', fallback: 'Europe/London', input: '' },
    // Safe to spend (safe-core.gs, 0.90): empty is the choice the server makes.
    everyday_accounts: { label: 'Everyday accounts', fallback: '', input: 'many' },
    pay_income:        { label: 'Payday', fallback: '', input: 'choice' },
    // Reminders by email (reminders-core.gs, 0.95): not a setting at all until the owner allows sending.
    email_reminders:   { label: 'Email reminders', fallback: 'off', input: 'choice', hidden: !remindersAllowed_() },
    // The quotes at the top of Home (quotes-core.gs, 1.8): the three choices, and the list itself, which save_quote writes.
    quotes_show:       { label: 'Show on Home', fallback: 'on', input: 'quotes' },
    quotes_every:      { label: 'Change quote', fallback: '3', input: 'quotes' },
    quotes_progress:   { label: 'Include my progress', fallback: 'on', input: 'quotes' },
    quotes:            { label: '', fallback: '', input: '', hidden: true },
    // What was chosen for the debt plan (plan-settings.gs, 0.91): no row of Settings, and not update_setting's to write.
    debt_plan:         { label: '', fallback: '', input: '', hidden: true },
  };
}

function settingsSheet_() {
  return getOrCreateSheet(SETTINGS_SHEET, ['key', 'value'], { keyColumns: ['key', 'value'] });
}

// Stored values over defaults. Read once per execution (app-utils.gs): a list
// of several hundred rows asks for the display currency and the home timezone
// on every row. A write to the tab here calls forgetSettings_.
function readSettings_() {
  if (EXECUTION_.settings !== null) return EXECUTION_.settings;
  const defs = settingDefs_();
  const values = {};
  Object.keys(defs).forEach(function(key) { values[key] = defs[key].fallback; });
  liveRows_(sheetToObjects(settingsSheet_())).forEach(function(row) {
    const key = String(row.key).trim();
    if (Object.prototype.hasOwnProperty.call(defs, key) && String(row.value).trim() !== '') values[key] = String(row.value).trim();
  });
  // A timezone typed into the sheet that is not one: the default home is
  // used, as the local job does (today_in in jobs/core/window.py), instead of
  // every screen failing on it.
  if (!isTimezone_(values.home_timezone)) {
    console.warn('readSettings_: error=home_timezone_invalid fallback=' + defs.home_timezone.fallback);
    values.home_timezone = defs.home_timezone.fallback;
  }
  EXECUTION_.settings = values;
  return values;
}

function forgetSettings_() {
  EXECUTION_.settings = null;
}

function settingValue_(key) {
  return readSettings_()[key];
}

function isTimezone_(zone) {
  if (typeof zone !== 'string' || !/^[A-Za-z_]+(\/[A-Za-z0-9_+\-]+)*$/.test(zone)) return false;
  try { new Intl.DateTimeFormat('en-GB', { timeZone: zone }); return true; }
  catch (error) { return false; }
}

// A timezone that may be saved as a setting: one isTimezone_ knows, and that
// Utilities.formatDate reads the same way. The two are different libraries
// (the script engine's and Apps Script's own), and Apps Script's answers in
// GMT without a word for a name it does not know: every "today" would then be
// London's winter clock. Checked at a winter and a summer instant.
function isUsableTimezone_(zone) {
  if (!isTimezone_(zone)) return false;
  try {
    const format = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    return [Date.UTC(2026, 0, 15, 6, 30), Date.UTC(2026, 6, 15, 6, 30)].every(function(at) {
      const parts = {};
      format.formatToParts(new Date(at)).forEach(function(part) { parts[part.type] = part.value; });
      return Utilities.formatDate(new Date(at), zone, WALL_TIME_PATTERN) === parts.year + '-' + parts.month + '-' + parts.day + 'T' + parts.hour + ':' + parts.minute + ':' + parts.second;
    });
  } catch (error) { return false; }
}

function activeCurrencies_() {
  return readLookup_('currencies').filter(isActive_);
}

// The value to store, or null when it is not valid for this key.
function cleanSetting_(key, value) {
  const text = value === null || value === undefined ? '' : String(value).trim();
  if (key === 'display_currency') {
    return activeCurrencies_().some(function(row) { return String(row.currency_code).trim() === text; }) ? text : null;
  }
  if (key === 'home_timezone') return isUsableTimezone_(text) ? text : null;
  if (key === 'everyday_accounts' || key === 'pay_income') return cleanSafeSetting_(key, text);
  if (key === QUOTES_SHOW || key === QUOTES_EVERY || key === QUOTES_PROGRESS) return cleanQuoteSetting_(key, text);
  if (key === REMINDERS_SETTING) return text === 'on' || text === 'off' ? text : null;
  return null;
}

function updateSetting_(body) {
  const key = typeof body.key === 'string' ? body.key : '';
  if (!Object.prototype.hasOwnProperty.call(settingDefs_(), key) || settingDefs_()[key].hidden === true) return { ok: false, error: 'setting_unknown' };
  const value = cleanSetting_(key, body.value);
  if (value === null) return { ok: false, error: 'setting_invalid' };
  if (key === REMINDERS_SETTING && value === 'on' && !remindersReady_()) return { ok: false, error: 'reminders_not_authorized' };

  writeSetting_(key, value);
  console.log('updateSetting_: key=' + key);
  return { ok: true, data: { key: key, value: value } };
}

function writeSetting_(key, value) {
  const sheet = settingsSheet_();
  const row = liveRows_(sheetToObjects(sheet)).find(function(r) { return String(r.key).trim() === key; });
  if (row === undefined) appendObject_(sheet, stampCreate_({ key: key, value: value }));
  else { row.value = value; writeObject_(sheet, stampUpdate_(row)); }
  forgetSettings_();
}

// ── Sync card ─────────────────────────────────────────────────────────────────

// The words and the sheet's own figure for Settings → Sync. The app knows only
// where it was opened from (the key `phone`, shown as Online since 0.43 because it is as often a desktop browser; or Local) and picks that mode's words; the
// Postgres figures and the steps come from the local job, in Local only.
// `today` is today in the home timezone: it decides whether the next sync will
// move the cut-off.
function syncCard_(today) {
  const count = liveRows_(readTransactions_()).length;
  const info = windowInfo_(today);
  return {
    title: 'Sync',
    mode_label: 'Running as',
    modes: {
      phone: { label: 'Online', icon: 'phone', text: 'Opened from GitHub Pages. Reads and writes the sheet only: the current month and the three before it.', note: 'Sync runs from your machine: open the app there and press Sync now.' },
      local: { label: 'Local', icon: 'db', text: 'Opened on your machine. Entries still go to the sheet; any month can be read from Postgres; Sync now copies the sheet there and keeps the sheet to its window.', note: '' },
    },
    rows: [
      { label: 'Sheet holds from', text: info.cutoff === '' ? 'The start: nothing has left it yet' : info.cutoff_text },
      { label: 'Transactions in the sheet', text: formatNumber_(count, 0) },
      { label: 'Frozen', text: info.cutoff === '' ? 'Nothing yet' : 'Anything before ' + info.cutoff_text + ' cannot be added, edited or deleted' },
      // When the all-time figures were last worked out (reports-core.gs).
      reportsRow_(today),
    ],
    // What the next sync will do to the window; '' when it will not move.
    due_text: info.due_text,
    window: info,
    button: 'Sync now',
    running_text: 'Syncing\u2026',
    checking_text: 'Looking for the local job\u2026',
    unavailable_text: 'Sync is unavailable: the local job is not answering. Start it with make serve in codebase/ledger/jobs, then try again.',
    retry: 'Try again',
  };
}

// ── view_settings ─────────────────────────────────────────────────────────────

function formatNumber_(n, decimals) {
  const parts = Number(n).toFixed(decimals).split('.');
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return parts.join('.');
}

// When the sheet was last copied to the database, short: a row's value.
function copiedText_(today) {
  const age = reportAge_(readReports_().generated_at, today);
  return !age.exists ? 'Not yet' : age.generated_day_text;
}

function screenWords_(words) { return words.filter(function(word) { return word !== ''; }).join(' '); }

function viewSettings_() {
  const settings = readSettings_();
  const defs = settingDefs_();
  const currencies = activeCurrencies_();
  const today = Utilities.formatDate(new Date(), settings.home_timezone, 'yyyy-MM-dd');

  // The newest set: every row of the latest day.
  const rates = readRates_();
  let asOf = '';
  rates.forEach(function(row) { if (row.rate_on > asOf) asOf = row.rate_on; });
  const newest = rates.filter(function(row) { return row.rate_on === asOf; });
  const stale = asOf !== '' && daysBetween_(asOf, today) > RATES_STALE_AFTER_DAYS;
  // Dates of transactions that no rate reaches (rates-backfill.gs).
  const uncoveredDays = uncoveredRateDays_();
  const uncovered = uncoveredDays.length;
  const daily = dailyRatesOn_();
  const table = ratesTable_(rates, readLookup_('currencies'), settings.display_currency, asOf);
  const sources = newest.map(function(row) { return row.source; }).filter(function(s, i, all) { return s !== '' && all.indexOf(s) === i; });

  const text = {
    display_currency: settings.display_currency,
    home_timezone: settings.home_timezone,
  };
  const extra = safeSettingRows_(today);
  extra[REMINDERS_SETTING] = remindersSettingRow_();
  const rows = Object.keys(defs).filter(function(key) { return defs[key].hidden !== true && defs[key].input !== 'quotes'; }).map(function(key) {
    const row = { key: key, label: defs[key].label, value: settings[key], text: text[key], input: defs[key].input };
    if (key === 'display_currency') row.hint = 'Every total is shown in this currency. What you recorded keeps its own.';
    if (key === 'display_currency') row.options = currencies.map(function(c) { return { value: String(c.currency_code).trim(), label: String(c.currency_code).trim() + ' · ' + String(c.currency_value) }; });
    if (extra[key] !== undefined) {
      Object.assign(row, extra[key]);
      if (row.options.length === 0) row.input = '';   // nothing to choose from yet
    }
    return row;
  });

  const problems = clientErrorsCard_(settings.home_timezone);
  const sync = syncCard_(today);
  // What each row of the page says (settings-sections.gs).
  const currency = currencies.filter(function(c) { return String(c.currency_code).trim() === settings.display_currency; })[0];
  const symbol = currency === undefined ? '' : textOf_(currency.symbol);
  const reset = factoryResetCard_();
  const values = {
    currency: { value: screenWords_([symbol === settings.display_currency ? '' : symbol, settings.display_currency]) },
    everyday: { value: extra.everyday_accounts.row_text },
    payday:   { value: extra.pay_income.row_text },
    rates:    { value: uncovered > 0 ? countText_(uncovered, 'date has', 'dates have') + ' none' : table.rows.length === 0 ? 'None yet' : table.rows[0].short_text, tone: uncovered > 0 || stale ? 'warn' : '' },
    daily:    { on: daily },
    emails:   remindersAllowed_() ? { on: settings[REMINDERS_SETTING] === 'on', note: extra[REMINDERS_SETTING].hint } : null,
    quotes:   { value: quotesRowText_() },
    import:   { section: importSettingsCard_().action.section },
    copy:     { value: copiedText_(today) },
    about:    { value: reset.state_text !== '' ? 'Reset not finished' : problems.count === 0 ? 'Working normally' : countText_(problems.count, 'problem', 'problems'), tone: problems.count === 0 && reset.state_text === '' ? '' : 'warn' },
  };

  return {
    ok: true,
    data: {
      // The rows of the page, in their groups, and what each that opens holds (1.7).
      groups: settingsGroups_(values),
      sections: settingsSections_(),
      // Where a link to a section that has moved out of Settings goes (0.54).
      moved: settingsMoved_(),
      close_label: 'Close',
      card_words: settingsCardWords_(),
      header: {
        display_currency: settings.display_currency,
        note: stale ? 'rates as of ' + dayLabel_(asOf).split(' ').slice(1, 3).join(' ') : '',
      },
      settings: rows,
      quotes: quotesCard_(),
      rates: {
        as_of: asOf,
        as_of_text: asOf === '' ? 'No rates yet' : dayLabel_(asOf),
        source: sources.join(', '),
        source_name: RATES_SOURCE_NAME,
        stale: stale,
        stale_text: stale ? 'Older than two days. Figures use the last known rate until the next fetch.' : '',
        has_today: asOf === today,
        // The button is there while it has something to fetch (0.49): today's
        // set, or an earlier date a transaction is on that no rate reaches.
        // Every screen that leaves such an amount out sends the user here.
        can_fetch: asOf !== today || uncovered > 0,
        fetch_label: 'Fetch today\u2019s rates',
        missing_text: uncovered === 0 ? '' : countText_(uncovered, 'date with a transaction has', 'dates with transactions have')
          + ' no exchange rate, so those amounts are left out of the totals. Fetch today\u2019s rates looks for ' + (uncovered === 1 ? 'that one' : 'those') + ' as well.',
        empty_text: 'No rates have been fetched yet.',
        // What the card says and its table, each word here (0.54; rates-view.gs).
        intro: table.intro,
        columns: table.columns,
        rows: table.rows,
        about_text: table.about_text,
        missing_days_text: uncoveredDays.length === 0 ? '' : uncoveredDays.slice(0, RATES_DAYS_NAMED).map(shortDay_).join(', ')
          + (uncoveredDays.length > RATES_DAYS_NAMED ? ' and ' + countText_(uncoveredDays.length - RATES_DAYS_NAMED, 'more', 'more') : ''),
      },
      daily_fetch: daily,
      sync: sync,
      // The Import card (import-types.gs), since 0.40.
      import: importSettingsCard_(),
      // Factory reset (reset-factory.gs), since 0.73.
      reset: reset,
      // What the disclosure in each card of Settings is called (0.46).
      about_label: 'About this',
      // What went wrong in the app lately (client-errors-core.gs).
      problems: problems,
    },
  };
}
