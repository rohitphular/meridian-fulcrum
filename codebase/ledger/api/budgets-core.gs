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

// A whole amount without pennies, any other with them: '£250', '£12.40'.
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
// it from that month on. Earlier months keep the target they had:
//   1. a row that starts in `month` is updated (or marked deleted);
//   2. otherwise the row in force is ended the month before, and a new row
//      starts in `month` (unless the amount is empty).
// A target set for a later month stays as it is: the new or changed row ends
// the month before that one starts (else it has no end), so the periods never
// overlap.
// The amount is in the display currency of the moment it is set.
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

  // Every check has passed.
  const display = settingValue_('display_currency');
  const sheet = budgetsSheet_();
  const own = readBudgets_(sheet).filter(function(budget) { return budget.key === key; });
  const starting = own.find(function(budget) { return budget.start === month; });
  const inForce = own.find(function(budget) { return budgetCovers_(budget, month); });
  // The next target already set for a later month, if any.
  let next = '';
  own.forEach(function(budget) { if (budget.start > month && (next === '' || budget.start < next)) next = budget.start; });

  // A new or changed target runs until the month before the next one starts.
  const until = next === '' ? '' : previousMonth_(next);
  const name = textOf_(category.subcategory_value);
  const monthLabel = monthOption_(month).label;
  let action = 'none';
  if (starting !== undefined) {
    if (removing) { softDelete_(starting.row); action = 'removed'; }
    else {
      starting.row.amount = amount;
      starting.row.currency_code = display;
      // The month it already ends in stays: correcting October's amount
      // must not stretch it over a November that was given no target.
      if (budgetMonth_(starting.row.end_month) === '') starting.row.end_month = until === '' ? '' : until + '-01';
      stampUpdate_(starting.row);
      action = 'updated';
    }
    writeObject_(sheet, starting.row);
  } else {
    if (inForce !== undefined) {
      inForce.row.end_month = previousMonth_(month) + '-01';
      writeObject_(sheet, stampUpdate_(inForce.row));
      action = 'removed';
    }
    if (!removing) {
      appendObject_(sheet, stampCreate_({ subcategory_key: key, amount: amount, currency_code: display,
        start_month: month + '-01', end_month: until === '' ? '' : until + '-01' }));
      action = 'added';
    }
  }
  console.log('setBudget_: action=' + action + ' month=' + month);

  const money = moneyFormatter_();
  const message = action === 'none' ? name + ' had no target in ' + monthLabel + '.'
    : removing ? 'Target removed for ' + name + ' from ' + monthLabel + '.'
    : 'Target for ' + name + ' is ' + budgetMoney_(money, amount, display) + ' a month from ' + monthLabel
      + (until === '' ? '.' : (until === month ? ' only' : ' to ' + monthOption_(until).label) + ': ' + monthOption_(next).label + ' already has its own.');
  return { ok: true, data: { subcategory_key: key, month: month, amount: removing ? '' : amountText_(amount), message: message } };
}

// ── Planned surplus ───────────────────────────────────────────────────────────

