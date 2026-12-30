// =============================================================================
// LEDGER — Import: the rows of each kind of file (since 0.40). For each kind,
// a plan: what every row of the file is (OK, already there, or refused and
// why), worked out without writing; and `write`, which stores the rows that
// are OK. A row is checked by the function the form's save is checked by
// (validateAccount_, newPayeePlan_, validateRecurring_, validateTransaction_)
// and stored by the function that save stores with.
// A file names things as a person sees them: an account, a category, a payee
// and a person by name. A name that is not there, or that two things share,
// refuses the row; nothing is guessed and no account is ever made up.
// =============================================================================

function importRefused_(row, sentence) {
  row.status = IMPORT_ROW_REFUSED;
  row.reason = sentence;
  return row;
}

// The refusal for a row with nothing in a column every row needs, or null.
function importBlank_(input, cell, source) {
  const blank = input.columns.find(function(column) { return column.required === true && cell(source, column.key) === ''; });
  return blank === undefined ? null : 'This row has nothing in ' + blank.name + ', which every row needs.';
}

// The accounts a file can name: the open ones, by name.
function importAccountEntries_(accounts) {
  return accounts.filter(isActive_).map(function(row) { return { names: [textOf_(row.name)], row: row }; });
}

// The open account a cell names: { ok: true, account } or the refusal. A name
// only a closed account has says so.
function importAccountPick_(accounts, typed, column) {
  const picked = importPick_(importAccountEntries_(accounts), typed, column, 'open account', 'Accounts are imported first: no account is made from this file.');
  if (picked.ok === true) return { ok: true, account: picked.entry.row };
  const key = importNameKey_(typed);
  const closed = accounts.some(function(row) { return !isActive_(row) && importNameKey_(row.name) === key; });
  return closed ? { ok: false, message: 'The account ' + importQuoted_(typed) + ' (column ' + column + ') is closed, so nothing more can be recorded on it.' } : picked;
}

// Puts the project a cell names on `body`, and answers '' or why it cannot be:
// it has to be there and open. An empty cell puts nothing on it, so what the
// row belongs to is decided as it is for a form without the field.
function importProjectPick_(context, typed, body) {
  if (typed === '') return '';
  const projects = contextProjects_(context);
  const entries = projects.filter(isOpenProject_).map(function(row) { return { names: [textOf_(row.name)], row: row }; });
  const picked = importPick_(entries, typed, 'Project', 'open project', 'Projects are imported first: none is made from this file.');
  if (picked.ok === true) { body.project_id = String(picked.entry.row.id); return ''; }
  const closed = projects.some(function(row) { return !isOpenProject_(row) && importNameKey_(row.name) === importNameKey_(typed); });
  return closed ? 'The project ' + importQuoted_(typed) + ' (column Project) is closed. Reopen it on Projects first, or leave the cell empty.' : picked.message;
}

// The category a row names: { ok: true, category (its row) } or the refusal.
// `categories` are the ones in use; the type and the group, when the file
// gives them, must be the category's own.
function importCategoryPick_(categories, typed, group, type) {
  const key = importNameKey_(typed);
  const named = categories.filter(function(row) { return importNameKey_(row.subcategory_value) === key; });
  if (named.length === 0) return { ok: false, message: 'No category is named ' + importQuoted_(typed) + ' (column Category). Write it as the Categories screen shows it.' };
  const fits = named.filter(function(row) {
    return (group === '' || importNameKey_(row.category_value) === importNameKey_(group)) && (type === '' || importNameKey_(row.kind_value) === importNameKey_(type));
  });
  if (fits.length === 1) return { ok: true, category: fits[0] };
  if (fits.length === 0) {
    const is = named.map(function(row) { return textOf_(row.kind_value) + ' \u00b7 ' + textOf_(row.category_value); }).join(', or ');
    return { ok: false, message: textOf_(named[0].subcategory_value) + ' is ' + is + ', which is not what Type and Category group say. Correct them, or leave them empty.' };
  }
  return { ok: false, message: 'More than one category is named ' + importQuoted_(typed) + '. Say which in Category group.' };
}

// The two sides of a row whose category is `category`: { ok: true, from, to
// (each an account row or null) } or the refusal. A category with one account
// takes Account; one with two takes the account the money leaves and the one
// it goes to.
function importSides_(category, leaves, arrives, otherTyped) {
  const name = textOf_(category.subcategory_value);
  const two = textOf_(category.from_scope_key) !== '' && textOf_(category.to_scope_key) !== '';
  if (two && otherTyped === '') return { ok: false, message: name + ' moves money between two of your accounts. Name the other one in Other account.' };
  if (!two && otherTyped !== '') return { ok: false, message: name + ' has one account. Leave Other account empty.' };
  return { ok: true, from: textOf_(category.from_scope_key) === '' ? null : leaves, to: textOf_(category.to_scope_key) === '' ? null : arrives };
}

