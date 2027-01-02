// =============================================================================
// LEDGER — What Forecast adds to the bills that are known (1.6): the everyday
// spending still in the budget, and the extra for debts. Both are the budget's
// own amounts; no one types them for the forecast.
//   everyday  what each target has left once its bills are taken out of it
//             (they are counted on their own days), the part not spent yet,
//             spread over the days left of its month (1.20)
//   extra     on its own day of the month (1.16), until the debts of the plan are clear
// A loan is also followed day by day, so its repayments stop when it is clear.
// Safe to spend does not take any of this off: what it answers is how much is
// left for exactly that spending. It says when that is less than the budget
// needs (everydayNeed_).
// =============================================================================

// How far an account is looked ahead on before a day's spending is taken from it.
const ESTIMATE_LOOK_DAYS = 31;

// { daily(month) → an amount a day, extraOf(month) → { on, amount }, debts,
// account_ids, display }. `tried` is an extra that is only being looked at
// (Debts, 1.5), or undefined for the one in the budget.
function forecastEstimates_(accounts, recurring, display, today, tried) {
  const choices = safeChoices_(accounts, recurring, display, today);
  const plan = debtPlan_(accounts, recurring, planChosen_(tried), display, today, true);
  const month = today.slice(0, 7);
  const cardLike = spendableDebtSubtypes_();
  return {
    display: display, account_ids: choices.accounts.map(function(row) { return String(row.id); }),
    daily: everydayDaily_(accounts, recurring, display, today),
    extraOf: function(of) {
      const amount = of === month ? plan.left : plan.chosen.extra;
      const on = extraDay_(plan.chosen, of);
      // Its day has been and it has not: it is still to go.
      return { on: on < today ? today : on, amount: amount };
    },
    // In the order they are paid. One with no rate entered and an end date keeps to that date: what it still costs is not known.
    debts: plan.ordered[plan.order].map(function(debt) { return { debt: debt, inPlan: true }; }).concat(plan.outside.map(function(debt) { return { debt: debt, inPlan: false }; })).map(function(one) {
      const ends = recurring.some(function(row) { return isActive_(row) && textOf_(row.to_account_id) === one.debt.id && dayText_(row.end_on) !== ''; });
      return { id: one.debt.id, inPlan: one.inPlan, left: one.debt.left, rate: one.debt.rate || 0, since: today, stops: !isSpendableDebt_(one.debt.row, cardLike) && (one.debt.rate !== null || !ends) };
    }),
  };
}

// What everyday spending comes to a day in a month, in the display currency: of each target, what is neither spent nor
// still to go out as a bill. A bill that may be recorded already is taken as recorded, as the forecast takes it.
function everydayDaily_(accounts, recurring, display, today) {
  const month = today.slice(0, 7), categories = categoryIndex_(), budgets = existingSheet_(BUDGETS_SHEET) === null ? [] : readBudgets_(budgetsSheet_()), currencyOf = {}, known = {}, spent = {};
  const daysIn = function(one) { return new Date(Date.UTC(Number(one.slice(0, 4)), Number(one.slice(5, 7)), 0)).getUTCDate(); };
  const worth = function(amount, currency, day) {
    try { return roundMoney_(convert_(Number(amount) || 0, currency, display, day)); }
    catch (error) { if (error.message !== 'no_rate') throw error; return 0; }
  };
  const isSpending = function(key) { return categories[key] !== undefined && textOf_(categories[key].kind_key) === SPENDING_KIND; };
  accounts.forEach(function(row) { currencyOf[String(row.id)] = textOf_(row.currency_code); });
  // All that is recorded from this month on, what is entered with a later date too: that is counted on its own day.
  liveRows_(readTransactions_()).forEach(function(row) {
    const day = transactionDay_(row), key = textOf_(row.subcategory_key), currency = currencyOf[textOf_(row.from_account_id)];
    if (day.slice(0, 7) < month || currency === undefined || !isSpending(key)) return;
    const at = day.slice(0, 7) + ' ' + key;
    spent[at] = (spent[at] || 0) + worth(row.from_amount, currency, day < today ? day : today);
  });
  const bills = recurring.filter(function(row) { return isActive_(row) && isSpending(textOf_(row.subcategory_key)) && currencyOf[textOf_(row.from_account_id)] !== undefined; });
  const book = occurrenceBook_(recurring);
  return function(of) {
    if (known[of] !== undefined) return known[of];
    const toCome = {};
    bills.forEach(function(row) {
      occurrencesIn_(row, of).forEach(function(date) {
        const found = book.of(row, date), key = textOf_(row.subcategory_key);
        if (found.state === 'open' && found.possible === null) toCome[key] = (toCome[key] || 0) + worth(row.amount, currencyOf[textOf_(row.from_account_id)], today);
      });
    });
    let left = 0;
    budgets.forEach(function(budget) {
      if (!budgetCovers_(budget, of)) return;
      left += Math.max(0, worth(budget.row.amount, textOf_(budget.row.currency_code), today) - (spent[of + ' ' + budget.key] || 0) - (toCome[budget.key] || 0));
    });
    known[of] = roundMoney_(left / (of === month ? daysIn(of) - Number(today.slice(8, 10)) + 1 : daysIn(of)));
    return known[of];
  };
}

// What that comes to over `days` days from today on, for Home's Safe to spend.
function everydayNeed_(accounts, recurring, display, today, days) {
  const daily = everydayDaily_(accounts, recurring, display, today);
  let need = 0;
  for (let i = 0; i < days; i++) need += daily(attentionDayAfter_(today, i).slice(0, 7));
  return roundMoney_(need);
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
