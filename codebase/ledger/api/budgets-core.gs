// =============================================================================
// LEDGER — Budgets: set, change or remove a monthly target (set_budget), and
// the Budget screen's payload (view_budget): spending against target for one
// month, how much of the month has gone, and spending by beneficiary.
// =============================================================================

function budgetsSheet_() {
  return getOrCreateSheet(BUDGETS_SHEET, BUDGET_COLUMNS, { keyColumns: BUDGET_KEY_COLUMNS });
}

// 'yyyy-MM' of a start_month or end_month cell, '' when it is empty. Sheets
// may hand the cell back as a Date; a month typed as 2026-10 is read as well.
function budgetMonth_(value) {
  if (Object.prototype.toString.call(value) !== '[object Date]' && isMonth_(value)) return textOf_(value);
  return dayText_(value).slice(0, 7);
}

// Live budget rows with their months read: { row, key, start, end }.
function readBudgets_(sheet) {
  return liveRows_(sheetToObjects(sheet)).map(function(row) {
    return { row: row, key: textOf_(row.subcategory_key), start: budgetMonth_(row.start_month), end: budgetMonth_(row.end_month) };
  }).filter(function(budget) { return budget.key !== '' && budget.start !== ''; });
}

// Whether a budget applies to `month`.
function budgetCovers_(budget, month) {
  return budget.start <= month && (budget.end === '' || budget.end >= month);
}

// The month before 'yyyy-MM'.
function previousMonth_(month) {
  const year = Number(month.slice(0, 4)), number = Number(month.slice(5, 7));
  return number === 1 ? (year - 1) + '-12' : year + '-' + twoDigits_(number - 1);
}

// A whole amount without pennies, any other with them: '£250', '£12.40'. For
// an amount inside a sentence (the disclosure, a message) only: a row's amount
// always has two decimals and a summary figure none (app-screen.gs, 0.46).
function budgetMoney_(money, amount, currency) {
  return money(amount, currency, Number.isInteger(roundMoney_(amount)) ? 0 : MONEY_DECIMALS);
}

// The active spending subcategories a target can be set on, grouped by
// category in list order: [{ label, options: [{ value, label }] }].
// `categories` are the active category rows in sort order (get_options).
function budgetGroups_(categories) {
  const groups = [];
  const byKey = {};
  categories.forEach(function(row) {
    if (textOf_(row.kind_key) !== SPENDING_KIND) return;
    const key = textOf_(row.category_key);
    if (!Object.prototype.hasOwnProperty.call(byKey, key)) {
      byKey[key] = { label: textOf_(row.category_value), options: [] };
      groups.push(byKey[key]);
    }
    byKey[key].options.push({ value: textOf_(row.subcategory_key), label: textOf_(row.subcategory_value) });
  });
  return groups;
}

// ── set_budget ────────────────────────────────────────────────────────────────

