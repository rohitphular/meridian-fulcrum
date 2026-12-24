// =============================================================================
// LEDGER — Client errors (0.35): what went wrong in the app on a device, as the
// app reported it, so that a screen that throws on a phone is found out about.
//
// The tab client_errors is a log, treated exactly as audit_access is: no sync
// columns, not synced to Postgres, not written by a restore, kept by a reset.
// It holds the newest CLIENT_ERRORS_KEEP rows.
//
// A report never carries an amount, a name, a description, an account, a
// token or anything the server answered. The app scrubs what it sends
// (app/core/report.js); every field is checked, capped and scrubbed again
// here before it is written.
// =============================================================================

// How a report came about, as the app names it.
function clientErrorKinds_() {
  return ['error', 'rejection', 'render', 'api'];
}

// A name from the code (rows, data.days), the only thing kept from inside quotes.
const CLIENT_ERROR_NAME = /^[a-z_$][\w$.]{0,40}$/;

const CLIENT_ERROR_MESSAGE_MAX = 200;
const CLIENT_ERROR_STACK_MAX   = 1200;
const CLIENT_ERROR_AGENT_MAX   = 60;
// The Settings card: how far back it counts, and how many it lists.
const CLIENT_ERRORS_DAYS   = 7;
const CLIENT_ERRORS_LISTED = 5;

function clientErrorsSheet_() {
  return getOrCreateSheet(CLIENT_ERRORS_SHEET, CLIENT_ERROR_COLUMNS, { sync: false });
}

