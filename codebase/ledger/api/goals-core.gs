// =============================================================================
// LEDGER — Goals: something to save up, or a debt to pay off, each linked to
// one account whose balance is the goal's progress.
//   view_goals    every goal with how far along it is, what is still needed
//                 and whether the recent pace is enough; and what the form draws
//   create_goal   a new goal (the same create sent twice is one row)
//   update_goal   changes one that is open
//   close_goal    closes it: the row is kept, marked reached or closed
// Every figure is in the linked account's own currency. Nothing is stored but
// the goal itself: progress, pace and state are worked out when asked for.
// An account backs one open goal at a time, so a balance is never counted
// twice. No amount is ever logged.
// =============================================================================

function goalsSheet_() {
  return getOrCreateSheet(GOALS_SHEET, GOAL_COLUMNS, { keyColumns: GOAL_KEY_COLUMNS });
}

// Every goal that is not deleted, closed ones included. Read once per data
// version. Reading never makes the tab: it first appears with the first goal.
function readGoals_() {
  return accountMemo_('goals', function() {
    if (existingSheet_(GOALS_SHEET) === null) return [];
    return liveRows_(sheetToObjects(goalsSheet_())).filter(function(row) { return textOf_(row.id) !== ''; });
  });
}

function forgetGoals_() {
  delete ACCOUNT_MEMO_.goals;
}

function isOpenGoal_(row) {
  return dayText_(row.closed_on) === '';
}

function findGoal_(rows, id) {
  const wanted = textOf_(id);
  return wanted === '' ? undefined : rows.find(function(row) { return String(row.id) === wanted; });
}

function goalKind_(key) {
  return goalKinds_().find(function(kind) { return kind.key === key; });
}

// The month `count` months after 'yyyy-MM'.
function goalAddMonths_(month, count) {
  const total = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + count;
  return Math.floor(total / 12) + '-' + twoDigits_(total % 12 + 1);
}

// Whole months from one 'yyyy-MM' to another.
function goalMonthsBetween_(from, to) {
  return (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));
}

// What a liability owes: −balance, in its own currency.
function goalOwed_(account) {
  return roundMoney_(-balanceOf_(account));
}

// What a save goal counts: an investment is worth its valuation, any other
// account its balance.
function goalHeld_(account, today) {
  return roundMoney_(accountTypeKey_(account) === INVESTMENT_TYPE ? valueOf_(account, today) : balanceOf_(account));
}

// ── What every goal is worked out from ────────────────────────────────────────

// Read once for a whole list of goals: the accounts, each linked account's
// net change month by month (received − sent, from its own transactions), and
// what the running monthly repayment schedules pay each debt. `shared` may
// hand over what the caller has already read ({ accounts, recurring, money }),
// so a screen that also needs them reads each tab once.
function goalContext_(goals, shared) {
  const given = shared === undefined || shared === null ? {} : shared;
  const today = todayText_();
  const display = settingValue_('display_currency');
  const accountOf = {};
  (given.accounts === undefined ? readAccounts_() : given.accounts).forEach(function(row) { accountOf[String(row.id)] = row; });
  const has = function(object, key) { return Object.prototype.hasOwnProperty.call(object, key); };

  const changes = {};
  goals.forEach(function(row) { changes[textOf_(row.account_id)] = {}; });
  liveRows_(readTransactions_()).forEach(function(row) {
    const to = String(row.to_account_id), from = String(row.from_account_id);
    const received = has(changes, to), sent = has(changes, from);
    if (!received && !sent) return;
    const month = transactionDay_(row).slice(0, 7);
    if (received) changes[to][month] = (changes[to][month] || 0) + (Number(row.to_amount) || 0);
    if (sent) changes[from][month] = (changes[from][month] || 0) - (Number(row.from_amount) || 0);
  });

  // As on Debts (isRunningRepayment_): what is paid to a debt every month by
  // schedule, in the debt's own currency at today's rate. A schedule whose
  // currency has no rate is left out, so the recent pace is used instead.
  const scheduled = {};
  const wanted = goals.some(function(row) { return textOf_(row.kind) === GOAL_PAYOFF; });
  (!wanted ? [] : given.recurring === undefined ? readRecurring_() : given.recurring).forEach(function(row) {
    const debtId = textOf_(row.to_account_id);
    if (!has(changes, debtId) || !has(accountOf, debtId) || !isRunningRepayment_(row, today)) return;
    if (textOf_(row.frequency) !== RECURRING_MONTHLY || dayText_(row.start_on) > today) return;
    const payer = has(accountOf, textOf_(row.from_account_id)) ? accountOf[textOf_(row.from_account_id)] : accountOf[debtId];
    try {
      scheduled[debtId] = (scheduled[debtId] || 0) + convert_(roundMoney_(Number(row.amount) || 0), textOf_(payer.currency_code), textOf_(accountOf[debtId].currency_code), today);
    } catch (error) {
      if (error.message !== 'no_rate') throw error;
    }
  });

  return { today: today, month: today.slice(0, 7), display: display, accountOf: accountOf, changes: changes, scheduled: scheduled,
    cutoff: currentCutoff_(), money: given.money === undefined ? moneyFormatter_() : given.money, states: goalStates_(), words: goalWords_() };
}

