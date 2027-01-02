// =============================================================================
// LEDGER — Transactions: the month list (view_months) and the Transactions
// screen's payload (view_transactions), filtered and searched here. Reads only;
// the changes are in transactions-core.gs and transactions-bulk.gs.
// =============================================================================

// ── view_months ───────────────────────────────────────────────────────────────

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// 'yyyy-MM' as { month, label: 'December 2026', short_label: 'Dec 2026' }.
function monthOption_(month) {
  const name = MONTH_NAMES[Number(month.slice(5, 7)) - 1];
  return { month: month, label: name + ' ' + month.slice(0, 4), short_label: name.slice(0, 3) + ' ' + month.slice(0, 4) };
}

function isMonth_(value) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(textOf_(value));
}

function currentMonth_() {
  return todayText_().slice(0, 7);
}

// The months that have transactions, newest first, for the month picker. The
// current month is always there, so the picker has somewhere to stand, and
// the month after it once a recurring transaction or a budget target exists.
// Nothing before the cut-off: those months have left the sheet.
// Not cached: it depends on today.
const MONTHS_AHEAD = 12;
function viewMonths_() {
  const current = currentMonth_();
  const seen = {};
  seen[current] = true;
  liveRows_(readTransactions_()).forEach(function(row) {
    const month = wallTimeText_(row.occurred_at).slice(0, 7);
    if (isMonth_(month)) seen[month] = true;
  });
  // With anything recurring or budgeted, a year to look ahead to (1.4). Such a month is marked `ahead`: Budget and
  // Recurring offer it, Home and Transactions do not. One that holds a transaction already is a month like any other.
  const ahead = {};
  if (readRecurring_().length > 0 || readBudgets_(budgetsSheet_()).length > 0) {
    for (let month = nextMonth_(current), n = 0; n < MONTHS_AHEAD; month = nextMonth_(month), n++) if (seen[month] !== true) seen[month] = ahead[month] = true;
  }
  // Months before the cut-off are no longer whole in the sheet: they are not offered.
  const first = currentCutoff_().slice(0, 7);
  const months = Object.keys(seen).filter(function(month) { return month >= first; });
  return { ok: true, data: { current: current, months: months.sort().reverse().map(function(month) { return ahead[month] === true ? Object.assign(monthOption_(month), { ahead: true }) : monthOption_(month); }), names: MONTH_NAMES.map(function(name) { return name.slice(0, 3); }), title: 'Choose a month', current_label: 'This month' } };
}

// ── view_transactions ─────────────────────────────────────────────────────────

// The choice beside the kinds that lists what belongs to no project (0.63): an adjustment never does, so it is not listed.
const NO_PROJECT_KIND  = 'no-project';
const NO_PROJECT_LABEL = 'No project';

// What the search box says it looks in (matchingTransactions_).
const TRANSACTION_SEARCH_LABEL = 'Search payee, description, category, account or amount';

// How far the list looks (0.82): the month in the header, or every month.
const TRANSACTION_SPAN_ALL = 'all';
function transactionSpans_() {
  return [{ value: '', label: 'One month' }, { value: TRANSACTION_SPAN_ALL, label: 'All months' }];
}

// What the list and the export (export-core.gs) both read: the lookups a row
// is named by. Each tab is read once.
function transactionListContext_() {
  const categories = categoryIndex_();
  const accountOf = {};
  readAccounts_().forEach(function(row) { accountOf[String(row.id)] = row; });
  const payeeNames = payeeNames_(), endsAs = mergedPayeeId_();
  const projectNames = projectNames_();
  const beneficiaries = readLookup_('beneficiaries');
  // The kinds, named as the lookups name them.
  const kindNames = {};
  Object.keys(categories).forEach(function(key) { kindNames[textOf_(categories[key].kind_key)] = textOf_(categories[key].kind_value); });
  return {
    display: settingValue_('display_currency'),
    money: moneyFormatter_(),
    categories: categories, accountOf: accountOf, kindNames: kindNames,
    hasProjects: Object.keys(projectNames).length > 0,
    beneficiaryNames: beneficiaryNames_(beneficiaries), self: selfKey_(beneficiaries),
    // The payee a row is with now: the one it was merged into, when it was.
    payeeIdOf: function(row) { const id = textOf_(row.payee_id); return id === '' ? '' : endsAs(id); },
    payeeOf: function(row) {
      const id = textOf_(row.payee_id);
      return id !== '' && Object.prototype.hasOwnProperty.call(payeeNames, id) ? payeeNames[id] : '';
    },
    projectOf: function(row) {
      const id = textOf_(row.project_id);
      return id !== '' && Object.prototype.hasOwnProperty.call(projectNames, id) ? projectNames[id] : '';
    },
    categoryOf: function(row) {
      const key = textOf_(row.subcategory_key);
      return Object.prototype.hasOwnProperty.call(categories, key) ? categories[key] : null;
    },
    accountFor: function(id) { return Object.prototype.hasOwnProperty.call(accountOf, String(id)) ? accountOf[String(id)] : null; },
  };
}

