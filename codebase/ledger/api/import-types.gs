// =============================================================================
// LEDGER — Import: what can be imported (since 0.40). One screen, eight
// kinds of file: projects and beneficiaries (0.61), accounts, payees, recurring
// transactions, transactions of several accounts, a budget (0.60), and a bank's
// statement into one account (import-core.gs, as before). For each but the last: its columns, what goes in each, an
// example, and the template the screen offers to download. Every word the
// screen shows for them is here. Nothing here reads a file or writes.
// =============================================================================

// The statement of one account: the kind the screen opens on when nothing
// else was asked for, and the only one that is not a file of named columns.
const IMPORT_TYPE_STATEMENT = 'statement';

// What a row of a previewed file is.
const IMPORT_ROW_OK      = 'ok';
const IMPORT_ROW_UPDATE  = 'update';
const IMPORT_ROW_EXISTS  = 'exists';
const IMPORT_ROW_REFUSED = 'refused';

// A cell is shown in the preview up to this many characters.
const IMPORT_PREVIEW_CELL = 60;
// A value named in a refusal is cut to this many.
const IMPORT_QUOTED_MAX = 40;
// A note names at most this many new payees.
const IMPORT_NAMES_SHOWN = 8;

const IMPORT_TEMPLATE_MIME = 'text/csv;charset=utf-8';

// The kinds of file, in the order they are loaded into an empty book.
//   label    — in the list on the Import screen
//   title    — the screen's heading while that kind is chosen
//   entry    — the button that opens the screen on that kind, on the screen
//              `back_section` names (Accounts, Payees, Recurring)
//   one/many — what a row of it is
function importTypeDefs_() {
  return [
    { key: 'projects', label: '1. Projects', title: 'Import projects', entry: 'Import projects', one: 'project', many: 'projects',
      back_section: 'projects', back_label: 'Back to Projects',
      intro: 'Bring your projects (homes, trips, pieces of work) in from a CSV file: one row each. The other files can then name them. Nothing is saved until you have seen every row and pressed Import.' },
    { key: 'beneficiaries', label: '2. Beneficiaries', title: 'Import beneficiaries', entry: 'Import beneficiaries', one: 'beneficiary', many: 'beneficiaries',
      back_section: 'beneficiaries', back_label: 'Back to Beneficiaries',
      intro: 'Bring the people your spending is for in from a CSV file: one row each. Someone already there is brought up to date with what the file says. Nothing is saved until you have seen every row and pressed Import.' },
    { key: 'accounts', label: '3. Accounts, with opening balances', title: 'Import accounts', entry: 'Import accounts', one: 'account', many: 'accounts',
      back_section: 'accounts', back_label: 'Back to Accounts',
      intro: 'Bring your accounts in from a CSV file: one row per account, with what it held on the day you start from. Nothing is saved until you have seen every row and pressed Import.' },
    { key: 'payees', label: '4. Payees', title: 'Import payees', entry: 'Import payees', one: 'payee', many: 'payees',
      back_section: 'payees', back_label: 'Back to Payees',
      intro: 'Bring a list of payees in from a CSV file: one row per payee. Only the name is needed. Nothing is saved until you have seen every row and pressed Import.' },
    { key: 'recurring', label: '5. Recurring transactions', title: 'Import recurring', entry: 'Import recurring', one: 'recurring transaction', many: 'recurring transactions',
      back_section: 'recurring', back_label: 'Back to Recurring',
      intro: 'Bring what comes round (pay, rent, bills, repayments) in from a CSV file: one row each. Its accounts must be there already. Nothing is saved until you have seen every row and pressed Import.' },
    { key: 'transactions', label: '6. Transactions, several accounts in one file', title: 'Import transactions', entry: 'Import transactions', one: 'transaction', many: 'transactions',
      back_section: 'transactions', back_label: 'Back to Transactions',
      intro: 'Bring transactions of any of your accounts in from one CSV file: each row names its account and its category. A transfer is one row. Nothing is saved until you have seen every row and pressed Import.' },
    { key: 'budget', label: '7. Budget, a target for each category', title: 'Import budget', entry: 'Import budget', one: 'budget target', many: 'budget targets',
      back_section: 'budget', back_label: 'Back to Budget',
      intro: 'Bring your monthly targets in from a CSV file: one row for each spending category and the month its target starts. A target carries on until a later month has its own. Nothing is saved until you have seen every row and pressed Import.' },
    { key: IMPORT_TYPE_STATEMENT, label: 'Bank statement, into one account', title: IMPORT_TITLE, entry: IMPORT_TITLE, one: 'transaction', many: 'transactions',
      back_section: 'transactions', back_label: 'Back to Transactions', intro: importWords_().intro },
  ];
}

