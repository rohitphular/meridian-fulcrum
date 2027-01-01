// =============================================================================
// LEDGER — Payees: each payee's all-time figures (from the payee-totals
// report) and the Payees screen's payload (view_payees). Reads only; the
// changes are in payees-core.gs.
// =============================================================================

// ── All-time figures ──────────────────────────────────────────────────────────

// Each payee's figures over the whole history, from the payee-totals report:
//   { inUse, current, exact, byId, generated_at, payload }
//   byId[id] — { used, spent, received, first_on, last_on } as the report had
//              them when it was made, and `before`: { used, spent, received }
//              over the transactions dated before the report's cut-off.
// The report names every payee that was ever used, over as many rows as that
// takes. A payee that has since been merged away counts as the payee it was
// merged into, so the history follows the merge at once.
//   inUse   — older months have left the sheet and the whole report was read;
//             until then the sheet's own totals are the all-time ones.
//   current — the report was made at the sheet's own cut-off, so `before` is
//             exactly what the sheet no longer holds: all time is `before`
//             plus what the sheet holds now.
//   exact   — current, and in the display currency, so amounts can be added.
function payeeAllTime_() {
  const none = { inUse: false, current: false, exact: false, byId: {}, generated_at: '', payload: null };
  const cutoff = currentCutoff_();
  const report = cutoff === '' ? null : reportPages_(REPORT_PAYEES);
  if (report === null) return none;
  const columns = Array.isArray(report.payload.columns) ? report.payload.columns : [];
  const at = function(name) { return columns.indexOf(name); };
  const amount = function(values, name) { const found = at(name) === -1 ? null : reportAmount_(values[at(name)]); return found === null ? 0 : found; };
  const kept = mergedPayeeId_();
  const byId = {};
  report.rows.forEach(function(values) {
    if (!Array.isArray(values)) return;
    const id = textOf_(values[at('id')]), used = Number(values[at('used')]);
    const spent = reportAmount_(values[at('spent')]), received = reportAmount_(values[at('received')]);
    if (id === '' || !(used > 0) || spent === null || received === null) return;
    const usedBefore = at('used_before') === -1 ? 0 : Number(values[at('used_before')]);
    const entry = { used: used, spent: spent, received: received, first_on: dayText_(values[at('first_on')]), last_on: dayText_(values[at('last_on')]),
      before: { used: usedBefore > 0 ? usedBefore : 0, spent: amount(values, 'spent_before'), received: amount(values, 'received_before') } };
    const target = kept(id);
    if (!Object.prototype.hasOwnProperty.call(byId, target)) { byId[target] = entry; return; }
    const sum = byId[target];
    sum.used += entry.used; sum.spent = roundMoney_(sum.spent + entry.spent); sum.received = roundMoney_(sum.received + entry.received);
    if (entry.first_on !== '' && (sum.first_on === '' || entry.first_on < sum.first_on)) sum.first_on = entry.first_on;
    if (entry.last_on > sum.last_on) sum.last_on = entry.last_on;
    sum.before.used += entry.before.used;
    sum.before.spent = roundMoney_(sum.before.spent + entry.before.spent);
    sum.before.received = roundMoney_(sum.before.received + entry.before.received);
  });
  const current = at('used_before') !== -1 && textOf_(report.payload.cutoff) === cutoff;
  const exact = current && !reportCurrency_(report.payload, settingValue_('display_currency')).mismatch;
  return { inUse: true, current: current, exact: exact, byId: byId, generated_at: report.generated_at, payload: report.payload };
}

// How many of a payee's transactions are no longer in the sheet. `inSheet` is
// how many the sheet holds now. Exactly the report's count before the cut-off
// when the report is current; else what the report counted beyond the sheet.
function payeeOlderUses_(allTime, id, inSheet) {
  const entry = Object.prototype.hasOwnProperty.call(allTime.byId, id) ? allTime.byId[id] : null;
  if (entry === null) return 0;
  return allTime.current ? entry.before.used : Math.max(0, entry.used - inSheet);
}

