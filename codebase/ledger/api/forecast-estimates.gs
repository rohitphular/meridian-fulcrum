// =============================================================================
// LEDGER — What Forecast adds to the bills that are known (1.6): the everyday
// spending still in the budget, and the extra for debts. Both are the budget's
// own amounts; no one types them for the forecast.
//   everyday  each target whose subcategory has no recurring transaction, the
//             part of it not spent yet, spread over the days left of its
//             month. What the month's card repayments already pay for is not
//             counted a second time, as in Planned surplus.
//   extra     the day after pay, until the debts of the plan are clear
// A loan is also followed day by day, so its repayments stop when it is clear.
// Safe to spend does not use any of this: what it answers is how much is left
// for exactly that spending.
// =============================================================================

// How far an account is looked ahead on before a day's spending is taken from it.
const ESTIMATE_LOOK_DAYS = 31;

// { daily(month) → an amount a day, extraOf(month) → { on, amount }, debts,
// account_ids, display }. `tried` is an extra that is only being looked at
// (Debts, 1.5), or undefined for the one in the budget.
function forecastEstimates_(accounts, recurring, display, today, tried) {
  const choices = safeChoices_(accounts, recurring, display, today);
  const plan = debtPlan_(accounts, recurring, planChosen_(tried), display, today, true);
  const month = today.slice(0, 7), daysIn = function(one) { return new Date(Date.UTC(Number(one.slice(0, 4)), Number(one.slice(5, 7)), 0)).getUTCDate(); };
  const cardLike = spendableDebtSubtypes_();
  return {
    display: display, account_ids: choices.accounts.map(function(row) { return String(row.id); }),
    daily: everydayDaily_(accounts, recurring, display, today, daysIn),
    extraOf: function(of) {
      const amount = of === month ? plan.left : plan.chosen.extra;
      const pays = choices.pay === null ? [] : occurrencesIn_(choices.pay, of);
      const on = pays.length === 0 ? of + '-' + twoDigits_(daysIn(of)) : attentionDayAfter_(pays[0], 1);
      // Pay has been and the extra has not: it is still to go.
      return { on: on < today ? today : on, amount: amount };
    },
    // In the order they are paid. One with no rate entered and an end date keeps to that date: what it still costs is not known.
    debts: plan.ordered[plan.order].map(function(debt) { return { debt: debt, inPlan: true }; }).concat(plan.outside.map(function(debt) { return { debt: debt, inPlan: false }; })).map(function(one) {
      const ends = recurring.some(function(row) { return isActive_(row) && textOf_(row.to_account_id) === one.debt.id && dayText_(row.end_on) !== ''; });
      return { id: one.debt.id, inPlan: one.inPlan, left: one.debt.left, rate: one.debt.rate || 0, since: today, stops: !isSpendableDebt_(one.debt.row, cardLike) && (one.debt.rate !== null || !ends) };
    }),
  };
}

// What everyday spending comes to a day in `month`, in the display currency.
function everydayDaily_(accounts, recurring, display, today, daysIn) {
  const month = today.slice(0, 7), categories = categoryIndex_(), budgets = existingSheet_(BUDGETS_SHEET) === null ? [] : readBudgets_(budgetsSheet_()), accountOf = {}, known = {}, spent = {}, cards = {};
  const worth = function(amount, currency, day) {
    try { return roundMoney_(convert_(Number(amount) || 0, currency, display, day)); }
    catch (error) { if (error.message !== 'no_rate') throw error; return 0; }
  };
  accounts.forEach(function(row) { accountOf[String(row.id)] = row; });
  // All that is recorded this month, what is entered with a later date too: that is counted on its own day.
  liveRows_(readTransactions_()).forEach(function(row) {
    const day = transactionDay_(row), key = textOf_(row.subcategory_key), from = accountOf[textOf_(row.from_account_id)];
    if (day.slice(0, 7) !== month || from === undefined || categories[key] === undefined || textOf_(categories[key].kind_key) !== SPENDING_KIND) return;
    spent[key] = (spent[key] || 0) + worth(row.from_amount, textOf_(from.currency_code), day);
  });
  const billed = function(key, of) {
    return recurring.some(function(row) { return isActive_(row) && textOf_(row.subcategory_key) === key && (dayText_(row.end_on) === '' || dayText_(row.end_on).slice(0, 7) >= of); });
  };
  // The months to come are taken to repay the cards as the next one does.
  const next = nextMonth_(month), repaid = function(of) {
    const at = of === month ? month : next;
    if (cards[at] === undefined) cards[at] = monthPlan_(at, function(amount, currency) { return worth(amount, currency, today); }).cardsCounted;
    return cards[at];
  };
  return function(of) {
    if (known[of] !== undefined) return known[of];
    let whole = 0, left = 0;
    budgets.forEach(function(budget) {
      if (!budgetCovers_(budget, of) || billed(budget.key, of)) return;
      const target = worth(budget.row.amount, textOf_(budget.row.currency_code), today);
      whole += target;
      left += of === month ? Math.max(0, target - (spent[budget.key] || 0)) : target;
    });
    const share = whole > 0 ? 1 - Math.min(whole, repaid(of)) / whole : 0;
    const days = of === month ? daysIn(of) - Number(today.slice(8, 10)) + 1 : daysIn(of);
    known[of] = roundMoney_(left * share / days);
    return known[of];
  };
}