function importTypeDef_(key) {
  const wanted = textOf_(key);
  return importTypeDefs_().find(function(type) { return type.key === wanted; });
}

// The button a screen offers that opens Import on one kind of file:
// { label, icon, section }. The kind travels in `section`, after a colon; the
// app opens the screen before the colon and hands it what follows.
function importEntry_(key) {
  const type = importTypeDef_(key);
  return { label: type.entry, icon: 'upload', section: 'import:' + type.key };
}

// Every word of the screen that the statement's own words (importWords_) do
// not already hold.
function importTableWords_() {
  return {
    type_label:    'What to import',
    order_text:    'Loading your data for the first time? Import in this order: projects, beneficiaries, accounts, payees, recurring transactions, then transactions. A budget can come at any time. A row that names a project or an account that is not there yet is refused, and none is made for it.',
    columns_title: 'Columns of the file',
    columns_hint:  'The first row of the file holds the column names, in any order; other columns are ignored. Accounts, projects, categories, payees and people are named as the app shows them: capitals and spaces do not matter, the spelling does.',
    column_headings: { name: 'Column', needed: 'Needed', help: 'What goes in it', example: 'Example' },
    needed:        'Needed',
    optional:      'Optional',
    template_label: 'Download template',
    file_label:    'File (.csv)',
    file_hint:     'Up to ' + importSizeText_() + ' and ' + IMPORT_MAX_ROWS + ' rows in one file. Importing the same file twice is safe: what is already there is left out.',
    preview_label: 'Preview',
    reset_label:   'Choose another file',
    commit_hint:   'The rows marked OK are saved together. Rows that are already there and rows that are refused are left out; correct those in the file and import it again.',
    row_label:     'Row',
    status_label:  'Status',
    reason_label:  'Why',
    all_label:     'All',
    none_text:     'No row of this kind.',
    update_note:   'A row marked Update changes the transaction that has its Ref to what the file says, also where it was changed in the app. Check what each one changes before you import.',
    status:        { ok: 'OK', update: 'Update', exists: 'Already there', refused: 'Refused' },
    settings: {
      title: 'Import from CSV',
      hint:  'Load projects, beneficiaries, accounts, payees, recurring transactions, transactions and a budget from CSV files. Each kind has a template to download, and nothing is saved until you have seen every row.',
      label: 'Import from CSV',
    },
  };
}

// The Import card of Settings: what it says and the button that opens the
// screen, on the first kind of file.
function importSettingsCard_() {
  const words = importTableWords_().settings;
  return { title: words.title, hint: words.hint, action: { label: words.label, icon: 'upload', section: 'import:' + importTypeDefs_()[0].key } };
}

// ── The columns ───────────────────────────────────────────────────────────────

// The lists a column's help is written from, read once.
function importLists_() {
  const subtypes = bySortOrder_(readLookup_('account_types').filter(isActive_));
  const groups = [];
  subtypes.forEach(function(row) { if (groups.indexOf(textOf_(row.type_value)) === -1) groups.push(textOf_(row.type_value)); });
  return {
    subtypes: subtypes,
    groups: groups,
    currencies: activeCurrencies_().filter(function(row) { return textOf_(row.currency_code) !== GOLD_CODE; }),
    beneficiaries: bySortOrder_(readLookup_('beneficiaries').filter(isActive_)),
    kinds: ADD_FORM_KINDS.map(function(kind) { return kind.charAt(0).toUpperCase() + kind.slice(1); }),
  };
}