// What a request narrows the list by, as the server understands it. A filter
// the server does not know is ignored.
function transactionFilter_(params, context) {
  const has = function(object, key) { return Object.prototype.hasOwnProperty.call(object, key); };
  const filter = {
    // NO_PROJECT_KIND is offered beside the kinds, only while there is a project to have none of (0.63).
    kind: has(context.kindNames, textOf_(params.kind)) || (textOf_(params.kind) === NO_PROJECT_KIND && context.hasProjects) ? textOf_(params.kind) : '',
    sub: has(context.categories, textOf_(params.subcategory_key)) ? textOf_(params.subcategory_key) : '',
    who: textOf_(params.beneficiary) !== '' && has(context.beneficiaryNames, textOf_(params.beneficiary)) ? textOf_(params.beneficiary) : '',
    search: textOf_(params.q),
    // What one figure of Home is made of (transactions-group.gs, 0.56), or null.
    group: transactionGroup_(params.group, context),
  };
  filter.needle = filter.search.toLowerCase();
  filter.filtered = filter.kind !== '' || filter.sub !== '' || filter.who !== '' || filter.needle !== '' || filter.group !== null;
  return filter;
}

// The transactions that are not deleted and match, newest first, each as
// { row, at (its wall time), category (its row, or null), split }. `month` is
// yyyy-MM, or '' for every month the sheet holds. The Transactions list and
// the export both take their rows from here, so they are the same rows.
// `older` are rows that have left the sheet (readArchive_), when every month is asked for.
function matchingTransactions_(context, filter, month, older) {
  return liveRows_(readTransactions_()).concat(older === undefined ? [] : older).map(function(row) {
    return { row: row, at: wallTimeText_(row.occurred_at), category: context.categoryOf(row) };
  }).filter(function(entry) {
    if (month !== '' && entry.at.slice(0, 7) !== month) return false;
    const category = entry.category;
    entry.split = entry.row._older === true ? archiveSplit_(entry.row) : splitOf_(entry.row, category === null ? '' : textOf_(category.kind_key), context.self);
    if (filter.who !== '' && !entry.split.some(function(part) { return part.beneficiary_key === filter.who; })) return false;
    if (filter.kind === NO_PROJECT_KIND) {
      if (textOf_(entry.row.project_id) !== '' || (category !== null && textOf_(category.kind_key) === ADJUSTMENT_KIND)) return false;
    } else if (filter.kind !== '' && (category === null || textOf_(category.kind_key) !== filter.kind)) return false;
    if (filter.sub !== '' && textOf_(entry.row.subcategory_key) !== filter.sub) return false;
    if (filter.group !== null && !filter.group.has(entry)) return false;
    if (filter.needle === '') return true;
    const name = category === null ? textOf_(entry.row.subcategory_key) : textOf_(category.subcategory_value);
    return [context.payeeOf(entry.row), textOf_(entry.row.description), name, context.projectOf(entry.row)].concat(searchSides_(context, entry.row)).some(function(text) { return text.toLowerCase().indexOf(filter.needle) !== -1; });
  }).sort(function(a, b) {
    if (a.at !== b.at) return a.at < b.at ? 1 : -1;
    const x = isoText_(a.row.created_at), y = isoText_(b.row.created_at);
    if (x !== y) return x < y ? 1 : -1;
    // Entered in the same instant: by id, so the copy in Postgres lists them in the same order.
    const i = textOf_(a.row.id), j = textOf_(b.row.id);
    return i < j ? -1 : i > j ? 1 : 0;
  });
}

