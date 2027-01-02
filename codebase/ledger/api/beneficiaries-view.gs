// =============================================================================
// LEDGER — Beneficiaries: the Beneficiaries screen's payload
// (view_beneficiaries). A screen of its own since 0.54 (it was a card of
// Settings): who spending can be for, what was spent for each, and the form
// one is added and edited with. Reads only; the changes are in
// beneficiaries-core.gs.
// =============================================================================

const BENEFICIARY_ICON = 'user';
const BENEFICIARY_DASH = '\u2013';
// The transactions listed under an open row; the rest are in Transactions.
const BENEFICIARY_RECENT_SHOWN = 5;

function viewBeneficiaries_(params) {
  return { ok: true, data: buildBeneficiariesView_(params === undefined || params === null ? {} : params) };
}

// 'true' | 'false' | '' for a yes-or-no cell, whatever Sheets handed back.
function yesNoText_(value) {
  const clean = cleanYesNo_(value);
  return clean === true ? 'true' : clean === false ? 'false' : '';
}

// What was spent for each beneficiary, from the sheet's own rows: every
// spending transaction × each share of its split, to the penny
// (beneficiaryAmounts_, as Budget's By beneficiary and Insights count it), in
// the display currency at the rate of its own day. By key:
//   { used, total, month, year, lastDay, recent: [{ id, at, day, amount, full, what, category }] }
// `noRate` collects the currencies an amount could not be converted from.
function beneficiarySpending_(display, selfKey, today, noRate) {
  const has = function(object, key) { return Object.prototype.hasOwnProperty.call(object, key); };
  const categories = categoryIndex_();
  const accountOf = {};
  readAccounts_().forEach(function(row) { accountOf[String(row.id)] = row; });
  const payeeName = payeeNames_();
  const month = today.slice(0, 7), year = today.slice(0, 4);
  const by = {};
  liveRows_(readTransactions_()).forEach(function(row) {
    const key = textOf_(row.subcategory_key);
    if (!has(categories, key) || textOf_(categories[key].kind_key) !== SPENDING_KIND) return;
    const account = has(accountOf, String(row.from_account_id)) ? accountOf[String(row.from_account_id)] : null;
    if (account === null) return;
    const at = wallTimeText_(row.occurred_at), day = at.slice(0, 10);
    let amount;
    try { amount = roundMoney_(convert_(Number(row.from_amount) || 0, textOf_(account.currency_code), display, day)); }
    catch (error) { if (error.message !== 'no_rate') throw error; noRate[textOf_(account.currency_code)] = true; return; }
    const split = splitOf_(row, SPENDING_KIND, selfKey);
    const payee = textOf_(row.payee_id), description = textOf_(row.description);
    beneficiaryAmounts_(amount, split).forEach(function(part, i) {
      const who = split[i].beneficiary_key;
      if (!has(by, who)) by[who] = { used: 0, total: 0, month: 0, year: 0, lastDay: '', recent: [] };
      const entry = by[who];
      entry.used++;
      entry.total += part;
      if (day.slice(0, 7) === month) entry.month += part;
      if (day.slice(0, 4) === year) entry.year += part;
      if (day > entry.lastDay) entry.lastDay = day;
      entry.recent.push({ id: String(row.id), at: at, day: day, amount: part, full: amount,
        what: payee !== '' && has(payeeName, payee) ? payeeName[payee] : description !== '' ? description : textOf_(categories[key].subcategory_value),
        category: textOf_(categories[key].subcategory_value) });
    });
  });
  return by;
}

// What was spent for each beneficiary before the sheet's first month, by key,
// or null when it is not known to the penny: the report was made at another
// cut-off, in another currency, or by a job that did not say it yet. With it,
// all time is this plus what the sheet holds now, so a transaction added
// today counts at once (as on Payees).
function beneficiariesBefore_(cutoff, display) {
  const report = cutoff === '' ? null : reportOf_(REPORT_BENEFICIARIES, REPORT_PERIOD_ALL);
  if (report === null || textOf_(report.payload.cutoff) !== cutoff || reportCurrency_(report.payload, display).mismatch || !Array.isArray(report.payload.rows)) return null;
  const by = {};
  for (let i = 0; i < report.payload.rows.length; i++) {
    const entry = report.payload.rows[i];
    const before = isPlainObject_(entry) ? reportAmount_(entry.spent_before) : null;
    if (before === null) return null;
    by[textOf_(entry.key)] = before;
  }
  return by;
}

