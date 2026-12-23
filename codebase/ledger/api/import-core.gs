// =============================================================================
// LEDGER — Import: a bank's CSV statement into one account.
//   view_import     what the screen draws before a file is chosen
//   preview_import  reads the file and says what each row would become;
//                   writes nothing
//   commit_import   reads the same file again and writes the rows chosen, in
//                   one write, after every one of them has passed the checks
//                   a transaction added by hand passes
// The browser sends the file as text and never reads it itself. Nothing of
// the file (no description, no amount) is ever logged: counts only.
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
  if (typeof body.text !== 'string') return { ok: false, error: 'import_file_empty' };
  if (body.text.length > IMPORT_MAX_CHARS + 1) return { ok: false, error: 'import_too_large' };
  const text = (body.text.charCodeAt(0) === 0xfeff ? body.text.slice(1) : body.text).replace(/\r\n?/g, '\n');
  if (text.length > IMPORT_MAX_CHARS) return { ok: false, error: 'import_too_large' };
  if (text.trim() === '') return { ok: false, error: 'import_file_empty' };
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

// ── The rows ──────────────────────────────────────────────────────────────────

// Each row of the file as what it says: { n, day, description, amount (above
// zero), direction ('out' or 'in'), problem ('' or why it cannot be imported),
// date_shown, amount_shown (the cells as written, for a row that cannot be
// read), ref }. The date must pass every rule a transaction's date passes.
function importRows_(input, mapping, context) {
  const cell = function(row, role) { return mapping[role] === '' ? '' : textOf_(row.cells[Number(mapping[role])]); };
  const words = importWords_().reasons;
  const seen = {};
  return input.rows.map(function(row, n) {
    const out = { n: n, day: '', description: cell(row, 'description').replace(/\s+/g, ' ').trim(), amount: 0, direction: 'out', problem: '', ref: '',
      date_shown: cell(row, 'date'), amount_shown: mapping.amount !== '' ? cell(row, 'amount') : cell(row, 'money_out') !== '' ? cell(row, 'money_out') : cell(row, 'money_in') };
    out.day = importDay_(out.date_shown, mapping.date_format);

    let signed = 0, failure = null, problem = '';
    if (mapping.amount !== '') {
      const amount = importAmount_(cell(row, 'amount'));
      if (amount.ok !== true) failure = amount;
      else signed = amount.value;
    } else {
      const sent = importAmount_(cell(row, 'money_out')), received = importAmount_(cell(row, 'money_in'));
      if (sent.ok !== true) failure = sent;
      else if (received.ok !== true) failure = received;
      else if (sent.value !== 0 && received.value !== 0) problem = words.amount_both;
      else signed = sent.value !== 0 ? -Math.abs(sent.value) : Math.abs(received.value);
    }
    if (mapping.flip) signed = -signed;
    out.direction = signed > 0 ? 'in' : 'out';
    out.amount = roundMoney_(Math.abs(signed));

    if (out.day === '') out.problem = words.date;
    else if (failure !== null) out.problem = importSentence_(failure);
    else if (problem !== '') out.problem = problem;
    else if (out.amount === 0) out.problem = words.amount_missing;
    else {
      const when = occurredAtFailure_(out.day + 'T00:00:00', context.homeTimezone, [input.account], context.now)
        || textTooLong_(out.description, TEXT_LIMITS.description, 'The description');
      if (when !== null) out.problem = importSentence_(when);
    }
    if (out.problem !== '') return out;

    // The same line of the same statement always gets the same reference; the
    // second of two identical lines gets another.
    const line = [String(input.account.id), out.day, (out.direction === 'out' ? '-' : '') + amountText_(out.amount), out.description.toLowerCase()].join('|');
    seen[line] = (seen[line] || 0) + 1;
    out.ref = IMPORT_REF_PREFIX + importHex_(line + '|' + seen[line]).slice(0, 32);
    return out;
  });
}