// How fast the account has been moving: { known, monthly, months, source }.
//   schedule — a debt with a running monthly repayment schedule: its amount
//   recent   — the average net change over the last GOAL_PACE_MONTHS whole
//              months before this one, counting only months the account was
//              tracked for from their first day and that are still in the sheet
// `known` is false when there is no such month.
function goalPace_(row, account, ctx) {
  const id = String(account.id);
  if (textOf_(row.kind) === GOAL_PAYOFF && ctx.scheduled[id] > 0) {
    return { known: true, monthly: roundMoney_(ctx.scheduled[id]), months: [], source: 'schedule' };
  }
  const tracking = wallTimeText_(account.tracking_from).slice(0, 10);
  const floor = ctx.cutoff > tracking ? ctx.cutoff : tracking;
  const months = [];
  let sum = 0;
  for (let month = previousMonth_(ctx.month), n = 0; n < GOAL_PACE_MONTHS; month = previousMonth_(month), n++) {
    if (month + '-01' < floor) break;
    months.unshift(month);
    sum += ctx.changes[id][month] || 0;
  }
  if (months.length === 0) return { known: false, monthly: 0, months: [], source: 'recent' };
  return { known: true, monthly: roundMoney_(sum / months.length), months: months, source: 'recent' };
}

// 'Sep, Oct and Nov 2026'
function goalMonthsText_(months) {
  const names = months.map(function(month) { return monthOption_(month).short_label; });
  const sameYear = months.every(function(month) { return month.slice(0, 4) === months[0].slice(0, 4); });
  const shown = sameYear ? names.map(function(name, i) { return i === names.length - 1 ? name : name.slice(0, 3); }) : names;
  return shown.length === 1 ? shown[0] : shown.slice(0, -1).join(', ') + ' and ' + shown[shown.length - 1];
}