// What the search also looks in since 0.43, for each account of a
// transaction: the account's name, and the amount both plain (1510.00) and as
// the list writes it (£1,510.00), so "1510", "1,510" and "£1,5" all find it.
function searchSides_(context, row) {
  const texts = [];
  [[row.from_account_id, row.from_amount], [row.to_account_id, row.to_amount]].forEach(function(side) {
    const account = context.accountFor(side[0]);
    if (account === null) return;
    const amount = Number(side[1]) || 0;
    texts.push(textOf_(account.name), amountText_(amount), context.money(amount, textOf_(account.currency_code)));
  });
  return texts;
}

// A transaction in one short line, for a card that lists a few (a project's page, Explore): what, when and where, and its amount.
function briefRow_(context, entry) {
  const listed = listRow_(context, entry, context.money);
  return { id: listed.id, icon: listed.icon, title: listed.title, line: [shortDay_(entry.at.slice(0, 10)), listed.cells.category, listed.cells.account].filter(function(text) { return text !== '' && text !== listed.title; }).join(' \u00b7 '),
    amount_text: listed.amount_text, small_text: listed.converted_text };
}

// The columns a wide window draws the list in (0.43), in order, each with the
// word over it. A row's `cells` carry `what` (with `detail` under it),
// `category` and `account`; `amount` is the row's amount_text with its small
// print. A narrow window draws title, line and amount as before.
function transactionColumns_() {
  return [
    { key: 'what', label: 'Payee or description' },
    { key: 'category', label: 'Category' },
    { key: 'account', label: 'Account' },
    { key: 'amount', label: 'Amount' },
  ];
}

// One side of a transaction ('from' or 'to') in the display currency at the
// rate of its own day, rounded to the penny before it is added to anything (as
// Home and Budget do, so the three show the same totals); null when it has no
// such side, or there is no rate for that day or any before it. One that has
// left the sheet carries its own figure, since its day's rates have left too.
function sideInDisplay_(context, entry, side) {
  const account = context.accountFor(entry.row[side + '_account_id']);
  if (account === null) return null;
  const amount = Number(entry.row[side + '_amount']) || 0, currency = textOf_(account.currency_code);
  if (entry.row._older === true && currency !== context.display) {
    const kept = entry.row[side + '_display'];
    return textOf_(entry.row.display_currency) !== context.display || textOf_(kept) === '' ? null : roundMoney_(Number(kept) || 0);
  }
  try { return roundMoney_(convert_(amount, currency, context.display, entry.at.slice(0, 10))); }
  catch (error) { if (error.message !== 'no_rate') throw error; return null; }
}

// The same as small print under a row's amount: '' when the row is in the
// display currency already, or cannot be converted (the screen's note says
// so). The head's totals are added from the same conversions.
function convertedText_(context, entry, side, money) {
  const account = context.accountFor(entry.row[side + '_account_id']);
  if (account === null || textOf_(account.currency_code) === context.display) return '';
  const amount = sideInDisplay_(context, entry, side);
  return amount === null ? '' : '\u2248 ' + money(amount, context.display);
}