// Marks the rows that are recorded already: `duplicate` is '' or
//   'imported'  a live transaction carries this row's reference
//   'recorded'  a live transaction on this account has the same day, direction
//               and amount, and no other row of the file accounts for it
//   'deleted'   the row was imported before and its transaction deleted
// Counted, not just looked up: with one coffee recorded by hand and two in
// the file, one row is a duplicate and the other is new.
function importDuplicates_(rows, account) {
  const id = String(account.id);
  const own = {};
  rows.forEach(function(row) { if (row.ref !== '') own[row.ref] = true; });
  const live = {}, deleted = {}, free = {};
  // Deleted rows too: a line imported before and deleted since is told apart.
  const all = readTransactions_();
  all.forEach(function(row) {
    const ref = textOf_(row.import_ref);
    if (isoText_(row.deleted_at) !== '') { if (ref !== '') deleted[ref] = true; return; }
    if (ref !== '') live[ref] = true;
    // A transaction one of the file's rows became is that row's, not another's.
    if (ref !== '' && own[ref] === true) return;
    const day = transactionDay_(row);
    [['from', 'out'], ['to', 'in']].forEach(function(side) {
      if (String(row[side[0] + '_account_id']) !== id) return;
      const key = day + '|' + side[1] + '|' + amountText_(Number(row[side[0] + '_amount']) || 0);
      free[key] = (free[key] || 0) + 1;
    });
  });
  rows.forEach(function(row) {
    row.duplicate = '';
    if (row.problem !== '') return;
    if (live[row.ref] === true) { row.duplicate = 'imported'; return; }
    const key = row.day + '|' + row.direction + '|' + amountText_(row.amount);
    if (free[key] > 0) { free[key]--; row.duplicate = 'recorded'; return; }
    if (deleted[row.ref] === true) row.duplicate = 'deleted';
  });
  return rows;
}

// The categories a row of this account can be given, by direction: money out
// is every category the account can pay for, money in every one it can
// receive. A category with two accounts (a transfer, a debt repayment) is
// offered with the accounts its other side may be: `other` is null or
// { side, label, accounts }, the same currency only, since a statement gives
// one amount. One with no such account is not offered.
function importCategories_(account, accounts) {
  const scopes = scopeMembers_();
  const payeeKinds = payeeFields_();
  const inScope = function(scopeKey, row) { return Object.prototype.hasOwnProperty.call(scopes, scopeKey) && scopes[scopeKey].indexOf(textOf_(row.subtype_key)) !== -1; };
  const lists = { out: [], in: [] };
  bySortOrder_(readLookup_('categories').filter(isActive_)).forEach(function(category) {
    const kind = textOf_(category.kind_key);
    [['out', 'from', 'to'], ['in', 'to', 'from']].forEach(function(way) {
      if (!inScope(textOf_(category[way[1] + '_scope_key']), account)) return;
      const otherScope = textOf_(category[way[2] + '_scope_key']);
      let other = null;
      if (otherScope !== '') {
        const eligible = accounts.filter(function(row) {
          return isActive_(row) && String(row.id) !== String(account.id) && inScope(otherScope, row) && textOf_(row.currency_code) === textOf_(account.currency_code);
        });
        if (eligible.length === 0) return;
        other = { side: way[2], label: sideLabels_(kind)[way[2]], accounts: eligible.map(function(row) { return { value: String(row.id), label: textOf_(row.name) }; }) };
      }
      lists[way[0]].push({
        value: textOf_(category.subcategory_key), label: textOf_(category.subcategory_value),
        group: textOf_(category.kind_value) + ' \u00b7 ' + textOf_(category.category_value),
        payee: Object.prototype.hasOwnProperty.call(payeeKinds, kind), other: other,
      });
    });
  });
  return lists;
}

function importCategory_(lists, row, key) {
  return lists[row.direction].find(function(entry) { return entry.value === key; });
}