// Sets the target of one subcategory from `month` on; an empty amount removes
// it from that month on (placeTarget_ in budgets-change.gs has the rule).
// The amount is in the display currency of the moment it is set. `notes`
// (0.62) is what is written about the target: not sent, they stay as they are.
function setBudget_(body) {
  if (!isMonth_(body.month)) return { ok: false, error: 'budget_month_invalid' };
  const month = textOf_(body.month);
  const range = dayOutOfRange_(month + '-01');
  if (range !== null) return range;
  const key = textOf_(body.subcategory_key);
  const categories = categoryIndex_();
  const category = key !== '' && Object.prototype.hasOwnProperty.call(categories, key) ? categories[key] : null;
  if (category === null || !isActive_(category) || textOf_(category.kind_key) !== SPENDING_KIND) return { ok: false, error: 'budget_subcategory_invalid' };
  const removing = textOf_(body.amount) === '';
  const typed = removing ? null : moneyField_(body.amount, 'budget_amount_invalid');
  if (!removing && typed.ok !== true) return typed;
  if (!removing && typed.value < 0) return { ok: false, error: 'budget_amount_invalid' };
  const amount = removing ? null : typed.value;
  const notes = body.notes === undefined ? undefined : textOf_(body.notes);
  const long = textTooLong_(notes, TEXT_LIMITS.notes, 'The notes');
  if (long !== null) return long;

  // Every check has passed.
  const display = settingValue_('display_currency');
  const sheet = budgetsSheet_();
  const targets = readBudgets_(sheet);
  const placed = placeTarget_(targets, key, month, amount, display, notes);
  storeTargets_(sheet, targets);
  const action = placed.action, next = placed.next, until = placed.until;
  const name = textOf_(category.subcategory_value);
  const monthLabel = monthOption_(month).label;
  console.log('setBudget_: action=' + action + ' month=' + month);

  const money = moneyFormatter_();
  const message = action === 'none' ? name + ' had no target in ' + monthLabel + '.'
    : removing ? 'Target removed for ' + name + ' from ' + monthLabel + '.'
    : 'Target for ' + name + ' is ' + budgetMoney_(money, amount, display) + ' a month from ' + monthLabel
      + (until === '' ? '.' : (until === month ? ' only' : ' to ' + monthOption_(until).label) + ': ' + monthOption_(next).label + ' already has its own.');
  return { ok: true, data: { subcategory_key: key, month: month, amount: removing ? '' : amountText_(amount), message: message } };
}

// ── view_budget ───────────────────────────────────────────────────────────────