// One goal as the screen draws it. Everything is worked out here:
//   save     progress = what the account holds − the starting amount, of the
//            target; reached when progress ≥ target
//   pay-off  progress = what was owed at the start − what is owed now, of
//            (owed at the start − what may still be owed); reached when what
//            is owed now ≤ what may still be owed
//   needed each month = what is still needed ÷ the months to the target date
//            (this month to its month, at least one)
//   on track when the pace is at least that; behind when it is not, when the
//            date has passed, or (with no date) when nothing is being added
function goalStanding_(row, ctx) {
  const id = String(row.id);
  const kindKey = textOf_(row.kind);
  const kind = goalKind_(kindKey);
  const payoff = kindKey === GOAL_PAYOFF;
  const accountId = textOf_(row.account_id);
  const account = Object.prototype.hasOwnProperty.call(ctx.accountOf, accountId) ? ctx.accountOf[accountId] : null;
  const accountName = account === null ? '' : textOf_(account.name);
  const currency = account === null ? textOf_(row.currency_code) : textOf_(account.currency_code);
  const money = ctx.money;
  const tidy = function(amount) { return budgetMoney_(money, amount, currency); };
  const about = function(amount) { return 'about ' + money(Math.round(amount), currency, 0); };
  const target = roundMoney_(Number(row.target_amount) || 0);
  const start = roundMoney_(Number(row.start_amount) || 0);
  const targetOn = dayText_(row.target_on);

  const now = account === null ? 0 : payoff ? goalOwed_(account) : goalHeld_(account, ctx.today);
  const total = payoff ? roundMoney_(start - target) : target;
  const progress = payoff ? roundMoney_(start - now) : roundMoney_(now - start);
  const achieved = account !== null && (payoff ? now <= target : progress >= target);
  const needed = achieved ? 0 : payoff ? roundMoney_(now - target) : roundMoney_(target - progress);
  const percent = achieved ? 100 : total > 0 ? Math.max(0, Math.min(99.99, progress / total * 100)) : 0;

  const open = account !== null && isActive_(account);
  const pace = open ? goalPace_(row, account, ctx) : { known: false, monthly: 0, months: [], source: 'recent' };
  const period = pace.months.length === 1 ? 'the last full month' : 'the last ' + pace.months.length + ' full months';
  const paceWords = pace.source === 'schedule' ? 'your schedule repays ' + tidy(pace.monthly) + ' a month'
    : (payoff ? 'you repay ' : 'you add ') + about(pace.monthly) + ' a month';
  const andNeed = pace.source === 'schedule' ? ' and you need ' : ' and need ';
  const stillWords = payoff ? 'on balance nothing was repaid over ' + period : 'the balance has not grown over ' + period;
  // The month the pace gets there, or '' when it never does within the cap.
  const monthsToGo = pace.known && pace.monthly > 0 && needed > 0 ? Math.ceil(needed / pace.monthly) : 0;
  const projected = monthsToGo > 0 && monthsToGo <= GOAL_MONTHS_CAP ? monthOption_(goalAddMonths_(ctx.month, monthsToGo)).short_label : '';
  const reach = projected === '' ? 'at this pace it takes more than ' + (GOAL_MONTHS_CAP / 12) + ' years' : 'at this pace you reach it in ' + projected;
  const monthsLeft = targetOn === '' ? 0 : Math.max(1, goalMonthsBetween_(ctx.month, targetOn.slice(0, 7)));
  const monthlyNeeded = targetOn === '' || needed === 0 ? 0 : roundMoney_(needed / monthsLeft);

  let state, text;
  if (!open) {
    state = 'account_closed';
    text = account === null ? 'The account this goal was linked to is no longer there. Edit it to use another account, or close it.'
      : accountName + ' is closed, so this goal no longer moves. Edit it to use another account, or close it.';
  } else if (achieved) {
    state = 'achieved';
    text = payoff
      ? (now <= 0 ? 'Reached: ' + accountName + ' owes nothing.' : 'Reached: ' + accountName + ' owes ' + tidy(now) + ', within the ' + tidy(target) + ' you set.')
      : 'Reached: ' + tidy(progress) + ' saved of the ' + tidy(target) + ' target.';
    text += ' Close the goal when you are ready.';
  } else if (targetOn !== '' && targetOn < ctx.today) {
    state = 'behind';
    text = 'Behind: ' + shortDay_(targetOn) + ' has passed with ' + tidy(needed) + (payoff ? ' still to repay.' : ' still to go.');
  } else if (targetOn !== '') {
    if (!pace.known) {
      state = 'no_pace';
      text = 'Not enough history yet to judge the pace: you need ' + tidy(monthlyNeeded) + ' a month to reach it by ' + shortDay_(targetOn) + '.';
    } else if (pace.monthly >= monthlyNeeded) {
      state = 'on_track';
      text = 'On track: ' + paceWords + andNeed + tidy(monthlyNeeded) + '.';
    } else if (pace.monthly > 0) {
      state = 'behind';
      text = 'Behind: ' + paceWords + andNeed + tidy(monthlyNeeded) + '; ' + reach + '.';
    } else {
      state = 'behind';
      text = 'Behind: ' + stillWords + ' and you need ' + tidy(monthlyNeeded) + ' a month.';
    }
  } else if (!pace.known) {
    state = 'no_pace';
    text = 'Not enough history yet to say when: Ledger needs one full month of ' + accountName + '.';
  } else if (pace.monthly > 0) {
    state = 'on_track';
    text = projected === '' ? 'At ' + (pace.source === 'schedule' ? tidy(pace.monthly) : about(pace.monthly)) + ' a month it takes more than ' + (GOAL_MONTHS_CAP / 12) + ' years.'
      : 'At ' + (pace.source === 'schedule' ? tidy(pace.monthly) : about(pace.monthly)) + ' a month you reach it in ' + projected + '.';
  } else {
    state = 'behind';
    text = stillWords.charAt(0).toUpperCase() + stillWords.slice(1) + ', so there is no month to project.';
  }

  // The same progress in the display currency at today's rate, where it differs.
  let equivalent = '';
  if (account !== null && currency !== ctx.display) {
    try {
      equivalent = 'About ' + money(convert_(progress, currency, ctx.display, ctx.today), ctx.display, 0) + ' of '
        + money(convert_(total, currency, ctx.display, ctx.today), ctx.display, 0) + ' at today\u2019s rate.';
    } catch (error) {
      if (error.message !== 'no_rate') throw error;
    }
  }

  const facts = [];
  const fact = function(label, value) { if (value !== '') facts.push({ label: label, text: value }); };
  fact(kind === undefined ? 'Account' : kind.account_label, accountName);
  if (account !== null) fact(payoff ? 'Owed now' : 'In the account now', money(now, currency));
  if (payoff) fact('Owed at the start', money(start, currency));
  else if (start !== 0) fact('Starting amount', money(start, currency));
  fact(payoff ? 'Owe no more than' : 'Amount to save', money(target, currency));
  fact('Reach it by', targetOn === '' ? '' : shortDay_(targetOn));
  if (open && !achieved && targetOn !== '' && targetOn >= ctx.today) fact('Needed each month', tidy(monthlyNeeded));
  if (open && !achieved && pace.known) {
    fact(pace.source === 'schedule' ? 'Repayment schedule' : 'Recent pace',
      pace.source === 'schedule' ? tidy(pace.monthly) + ' a month, from Recurring' : about(pace.monthly) + ' a month (average of ' + goalMonthsText_(pace.months) + ')');
    if (pace.monthly > 0) fact('At this pace', projected === '' ? 'more than ' + (GOAL_MONTHS_CAP / 12) + ' years' : projected);
  }

  const stateInfo = ctx.states[state];
  return {
    id:              id,
    updated_at:      isoText_(row.updated_at),
    name:            textOf_(row.name),
    kind:            kindKey,
    kind_label:      kind === undefined ? '' : kind.label,
    icon:            kind === undefined ? GOAL_ICON : kind.icon,
    account_id:      accountId,
    account_name:    accountName,
    currency_code:   currency,
    state:           state,
    state_label:     stateInfo.label,
    tone:            stateInfo.tone,
    percent:         percent.toFixed(2),
    bar_label:       ctx.words.bar_label,
    progress:        amountText_(progress),
    total:           amountText_(total),
    needed:          amountText_(needed),
    monthly_needed:  targetOn === '' || !open || achieved || targetOn < ctx.today ? '' : amountText_(monthlyNeeded),
    pace:            pace.known ? amountText_(pace.monthly) : '',
    pace_source:     pace.known ? pace.source : '',
    progress_text:   tidy(progress) + ' of ' + tidy(total) + (payoff ? ' repaid' : ' saved'),
    needed_text:     achieved || !open ? '' : tidy(needed) + (payoff ? ' still to repay' : ' to go'),
    percent_text:    Math.floor(percent) + '%',
    equivalent_text: equivalent,
    status_text:     text,
    date_text:       targetOn === '' ? '' : 'by ' + shortDay_(targetOn),
    facts:           facts,
    close_label:     state === 'achieved' ? ctx.words.reached_label : ctx.words.close_label,
    // What the form starts from when this goal is edited.
    values: {
      name:          textOf_(row.name),
      kind:          kindKey,
      account_id:    accountId,
      target_amount: payoff && target === 0 ? '' : fieldText_(target),
      start_amount:  payoff || start === 0 ? '' : fieldText_(start),
      target_on:     targetOn,
    },
    // For the list of things that need attention: the sentence without its first word.
    _detail: text.indexOf('Behind: ') === 0 ? text.slice(8) : text.charAt(0).toLowerCase() + text.slice(1),
    _rank: ['achieved', 'behind', 'on_track', 'no_pace', 'account_closed'].indexOf(state), _targetOn: targetOn,
  };
}