// Returns suggest(row): { payee_name, subcategory_key }, each '' when nothing
// is known. In this order: what a transaction with the very same description
// was recorded as last time; else the payee named by the description (the
// payees' own name rule: the whole description, or failing that the longest
// payee name found inside it) with the category that payee was last used for.
// Only a payee in use and a category the row can have are ever suggested.
function importSuggester_(lists, payees) {
  const names = {};
  const active = payees.filter(isActive_).map(function(row) { names[String(row.id)] = textOf_(row.name); return { id: String(row.id), key: normalise_(row.name) }; })
    .filter(function(entry) { return entry.key !== ''; }).sort(function(a, b) { return b.key.length - a.key.length; });
  const categories = categoryIndex_();
  const lastUse = {}, before = {};
  liveRows_(readTransactions_()).forEach(function(row) {
    const at = wallTimeText_(row.occurred_at) + isoText_(row.created_at);
    const payeeId = textOf_(row.payee_id);
    if (payeeId !== '' && (lastUse[payeeId] === undefined || at > lastUse[payeeId].at)) lastUse[payeeId] = { at: at, subcategory_key: textOf_(row.subcategory_key) };
    const key = normalise_(row.description);
    if (key === '') return;
    const category = categories[textOf_(row.subcategory_key)];
    // Money out and money in are told apart: a refund is not the purchase.
    const way = textOf_(row.from_account_id) !== '' ? 'out' : 'in';
    const slot = key + '|' + (category !== undefined && textOf_(category.kind_key) === TRANSFER_KIND ? 'any' : way);
    if (before[slot] === undefined || at > before[slot].at) before[slot] = { at: at, subcategory_key: textOf_(row.subcategory_key), payee_id: payeeId };
  });
  const allowed = function(row, key) { return key !== '' && importCategory_(lists, row, key) !== undefined ? key : ''; };
  return function(row) {
    const key = normalise_(row.description);
    if (key === '') return { payee_name: '', subcategory_key: '' };
    const same = before[key + '|' + row.direction] || before[key + '|any'];
    if (same !== undefined && allowed(row, same.subcategory_key) !== '') {
      return { payee_name: Object.prototype.hasOwnProperty.call(names, same.payee_id) ? names[same.payee_id] : '', subcategory_key: same.subcategory_key };
    }
    const payee = active.find(function(entry) { return entry.key === key; })
      || active.find(function(entry) { return entry.key.length >= IMPORT_PAYEE_MATCH_MIN && key.indexOf(entry.key) !== -1; });
    if (payee === undefined) return { payee_name: '', subcategory_key: '' };
    return { payee_name: names[payee.id], subcategory_key: lastUse[payee.id] === undefined ? '' : allowed(row, lastUse[payee.id].subcategory_key) };
  };
}

// ── view_import ───────────────────────────────────────────────────────────────

// What the screen draws before a file is chosen: the open accounts, the
// limits and every word. Not cached: it is small, and the accounts change.
function viewImport_() {
  const words = importWords_();
  const subtypes = subtypeIndex_();
  return {
    ok: true,
    data: {
      title: words.title, intro: words.intro,
      account_label: words.account_label, account_empty_text: words.account_empty_text, accounts_link: words.accounts_link,
      accounts: accountOptions_().map(function(account) {
        const subtype = subtypes[account.subtype_key];
        return { value: account.id, label: account.name + ' \u00b7 ' + (subtype === undefined ? account.subtype_key : textOf_(subtype.subtype_value)) + ' \u00b7 ' + account.currency_code };
      }),
      file_label: words.file_label, file_hint: words.file_hint, file_chosen_text: words.file_chosen_text, file_failed_text: words.file_failed_text, accept: words.accept,
      // The file is refused by the screen before it is read when it is larger
      // than this, in the server's words; the server refuses it again.
      limits: { max_chars: IMPORT_MAX_CHARS, max_rows: IMPORT_MAX_ROWS },
      too_large_text: errorMessage_('import_too_large'),
      preview_label: words.preview_label, back_label: words.back_label, reset_label: words.reset_label, again_label: words.again_label,
      back_section: 'transactions', accounts_section: 'accounts',
    },
  };
}

