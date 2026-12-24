// =============================================================================
// LEDGER — Needs attention: the one list of things to act on, shown by the
// bell in the header, at the top of Home and as the installed app's badge.
//   view_attention   the list, its count, Home's first few, and Home's Goals card
// Four kinds, in this order:
//   overdue   a recurring transaction whose day has passed without being
//             confirmed (most overdue first)
//   due       one that falls today or in the next ATTENTION_DAYS days
//   reconcile an account that no longer matches its latest statement
//   goal      a goal that has fallen behind, then one that is reached
// A repayment to a debt is one of the recurring transactions: it is worded as
// a payment to that debt. The terms of an account hold no payment date
// (statement_day is the day the statement is made), so none is made up.
// Nothing is stored and nothing is written: every item is worked out from
// recurring transactions, transactions, accounts, reconciliations and goals,
// each read once. An item goes when its cause does. No amount is ever logged.
// =============================================================================

// How far ahead something due is listed.
const ATTENTION_DAYS = 7;

// How many items Home shows before "and N more".
const ATTENTION_HOME_COUNT = 5;

const ATTENTION_TITLE = 'Needs attention';
const ATTENTION_ICON = 'bell';

// The day `count` days after a yyyy-MM-dd.
function attentionDayAfter_(day, count) {
  return new Date(Date.parse(day + 'T00:00:00Z') + count * 86400000).toISOString().slice(0, 10);
}

// Recurring transactions that are overdue or due soon: one item for each, its
// latest missed day when it has one, else its next day. A day counts from the
// first of last month (and never from history that has left the sheet) to
// ATTENTION_DAYS ahead. It is confirmed as on Recurring (matchOccurrence_): by
// a transaction that carries its id, in its own subcategory, in the same
// month, or the same week for a weekly one. One that is switched off expects
// nothing.
function attentionRecurring_(recurring, accounts, today, money) {
  const accountOf = {};
  accounts.forEach(function(row) { accountOf[String(row.id)] = row; });
  const has = function(object, key) { return Object.prototype.hasOwnProperty.call(object, key); };

  const confirmed = {};
  liveRows_(readTransactions_()).forEach(function(row) {
    const id = textOf_(row.recurring_id);
    if (id === '') return;
    if (!has(confirmed, id)) confirmed[id] = [];
    confirmed[id].push({ day: transactionDay_(row), key: textOf_(row.subcategory_key) });
  });
  const isDone = function(row, date) {
    const id = String(row.id);
    if (!has(confirmed, id)) return false;
    const period = occurrencePeriod_(row, date), key = textOf_(row.subcategory_key);
    return confirmed[id].some(function(entry) { return entry.key === key && entry.day >= period.from && entry.day <= period.to; });
  };

  const month = today.slice(0, 7);
  const horizon = attentionDayAfter_(today, ATTENTION_DAYS);
  const cutoff = currentCutoff_();
  const first = previousMonth_(month) + '-01';
  const floor = cutoff > first ? cutoff : first;
  const months = [previousMonth_(month), month];
  if (horizon.slice(0, 7) !== month) months.push(horizon.slice(0, 7));

  const items = [];
  recurring.forEach(function(row) {
    if (!isActive_(row)) return;
    const days = [];
    months.forEach(function(m) {
      occurrencesIn_(row, m).forEach(function(day) { if (day >= floor && day <= horizon && !isDone(row, day)) days.push(day); });
    });
    if (days.length === 0) return;
    const missed = days.filter(function(day) { return day < today; });
    const overdue = missed.length > 0;
    const date = overdue ? missed[missed.length - 1] : days[0];

    const from = has(accountOf, textOf_(row.from_account_id)) ? accountOf[textOf_(row.from_account_id)] : null;
    const to = has(accountOf, textOf_(row.to_account_id)) ? accountOf[textOf_(row.to_account_id)] : null;
    // The amount is in the From account's currency; in the To account's when there is no From.
    const holder = from !== null ? from : to;
    const amount = holder === null ? '' : ' ' + budgetMoney_(money, roundMoney_(Number(row.amount) || 0), textOf_(holder.currency_code));
    const payment = textOf_(row.subcategory_key) === RECURRING_DEBT_REPAYMENT && to !== null && accountTypeKey_(to) === LIABILITY_TYPE;
    const what = (payment ? textOf_(to.name) + ' payment' : textOf_(row.name)) + amount;
    const away = overdue ? daysBetween_(date, today) : daysBetween_(today, date);
    const text = overdue ? what + ' was due ' + (away === 1 ? 'yesterday' : away + ' days ago') + ' and is not confirmed.'
      : what + ' is due ' + (away === 0 ? 'today' : away === 1 ? 'tomorrow' : 'in ' + away + ' days') + '.';
    items.push({
      key: 'recurring:' + row.id + ':' + date, kind: overdue ? 'overdue' : 'due', tone: overdue ? 'warn' : '', icon: payment ? 'card' : RECURRING_ICON,
      text: text, section: 'recurring', open: String(row.id) + ':' + date, month: date.slice(0, 7),
      _rank: overdue ? 0 : 1, _date: date, _name: textOf_(row.name).toLowerCase(),
    });
  });
  return items;
}

