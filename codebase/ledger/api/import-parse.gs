// =============================================================================
// LEDGER — Import: reading the file and the request. The CSV text into a grid,
// which column is which, the date format and the amounts as written; then the
// account, the file and the column mapping a request holds, checked. Nothing
// here writes, and nothing of the file is ever logged.
// =============================================================================

// ── Reading the file ──────────────────────────────────────────────────────────

// The character most of the file's lines are split by: a comma, a semicolon
// or a tab. A comma when nothing says otherwise.
function importDelimiter_(text) {
  const lines = text.split('\n').filter(function(line) { return line.trim() !== ''; }).slice(0, IMPORT_HEADER_ROWS);
  let best = ',', most = 0;
  [',', ';', '\t'].forEach(function(delimiter) {
    const count = lines.reduce(function(sum, line) { return sum + line.split(delimiter).length - 1; }, 0);
    if (count > most) { best = delimiter; most = count; }
  });
  return best;
}

// The file as rows of trimmed cells, or null when it is not CSV.
function importGrid_(text) {
  let grid = null;
  try { grid = Utilities.parseCsv(text, importDelimiter_(text)); }
  catch (_) { return null; }
  if (!Array.isArray(grid)) return null;
  return grid.map(function(row) { return Array.isArray(row) ? row.map(function(cell) { return textOf_(cell); }) : []; });
}

// Which column each role is, from the header names: { role: '2' or '' }.
function importRoles_(names) {
  const keys = names.map(function(name) { return textOf_(name).toLowerCase().replace(/[^a-z0-9]/g, ''); });
  const patterns = importHeaderPatterns_();
  const roles = {}, taken = {};
  IMPORT_ROLE_ORDER.forEach(function(role) {
    roles[role] = '';
    for (const pattern of patterns[role]) {
      const at = keys.findIndex(function(key, i) { return taken[i] !== true && key !== '' && pattern.test(key); });
      if (at === -1) continue;
      roles[role] = String(at);
      taken[at] = true;
      return;
    }
  });
  // One signed column says everything the two money columns say.
  if (roles.amount !== '') { roles.money_out = ''; roles.money_in = ''; }
  return roles;
}

// The header row: the first of the top rows that names a date column and an
// amount column. { row (its index, or -1 when the file has none), cells }.
function importHeader_(grid) {
  for (let i = 0; i < grid.length && i < IMPORT_HEADER_ROWS; i++) {
    const roles = importRoles_(grid[i]);
    if (roles.date !== '' && (roles.amount !== '' || roles.money_out !== '' || roles.money_in !== '')) return { row: i, cells: grid[i] };
  }
  return { row: -1, cells: [] };
}

// A date cell as yyyy-MM-dd, or '' when it is not a real day. A time after
// the date is left out. `format` settles a date written with numbers alone.
function importDay_(value, format) {
  if (textOf_(value).length > IMPORT_CELL_MAX) return '';
  const text = textOf_(value).replace(/[T ]+\d{1,2}:\d{2}(:\d{2})?(\.\d+)?\s*(am|pm|z|[+-]\d{2}:?\d{2})?$/i, '').trim();
  const two = function(n) { return (n < 10 ? '0' : '') + n; };
  const day = function(year, month, date) {
    const full = String(year).length <= 2 ? 2000 + Number(year) : Number(year);
    return cleanDay_(('000' + full).slice(-4) + '-' + two(Number(month)) + '-' + two(Number(date)));
  };
  const monthOf = function(name) { return IMPORT_MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1; };
  let found = /^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/.exec(text) || /^(\d{4})(\d{2})(\d{2})$/.exec(text);
  if (found !== null) return day(found[1], found[2], found[3]);
  found = /^(\d{1,2})(?:st|nd|rd|th)?[-\/. ]+([A-Za-z]{3,9})[-\/. ,]+(\d{4}|\d{2})$/.exec(text);
  if (found !== null) return monthOf(found[2]) === 0 ? '' : day(found[3], monthOf(found[2]), found[1]);
  found = /^([A-Za-z]{3,9})[. ]+(\d{1,2})(?:st|nd|rd|th)?,?[ ]+(\d{4})$/.exec(text);
  if (found !== null) return monthOf(found[1]) === 0 ? '' : day(found[3], monthOf(found[1]), found[2]);
  found = /^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4}|\d{2})$/.exec(text);
  if (found === null || format === 'ymd') return '';
  return format === 'mdy' ? day(found[3], found[1], found[2]) : day(found[3], found[2], found[1]);
}