// ── preview_import ────────────────────────────────────────────────────────────

// Everything both actions work out from the request, or the refusal.
function importPlan_(body) {
  const input = importInput_(body);
  if (input.ok !== true) return input;
  const mapping = importMapping_(body.mapping, input);
  const complete = importMappingComplete_(mapping);
  const context = { homeTimezone: settingValue_('home_timezone'), now: new Date() };
  const lists = importCategories_(input.account, input.accounts);
  const rows = complete ? importDuplicates_(importRows_(input, mapping, context), input.account) : [];
  return { ok: true, input: input, mapping: mapping, complete: complete, context: context, lists: lists, rows: rows, preview_id: importPreviewId_(input, mapping) };
}

// Reads the file and answers with what each row would become. Writes nothing:
// no tab, no cache entry and no data version. `mapping` is sent back when the
// user has corrected the columns.
function previewImport_(body) {
  const plan = importPlan_(body);
  if (plan.ok !== true) return plan;
  const words = importWords_();
  const input = plan.input, mapping = plan.mapping;
  const currency = textOf_(input.account.currency_code);
  const money = moneyFormatter_();
  const payees = readPayees_();
  const suggest = importSuggester_(plan.lists, payees);
  const groups = {};
  const counts = { ready: 0, uncategorised: 0, duplicate: 0, invalid: 0 };

  const rows = plan.rows.map(function(row) {
    const invalid = row.problem !== '';
    const status = invalid ? 'invalid' : row.duplicate !== '' ? 'duplicate' : 'new';
    const canSelect = !invalid && row.duplicate !== 'imported';
    const suggestion = canSelect ? suggest(row) : { payee_name: '', subcategory_key: '' };
    const group = canSelect ? normalise_(row.description) + '|' + row.direction : '';
    if (group !== '') groups[group] = (groups[group] || 0) + 1;
    if (invalid) counts.invalid++;
    else if (status === 'duplicate') counts.duplicate++;
    else if (suggestion.subcategory_key === '') counts.uncategorised++;
    else counts.ready++;
    return {
      n: row.n,
      date: row.day,
      date_text: row.day === '' ? row.date_shown.slice(0, IMPORT_CELL_MAX) : dayLabel_(row.day),
      // A description too long to import is shown cut short; it is never stored so.
      description: row.description.length > TEXT_LIMITS.description ? row.description.slice(0, TEXT_LIMITS.description) + '\u2026' : row.description,
      amount_text: invalid && row.amount === 0 ? row.amount_shown.slice(0, IMPORT_CELL_MAX) : (row.direction === 'out' ? '\u2212' : '+') + money(row.amount, currency),
      direction: row.direction,
      tone: row.direction === 'in' ? 'pos' : '',
      status: status,
      status_text: status === 'new' ? '' : words.status[status],
      reason: invalid ? row.problem : row.duplicate === '' ? '' : words.reasons[row.duplicate],
      can_select: canSelect,
      // New and with a category: ticked. A new row with none is ticked by
      // the screen once it is given one (`tick_with_category`).
      selected: status === 'new' && suggestion.subcategory_key !== '',
      tick_with_category: status === 'new' && suggestion.subcategory_key === '',
      payee_name: suggestion.payee_name,
      subcategory_key: suggestion.subcategory_key,
      other_account_id: '',
      group: group,
    };
  });
  rows.forEach(function(row) { row.group_count = row.group === '' ? 0 : groups[row.group]; });

  const columns = [{ value: '', label: words.column_none }].concat(input.names.map(function(name, i) { return { value: String(i), label: name }; }));
  const parts = [[counts.ready, 'ready to import'], [counts.uncategorised, counts.uncategorised === 1 ? 'needs a category' : 'need a category'],
    [counts.duplicate, 'already recorded'], [counts.invalid, 'cannot be imported']].filter(function(part) { return part[0] > 0; })
    .map(function(part) { return part[0] + ' ' + part[1]; });
  console.log('previewImport_: rows=' + input.rows.length + ' ready=' + counts.ready + ' uncategorised=' + counts.uncategorised + ' duplicate=' + counts.duplicate
    + ' invalid=' + counts.invalid + ' mapped=' + plan.complete);
  return {
    ok: true,
    data: {
      preview_id: plan.preview_id,
      account: { id: String(input.account.id), name: textOf_(input.account.name) },
      summary: countText_(input.rows.length, 'row', 'rows') + ' in this file for ' + textOf_(input.account.name) + (parts.length === 0 ? '.' : ': ' + parts.join(', ') + '.'),
      counts: counts,
      needs_mapping: !plan.complete,
      mapping_text: plan.complete ? '' : words.mapping_needed_text,
      mapping: mapping,
      mapping_form: {
        title: words.mapping_title, hint: words.mapping_hint,
        fields: IMPORT_ROLES.map(function(role) { return { key: role, label: words.roles[role] }; }),
        columns: columns,
        date_format_label: words.date_format_label,
        date_formats: IMPORT_DATE_FORMATS.map(function(format) { return { value: format, label: words.date_formats[format] }; }),
        flip_label: words.flip_label, flip_hint: words.flip_hint,
      },
      categories: plan.lists,
      category_label: words.category_label, category_placeholder: words.category_placeholder, category_required_text: words.category_required_text,
      transfer_hint: plan.lists.out.concat(plan.lists.in).some(function(entry) { return entry.other !== null; }) ? words.transfer_hint : '',
      other_placeholder: words.other_placeholder,
      payee_label: words.payee_label, payee_placeholder: words.payee_placeholder, payee_hint: words.payee_hint,
      payees: payees.filter(isActive_).map(function(row) { return textOf_(row.name); }).sort(function(a, b) { return a.toLowerCase().localeCompare(b.toLowerCase()); }),
      limits: textLimits_(),
      apply_all_label: words.apply_all_label, select_label: words.select_label,
      commit_label: words.commit_label, reset_label: words.reset_label,
      rows: rows,
    },
  };
}