// Open accounts that no longer match their latest statement (reconcileStatus_).
function attentionAccounts_(accounts, money) {
  const items = [];
  accounts.filter(isActive_).forEach(function(row) {
    const status = reconcileStatus_(row, money);
    if (status === null || status.tone !== 'warn') return;
    const name = textOf_(row.name);
    items.push({
      key: 'reconcile:' + row.id, kind: 'reconcile', tone: 'warn', icon: 'alert',
      text: name + ' ' + status.text.charAt(0).toLowerCase() + status.text.slice(1) + '.', section: 'accounts', open: String(row.id), month: '',
      _rank: 2, _date: status.statement_date, _name: name.toLowerCase(),
    });
  });
  return items;
}

// Open goals that have fallen behind, and those that are reached and wait to be closed.
function attentionGoals_(open) {
  const items = [];
  open.forEach(function(goal) {
    if (goal.state !== 'behind' && goal.state !== 'achieved') return;
    const reached = goal.state === 'achieved';
    items.push({
      key: 'goal:' + goal.id, kind: 'goal', tone: goal.tone, icon: reached ? 'check' : GOAL_ICON,
      text: reached ? goal.name + ' is reached. Close the goal when you are ready.' : goal.name + ' is behind: ' + goal._detail,
      section: 'goals', open: goal.id, month: '',
      _rank: reached ? 4 : 3, _date: goal._targetOn === '' ? '9999' : goal._targetOn, _name: goal.name.toLowerCase(),
    });
  });
  return items;
}

// ── view_attention ────────────────────────────────────────────────────────────

// Not cached: it depends on today.
function viewAttention_() {
  const today = todayText_();
  const money = moneyFormatter_();
  // Reading never makes a tab: a book with no account yet has nothing that
  // needs attention, and one with nothing recurring has nothing due.
  const started = existingSheet_(ACCOUNTS_SHEET) !== null;
  const accounts = started ? readAccounts_() : [];
  const recurring = !started || existingSheet_(RECURRING_SHEET) === null ? [] : readRecurring_();
  const open = started ? openGoals_({ accounts: accounts, recurring: recurring, money: money }) : [];

  const items = (started ? attentionRecurring_(recurring, accounts, today, money) : [])
    .concat(attentionAccounts_(accounts, money), attentionGoals_(open))
    .sort(function(a, b) {
      if (a._rank !== b._rank) return a._rank - b._rank;
      if (a._date !== b._date) return a._date < b._date ? -1 : 1;
      return a._name < b._name ? -1 : a._name > b._name ? 1 : a.key < b.key ? -1 : 1;
    }).map(goalSent_);
  const more = items.length - ATTENTION_HOME_COUNT;
  console.log('viewAttention_: items=' + items.length + ' goals=' + open.length);
  return {
    ok: true,
    data: {
      today:       today,
      title:       ATTENTION_TITLE,
      icon:        ATTENTION_ICON,
      count:       items.length,
      // What the bell and the app's badge say to a screen reader.
      count_text:  items.length === 0 ? 'Nothing needs attention' : countText_(items.length, 'thing needs', 'things need') + ' attention',
      empty_text:  'Nothing needs attention.',
      close_label: 'Close',
      items:       items,
      // The top of Home: null when there is nothing, so Home shows no card.
      home: items.length === 0 ? null : {
        title: ATTENTION_TITLE, icon: ATTENTION_ICON,
        items: items.slice(0, ATTENTION_HOME_COUNT),
        more_text: more > 0 ? 'and ' + more + ' more' : '',
      },
      // Home's Goals card: null when there is no open goal.
      goals: goalsCard_(open.map(goalSent_)),
    },
  };
}
