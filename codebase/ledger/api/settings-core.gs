// =============================================================================
// LEDGER — Settings: key and value rows, and the Settings screen's payload.
// =============================================================================

// Every setting the app knows. `planning_rate_GBP_INR` is rupees per pound for
// a monthly plan; it is a display setting, never a stored rate.
function settingDefs_() {
  return {
    display_currency:      { label: 'Display currency', fallback: 'GBP', input: 'choice' },
    home_timezone:         { label: 'Home timezone', fallback: 'Europe/London', input: '' },
    planning_rate_GBP_INR: { label: 'Planning rate', fallback: '', input: 'number' },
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

function activeCurrencies_() {
  return readLookup_('currencies').filter(isActive_);
}

// The value to store, or null when it is not valid for this key.
function cleanSetting_(key, value) {
  const text = value === null || value === undefined ? '' : String(value).trim();
  if (key === 'display_currency') {
    return activeCurrencies_().some(function(row) { return String(row.currency_code).trim() === text; }) ? text : null;
  }
  if (key === 'home_timezone') return isTimezone_(text) ? text : null;
  if (key === 'planning_rate_GBP_INR') {
    if (text === '') return '';
    const n = Number(text);
    return /^\d+(\.\d+)?$/.test(text) && Number.isFinite(n) && n > 0 ? String(n) : null;
  }
  return null;
}

function updateSetting_(body) {
  const key = typeof body.key === 'string' ? body.key : '';
  if (!Object.prototype.hasOwnProperty.call(settingDefs_(), key)) return { ok: false, error: 'setting_unknown' };
  const value = cleanSetting_(key, body.value);
  if (value === null) return { ok: false, error: 'setting_invalid' };

  const sheet = settingsSheet_();
  const row = liveRows_(sheetToObjects(sheet)).find(function(r) { return String(r.key).trim() === key; });
  if (row === undefined) appendObject_(sheet, stampCreate_({ key: key, value: value }));
  else { row.value = value; writeObject_(sheet, stampUpdate_(row)); }
  forgetSettings_();
  console.log('updateSetting_: key=' + key);
  return { ok: true, data: { key: key, value: value } };
}

// ── Sync card ─────────────────────────────────────────────────────────────────

// The words and the sheet's own figure for Settings → Sync. The app knows only
// where it was opened from (Phone or Local) and picks that mode's words; the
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
      phone: { label: 'Phone', icon: 'phone', text: 'Opened from GitHub Pages. Reads and writes the sheet only: the current month and the three before it.', note: 'Sync runs from your machine: open the app there and press Sync now.' },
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

function viewSettings_() {
  const settings = readSettings_();
  const defs = settingDefs_();
  const currencies = activeCurrencies_();
  const symbolOf = {};
  currencies.forEach(function(row) { symbolOf[String(row.currency_code).trim()] = String(row.symbol); });
  const today = Utilities.formatDate(new Date(), settings.home_timezone, 'yyyy-MM-dd');

  // The newest set: every row of the latest day.
  const rates = readRates_();
  let asOf = '';
  rates.forEach(function(row) { if (row.rate_on > asOf) asOf = row.rate_on; });
  const newest = rates.filter(function(row) { return row.rate_on === asOf; });
  const stale = asOf !== '' && daysBetween_(asOf, today) > RATES_STALE_AFTER_DAYS;
  const base = newest.find(function(row) { return row.currency_code === 'GBP'; });
  const sources = newest.map(function(row) { return row.source; }).filter(function(s, i, all) { return s !== '' && all.indexOf(s) === i; });

  const planning = settings.planning_rate_GBP_INR;
  const text = {
    display_currency: settings.display_currency,
    home_timezone: settings.home_timezone,
    planning_rate_GBP_INR: planning === '' ? 'Not set' : (symbolOf.INR || '') + planning + ' = ' + (symbolOf.GBP || '') + '1',
  };
  const rows = Object.keys(defs).map(function(key) {
    const row = { key: key, label: defs[key].label, value: settings[key], text: text[key], input: defs[key].input };
    if (key === 'display_currency') row.options = currencies.map(function(c) { return { value: String(c.currency_code).trim(), label: String(c.currency_code).trim() + ' · ' + String(c.currency_value) }; });
    if (key === 'planning_rate_GBP_INR') row.hint = 'Rupees per pound, for planning. Leave empty to clear.';
    return row;
  });

  return {
    ok: true,
    data: {
      header: {
        display_currency: settings.display_currency,
        note: stale ? 'rates as of ' + dayLabel_(asOf).split(' ').slice(1, 3).join(' ') : '',
      },
      settings: rows,
      rates: {
        as_of: asOf,
        as_of_text: asOf === '' ? 'No rates yet' : dayLabel_(asOf),
        source: sources.join(', '),
        source_name: RATES_SOURCE_NAME,
        stale: stale,
        stale_text: stale ? 'Older than two days. Figures use the last known rate until the next fetch.' : '',
        has_today: asOf === today,
        empty_text: 'No rates have been fetched yet.',
        base_label: 'Per ' + (symbolOf.GBP || 'GBP ') + '1',
        rows: newest.map(function(row) {
          return {
            currency_code: row.currency_code,
            per_gram_text: formatNumber_(row.rate, 2),
            per_base_text: base === undefined ? '' : formatNumber_(row.rate / base.rate, 4),
          };
        }),
      },
      daily_fetch: PropertiesService.getScriptProperties().getProperty(RATES_TRIGGER_PROPERTY) === 'true',
      sync: syncCard_(today),
    },
  };
}