// Text with everything that could be somebody's data taken out: an address,
// an id, a long run of letters and digits (a token), and any number of two
// digits or more (an amount, an account number, a year of birth). What is
// left says what broke and where in the code. The same rules as the app's.
function scrubClientText_(value, max) {
  const text = (typeof value === 'string' ? value : '')
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, ' ')
    // Whatever is in double quotes or backticks goes (a browser quotes the
    // text it could not read that way). Each has its own closing mark, so an
    // apostrophe inside ends nothing.
    .replace(/"[^"\n]*"|`[^`\n]*`|\u201C[^\u201D\n]*\u201D/g, function(whole) {
      return whole.charAt(0) + '[text]' + whole.charAt(whole.length - 1);
    })
    // In single quotes a name from the code is kept (reading 'rows'), and
    // nothing else. From the first on a line to the last: a name with an
    // apostrophe in it ('O'Brien') cannot leave its second half behind.
    .replace(/['\u2018][^\n]*['\u2019]/g, function(span) {
      const pairs = span.match(/['\u2018][^'\u2018\u2019\n]*['\u2019]/g) || [];
      const rest = span.replace(/['\u2018][^'\u2018\u2019\n]*['\u2019]/g, '');
      const named = pairs.length > 0 && rest.indexOf("'") === -1 && rest.indexOf('\u2019') === -1
        && pairs.every(function(pair) { return CLIENT_ERROR_NAME.test(pair.slice(1, -1)); });
      return named ? span : span.charAt(0) + '[text]' + span.charAt(span.length - 1);
    })
    .replace(/[^\s@<>()"']+@[^\s@<>()"']+/g, '[email]')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '[id]')
    // Where the app is served from, and whatever followed a ? or a # in an address.
    .replace(/[a-z][a-z0-9+.\-]*:\/\/[^\/\s)]+/gi, '')
    .replace(/[?#][^\s):'"]*/g, '')
    // A token: a long run of letters and digits, or a shorter one that mixes the two.
    .replace(/[A-Za-z0-9_\-]{16,}/g, function(run) { return run.length >= 24 || (/\d/.test(run) && /[A-Za-z]/.test(run)) ? '[long]' : run; })
    // A place in a file of the app (home.js:120:14) is kept; every other number of two digits or more, or with a decimal, goes.
    .replace(/(\.m?js):(\d{1,6}):(\d{1,6})|\d+(?:[.,]\d+)*/g, function(whole, file) { return file || whole.length === 1 ? whole : '[n]'; });
  return text.trim().slice(0, max);
}

// One checked field: the text when it has the shape it must have, else ''.
function clientErrorField_(value, pattern) {
  const text = typeof value === 'string' ? value.trim() : '';
  return pattern.test(text) ? text : '';
}

// Appends one report. Every field is checked and capped; a report with no
// message is refused. Nothing here may fail the app: a tab that cannot be
// written is logged by code only and answered as not logged.
function logClientError_(body) {
  const message = scrubClientText_(body.message, CLIENT_ERROR_MESSAGE_MAX);
  if (message === '') return { ok: false, error: 'client_error_invalid' };
  const row = {
    logged_at:   nowIso_(),
    occurred_at: clientErrorField_(body.occurred_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/),
    app_version: clientErrorField_(body.version, /^[0-9]{1,3}(\.[0-9]{1,3}){0,2}$/),
    section:     clientErrorField_(body.section, /^[a-z][a-z_-]{0,29}$/),
    action:      clientErrorField_(body.during, /^[a-z][a-z_]{0,39}$/),
    kind:        clientErrorKinds_().indexOf(body.kind) !== -1 ? body.kind : 'error',
    message:     message,
    stack:       scrubClientText_(body.stack, CLIENT_ERROR_STACK_MAX),
    viewport:    clientErrorField_(body.viewport, /^\d{1,5}x\d{1,5}$/),
    online:      body.online === false ? false : true,
    user_agent:  clientErrorField_(body.agent, /^[A-Za-z][A-Za-z ]{0,58}[A-Za-z]$/).slice(0, CLIENT_ERROR_AGENT_MAX),
  };
  try {
    const sheet = clientErrorsSheet_();
    appendObject_(sheet, row);
    const extra = sheet.getLastRow() - 1 - CLIENT_ERRORS_KEEP;
    if (extra > 0) {
      const oldest = [];
      for (let n = 2; n < 2 + extra; n++) oldest.push(n);
      deleteSheetRows_(sheet, oldest);
    }
  } catch (_) {
    console.warn('logClientError_: error=log_failed');
    return { ok: true, data: { logged: false } };
  }
  console.log('logClientError_: kind=' + row.kind + ' section=' + (row.section === '' ? '-' : row.section));
  return { ok: true, data: { logged: true } };
}

// Empties the log. The tab and its header row stay.
function clearClientErrors_() {
  const sheet = existingSheet_(CLIENT_ERRORS_SHEET);
  const cleared = sheet === null ? 0 : emptySheet_(sheet);
  console.log('clearClientErrors_: cleared=' + cleared);
  return { ok: true, data: { cleared: cleared, message: cleared === 0 ? 'There was nothing to clear.' : 'The list of app problems was cleared.' } };
}

// Settings → App problems: how many in the last CLIENT_ERRORS_DAYS days, and
// the latest few. Reading never makes the tab. Every word shown is from here.
function clientErrorsCard_(zone) {
  const card = {
    title: 'App problems',
    list_label: 'The latest problems',
    hint: 'When a screen fails on any of your devices, the app notes what broke here: the code\u2019s own message, never your figures or names.',
    count: 0,
    count_text: '',
    empty_text: 'No problems in the last ' + CLIENT_ERRORS_DAYS + ' days.',
    rows: [],
    clear: null,
  };
  let rows = [];
  try {
    const sheet = existingSheet_(CLIENT_ERRORS_SHEET);
    rows = sheet === null ? [] : sheetToObjects(sheet);
  } catch (_) {
    console.warn('clientErrorsCard_: error=read_failed');
    return card;
  }
  if (rows.length === 0) return card;
  const since = Date.now() - CLIENT_ERRORS_DAYS * 86400000;
  const read = rows.map(function(row) { return { row: row, at: Date.parse(isoText_(row.logged_at)) }; })
    .filter(function(entry) { return Number.isFinite(entry.at); })
    .sort(function(a, b) { return b.at - a.at; });
  const recent = read.filter(function(entry) { return entry.at >= since; });
  card.count = recent.length;
  card.count_text = recent.length === 0 ? card.empty_text
    : recent.length === 1 ? '1 problem in the last ' + CLIENT_ERRORS_DAYS + ' days.'
    : formatNumber_(recent.length, 0) + ' problems in the last ' + CLIENT_ERRORS_DAYS + ' days.';
  card.rows = read.slice(0, CLIENT_ERRORS_LISTED).map(function(entry) {
    const wall = wallTimeIn_(new Date(entry.at), zone);
    const section = textOf_(entry.row.section);
    const version = textOf_(entry.row.app_version);
    return {
      message: textOf_(entry.row.message),
      // When, which version of the app, and the screen it was on.
      meta_text: [
        dayLabel_(wall.slice(0, 10)).split(' ').slice(0, 3).join(' ') + ', ' + wall.slice(11, 16),
        version === '' ? '' : 'Version ' + version,
        section === '' ? 'Before sign-in' : section.charAt(0).toUpperCase() + section.slice(1),
      ].filter(function(part) { return part !== ''; }).join(' \u00b7 '),
    };
  });
  card.clear = {
    label: 'Clear',
    ask: 'Clear the list of app problems? This cannot be undone.',
    yes_label: 'Yes, clear',
    no_label: 'Keep',
  };
  return card;
}
