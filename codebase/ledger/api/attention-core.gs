// =============================================================================
// LEDGER — Alerts: the one list of things to act on, shown by the bell in the
// header (a drawer), by the Alerts screen and as the installed app's badge.
//   view_attention   the list, its groups, its count, and Home's Goals card
// Eight kinds, in this order:
//   sheet     a row of the sheet that was changed by hand into something the
//             screens cannot count (sheet-check.gs, 0.51)
//   overdue   a recurring transaction whose day has passed and is still
//             expected: not confirmed, not recorded, not skipped (most overdue
//             first; one item each, saying how many of its days are waiting)
//   short     a bank or cash account that is expected to go below zero in the
//             next 30 days (forecast-core.gs, 0.83)
//   due       one that falls today or in the next ATTENTION_DAYS days
//   reconcile an account that no longer matches its latest statement
//   goal      a goal that has fallen behind, then one that is reached
//   rise      recurring spending whose price went up in the last 30 days
//             (recurring-costs.gs, 0.86)
//   sync      the last finished sync is more than ATTENTION_SYNC_DAYS days old,
//             so what was entered since is in no backup (0.81)
// A repayment to a debt is one of the recurring transactions: it is worded as
// a payment to that debt. The terms of an account hold no payment date
// (statement_day is the day the statement is made), so none is made up.
// Nothing is stored and nothing is written: every item is worked out from
// recurring transactions, transactions, accounts, reconciliations and goals,
// each read once. An item goes when its cause does. No amount is ever logged.
// =============================================================================

// How far ahead something due is listed.
const ATTENTION_DAYS = 7;

// A sync runs every night when it is switched on (jobs/cicd/nightly.py): after this many days without one, something stopped it.
const ATTENTION_SYNC_DAYS = 3;

const ATTENTION_TITLE = 'Alerts';

// How the list is grouped (0.56), in order, on the Alerts screen and in the
// bell's drawer alike: `kinds` are the kinds of item in it, `words` what the
// summary says after its count.
const ATTENTION_GROUPS = [
  { key: 'fix',     title: 'To fix',    words: 'to fix',    kinds: ['sheet'] },
  { key: 'overdue', title: 'Overdue',   words: 'overdue',   kinds: ['overdue'] },
  { key: 'due',     title: 'Coming up', words: 'coming up', kinds: ['short', 'due'] },
  { key: 'check',   title: 'To check',  words: 'to check',  kinds: ['reconcile', 'rise', 'sync'] },
  { key: 'goals',   title: 'Goals',     words: 'on goals',  kinds: ['goal'] },
];

// The groups that hold something. `at` is each item's place in the whole list.
function attentionGroupsOf_(items) {
  return ATTENTION_GROUPS.map(function(group) {
    const at = [];
    items.forEach(function(item, i) { if (group.kinds.indexOf(item.kind) !== -1) at.push(i); });
    return { key: group.key, title: group.title, count: at.length, words: at.length + ' ' + group.words, at: at };
  }).filter(function(group) { return group.count > 0; });
}
const ATTENTION_ICON = 'bell';

// The day `count` days after a yyyy-MM-dd.
function attentionDayAfter_(day, count) {
  return new Date(Date.parse(day + 'T00:00:00Z') + count * 86400000).toISOString().slice(0, 10);
}

// How a recurring transaction is named in a sentence, its amount with it: row => { what, payment }.
// A repayment of a debt is "<the debt> payment".
function recurringWords_(accounts, money) {
  const accountOf = {};
  accounts.forEach(function(row) { accountOf[String(row.id)] = row; });
  const find = function(id) { return Object.prototype.hasOwnProperty.call(accountOf, textOf_(id)) ? accountOf[textOf_(id)] : null; };
  return function(row) {
    const from = find(row.from_account_id), to = find(row.to_account_id);
    // The amount is in the From account's currency; in the To account's when there is no From.
    const holder = from !== null ? from : to;
    const amount = holder === null ? '' : ' ' + budgetMoney_(money, roundMoney_(Number(row.amount) || 0), textOf_(holder.currency_code));
    const payment = textOf_(row.subcategory_key) === RECURRING_DEBT_REPAYMENT && to !== null && accountTypeKey_(to) === LIABILITY_TYPE;
    return { what: (payment ? textOf_(to.name) + ' payment' : textOf_(row.name)) + amount, payment: payment };
  };
}