// How the file writes its dates, decided from the dates themselves: a first
// number above 12 can only be a day, a second above 12 only a day too. When
// every date could be read either way it is day first, as in the UK and India.
function importDateFormat_(rows, column) {
  if (column === '') return 'dmy';
  let dayFirst = 0, monthFirst = 0, numeric = 0, yearFirst = 0;
  rows.forEach(function(row) {
    const text = textOf_(row.cells[Number(column)]);
    if (/^\d{4}[-\/.]?\d{2}/.test(text)) { yearFirst++; return; }
    const found = /^(\d{1,2})[-\/.](\d{1,2})[-\/.]\d{2,4}/.exec(text);
    if (found === null) return;
    numeric++;
    if (Number(found[1]) > 12) dayFirst++;
    if (Number(found[2]) > 12) monthFirst++;
  });
  if (numeric === 0 && yearFirst > 0) return 'ymd';
  return monthFirst > dayFirst ? 'mdy' : 'dmy';
}

// An amount as a bank file writes one, read by the app's own strict rule
// (moneyField_) once what a bank adds is taken away: brackets or a minus at
// the end for money out, DR and CR, a plus in front, a currency sign.
// { ok: true, empty, value } with the value signed (money out is negative),
// or the refusal moneyField_ gave.
function importAmount_(value) {
  // A pound sign from a file that is not UTF-8 arrives as U+FFFD.
  let text = textOf_(value).replace(/\u2212/g, '-').replace(/[\u00a0\ufffd]/g, ' ').trim();
  if (text === '') return { ok: true, empty: true, value: 0 };
  if (text.length > IMPORT_CELL_MAX) return { ok: false, error: 'amount_invalid', message: MONEY_FORMAT_TEXT };
  let marker = 0, negative = false;
  let found = /^(.*?)\s*(dr|cr)\.?$/i.exec(text);
  if (found !== null) { marker = found[2].toLowerCase() === 'dr' ? -1 : 1; text = found[1].trim(); }
  found = /^\((.*)\)$/.exec(text);
  if (found !== null) { negative = true; text = found[1].trim(); }
  found = /^(.*[\d.])\s*-$/.exec(text);
  if (found !== null) { negative = true; text = found[1].trim(); }
  if (/^\+\s*[^+-]/.test(text)) text = text.slice(1).trim();
  const field = moneyField_(text, 'amount_invalid');
  if (field.ok !== true) return field;
  // A minus twice over ("(-5.00)") says nothing certain.
  if (negative && field.value < 0) return { ok: false, error: 'amount_invalid', message: MONEY_FORMAT_TEXT };
  let amount = negative ? -field.value : field.value;
  if (marker !== 0) amount = marker * Math.abs(amount);
  return { ok: true, empty: false, value: amount };
}

// The sentence a refusal carries, for a row's reason.
function importSentence_(failure) {
  return typeof failure.message === 'string' && failure.message !== '' ? failure.message : errorMessage_(failure.error);
}

function importHex_(text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)
    .map(function(byte) { return ('0' + (byte & 0xff).toString(16)).slice(-2); }).join('');
}

// ── What the request holds ────────────────────────────────────────────────────