// ── commit_import ─────────────────────────────────────────────────────────────

// The rows the screen chose, checked: { ok: true, byRow: { n: choice } } or
// the refusal. A choice is { n, selected (ticked), subcategory_key,
// payee_name, other_account_id }; a row with none sent is not ticked.
function importChoices_(sent, count) {
  const bad = { ok: false, error: 'import_choices_invalid' };
  if (!Array.isArray(sent) || sent.length > count) return bad;
  const byRow = {};
  for (const choice of sent) {
    if (!isPlainObject_(choice) || !Number.isInteger(choice.n) || choice.n < 0 || choice.n >= count || Object.prototype.hasOwnProperty.call(byRow, choice.n)) return bad;
    if (choice.selected !== undefined && typeof choice.selected !== 'boolean') return bad;
    for (const key of ['subcategory_key', 'payee_name', 'other_account_id']) {
      if (choice[key] !== undefined && choice[key] !== null && typeof choice[key] !== 'string') return bad;
    }
    byRow[choice.n] = choice;
  }
  return { ok: true, byRow: byRow };
}

// What a commit answers with. `left` counts the rows that were not imported.
function importResult_(account, imported, left, payeesAdded, lead) {
  const parts = [[left.duplicate, 'duplicate', 'duplicates'], [left.uncategorised, 'without a category', 'without a category'],
    [left.invalid, 'that could not be imported', 'that could not be imported'], [left.unticked, 'you unticked', 'you unticked']]
    .filter(function(part) { return part[0] > 0; }).map(function(part) { return countText_(part[0], part[1], part[2]); });
  const total = left.duplicate + left.uncategorised + left.invalid + left.unticked;
  const list = parts.length <= 1 ? parts.join('') : parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1];
  const name = textOf_(account.name);
  const summary = lead + countText_(imported, 'transaction', 'transactions') + ' into ' + name + '.'
    + (total === 0 ? '' : ' ' + list + (total === 1 ? ' was' : ' were') + ' left out.')
    + (payeesAdded === 0 ? '' : ' ' + countText_(payeesAdded, 'new payee', 'new payees') + ' added.')
    + (imported === 0 ? '' : ' ' + name + ' is now ' + moneyFormatter_()(balanceOf_(account), textOf_(account.currency_code)) + '.');
  return { account_id: String(account.id), imported: imported, left_out: left, payees_added: payeesAdded, message: summary, summary: summary };
}

