// =============================================================================
// LEDGER — Import: a file of projects and a file of beneficiaries (0.61). What
// each row is, and the write, as the other kinds of file have in
// import-table-rows.gs: a row is checked by the function the form's save is
// checked by (validateProject_, validateBeneficiary_).
// =============================================================================

// ── Projects ──────────────────────────────────────────────────────────────────

// A project is the same one when one that is there, open or closed, has its
// name. A file never changes what is there.
function importProjectsPlan_(input) {
  const cell = importCellReader_(input);
  const dayOf = importDayReader_(input);
  const lists = importLists_();
  const context = { projects: readProjects_().slice(), currencies: activeCurrencies_() };
  const types = projectTypes_().map(function(type) { return { names: [type.label], value: type.value }; });
  const currencies = lists.currencies.map(function(row) { return { names: [textOf_(row.currency_code), textOf_(row.currency_value)], value: textOf_(row.currency_code) }; });
  const existing = {}, inFile = {};
  context.projects.forEach(function(row) { existing[normalise_(row.name)] = row; });

  const rows = input.rows.map(function(source, n) {
    const row = { n: n, line: source.line, status: IMPORT_ROW_OK, reason: '', checked: null };
    const blank = importBlank_(input, cell, source);
    if (blank !== null) return importRefused_(row, blank);
    const name = cell(source, 'name'), key = normalise_(name);
    if (key !== '' && Object.prototype.hasOwnProperty.call(existing, key)) {
      row.status = IMPORT_ROW_EXISTS;
      row.reason = textOf_(existing[key].name) + ' is already a project' + (isOpenProject_(existing[key]) ? '.' : ', and is closed.');
      return row;
    }
    if (key !== '' && Object.prototype.hasOwnProperty.call(inFile, key)) return importRefused_(row, 'Row ' + inFile[key] + ' of this file has the same name. Each project has its own.');
    const body = { name: name, notes: cell(source, 'notes') };
    for (const pick of [['type', 'type_key', types, 'Type', 'type of project'], ['currency', 'currency_code', currencies, 'Currency', 'currency']]) {
      if (cell(source, pick[0]) === '') continue;
      const picked = importPick_(pick[2], cell(source, pick[0]), pick[3], pick[4], importOneOf_(pick[2].map(function(entry) { return entry.names[0]; })));
      if (picked.ok !== true) return importRefused_(row, picked.message);
      body[pick[1]] = picked.entry.value;
    }
    for (const date of [['starts', 'starts_on'], ['ends', 'ends_on']]) {
      const read = dayOf(source, date[0]);
      if (read.ok !== true) return importRefused_(row, read.message);
      body[date[1]] = read.day;
    }
    const budget = importAmount_(cell(source, 'budget'));
    if (budget.ok !== true) return importRefused_(row, 'Budget: ' + importSentence_(budget));
    if (!budget.empty) body.budget_amount = amountText_(budget.value);
    const checked = validateProject_(body, null, context);
    if (checked.ok !== true) return importRefused_(row, importSentence_(checked));
    row.checked = checked;
    inFile[key] = source.line;
    return row;
  });

  const write = function(accepted) {
    appendObjects_(projectsSheet_(), accepted.map(function(row) { return newProjectRow_(row.checked, ''); }));
    forgetProjects_();
    return { payeesAdded: 0 };
  };
  return { rows: rows, notes: [], write: write };
}

// ── Beneficiaries ─────────────────────────────────────────────────────────────

const IMPORT_PEOPLE_UPDATE_NOTE = 'A row marked Update is someone already there: only what the file fills in is changed, and an empty cell changes nothing.';