// One transaction as a list row draws it. `entry` is { row, at, category,
// split } (matchingTransactions_).
function listRow_(context, entry, money) {
  const row = entry.row;
  const category = entry.category;
  const kind = category === null ? '' : textOf_(category.kind_key);
  const from = context.accountFor(row.from_account_id), to = context.accountFor(row.to_account_id);
  const fromCurrency = from === null ? '' : textOf_(from.currency_code);
  const toCurrency = to === null ? '' : textOf_(to.currency_code);
  const fromAmount = Number(row.from_amount) || 0, toAmount = Number(row.to_amount) || 0;
  const hasFrom = textOf_(row.from_account_id) !== '', hasTo = textOf_(row.to_account_id) !== '';
  // One account: money in is +, money out is −. Two accounts: no sign.
  const sign = hasFrom && hasTo ? '' : hasFrom ? '\u2212' : '+';
  const subcategory = category === null ? textOf_(row.subcategory_key) : textOf_(category.subcategory_value);
  const description = textOf_(row.description);
  const payeeName = context.payeeOf(row);
  const accountsText = [from, to].filter(function(a) { return a !== null; }).map(function(a) { return textOf_(a.name); }).join(' \u2192 ');
  // Empty when the spend was just for you.
  const whoFor = whoForText_(entry.split, context.beneficiaryNames, context.self);
  const project = context.projectOf(row);
  return {
    id:          String(row.id),
    project_name: project,
    updated_at:  isoText_(row.updated_at),
    kind_key:    kind,
    // The kind in words and its icon: the marker on the row's tile (0.41).
    kind_value:  kindMark_(category).kind_value,
    kind_icon:   kindMark_(category).kind_icon,
    icon:        category === null ? 'dot' : textOf_(category.icon),
    // Who it was with leads; without a payee, the description; else the subcategory.
    payee_name:  payeeName,
    title:       payeeName !== '' ? payeeName : description === '' ? subcategory : description,
    who_for:     whoFor,
    line:        [payeeName === '' && description === '' ? '' : subcategory, accountsText, payeeName === '' ? '' : description, whoFor === '' ? '' : 'for ' + whoFor, project]
      .filter(function(part) { return part !== ''; }).join(' \u00b7 '),
    // The row says what and where; pressed, it says all of it (1.1).
    short:       [payeeName === '' && description === '' ? '' : subcategory, accountsText].filter(function(part) { return part !== ''; }).join(' \u00b7 '),
    // (What the short line leaves out comes first: the menu that opens with it covers the end of the row.)
    full:        [payeeName === '' ? '' : description, whoFor === '' ? '' : 'for ' + whoFor, project, payeeName === '' && description === '' ? '' : subcategory, accountsText]
      .filter(function(part) { return part !== ''; }).join(' \u00b7 '),
    // The same words in parts, for a window wide enough for columns (transactionColumns_).
    cells: {
      what:     payeeName !== '' ? payeeName : description === '' ? subcategory : description,
      detail:   [payeeName === '' ? '' : description, whoFor === '' ? '' : 'for ' + whoFor, project].filter(function(part) { return part !== ''; }).join(' \u00b7 '),
      category: subcategory,
      account:  accountsText,
    },
    amount_text: sign + (hasFrom ? money(fromAmount, fromCurrency) : money(toAmount, toCurrency)),
    small_text:  hasFrom && hasTo && fromCurrency !== toCurrency ? '\u2192 ' + money(toAmount, toCurrency) : '',
    converted_text: convertedText_(context, entry, hasFrom ? 'from' : 'to', money),
    tone:        kind === INCOME_KIND ? 'pos' : '',
    // Why this row can be neither edited nor deleted, or '' when it can:
    // the screen offers Edit and Delete, and a tick in a selection, only
    // where this is empty.
    locked_text: row._older === true ? archiveLocked_() : closedAccountText_([from, to]),
  };
}

// What a list row offers besides Edit and Delete. Repeat opens the add form
// filled in from this transaction, dated now: only where the form can take it
// (its category is in use, its accounts are open).
function rowActions_(entry, from, to) {
  const category = entry.category;
  if (entry.row._older === true || category === null || !isActive_(category) || ADD_FORM_KINDS.indexOf(textOf_(category.kind_key)) === -1) return [];
  if ([from, to].some(function(account) { return account !== null && !isActive_(account); })) return [];
  // What left an account can be marked as owed back (0.85): its form opens filled in, on its own screen.
  const owed = textOf_(category.kind_key) === SPENDING_KIND && from !== null ? [{ key: 'owed', label: 'Owed', icon: OWED_ICON }] : [];
  return [{ key: 'repeat', label: 'Repeat', icon: 'copy' }].concat(owed);
}

// One month, newest first, grouped by day, every row ready to render. A month
// is decided by occurred_at as it was written, in its own timezone: 23:30 on
// the 31st belongs to that month wherever the server is.
// `group` is what one figure of Home is made of (transactions-group.gs, 0.56).
// `kind`, `subcategory_key` and `beneficiary` (a beneficiary_key: spending
// that was at least partly for them) are exact filters, `q` is text looked for in
// the payee, the description, the subcategory name and, since 0.43, the names
// of its accounts and its amounts (searchSides_), any case. A filter the server does
// not know is ignored. The count and the totals are of the rows that match;
// at most TRANSACTION_LIST_CAP of them are sent, newest first.
// Not cached: totals depend on the rates and the display currency.
function viewTransactions_(params) {
  return transactionsView_(params, null);
}

