// =============================================================================
// LEDGER — Debts: what is owed, what it costs each month and when each debt
// ends. This screen has no table of its own: every figure is worked out from
// accounts, their terms, recurring transactions, transactions and payees.
// =============================================================================

// The category whose spending is the cost of a debt (interest, fees).
const DEBT_COST_CATEGORY = 'cost-of-debt';

// The timeline is drawn up to the latest end date within this many years;
// a debt that ends later (a mortgage) is named in a note instead.
const DEBT_TIMELINE_YEARS = 5;

// The narrowest bar the timeline draws, so a debt ending next month still shows.
const DEBT_TIMELINE_MIN_PERCENT = 2;

// No schedule is followed further than this many months when counting payments.
const DEBT_MONTHS_CAP = 1200;

const DEBT_EMPTY_ICON = 'check';

// What a debt's row offers, of what its row on Accounts does (0.77).
const DEBT_ACTIONS = ['edit', 'transactions'];

// How many times a recurring transaction is still expected strictly after
// `today`, up to its end_on: a day that was skipped is not one of them
// (expectedDays_, 0.43). null when it has no end: the count is then not known.
function paymentsLeft_(recurring, today) {
  const end = dayText_(recurring.end_on);
  if (end === '') return null;
  const last = end.slice(0, 7);
  let count = 0;
  for (let month = today.slice(0, 7), n = 0; month <= last && n < DEBT_MONTHS_CAP; month = nextMonth_(month), n++) {
    count += expectedDays_(recurring, month).filter(function(day) { return day > today; }).length;
  }
  return count;
}

// Whether a recurring transaction is a repayment schedule that is running: a
// debt repayment that is switched on and has not ended. One rule for Debts
// and for a goal to pay a debt off (goals-core.gs).
function isRunningRepayment_(recurring, today) {
  const endOn = dayText_(recurring.end_on);
  return isActive_(recurring) && textOf_(recurring.subcategory_key) === RECURRING_DEBT_REPAYMENT && (endOn === '' || endOn > today);
}

// A repayment made more than RECURRING_MATCH_DAYS before the day the scheduled
// one is due is one on top of it, not the scheduled one come early (0.97).
// `possible` is the transaction occurrenceBook_ offers for that day. One rule
// for the plan and the forecast, so an extra is never asked for twice.
function isExtraRepayment_(recurring, day, possible) {
  return textOf_(recurring.subcategory_key) === RECURRING_DEBT_REPAYMENT && daysBetween_(transactionDay_(possible), day) > RECURRING_MATCH_DAYS;
}

// '34.9' for 34.9, '12' for 12.0: a rate as it was typed.
function rateText_(rate) {
  return String(Number(rate));
}

// ── view_debts ────────────────────────────────────────────────────────────────