// Whether a payee has history the sheet no longer holds, as far as can be
// known. Before any cut-off the sheet holds everything. With a cut-off and no
// report made at it, nothing can be shown either way, so the answer is yes:
// a payee is then retired, never removed.
function payeeHasHistory_(allTime, id) {
  if (currentCutoff_() === '') return false;
  if (!allTime.current) return true;
  return payeeOlderUses_(allTime, id, 0) > 0;
}

// ── view_payees ───────────────────────────────────────────────────────────────

// One summary card: spending added up by a label, largest first. Nothing is
// dropped: a payee with the attribute empty counts under "Not set", and rows
// past `limit` are added up in one last row.
function payeeCard_(key, title, groups, total, money, display, limit) {
  let rows = Object.keys(groups).filter(function(label) { return groups[label] > 0; })
    .map(function(label) { return { label: label, amount: groups[label], unset: label === PAYEE_NOT_SET }; })
    .sort(function(a, b) { return b.amount - a.amount || a.label.localeCompare(b.label); });
  if (limit !== undefined && rows.length > limit) {
    // "Not set" is always named, never folded into the rest.
    const kept = rows.filter(function(row, i) { return i < limit || row.unset; });
    const rest = rows.filter(function(row) { return kept.indexOf(row) === -1; });
    const other = rest.reduce(function(sum, row) { return sum + row.amount; }, 0);
    rows = kept.concat(rest.length === 0 ? [] : [{ label: PAYEE_OTHER_PLACES, amount: other, unset: false }]);
  }
  return {
    key: key, title: title, empty_text: 'No spending with a payee yet.',
    rows: rows.map(function(row) {
      return { label: row.label, unset: row.unset, amount: amountText_(row.amount), amount_text: money(row.amount, display, 0),
        share_text: total > 0 ? Math.round(row.amount / total * 100) + '%' : '' };
    }),
  };
}

