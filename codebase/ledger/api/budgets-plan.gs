// ─────────────────────────────────────────────────────────────────────────────
// LEDGER — Budget: planned surplus and the all-time beneficiary figures
//
// What view_budget (budgets-core.gs) reads beside the month's own lines.
// ─────────────────────────────────────────────────────────────────────────────

// ── Planned surplus ───────────────────────────────────────────────────────────

// Planned surplus for `month` is one subtraction (1.20):
//   expected income − the budget − debt repayments
//   income    what Recurring expects to come in
//   budget    every subcategory's target, bills included. Where Recurring
//             expects more than the target, or there is no target, the bills
//             count instead: that money goes whatever the target says
//   debts     the recurring repayments, and the extra for debts (`extra`,
//             budgets-extra.gs). A repayment is left out as far as it pays
//             recurring spending on that card, or recurring interest and fees
//             added to that debt: that is in the budget already (monthPlan_)
// Everyday spending on a card is not guessed at: a repayment clears what is
// owed, and what is bought on the card adds to it.
// Every amount is converted as everywhere else in the app: at the rate of the
// day, and when that day has none, the latest one before it (rateOn_). For a
// plan the day is today, so its income and commitments equal Recurring's.
// With no expected income there is no surplus, only a sentence; with nothing
// planned at all there is nothing to show.
// `targetOf` is { subcategory: its target in the display currency };
// `noRate` collects currencies that have no rate.
function budgetPlan_(month, monthLabel, targetOf, display, today, money, noRate, extra) {
  const plan = monthPlan_(month, function(amount, currency) {
    try { return roundMoney_(convert_(amount, currency, display, today)); }
    catch (error) { if (error.message !== 'no_rate') throw error; noRate[currency] = true; return 0; }
  });
  const has = function(map, key) { return Object.prototype.hasOwnProperty.call(map, key); };
  // What each subcategory is counted at, and the bills in it.
  const countedOf = {}, billsOf = {}, over = [];
  let budget = 0, targets = 0, bills = 0;
  Object.keys(plan.committed).forEach(function(key) { billsOf[key] = roundMoney_(plan.committed[key]); });
  Object.keys(targetOf).concat(Object.keys(billsOf).filter(function(key) { return !has(targetOf, key); })).forEach(function(key) {
    const target = has(targetOf, key) ? targetOf[key] : 0, billed = has(billsOf, key) ? billsOf[key] : 0;
    countedOf[key] = Math.max(target, billed);
    if (has(targetOf, key) && billed > target) over.push(key);
    budget += countedOf[key]; targets += target; bills += billed;
  });
  budget = roundMoney_(budget); targets = roundMoney_(targets); bills = roundMoney_(bills);
  const repaid = roundMoney_(plan.commitments - bills), debts = roundMoney_(repaid + extra);
  const surplus = roundMoney_(plan.income - budget - debts);
  const tidy = function(amount) { return budgetMoney_(money, amount, display); };
  const hasFigure = plan.income > 0;
  const covered = roundMoney_(plan.cards + plan.costRepaid);
  return {
    plan: plan, countedOf: countedOf, billsOf: billsOf, over: over,
    planned: {
      show:        Object.keys(targetOf).length > 0 || plan.count > 0 || extra > 0,
      title:       'Planned surplus',
      has_figure:  hasFigure,
      amount:      hasFigure ? amountText_(surplus) : '',
      // A summary figure: whole units.
      text:        hasFigure ? money(surplus, display, 0) : '',
      // Red when the plan does not cover itself.
      tone:        !hasFigure || surplus === 0 ? '' : surplus < 0 ? 'neg' : 'pos',
      income:      amountText_(plan.income),
      // What Recurring calls Commitments: the bills, and the repayments without the extra.
      commitments: amountText_(plan.commitments),
      budget:      amountText_(budget),
      targets:     amountText_(targets),
      bills:       amountText_(bills),
      debts:       amountText_(debts),
      extra:       amountText_(extra),
      // How it was worked out, to the penny, or why there is no figure.
      line:        !hasFigure ? 'No income is expected in ' + monthLabel + ', so there is no planned surplus yet. Add your pay on Recurring.'
        : 'Expected income ' + tidy(plan.income) + ' \u2212 budget ' + tidy(budget) + (debts > 0 ? ' \u2212 debt repayments ' + tidy(debts) : '') + ' = ' + tidy(surplus) + '.',
      note:        hasFigure && covered > 0 ? tidy(covered) + ' of repayments pays for spending, interest or fees that are in the budget already, so it is not taken off twice.' : '',
    },
  };
}