// ── Accounts ──────────────────────────────────────────────────────────────────

// What an account not yet written is known by while the rest of the file is
// read: a mortgage further down may be secured on it.
const IMPORT_NEW_ACCOUNT = 'import-row-';

// An account is the same account when an open one has its name.
function importAccountsPlan_(input) {
  const cell = importCellReader_(input);
  const dayOf = importDayReader_(input);
  const lists = importLists_();
  const context = accountContext_(readAccounts_());
  const existing = {};
  context.accounts.filter(isActive_).forEach(function(row) { existing[importNameKey_(row.name)] = true; });
  const inFile = {};
  const subtypes = lists.subtypes.map(function(row) { return { names: [textOf_(row.subtype_value)], row: row }; });
  const currencies = lists.currencies.map(function(row) { return { names: [textOf_(row.currency_code), textOf_(row.currency_value)], row: row }; });
  const rateTypes = RATE_TYPE_VALUES.map(function(value) { return { names: [value], value: value }; });

  const rows = input.rows.map(function(source, n) {
    const row = { n: n, line: source.line, status: IMPORT_ROW_OK, reason: '', checked: null };
    const blank = importBlank_(input, cell, source);
    if (blank !== null) return importRefused_(row, blank);
    const name = cell(source, 'name');
    const key = importNameKey_(name);
    if (key !== '' && existing[key] === true) { row.status = IMPORT_ROW_EXISTS; row.reason = 'An open account is already named ' + importQuoted_(name) + '.'; return row; }
    if (key !== '' && Object.prototype.hasOwnProperty.call(inFile, key)) return importRefused_(row, 'Row ' + inFile[key] + ' of this file has the same name. Each account has its own.');

    const body = { name: name, institution: cell(source, 'institution'), ownership_percent: cell(source, 'ownership'), subtype_key: '', currency_code: '', tracking_from: '', opening_balance: '' };
    if (cell(source, 'notes') !== '') body.notes = cell(source, 'notes');
    const project = importProjectPick_(context, cell(source, 'project'), body);
    if (project !== '') return importRefused_(row, project);

    if (cell(source, 'subtype') !== '') {
      const group = cell(source, 'group');
      const offered = group === '' ? subtypes : subtypes.filter(function(entry) { return importNameKey_(entry.row.type_value) === importNameKey_(group); });
      if (group !== '' && offered.length === 0) return importRefused_(row, 'No group of account types is named ' + importQuoted_(group) + ' (column Group). ' + importOneOf_(lists.groups));
      const picked = importPick_(offered, cell(source, 'subtype'), 'Type', 'account type', importOneOf_(offered.map(function(entry) { return entry.names[0]; })));
      if (picked.ok !== true) return importRefused_(row, picked.message);
      body.subtype_key = textOf_(picked.entry.row.subtype_key);
    }
    if (cell(source, 'currency') !== '') {
      const picked = importPick_(currencies, cell(source, 'currency'), 'Currency', 'currency', importOneOf_(currencies.map(function(entry) { return entry.names[0]; })));
      if (picked.ok !== true) return importRefused_(row, picked.message);
      body.currency_code = textOf_(picked.entry.row.currency_code);
    }
    const tracking = dayOf(source, 'tracking_from');
    if (tracking.ok !== true) return importRefused_(row, tracking.message);
    body.tracking_from = tracking.day;
    const opening = importAmount_(cell(source, 'opening_balance'));
    if (opening.ok !== true) return importRefused_(row, 'Opening balance: ' + importSentence_(opening));
    if (!opening.empty) body.opening_balance = amountText_(opening.value);

    // The terms: only the ones the row fills in.
    const terms = {};
    ['interest_rate', 'credit_limit', 'statement_day', 'original_principal', 'term_months'].forEach(function(term) { if (cell(source, term) !== '') terms[term] = cell(source, term); });
    if (cell(source, 'rate_type') !== '') {
      const picked = importPick_(rateTypes, cell(source, 'rate_type'), 'Rate type', 'rate type', importOneOf_(RATE_TYPE_VALUES));
      if (picked.ok !== true) return importRefused_(row, picked.message);
      terms.rate_type = picked.entry.value;
    }
    const ends = dayOf(source, 'end_on');
    if (ends.ok !== true) return importRefused_(row, ends.message);
    if (ends.day !== '') terms.end_on = ends.day;
    if (cell(source, 'linked') !== '') {
      const properties = context.accounts.filter(function(account) { return isActive_(account) && textOf_(account.subtype_key) === PROPERTY_SUBTYPE; });
      const picked = importPick_(importAccountEntries_(properties), cell(source, 'linked'), 'Secured on', 'open property account', 'It has to be there already, or in an earlier row of this file.');
      if (picked.ok !== true) return importRefused_(row, picked.message);
      terms.linked_account_id = String(picked.entry.row.id);
    }
    if (Object.keys(terms).length > 0) body.terms = terms;

    const checked = validateAccount_(body, null, context);
    if (checked.ok !== true) return importRefused_(row, importSentence_(checked));
    row.checked = checked;
    inFile[key] = source.line;
    // Later rows see it: its name is taken, and a mortgage may be secured on it.
    context.accounts.push(Object.assign({ id: IMPORT_NEW_ACCOUNT + n, is_active: true, deleted_at: '' }, checked.account));
    return row;
  });

  // Every row has passed the form's checks: the accounts in one write, then
  // their terms in one write, exactly as create_account stores each.
  const write = function(accepted) {
    const made = accepted.map(function(row) { return { n: row.n, rows: newAccountRows_(row.checked) }; });
    const idOf = {};
    made.forEach(function(entry) { idOf[IMPORT_NEW_ACCOUNT + entry.n] = entry.rows.account.id; });
    const terms = made.filter(function(entry) { return entry.rows.terms !== null; }).map(function(entry) {
      const linked = textOf_(entry.rows.terms.linked_account_id);
      if (Object.prototype.hasOwnProperty.call(idOf, linked)) entry.rows.terms.linked_account_id = idOf[linked];
      return entry.rows.terms;
    });
    appendObjects_(accountsSheet_(), made.map(function(entry) { return entry.rows.account; }));
    if (terms.length > 0) appendObjects_(termsSheet_(), terms);
    return { payeesAdded: 0 };
  };
  return { rows: rows, notes: [], write: write };
}