// The Payees screen: three summaries of spending (by type, by place, online
// and in person) over every payee, and the list, most spent first. `q` narrows
// the list by name (normalised, so punctuation and capitals do not matter);
// `unset_only` keeps payees with no type. A payee's own total covers every
// transaction in the sheet, each converted at the rate on its own date; the
// summaries, and the line under a total, cover all time once a report says
// what has left the sheet.
// Not cached: the totals depend on the rates and the display currency.
function viewPayees_(params) {
  const display = settingValue_('display_currency');
  const money = moneyFormatter_();
  const categories = categoryIndex_();
  const accountOf = {};
  readAccounts_().forEach(function(row) { accountOf[String(row.id)] = row; });
  const types = payeeTypes_(), channels = payeeChannels_();
  const payees = readPayees_();
  const projectNames = projectNames_();
  // The people a payee can be: the ones in use, and a retired one a payee still names.
  const linked = {};
  payees.forEach(function(row) { linked[textOf_(row.beneficiary_key)] = true; });
  const beneficiaryName = {};
  const beneficiaries = [{ value: '', label: PAYEE_NOT_SET }];
  // What a new payee can be given: only what is in use now.
  const newBeneficiaries = [{ value: '', label: PAYEE_NOT_SET }], newDebts = [{ value: '', label: PAYEE_NOT_SET }];
  bySortOrder_(readLookup_('beneficiaries')).forEach(function(row) {
    const key = textOf_(row.beneficiary_key);
    beneficiaryName[key] = textOf_(row.beneficiary_value);
    if (isActive_(row)) { beneficiaries.push({ value: key, label: beneficiaryName[key] }); newBeneficiaries.push({ value: key, label: beneficiaryName[key] }); }
    else if (linked[key] === true) beneficiaries.push({ value: key, label: beneficiaryName[key] + ' (retired)' });
  });
  // The debts a payee's interest and fees can belong to: the open ones, and a
  // closed one a payee still names.
  const linkedDebt = {};
  payees.forEach(function(row) { linkedDebt[textOf_(row.linked_account_id)] = true; });
  const debts = [{ value: '', label: PAYEE_NOT_SET }];
  Object.keys(accountOf).map(function(id) { return accountOf[id]; }).filter(function(account) {
    return accountTypeKey_(account) === LIABILITY_TYPE && (isActive_(account) || linkedDebt[String(account.id)] === true);
  }).sort(function(a, b) {
    return textOf_(a.name).toLowerCase().localeCompare(textOf_(b.name).toLowerCase());
  }).forEach(function(account) {
    debts.push({ value: String(account.id), label: textOf_(account.name) + (isActive_(account) ? '' : ' (closed)') });
    if (isActive_(account)) newDebts.push({ value: String(account.id), label: textOf_(account.name) });
  });

  const noRate = {};
  // Each row is rounded to the penny before it is added, as on Home.
  const inDisplay = function(amount, account, day) {
    if (account === undefined) return null;
    const currency = textOf_(account.currency_code);
    try { return roundMoney_(convert_(amount, currency, display, day)); }
    catch (error) { if (error.message !== 'no_rate') throw error; noRate[currency] = true; return null; }
  };

  const stats = {};
  liveRows_(readTransactions_()).forEach(function(row) {
    const id = textOf_(row.payee_id);
    if (id === '') return;
    if (!Object.prototype.hasOwnProperty.call(stats, id)) stats[id] = { used: 0, spent: 0, received: 0, lastDay: '', firstDay: '' };
    const entry = stats[id];
    const key = textOf_(row.subcategory_key);
    const kind = Object.prototype.hasOwnProperty.call(categories, key) ? textOf_(categories[key].kind_key) : '';
    const day = wallTimeText_(row.occurred_at).slice(0, 10);
    entry.used++;
    if (day > entry.lastDay) entry.lastDay = day;
    if (day !== '' && (entry.firstDay === '' || day < entry.firstDay)) entry.firstDay = day;
    if (kind === SPENDING_KIND) {
      const amount = inDisplay(Number(row.from_amount) || 0, accountOf[String(row.from_account_id)], day);
      if (amount !== null) entry.spent += amount;
    }
    if (kind === INCOME_KIND) {
      const amount = inDisplay(Number(row.to_amount) || 0, accountOf[String(row.to_account_id)], day);
      if (amount !== null) entry.received += amount;
    }
  });
  // How many recurring transactions name each payee: one that is expected
  // again is in use, even before its first transaction.
  const recurringUses = {};
  readRecurring_().forEach(function(row) {
    const id = textOf_(row.payee_id);
    if (id !== '') recurringUses[id] = (recurringUses[id] || 0) + 1;
  });
  // All-time figures beside the sheet's own, once the sheet is a window.
  const allTime = payeeAllTime_();
  const reportAge = reportAge_(allTime.generated_at, todayText_());
  const reportCurrency = allTime.inUse ? reportCurrency_(allTime.payload, display) : { code: display, mismatch: false, text: '' };
  const cutoff = currentCutoff_();
  const statOf = function(row) {
    const id = String(row.id);
    return Object.prototype.hasOwnProperty.call(stats, id) ? stats[id] : { used: 0, spent: 0, received: 0, lastDay: '', firstDay: '' };
  };
  // A payee over the whole history, or null when there is nothing beyond the
  // sheet to say. With a report made at the sheet's own cut-off and in the
  // display currency: what the report has before the cut-off plus what the
  // sheet holds now, so a transaction added today counts at once. Otherwise
  // the report's own line, as of the day it was made.
  const allOf = function(row, stat) {
    const id = String(row.id);
    const entry = Object.prototype.hasOwnProperty.call(allTime.byId, id) ? allTime.byId[id] : null;
    if (!allTime.exact) return entry;
    const before = entry === null ? { used: 0, spent: 0, received: 0 } : entry.before;
    if (before.used + stat.used === 0) return null;
    // The first day is the report's when anything is before the cut-off. The
    // last day is the sheet's; with nothing in the sheet, the report's when
    // that is before the cut-off.
    const first = before.used > 0 ? entry.first_on : stat.firstDay;
    const last = stat.used > 0 ? stat.lastDay : entry !== null && entry.last_on < cutoff ? entry.last_on : '';
    return { used: before.used + stat.used, spent: roundMoney_(before.spent + stat.spent), received: roundMoney_(before.received + stat.received), first_on: first, last_on: last };
  };

  // The summaries are of every payee, whatever the list is narrowed to. They
  // cover all time once the sheet is a window and a report has been read.
  const byType = {}, byPlace = {}, byChannel = {};
  // How many payees stand under each label (0.55), for the views' tables.
  const counts = { type: {}, place: {}, channel: {} };
  const countIn = function(groups, label) { groups[label] = (groups[label] || 0) + 1; };
  let total = 0;
  const addTo = function(groups, label, amount) { groups[label] = (groups[label] || 0) + amount; };
  const cardCode = allTime.inUse ? reportCurrency.code : display;
  payees.forEach(function(row) {
    const all = allTime.inUse ? allOf(row, statOf(row)) : null;
    const spent = allTime.inUse ? (all === null ? 0 : all.spent) : statOf(row).spent;
    total += spent;
    const typeLabel = textOf_(row.payee_type_key) === '' ? PAYEE_NOT_SET : labelOf_(types, textOf_(row.payee_type_key));
    const placeLabel = textOf_(row.area) === '' ? PAYEE_NOT_SET : textOf_(row.area);
    const channelLabel = textOf_(row.channel) === '' ? PAYEE_NOT_SET : labelOf_(channels, textOf_(row.channel));
    addTo(byType, typeLabel, spent);
    addTo(byPlace, placeLabel, spent);
    addTo(byChannel, channelLabel, spent);
    if (spent > 0) { countIn(counts.type, typeLabel); countIn(counts.place, placeLabel); countIn(counts.channel, channelLabel); }
  });

  const search = textOf_(params.q);
  const needle = normalise_(search);
  const unsetOnly = textOf_(params.unset_only) === 'true';
  const filtered = needle !== '' || unsetOnly;
  const unsetCount = payees.filter(function(row) { return textOf_(row.payee_type_key) === ''; }).length;
  const targets = payees.filter(isActive_).map(function(row) { return { id: String(row.id), name: textOf_(row.name) }; })
    .sort(function(a, b) { return a.name.toLowerCase().localeCompare(b.name.toLowerCase()); });

  const rows = payees.filter(function(row) {
    if (unsetOnly && textOf_(row.payee_type_key) !== '') return false;
    return needle === '' || normalise_(row.name).indexOf(needle) !== -1;
  }).map(function(row) { return { row: row, stat: statOf(row) }; }).sort(function(a, b) {
    return b.stat.spent - a.stat.spent || b.stat.received - a.stat.received
      || textOf_(a.row.name).toLowerCase().localeCompare(textOf_(b.row.name).toLowerCase());
  }).map(function(entry) {
    const row = entry.row, stat = entry.stat;
    const name = textOf_(row.name);
    const active = isActive_(row);
    const typeKey = textOf_(row.payee_type_key), channel = textOf_(row.channel), area = textOf_(row.area);
    const person = textOf_(row.beneficiary_key);
    const spent = roundMoney_(stat.spent), received = roundMoney_(stat.received);
    const account = textOf_(row.linked_account_id) === '' ? undefined : accountOf[textOf_(row.linked_account_id)];
    const uses = countText_(stat.used, 'transaction', 'transactions');
    const expected = recurringUses[String(row.id)] || 0;
    const all = allOf(row, stat);
    const older = payeeOlderUses_(allTime, String(row.id), stat.used);
    const unused = stat.used === 0 && expected === 0 && all === null && !payeeHasHistory_(allTime, String(row.id));
    const everUsed = countText_(stat.used + older, 'transaction', 'transactions');
    // Said only when the whole history differs from what the sheet holds.
    const more = all !== null && (reportCurrency.mismatch || all.used !== stat.used || all.spent !== spent || all.received !== received);
    const actions = [{ key: 'edit', label: 'Edit', icon: 'pencil' }];
    if (targets.some(function(target) { return target.id !== String(row.id); })) actions.push({ key: 'merge', label: 'Merge', icon: 'merge' });
    actions.push.apply(actions, payeeLinks_(String(row.id), spent === 0 && received > 0));
    if (unused) actions.push({ key: 'retire', label: 'Remove', icon: 'trash' });
    else if (active) actions.push({ key: 'retire', label: 'Retire', icon: 'stop' });
    return {
      id:          String(row.id),
      updated_at:  isoText_(row.updated_at),
      name:        name,
      icon:        payeeIcon_(typeKey),
      is_active:   active,
      flags:       active ? [] : [screenBadge_('Retired', 'neutral')],
      // Type, channel, place, times used, last used: the muted line.
      line:        [typeKey === '' ? 'No type' : labelOf_(types, typeKey), channel === '' ? '' : labelOf_(channels, channel), area,
        stat.used === 0 ? (all === null ? 'not used' : 'nothing in the sheet') : 'used ' + (stat.used === 1 ? 'once' : stat.used + ' times'),
        stat.lastDay === '' ? '' : 'last ' + shortDay_(stat.lastDay),
        !more ? '' : 'all time: used ' + (all.used === 1 ? 'once' : all.used + ' times') + (all.first_on === '' ? '' : ', first ' + shortDay_(all.first_on)),
        expected === 0 ? '' : 'on ' + countText_(expected, 'recurring transaction', 'recurring transactions'),
        account === undefined ? '' : 'debt: ' + textOf_(account.name),
        // Paid directly to a beneficiary: the payee is one of the people you spend on.
        person === '' ? '' : 'paid directly to ' + (Object.prototype.hasOwnProperty.call(beneficiaryName, person) ? beneficiaryName[person] : person),
      ].filter(function(part) { return part !== ''; }).join(' \u00b7 '),
      // What a row shows: its type. The rest is said when it is pressed (1.0).
      short:       typeKey === '' ? 'No type' : labelOf_(types, typeKey),
      _unused:     unused,
      used:        stat.used,
      spent:       amountText_(spent),
      received:    amountText_(received),
      // Spent is the figure; what was received sits under it, or stands alone.
      amount_text: spent > 0 ? money(spent, display) : received > 0 ? '+' + money(received, display) : '',
      small_text:  spent > 0 && received > 0 ? '+' + money(received, display) + ' received' : spent > 0 ? '' : received > 0 ? 'received' : '',
      tone:        spent > 0 || received === 0 ? '' : 'pos',
      // The same payee over the whole history, from the report; null when the
      // report has no line for it. `amount_text` is spent, or what was
      // received when nothing was spent, in the report's currency; '' when
      // it would only repeat the sheet's own total.
      all_time:    all === null ? null : {
        used:        all.used,
        spent:       amountText_(all.spent),
        received:    amountText_(all.received),
        first_on:    all.first_on,
        last_on:     all.last_on,
        amount_text: !more ? '' : 'all time ' + (all.spent > 0 || all.received === 0 ? money(all.spent, reportCurrency.code) : '+' + money(all.received, reportCurrency.code)),
      },
      // The row in the columns of a wide window (0.46): what stands under each
      // heading, and what each heading sorts by. What the
      // columns do not say is in `facts`, said when the row is pressed (1.0).
      cells: {
        type:    typeKey === '' ? PAYEE_NOT_SET : labelOf_(types, typeKey),
        place:   area === '' ? PAYEE_DASH : area,
        channel: channel === '' ? PAYEE_DASH : labelOf_(channels, channel),
        used:    String(stat.used),
        last:    stat.lastDay === '' ? PAYEE_DASH : shortDay_(stat.lastDay),
      },
      // What the columns no longer say (0.55): shown when the row is opened, each with its label.
      facts: [
        { label: 'Place', text: area },
        { label: 'Channel', text: channel === '' ? '' : labelOf_(channels, channel) },
        { label: 'Used', text: stat.used === 0 ? 'Not used' : stat.used === 1 ? 'Once' : stat.used + ' times' },
        { label: 'First used', text: stat.firstDay === '' || stat.firstDay === stat.lastDay ? '' : shortDay_(stat.firstDay) },
        { label: 'Last used', text: stat.lastDay === '' ? '' : shortDay_(stat.lastDay) },
        { label: 'Recurring', text: expected === 0 ? '' : countText_(expected, 'transaction', 'transactions') },
        { label: 'All time', text: !more ? '' : (all.used === 1 ? 'once' : all.used + ' times') + (all.first_on === '' ? '' : ', first ' + shortDay_(all.first_on)) },
      ].filter(function(fact) { return fact.text !== ''; }).concat(person === '' ? [] : [{ label: 'Paid directly to', text: Object.prototype.hasOwnProperty.call(beneficiaryName, person) ? beneficiaryName[person] : person }])
        .concat(account === undefined ? [] : [{ label: 'Interest and fees', text: textOf_(account.name) }])
        .concat(Object.prototype.hasOwnProperty.call(projectNames, textOf_(row.project_id)) ? [{ label: 'Project', text: projectNames[textOf_(row.project_id)] }] : []),
      sort: { payee: name.toLowerCase(), type: typeKey === '' ? null : labelOf_(types, typeKey).toLowerCase(), place: area === '' ? null : area.toLowerCase(),
        channel: channel === '' ? null : labelOf_(channels, channel).toLowerCase(), used: stat.used, last: stat.lastDay === '' ? null : stat.lastDay,
        total: spent > 0 ? spent : received > 0 ? received : null },
      form:        { name: name, payee_type_key: typeKey, channel: channel, area: area, beneficiary_key: person, linked_account_id: account === undefined ? '' : String(account.id), project_id: textOf_(row.project_id) },
      actions:     actions,
      // Every transaction that names the payee, the ones Postgres alone holds included.
      merge:       { label: 'Merge ' + everUsed, note: older === 0
        ? uses + ' will move to the payee you choose, and ' + name + ' is removed. This cannot be undone.'
        : everUsed + ' will move to the payee you choose: ' + stat.used + ' in the sheet now, and ' + older + ' no longer in the sheet at the next sync. '
          + name + ' is removed. This cannot be undone.' },
      retire:      unused
        ? { ask: 'Remove ' + name + '? It was never used.', yes: 'Yes, remove' }
        // One that a recurring transaction still names says so: confirming that one brings the payee back.
        : { ask: 'Retire ' + name + '? It stops being suggested when you add a transaction; its history stays.'
            + (expected === 0 ? '' : ' ' + countText_(expected, 'recurring transaction still names', 'recurring transactions still name') + ' it, and confirming '
              + (expected === 1 ? 'that' : 'one of those') + ' brings it back: change the payee on Recurring first if it should stay retired.'),
          yes: 'Yes, retire' },
    };
  });

  const missing = Object.keys(noRate);
  // What the sheet holds was spent with a payee, over all of them: a summary figure, in whole units.
  let sheetSpent = 0;
  payees.forEach(function(row) { sheetSpent += statOf(row).spent; });
  const covers = cutoff === '' ? 'Totals cover everything recorded.'
    : allTime.inUse ? 'Totals cover the months in the sheet; all-time totals come from the report generated ' + reportAge.generated_day_text + '.'
    : 'Totals cover the months in the sheet.';
  const reportNote = payees.length === 0 ? ''
    : allTime.inUse ? [reportAge.old_text, reportCurrency.text].filter(function(part) { return part !== ''; }).join(' ')
    : cutoff !== '' ? 'All-time totals appear after the next sync.'
    : readReports_().count === 0 ? 'All-time figures appear after the first sync.' : '';
  // What the sums cover, once the sheet is a window: said of the three together behind the disclosure, and of
  // each one under its own finding (0.55).
  const coversOf = function(subject) {
    return payees.length === 0 || cutoff === '' ? ''
      : !allTime.inUse ? subject + ' the months in the sheet.'
      : allTime.exact ? subject + ' all time.'
      : subject + ' all time up to the report generated ' + reportAge.generated_day_text + '.';
  };
  const cardsNote = coversOf('The three summaries cover');
  const cards = [
    payeeCard_('type', 'Spending by payee type', byType, total, money, cardCode),
    payeeCard_('place', 'Spending by place', byPlace, total, money, cardCode, PAYEE_PLACES_SHOWN),
    payeeCard_('channel', 'Online and in person', byChannel, total, money, cardCode),
  ];
  // What the screen can show, one thing at a time (0.55, payees-views.gs).
  const shown = payeeViews_(cards, counts, unsetCount, coversOf('These figures cover'));
  return {
    ok: true,
    data: {
      display_currency: display,
      title:       'Payees',
      show:        shown.show,
      views:       shown.views,
      form_words:  payeeFormWords_(),
      count:       payees.length,
      // One line of facts (0.46): how many, and what was spent with them. Once older months have left the sheet the
      // figure would be part of the story only, so the line is the count.
      summary:     payees.length === 0 ? '' : screenFacts_([countText_(payees.length, 'payee', 'payees'), cutoff === '' && roundMoney_(sheetSpent) > 0 ? money(sheetSpent, display, 0) + ' spent' : '']),
      // What the totals cover, behind the disclosure; a report that is old or
      // in another currency is still a warning on the page (`report`).
      // What the totals cover, as the disclosure says it.
      covers_text: payees.length === 0 ? '' : covers,
      how:         screenHow_(payees.length === 0 ? [] : [covers, 'A payee\u2019s total is what was spent with it; what it paid you is shown as received.', allTime.inUse ? '' : reportNote, cardsNote]),
      // The list in columns on a wide window; a heading sorts by its column.
      columns: [
        // The essentials (0.55): place, channel and how often are in the opened row (`facts`).
        screenColumn_('payee', 'Payee', { sort: true }), screenColumn_('type', 'Type', { sort: true }), screenColumn_('last', 'Last used', { sort: true }),
        screenColumn_('total', 'Spent', { numeric: true, sort: true }), screenColumn_('actions', 'Actions', { kind: 'actions' }),
      ],
      // What to know about the all-time figures: where they are when there are
      // none yet, that the report is old, or that it is in another currency.
      report: {
        exists: allTime.inUse,
        old:    allTime.inUse && reportAge.old,
        note:   reportNote,
      },
      note:        missing.length === 0 ? '' : 'There is no exchange rate for ' + missing.join(', ') + ' on some dates, so those amounts are left out of the totals.',
      // What the three summaries cover, once the sheet is a window.
      cards_note:  cardsNote,
      cards: cards,
      filtered:     filtered,
      filter:       { q: search, unset_only: unsetOnly },
      search_label: 'Search payees',
      // What a heading that sorts says to a screen reader: what it does, and which way the list is in order now (0.50).
      sort_words:   { label: 'Sort by', up: 'ascending', down: 'descending' },
      limits:       textLimits_(),
      unset:        { label: 'No type set (' + unsetCount + ')', count: unsetCount },
      empty_text:   filtered ? 'No payee matches.' : 'No payees yet. Add one here, or type a name in the Payee field when you add a transaction.',
      // Opens Import on a file of payees (import-types.gs), since 0.40.
      import_action: importEntry_('payees'),
      // Adding a payee here (create_payee): the button, and the form it opens.
      // The form is the edit form, empty; its lists of people and debts hold
      // only what is in use now.
      add: {
        label:         'New payee',
        title:         'New payee',
        hint:          'Only the name is needed. The rest can be set now or later.',
        save_label:    'Add payee',
        cancel_label:  'Cancel',
        form:          blankPayee_(),
        beneficiaries: newBeneficiaries,
        debts:         newDebts,
      },
      // The edit form's lists, each starting with "Not set".
      types:        [{ value: '', label: PAYEE_NOT_SET }].concat(types.map(function(type) { return { value: type.value, label: type.label }; })),
      channels:     [{ value: '', label: PAYEE_NOT_SET }].concat(channels),
      beneficiaries: beneficiaries,
      beneficiary_label: 'Paid directly to',
      beneficiary_hint:  'Set when this payee is one of the people you spend on.',
      debts:        debts,
      debt_label:   'Interest and fees belong to',
      debt_hint:    'Set on a lender whose interest or fees leave your bank. Debts then counts them against that debt.',
      project:      projectChoice_(PROJECT_HINTS.payee),
      area_placeholder: 'No single place',
      merge_targets: targets,
      // In two groups (1.0): the ones in use, and under them the ones nothing names yet, closed. None where there is one group alone, or a search.
      groups:       payeeGroups_(rows, filtered),
      rows:         rows,
    },
  };
}

function payeeGroups_(rows, filtered) {
  const unused = rows.filter(function(row) { return row._unused; }).map(function(row) { return row.id; });
  const used = rows.filter(function(row) { return !row._unused; }).map(function(row) { return row.id; });
  rows.forEach(function(row) { delete row._unused; });
  if (filtered || used.length === 0 || unused.length === 0) return null;
  return [{ key: 'used', title: 'In use', count_text: String(used.length), open: true, rows: used }, { key: 'unused', title: 'Not used yet', count_text: String(unused.length), open: false, rows: unused }];
}