// A person is the same one when their name, or the key made from it, is there
// already. They are brought up to date with the cells the row fills in, so the
// people the app starts with can be completed from a file; an empty cell never
// empties anything. A retired person stays retired.
function importBeneficiariesPlan_(input) {
  const cell = importCellReader_(input);
  const sheet = lookupSheet_('beneficiaries');
  const every = sheetToObjects(sheet);
  const live = liveRows_(every);
  const context = { beneficiaries: live, year: Number(todayText_().slice(0, 4)) };
  const relationships = RELATIONSHIP_VALUES.map(function(key) { return { names: [relationshipLabel_(key), key], value: key }; });
  const yesNo = [{ names: ['Yes', 'Y', 'true'], value: true }, { names: ['No', 'N', 'false'], value: false }];
  const labels = { relationship_key: 'Relationship', is_dependent: 'Dependent', is_household: 'Lives with me', birth_year: 'Birth year', notes: 'Notes' };
  const shown = function(field, value) {
    if (textOf_(value) === '') return 'not set';
    if (field === 'relationship_key') return relationshipLabel_(textOf_(value));
    return field === 'is_dependent' || field === 'is_household' ? (cleanYesNo_(value) === true ? 'Yes' : 'No') : textOf_(value);
  };
  const same = function(field, was, now) {
    return field === 'is_dependent' || field === 'is_household' ? cleanYesNo_(was) === now : textOf_(was) === textOf_(now);
  };
  const inFile = {};

  const rows = input.rows.map(function(source, n) {
    const row = { n: n, line: source.line, status: IMPORT_ROW_OK, reason: '', held: null, changes: null, name: cell(source, 'name'), key: '' };
    const blank = importBlank_(input, cell, source);
    if (blank !== null) return importRefused_(row, blank);
    row.key = beneficiaryKeyOf_(row.name);
    if (row.key === '') return importRefused_(row, errorMessage_('beneficiary_name_required'));
    const long = textTooLong_(row.name, TEXT_LIMITS.name, 'The name');
    if (long !== null) return importRefused_(row, long.message);
    if (Object.prototype.hasOwnProperty.call(inFile, row.key)) return importRefused_(row, 'Row ' + inFile[row.key] + ' of this file is the same person. Each is listed once.');
    inFile[row.key] = source.line;

    const fields = {};
    if (cell(source, 'relationship') !== '') {
      const picked = importPick_(relationships, cell(source, 'relationship'), 'Relationship', 'relationship', importOneOf_(relationships.map(function(entry) { return entry.names[0]; })));
      if (picked.ok !== true) return importRefused_(row, picked.message);
      fields.relationship_key = picked.entry.value;
    }
    for (const pick of [['dependent', 'is_dependent', 'Dependent'], ['household', 'is_household', 'Lives with me']]) {
      if (cell(source, pick[0]) === '') continue;
      const picked = importPick_(yesNo, cell(source, pick[0]), pick[2], 'answer', 'Write Yes or No.');
      if (picked.ok !== true) return importRefused_(row, picked.message);
      fields[pick[1]] = picked.entry.value;
    }
    if (cell(source, 'birth_year') !== '') fields.birth_year = cell(source, 'birth_year');
    if (cell(source, 'notes') !== '') fields.notes = cell(source, 'notes');

    const held = live.find(function(entry) { return textOf_(entry.beneficiary_key) === row.key || textOf_(entry.beneficiary_value).toLowerCase() === row.name.toLowerCase(); });
    const checked = validateBeneficiary_(fields, held === undefined ? { beneficiary_key: row.key, relationship_key: '', is_active: true } : held, context);
    if (checked.ok !== true) return importRefused_(row, importSentence_(checked));
    row.changes = checked.changes;
    if (held === undefined) return row;
    const changed = Object.keys(checked.changes).filter(function(field) { return !same(field, held[field], checked.changes[field]); });
    if (changed.length === 0) {
      row.status = IMPORT_ROW_EXISTS;
      row.reason = textOf_(held.beneficiary_value) + ' is already there, as the file says.';
      return row;
    }
    row.status = IMPORT_ROW_UPDATE;
    row.held = held;
    row.reason = changed.map(function(field) { return labels[field] + ': ' + shown(field, held[field]) + ' \u2192 ' + shown(field, checked.changes[field]) + '.'; }).join(' ');
    return row;
  });

  const write = function(accepted) {
    accepted.filter(function(row) { return row.status === IMPORT_ROW_UPDATE; }).forEach(function(row) {
      writeObject_(sheet, stampUpdate_(Object.assign(row.held, row.changes)));
    });
    // A new person, as create_beneficiary stores one: someone removed before comes back as the same row.
    let last = 0;
    every.forEach(function(row) { if (Number(row.sort_order) > last) last = Number(row.sort_order); });
    const made = [];
    accepted.filter(function(row) { return row.status === IMPORT_ROW_OK; }).forEach(function(row) {
      const attributes = Object.assign({ relationship_key: '', is_dependent: '', is_household: '', birth_year: '' }, row.changes, { beneficiary_value: row.name, is_active: true });
      const removed = every.find(function(entry) { return textOf_(entry.beneficiary_key) === row.key; });
      if (removed !== undefined) {
        stampUpdate_(Object.assign(removed, attributes));
        removed.deleted_at = '';
        writeObject_(sheet, removed);
        return;
      }
      last += 10;
      made.push(stampCreate_(Object.assign({ beneficiary_key: row.key, sort_order: last, notes: '' }, attributes)));
    });
    if (made.length > 0) appendObjects_(sheet, made);
    return { payeesAdded: 0 };
  };
  return { rows: rows, notes: rows.some(function(row) { return row.status === IMPORT_ROW_UPDATE; }) ? [IMPORT_PEOPLE_UPDATE_NOTE] : [], write: write };
}