// The account, the file and its rows, checked: { ok: true, account, accounts,
// text, header, names (a name per column), rows ([{ cells }], blank lines
// left out) } or the refusal.
function importInput_(body) {
  const accounts = readAccounts_();
  const account = findAccount_(accounts, body.account_id);
  if (account === undefined || !isActive_(account)) return { ok: false, error: 'import_account_invalid' };
  // Only an account of a type that has statements (statementTypes_): the list
  // the screen offers holds no other, and a request that names one is refused
  // here, before the file is read and long before anything is written (0.43).
  if (statementTypes_().indexOf(accountTypeKey_(account)) === -1) return { ok: false, error: 'import_account_no_statement' };
  if (typeof body.text !== 'string') return { ok: false, error: 'import_file_empty' };
  if (body.text.length > IMPORT_MAX_CHARS + 1) return { ok: false, error: 'import_too_large' };
  const text = (body.text.charCodeAt(0) === 0xfeff ? body.text.slice(1) : body.text).replace(/\r\n?/g, '\n');
  if (text.length > IMPORT_MAX_CHARS) return { ok: false, error: 'import_too_large' };
  if (text.trim() === '') return { ok: false, error: 'import_file_empty' };
  if (!importIsText_(text)) return { ok: false, error: 'import_not_text' };
  const grid = importGrid_(text);
  if (grid === null) return { ok: false, error: 'import_unreadable' };
  const header = importHeader_(grid);
  const rows = grid.slice(header.row + 1).filter(function(cells) { return cells.some(function(cell) { return cell !== ''; }); })
    .map(function(cells) { return { cells: cells }; });
  if (rows.length === 0) return { ok: false, error: 'import_file_empty' };
  if (rows.length > IMPORT_MAX_ROWS) return { ok: false, error: 'import_too_many_rows' };
  const width = Math.max(header.cells.length, rows.reduce(function(most, row) { return Math.max(most, row.cells.length); }, 0));
  if (width > IMPORT_MAX_COLUMNS) return { ok: false, error: 'import_unreadable' };
  const names = [];
  for (let i = 0; i < width; i++) {
    const name = textOf_(header.cells[i]);
    names.push(name !== '' ? name : 'Column ' + (i + 1) + (header.row === -1 && textOf_(rows[0].cells[i]) !== '' ? ' (' + textOf_(rows[0].cells[i]).slice(0, 24) + ')' : ''));
  }
  return { ok: true, account: account, accounts: accounts, text: text, header: header, names: names, rows: rows };
}

// Which column is what. With `sent` (what the screen sends back after the
// user corrected it) those choices are taken as they are; without, they are
// worked out from the header names. { date, description, amount, money_out,
// money_in, balance (each a column index as text, or ''), date_format, flip }.
function importMapping_(sent, input) {
  let mapping;
  if (isPlainObject_(sent)) {
    mapping = {};
    IMPORT_ROLES.forEach(function(role) {
      const value = textOf_(sent[role]);
      mapping[role] = /^\d{1,3}$/.test(value) && Number(value) < input.names.length ? String(Number(value)) : '';
    });
    mapping.date_format = IMPORT_DATE_FORMATS.indexOf(textOf_(sent.date_format)) === -1 ? '' : textOf_(sent.date_format);
    mapping.flip = sent.flip === true || sent.flip === 'true';
  } else {
    mapping = importRoles_(input.header.cells);
    mapping.date_format = '';
    mapping.flip = false;
  }
  if (mapping.date_format === '') mapping.date_format = importDateFormat_(input.rows, mapping.date);
  return mapping;
}

// A date, a description and either one amount column or the two money
// columns, and no column used twice.
function importMappingComplete_(mapping) {
  const used = IMPORT_ROLES.map(function(role) { return mapping[role]; }).filter(function(value) { return value !== ''; });
  const single = mapping.amount !== '', split = mapping.money_out !== '' || mapping.money_in !== '';
  return mapping.date !== '' && mapping.description !== '' && single !== split && used.every(function(value, i) { return used.indexOf(value) === i; });
}

// What a preview and the import that follows it must both be about: the
// account, the columns and the file.
function importPreviewId_(input, mapping) {
  return importHex_(JSON.stringify([String(input.account.id), IMPORT_ROLES.map(function(role) { return mapping[role]; }), mapping.date_format, mapping.flip, input.text]));
}

// False for a file that is not text: a spreadsheet (.xlsx), a PDF, or text in
// an encoding the page could not read. Such a file holds characters no CSV
// has (NUL and the other control characters, or the mark a decoder leaves for
// bytes it could not read). It is refused whole, with a sentence that says
// what to do, where it used to come back as rows of unreadable dates (0.51).
function importIsText_(text) {
  return !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffd]/.test(text);
}