// ── Payees ────────────────────────────────────────────────────────────────────

// A payee is the same payee when one in use has its name, compared as the
// Payees screen compares names (normalise_).
function importPayeesPlan_(input) {
  const cell = importCellReader_(input);
  const sheet = payeesSheet_();
  const every = sheetToObjects(sheet);
  const accounts = readAccounts_();
  const beneficiaries = readLookup_('beneficiaries');
  const context = { payees: liveRows_(every), accounts: accounts, beneficiaries: beneficiaries, everyPayee: every };
  const types = payeeTypes_().map(function(entry) { return { names: [entry.label, entry.value], value: entry.value }; });
  const channels = payeeChannels_().map(function(entry) { return { names: [entry.label, entry.value], value: entry.value }; });
  const people = beneficiaries.filter(isActive_).map(function(entry) { return { names: [textOf_(entry.beneficiary_value)], value: textOf_(entry.beneficiary_key) }; });
  const debts = accounts.filter(function(account) { return isActive_(account) && accountTypeKey_(account) === LIABILITY_TYPE; });
  const inFile = {};
  let revived = 0;

  const rows = input.rows.map(function(source, n) {
    const row = { n: n, line: source.line, status: IMPORT_ROW_OK, reason: '', plan: null };
    const blank = importBlank_(input, cell, source);
    if (blank !== null) return importRefused_(row, blank);
    const body = { name: cell(source, 'name') };
    const key = normalise_(body.name);
    if (key !== '' && Object.prototype.hasOwnProperty.call(inFile, key)) return importRefused_(row, 'Row ' + inFile[key] + ' of this file is the same payee. Each payee is listed once.');
    for (const pick of [['type', 'payee_type_key', types, 'Type', 'payee type'], ['channel', 'channel', channels, 'Channel', 'channel'], ['beneficiary', 'beneficiary_key', people, 'Paid directly to', 'person in use']]) {
      if (cell(source, pick[0]) === '') continue;
      const picked = importPick_(pick[2], cell(source, pick[0]), pick[3], pick[4], importOneOf_(pick[2].map(function(entry) { return entry.names[0]; })));
      if (picked.ok !== true) return importRefused_(row, picked.message);
      body[pick[1]] = picked.entry.value;
    }
    ['area', 'city', 'country', 'notes'].forEach(function(field) { if (cell(source, field) !== '') body[field] = cell(source, field); });
    if (cell(source, 'debt') !== '') {
      const picked = importPick_(importAccountEntries_(debts), cell(source, 'debt'), 'Debt account', 'open debt', 'Accounts are imported first.');
      if (picked.ok !== true) return importRefused_(row, picked.message);
      body.linked_account_id = String(picked.entry.row.id);
    }

    const project = importProjectPick_(context, cell(source, 'project'), body);
    if (project !== '') return importRefused_(row, project);

    const plan = newPayeePlan_(body, context);
    if (plan.ok !== true) {
      if (plan.error !== 'payee_name_taken' && plan.error !== 'payee_name_merged') return importRefused_(row, importSentence_(plan));
      row.status = IMPORT_ROW_EXISTS;
      row.reason = plan.error === 'payee_name_merged' ? importSentence_(plan) : plan.data.payee.name + ' is already a payee.';
      return row;
    }
    row.plan = plan;
    inFile[key] = source.line;
    if (plan.revive !== null) { revived++; row.reason = textOf_(plan.revive.name) + ' was retired. It comes back as it was.'; }
    return row;
  });

  // New payees in one write; a retired one comes back as create_payee brings it back.
  const write = function(accepted) {
    accepted.filter(function(row) { return row.plan.revive !== null; }).forEach(function(row) { saveNewPayee_(sheet, row.plan); });
    appendObjects_(sheet, accepted.filter(function(row) { return row.plan.revive === null; }).map(function(row) { return newPayeeRow_(row.plan); }));
    return { payeesAdded: 0 };
  };
  return { rows: rows, notes: revived === 0 ? [] : [countText_(revived, 'retired payee comes', 'retired payees come') + ' back into the payee list.'], write: write };
}