// The open goals as the screen draws them: the ones that need something
// first (reached, then behind), then by target date, soonest first, those
// with no date last, then by name.
function openGoals_(shared) {
  const goals = readGoals_().filter(isOpenGoal_);
  if (goals.length === 0) return [];
  const ctx = goalContext_(goals, shared);
  return goals.map(function(row) { return goalStanding_(row, ctx); }).sort(function(a, b) {
    if (a._rank !== b._rank) return a._rank - b._rank;
    if (a._targetOn !== b._targetOn) return a._targetOn === '' ? 1 : b._targetOn === '' ? -1 : a._targetOn < b._targetOn ? -1 : 1;
    return a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || (a.id < b.id ? -1 : 1);
  });
}

// A goal without the fields that are only for ordering.
function goalSent_(goal) {
  const sent = {};
  Object.keys(goal).forEach(function(key) { if (key.charAt(0) !== '_') sent[key] = goal[key]; });
  return sent;
}

// ── view_goals ────────────────────────────────────────────────────────────────

// Not cached: it depends on today and on the rates.
function viewGoals_() {
  const words = goalWords_();
  const today = todayText_();
  const all = readGoals_();
  const accounts = readAccounts_();
  const open = openGoals_({ accounts: accounts });
  const nameOf = {};
  accounts.forEach(function(row) { nameOf[String(row.id)] = textOf_(row.name); });

  // The account each open goal holds, for the form's lists.
  const backs = {};
  all.filter(isOpenGoal_).forEach(function(row) { backs[textOf_(row.account_id)] = textOf_(row.name); });
  const options = accountOptions_();
  const subtypes = subtypeIndex_();
  const kinds = goalKinds_().map(function(kind) {
    return {
      key: kind.key, label: kind.label, hint: kind.hint, account_label: kind.account_label, no_accounts_text: kind.no_accounts_text, fields: kind.fields,
      accounts: options.filter(function(option) {
        const subtype = subtypes[option.subtype_key];
        return subtype !== undefined && kind.types.indexOf(textOf_(subtype.type_key)) !== -1;
      }).map(function(option) {
        const taken = Object.prototype.hasOwnProperty.call(backs, option.id);
        return { id: option.id, label: option.name + ' (' + option.currency_code + ')' + (taken ? ' \u00b7 backs \u201c' + backs[option.id] + '\u201d' : '') };
      }),
    };
  });

  const closed = all.filter(function(row) { return !isOpenGoal_(row); }).map(function(row) {
    const kind = goalKind_(textOf_(row.kind));
    const reached = textOf_(row.outcome) === GOAL_ACHIEVED;
    const account = Object.prototype.hasOwnProperty.call(nameOf, textOf_(row.account_id)) ? nameOf[textOf_(row.account_id)] : '';
    return {
      id: String(row.id), name: textOf_(row.name), icon: kind === undefined ? GOAL_ICON : kind.icon,
      badge: { label: reached ? 'Reached' : 'Closed', tone: reached ? 'ok' : '' },
      text: [kind === undefined ? '' : kind.label, account, 'closed ' + shortDay_(dayText_(row.closed_on))].filter(function(part) { return part !== ''; }).join(' \u00b7 '),
      _closedOn: dayText_(row.closed_on),
    };
  }).sort(function(a, b) {
    return a._closedOn > b._closedOn ? -1 : a._closedOn < b._closedOn ? 1 : a.name.toLowerCase().localeCompare(b.name.toLowerCase());
  }).map(goalSent_);

  return {
    ok: true,
    data: {
      today:        today,
      title:        words.title,
      sub:          words.sub,
      icon:         GOAL_ICON,
      add_label:    words.add_label,
      empty_text:   words.empty_text,
      goals:        open.map(goalSent_),
      closed_title: words.closed_title,
      closed:       closed,
      edit_label:   words.edit_label,
      confirm: { text: words.confirm_text, yes_label: words.confirm_label, no_label: words.keep_label },
      form: {
        new_title:    words.new_title,
        edit_title:   words.edit_title,
        name_label:   words.name_label,
        name_max:     TEXT_LIMITS.name,
        kind_label:   words.kind_label,
        kinds:        kinds,
        date_label:   words.date_label,
        date_hint:    words.date_hint,
        date_min:     goalTomorrow_(today),
        date_max:     LATEST_DAY,
        save_label:   words.save_label,
        cancel_label: words.cancel_label,
        note:         words.sharing_text,
        accounts_label: words.accounts_label,
      },
    },
  };
}

