// =============================================================================
// LEDGER — Reports: reading the reports tab, what the screens say about a
// report (when it was generated, whether it is old, which currency it is in),
// view_report, and write_reports, which only the local job may call.
// Nothing here works a figure out: a report is shown as it was written.
// =============================================================================

function reportsSheet_() {
  return getOrCreateSheet(REPORTS_SHEET, REPORT_COLUMNS, { keyColumns: REPORT_KEY_COLUMNS });
}

// A period as text. Sheets may hand a month back as a Date (the first of it).
function reportPeriod_(value) {
  if (Object.prototype.toString.call(value) === '[object Date]') return dayText_(value).slice(0, 7);
  return textOf_(value);
}

function isPlainObject_(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Every readable report as { count, generated_at (the latest), byKey: { key:
// { period: { generated_at, payload } } } }. Reading never makes the tab: it
// first appears with the first sync. A row that cannot be read is left out, so
// a damaged cell hides one report and breaks no screen. Read once per data
// version.
function readReports_() {
  return accountMemo_('reports', function() {
    const byKey = {};
    let count = 0, latest = '';
    const sheet = existingSheet_(REPORTS_SHEET);
    (sheet === null ? [] : liveRows_(sheetToObjects(sheet))).forEach(function(row) {
      const key = textOf_(row.report_key), period = reportPeriod_(row.period), at = isoText_(row.generated_at);
      if (key === '' || period === '' || !Number.isFinite(Date.parse(at))) return;
      let payload = null;
      try { payload = JSON.parse(String(row.payload)); }
      catch (_) { console.warn('readReports_: error=payload_unreadable report_key=' + key + ' period=' + period); return; }
      if (!isPlainObject_(payload)) return;
      if (!Object.prototype.hasOwnProperty.call(byKey, key)) byKey[key] = {};
      byKey[key][period] = { generated_at: new Date(Date.parse(at)).toISOString(), payload: payload };
      count++;
      if (byKey[key][period].generated_at > latest) latest = byKey[key][period].generated_at;
    });
    return { count: count, generated_at: latest, byKey: byKey };
  });
}

function forgetReports_() {
  delete ACCOUNT_MEMO_.reports;
}

// One report row as { generated_at, payload }, or null when there is none.
function reportOf_(key, period) {
  const byKey = readReports_().byKey;
  if (!Object.prototype.hasOwnProperty.call(byKey, key) || !Object.prototype.hasOwnProperty.call(byKey[key], period)) return null;
  return byKey[key][period];
}

// Every row of a report that is spread over pages (`all`, `all-2`…): the rows
// of each page's payload, joined, with the first page's payload and time.
// null when there is no report, or a page is missing or from another run: a
// part of a list would read as the whole of it.
function reportPages_(key) {
  const first = reportOf_(key, REPORT_PERIOD_ALL);
  if (first === null) return null;
  const pages = first.payload.pages === undefined ? 1 : Number(first.payload.pages);
  if (!Number.isInteger(pages) || pages < 1) return null;
  let rows = Array.isArray(first.payload.rows) ? first.payload.rows : [];
  for (let page = 2; page <= pages; page++) {
    const next = reportOf_(key, REPORT_PERIOD_ALL + '-' + page);
    if (next === null || next.generated_at !== first.generated_at || !Array.isArray(next.payload.rows)) {
      console.warn('reportPages_: error=page_missing report_key=' + key + ' page=' + page);
      return null;
    }
    rows = rows.concat(next.payload.rows);
  }
  return { generated_at: first.generated_at, payload: first.payload, rows: rows };
}

// An amount from a payload (decimal text) as a number, or null.
function reportAmount_(value) {
  return typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value) ? roundMoney_(Number(value)) : null;
}

// When a report was generated and whether it is old, in words. `generatedAt`
// is an ISO instant ('' for no report); `today` is today in the home timezone.
// "22 Dec 2026, 10:04" is the home timezone's clock.
function reportAge_(generatedAt, today) {
  if (generatedAt === '') return { exists: false, generated_at: '', generated_text: '', generated_day_text: '', old: false, old_text: '' };
  const wall = wallTimeIn_(new Date(generatedAt), settingValue_('home_timezone'));
  const day = wall.slice(0, 10);
  const old = daysBetween_(day, today) > REPORT_OLD_AFTER_DAYS;
  return {
    exists: true,
    generated_at: generatedAt,
    generated_text: shortDay_(day) + ', ' + wall.slice(11, 16),
    generated_day_text: shortDay_(day),
    old: old,
    old_text: old ? 'This report is more than ' + REPORT_OLD_AFTER_DAYS + ' days old. Sync from your machine to bring it up to date.' : '',
  };
}

// The currency a report's figures are in, and whether that is still the
// display currency. A report is never converted: it says which currency it is
// in, and the next sync makes it again in the new one.
function reportCurrency_(payload, display) {
  const code = textOf_(payload.display_currency) === '' ? display : textOf_(payload.display_currency);
  const mismatch = code !== display;
  return {
    code: code,
    mismatch: mismatch,
    text: mismatch ? 'These figures are in ' + code + ': the report was made while that was the display currency. The next sync makes it again in ' + display + '.' : '',
  };
}

// What Settings says about the reports.
function reportsRow_(today) {
  const age = reportAge_(readReports_().generated_at, today);
  return {
    label: 'Reports',
    text: !age.exists ? 'None yet. All-time figures appear after the first sync.'
      : 'Generated ' + age.generated_text + (age.old ? ' \u00b7 more than ' + REPORT_OLD_AFTER_DAYS + ' days old: sync to bring them up to date' : ''),
  };
}

// ── view_report ───────────────────────────────────────────────────────────────

// One report as it was written: the payload and when it was generated.
// `period` is a month or `all`; without one, `all` when the report has it,
// else its newest month. `periods` lists what the report has, newest first.
// Not cached: whether it is old depends on today.
function viewReport_(params) {
  const key = textOf_(params.report_key);
  const byKey = readReports_().byKey;
  if (key === '' || !Object.prototype.hasOwnProperty.call(byKey, key)) return { ok: false, error: 'report_missing' };
  const periods = Object.keys(byKey[key]).sort().reverse();
  const wanted = textOf_(params.period);
  const period = wanted !== '' ? wanted : Object.prototype.hasOwnProperty.call(byKey[key], REPORT_PERIOD_ALL) ? REPORT_PERIOD_ALL : periods[0];
  if (!Object.prototype.hasOwnProperty.call(byKey[key], period)) return { ok: false, error: 'report_missing' };
  const report = byKey[key][period];
  const age = reportAge_(report.generated_at, todayText_());
  const display = settingValue_('display_currency');
  return {
    ok: true,
    data: {
      report_key:       key,
      period:           period,
      periods:          periods,
      generated_at:     age.generated_at,
      generated_text:   age.generated_text,
      old:              age.old,
      old_text:         age.old_text,
      display_currency: display,
      currency:         reportCurrency_(report.payload, display),
      payload:          report.payload,
    },
  };
}

// ── write_reports (the local job only) ────────────────────────────────────────

// What write_reports and restore_data take as the reports: `reports` is
// [{ report_key, period, payload }] and `generated_at` the one instant they
// carry. Returns the rows to store, or null when anything is not right: every
// entry needs a key, a period that is a month, `all` or a further page of
// `all`, no twin, and a payload that is an object naming its display currency
// and fits a cell.
function checkedReports_(reports, generatedAt) {
  const at = typeof generatedAt === 'string' ? generatedAt : '';
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(at) || !Number.isFinite(Date.parse(at))) return null;
  if (!Array.isArray(reports) || reports.length > REPORT_ROWS_MAX) return null;
  const generated = new Date(Date.parse(at)).toISOString();

  const seen = {};
  const entries = [];
  for (let i = 0; i < reports.length; i++) {
    const entry = reports[i];
    if (!isPlainObject_(entry) || typeof entry.report_key !== 'string' || typeof entry.period !== 'string') return null;
    const key = entry.report_key, period = entry.period;
    if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(key) || key.length > 40) return null;
    if (period !== REPORT_PERIOD_ALL && !isMonth_(period) && !REPORT_PAGE_PATTERN.test(period)) return null;
    if (!isPlainObject_(entry.payload) || typeof entry.payload.display_currency !== 'string' || entry.payload.display_currency === '') return null;
    const text = JSON.stringify(entry.payload);
    if (text.length > REPORT_PAYLOAD_MAX_CHARS) return null;
    const twin = key + ' ' + period;
    if (Object.prototype.hasOwnProperty.call(seen, twin)) return null;
    seen[twin] = true;
    entries.push({ report_key: key, period: period, generated_at: generated, payload: text });
  }
  return { generated_at: generated, entries: entries };
}

