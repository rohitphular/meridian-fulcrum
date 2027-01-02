// ─────────────────────────────────────────────────────────────────────────────
// LEDGER — Budget: planned surplus and the all-time beneficiary figures
//
// What view_budget (budgets-core.gs) reads beside the month's own lines.
// ─────────────────────────────────────────────────────────────────────────────

// ── Planned surplus ───────────────────────────────────────────────────────────

// Planned surplus for `month`: expected income − commitments − the targets
// of everything that is not already a commitment − the extra for debts
// (`extra`, budgets-extra.gs, 1.5).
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
function plannedSurplus_(month, monthLabel, budgets, categories, display, today, money, noRate, extra) {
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
  const surplus = roundMoney_(plan.income - plan.commitments - targets - extra);
  const tidy = function(amount) { return budgetMoney_(money, amount, display); };
  const hasFigure = plan.income > 0;
  const symbols = {};
  readLookup_('currencies').forEach(function(row) { symbols[textOf_(row.currency_code)] = textOf_(row.symbol); });
  const notes = [];
  if (hasFigure && twice.length > 0) {
    notes.push(twice.length === 1 ? twice[0] + ': the recurring amount is a commitment, and only the rest of its target is counted.'
      : twice.slice(0, -1).join(', ') + ' and ' + twice[twice.length - 1] + ': the recurring amounts are commitments, and only the rest of each target is counted.');
  }
  // Repayments to cards (monthPlan_): say what was counted, and as what.
  if (hasFigure && plan.cards > 0) notes.push(tidy(plan.cards) + ' to ' + plan.cardsWords + ' is left out: recurring spending on them is already a commitment.');
  if (hasFigure && plan.cardsCounted > 0) {
    notes.push(tidy(plan.cardsCounted) + ' to ' + plan.cardsCountedWords + ' is a commitment'
      + (onCards > 0 ? ', and ' + tidy(onCards) + ' of the targets is bought on them, so it is counted once.' : ': no recurring spending covers it.'));
  }
  // Repayments that pay recurring interest and fees added to a debt (monthPlan_).
  if (hasFigure && plan.costRepaid > 0) notes.push(tidy(plan.costRepaid) + ' of repayments pays interest and fees already counted as a commitment.');
  return {
    show:        counted > 0 || plan.count > 0 || extra > 0,
    title:       'Planned surplus',
    has_figure:  hasFigure,
    amount:      hasFigure ? amountText_(surplus) : '',
    // A summary figure: whole units.
    text:        hasFigure ? money(surplus, display, 0) : '',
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
    extra:       amountText_(extra),
    // How it was worked out, or why there is no figure.
    line:        !hasFigure ? 'No income is expected in ' + monthLabel + ', so there is no planned surplus yet. Add your pay on Recurring.'
      : 'Expected income ' + tidy(plan.income) + ' \u2212 commitments ' + tidy(plan.commitments)
        + (counted === 0 ? '' : ' \u2212 targets ' + tidy(targets)) + (extra > 0 ? ' \u2212 extra for debts ' + tidy(extra) : '')
        + '.' + (counted === 0 ? ' No target applies to ' + monthLabel + ' yet.' : ''),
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