// The known moves with each loan followed: a repayment is no more than what is
// still owed, and there is none after that. `moves` are in day order.
// { moves, extras: [{ on, amount }] }
function followDebts_(moves, estimates, months, today, until) {
  const debts = estimates.debts, byId = {};
  debts.forEach(function(one) { byId[one.id] = one; });
  const grow = function(one, on) {
    if (one.left > 0) one.left += one.left * one.rate / 36500 * daysBetween_(one.since, on);
    one.since = on;
  };
  const extras = months.map(estimates.extraOf).filter(function(one) { return one.amount > 0 && one.on >= today && one.on <= until; });
  const steps = moves.map(function(move, i) { return { on: move.on, move: move, at: i }; }).concat(extras.map(function(one) { return { on: one.on, extra: one, at: moves.length }; }))
    .sort(function(a, b) { return a.on < b.on ? -1 : a.on > b.on ? 1 : a.at - b.at; });
  const kept = [];
  steps.forEach(function(step) {
    if (step.extra !== undefined) {
      let pot = step.extra.amount;
      debts.forEach(function(one) {
        if (!one.inPlan || !(pot > 0)) return;
        grow(one, step.on);
        const given = Math.min(pot, Math.max(0, one.left));
        one.left = roundMoney_(one.left - given); pot = roundMoney_(pot - given);
      });
      step.extra.amount = roundMoney_(step.extra.amount - pot);
      return;
    }
    const move = step.move, one = byId[move.to];
    if (one === undefined || !(move.repays > 0)) { kept.push(move); return; }
    grow(one, step.on);
    const paid = Math.min(move.repays, Math.max(0, one.left));
    one.left = roundMoney_(one.left - paid);
    if (!one.stops || paid === move.repays) { kept.push(move); return; }
    if (paid > 0) kept.push(Object.assign({}, move, { amount: roundMoney_(move.amount * paid / move.repays) }));
  });
  return { moves: kept, extras: extras.filter(function(one) { return one.amount > 0; }) };
}

// The estimates as moves. Which account a day's spending leaves is not known:
// it is taken from the everyday account with the most to spare over the month
// that follows, so none is said to run short while another has enough.
function estimateMoves_(held, moves, extras, estimates, today, days) {
  const inDisplay = {}, pool = [];
  estimates.account_ids.forEach(function(id) {
    if (!Object.prototype.hasOwnProperty.call(held, id)) return;
    try { inDisplay[id] = convert_(1, textOf_(held[id].row.currency_code), estimates.display, today); pool.push({ id: id, drawn: 0, known: [] }); }
    catch (error) { if (error.message !== 'no_rate') throw error; }
  });
  if (pool.length === 0) return [];
  const places = {}, span = days + ESTIMATE_LOOK_DAYS;
  const placeOf = function(day) { if (places[day] === undefined) places[day] = daysBetween_(today, day); return places[day]; };
  pool.forEach(function(one) {
    const change = [];
    moves.forEach(function(move) { if (String(move.account.row.id) === one.id) change[placeOf(move.on)] = (change[placeOf(move.on)] || 0) + move.amount; });
    let running = held[one.id].now;
    for (let i = 0; i <= span; i++) { running += change[i] || 0; one.known.push(running * inDisplay[one.id]); }
  });
  const spare = function(one, at) {
    let least = Infinity;
    for (let i = at; i <= Math.min(span, at + ESTIMATE_LOOK_DAYS); i++) if (one.known[i] < least) least = one.known[i];
    return least - one.drawn;
  };
  const found = [];
  const take = function(on, at, amount, entry) {
    const from = pool.length === 1 ? pool[0] : pool.slice().sort(function(a, b) { return spare(b, at) - spare(a, at); })[0];
    from.drawn += amount;
    found.push(Object.assign({ on: on, due: on, from: from.id, to: '', account: held[from.id], amount: -roundMoney_(amount / inDisplay[from.id]), worth: amount }, entry));
  };
  for (let i = 0; i <= days; i++) {
    const on = attentionDayAfter_(today, i), daily = estimates.daily(on.slice(0, 7));
    extras.forEach(function(one) { if (one.on === on) take(on, i, one.amount, { name: 'Extra for debts', icon: 'flag', kind: 'extra' }); });
    if (daily > 0) take(on, i, daily, { name: 'Everyday spending', icon: 'wallet', kind: 'everyday' });
  }
  return found;
}