// ── Payees named by a row ─────────────────────────────────────────────────────

// The payees the rows that are OK will add, said in one sentence, or ''.
// `named` is { key: { checked } }: the first OK row to name each payee.
function importNewPayeesNote_(named) {
  const names = Object.keys(named).filter(function(key) { return named[key].checked.payee.create !== null; }).map(function(key) { return named[key].checked.payee.create.name; });
  if (names.length === 0) return '';
  const shown = names.slice(0, IMPORT_NAMES_SHOWN);
  const more = names.length - shown.length;
  return countText_(names.length, 'new payee is', 'new payees are') + ' added with this import: ' + importList_(more > 0 ? shown.concat([more + ' more']) : shown) + '.';
}

// ── Recurring transactions ────────────────────────────────────────────────────

// A recurring transaction is the same one when one that is set up (ended ones
// included) has its name, its category and its accounts. The amount and the
// schedule are not part of that: a file never changes what is there.
function importRecurringPlan_(input) {
  const cell = importCellReader_(input);
  const dayOf = importDayReader_(input);
  const everyPayee = sheetToObjects(payeesSheet_());
  const accounts = readAccounts_();
  const context = { categories: categoryIndex_(), scopes: scopeMembers_(), accounts: accounts, payees: liveRows_(everyPayee), everyPayee: everyPayee, currentPayeeId: '' };
  const categories = bySortOrder_(readLookup_('categories').filter(isActive_));
  const payeeKinds = payeeFields_();
  const frequencies = recurringFrequencies_().map(function(entry) { return { names: [entry.label, entry.value], value: entry.value }; });
  const weekdays = WEEKDAY_NAMES.map(function(name, i) { return { names: [name, name.slice(0, 3), String(i + 1)], value: String(i + 1) }; });
  const months = MONTH_NAMES.map(function(name, i) { return { names: [name, name.slice(0, 3), String(i + 1)], value: String(i + 1) }; });
  const identity = function(recurring) { return [importNameKey_(recurring.name), textOf_(recurring.subcategory_key), textOf_(recurring.from_account_id), textOf_(recurring.to_account_id)].join('|'); };
  const existing = {};
  readRecurring_().forEach(function(row) { existing[identity(row)] = true; });
  const inFile = {}, named = {};

  const rows = input.rows.map(function(source, n) {
    const row = { n: n, line: source.line, status: IMPORT_ROW_OK, reason: '', checked: null, payeeKey: '', notes: cell(source, 'notes') };
    const blank = importBlank_(input, cell, source);
    if (blank !== null) return importRefused_(row, blank);
    const body = { name: cell(source, 'name'), subcategory_key: '', amount: '', frequency: '', day_of_month: cell(source, 'day_of_month'), day_of_week: '', month_of_year: '', start_on: '', end_on: '', notes: row.notes };

    let category = null;
    if (cell(source, 'category') !== '') {
      const picked = importCategoryPick_(categories, cell(source, 'category'), cell(source, 'group'), cell(source, 'type'));
      if (picked.ok !== true) return importRefused_(row, picked.message);
      category = picked.category;
      body.subcategory_key = textOf_(category.subcategory_key);
    }
    if (category !== null && cell(source, 'account') !== '') {
      const account = importAccountPick_(accounts, cell(source, 'account'), 'Account');
      if (account.ok !== true) return importRefused_(row, account.message);
      let other = null;
      if (cell(source, 'other') !== '') {
        const picked = importAccountPick_(accounts, cell(source, 'other'), 'Other account');
        if (picked.ok !== true) return importRefused_(row, picked.message);
        other = picked.account;
      }
      // One account: it is the category's. Two: the money leaves Account.
      const two = textOf_(category.from_scope_key) !== '' && textOf_(category.to_scope_key) !== '';
      const sides = importSides_(category, account.account, two ? other : account.account, cell(source, 'other'));
      if (sides.ok !== true) return importRefused_(row, sides.message);
      if (sides.from !== null) body.from_account_id = String(sides.from.id);
      if (sides.to !== null) body.to_account_id = String(sides.to.id);
    }
    const amount = importAmount_(cell(source, 'amount'));
    if (amount.ok !== true) return importRefused_(row, 'Amount: ' + importSentence_(amount));
    if (!amount.empty) body.amount = amountText_(amount.value);
    for (const pick of [['frequency', 'frequency', frequencies, 'Frequency', 'frequency'], ['weekday', 'day_of_week', weekdays, 'Weekday', 'weekday'], ['month', 'month_of_year', months, 'Month', 'month']]) {
      if (cell(source, pick[0]) === '') continue;
      const picked = importPick_(pick[2], cell(source, pick[0]), pick[3], pick[4], importOneOf_(pick[2].map(function(entry) { return entry.names[0]; })));
      if (picked.ok !== true) return importRefused_(row, picked.message);
      body[pick[1]] = picked.entry.value;
    }
    for (const date of [['start', 'start_on'], ['end', 'end_on']]) {
      const read = dayOf(source, date[0]);
      if (read.ok !== true) return importRefused_(row, read.message);
      body[date[1]] = read.day;
    }
    if (cell(source, 'payee') !== '') body.payee_name = cell(source, 'payee');

    const project = importProjectPick_(context, cell(source, 'project'), body);
    if (project !== '') return importRefused_(row, project);

    const checked = validateRecurring_(body, context);
    if (checked.ok !== true) return importRefused_(row, importSentence_(checked));
    const key = identity(checked.recurring);
    if (existing[key] === true) { row.status = IMPORT_ROW_EXISTS; row.reason = 'A recurring transaction with this name, category and accounts is already set up.'; return row; }
    if (Object.prototype.hasOwnProperty.call(inFile, key)) return importRefused_(row, 'Row ' + inFile[key] + ' of this file has the same name, category and accounts. Give each its own name.');
    inFile[key] = source.line;
    row.checked = checked;
    // The first row to name a payee decides what that name is: the payee in
    // use, the one to bring back or the one to add. Later rows use the same.
    row.payeeKey = Object.prototype.hasOwnProperty.call(payeeKinds, textOf_(category.kind_key)) ? normalise_(body.payee_name) : '';
    if (row.payeeKey !== '' && !Object.prototype.hasOwnProperty.call(named, row.payeeKey)) named[row.payeeKey] = { checked: checked, saved: null };
    return row;
  });

  // Payees first, as create_recurring adds one typed for the first time; then
  // every recurring transaction in one write.
  const write = function(accepted) {
    let payeesAdded = 0;
    const made = accepted.map(function(row) {
      if (row.payeeKey !== '') {
        const shared = named[row.payeeKey];
        if (shared.saved === null) {
          shared.saved = savePayeeFor_({ payee: shared.checked.payee, transaction: shared.checked.recurring });
          if (shared.saved !== null && shared.saved.created) payeesAdded++;
        }
        if (shared.saved !== null) row.checked.recurring.payee_id = shared.saved.id;
      }
      return newRecurringRow_(row.checked, row.notes, '');
    });
    appendObjects_(recurringSheet_(), made);
    return { payeesAdded: payeesAdded };
  };
  const note = importNewPayeesNote_(named);
  return { rows: rows, notes: note === '' ? [] : [note], write: write };
}
