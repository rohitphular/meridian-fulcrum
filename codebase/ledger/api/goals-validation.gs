// =============================================================================
// LEDGER — Goals: input validation. Nothing here writes; validateGoal_ returns
// { ok: false, error, message } or { ok: true, goal } with the values to store.
// =============================================================================

// The fields of a create or an update, checked: { ok: true, goal } with the
// values to store, or the refusal with its own sentence. `existing` is the
// row being changed, or null for a new one. Order: required, kind, account,
// amounts, date, then what other goals hold.
function validateGoal_(body, existing) {
  const money = moneyFormatter_();
  const name = textOf_(body.name);
  if (name === '') return { ok: false, error: 'goal_name_required' };
  const long = textTooLong_(name, TEXT_LIMITS.name, 'The name');
  if (long !== null) return long;

  const kindKey = textOf_(body.kind);
  const kind = goalKind_(kindKey);
  if (kind === undefined) return { ok: false, error: 'goal_kind_invalid' };
  const payoff = kindKey === GOAL_PAYOFF;

  if (textOf_(body.account_id) === '') return { ok: false, error: 'goal_account_required' };
  const account = findAccount_(readAccounts_(), body.account_id);
  if (account === undefined) return { ok: false, error: 'account_not_found' };
  const accountName = textOf_(account.name);
  if (!isActive_(account)) return { ok: false, error: 'account_closed', message: accountName + ' is closed, so a goal cannot be linked to it.' };
  if (kind.types.indexOf(accountTypeKey_(account)) === -1) {
    return { ok: false, error: 'goal_account_invalid',
      message: payoff ? accountName + ' is not a debt. A goal to pay off is linked to a debt.' : accountName + ' is a debt. A goal to save up is linked to a bank, cash or investment account.' };
  }
  const currency = textOf_(account.currency_code);

  let target = 0, start = 0;
  if (textOf_(body.target_amount) === '') {
    if (!payoff) return { ok: false, error: 'goal_target_invalid' };
  } else {
    const typed = moneyField_(body.target_amount, 'goal_target_invalid');
    if (typed.ok !== true) return typed;
    if (typed.value < 0 || (!payoff && typed.value === 0)) return { ok: false, error: 'goal_target_invalid', message: payoff ? 'Enter what may still be owed at the end, zero or more, or leave it empty to pay it off completely.' : '' };
    target = typed.value;
  }
  const sameAccount = existing !== null && textOf_(existing.account_id) === String(account.id) && textOf_(existing.kind) === kindKey;
  if (payoff) {
    // What was owed when the goal was pointed at this debt: kept while it stays on it.
    const owed = goalOwed_(account);
    start = sameAccount ? roundMoney_(Number(existing.start_amount) || 0) : owed;
    if (!sameAccount && owed <= target) {
      return { ok: false, error: 'goal_nothing_to_repay',
        message: owed <= 0 ? accountName + ' owes nothing, so there is nothing to pay off.'
          : accountName + ' owes ' + money(owed, currency) + ', which is already no more than ' + money(target, currency) + '. Enter a lower amount, or leave it empty to pay it off completely.' };
    }
  } else if (textOf_(body.start_amount) !== '') {
    const typed = moneyField_(body.start_amount, 'goal_start_invalid');
    if (typed.ok !== true) return typed;
    if (typed.value < 0) return { ok: false, error: 'goal_start_invalid' };
    start = typed.value;
  }

  let targetOn = '';
  if (textOf_(body.target_on) !== '') {
    targetOn = cleanDay_(body.target_on);
    if (targetOn === '') return { ok: false, error: 'goal_date_invalid' };
    const range = dayOutOfRange_(targetOn);
    if (range !== null) return range;
    // A date already stored may have passed since; a new one has to be ahead.
    const unchanged = existing !== null && dayText_(existing.target_on) === targetOn;
    if (!unchanged && targetOn <= todayText_()) return { ok: false, error: 'goal_date_past' };
  }

  // One open goal per account: a balance is never shared between two.
  const other = readGoals_().find(function(row) {
    return isOpenGoal_(row) && textOf_(row.account_id) === String(account.id) && (existing === null || String(row.id) !== String(existing.id));
  });
  if (other !== undefined) {
    return { ok: false, error: 'goal_account_taken',
      message: accountName + ' already backs the goal \u201c' + textOf_(other.name) + '\u201d. An account backs one open goal at a time, so its balance is never counted twice. Choose another account, or close that goal first.' };
  }

  return { ok: true, goal: { name: name, kind: kindKey, account_id: String(account.id), target_amount: target, start_amount: start, target_on: targetOn, currency_code: currency } };
}