// Planned surplus for `month`: expected income − commitments − the targets
// of everything that is not already a commitment.
//   expected income, commitments — what Recurring expects in that month. A
//             repayment to a card is one only for the part that recurring
//             spending on that card does not cover, and a repayment to any
//             other debt only for what is over the recurring interest and
//             fees added to that debt (monthPlan_)
//   targets — the targets in force in that month; a subcategory that also has
//             a recurring transaction in the month is counted once, as the
//             commitment. A card repayment that is a commitment pays for
//             things no recurring transaction expects, and those are what the
//             targets plan for: so that much of the targets is taken to be
//             bought on the cards and is not counted a second time. Which
//             account a target is spent from is not known; the note says what
//             was assumed.
// Every amount is converted as everywhere else in the app: at the rate of the
// day, and when that day has none, the latest one before it (rateOn_). For a
// plan the day is today, so its income and commitments equal Recurring's.
// With no expected income there is no figure, only a sentence; with nothing
// planned at all the card is not shown.
// `budgets` are the rows of readBudgets_; `noRate` collects currencies
// that have no rate.
function plannedSurplus_(month, monthLabel, budgets, categories, display, today, money, noRate) {
  const inPlan = function(amount, currency) {
    try {
      return roundMoney_(convert_(amount, currency, display, today));
    } catch (error) { if (error.message !== 'no_rate') throw error; noRate[currency] = true; return 0; }
  };
  const plan = monthPlan_(month, inPlan);
  let targets = 0, counted = 0;
  const twice = [];
  budgets.forEach(function(budget) {
    if (!budgetCovers_(budget, month)) return;
    counted++;
    // A target covers everything spent in its subcategory, the recurring
    // transactions included: what is still to count is the rest of it.
    const target = inPlan(roundMoney_(Number(budget.row.amount) || 0), textOf_(budget.row.currency_code));
    const committed = Object.prototype.hasOwnProperty.call(plan.committed, budget.key) ? roundMoney_(plan.committed[budget.key]) : 0;
    if (committed > 0) twice.push(Object.prototype.hasOwnProperty.call(categories, budget.key) ? textOf_(categories[budget.key].subcategory_value) : budget.key);
    targets += Math.max(0, roundMoney_(target - committed));
  });
  // What the card repayments in commitments already pay for.
  const onCards = Math.min(roundMoney_(targets), plan.cardsCounted);
  targets = roundMoney_(targets - onCards);
  const surplus = roundMoney_(plan.income - plan.commitments - targets);
  const tidy = function(amount) { return budgetMoney_(money, amount, display); };
  const hasFigure = plan.income > 0;
  const symbols = {};
  readLookup_('currencies').forEach(function(row) { symbols[textOf_(row.currency_code)] = textOf_(row.symbol); });
  const notes = [];
  if (hasFigure && twice.length > 0) {
    notes.push(twice.length === 1 ? twice[0] + ' has a target and a recurring transaction: the recurring amount is a commitment, and only the rest of the target is counted as a target.'
      : twice.slice(0, -1).join(', ') + ' and ' + twice[twice.length - 1] + ' each have a target and a recurring transaction: the recurring amounts are commitments, and only the rest of each target is counted as a target.');
  }
  // Repayments to cards (monthPlan_): say what was counted, and as what.
  if (hasFigure && plan.cards > 0) notes.push(tidy(plan.cards) + ' of repayments to ' + plan.cardsWords + ' is not a commitment here: the recurring spending on them already is.');
  if (hasFigure && plan.cardsCounted > 0) {
    notes.push(tidy(plan.cardsCounted) + ' of repayments to ' + plan.cardsCountedWords + ' is a commitment'
      + (onCards > 0 ? ', and ' + tidy(onCards) + ' of the targets is taken to be bought on them, so it is not counted a second time.' : ': no recurring spending on them covers it.'));
  }
  // Repayments that pay recurring interest and fees added to a debt (monthPlan_).
  if (hasFigure && plan.costRepaid > 0) notes.push(tidy(plan.costRepaid) + ' of the repayments pays interest and fees that are a commitment already, so it is counted once.');
  return {
    show:        counted > 0 || plan.count > 0,
    title:       'Planned surplus',
    has_figure:  hasFigure,
    amount:      hasFigure ? amountText_(surplus) : '',
    text:        hasFigure ? tidy(surplus) : '',
    // Red only when the plan does not cover itself.
    tone:        hasFigure && surplus < 0 ? 'neg' : '',
    income:      amountText_(plan.income),
    commitments: amountText_(plan.commitments),
    // Expected repayments to cards: `cards` is in no figure here,
    // `cards_counted` is inside commitments, and `targets_on_cards` is the part
    // of the targets left out because those repayments pay for it. The note
    // says each.
    cards:            amountText_(plan.cards),
    cards_counted:    amountText_(plan.cardsCounted),
    targets_on_cards: amountText_(onCards),
    targets:     amountText_(targets),
    // How it was worked out, or why there is no figure.
    line:        !hasFigure ? 'No income is expected in ' + monthLabel + ', so there is no planned surplus yet. Add your pay on Recurring.'
      : 'Expected income ' + tidy(plan.income) + ' \u2212 commitments ' + tidy(plan.commitments)
        + (counted === 0 ? '. No target applies to ' + monthLabel + ' yet.' : ' \u2212 targets ' + tidy(targets) + '.'),
    note:        notes.join(' '),
  };
}