// The reports tab becomes exactly `entries` (from checkedReports_), in one
// write: the new rows over the old, and blanks over any old rows left.
function storeReports_(entries) {
  const sheet = reportsSheet_();
  const headers = sheetHeaders_(sheet);
  const periodColumn = headers.indexOf('period');
  const rows = entries.map(function(entry) {
    const values = rowValues_(headers, stampCreate_(entry));
    // Marked as text, so Sheets never reads a month as a date.
    values[periodColumn] = "'" + entry.period;
    return values;
  });
  const blank = headers.map(function() { return ''; });
  for (let n = rows.length; n < sheet.getLastRow() - 1; n++) rows.push(blank);
  if (rows.length > 0) sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
  forgetReports_();
}

// Replaces every report row in one write. Refused, with nothing written,
// unless every entry is right (checkedReports_). A period that is no longer
// sent is gone: the tab holds the last run and nothing else. These rows are
// the job's own output, so they are never pulled back into Postgres.
function writeReports_(body) {
  const refused = jobRefusal_(body) || resetRefusal_();
  if (refused !== null) return refused;
  const checked = checkedReports_(body.reports, body.generated_at);
  if (checked === null) return { ok: false, error: 'reports_invalid' };
  storeReports_(checked.entries);
  console.log('writeReports_: reports=' + checked.entries.length + ' generated_at=' + checked.generated_at);
  return { ok: true, data: { generated_at: checked.generated_at, written: checked.entries.length } };
}
