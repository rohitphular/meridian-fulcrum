// =============================================================================
// LEDGER — Goals: the tab's shape, the kinds of goal, how the pace is measured
// and every word the screen shows. Nothing here reads or writes.
// =============================================================================

// One row per goal. A goal that has run its course is closed (closed_on, with
// outcome saying whether it had been reached) and stays in the list. One made
// by mistake can be deleted: the row stays in the sheet, marked deleted, as
// every deleted row does, and can be brought back (restore_goal).
//   kind           save | pay-off
//   account_id     the one account whose balance is the goal's progress
//   target_amount  save: how much to save. pay-off: what may still be owed
//                  at the end (0 = owe nothing)
//   start_amount   save: only what the account holds above this counts
//                  (0 = the whole balance). pay-off: what was owed when the
//                  goal was made or last pointed at an account; the server
//                  sets it, the form never sends it
//   target_on      the day to reach it by, or empty
//   currency_code  the account's currency: every amount of the row is in it
//   request_id     the id the form gave the draft, so the same create sent
//                  twice (its first answer was lost) is one row
const GOAL_COLUMNS = ['name', 'kind', 'account_id', 'target_amount', 'start_amount', 'target_on', 'currency_code', 'closed_on', 'outcome', 'request_id'];
const GOAL_KEY_COLUMNS = ['kind', 'account_id', 'target_amount'];

const GOAL_SAVE   = 'save';
const GOAL_PAYOFF = 'pay-off';

// What a closed goal's `outcome` holds.
const GOAL_ACHIEVED = 'achieved';
const GOAL_CLOSED   = 'closed';

// The recent pace is the average monthly change of the account over this many
// whole months before the current one, as far as the sheet still holds them.
const GOAL_PACE_MONTHS = 3;

// No projection is followed further than this many months.
const GOAL_MONTHS_CAP = 1200;

// How many open goals Home shows.
const GOAL_HOME_COUNT = 3;

const GOALS_TITLE = 'Goals';
const GOAL_ICON = 'flag';

// The kinds, as the form draws them: which accounts each may be linked to is
// worked out from these account types, and the fields each one has.
function goalKinds_() {
  return [
    { key: GOAL_SAVE, label: 'Save up', icon: 'safe', types: [CASH_BANK_TYPE, INVESTMENT_TYPE],
      hint: 'Progress is what one account holds.',
      account_label: 'Account',
      no_accounts_text: 'There is no open bank, cash or investment account to save in. Add one on Accounts first.',
      fields: [
        { key: 'target_amount', label: 'Amount to save', hint: 'In the account\u2019s own currency.' },
        { key: 'start_amount', label: 'Starting amount (optional)', hint: 'Only what the account holds above this counts. Leave empty to count the whole balance.' },
      ] },
    { key: GOAL_PAYOFF, label: 'Pay off a debt', icon: 'card', types: [LIABILITY_TYPE],
      hint: 'Progress is what one debt still owes.',
      account_label: 'Debt',
      no_accounts_text: 'There is no open debt to pay off.',
      fields: [
        { key: 'target_amount', label: 'Owe no more than (optional)', hint: 'Leave empty to pay it off completely.' },
      ] },
  ];
}

// The states a goal can be in, with the word on its badge and its tone.
function goalStates_() {
  return {
    achieved:       { label: 'Reached', tone: 'ok' },
    on_track:       { label: 'On track', tone: 'ok' },
    behind:         { label: 'Behind', tone: 'warn' },
    no_pace:        { label: 'No pace yet', tone: '' },
    account_closed: { label: 'Account closed', tone: '' },
  };
}

// Every other word of the screen.
function goalWords_() {
  return {
    title:          GOALS_TITLE,
    sub:            'Each goal follows one account: how far along it is, what is still needed, and whether the recent pace is enough.',
    add_label:      'New goal',
    empty_text:     'No goals yet. Add one to see how far along it is and whether the pace is enough.',
    // With goals in the Closed list and none open.
    none_open_text: 'No open goals. Add one to see how far along it is and whether the pace is enough.',
    closed_title:   'Closed',
    edit_label:     'Edit',
    close_label:    'Close goal',
    reached_label:  'Mark as reached and close',
    confirm_text:   'Close this goal? It stays in the list below, marked closed, and can no longer be changed.',
    confirm_label:  'Yes, close it',
    keep_label:     'Keep it open',
    delete_label:   'Delete',
    delete_text:    'Delete this goal? It leaves the list. Its account and transactions are not touched.',
    delete_yes:     'Yes, delete it',
    delete_no:      'Keep it',
    undo_label:     'Undo',
    new_title:      'New goal',
    edit_title:     'Edit goal',
    name_label:     'Name',
    kind_label:     'Kind of goal',
    date_label:     'Reach it by (optional)',
    date_hint:      'Leave empty to see when the recent pace gets there.',
    add_save_label: 'Add goal',
    save_label:     'Save changes',
    cancel_label:   'Cancel',
    accounts_label: 'Open Accounts',
    sharing_text:   'An account backs one open goal at a time, so a balance is never counted twice.',
    bar_label:      'Share of the goal reached',
    home_link:      'All goals',
  };
}
