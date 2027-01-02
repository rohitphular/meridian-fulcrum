// =============================================================================
// LEDGER — Budget: what is put to the debts each month on top of their
// repayments (1.5). It is set here and nowhere else; Debts only tries other
// amounts. It is kept with the rest of the debt plan (plan-settings.gs), and
// is no spending and no target: a line of its own, taken off Planned surplus.
// =============================================================================

// { amount, left, day, row }: what is set aside in `month`, in the display currency, what
// of it is still to pay, the day it goes, and
// the line as the screen draws it. A month that has passed has neither, and a
// book with nothing owed has no line until an amount is set.
function budgetExtra_(month, display, today, money, noRate) {
  const none = { amount: 0, left: 0, day: 0, row: null };
  if (month < today.slice(0, 7)) return none;
  const plan = debtPlan_(readAccounts_(), readRecurring_(), planChosen_(), display, today, true), chosen = plan.chosen, extra = chosen.extra;
  if (chosen.unrated !== '') noRate[chosen.unrated] = true;
  const owed = plan.inside.length > 0;
  if (!owed && plan.lost.length === 0 && chosen.typed.extra === 0) return none;
  // Once the plan has cleared them all there is nothing to set it aside for.
  const clear = owed && plan.run.done ? monthAfter_(plan.month, plan.run.months) : '';
  const over = clear !== '' && month > clear, amount = over || !owed ? 0 : extra;
  const first = plan.run.first.length > 0 ? plan.run.first[0].debt.name : owed ? plan.ordered[plan.order][0].name : '';
  const line = chosen.unrated !== '' ? 'There is no exchange rate for ' + chosen.unrated + ', so it is not counted.'
    : extra === 0 ? 'Nothing set. Any amount clears the debts sooner.'
    : !owed ? 'Nothing in the plan is owed, so nothing is set aside.'
    : over ? 'The debts are clear by ' + monthOption_(clear).short_label + ', so nothing is set aside.'
    : screenFacts_(['on the ' + ordinal_(chosen.day), 'on top of the repayments', 'goes to ' + first + ' first']);
  return {
    amount: amount, left: month === plan.month ? Math.min(amount, plan.toPay) : amount, day: chosen.day,
    row: {
      title: 'Extra for debts', icon: 'flag', line: line, text: amount > 0 ? money(amount, display) : extra === 0 ? '' : BUDGET_DASH, amount: amountText_(amount),
      label: 'Extra each month (' + display + ')', value: extra === 0 ? '' : fieldText_(extra), day_label: 'Day of the month', day: String(chosen.day), hint: 'Leave the amount empty for none.',
      edit: extra === 0 ? 'Set' : 'Change', button: 'Save', cancel: 'Cancel',
    },
  };
}