// Writes the rows chosen. The file is read again here: nothing about a row is
// taken from the browser but which rows, and each one's category, payee and
// other account. In this order, with nothing written until the last step:
//   1. the same request sent again (its answer was lost) is answered with
//      what the first one did;
//   2. the file, its columns and the preview they were chosen from;
//   3. every row chosen is checked as a transaction added by hand is
//      (validateTransaction_). One that fails refuses the whole import. A row
//      with no category, and one that has been imported in the meantime, is
//      left out and counted;
//   4. the payees typed for the first time, then every transaction in one
//      write, then every split in one write.
function commitImport_(body) {
  const request = requestIdOf_(body);
  if (request.ok !== true) return request;
  const recalled = recalledRequest_('commit_import', request.id);
  if (recalled !== null) {
    recalled.data.message = 'Already imported, so nothing was added again. ' + textOf_(recalled.data.summary);
    return recalled;
  }

  const plan = importPlan_(body);
  if (plan.ok !== true) return plan;
  const input = plan.input, account = input.account;
  // The cache forgot the first answer, but the rows are there: they carry the request's id.
  if (request.id !== '') {
    const saved = liveRows_(readTransactions_()).filter(function(row) { return textOf_(row.request_id).toLowerCase() === request.id; }).length;
    if (saved > 0) {
      console.log('commitImport_: already_saved=' + saved);
      const again = importResult_(account, saved, { duplicate: 0, uncategorised: 0, invalid: 0, unticked: 0 }, 0, 'Already imported, so nothing was added again: ');
      return { ok: true, data: Object.assign(again, { already_saved: true }) };
    }
  }
  if (!plan.complete) return { ok: false, error: 'import_mapping_invalid' };
  if (textOf_(body.preview_id) !== plan.preview_id) return { ok: false, error: 'import_preview_stale' };
  const choices = importChoices_(body.rows, plan.rows.length);
  if (choices.ok !== true) return choices;

  const money = moneyFormatter_();
  const payeeKinds = payeeFields_();
  const categories = categoryIndex_();
  const context = {
    categories: categories, scopes: scopeMembers_(), accounts: input.accounts,
    homeTimezone: plan.context.homeTimezone, now: plan.context.now,
    payees: readPayees_(), currentPayeeId: '',
    beneficiaries: readLookup_('beneficiaries'), currentSplit: [],
  };
  const left = { duplicate: 0, uncategorised: 0, invalid: 0, unticked: 0 };
  const accepted = [];
  let skipped = 0;
  // The first row to name a payee decides what that name is: the payee in
  // use, the one to bring back or the one to add. Later rows use the same.
  const named = {};

  for (const row of plan.rows) {
    const choice = Object.prototype.hasOwnProperty.call(choices.byRow, row.n) ? choices.byRow[row.n] : null;
    const selected = choice !== null && choice.selected === true;
    const key = choice === null ? '' : textOf_(choice.subcategory_key);
    if (!selected || key === '') {
      if (row.problem !== '') left.invalid++;
      else if (row.duplicate !== '' && !selected) left.duplicate++;
      else if (key === '') left.uncategorised++;
      else left.unticked++;
      continue;
    }
    // Imported by another request since the preview: left out, never twice.
    if (row.problem === '' && row.duplicate === 'imported') { left.duplicate++; skipped++; continue; }
    const refuse = function(sentence) {
      console.warn('commitImport_: error=import_row_invalid row=' + (row.n + 1));
      return {
        ok: false, error: 'import_row_invalid', data: { n: row.n },
        message: 'Row ' + (row.n + 1) + (row.problem !== '' ? '' : ' (' + dayLabel_(row.day) + ', ' + (row.direction === 'out' ? '\u2212' : '+') + money(row.amount, textOf_(account.currency_code)) + ')')
          + ': ' + sentence + ' Nothing was imported.',
      };
    };
    if (row.problem !== '') return refuse(row.problem);
    const category = importCategory_(plan.lists, row, key);
    if (category === undefined) return refuse(errorMessage_('subcategory_invalid'));
    const mine = row.direction === 'out' ? 'from' : 'to';
    const sent = { subcategory_key: key, occurred_at: row.day + 'T00:00:00', description: row.description };
    sent[mine + '_account_id'] = String(account.id);
    sent[mine + '_amount'] = amountText_(row.amount);
    if (category.other !== null) {
      const otherId = textOf_(choice.other_account_id);
      if (otherId === '') return refuse(errorMessage_(category.other.side + '_account_required'));
      if (!category.other.accounts.some(function(entry) { return entry.value === otherId; })) return refuse(errorMessage_(category.other.side + '_account_ineligible'));
      sent[category.other.side + '_account_id'] = otherId;
      sent[category.other.side + '_amount'] = amountText_(row.amount);
    }
    // A transfer or an adjustment has no payee: a name left on the row is dropped.
    const kind = textOf_(categories[key].kind_key);
    const payeeKey = Object.prototype.hasOwnProperty.call(payeeKinds, kind) ? normalise_(choice.payee_name) : '';
    const first = payeeKey !== '' && !Object.prototype.hasOwnProperty.call(named, payeeKey);
    if (first || (payeeKey === '' && textOf_(choice.payee_name) !== '' && Object.prototype.hasOwnProperty.call(payeeKinds, kind))) sent.payee_name = textOf_(choice.payee_name);
    const checked = validateTransaction_(sent, context);
    if (checked.ok !== true) return refuse(importSentence_(checked));
    if (first) named[payeeKey] = { checked: checked, saved: null };
    accepted.push({ row: row, checked: checked, payeeKey: payeeKey });
  }
  if (accepted.length === 0 && skipped === 0) return { ok: false, error: 'import_nothing_chosen' };

  // Every check has passed. Payees first, so each transaction carries its id.
  let payeesAdded = 0;
  const transactions = [], splits = [];
  let base = null;
  accepted.forEach(function(entry, i) {
    if (entry.payeeKey !== '') {
      const shared = named[entry.payeeKey];
      if (shared.saved === null) {
        shared.saved = savePayeeFor_(shared.checked);
        if (shared.saved !== null && shared.saved.created) payeesAdded++;
      }
      if (shared.saved !== null) entry.checked.transaction.payee_id = shared.saved.id;
    }
    const made = transactionRow_(entry.checked, { recurring_id: '', request_id: request.id, import_ref: entry.row.ref });
    // In the file's order, a millisecond apart: rows of one day are listed in
    // the order the statement has them, here and in the copy in Postgres.
    if (base === null) base = new Date(made.created_at).getTime();
    made.created_at = new Date(base + i).toISOString();
    made.updated_at = made.created_at;
    transactions.push(made);
    splitRows_(made.id, entry.checked.split).forEach(function(part) { splits.push(part); });
  });
  appendObjects_(transactionsSheet_(), transactions);
  appendObjects_(splitsSheet_(), splits);
  forgetTransactions_();
  forgetSplits_();

  console.log('commitImport_: imported=' + transactions.length + ' duplicate=' + left.duplicate + ' uncategorised=' + left.uncategorised + ' invalid=' + left.invalid
    + ' unticked=' + left.unticked + ' payees_added=' + payeesAdded);
  const data = importResult_(account, transactions.length, left, payeesAdded, 'Imported ');
  rememberRequest_('commit_import', request.id, data);
  return { ok: true, data: data };
}
