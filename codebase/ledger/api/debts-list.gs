// =============================================================================
// LEDGER — Debts: the one list on the screen (0.99). Every debt is in it once,
// in the order the plan pays them, with everything else there is to say about
// it behind a press: view_debts sends it as `list`.
// =============================================================================

// The labels of a debt that ask for something; the others are said when it is opened.
const DEBT_ALERTS = ['above_zero', 'over_limit'];

// `plan` is planCard_'s, or null when nothing is owed; `debts` are view_debts'
// own, each with its `_facts`; `actions` what can be done with any of them.
function debtList_(plan, debts, actions) {
  const debtOf = {}, placed = {};
  debts.forEach(function(debt) { debtOf[debt.id] = debt; });
  const entry = function(debt, step, left) {
    placed[debt.id] = true;
    const missed = step !== null && step.tone === 'danger' && step.by_text !== '';
    const flags = debt.flags.filter(function(flag) { return DEBT_ALERTS.indexOf(flag.key) !== -1; }).map(function(flag) { return { label: flag.label, tone: flag.tone }; });
    if (missed) flags.unshift(screenBadge_(step.by_text, 'danger'));
    return {
      id: debt.id, n: step === null ? '' : step.n, name: debt.name, icon: debt.icon, flags: flags,
      short: screenFacts_([debt.rate === '' ? 'no rate entered' : debt.rate === '0' ? 'no interest' : rateText_(Math.round(Number(debt.rate) * 10) / 10) + '%',
        step === null || left ? '' : step.when === 'Never' ? 'never clears' : 'clear by ' + step.when]),
      end_text: debt._end,
      facts: [{ label: 'Owed', text: debt.owed_text + (debt.owed_label === 'owed' ? '' : debt.owed_label.slice(4)) }].concat(debt._facts,
        step === null || step.by === '' || missed ? [] : [{ label: 'Pay by', text: monthOption_(step.by).label }]),
      limit: debt.limit,
      by: step === null ? '' : step.by,
      actions: (step === null ? [] : step.actions).concat(actions),
    };
  };
  const listed = function(steps, left) {
    return steps.filter(function(step) { return debtOf[step.id] !== undefined; }).map(function(step) { return entry(debtOf[step.id], step, left); });
  };
  const rows = plan === null ? [] : listed(plan.rows, false);
  const out = plan === null ? [] : listed(plan.out.rows, true);
  // What the plan does not know: nothing owed on it, or no exchange rate.
  const rest = debts.filter(function(debt) { return placed[debt.id] !== true; }).map(function(debt) { return entry(debt, null, false); });
  return rows.length === 0 && out.length === 0
    ? { rows: rest, shown: PLAN_SHOWN, more_label: 'Show all ' + rest.length, less_label: 'Show fewer', out: { title: '', rows: [] } }
    : { rows: rows, shown: PLAN_SHOWN, more_label: 'Show all ' + (rows.length + out.length + rest.length), less_label: 'Show fewer', out: { title: 'Not in the plan', rows: out.concat(rest) } };
}