function importOneOf_(values) {
  return 'One of: ' + values.join(', ') + '.';
}

// The columns of one kind of file, in template order. Each is
//   key      — what the row readers call it
//   name     — the column's name in the file
//   aliases  — other names it is known by, compared as names are
//   required — the file must have the column, and every row a value in it
//   needed   — said in place of Needed / Optional when it is neither
//   help     — what goes in it
//   examples — the template's rows
//   num      — an amount: shown right-aligned
//   template — false leaves it out of the template (an alternative to another)
function importColumns_(typeKey, lists) {
  const day = 'A day: 2026-10-01 or 01/10/2026.';
  const dayText = '2026-10-01';
  const termLabel = {};
  termFieldDefs_().forEach(function(field) { termLabel[field.key] = field.label; });
  const names = function(rows, column) { return rows.map(function(row) { return textOf_(row[column]); }); };
  const project = { key: 'project', name: 'Project', help: 'The project everything on it is for: the name of an open one, already there. Empty means none.', examples: ['', ''] };
  const notes = { key: 'notes', name: 'Notes', help: 'Anything worth remembering.', examples: ['', ''] };

  if (typeKey === 'projects') {
    return [
      { key: 'name', name: 'Name', required: true, help: 'What it is called. No two projects share a name, closed ones included.', examples: ['Harbour Flat', 'Lakes trip 2027'] },
      { key: 'type', name: 'Type', required: true, help: importOneOf_(projectTypes_().map(function(type) { return type.label; })), examples: ['Property', 'Trip'] },
      { key: 'starts', name: 'Starts on', aliases: ['start on', 'start'], help: 'Optional. ' + day, examples: ['', '2027-05-01'] },
      { key: 'ends', name: 'Ends on', aliases: ['end on', 'end'], help: 'Optional, not before it starts. ' + day, examples: ['', '2027-05-08'] },
      { key: 'budget', name: 'Budget', num: true, help: 'Optional: what it may cost in all, greater than zero.', examples: ['', '900.00'] },
      { key: 'currency', name: 'Currency', aliases: ['budget currency'], help: 'The currency of the budget. Empty means the currency Ledger shows. ' + importOneOf_(names(lists.currencies, 'currency_code')), examples: ['', 'GBP'] },
      notes,
    ];
  }

  if (typeKey === 'beneficiaries') {
    const yesNo = 'Yes or No. Empty leaves it as it is.';
    return [
      { key: 'name', name: 'Name', required: true, help: 'The person, as you want them shown. A name that is already there is brought up to date.', examples: ['Asha', 'Ben'] },
      { key: 'relationship', name: 'Relationship', help: importOneOf_(RELATIONSHIP_VALUES.filter(function(key) { return key !== SELF_RELATIONSHIP; }).map(relationshipLabel_)) + ' Empty leaves it as it is.', examples: ['Partner', 'Child'] },
      { key: 'dependent', name: 'Dependent', help: 'You support them financially. ' + yesNo, examples: ['No', 'Yes'] },
      { key: 'household', name: 'Lives with me', aliases: ['household', 'lives with you'], help: yesNo, examples: ['Yes', 'Yes'] },
      { key: 'birth_year', name: 'Birth year', num: true, help: 'Four digits. Empty leaves it as it is.', examples: ['', '2015'] },
      notes,
    ];
  }

  if (typeKey === 'accounts') {
    return [
      { key: 'name', name: 'Name', required: true, help: 'What the account is called. No two open accounts share a name.', examples: ['Everyday Current', 'Sample Card'] },
      { key: 'institution', name: 'Institution', help: 'Who holds it, or who you owe.', examples: ['Example Bank', 'Example Cards'] },
      { key: 'subtype', name: 'Type', aliases: ['subtype'], required: true, help: importOneOf_(names(lists.subtypes, 'subtype_value')), examples: ['Current', 'Credit Card'] },
      { key: 'group', name: 'Group', help: 'Only when two types share a name. ' + importOneOf_(lists.groups), examples: ['', ''] },
      { key: 'currency', name: 'Currency', required: true, help: importOneOf_(names(lists.currencies, 'currency_code')), examples: ['GBP', 'GBP'] },
      { key: 'tracking_from', name: 'Tracking from', aliases: ['opening balance date', 'opening date'], required: true,
        help: 'The day the opening balance was true, not in the future. ' + day + ' Nothing earlier can be recorded on the account.', examples: [dayText, dayText] },
      { key: 'opening_balance', name: 'Opening balance', required: true, num: true,
        help: 'What it held that day, in its own currency. A debt is zero or negative (-420.50); any other account is zero or more.', examples: ['1850.00', '-420.50'] },
      { key: 'ownership', name: 'Your share (%)', aliases: ['your share', 'share'], num: true, help: 'Above 0, up to 100. Empty means 100.', examples: ['100', '100'] },
      { key: 'interest_rate', name: termLabel.interest_rate, aliases: ['interest rate'], num: true, help: 'A number, zero or more: 24.9.', examples: ['', '24.9'] },
      { key: 'rate_type', name: termLabel.rate_type, help: importOneOf_(RATE_TYPE_VALUES.map(function(value) { return value.charAt(0).toUpperCase() + value.slice(1); })), examples: ['', ''] },
      { key: 'credit_limit', name: termLabel.credit_limit, num: true, help: 'A card\u2019s limit, zero or more.', examples: ['', '3000'] },
      { key: 'statement_day', name: 'Statement day', aliases: [termLabel.statement_day], num: true, help: 'The day of the month a card\u2019s statement closes: 1 to 31.', examples: ['', '12'] },
      { key: 'original_principal', name: termLabel.original_principal, num: true, help: 'What a loan started at, zero or more.', examples: ['', ''] },
      { key: 'term_months', name: termLabel.term_months, aliases: ['term'], num: true, help: 'A whole number of months.', examples: ['', ''] },
      { key: 'end_on', name: termLabel.end_on, help: 'The day a loan or a deposit ends. ' + day, examples: ['', ''] },
      { key: 'linked', name: termLabel.linked_account_id, help: 'For a mortgage: the name of the property account it is secured on, already there or in an earlier row of this file.', examples: ['', ''] },
      project,
      notes,
    ];
  }

  if (typeKey === 'payees') {
    return [
      { key: 'name', name: 'Name', required: true, help: 'Who you pay, or who pays you. Capitals, spaces, punctuation and accents do not make a different payee.', examples: ['Corner Grocer', 'Example Works'] },
      { key: 'type', name: 'Type', help: importOneOf_(payeeTypes_().map(function(type) { return type.label; })), examples: ['Merchant', 'Employer'] },
      { key: 'channel', name: 'Channel', help: importOneOf_(payeeChannels_().map(function(channel) { return channel.label; })), examples: ['In person', ''] },
      { key: 'area', name: 'Area', help: 'The part of town, when it has one place.', examples: ['Northfield', ''] },
      { key: 'city', name: 'City', help: 'The town or city.', examples: ['Exampleton', ''] },
      { key: 'country', name: 'Country', help: 'The country.', examples: ['United Kingdom', ''] },
      { key: 'beneficiary', name: 'Paid directly to', aliases: ['person', 'beneficiary'],
        help: 'Set when this payee is one of the people you spend on. ' + importOneOf_(names(lists.beneficiaries, 'beneficiary_value')), examples: ['', ''] },
      { key: 'debt', name: 'Debt account', aliases: ['interest and fees belong to'], help: 'For a lender: the name of the open debt its interest and fees belong to.', examples: ['', ''] },
      project,
      notes,
    ];
  }

  if (typeKey === 'budget') {
    return [
      { key: 'month', name: 'Month', aliases: ['from', 'starts in'], required: true, help: 'The month the target starts, as 2027-01. It carries on until a later month has its own, so list only the months an amount changes.', examples: ['2027-01', '2027-01'] },
      { key: 'group', name: 'Category group', help: 'Only needed when two categories share a name: the group as the Categories screen shows it.', examples: ['Food', 'Housing'] },
      { key: 'category', name: 'Category', aliases: ['subcategory'], required: true, help: 'A spending category as the Categories screen shows it: Groceries, Rent.', examples: ['Groceries', 'Rent'] },
      { key: 'amount', name: 'Amount', aliases: ['target'], required: true, num: true, help: 'The target for a month, zero or more. No minus sign.', examples: ['250.00', '950.00'] },
      { key: 'currency', name: 'Currency', template: false, help: 'Empty means the currency Ledger shows. ' + importOneOf_(names(lists.currencies, 'currency_code')), examples: ['', ''] },
      { key: 'notes', name: 'Notes', help: 'Why the target is what it is. An empty cell leaves the notes that are there.', examples: ['', 'Goes up in April'] },
    ];
  }

  const category = [
    { key: 'type', name: 'Type', help: 'Optional check: the row is refused when the category is of another type. ' + importOneOf_(lists.kinds), examples: ['Spending', 'Transfer'] },
    { key: 'group', name: 'Category group', help: 'Only needed when two categories share a name: the group as the Categories screen shows it.', examples: ['Housing', 'Debt'] },
    { key: 'category', name: 'Category', aliases: ['subcategory'], required: true, help: 'The category as the Categories screen shows it: Groceries, Monthly pay, Debt repayment.', examples: ['Rent', 'Debt repayment'] },
  ];

  if (typeKey === 'recurring') {
    return [
      { key: 'name', name: 'Name', required: true, help: 'What it is called: Rent, Salary.', examples: ['Rent', 'Card repayment'] },
    ].concat(category, [
      { key: 'account', name: 'Account', required: true,
        help: 'The open account it is paid from, or for income the one it is paid into. For a transfer or a repayment: the account the money leaves.', examples: ['Everyday Current', 'Everyday Current'] },
      { key: 'other', name: 'Other account', help: 'Only for a transfer or a repayment: the account the money goes to.', examples: ['', 'Sample Card'] },
      { key: 'amount', name: 'Amount', required: true, num: true, help: 'The expected amount, greater than zero, in the account\u2019s currency. No minus sign.', examples: ['950.00', '100.00'] },
      { key: 'frequency', name: 'Frequency', required: true, help: importOneOf_(recurringFrequencies_().map(function(entry) { return entry.label; })), examples: ['Every month', 'Every month'] },
      { key: 'day_of_month', name: 'Day of month', num: true, help: '1 to 31; a shorter month uses its last day. Not for one that comes every week.', examples: ['1', '15'] },
      { key: 'weekday', name: 'Weekday', aliases: ['day of week'], help: 'For one that comes every week: ' + WEEKDAY_NAMES.join(', ') + '.', examples: ['', ''] },
      { key: 'month', name: 'Month', aliases: ['month of year'], help: 'For every three months or every year: the month it falls in, by name or number.', examples: ['', ''] },
      { key: 'start', name: 'Starts on', aliases: ['start on', 'start'], required: true, help: 'The first day it can fall on. ' + day, examples: [dayText, dayText] },
      { key: 'end', name: 'Ends on', aliases: ['end on', 'end'], help: 'The last day it can fall on; empty when it has no end.', examples: ['', ''] },
      { key: 'payee', name: 'Payee', help: 'For income and spending only. A name that is not a payee yet is added with the import.', examples: ['Example Lettings', ''] },
      project,
      notes,
    ]);
  }

  // Transactions of several accounts. The names are the ones an export of
  // Transactions writes, so a file exported from Ledger can be imported.
  category[0].examples = ['Spending', 'Transfer'];
  category[1].examples = ['Food', 'Debt'];
  category[2].examples = ['Groceries', 'Debt repayment'];
  return [
    { key: 'ref', name: 'Ref', aliases: ['reference', 'row ref'],
      help: 'Your own name for the row, never used twice in any file: T2701-001. With one, a row you correct and import again updates its transaction instead of adding another. Start it with a letter, so a spreadsheet leaves it as it is.',
      examples: ['T2612-001', 'T2612-002'] },
    { key: 'date', name: 'Date', required: true, help: 'The day it happened. ' + day + ' Not before the account\u2019s Tracking from date, and not more than a day ahead.', examples: ['2026-12-01', '2026-12-02'] },
    { key: 'account', name: 'Account', required: true, help: 'The open account this row is about, by its name.', examples: ['Everyday Current', 'Everyday Current'] },
  ].concat(category, [
    { key: 'payee', name: 'Payee', help: 'For income and spending only. A name that is not a payee yet is added with the import.', examples: ['Corner Grocer', ''] },
    { key: 'description', name: 'Description', help: 'As you want it shown.', examples: ['Weekly shop', 'Card payment'] },
    { key: 'amount', name: 'Amount', num: true, needed: 'Needed, unless the file has Money out and Money in',
      help: 'What it did to Account, in that account\u2019s currency: money out is negative (-54.20), money in is positive.', examples: ['-54.20', '-100.00'] },
    { key: 'money_out', name: 'Money out', num: true, template: false, needed: 'In place of Amount', help: 'With Money in, in place of Amount: what left the account, with no sign.', examples: ['', ''] },
    { key: 'money_in', name: 'Money in', num: true, template: false, needed: 'In place of Amount', help: 'With Money out, in place of Amount: what arrived in the account, with no sign.', examples: ['', ''] },
    { key: 'currency', name: 'Currency', template: false, help: 'Optional check: the row is refused when this is not the account\u2019s currency. ' + importOneOf_(names(lists.currencies, 'currency_code')), examples: ['', ''] },
    { key: 'for', name: 'For', aliases: ['who for'],
      help: 'Spending only: who it was for, as names (shared evenly) or with shares that add up to 100: Name 50%, Name 50%. Empty means you. ' + importOneOf_(names(lists.beneficiaries, 'beneficiary_value')),
      examples: ['', ''] },
    { key: 'project', name: 'Project', help: 'The project it is for: the name of an open one, already there. Empty on a new transaction takes the project of its account or its payee; empty on one already there leaves it as it is.', examples: ['', ''] },
    { key: 'other', name: 'Other account', help: 'Only for a category with two accounts (a transfer, a repayment): the other one. Write such a row once, from either account, never from both.', examples: ['', 'Sample Card'] },
    { key: 'other_amount', name: 'Other amount', num: true, help: 'Only when the two accounts hold different currencies: what arrived in, or left, the other account, in its currency, with no sign.', examples: ['', ''] },
  ]);
}

