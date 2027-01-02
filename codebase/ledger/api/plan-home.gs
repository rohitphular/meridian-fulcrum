// =============================================================================
// LEDGER — Debt progress on Home (0.92): the month the plan ends in, how that
// compares with the month it ended in when the plan was last changed, and how
// much of what was owed at the start is gone. From the same plan as Debts.
// =============================================================================

// null with no debt in the plan and none cleared. About today, as the plan is.
function planHomeCard_(plan, accounts, display, today, money) {
  const moved = planCleared_(plan, accounts, display, today);
  if (plan.inside.length === 0 && plan.lost.length === 0 && moved.cleared === 0) return null;
  // A debt with no rate is still owed: nothing is all clear, and nothing else is known of it (0.97).
  const blind = plan.inside.length === 0 && plan.lost.length > 0, lost = Object.keys(plan.lost.reduce(function(found, row) { found[textOf_(row.currency_code)] = true; return found; }, {})).sort().join(', ');
  const run = plan.run, done = plan.inside.length === 0 && !blind, whole = function(amount) { return money(Math.round(amount), display, 0); };
  const free = run.done && !blind ? monthAfter_(plan.month, run.months) : '';
  const pace = done || free === '' ? '' : planPace_(plan.chosen.aim, free);
  const gone = roundMoney_(moved.start - moved.now), percent = moved.start > 0 ? Math.max(0, Math.min(100, gone / moved.start * 100)) : 0;
  return explained_({
    title: done ? 'Debts' : 'Debt-free', go: 'debts',
    text: done ? 'All clear' : free === '' ? 'No date yet' : monthOption_(free).short_label,
    line: blind ? 'there is no exchange rate for ' + lost : done ? 'nothing in the plan is owed' : free === '' ? 'what is paid each month is not enough'
      : screenFacts_([run.months === 0 ? 'this month' : 'in ' + monthsText_(run.months), pace, lost === '' ? '' : 'without debts in ' + lost]),
    tone: pace.indexOf('behind') !== -1 || (free === '' && !done && !blind) ? 'neg' : '',
    bar: moved.start <= 0 || blind ? null : {
      percent: percent.toFixed(2), label: 'Share of the debt that is cleared',
      text: gone < 0 ? whole(-gone) + ' more owed than at the start' : whole(gone) + ' of ' + whole(moved.start) + ' cleared',
      note: moved.cleared === 0 ? '' : moved.cleared + ' of ' + countText_(moved.count, 'debt', 'debts') + ' gone',
    },
    advice: done || blind ? '' : planAdvice_(plan, function(amount, currency) { return money(amount, currency, Number.isInteger(amount) ? 0 : MONEY_DECIMALS); }, display),
  }, done || blind ? [] : debtFreeInfo_(plan.chosen.extra));
}

// '2 months ahead of plan': the month it ends in now, beside the one it ended
// in when the plan was last changed (plan-settings.gs). '' before the first change.
function planPace_(aim, free) {
  if (aim === null || aim.free === '') return '';
  const ahead = monthsBetween_(free, aim.free);
  return ahead === 0 ? 'on plan' : countText_(Math.abs(ahead), 'month', 'months') + (ahead > 0 ? ' ahead of' : ' behind') + ' plan';
}

// What the debts of the plan were when they were first entered, and are now:
// { start, now, count, cleared, from }. A debt that is closed counts as cleared. `from` is the first day one of them was entered for.
function planCleared_(plan, accounts, display, today) {
  let start = 0, count = 0, cleared = 0, from = '';
  accounts.forEach(function(row) {
    const opening = -(Number(row.opening_balance) || 0);
    if (accountTypeKey_(row) !== LIABILITY_TYPE || planIsOut_(plan.chosen, row) || !(opening > 0)) return;
    try { start += roundMoney_(convert_(opening, textOf_(row.currency_code), display, today)); }
    catch (error) { if (error.message !== 'no_rate') throw error; return; }
    count++;
    const day = dayText_(row.tracking_from);
    if (day !== '' && (from === '' || day < from)) from = day;
    if (!isActive_(row) || balanceOf_(row) >= 0) cleared++;
  });
  return { start: roundMoney_(start), now: roundMoney_(plan.inside.reduce(function(sum, debt) { return sum + debt.left; }, 0)), count: count, cleared: cleared, from: from };
}

// Debts of the plan that are cleared while their repayment is still set up:
// that money is free, and the plan does not know it. A card that is still
// used is not one: its repayment is for what is bought.
function planFreed_(plan, accounts, recurring, display, today) {
  const since = previousMonth_(today.slice(0, 7)), used = {};
  liveRows_(readTransactions_()).forEach(function(row) { if (transactionDay_(row).slice(0, 7) >= since) used[textOf_(row.from_account_id)] = true; });
  return accounts.filter(function(row) {
    return isActive_(row) && accountTypeKey_(row) === LIABILITY_TYPE && !planIsOut_(plan.chosen, row) && balanceOf_(row) >= 0 && used[String(row.id)] !== true;
  }).map(function(row) {
    const monthly = recurring.filter(function(one) { return textOf_(one.to_account_id) === String(row.id) && isRunningRepayment_(one, today); }).reduce(function(sum, one) {
      const payer = accounts.filter(function(account) { return String(account.id) === textOf_(one.from_account_id); })[0];
      try { return sum + convert_(Number(one.amount) || 0, textOf_((payer === undefined ? row : payer).currency_code), display, today) * planTimesAMonth_(one); }
      catch (error) { if (error.message !== 'no_rate') throw error; return sum; }
    }, 0);
    return { name: textOf_(row.name), monthly: roundMoney_(monthly) };
  }).filter(function(one) { return one.monthly > 0; });
}