// A debt is an active account whose type is liability. Costliest first: by
// interest rate, highest first, those with no rate last.
//   owed          — −balance, in the account's currency
//   monthly       — the sum of its running monthly debt-repayment recurring
//                   transactions (To = this account)
//   ends          — the latest end_on of its running schedules; none when one
//                   of them has no end
//   payments left — occurrences strictly after today up to end_on
//   still to pay  — payments left × amount, per schedule
//   interest and fees so far — cost-of-debt spending from the debt itself,
//                   plus from another account to a payee linked to the debt
// A schedule is running while it is switched on and its end_on is after today.
// Count once: the Monthly repayments figure, and the timeline that steps it
// down, leave out the debts spending can be paid from (cards:
// spendableDebtSubtypes_), as Home's Debt repaid does. What is bought on them
// is Spending, so their repayments are no second cost; the figure's note says
// how much goes to them, and each debt still shows its own repayment.
// Totals are in the display currency at today's rate; the month's cost of debt
// converts each transaction at its own day, as Home does.
// Not cached: it depends on today and on the rates.
// `extra` in the request is an amount to try in the plan (1.5): nothing of it is kept.
function viewDebts_(params) {
  const asked = textOf_(params.extra), tried = asked === '' ? { ok: true, value: null } : moneyField_(asked, 'amount_invalid');
  if (tried.ok !== true) return tried;
  if (tried.value !== null && tried.value < 0) return { ok: false, error: 'amount_invalid' };
  const display = settingValue_('display_currency');
  const month = isMonth_(params.month) ? textOf_(params.month) : currentMonth_();
  const today = todayText_();
  const money = moneyFormatter_();
  const categories = categoryIndex_();
  const subtypes = subtypeIndex_();
  const accounts = readAccounts_();
  const accountOf = {};
  accounts.forEach(function(row) { accountOf[String(row.id)] = row; });
  const currencyOf = function(id) {
    return Object.prototype.hasOwnProperty.call(accountOf, String(id)) ? textOf_(accountOf[String(id)].currency_code) : '';
  };
  const termsOf = termsOn_(today);

  const noRate = {};
  // An amount in another currency at the rate on `day`, to the penny; 0 (and
  // the currency remembered for the note) when there is no rate.
  const exchange = function(amount, from, to, day) {
    try { return roundMoney_(convert_(amount, from, to, day)); }
    catch (error) { if (error.message !== 'no_rate') throw error; noRate[from === display ? to : from] = true; return 0; }
  };

  const debtIds = {};
  const debtRows = accounts.filter(function(row) { return isActive_(row) && accountTypeKey_(row) === LIABILITY_TYPE; });
  debtRows.forEach(function(row) { debtIds[String(row.id)] = true; });

  // Running repayment schedules by debt, and what is expected to come in this month.
  const schedulesOf = {};
  let income = 0;
  const thisMonth = today.slice(0, 7);
  const recurring = readRecurring_();
  recurring.forEach(function(row) {
    if (!isActive_(row)) return;
    const key = textOf_(row.subcategory_key);
    const amount = roundMoney_(Number(row.amount) || 0);
    const category = Object.prototype.hasOwnProperty.call(categories, key) ? categories[key] : null;
    if (category !== null && textOf_(category.kind_key) === INCOME_KIND) {
      const currency = currencyOf(row.to_account_id);
      if (currency !== '') income += expectedDays_(row, thisMonth).length * exchange(amount, currency, display, today);
      return;
    }
    const debtId = textOf_(row.to_account_id);
    const endOn = dayText_(row.end_on);
    if (!isRunningRepayment_(row, today) || debtIds[debtId] !== true) return;
    if (!Object.prototype.hasOwnProperty.call(schedulesOf, debtId)) schedulesOf[debtId] = [];
    // The amount is in the From account's currency, as on Recurring.
    const paidIn = currencyOf(row.from_account_id);
    schedulesOf[debtId].push({
      amount: amount, currency: paidIn === '' ? currencyOf(debtId) : paidIn, endOn: endOn,
      // One that starts later is not being paid yet: its payments are still
      // to come, but it is no part of what goes out each month today.
      monthly: textOf_(row.frequency) === RECURRING_MONTHLY && dayText_(row.start_on) <= today, left: paymentsLeft_(row, today),
    });
  });
  income = roundMoney_(income);

  // The debt each payee's interest and fees belong to.
  const debtOfPayee = {};
  readPayees_().forEach(function(row) {
    const linked = textOf_(row.linked_account_id);
    if (linked !== '') debtOfPayee[String(row.id)] = linked;
  });

  // One pass over the transactions: interest and fees per debt (in the debt's
  // currency), the month's cost of debt, and which debts were ever repaid.
  const costOf = {}, repaid = {};
  let monthCost = 0;
  liveRows_(readTransactions_()).forEach(function(row) {
    const key = textOf_(row.subcategory_key);
    if (key === RECURRING_DEBT_REPAYMENT) { repaid[textOf_(row.to_account_id)] = true; return; }
    const category = Object.prototype.hasOwnProperty.call(categories, key) ? categories[key] : null;
    if (category === null || textOf_(category.kind_key) !== SPENDING_KIND || textOf_(category.category_key) !== DEBT_COST_CATEGORY) return;
    const fromId = textOf_(row.from_account_id);
    const paidIn = currencyOf(fromId);
    if (paidIn === '') return;
    const at = wallTimeText_(row.occurred_at);
    const day = at.slice(0, 10);
    const amount = roundMoney_(Number(row.from_amount) || 0);
    if (at.slice(0, 7) === month) monthCost += exchange(amount, paidIn, display, day);
    // Added to the debt itself, or paid from the bank to the lender.
    const payeeId = textOf_(row.payee_id);
    const debtId = debtIds[fromId] === true ? fromId : Object.prototype.hasOwnProperty.call(debtOfPayee, payeeId) ? debtOfPayee[payeeId] : '';
    if (debtIds[debtId] !== true) return;
    costOf[debtId] = (costOf[debtId] || 0) + exchange(amount, paidIn, currencyOf(debtId), day);
  });
  monthCost = roundMoney_(monthCost);

  // Once older months have left the sheet it holds only its window, so
  // interest and fees over the whole history come per debt from the debt-cost
  // report; without one the figure is the sheet's own, and says so. Until a
  // month has left, the sheet's own figure is the all-time one and is used.
  const cutoff = currentCutoff_();
  const report = cutoff === '' ? null : reportOf_(REPORT_DEBTS, REPORT_PERIOD_ALL);
  const reported = {};
  (report !== null && Array.isArray(report.payload.rows) ? report.payload.rows : []).forEach(function(entry) {
    if (isPlainObject_(entry) && reportAmount_(entry.interest_and_fees) !== null) reported[textOf_(entry.id)] = entry;
  });
  // A report made at the sheet's own cut-off says what came before it: with
  // what the sheet holds now, interest added today counts at once.
  const current = report !== null && textOf_(report.payload.cutoff) === cutoff;
  const costEver = function(id) {
    const before = current ? reportAmount_(reported[id].interest_before) : null;
    return before === null ? reportAmount_(reported[id].interest_and_fees) : roundMoney_(before + (costOf[id] || 0));
  };
  const reportAge = reportAge_(report === null ? '' : report.generated_at, today);

  const short = function(day) { return monthOption_(day.slice(0, 7)).short_label; };
  // Whole amounts without pennies: '£500', not '£500.00'.
  const tidy = function(amount, currency) { return money(amount, currency, Number.isInteger(amount) ? 0 : MONEY_DECIMALS); };

  const cardLike = spendableDebtSubtypes_();
  const cardKinds = {};
  let totalOwed = 0, totalMonthly = 0, totalCards = 0, totalToPay = 0;
  const debts = debtRows.map(function(row) {
    const id = String(row.id);
    const currency = textOf_(row.currency_code);
    const subtype = subtypes[textOf_(row.subtype_key)];
    const terms = Object.prototype.hasOwnProperty.call(termsOf, id) ? termsOf[id] : null;
    const rate = terms === null || textOf_(terms.interest_rate) === '' || !Number.isFinite(Number(terms.interest_rate)) ? null : Number(terms.interest_rate);
    const limit = terms === null || textOf_(terms.credit_limit) === '' || !(Number(terms.credit_limit) > 0) ? null : Number(terms.credit_limit);
    const owed = roundMoney_(-balanceOf_(row));
    const share = ownershipOf_(row);
    const schedules = Object.prototype.hasOwnProperty.call(schedulesOf, id) ? schedulesOf[id] : [];

    // Schedules paid from accounts in different currencies are added up in the debt's own.
    const paidIn = schedules.length > 0 && schedules.every(function(s) { return s.currency === schedules[0].currency; }) ? schedules[0].currency : currency;
    const hasEnd = schedules.length > 0 && schedules.every(function(s) { return s.endOn !== ''; });
    let monthly = 0, left = 0, toPay = 0, endOn = '';
    schedules.forEach(function(s) {
      s.inPaid = s.monthly ? exchange(s.amount, s.currency, paidIn, today) : 0;
      monthly += s.inPaid;
      if (!hasEnd) return;
      left += s.left;
      toPay += exchange(roundMoney_(s.left * s.amount), s.currency, paidIn, today);
      if (s.endOn > endOn) endOn = s.endOn;
    });
    monthly = roundMoney_(monthly); toPay = roundMoney_(toPay);
    // The report's figure is in the debt's own currency; one made in another is not used.
    const allTime = Object.prototype.hasOwnProperty.call(reported, id) && textOf_(reported[id].currency) === currency;
    const cost = allTime ? costEver(id) : roundMoney_(costOf[id] || 0);
    const costSource = allTime ? ' (all time)' : cutoff !== '' ? ' (months in the sheet)' : '';

    const owedDisplay = exchange(roundMoney_(owed * share / 100), currency, display, today);
    const monthlyDisplay = exchange(monthly, paidIn, display, today);
    totalOwed += owedDisplay;
    const toCard = isSpendableDebt_(row, cardLike);
    if (!toCard) totalMonthly += monthlyDisplay;
    else if (monthlyDisplay > 0) { totalCards += monthlyDisplay; cardKinds[textOf_(row.subtype_key)] = true; }
    if (hasEnd) totalToPay += exchange(toPay, paidIn, display, today);

    // What each end date frees: a debt with two schedules frees each at its
    // own end, not both at the later one. The last end takes what rounding
    // left, so the steps add up to the debt's monthly figure exactly.
    const ends = [];
    if (hasEnd) {
      schedules.slice().sort(function(a, b) { return a.endOn < b.endOn ? -1 : a.endOn > b.endOn ? 1 : 0; }).forEach(function(s) {
        const frees = exchange(s.inPaid, paidIn, display, today);
        if (ends.length > 0 && ends[ends.length - 1].endOn === s.endOn) ends[ends.length - 1].frees += frees;
        else ends.push({ endOn: s.endOn, frees: frees });
      });
      let before = 0;
      ends.forEach(function(end, i) {
        end.frees = i === ends.length - 1 ? roundMoney_(monthlyDisplay - before) : roundMoney_(end.frees);
        before += end.frees;
      });
    }

    const flags = [];
    if (share < 100) flags.push({ key: 'joint', label: fieldText_(share) + '% yours', tone: 'info' });
    if (owed < 0) flags.push({ key: 'above_zero', label: 'Above zero', tone: 'warning' });
    if (limit !== null && owed > limit) flags.push({ key: 'over_limit', label: 'Over limit', tone: 'danger' });
    if (schedules.length === 0) flags.push({ key: 'no_schedule', label: 'No schedule', tone: 'neutral' });
    else if (repaid[id] !== true) flags.push({ key: 'no_repayment_recorded', label: 'No repayment recorded', tone: 'warning' });

    const available = limit === null ? 0 : roundMoney_(limit - owed);
    const owedInDisplay = currency === display ? owed : exchange(owed, currency, display, today);
    return {
      id:            id,
      name:          textOf_(row.name),
      subtype:       subtype === undefined ? '' : textOf_(subtype.subtype_value),
      icon:          subtype === undefined || textOf_(subtype.icon) === '' ? 'card' : textOf_(subtype.icon),
      currency_code: currency,
      rate:          rate === null ? '' : rateText_(rate),
      rate_text:     rate === null ? '' : rateText_(rate) + '% interest',
      owed:          amountText_(owed),
      owed_text:     money(owed, currency),
      // A debt in another currency also says what it is in the display currency today, as Accounts does (0.48).
      owed_label:    currency === display || owedInDisplay === 0 ? 'owed' : 'owed \u00b7 ' + money(owedInDisplay, display, 0) + ' in ' + display,
      flags:         flags,
      // The share of the limit that is used, for the bar; red only when over it.
      limit:         limit === null ? null : {
        limit:          amountText_(limit),
        available:      amountText_(available),
        percent:        Math.max(0, Math.min(100, owed / limit * 100)).toFixed(2),
        over:           owed > limit,
        label:          'Share of the limit used',
        text:           tidy(limit, currency) + ' limit \u00b7 ' + tidy(available, currency) + ' available',
      },
      monthly:       monthly > 0 ? amountText_(monthly) : '',
      ends_on:       hasEnd ? endOn : '',
      ends_text:     hasEnd ? short(endOn) : '',
      payments_left: hasEnd ? String(left) : '',
      still_to_pay:  hasEnd ? amountText_(toPay) : '',
      cost:          amountText_(cost),
      cost_source:   allTime ? 'report' : 'sheet',
      // With more than one schedule (0.52) no single count of payments is
      // true of the monthly figure (each has its own amount and end), so the
      // line says how many there are and when the last ends; Still to pay
      // below is the sum over them all.
      line:          (schedules.length > 1 ? [
        monthly > 0 ? tidy(monthly, paidIn) + ' a month' + (schedules.every(function(s) { return s.monthly; }) ? ' across ' + schedules.length + ' schedules' : '') : '',
        monthly > 0 && schedules.every(function(s) { return s.monthly; }) ? '' : schedules.length + ' schedules',
        hasEnd ? 'the last ends ' + short(endOn) : '',
      ] : [
        monthly > 0 ? tidy(monthly, paidIn) + ' a month' : '',
        hasEnd ? countText_(left, 'payment', 'payments') + ' left' : '',
        hasEnd ? 'ends ' + short(endOn) : '',
      ]).filter(function(part) { return part !== ''; }).join(' \u00b7 '),
      more:          [
        hasEnd ? 'Still to pay ' + tidy(toPay, paidIn) + (schedules.length > 1 ? ' over ' + countText_(left, 'payment', 'payments') : '') : '',
        cost > 0 ? 'Interest and fees so far ' + tidy(cost, currency) + costSource : '',
      ].filter(function(part) { return part !== ''; }).join(' \u00b7 '),
      // Not sent on: what the order and the timeline are worked out from.
      _end: money(owed, currency, 0),
      _facts: [
        { label: 'Type', text: subtype === undefined ? '' : textOf_(subtype.subtype_value) },
        { label: 'Interest rate', text: rate === null ? '' : rateText_(rate) + '%' },
        { label: 'Your share', text: share < 100 ? fieldText_(share) + '%' : '' },
        { label: 'Repayments', text: schedules.length === 0 ? 'None set up' : schedules.length > 1 ? tidy(monthly, paidIn) + ' a month, ' + schedules.length + ' schedules' : monthly > 0 ? tidy(monthly, paidIn) + ' a month' : 'Not yet' },
        { label: 'Last payment', text: hasEnd ? short(endOn) + ', ' + countText_(left, 'payment', 'payments') + ' left' : '' },
        { label: 'Still to pay', text: hasEnd ? tidy(toPay, paidIn) : '' },
        { label: 'Interest and fees so far', text: cost > 0 ? tidy(cost, currency) + costSource : '' },
        { label: 'Recorded', text: schedules.length > 0 && repaid[id] !== true ? 'No repayment yet' : '' },
      ].filter(function(fact) { return fact.text !== ''; }),
      _rate: rate, _hasEnd: hasEnd, _endOn: endOn, _ends: ends, _toCard: toCard,
    };
  }).sort(function(a, b) {
    if ((a._rate === null) !== (b._rate === null)) return a._rate === null ? 1 : -1;
    return (a._rate === null ? 0 : b._rate - a._rate) || a.name.toLowerCase().localeCompare(b.name.toLowerCase());
  });
  totalOwed = roundMoney_(totalOwed); totalMonthly = roundMoney_(totalMonthly); totalCards = roundMoney_(totalCards); totalToPay = roundMoney_(totalToPay);

  // The timeline: soonest end first, the monthly total stepping down as each ends.
  const horizon = (Number(today.slice(0, 4)) + DEBT_TIMELINE_YEARS) + today.slice(4);
  const ending = [];
  debts.filter(function(debt) { return debt._hasEnd; }).forEach(function(debt) {
    debt._ends.forEach(function(end) { ending.push({ id: debt.id, name: debt.name, _endOn: end.endOn, _frees: end.frees, _toCard: debt._toCard }); });
  });
  ending.sort(function(a, b) {
    return a._endOn < b._endOn ? -1 : a._endOn > b._endOn ? 1 : a.name.toLowerCase().localeCompare(b.name.toLowerCase());
  });
  let edge = '';
  ending.forEach(function(debt) { if (debt._endOn <= horizon && debt._endOn > edge) edge = debt._endOn; });
  const span = edge === '' ? 0 : daysBetween_(today, edge);
  let running = totalMonthly, cardsRunning = totalCards;
  const timelineRows = [], later = [];
  ending.forEach(function(debt) {
    // A card's repayment is not in the monthly total, so its end takes nothing off it.
    if (!debt._toCard) running = roundMoney_(running - debt._frees);
    // What still goes to cards each month after this end: never in Monthly repayments.
    else cardsRunning = roundMoney_(cardsRunning - debt._frees);
    if (debt._endOn > horizon) { later.push(debt.name + ' (to ' + debt._endOn.slice(0, 4) + ')'); return; }
    timelineRows.push({
      id:             debt.id,
      name:           debt.name,
      end_month:      debt._endOn.slice(0, 7),
      end_text:       short(debt._endOn),
      percent:        Math.max(DEBT_TIMELINE_MIN_PERCENT, Math.min(100, span > 0 ? daysBetween_(today, debt._endOn) / span * 100 : 100)).toFixed(2),
      frees:          amountText_(debt._frees),
      remaining:      amountText_(running),
      text:           debt._frees > 0 && debt._toCard
        ? 'its ' + money(debt._frees, display, 0) + ' a month is not in Monthly repayments \u2192 they stay at ' + money(running, display, 0)
        : debt._frees > 0
        // Monthly repayments is the figure of that name above, which leaves card repayments out: named in full, so "fall to £0" is not read as nothing left to pay (0.43).
        ? 'frees ' + money(debt._frees, display, 0) + ' a month \u2192 Monthly repayments fall to ' + money(running, display, 0) + (running === 0 && cardsRunning > 0 ? ', card repayments go on' : '')
        : 'nothing monthly to free \u2192 Monthly repayments stay at ' + money(running, display, 0),
    });
  });
  const timelineNote = [
    later.length === 0 ? '' : later.join(', ') + (later.length === 1 ? ' runs' : ' run') + ' past this chart.',
    timelineRows.length === 0 ? '' : 'Bars are measured from ' + shortDay_(today) + ' to ' + monthOption_(edge.slice(0, 7)).label + '.',
  ].filter(function(part) { return part !== ''; }).join(' ');

  const percent = income > 0 ? Math.round(totalMonthly / income * 100) : null;
  // Under the figure, one short fact; why card repayments are not in it is behind the disclosure (0.46).
  const monthlyNote = percent === null ? '' : (percent < 1 && totalMonthly > 0 ? '<1' : String(percent)) + '% of expected income';
  // The whole of it (`detail`), said behind the disclosure.
  const toCards = totalCards > 0 ? money(totalCards, display, 0) + ' to ' + subtypeWords_(cardKinds) + ' is not counted: what is bought on them is already Spending' : '';
  const monthlyDetail = [monthlyNote, toCards].filter(function(part) { return part !== ''; }).join('; ');
  const reportNote = debts.length === 0 ? ''
    : reportAge.exists && current ? 'Interest and fees so far covers all time: what has left the sheet comes from the report generated ' + reportAge.generated_text + '.' + (reportAge.old ? ' ' + reportAge.old_text : '')
    : reportAge.exists ? 'Interest and fees so far is the all-time figure from the report generated ' + reportAge.generated_text + '.' + (reportAge.old ? ' ' + reportAge.old_text : '')
    : cutoff !== '' ? 'Interest and fees so far covers the months in the sheet. All-time figures appear after the next sync.' : '';
  const missing = Object.keys(noRate);
  const monthLabel = monthOption_(month).label;
  const words = accountWords_();
  const plan = planCard_(accounts, recurring, display, today, money, tried.value);
  const actions = accountActions_().filter(function(action) { return DEBT_ACTIONS.indexOf(action.key) !== -1; })
    .map(function(action) { return { key: action.key, label: action.label, icon: action.icon, section: action.section === undefined ? '' : action.section }; });
  const figure = function(key, label, amount, note) {
    return { key: key, label: label, amount: amountText_(amount), text: money(amount, display, 0), note: note };
  };
  return {
    ok: true,
    data: {
      month:            month,
      month_label:      monthLabel,
      today:            today,
      display_currency: display,
      title:            'Debts',
      // One line of facts (0.46); the rules are behind the disclosure.
      sub:              debts.length === 0 ? '' : screenFacts_([countText_(debts.length, 'debt', 'debts'), debts.length > 1 && plan === null ? 'costliest first' : '']),
      how:              screenHow_(debts.length === 0 ? [] : [plan === null ? 'Costliest first.' : 'In the order the plan pays them.',
        timelineNote, reportAge.old ? '' : reportNote]
        .concat(plan === null || plan.meta === '' ? [] : ['The debt-free plan is ' + plan.meta + '.'])),
      note:             missing.length === 0 ? '' : 'There is no exchange rate for ' + missing.join(', ') + ', so those amounts are left out of the figures. Fetch today\u2019s rates in Settings.',
      // Where that is done, drawn with the sentence when there is one (0.53): Settings, on its Rates section.
      note_link:        ratesLink_(),
      // A debt is an account under Liabilities: New debt and Edit open its form (0.77).
      add_action: { label: words.new_debt_title, icon: 'plus' },
      form:       { new_title: words.new_debt_title, edit_title: words.edit_title, add_label: words.add_debt_label },
      actions:    actions,
      // What each means is behind its "i" (figure-info.gs); a book with no debt has nothing to explain.
      figures: explainedIf_(debts.length > 0, [
        explained_(figure('owed', 'Total owed', totalOwed, ''), totalOwedInfo_(debtRows)),
        explained_(Object.assign(figure('monthly', 'Monthly repayments', totalMonthly, monthlyNote), { detail: monthlyDetail }), monthlyRepaymentsInfo_(toCards)),
        explained_(figure('to_pay', 'Still to pay', totalToPay, 'debts with an end date'), stillToPayInfo_()),
        explained_(figure('cost', 'Cost of debt', monthCost, monthLabel), debtCostInfo_(monthLabel)),
      ]),
      count:      debts.length,
      // Where interest and fees so far comes from; '' while the sheet still holds everything.
      report: {
        exists:   reportAge.exists,
        old:      reportAge.old,
        note:     reportNote,
      },
      empty_text: 'No debts. Nothing is owed.',
      empty_icon: DEBT_EMPTY_ICON,
      debts:      debts.map(function(debt) {
        const sent = {};
        Object.keys(debt).forEach(function(key) { if (key.charAt(0) !== '_') sent[key] = debt[key]; });
        return sent;
      }),
      // `planner` was 0.84's; a page kept from then draws nothing for null. The plan (plan-view.gs, 0.91).
      planner:    null,
      plan:       plan,
      // The one list the screen draws (debts-list.gs, 0.99).
      list:       debtList_(plan, debts, actions),
      timeline: {
        show:  timelineRows.length > 0 || later.length > 0,
        title: 'When each debt ends',
        // The one fact at the right of the card's head: where the bars end.
        meta:  edge === '' ? '' : 'to ' + monthOption_(edge.slice(0, 7)).label,
        rows:  timelineRows,
        note:  timelineNote,
      },
    },
  };
}