// ── What view_import sends ────────────────────────────────────────────────────

// One cell of a template: quoted when it holds a comma, a quote or a line break.
function importTemplateCell_(value) {
  const text = textOf_(value);
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

// The template of one kind of file: the header row and the example rows.
function importTemplate_(type, columns) {
  const shown = columns.filter(function(column) { return column.template !== false; });
  const lines = [shown.map(function(column) { return column.name; })];
  for (let i = 0; i < 2; i++) lines.push(shown.map(function(column) { return column.examples[i]; }));
  return {
    filename: 'ledger-import-' + type.key + '-template.csv',
    mime: IMPORT_TEMPLATE_MIME,
    text: EXPORT_BOM + lines.map(function(cells) { return cells.map(importTemplateCell_).join(','); }).join(EXPORT_CRLF) + EXPORT_CRLF,
  };
}

// The kinds of file as the screen lists them. A kind with `columns` is a file
// of named columns (previewed by preview_import_file); the statement has none
// and `needs_account`: its form asks for the account it goes into.
function importTypeOptions_() {
  const words = importTableWords_();
  const lists = importLists_();
  return importTypeDefs_().map(function(type) {
    const out = { key: type.key, label: type.label, title: type.title, intro: type.intro, summary: importSummary_(), how: importHow_(type.intro), back_label: type.back_label, back_section: type.back_section,
      needs_account: type.key === IMPORT_TYPE_STATEMENT, columns: null, template: null };
    if (out.needs_account) return out;
    const columns = importColumns_(type.key, lists);
    out.columns = columns.map(function(column) {
      return { name: column.name, needed: typeof column.needed === 'string' ? column.needed : column.required === true ? words.needed : words.optional,
        help: column.help, example: column.examples[0] !== '' ? column.examples[0] : column.examples[1] };
    });
    out.template = importTemplate_(type, columns);
    return out;
  });
}