// The list of one month, or of every month when `archive` (readArchive_) is given.
function transactionsView_(params, archive) {
  const everything = archive !== null;
  const context = transactionListContext_();
  const display = context.display;
  const month = isMonth_(params.month) ? textOf_(params.month) : currentMonth_();
  const money = context.money;
  const categories = context.categories;
  const accountOf = context.accountOf;
  const beneficiaryNames = context.beneficiaryNames;

  // The kinds the filter offers, in form order.
  const kindNames = context.kindNames;
  const kinds = [{ kind_key: '', kind_value: 'All kinds' }].concat(ADD_FORM_KINDS.filter(function(key) {
    return Object.prototype.hasOwnProperty.call(kindNames, key);
  }).map(function(key) { return { kind_key: key, kind_value: kindNames[key] }; }), context.hasProjects ? [{ kind_key: NO_PROJECT_KIND, kind_value: NO_PROJECT_LABEL }] : []);

  const filter = transactionFilter_(params, context);
  const kindFilter = filter.kind, subFilter = filter.sub, whoFilter = filter.who, search = filter.search, filtered = filter.filtered, group = filter.group;
  // Narrowed to one figure of Home and by nothing else: the list is that figure.
  const alone = subFilter === '' && whoFilter === '' && filter.needle === '' && (kindFilter === '') !== (group === null);
  const rows = everything ? matchingTransactions_(context, filter, '', archive.rows) : matchingTransactions_(context, filter, month);

  const noRate = {};
  // sideInDisplay_, with the currency remembered when there was no rate.
  const inDisplay = function(entry, side) {
    const amount = sideInDisplay_(context, entry, side);
    if (amount === null) noRate[textOf_(context.accountFor(entry.row[side + '_account_id']).currency_code)] = true;
    return amount;
  };

  let income = 0, spending = 0, theirs = 0, converted = false;
  const days = [];
  rows.forEach(function(entry, index) {
    const row = entry.row;
    const day = entry.at.slice(0, 10);
    const category = entry.category;
    const kind = category === null ? '' : textOf_(category.kind_key);
    const from = Object.prototype.hasOwnProperty.call(accountOf, String(row.from_account_id)) ? accountOf[String(row.from_account_id)] : null;
    const to = Object.prototype.hasOwnProperty.call(accountOf, String(row.to_account_id)) ? accountOf[String(row.to_account_id)] : null;

    // Totals are of every row that matches, shown or not.
    let spent = 0;
    if (kind === INCOME_KIND && to !== null) {
      const amount = inDisplay(entry, 'to');
      if (amount !== null) income += amount;
    }
    if (kind === SPENDING_KIND && from !== null) {
      const amount = inDisplay(entry, 'from');
      if (amount !== null) {
        spending += amount; spent = amount;
        entry.split.forEach(function(part) { if (part.beneficiary_key === whoFilter) theirs += amount * part.share_percent / 100; });
      }
    }
    let group = days.length > 0 ? days[days.length - 1] : null;
    // Past the cap a row is not listed, but the last day that is listed still
    // says what the whole day spent, not what the rows above it add up to.
    if (index >= TRANSACTION_LIST_CAP) {
      if (group !== null && group.day === day) group.spent += spent;
      return;
    }

    if (group === null || group.day !== day) {
      group = { day: day, label: everything ? dayLabel_(day) : dayLabel_(day).split(' ').slice(0, 3).join(' '), spent: 0, rows: [] };
      days.push(group);
    }
    group.spent += spent;

    const listed = listRow_(context, entry, money);
    if (listed.converted_text !== '') converted = true;
    group.rows.push(Object.assign(listed, {
      // What the row offers besides Edit and Delete; none on a row that cannot be changed.
      actions: rowActions_(entry, from, to),
      // To its payee, its category, who it was for and its project (app-links.gs, 0.93).
      links: transactionLinks_(context, entry),
    }));
  });

  const missing = Object.keys(noRate);
  const count = rows.length;
  const truncated = count > TRANSACTION_LIST_CAP;
  const monthLabel = everything ? 'any month' : monthOption_(month).label;
  const convertedNote = converted ? 'Totals are in ' + display + '. A row in another currency shows its own amount, with about what that was in ' + display + ' on its day under it.' : '';
  return {
    ok: true,
    data: {
      month:            month,
      month_label:      everything ? transactionSpans_()[1].label : monthLabel,
      // How far the list looks, and the choice of it (0.82).
      span:             everything ? TRANSACTION_SPAN_ALL : '',
      spans:            transactionSpans_(),
      span_label:       'Months',
      display_currency: display,
      count:            count,
      summary:          count === 0 ? '' : count + (count === 1 ? ' transaction' : ' transactions') + ' \u00b7 ' + (group === null || group.side === '' ? 'in ' + money(income, display, 0) + ' \u00b7 out ' + money(spending, display, 0) : groupTotalText_(group, rows, context, inDisplay, income, spending))
        // Shared with others, a transaction is counted whole; the part that was for them is what Beneficiaries shows.
        + (whoFilter === '' || roundMoney_(theirs) === roundMoney_(spending) ? '' : ' \u00b7 ' + money(theirs, display, 0) + ' for ' + beneficiaryNames[whoFilter]),
      note:             [
        missing.length === 0 ? '' : 'There is no exchange rate for ' + missing.join(', ') + ' on some of these dates, so those amounts are left out of the totals.',
        everything && archive.missing !== '' ? 'Months before ' + cutoffLabel_(archive.missing) + ' may not all be here yet: they are brought up to date by the next sync.' : '',
      ].filter(function(part) { return part !== ''; }).join(' '),
      // What Home's figure is, where these rows do not add up to it by themselves.
      group_note:       alone && !everything && group !== null && count > 0 ? groupNote_(group, month, context) : '',
      empty_text:       alone ? 'Nothing under ' + (group === null ? (kindFilter === NO_PROJECT_KIND ? NO_PROJECT_LABEL : kindNames[kindFilter]) : group.label) + ' in ' + monthLabel + '.' : filtered ? 'Nothing in ' + monthLabel + ' matches.' : 'Nothing recorded in ' + monthLabel + '.',
      // What the list was narrowed by, as the server understood it, and the
      // words the controls show.
      filtered:         filtered,
      filter: {
        kind:              kindFilter,
        q:                 search,
        subcategory_key:   subFilter,
        subcategory_value: subFilter === '' ? '' : textOf_(categories[subFilter].subcategory_value),
        beneficiary:       whoFilter,
        group:             group === null ? '' : group.key,
        group_value:       group === null ? '' : group.label,
        beneficiary_value: whoFilter === '' ? '' : 'For ' + beneficiaryNames[whoFilter],
      },
      kinds:            kinds,
      search_label:     TRANSACTION_SEARCH_LABEL,
      columns:          transactionColumns_(),
      // Said once over the list when a row is not in the display currency (0.43).
      converted_note:   convertedNote,
      // The same sentence behind the screen's disclosure (0.48), where every screen keeps its rules; none when there is nothing to say.
      how:              screenHow_([convertedNote]),
      // What can be started from this screen: each opens a section of the app.
      // `export` instead of a section: the choices of what to export, each
      // sent back as export_transactions' `scope` (export-core.gs). `mode`
      // 'select' turns the list into a selection (`bulk` says what a selection
      // can do); it is not offered on an empty list: there is nothing to tick.
      // `primary` marks the screen's main button, in sight at every width: New
      // transaction (0.39) opens the form a transaction is added in.
      actions:          [{ key: 'new', label: NEW_TRANSACTION_TITLE, icon: 'plus', section: 'add', primary: true }, { key: 'import', label: IMPORT_TITLE, icon: 'upload', section: 'import' }, exportAction_()]
        .concat(count === 0 ? [] : [{ key: 'select', label: 'Select', icon: 'select', mode: 'select' }]),
      bulk:             bulkOffer_(),
      truncated:        truncated,
      truncated_text:   truncated ? 'Showing the newest ' + TRANSACTION_LIST_CAP + ' of ' + count + '. Narrow the list to see the rest.' : '',
      totals: {
        income:   { amount: amountText_(income), text: money(income, display, 0) },
        spending: { amount: amountText_(spending), text: money(spending, display, 0) },
      },
      days: days.map(function(group) {
        const spent = roundMoney_(group.spent);
        return { day: group.day, label: group.label, spent_text: spent === 0 ? '' : 'spent ' + money(spent, display), rows: group.rows };
      }),
    },
  };
}