// Spending against target for one month, in the display currency.
//   spent   — spending in the subcategory, each transaction converted at the
//             rate on its own day and rounded to the penny, as on Home
//   target  — the row in force for the month, converted at today's rate
//   left    — target − spent; over when spent > target
//   pace    — the share of the month gone: 1 for a past month, 0 for a future
//             one, day ÷ days in the month for this one (home timezone)
//   shown   — subcategories with spending in the month or a target in force
//   by beneficiary — each spending transaction's amount × each share
// A category's target is the sum of its subcategories' targets and is empty
// only when none has one; with a target, its line counts the spending of the
// subcategories that have one, and says the rest beside it (`line` below). What a
// subcategory is counted at is its target, or its bills when they are more or it
// has no target, so the list adds up to the budget of the plan (budgetPlan_).
// Not cached: it depends on today and on the rates.
function viewBudget_(params) {
  const display = settingValue_('display_currency');
  const month = isMonth_(params.month) ? textOf_(params.month) : currentMonth_();
  const today = todayText_();
  const money = moneyFormatter_();
  const tidy = function(amount) { return budgetMoney_(money, amount, display); };
  // A row's amount: always two decimals, so a column never mixes precisions (0.46).
  const exact = function(amount) { return money(amount, display); };
  // A summary figure: whole units.
  const whole = function(amount) { return money(amount, display, 0); };
  const round = function(amount) { return Math.abs(amount) > 0 && Math.abs(amount) < 1 ? exact(amount) : whole(amount); };
  const categories = categoryIndex_(), icons = categoryIcons_(categories);
  const accountOf = {};
  readAccounts_().forEach(function(row) { accountOf[String(row.id)] = row; });

  const noRate = {};
  // An amount in the display currency at the rate on `day`, to the penny;
  // null (and the currency remembered for the note) when there is no rate.
  const exchange = function(amount, currency, day) {
    try { return roundMoney_(convert_(Number(amount) || 0, currency, display, day)); }
    catch (error) { if (error.message !== 'no_rate') throw error; noRate[currency] = true; return null; }
  };

  // The month's spending: per subcategory, per beneficiary, and by necessity.
  const beneficiaries = readLookup_('beneficiaries');
  const selfKey = selfKey_(beneficiaries);
  const spentOf = {}, spentBy = {};
  let spending = 0, essential = 0, discretionary = 0;
  liveRows_(readTransactions_()).forEach(function(row) {
    const at = wallTimeText_(row.occurred_at);
    if (at.slice(0, 7) !== month) return;
    const key = textOf_(row.subcategory_key);
    const category = Object.prototype.hasOwnProperty.call(categories, key) ? categories[key] : null;
    if (category === null || textOf_(category.kind_key) !== SPENDING_KIND) return;
    const account = Object.prototype.hasOwnProperty.call(accountOf, String(row.from_account_id)) ? accountOf[String(row.from_account_id)] : null;
    const amount = account === null ? 0 : (exchange(row.from_amount, textOf_(account.currency_code), at.slice(0, 10)) || 0);
    spentOf[key] = (spentOf[key] || 0) + amount;
    spending += amount;
    if (textOf_(category.necessity) === BUDGET_ESSENTIAL) essential += amount;
    if (textOf_(category.necessity) === BUDGET_DISCRETIONARY) discretionary += amount;
    const split = splitOf_(row, SPENDING_KIND, selfKey);
    beneficiaryAmounts_(amount, split).forEach(function(part, i) {
      const who = split[i].beneficiary_key;
      spentBy[who] = (spentBy[who] || 0) + part;
    });
  });
  spending = roundMoney_(spending); essential = roundMoney_(essential); discretionary = roundMoney_(discretionary);

  // The targets in force this month, at today's rate.
  const budgets = readBudgets_(budgetsSheet_());
  const targetOf = {}, targetFields = {}, notesOf = {};
  budgets.forEach(function(budget) {
    if (!budgetCovers_(budget, month)) return;
    const target = exchange(roundMoney_(Number(budget.row.amount) || 0), textOf_(budget.row.currency_code), today);
    if (textOf_(budget.row.notes) !== '') notesOf[budget.key] = textOf_(budget.row.notes);
    if (target !== null) { targetOf[budget.key] = target; targetFields[budget.key] = Number.isInteger(target) ? String(target) : amountText_(target); }
  });

  // The plan (budgets-plan.gs): what each subcategory is counted at, and the month's sum.
  const monthLabel = monthOption_(month).label;
  const extra = budgetExtra_(month, display, today, money, noRate);
  const found = budgetPlan_(month, monthLabel, targetOf, display, today, money, noRate, extra.amount), planned = found.planned, countedOf = found.countedOf;

  // Share of the month gone.
  const thisMonth = today.slice(0, 7);
  const daysInMonth = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  const pace = month < thisMonth ? 1 : month > thisMonth ? 0 : Number(today.slice(8, 10)) / daysInMonth;

  // One line of the list: a subcategory or a category. `target` null: none.
  // A line with a target is about one thing on both sides: what was spent
  // against that target, of the target, and what is left of it. For a
  // subcategory that is all its spending. A category's target is the sum of
  // its subcategories' targets, so its line counts the spending of those
  // subcategories only (`against`); what its other subcategories spent has no
  // target to be measured by and is said beside it (`rest_text`), never mixed
  // into either half. A line with no target shows all that was spent.
  const line = function(key, name, shown, target, badge, against, notes) {
    const has = target !== null;
    const spent = has && against !== undefined ? against : shown;
    const rest = roundMoney_(shown - spent);
    const over = has && spent > target;
    // A target of nothing is full the moment anything is spent.
    const used = !has ? 0 : target > 0 ? Math.min(100, spent / target * 100) : spent > 0 ? 100 : 0;
    // With no target the bar is the line's share of the month's spending.
    const share = spending > 0 ? shown / spending * 100 : 0;
    const shareText = (share > 0 && share < 1 ? '<1' : String(Math.round(share))) + '% of spending';
    const restText = rest > 0 ? 'Another ' + exact(rest) + ' was spent here on subcategories with no target: ' + exact(shown) + ' in all.' : '';
    return {
      key:         key,
      name:        name,
      badge:       badge,
      spent:       amountText_(spent),
      spent_text:  exact(spent),
      has_target:  has,
      target:      has ? amountText_(target) : '',
      of_text:     has ? 'of ' + exact(target) : '',
      left:        has ? amountText_(target - spent) : '',
      left_text:   !has ? '' : over ? exact(spent - target) + ' over' : exact(target - spent) + ' left',
      over:        over,
      // Everything spent on the line, and the part of it no target covers.
      total:       amountText_(shown),
      total_text:  exact(shown),
      rest:        amountText_(rest),
      rest_text:   restText,
      bar_percent: !has ? '' : used.toFixed(2),
      // The line as a row of the table (0.46): its line on a phone, its cells
      // under the headings of a wide window, and its bar at every width.
      // One short fact under the name, and what ends the row on a phone (0.99). Under a unit the pennies are said.
      short:       has ? exact(spent) + ' of ' + exact(target) : shareText,
      end_text:    !has ? round(shown) : over ? round(spent - target) + ' over' : round(target - spent) + ' left',
      line:        has ? exact(spent) + ' of ' + exact(target) + ' \u00b7 ' + (over ? exact(spent - target) + ' over' : exact(target - spent) + ' left') : exact(shown) + ' \u00b7 ' + shareText,
      cells: {
        // A subcategory says its target's notes here (0.62), a category what no target covers.
        detail: notes === undefined ? restText : notes,
        target: has ? exact(target) : BUDGET_DASH,
        spent:  exact(spent),
        left:   !has ? BUDGET_DASH : over ? { text: exact(spent - target) + ' over', tone: 'danger' } : exact(target - spent),
      },
      bar:         has ? screenBar_(used, over ? 'over' : '', 'Share of the target spent; the line is how much of the month has gone', (pace * 100).toFixed(2))
                       : screenBar_(share, 'share', shareText),
    };
  };

  // Categories in list order, each with the subcategories that have spending
  // or a target; retired subcategories included, since history is history.
  const groups = [];
  const groupOf = {};
  let lines = 0, targetTotal = 0, targetSpent = 0;
  bySortOrder_(Object.keys(categories).map(function(key) { return categories[key]; })).forEach(function(row) {
    const key = textOf_(row.subcategory_key);
    const hasSpending = Object.prototype.hasOwnProperty.call(spentOf, key);
    const hasTarget = Object.prototype.hasOwnProperty.call(countedOf, key);
    if (textOf_(row.kind_key) !== SPENDING_KIND || (!hasSpending && !hasTarget)) return;
    const categoryKey = textOf_(row.category_key);
    if (!Object.prototype.hasOwnProperty.call(groupOf, categoryKey)) {
      groupOf[categoryKey] = { key: categoryKey, name: textOf_(row.category_value), spent: 0, targeted: 0, target: null, bills: 0, rows: [] };
      groups.push(groupOf[categoryKey]);
    }
    const group = groupOf[categoryKey];
    const spent = roundMoney_(hasSpending ? spentOf[key] : 0);
    group.spent += spent;
    if (hasTarget) { group.target = (group.target === null ? 0 : group.target) + countedOf[key]; group.targeted += spent; }
    // Under its name: the bills in it, then the target's notes. A target that the bills are over, or that is not set, is said with them.
    const billed = Object.prototype.hasOwnProperty.call(found.billsOf, key) ? found.billsOf[key] : 0, own = Object.prototype.hasOwnProperty.call(targetOf, key);
    group.bills += billed;
    group.rows.push(line(key, textOf_(row.subcategory_value), spent, hasTarget ? countedOf[key] : null,
      textOf_(row.necessity) === BUDGET_DISCRETIONARY ? 'Discretionary' : '', undefined, screenFacts_([
        billed > 0 ? budgetBillsText_(found.plan.bills[key], billed, exact) : '', billed > 0 && !own ? 'no target set' : billed > 0 && billed > targetOf[key] ? 'your target is ' + exact(targetOf[key]) : '',
        Object.prototype.hasOwnProperty.call(notesOf, key) ? notesOf[key] : ''])));
    if (hasTarget) { targetTotal += countedOf[key]; targetSpent += spent; }
    lines++;
  });

  // By beneficiary: largest first, with the share of all spending.
  const names = beneficiaryNames_(beneficiaries);
  const relationOf = {};
  beneficiaries.forEach(function(row) { relationOf[textOf_(row.beneficiary_key)] = textOf_(row.relationship_key); });
  const people = Object.keys(spentBy).map(function(key) {
    return { key: key, name: Object.prototype.hasOwnProperty.call(names, key) ? names[key] : key, amount: roundMoney_(spentBy[key]),
      relationship: Object.prototype.hasOwnProperty.call(relationOf, key) ? relationOf[key] : '' };
  }).filter(function(person) { return person.amount > 0; })
    .sort(function(a, b) { return b.amount - a.amount || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0); });

  const debts = budgetDebts_(found.plan, extra, exact, whole, pace, function(amount, currency) { return exchange(amount, currency, today) || 0; });
  const missing = Object.keys(noRate);
  const anyTarget = Object.keys(targetOf).length > 0, anyBudget = Object.keys(countedOf).length > 0;
  targetTotal = roundMoney_(targetTotal); targetSpent = roundMoney_(targetSpent);
  const dayOfMonth = month === thisMonth ? Number(today.slice(8, 10)) : month < thisMonth ? daysInMonth : 0;
  const percentText = function(share) { return (share > 0 && share < 1 ? '<1' : String(Math.round(share))) + '%'; };
  const ofSpending = function(amount) { return spending > 0 ? amount / spending * 100 : 0; };
  // The strip (1.20): the plan as the sum it is. With nothing planned it is what was spent and how far the month has
  // gone; a month with neither has no figures: the screen is its form and the sentence that says how to start.
  const bare = groups.length === 0;
  const monthGone = 'day ' + dayOfMonth + ' of ' + daysInMonth;
  const figures = !planned.show ? [
    explained_(screenStat_('spent', 'Spent', whole(spending), { amount: amountText_(spending), note: monthLabel }), budgetSpentInfo_(monthLabel)),
    screenStat_('targets', 'Targets', 'None', { note: 'set the first one above' }),
    screenStat_('pace', 'Month gone', percentText(pace * 100), { note: monthGone }),
  ] : [
    screenStat_('income', 'Income', whole(Number(planned.income)), { amount: planned.income, note: planned.has_figure ? 'expected in ' + monthLabel.split(' ')[0] : 'none expected yet' }),
    explained_(screenStat_('budget', '\u2212 Budget', whole(Number(planned.budget)), { amount: planned.budget, note: !anyBudget ? 'set the first target above' : Number(planned.bills) > 0 ? 'bills included' : 'your targets' }),
      budgetInfo_(anyBudget, monthLabel, found.over.length > 0 || Number(planned.budget) > Number(planned.targets))),
  ].concat(Number(planned.debts) > 0 ? [screenStat_('debts', '\u2212 Debt repayments', whole(Number(planned.debts)), { amount: planned.debts, note: extra.amount > 0 ? whole(extra.amount) + ' extra included' : 'from Recurring' })] : [])
    .concat([explained_(screenStat_('planned', '= ' + planned.title, planned.has_figure ? planned.text : BUDGET_DASH,
      { amount: planned.amount, tone: planned.tone, note: planned.has_figure ? (Number(planned.amount) < 0 ? 'short at the end' : 'left at the end') : 'add your pay on Recurring' }), plannedInfo_(planned))]);
  // Bills that are more than their target, for a month that is not over.
  const named = found.over.map(function(key) { return textOf_(categories[key].subcategory_value); });
  const warned = month < thisMonth || named.length === 0 ? '' : named.length === 1
    ? named[0] + ': bills of ' + tidy(found.billsOf[found.over[0]]) + ' are more than your ' + tidy(targetOf[found.over[0]]) + ' target, so ' + tidy(found.billsOf[found.over[0]]) + ' is counted.'
    : 'Bills are more than your target for ' + named.slice(0, -1).join(', ') + ' and ' + named[named.length - 1] + ', so the bills are counted.';
  return {
    ok: true,
    data: {
      month:            month,
      month_label:      monthLabel,
      today:            today,
      display_currency: display,
      title:            'Budget',
      // One line of facts (0.46).
      sub:              lines === 0 ? '' : screenFacts_([countText_(lines, 'subcategory', 'subcategories'), anyTarget ? countText_(Object.keys(targetOf).length, 'target', 'targets') : 'no targets yet']),
      figures:          bare && !planned.show ? [] : figures,
      // How the figures are reached, and the screen's rules, behind the disclosure.
      how:              screenHow_(bare && !planned.show ? [] : [
        anyBudget ? 'The line on each bar is how far through the month you are.' : 'With no target, a bar is the line\u2019s share of the month\u2019s spending.',
        'A target is for everything in its subcategory, its bills too. Bills come from Recurring; when they are more than the target, or there is no target, the bills are counted.',
        'A category\u2019s budget is the sum of its subcategories.',
        // How the form works (0.62: it stood beside the title).
        'A target you set applies from ' + monthLabel + ' on. To remove one, leave its amount empty.',
        people.length === 0 ? '' : 'By beneficiary comes from the beneficiary split on each spending transaction.']),
      columns: [
        screenColumn_('category', 'Category'), screenColumn_('target', 'Budget', { numeric: true }), screenColumn_('spent', 'Spent', { numeric: true }),
        screenColumn_('left', 'Left', { numeric: true }), screenColumn_('progress', 'Progress'),
      ],
      // Beside the list (0.46): the month's spending by necessity, and how far the month and its targets have gone.
      split: explained_({
        title: 'Essential and discretionary',
        empty_text: bare ? '' : 'No spending in ' + monthLabel + ' yet.',
        rows: spending > 0 ? [
          { key: 'essential', label: 'Essential', text: exact(essential), small: percentText(ofSpending(essential)), bar: screenBar_(ofSpending(essential), '', 'Essential, share of the month\u2019s spending') },
          { key: 'discretionary', label: 'Discretionary', text: exact(discretionary), small: percentText(ofSpending(discretionary)), bar: screenBar_(ofSpending(discretionary), 'share', 'Discretionary, share of the month\u2019s spending') },
        ] : [],
      }, necessityInfo_()),
      progress: {
        title: 'The month so far',
        rows: bare ? [] : [{ key: 'month', label: 'Month gone', text: percentText(pace * 100), small: monthGone, bar: screenBar_(pace * 100, 'share', 'Share of the month gone') }]
          .concat(anyBudget ? [{ key: 'targets', label: 'Budget spent', text: percentText(targetTotal > 0 ? targetSpent / targetTotal * 100 : 0), small: exact(targetSpent) + ' of ' + exact(targetTotal),
            bar: screenBar_(targetTotal > 0 ? targetSpent / targetTotal * 100 : (targetSpent > 0 ? 100 : 0), targetSpent > targetTotal ? 'over' : '', 'Share of the budget spent', (pace * 100).toFixed(2)) }] : []),
      },
      note:             missing.length === 0 ? '' : 'There is no exchange rate for ' + missing.join(', ') + ' on some of these dates, so those amounts are left out. Fetch today\u2019s rates in Settings.',
      // Where that is done, drawn with the sentence when there is one (0.53): Settings, on its Rates section.
      note_link:        ratesLink_(),
      // Bills over their target (1.20), a warning of its own.
      plan_note:        warned,
      pace:             pace.toFixed(4),
      pace_percent:     (pace * 100).toFixed(2),
      pace_label:       'Share of the target spent; the line is how much of the month has gone',
      form: {
        subcategory_label: 'Subcategory',
        amount_label:      'Monthly target in ' + display,
        button:            'Set target',
        hint:              'Applies from ' + monthLabel + '. Leave the amount empty to remove a target.',
        // The target each subcategory has in this month, as the amount field
        // takes it: choosing one that has a target shows what it is now.
        targets:           targetFields,
        // Their notes, the same way (0.62).
        notes_label:       'Notes',
        notes:             notesOf,
        notes_max:         TEXT_LIMITS.notes,
      },
      // Beside the form (0.60): fill the month from the one before it, and bring a budget in from a file.
      // Copy only while there is a target to copy (0.67).
      copy_action:   copyable_(budgets, categories, month).missing.length === 0 ? null : { label: 'Copy ' + monthOption_(previousMonth_(month)).short_label, icon: BUDGET_COPY_ICON },
      import_action: importEntry_('budget'),
      spending:   { amount: amountText_(spending), text: whole(spending) },
      planned:    planned,
      // What goes to the debts on top, set on this screen only (budgets-extra.gs, 1.5).
      extra:      extra.row,
      count:      lines,
      // No target anywhere yet: the list still shows the spending, with this above it.
      invite:     budgets.length === 0 && lines > 0 ? 'No targets yet. Choose a subcategory above and set the first one to see how the month is going.' : '',
      empty_text: budgets.length === 0 ? 'Nothing spent in ' + monthLabel + ' and no targets yet. Choose a subcategory above and set the first one.'
                                       : 'Nothing spent in ' + monthLabel + ', and no target applies to it.',
      empty_icon: BUDGET_EMPTY_ICON,
      // The button over the list: every category opened, or closed (0.99).
      fold:       groups.length < 2 ? null : { title: 'By category', open: 'Open all', close: 'Close all' },
      // The debts end the list, so it adds up to the sum above it (1.20).
      groups:     groups.map(function(group) {
        const sent = line(group.key, group.name, roundMoney_(group.spent), group.target === null ? null : roundMoney_(group.target), '', roundMoney_(group.targeted));
        // The category's icon, on its own line only (0.68).
        sent.icon = Object.prototype.hasOwnProperty.call(icons, group.key) ? icons[group.key] : NO_ICON;
        sent.rows = group.rows;
        if (group.bills > 0) sent.short = screenFacts_([sent.short, whole(group.bills) + ' in bills']);
        // What is over inside a category that is not is said on its line, which is all a closed one shows (0.99).
        const over = group.rows.filter(function(row) { return row.over; }).length;
        sent.alert = over > 0 && !sent.over ? screenBadge_(over + ' over', 'danger') : null;
        return sent;
      }).concat(debts === null ? [] : [debts]),
      beneficiaries: {
        title:      'By beneficiary',
        empty_text: 'No spending in ' + monthLabel + ' yet.',
        note:       'From the beneficiary split on each spending transaction.',
        rows:       people.map(function(person) {
          const share = spending > 0 ? person.amount / spending * 100 : 0;
          return {
            key:               person.key,
            name:              person.name,
            icon:              BUDGET_BENEFICIARY_ICON,
            relationship:      person.relationship,
            relationship_text: person.relationship === '' ? 'Relationship not set' : relationshipLabel_(person.relationship),
            amount:            amountText_(person.amount),
            text:              exact(person.amount),
            percent:           share.toFixed(2),
            percent_text:      (share > 0 && share < 1 ? '<1' : String(Math.round(share))) + '%',
          };
        }),
        essential:     { label: 'Essential', amount: amountText_(essential), text: exact(essential) },
        discretionary: { label: 'Discretionary', amount: amountText_(discretionary), text: exact(discretionary) },
        split_text:    spending > 0 ? 'Essential ' + tidy(essential) + ' \u00b7 discretionary ' + tidy(discretionary) + '.' : '',
        // The same people over the whole history, from the report; not shown until there is one.
        all_time:      beneficiariesAllTime_(names, display, today, money),
      },
    },
  };
}
