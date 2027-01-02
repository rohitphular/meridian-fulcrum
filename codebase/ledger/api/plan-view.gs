// =============================================================================
// LEDGER — The debt plan on Debts (0.91): its figures, this month's one
// instruction and the list, in words. view_debts sends it as `plan`.
// =============================================================================

const PLAN_TITLE = 'Debt-free plan';
const PLAN_ORDER_LABELS = { rate: 'Highest interest', cash: 'Frees up cash soonest', size: 'Smallest debt', family: 'Family and friends', mine: 'My own order' };
// The list is folded after this many debts.
const PLAN_SHOWN = 5;

// null when nothing is owed. `tried` is an extra that is only looked at (1.5), or null.
function planCard_(accounts, recurring, display, today, money, tried) {
  const plan = debtPlan_(accounts, recurring, planChosen_(tried), display, today, false);
  if (plan.book.debts.length === 0 && plan.lost.length === 0) return null;
  const subtypes = subtypeIndex_(), chosen = plan.chosen, run = plan.run, order = plan.ordered[plan.order];
  const about = function(amount) { return money(Math.round(amount), display, 0); };
  const tidy = function(amount, currency) { return money(amount, currency, Number.isInteger(amount) ? 0 : MONEY_DECIMALS); };
  const label = function(n) { return monthOption_(monthAfter_(plan.month, n)).short_label; };
  const byLabel = function(month) { return monthOption_(month).short_label; };
  const names = function(debts) { return debts.map(function(debt) { return debt.name; }).join(', '); };
  const missed = {};
  run.missed.forEach(function(debt) { missed[debt.id] = true; });
  const never = order.filter(function(debt) { return run.ends[debt.id] === undefined; });

  const row = function(debt, n, left) {
    const subtype = subtypes[textOf_(debt.row.subtype_key)], by = chosen.by[debt.id], ends = run.ends[debt.id];
    const starts = debt.startOn > today && debt.startOn.slice(0, 7) > plan.month;
    return {
      id: debt.id, n: left ? '' : String(n + 1), name: debt.name,
      icon: subtype === undefined || textOf_(subtype.icon) === '' ? 'card' : textOf_(subtype.icon),
      line: screenFacts_([money(debt.owed, debt.currency, 0) + ' owed' + (debt.currency === display ? '' : ' (' + about(debt.left) + ')'), debt.rate === null ? 'no rate entered' : debt.rate === 0 ? 'no interest' : rateText_(debt.rate) + '%',
        debt.monthly > 0 ? about(debt.monthly) + ' a month' + (starts ? ' from ' + byLabel(debt.startOn.slice(0, 7)) : '') : 'no repayment']),
      when: left ? 'Left out' : ends === undefined ? 'Never' : label(ends),
      when_note: left ? '' : ends === undefined ? 'not at this rate' : 'cleared',
      by: by === undefined ? '' : by, tone: missed[debt.id] === true ? 'danger' : 'info',
      by_text: left || by === undefined ? '' : missed[debt.id] === true ? 'Not by ' + byLabel(by) : 'By ' + byLabel(by),
      actions: left ? [{ key: 'plan-in', label: 'Include', icon: 'plus' }] : [
        n > 0 ? { key: 'plan-first', label: 'First', icon: 'flag' } : null, n > 0 ? { key: 'plan-up', label: 'Up', icon: 'above' } : null,
        n < order.length - 1 ? { key: 'plan-down', label: 'Down', icon: 'below' } : null,
        { key: 'plan-by', label: 'Date', icon: 'calendar' }, { key: 'plan-out', label: 'Exclude', icon: 'x' },
      ].filter(function(action) { return action !== null; }),
    };
  };

  const figures = order.length === 0 ? [] : [
    { key: 'free', label: 'Debt-free', text: run.done ? label(run.months) : 'No date yet', note: run.done ? (run.months === 0 ? 'this month' : 'in ' + monthsText_(run.months)) : 'what is paid is not enough' },
  ].concat(!run.done ? [] : [{ key: 'interest', label: 'Interest until then', text: about(run.interest), note: '' }]);
  if (plan.without !== null && run.done) {
    const sooner = plan.without.done ? plan.without.months - run.months : 0, saved = roundMoney_(plan.without.interest - run.interest);
    figures.push(!plan.without.done ? { key: 'saved', label: 'Without the extra', text: 'No date', note: 'it is never all cleared' }
      : { key: 'saved', label: 'The extra saves', text: about(Math.max(0, saved)), note: sooner > 0 ? countText_(sooner, 'month', 'months') + ' sooner' : 'no sooner' });
  }

  const kept = planChosen_(), trying = typeof tried === 'number' && (tried !== kept.extra || kept.unrated !== '');
  const room = order.length === 0 ? null : extraRoom_(accounts, recurring, display, today, money, tried);
  const missing = plan.book.unrated;
  const months = [];
  for (let n = 0; n <= PLAN_BY_MONTHS; n++) { const month = monthAfter_(plan.month, n); months.push({ value: month, label: monthOption_(month).label }); }
  return {
    title: PLAN_TITLE,
    // What the date and the interest do not count.
    meta: plan.outside.length === 0 ? '' : 'without ' + (plan.outside.length < 3 ? plan.outside.map(function(debt) { return debt.name; }).join(' and ') : countText_(plan.outside.length, 'debt', 'debts')),
    figures: figures,
    // What to do this month, in one sentence; '' when there is nothing to say.
    advice: order.length === 0 ? '' : trying ? 'With ' + (chosen.extra === 0 ? 'nothing' : tidy(chosen.extra, display)) + ' extra a month: ' + planAdvice_(plan, tidy, display).replace(/^[A-Z]/, function(one) { return one.toLowerCase(); }) : planAdvice_(plan, tidy, display),
    warnings: [
      room === null ? '' : room.warning,
      never.length === 0 ? '' : 'What is paid each month never clears ' + names(never) + '. Raise the extra.',
      run.missed.length === 0 ? '' : 'Not cleared by the date given: ' + names(run.missed) + '. Raise the extra, or choose a later month.',
    ].concat(planFreed_(plan, accounts, recurring, display, today).map(function(one) {
      return one.name + ' is cleared. Stop its repayment on Recurring, and add its ' + about(one.monthly) + ' a month to the extra in Budget.';
    })).concat([
      missing.length === 0 ? '' : 'There is no exchange rate for ' + missing.join(', ') + ', so those debts are not in the plan.',
      chosen.unrated === '' ? '' : 'There is no exchange rate for ' + chosen.unrated + ', so the extra is not counted.',
    ]).filter(function(text) { return text !== ''; }),
    // A calculator: the amount that counts is set on Budget.
    extra: {
      label: 'Try an extra each month (' + display + ')', value: chosen.extra === 0 ? '' : fieldText_(chosen.extra), button: 'Try it', trying: trying,
      note: kept.extra === 0 ? 'Nothing extra is in your budget yet.' : tidy(kept.extra, display) + ' a month is in your budget.',
      // What can be afforded, from the forecast (plan-room.gs).
      spare: room === null ? '' : room.note,
      use: trying ? { label: 'Use in my budget', value: chosen.extra === 0 ? '' : fieldText_(chosen.extra) } : null,
      reset: trying ? 'Back to ' + (kept.extra === 0 ? 'none' : tidy(kept.extra, display)) : '',
    },
    order: {
      label: 'Pay first', value: plan.order,
      options: plan.keys.map(function(key) {
        const one = plan.runs[key];
        return { value: key, label: PLAN_ORDER_LABELS[key] + (order.length === 0 ? '' : one.done ? ' \u00b7 ' + label(one.months) + ' \u00b7 ' + about(one.interest) : ' \u00b7 no date') };
      }),
    },
    by: { label: 'Pay by', none: 'No date', save: 'Save', cancel: 'Cancel', options: months },
    rows: order.map(function(debt, n) { return row(debt, n, false); }),
    shown: PLAN_SHOWN, more_label: 'Show all ' + order.length, less_label: 'Show fewer',
    out: { title: 'Not in the plan', rows: plan.outside.map(function(debt) { return row(debt, 0, true); }) },
    how: screenHow_(['Each choice under Pay first shows the month you are debt-free and the interest until then.',
      'Each debt goes on being paid what it is paid now. The extra goes to the first in the list; when one is cleared, its repayment moves to the next.',
      'A debt with a date gets its share each month first, whatever the order.',
      figures.some(function(one) { return one.key === 'saved' && one.label === 'The extra saves'; }) ? 'The extra saves is the interest you do not pay, and the months you gain, against paying no extra at all.' : '',
      room === null ? '' : 'What is spare is the least your everyday accounts hold between this extra and the next pay, after bills and the everyday spending of your budget.',
      'An estimate: interest once a month at the rate on the account. New spending on a card and fees are not in it.',
      plan.book.debts.some(function(debt) { return debt.currency !== display; }) ? 'Debts in other currencies are counted at today\u2019s rate.' : '',
      plan.book.debts.some(function(debt) { return ownershipOf_(debt.row) < 100; }) ? 'A debt you share is counted whole: the plan is about all that has to be paid.' : '',
      plan.keys.indexOf('family') === -1 ? 'Family and friends can be paid first once a debt has that type.' : '']),
  };
}

// 'This month, pay the £300 extra to Card.' What was paid on top already counts.
function planAdvice_(plan, tidy, display) {
  const first = plan.run.first, text = function(amount) { return tidy(roundMoney_(amount), display); };
  const list = function(parts) { return parts.length < 2 ? parts.join('') : parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1]; };
  const top = plan.ordered[plan.order][0].name;
  if (plan.chosen.extra > 0 && plan.left === 0) return 'This month\u2019s extra is paid: ' + text(plan.paid) + '. ' + top + ' is next.';
  // Nothing on top: where the next repayment that comes free goes.
  if (plan.left === 0) return 'Put any extra money on ' + top + ' first.';
  const so = plan.paid > 0 ? text(plan.paid) + ' of this month\u2019s extra is paid. Pay ' : 'This month, pay ';
  if (first.length === 0) return '';
  return first.length === 1 ? so + text(first[0].amount) + ' extra to ' + first[0].debt.name + '.'
    : so + list(first.map(function(one) { return text(one.amount) + ' to ' + one.debt.name; })) + ', on top of the repayments.';
}