// The bills of one subcategory in words: 'Bill £216.00 on the 1st',
// '3 bills, £72.28 on the 10th', '2 bills, £357.74'. `days` are their dates.
function budgetBillsText_(days, amount, exact) {
  const alike = days.every(function(day) { return day === days[0]; });
  return (days.length === 1 ? 'Bill ' : days.length + ' bills, ') + exact(amount) + (alike ? ' on the ' + ordinal_(Number(days[0].slice(8, 10))) : '');
}

// The debts as the last category of the list (1.20): what the month repays,
// from Recurring, and the extra. It is no spending and no target, so it is in
// none of the month's other figures. What is paid is what a transaction stands
// for (occurrenceBook_), at the amount that was paid; what is left is what is
// still expected. `extra` is budgetExtra_'s. Null when nothing is repaid.
function budgetDebts_(plan, extra, exact, whole, pace, inPlan) {
  const book = occurrenceBook_(readRecurring_()), currencyOf = {};
  readAccounts_().forEach(function(row) { currencyOf[String(row.id)] = textOf_(row.currency_code); });
  const line = function(key, name, target, paid, left, detail) {
    const used = paid + left > 0 ? paid / (paid + left) * 100 : 0, end = left > 0 ? whole(left) + ' to pay' : 'paid';
    return {
      key: key, name: name, badge: '', over: false, has_target: true,
      spent: amountText_(paid), spent_text: exact(paid), target: amountText_(target), left: amountText_(left), total: amountText_(paid), rest: '0.00', rest_text: '',
      of_text: 'of ' + exact(target), left_text: exact(left) + ' left', total_text: exact(paid), bar_percent: used.toFixed(2),
      short: exact(paid) + ' of ' + exact(target), end_text: end, line: exact(paid) + ' of ' + exact(target) + ' \u00b7 ' + end,
      cells: { detail: detail, target: exact(target), spent: exact(paid), left: exact(left) },
      bar: screenBar_(used, '', 'Share of the month\u2019s repayments paid; the line is how much of the month has gone', (pace * 100).toFixed(2)),
    };
  };
  const rows = plan.repayments.map(function(debt) {
    let all = 0, open = 0, paid = 0;
    debt.days.forEach(function(day) {
      const found = book.of(day.row, day.date);
      // One that may be recorded already is taken as paid, as Forecast takes it; a second payment to the debt is not it.
      const paidBy = found.transaction !== null ? found.transaction : found.possible !== null && !isExtraRepayment_(day.row, day.date, found.possible) ? found.possible : null;
      all += day.worth;
      if (paidBy === null) open += day.worth;
      else paid += inPlan(paidBy.from_amount, currencyOf[textOf_(paidBy.from_account_id)]);
    });
    const target = roundMoney_(all - debt.covered), left = Math.min(target, roundMoney_(open));
    const days = debt.days.map(function(day) { return day.date; }).filter(function(date, i, list) { return list.indexOf(date) === i; }).sort();
    return { target: target, left: left, paid: debt.covered > 0 ? roundMoney_(target - left) : roundMoney_(paid), id: debt.id, name: debt.name,
      detail: screenFacts_([days.length === 1 ? 'on the ' + ordinal_(Number(days[0].slice(8, 10))) : countText_(debt.days.length, 'payment', 'payments'), debt.covered > 0 ? exact(debt.covered) + ' more is in the budget' : '']) };
  }).filter(function(debt) { return debt.target > 0; });
  if (extra.amount > 0) rows.push({ target: extra.amount, left: extra.left, paid: roundMoney_(extra.amount - extra.left), id: 'extra', name: 'Extra for debts', detail: 'on the ' + ordinal_(extra.day) });
  if (rows.length === 0) return null;
  const sum = function(name) { return roundMoney_(rows.reduce(function(total, row) { return total + row[name]; }, 0)); };
  const sent = line('debts', 'Debt repayments', sum('target'), sum('paid'), sum('left'), 'From Recurring');
  sent.icon = 'card'; sent.alert = null;
  sent.rows = rows.sort(function(a, b) { return b.target - a.target || (a.name < b.name ? -1 : 1); }).map(function(row) { return line('debt-' + row.id, row.name, row.target, row.paid, row.left, row.detail); });
  return sent;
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