// Recurring transactions that are overdue or due soon: one item for each. An
// overdue one is headed by its latest missed day, and when more than one of
// its days is missed the sentence says how many and since when, so the count
// of items never hides one. Otherwise it is its next day. A day counts from
// the first of last month (and never from history that has left the sheet) to
// ATTENTION_DAYS ahead. Only an occurrence that is still expected is listed
// (occurrenceBook_): not one that is confirmed, not one a transaction saved
// without Confirm stands for, and not one that was skipped. One that is
// switched off expects nothing, and one that was stopped or has run out
// expects nothing after its last day (occurrencesIn_): a day it missed before
// that is still listed until it is confirmed or skipped.
function attentionRecurring_(recurring, accounts, today, money) {
  const words = recurringWords_(accounts, money);
  const book = occurrenceBook_(recurring);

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
      occurrencesIn_(row, m).forEach(function(day) {
        if (day < floor || day > horizon) return;
        if (book.of(row, day).state === 'open') days.push(day);
      });
    });
    if (days.length === 0) return;
    const missed = days.filter(function(day) { return day < today; });
    const overdue = missed.length > 0;
    const date = overdue ? missed[missed.length - 1] : days[0];

    const said = words(row), payment = said.payment, what = said.what;
    const ago = function(day) { const away = daysBetween_(day, today); return away === 1 ? 'yesterday' : away + ' days ago'; };
    const away = overdue ? 0 : daysBetween_(today, date);
    const text = !overdue ? what + ' is due ' + (away === 0 ? 'today' : away === 1 ? 'tomorrow' : 'in ' + away + ' days') + '.'
      : missed.length === 1 ? what + ' was due ' + ago(date) + ' and is not confirmed.'
      : what + ' is not confirmed ' + missed.length + ' times: it was last due ' + ago(date) + ', and first ' + ago(missed[0]) + '.';
    items.push({
      key: 'recurring:' + row.id + ':' + date, kind: overdue ? 'overdue' : 'due', tone: overdue ? 'warn' : '', icon: payment ? 'card' : RECURRING_ICON,
      text: text, section: 'recurring', open: String(row.id) + ':' + date, month: date.slice(0, 7),
      // How many of its days are waiting: 1 unless it is overdue more than once.
      waiting: overdue ? missed.length : 1,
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

// The sync has stopped: the reports are written at the end of every finished
// one, so their time is its time. Nothing before the first sync: there is no
// nightly run to have stopped.
function attentionSync_(today) {
  const at = readReports_().generated_at;
  if (at === '') return [];
  const day = wallTimeIn_(new Date(at), settingValue_('home_timezone')).slice(0, 10);
  const away = daysBetween_(day, today);
  if (away <= ATTENTION_SYNC_DAYS) return [];
  return [{
    key: 'sync:' + day, kind: 'sync', tone: 'warn', icon: 'sync',
    text: 'The last sync was ' + away + ' days ago. What was entered since is not backed up.', section: SETTINGS_DATA_TARGET, open: '', month: '',
    _rank: 2, _date: day, _name: 'sync',
  }];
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

  // A row of the sheet the screens cannot count as it stands comes first (sheet-check.gs, 0.51).
  // A book whose accounts tab is gone is not started either, and says so (0.52).
  const items = attentionSheet_().concat(started ? attentionRecurring_(recurring, accounts, today, money).concat(attentionShort_(accounts, recurring, today, money), attentionRises_(accounts, recurring, today, money)) : [])
    .concat(attentionAccounts_(accounts, money), started ? attentionSync_(today) : [], attentionGoals_(open))
    .sort(function(a, b) {
      if (a._rank !== b._rank) return a._rank - b._rank;
      if (a._date !== b._date) return a._date < b._date ? -1 : 1;
      return a._name < b._name ? -1 : a._name > b._name ? 1 : a.key < b.key ? -1 : 1;
    }).map(goalSent_);
  const groups = attentionGroupsOf_(items);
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
      // The same items in groups, and the line under the title that counts them.
      groups:      groups.map(function(group) { return { key: group.key, title: group.title, count: group.count, at: group.at }; }),
      summary:     groups.map(function(group) { return group.words; }).join(' \u00b7 '),
      // The way from the drawer to the screen with the whole list.
      open_label:  'Open ' + ATTENTION_TITLE,
      // Home's Goals card: null when there is no open goal.
      goals: goalsCard_(open.map(goalSent_)),
    },
  };
}