// What was spent for each beneficiary over the whole history, as the
// beneficiary-totals report has it: largest first, in the currency the report
// was made in. Not shown until a sync has written the report. `names` are the
// names in use now; a key the sheet no longer knows keeps the report's name.
function beneficiariesAllTime_(names, display, today, money) {
  const report = reportOf_(REPORT_BENEFICIARIES, REPORT_PERIOD_ALL);
  const none = { show: false, title: 'All time', sub: '', old: false, old_text: '', note: '', empty_text: '', rows: [] };
  if (report === null) return none;
  const age = reportAge_(report.generated_at, today);
  const currency = reportCurrency_(report.payload, display);
  const total = reportAmount_(report.payload.total);
  const rows = (Array.isArray(report.payload.rows) ? report.payload.rows : []).filter(function(entry) {
    return isPlainObject_(entry) && textOf_(entry.key) !== '' && reportAmount_(entry.spent) !== null;
  }).map(function(entry) {
    const key = textOf_(entry.key), spent = reportAmount_(entry.spent), relationship = textOf_(entry.relationship);
    const share = total !== null && total > 0 ? spent / total * 100 : 0;
    const years = isPlainObject_(entry.by_year) ? Object.keys(entry.by_year).filter(function(year) { return reportAmount_(entry.by_year[year]) !== null; }).sort().reverse() : [];
    return {
      key:          key,
      name:         Object.prototype.hasOwnProperty.call(names, key) ? names[key] : textOf_(entry.name) === '' ? key : textOf_(entry.name),
      icon:         BUDGET_BENEFICIARY_ICON,
      // Each year's part, newest first, when there is more than one year.
      line:         [relationship === '' ? 'Relationship not set' : relationshipLabel_(relationship)].concat(years.length < 2 ? [] : years.map(function(year) {
        return year + ' ' + money(reportAmount_(entry.by_year[year]), currency.code, 0);
      })).join(' \u00b7 '),
      amount:       amountText_(spent),
      text:         money(spent, currency.code, 0),
      percent:      share.toFixed(2),
      percent_text: (share > 0 && share < 1 ? '<1' : String(Math.round(share))) + '%',
    };
  });
  return {
    show:       true,
    title:      'All time',
    sub:        'Everything recorded up to the last sync, from the report generated ' + age.generated_text + '.',
    old:        age.old,
    old_text:   age.old_text,
    note:       currency.text,
    empty_text: 'No spending had been recorded when the report was made.',
    rows:       rows,
  };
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
// subcategories that have one, and says the rest beside it (`line` below). Planned surplus is plannedSurplus_ above.
// Not cached: it depends on today and on the rates.
function viewBudget_(params) {
  const display = settingValue_('display_currency');
  const month = isMonth_(params.month) ? textOf_(params.month) : currentMonth_();
  const today = todayText_();
  const money = moneyFormatter_();
  const tidy = function(amount) { return budgetMoney_(money, amount, display); };
  const categories = categoryIndex_();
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
  const targetOf = {}, targetFields = {};
  budgets.forEach(function(budget) {
    if (!budgetCovers_(budget, month)) return;
    const target = exchange(roundMoney_(Number(budget.row.amount) || 0), textOf_(budget.row.currency_code), today);
    if (target !== null) { targetOf[budget.key] = target; targetFields[budget.key] = Number.isInteger(target) ? String(target) : amountText_(target); }
  });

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
  const line = function(key, name, shown, target, badge, against) {
    const has = target !== null;
    const spent = has && against !== undefined ? against : shown;
    const rest = roundMoney_(shown - spent);
    const over = has && spent > target;
    return {
      key:         key,
      name:        name,
      badge:       badge,
      spent:       amountText_(spent),
      spent_text:  tidy(spent),
      has_target:  has,
      target:      has ? amountText_(target) : '',
      of_text:     has ? 'of ' + tidy(target) : '',
      left:        has ? amountText_(target - spent) : '',
      left_text:   !has ? '' : over ? tidy(spent - target) + ' over' : tidy(target - spent) + ' left',
      over:        over,
      // Everything spent on the line, and the part of it no target covers.
      total:       amountText_(shown),
      total_text:  tidy(shown),
      rest:        amountText_(rest),
      rest_text:   rest > 0 ? 'Another ' + tidy(rest) + ' was spent here on subcategories with no target: ' + tidy(shown) + ' in all.' : '',
      // A target of nothing is full the moment anything is spent.
      bar_percent: !has ? '' : (target > 0 ? Math.min(100, spent / target * 100) : spent > 0 ? 100 : 0).toFixed(2),
    };
  };

  // Categories in list order, each with the subcategories that have spending
  // or a target; retired subcategories included, since history is history.
  const groups = [];
  const groupOf = {};
  let lines = 0;
  bySortOrder_(Object.keys(categories).map(function(key) { return categories[key]; })).forEach(function(row) {
    const key = textOf_(row.subcategory_key);
    const hasSpending = Object.prototype.hasOwnProperty.call(spentOf, key);
    const hasTarget = Object.prototype.hasOwnProperty.call(targetOf, key);
    if (textOf_(row.kind_key) !== SPENDING_KIND || (!hasSpending && !hasTarget)) return;
    const categoryKey = textOf_(row.category_key);
    if (!Object.prototype.hasOwnProperty.call(groupOf, categoryKey)) {
      groupOf[categoryKey] = { key: categoryKey, name: textOf_(row.category_value), spent: 0, targeted: 0, target: null, rows: [] };
      groups.push(groupOf[categoryKey]);
    }
    const group = groupOf[categoryKey];
    const spent = roundMoney_(hasSpending ? spentOf[key] : 0);
    group.spent += spent;
    if (hasTarget) { group.target = (group.target === null ? 0 : group.target) + targetOf[key]; group.targeted += spent; }
    group.rows.push(line(key, textOf_(row.subcategory_value), spent, hasTarget ? targetOf[key] : null,
      textOf_(row.necessity) === BUDGET_DISCRETIONARY ? 'Discretionary' : ''));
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

  const monthLabel = monthOption_(month).label;
  const planned = plannedSurplus_(month, monthLabel, budgets, categories, display, today, money, noRate);
  const missing = Object.keys(noRate);
  const anyTarget = Object.keys(targetOf).length > 0;
  return {
    ok: true,
    data: {
      month:            month,
      month_label:      monthLabel,
      today:            today,
      display_currency: display,
      title:            'Budget',
      sub:              anyTarget ? 'The line on each bar is how far through the month you are.' : '',
      note:             missing.length === 0 ? '' : 'There is no exchange rate for ' + missing.join(', ') + ' on some of these dates, so those amounts are left out. Fetch today\u2019s rates in Settings.',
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
      },
      spending:   { amount: amountText_(spending), text: tidy(spending) },
      planned:    planned,
      count:      lines,
      // No target anywhere yet: the list still shows the spending, with this above it.
      invite:     budgets.length === 0 && lines > 0 ? 'No targets yet. Choose a subcategory above and set the first one to see how the month is going.' : '',
      empty_text: budgets.length === 0 ? 'Nothing spent in ' + monthLabel + ' and no targets yet. Choose a subcategory above and set the first one.'
                                       : 'Nothing spent in ' + monthLabel + ', and no target applies to it.',
      empty_icon: BUDGET_EMPTY_ICON,
      groups:     groups.map(function(group) {
        const sent = line(group.key, group.name, roundMoney_(group.spent), group.target === null ? null : roundMoney_(group.target), '', roundMoney_(group.targeted));
        sent.rows = group.rows;
        return sent;
      }),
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
            text:              tidy(person.amount),
            percent:           share.toFixed(2),
            percent_text:      (share > 0 && share < 1 ? '<1' : String(Math.round(share))) + '%',
          };
        }),
        essential:     { label: 'Essential', amount: amountText_(essential), text: tidy(essential) },
        discretionary: { label: 'Discretionary', amount: amountText_(discretionary), text: tidy(discretionary) },
        split_text:    spending > 0 ? 'Essential ' + tidy(essential) + ' \u00b7 discretionary ' + tidy(discretionary) + '.' : '',
        // The same people over the whole history, from the report; not shown until there is one.
        all_time:      beneficiariesAllTime_(names, display, today, money),
      },
    },
  };
}