// The Beneficiaries screen: every beneficiary in list order, retired ones
// last, with what was spent for each this month, this year and over
// everything the sheet holds, and the share of that total. `q` narrows the
// list by name. A value that has not been set is sent as '' and named
// "Not set"; it is never given a default.
function buildBeneficiariesView_(params) {
  const display = settingValue_('display_currency');
  const money = moneyFormatter_();
  const whole = function(amount) { return money(amount, display, 0); };
  const today = todayText_();
  const all = bySortOrder_(readLookup_('beneficiaries'));
  const selfKey = selfKey_(all);
  const noRate = {};
  const spending = beneficiarySpending_(display, selfKey, today, noRate);
  const none = { used: 0, total: 0, month: 0, year: 0, lastDay: '', recent: [] };
  const spentOf = function(key) { return Object.prototype.hasOwnProperty.call(spending, key) ? spending[key] : none; };
  // The payees paid directly to each beneficiary: one of them keeps it from being removed.
  const payeesOf = {};
  readPayees_().forEach(function(row) { const key = textOf_(row.beneficiary_key); if (key !== '') payeesOf[key] = (payeesOf[key] || 0) + 1; });
  // The whole history, once older months have left the sheet (the all-time report, as Budget shows it).
  const cutoff = currentCutoff_();
  const names = beneficiaryNames_(all);
  const allTime = cutoff === '' ? { show: false, rows: [] } : beneficiariesAllTime_(names, display, today, money);
  const allTimeOf = {};
  allTime.rows.forEach(function(row) { allTimeOf[row.key] = row; });
  const before = beneficiariesBefore_(cutoff, display);

  let total = 0, monthTotal = 0, yearTotal = 0;
  all.forEach(function(row) { const spent = spentOf(textOf_(row.beneficiary_key)); total += spent.total; monthTotal += spent.month; yearTotal += spent.year; });
  total = roundMoney_(total); monthTotal = roundMoney_(monthTotal); yearTotal = roundMoney_(yearTotal);
  const shareText = function(amount) { return total > 0 ? insightShare_(amount, total) : BENEFICIARY_DASH; };

  const search = textOf_(params.q);
  const needle = normalise_(search);
  const ordered = all.filter(isActive_).concat(all.filter(function(row) { return !isActive_(row); }));
  const shown = ordered.filter(function(row) { return needle === '' || normalise_(row.beneficiary_value).indexOf(needle) !== -1; });
  const active = all.filter(isActive_).length, retired = all.length - active;
  const monthLabel = monthOption_(today.slice(0, 7)).label;
  const relationships = [{ value: '', label: BENEFICIARY_NOT_SET }].concat(RELATIONSHIP_VALUES.filter(function(key) { return key !== SELF_RELATIONSHIP; })
    .map(function(key) { return { value: key, label: relationshipLabel_(key) }; }));
  // Whoever most was spent for this month: the fourth figure of the strip.
  let top = null;
  all.forEach(function(row) { const spent = spentOf(textOf_(row.beneficiary_key)); if (spent.month > 0 && (top === null || spent.month > top.amount)) top = { name: textOf_(row.beneficiary_value), amount: spent.month }; });

  const rows = shown.map(function(row) {
    const key = textOf_(row.beneficiary_key);
    const name = textOf_(row.beneficiary_value);
    const isActive = isActive_(row);
    const relationship = textOf_(row.relationship_key);
    const isSelf = isActive && relationship === SELF_RELATIONSHIP;
    const dependent = yesNoText_(row.is_dependent), household = yesNoText_(row.is_household);
    const birthYear = textOf_(row.birth_year);
    const spent = spentOf(key);
    const sheetTotal = roundMoney_(spent.total), month = roundMoney_(spent.month), year = roundMoney_(spent.year);
    const history = Object.prototype.hasOwnProperty.call(allTimeOf, key) ? allTimeOf[key] : null;
    // Said only when there is more than the sheet's own total beside it.
    const older = before === null || !Object.prototype.hasOwnProperty.call(before, key) ? 0 : before[key];
    const ever = before === null ? (history === null ? null : { spent: history.amount, text: history.text })
      : older > 0 ? { spent: amountText_(roundMoney_(older + sheetTotal)), text: money(roundMoney_(older + sheetTotal), display) } : null;
    const unused = spent.used === 0 && history === null && !Object.prototype.hasOwnProperty.call(payeesOf, key);
    const relationText = relationship === '' ? 'Relationship not set' : relationshipLabel_(relationship);
    const about = [dependent === '' ? '' : dependent === 'true' ? 'dependent' : 'not a dependent',
      household === '' ? '' : household === 'true' ? 'lives with you' : 'lives elsewhere',
      birthYear === '' ? '' : 'born ' + birthYear].filter(function(part) { return part !== ''; }).join(' \u00b7 ');
    const actions = [];
    if (isActive) actions.push({ key: 'edit', label: 'Edit', icon: 'pencil' });
    if (!isActive) actions.push({ key: 'restore', label: 'Restore', icon: 'undo' });
    actions.push.apply(actions, beneficiaryLinks_(key));
    if (!isSelf && unused) actions.push({ key: 'retire', label: 'Remove', icon: 'trash' });
    else if (!isSelf && isActive) actions.push({ key: 'retire', label: 'Retire', icon: 'stop' });
    const recent = spent.recent.slice().sort(function(a, b) { return a.at < b.at ? 1 : a.at > b.at ? -1 : 0; }).slice(0, BENEFICIARY_RECENT_SHOWN);
    const status = isSelf ? screenBadgeCell_('You', 'info') : isActive ? screenBadgeCell_('In use', 'positive') : screenBadgeCell_('Retired', 'neutral');
    return {
      beneficiary_key: key,
      updated_at:      isoText_(row.updated_at),
      name:            name,
      icon:            BENEFICIARY_ICON,
      is_active:       isActive,
      is_self:         isSelf,
      flags:           (isSelf ? [screenBadge_('You', 'info')] : []).concat(isActive ? [] : [screenBadge_('Retired', 'neutral')]),
      // Only what has been set is said; nothing is assumed.
      line:            [relationText, about, spent.used === 0 ? 'nothing recorded' : countText_(spent.used, 'transaction', 'transactions'),
        month > 0 ? whole(month) + ' this month' : ''].filter(function(part) { return part !== ''; }).join(' \u00b7 '),
      // On a phone the row says the first of it; the rest is said when the row is pressed (1.1).
      short:           relationText,
      facts:           [['About', about.charAt(0).toUpperCase() + about.slice(1)], ['This month', month > 0 ? money(month, display) : ''], ['This year', year > 0 ? money(year, display) : ''],
        ['Transactions', String(spent.used)], ['Notes', textOf_(row.notes)]].filter(function(fact) { return fact[1] !== ''; }).map(function(fact) { return { label: fact[0], text: fact[1] }; }),
      used:            spent.used,
      spent:           amountText_(sheetTotal),
      spent_month:     amountText_(month),
      spent_year:      amountText_(year),
      amount_text:     sheetTotal > 0 ? money(sheetTotal, display) : '',
      // The same person over the whole history, once older months have left the sheet.
      small_text:      ever === null ? '' : 'all time ' + ever.text,
      all_time:        ever,
      cells: {
        detail:       about,
        relationship: relationship === '' ? BENEFICIARY_NOT_SET : relationshipLabel_(relationship),
        month:        month > 0 ? money(month, display) : BENEFICIARY_DASH,
        year:         year > 0 ? money(year, display) : BENEFICIARY_DASH,
        share:        sheetTotal > 0 ? shareText(sheetTotal) : BENEFICIARY_DASH,
        status:       status,
      },
      sort: { beneficiary: name.toLowerCase(), relationship: relationship === '' ? null : relationshipLabel_(relationship).toLowerCase(), month: month > 0 ? month : null,
        year: year > 0 ? year : null, share: sheetTotal > 0 ? sheetTotal : null, status: status.text.toLowerCase(), total: sheetTotal > 0 ? sheetTotal : null },
      form:            { beneficiary_value: name, relationship_key: relationship, is_dependent: dependent, is_household: household, birth_year: birthYear, notes: textOf_(row.notes) },
      relationship_text: isSelf ? relationshipLabel_(relationship) + ': this is you.' : '',
      // A retired beneficiary is history: shown, not edited, until it is restored.
      editable:        isActive,
      note:            isActive ? '' : 'Retired: no longer offered when you add a transaction. What was recorded stays.',
      actions:         actions,
      retire:          isSelf || (!isActive && !unused) ? null : unused
        ? { label: 'Remove', ask: 'Remove ' + name + '? Nothing was recorded for them.', yes: 'Yes, remove' }
        : { label: 'Retire', ask: 'Retire ' + name + '? They stop being offered when you add a transaction; what was recorded stays.', yes: 'Yes, retire' },
      // The latest spending for them, under the open row, and the way to all of it.
      recent: {
        title:      'Recent spending for ' + name,
        empty_text: 'Nothing has been recorded for ' + name + (cutoff === '' ? ' yet.' : ' in the months the sheet holds.'),
        rows: recent.map(function(entry) {
          return { id: entry.id, day_text: shortDay_(entry.day), what: entry.what, category: entry.category,
            amount_text: money(entry.amount, display) + (entry.full === entry.amount ? '' : ' of ' + money(entry.full, display)) };
        }),
        more_text:  spent.used > recent.length ? 'The ' + recent.length + ' most recent of ' + spent.used + '.' : '',
        // Transactions, every month, narrowed to this person.
        link:       spent.used === 0 ? null : { label: 'See in Transactions', icon: 'list', section: beneficiaryLinks_(key)[0].go },
      },
    };
  });

  const missing = Object.keys(noRate);
  const covers = cutoff === '' ? 'Totals cover everything recorded.'
    : before !== null ? 'Totals cover the months in the sheet; the all-time figure under a total adds what was spent before them.'
    : allTime.show ? 'Totals cover the months in the sheet; the all-time figure under a total comes from the report made at the last sync.'
    : 'Totals cover the months in the sheet.';
  const filtered = needle !== '';
  return {
    title:            'Beneficiaries',
    display_currency: display,
    count:            all.length,
    // One line of facts (0.46): how many, and what was spent for them this month.
    summary:          all.length === 0 ? '' : screenFacts_([countText_(all.length, 'beneficiary', 'beneficiaries'), retired === 0 ? '' : retired + ' retired', monthTotal > 0 ? whole(monthTotal) + ' spent in ' + monthLabel : '']),
    figures:          all.length === 0 ? [] : [
      screenStat_('people', 'Beneficiaries', String(active), { note: retired === 0 ? 'in use' : 'in use \u00b7 ' + retired + ' retired' }),
      screenStat_('month', 'Spent this month', whole(monthTotal), { amount: amountText_(monthTotal), note: monthLabel }),
      screenStat_('year', 'Spent this year', whole(yearTotal), { amount: amountText_(yearTotal), note: cutoff === '' || cutoff <= today.slice(0, 4) + '-01-01' ? today.slice(0, 4) : 'months in the sheet' }),
      screenStat_('top', 'Most this month', top === null ? BENEFICIARY_DASH : top.name, { note: top === null ? 'nothing spent yet' : whole(top.amount) + ' \u00b7 ' + insightShare_(top.amount, monthTotal) }),
    ],
    how:              screenHow_(all.length === 0 ? [] : [
      'A beneficiary is someone spending can be for. Each spending transaction says who it was for; one split between several people counts each person\u2019s share once.',
      'Share is a person\u2019s part of the total spent for everyone. ' + covers,
      'A beneficiary that something was recorded for is retired, not removed: it is no longer offered, and its history stays. Restore brings it back.',
    ]),
    note:             missing.length === 0 ? '' : 'There is no exchange rate for ' + missing.join(', ') + ' on some dates, so those amounts are left out of the totals.',
    note_link:        missing.length === 0 ? null : ratesLink_(),
    columns: [
      screenColumn_('beneficiary', 'Beneficiary', { sort: true }), screenColumn_('relationship', 'Relationship', { sort: true }),
      screenColumn_('month', 'This month', { numeric: true, sort: true }), screenColumn_('year', 'This year', { numeric: true, sort: true }),
      screenColumn_('share', 'Share', { numeric: true, sort: true }), screenColumn_('status', 'Status', { sort: true }),
      screenColumn_('total', 'Total', { numeric: true, sort: true }), screenColumn_('actions', 'Actions', { kind: 'actions' }),
    ],
    sort_words:       { label: 'Sort by', up: 'ascending', down: 'descending' },
    filtered:         filtered,
    filter:           { q: search },
    search_label:     'Search beneficiaries',
    empty_text:       filtered ? 'No beneficiary matches.' : 'No beneficiaries yet. Add the people your spending is for.',
    empty_icon:       'users',
    relationships:    relationships,
    yes_no:           yesNoOptions_(),
    not_set:          BENEFICIARY_NOT_SET,
    labels:           { beneficiary_value: 'Name', relationship_key: 'Relationship', is_dependent: 'Dependent', is_household: 'Household', birth_year: 'Birth year', notes: 'Notes' },
    hints:            { is_dependent: 'You support them financially.', is_household: 'They live with you.', birth_year: 'Four digits. Only for reports by age.' },
    edit:             { title: 'Edit beneficiary', save_label: 'Save changes', cancel_label: 'Cancel', keep_label: 'Keep' },
    // Opens Import on a file of beneficiaries (import-types.gs), since 0.61.
    import_action:    importEntry_('beneficiaries'),
    // Adding one here (create_beneficiary): the button, and the form it opens. The form is the edit form, empty.
    add: {
      label:        'New beneficiary',
      title:        'New beneficiary',
      hint:         'Only the name is needed. The rest can be set now or later.',
      save_label:   'Add beneficiary',
      cancel_label: 'Cancel',
      placeholder:  'Name',
      button:       'Add',
      form:         { beneficiary_value: '', relationship_key: '', is_dependent: '', is_household: '', birth_year: '', notes: '' },
    },
    limits:           textLimits_(),
    rows:             rows,
  };
}
