// =============================================================================
// LEDGER — Import: the rows of a budget file (since 0.60). One row is the
// target of one spending category from one month on. It is worked out and
// stored by the rule the Budget screen's form uses (budgets-change.gs): a
// target carries on until a later month has its own.
// =============================================================================

// The month a cell means, as yyyy-MM, or ''. A spreadsheet that opens 2027-01
// may save it as Jan-27 or as a whole day, so those are read too. `format` is
// how the file writes its days (importDateFormat_).
function importMonth_(value, format) {
  const text = textOf_(value);
  if (text.length > IMPORT_CELL_MAX) return '';
  const month = function(year, number) {
    const out = (String(year).length === 2 ? '20' + year : String(year)) + '-' + twoDigits_(Number(number));
    return isMonth_(out) ? out : '';
  };
  let found = /^(\d{4})[-\/. ](\d{1,2})$/.exec(text);
  if (found !== null) return month(found[1], found[2]);
  found = /^(\d{1,2})[-\/. ](\d{4})$/.exec(text);
  if (found !== null) return month(found[2], found[1]);
  found = /^([A-Za-z]{3,9})\.?[-\/ ,]*(\d{4}|\d{2})$/.exec(text);
  const name = found === null ? null : found[1].toLowerCase();
  if (name !== null) {
    const at = MONTH_NAMES.findIndex(function(full) { return full.toLowerCase() === name || full.toLowerCase().slice(0, 3) === name || (name === 'sept' && full === 'September'); });
    return at === -1 ? '' : month(found[2], at + 1);
  }
  return importDay_(text, format).slice(0, 7);
}

// The spending category a row names: { ok: true, category } or the refusal.
function importBudgetCategory_(categories, typed, group) {
  const spending = categories.filter(function(row) { return textOf_(row.kind_key) === SPENDING_KIND; });
  const key = importNameKey_(typed);
  if (!spending.some(function(row) { return importNameKey_(row.subcategory_value) === key; })) {
    const other = categories.find(function(row) { return importNameKey_(row.subcategory_value) === key; });
    if (other !== undefined) return { ok: false, message: textOf_(other.subcategory_value) + ' is ' + textOf_(other.kind_value) + '. Only a spending category has a target.' };
  }
  return importCategoryPick_(spending, typed, group, '');
}

// The rows are worked out in the order of their months, each on what the ones
// before it left, and answered in the file's order.
//   OK             a target where the month had none
//   Update         the month has another amount, or other notes, in the book: old
//                  and new are said. An empty Notes cell changes no notes (0.62)
//   Already there  the month has this very target already
function importBudgetPlan_(input) {
  const cell = importCellReader_(input);
  const sheet = budgetsSheet_();
  const targets = readBudgets_(sheet);
  const categories = readLookup_('categories').filter(isActive_);
  const currencies = importLists_().currencies.map(function(row) { return { names: [textOf_(row.currency_code), textOf_(row.currency_value)], row: row }; });
  const display = settingValue_('display_currency');
  const format = importDateFormat_(input.rows, String(input.index.month));
  const money = moneyFormatter_();
  const inFile = {};
  let shown = false;

  const rows = input.rows.map(function(source, n) {
    const row = { n: n, line: source.line, status: IMPORT_ROW_OK, reason: '', held: null };
    const blank = importBlank_(input, cell, source);
    if (blank !== null) return importRefused_(row, blank);
    row.month = importMonth_(cell(source, 'month'), format);
    if (row.month === '') return importRefused_(row, 'The month ' + importQuoted_(cell(source, 'month')) + ' could not be read. Write it as 2027-01.');
    const range = dayOutOfRange_(row.month + '-01');
    if (range !== null) return importRefused_(row, importSentence_(range));
    const picked = importBudgetCategory_(categories, cell(source, 'category'), cell(source, 'group'));
    if (picked.ok !== true) return importRefused_(row, picked.message);
    row.key = textOf_(picked.category.subcategory_key);
    const amount = importAmount_(cell(source, 'amount'));
    if (amount.ok !== true) return importRefused_(row, 'Amount: ' + importSentence_(amount));
    if (amount.value < 0) return importRefused_(row, 'A target is zero or more, with no minus sign.');
    row.amount = amount.value;
    row.currency = display;
    if (cell(source, 'currency') !== '') {
      const currency = importPick_(currencies, cell(source, 'currency'), 'Currency', 'currency', importOneOf_(currencies.map(function(entry) { return entry.names[0]; })));
      if (currency.ok !== true) return importRefused_(row, currency.message);
      row.currency = textOf_(currency.entry.row.currency_code);
    } else shown = true;
    const notes = cell(source, 'notes');
    const long = textTooLong_(notes, TEXT_LIMITS.notes, 'The notes');
    if (long !== null) return importRefused_(row, importSentence_(long));
    row.notes = notes === '' ? undefined : notes;
    const same = row.month + ' ' + row.key;
    if (Object.prototype.hasOwnProperty.call(inFile, same)) return importRefused_(row, 'Row ' + inFile[same] + ' of this file is the same category and month. Each month has one target for a category.');
    inFile[same] = source.line;
    return row;
  });

  rows.filter(function(row) { return row.status === IMPORT_ROW_OK; }).sort(function(a, b) { return a.month < b.month ? -1 : a.month > b.month ? 1 : a.n - b.n; }).forEach(function(row) {
    const label = monthOption_(row.month).label;
    const held = targetInForce_(targets, row.key, row.month);
    const was = held === undefined ? null : { amount: roundMoney_(Number(held.row.amount) || 0), currency: textOf_(held.row.currency_code), notes: textOf_(held.row.notes) };
    const sameAmount = was !== null && was.amount === row.amount && was.currency === row.currency;
    const sameNotes = was === null || row.notes === undefined || row.notes === was.notes;
    if (sameAmount && sameNotes) {
      row.status = IMPORT_ROW_EXISTS;
      row.reason = held.start === row.month ? 'This is the target of ' + label + ' already.' : 'The target from ' + monthOption_(held.start).label + ' carries on, and it is the same.';
      return;
    }
    if (held !== undefined && held.made !== true) {
      row.status = IMPORT_ROW_UPDATE;
      row.held = held.row;
      row.reason = [sameAmount ? '' : money(was.amount, was.currency) + ' now, ' + money(row.amount, row.currency) + ' from ' + label + '.',
        sameNotes ? '' : 'Notes: ' + (was.notes === '' ? 'none' : importQuoted_(was.notes)) + ' \u2192 ' + importQuoted_(row.notes) + '.'].filter(function(text) { return text !== ''; }).join(' ');
    }
    const placed = placeTarget_(targets, row.key, row.month, row.amount, row.currency, row.notes);
    // Said only of a month that has its own target in the book.
    if (placed.next !== '') row.reason += (row.reason === '' ? '' : ' ') + monthOption_(placed.next).label + ' already has a target of its own.';
  });

  const notes = [];
  if (shown) notes.push('An amount with no Currency is in ' + display + ', the currency Ledger shows now.');
  if (rows.some(function(row) { return row.status === IMPORT_ROW_UPDATE; })) notes.push('A row marked Update changes the target from its month on. Earlier months keep theirs.');
  return { rows: rows, notes: notes, write: function() { storeTargets_(sheet, targets); return { payeesAdded: 0 }; } };
}