function goalTomorrow_(today) {
  return new Date(Date.parse(today + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
}

// ── What a request holds ──────────────────────────────────────────────────────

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

// ── create_goal, update_goal, close_goal ──────────────────────────────────────

function createGoal_(body) {
  const request = requestIdOf_(body);
  if (request.ok !== true) return request;
  // Read again, under the lock: never from what an earlier request saw.
  forgetGoals_();
  if (request.id !== '') {
    const saved = readGoals_().find(function(row) { return textOf_(row.request_id).toLowerCase() === request.id; });
    if (saved !== undefined) {
      console.log('createGoal_: already_saved=' + saved.id);
      return { ok: true, data: { id: String(saved.id), updated_at: isoText_(saved.updated_at), already_saved: true, message: 'Already saved: ' + textOf_(saved.name) + '.' } };
    }
  }
  const checked = validateGoal_(body, null);
  if (checked.ok !== true) return checked;
  const row = appendObject_(goalsSheet_(), stampCreate_(Object.assign(checked.goal, { closed_on: '', outcome: '', request_id: request.id })));
  forgetGoals_();
  console.log('createGoal_: id=' + row.id + ' kind=' + row.kind);
  return { ok: true, data: { id: String(row.id), updated_at: row.updated_at, message: 'Saved ' + row.name + '.' } };
}

// The open goal a request names, with its copy checked as current, or the refusal.
function goalToChange_(body) {
  forgetGoals_();
  const row = findGoal_(readGoals_(), body.id);
  if (row === undefined) return { ok: false, error: 'goal_not_found' };
  if (!isOpenGoal_(row)) return { ok: false, error: 'goal_closed' };
  const stale = checkFresh_(row, body.expected_updated_at);
  if (stale !== null) return stale;
  return { ok: true, row: row };
}

function updateGoal_(body) {
  const found = goalToChange_(body);
  if (found.ok !== true) return found;
  const row = found.row;
  const checked = validateGoal_(body, row);
  if (checked.ok !== true) return checked;
  Object.assign(row, checked.goal);
  writeObject_(goalsSheet_(), stampUpdate_(row));
  forgetGoals_();
  console.log('updateGoal_: id=' + row.id);
  return { ok: true, data: { id: String(row.id), updated_at: row.updated_at, message: 'Saved ' + row.name + '.' } };
}

// Closes it today. Whether it had been reached is worked out here, at the
// moment it is closed, and kept with the row.
function closeGoal_(body) {
  const found = goalToChange_(body);
  if (found.ok !== true) return found;
  const row = found.row;
  const reached = goalStanding_(row, goalContext_([row])).state === 'achieved';
  row.closed_on = todayText_();
  row.outcome = reached ? GOAL_ACHIEVED : GOAL_CLOSED;
  writeObject_(goalsSheet_(), stampUpdate_(row));
  forgetGoals_();
  console.log('closeGoal_: id=' + row.id + ' outcome=' + row.outcome);
  return { ok: true, data: { id: String(row.id), updated_at: row.updated_at, closed_on: row.closed_on, outcome: row.outcome,
    message: reached ? textOf_(row.name) + ' is reached and closed.' : textOf_(row.name) + ' is closed.' } };
}

// ── What Home shows ───────────────────────────────────────────────────────────

// The first few open goals, each with its bar and its one sentence; null when
// there is no open goal, so Home shows nothing.
function goalsCard_(open) {
  if (open.length === 0) return null;
  const words = goalWords_();
  const more = open.length - GOAL_HOME_COUNT;
  return {
    title: words.title, icon: GOAL_ICON, section: 'goals', link_label: words.home_link,
    rows: open.slice(0, GOAL_HOME_COUNT).map(function(goal) {
      return { id: goal.id, name: goal.name, icon: goal.icon, tone: goal.tone, state_label: goal.state_label, percent: goal.percent, percent_text: goal.percent_text,
        bar_label: goal.bar_label, progress_text: goal.progress_text, status_text: goal.status_text };
    }),
    more_text: more > 0 ? 'and ' + more + ' more' : '',
  };
}
