// =============================================================================
// LEDGER — Factory reset (0.73): the button in Settings, Data. It clears the
// sheet at once, with the code reset_data uses (clearData_ in reset-core.gs),
// and leaves a mark for the local job, because the database is on the owner's
// machine and cannot be reached from here. The next sync finds the mark before
// anything else, backs the database up, empties it and takes the mark away.
//
// The mark is the Script Property FACTORY_RESET_PROPERTY, { id, state }:
//   clearing — rows are going, or a run was cut short: pressing again finishes it
//   cleared  — the sheet is done and the database is not
// While it is there the job may not write figures back (resetRefusal_).
// =============================================================================

const FACTORY_CLEARING = 'clearing';
const FACTORY_CLEARED  = 'cleared';

function factoryMark_() {
  return readFactoryMark_(PropertiesService.getScriptProperties().getProperty(FACTORY_RESET_PROPERTY));
}

function readFactoryMark_(text) {
  if (text === null || text === '') return null;
  try {
    const mark = JSON.parse(text);
    if (REQUEST_ID_PATTERN.test(textOf_(mark.id)) && (mark.state === FACTORY_CLEARING || mark.state === FACTORY_CLEARED)) return { id: mark.id, state: mark.state };
  } catch (_) { console.warn('factoryMark_: error=unreadable'); }
  // A mark nobody can read still says that a reset was under way.
  return { id: '', state: FACTORY_CLEARING };
}

function setFactoryMark_(id, state) {
  PropertiesService.getScriptProperties().setProperty(FACTORY_RESET_PROPERTY, JSON.stringify({ id: id, state: state }));
}

// Why the local job may not write now, or null: what it worked out is from before the reset.
function resetRefusal_() {
  return factoryMark_() === null ? null : { ok: false, error: 'reset_pending' };
}

// The card in Settings, Data.
function factoryResetCard_() {
  const mark = readFactoryMark_(versions_().factory);
  return {
    title: 'Factory reset',
    hint: 'Clears everything you have entered, from the sheet at once and from the database at the next sync. Settings, exchange rates and the sign-in log stay.',
    state_text: mark === null ? '' : mark.state === FACTORY_CLEARED ? 'The sheet is cleared. The database will be cleared at the next sync.' : 'The last reset did not finish. Press Factory reset again to finish it.',
    button: 'Factory reset',
  };
}

// view_reset: what the box says before anything goes, with what the sheet holds now.
function viewReset_() {
  const count = function(rows, one, many) { return countText_(rows.length, one, many); };
  return {
    ok: true,
    data: {
      title: 'Clear everything?',
      goes_label: 'What goes:',
      goes: [
        count(liveRows_(readTransactions_()), 'transaction', 'transactions'),
        count(liveRows_(readAccounts_()), 'account', 'accounts'),
        count(liveRows_(readPayees_()), 'payee', 'payees'),
        count(liveRows_(readRecurring_()), 'recurring transaction', 'recurring transactions'),
        count(readBudgets_(budgetsSheet_()), 'budget target', 'budget targets'),
        count(liveRows_(readGoals_()), 'goal', 'goals'),
        count(liveRows_(readProjects_()), 'project', 'projects'),
        countText_(owedClaims_().length, 'amount owed to you', 'amounts owed to you'),
      ],
      notes: [
        'These are the sheet\u2019s counts. Older months that are only in the database go too.',
        'Categories, beneficiaries and the other lists go back to the starting set.',
        'It cannot be undone here. The next sync backs the database up before clearing it; anything entered since the last sync is in no backup.',
      ],
      phrase: RESET_CONFIRM_TEXT,
      phrase_label: 'Type ' + RESET_CONFIRM_TEXT,
      pin_label: 'Your PIN',
      yes_label: 'Clear everything',
      no_label: 'Cancel',
    },
  };
}

// factory_reset { confirm, reset_id, pin }. The words, then a reset already
// done (its answer was lost), then the lock, then the PIN: checkLocked is
// always before checkPin, and a wrong PIN counts like one at sign-in.
function factoryReset_(body) {
  if (typeof body.confirm !== 'string' || body.confirm !== RESET_CONFIRM_TEXT) return { ok: false, error: 'reset_not_confirmed' };
  const id = textOf_(body.reset_id).toLowerCase();
  if (!REQUEST_ID_PATTERN.test(id)) return { ok: false, error: 'request_id_invalid' };
  if (PropertiesService.getScriptProperties().getProperty(RESET_LAST_PROPERTY) === id) {
    console.log('factoryReset_: already_done=true');
    return { ok: true, data: { already_done: true } };
  }
  const meta = extractMeta(body);
  if (checkLocked(meta.ip)) return { ok: false, error: 'locked' };
  if (verifyPaused_()) return { ok: false, error: 'too_many_attempts' };
  if (!checkPin(body.pin)) {
    console.log('factoryReset_: error=reset_pin_wrong');
    noteVerifyFailure_();
    recordAccess(meta, false);
    return { ok: false, error: 'reset_pin_wrong' };
  }
  recordAccess(meta, true);

  const tabs = resetTabs_();
  setFactoryMark_(id, FACTORY_CLEARING);
  const cleared = clearData_(tabs);
  if (cleared.ok !== true) return cleared;
  // Both in one write: the reset is known as done exactly when the job is told to go on.
  const done = {};
  done[RESET_LAST_PROPERTY] = id;
  done[FACTORY_RESET_PROPERTY] = JSON.stringify({ id: id, state: FACTORY_CLEARED });
  PropertiesService.getScriptProperties().setProperties(done);
  console.log('factoryReset_: tabs=' + tabs.length);
  return { ok: true, data: { already_done: false } };
}

// check_reset: the mark, as the local job reads it before anything else.
function checkReset_() {
  const mark = readFactoryMark_(versions_().factory);
  return { ok: true, data: mark === null ? { id: '', state: '' } : mark };
}

// finish_reset { reset_id }: the local job has emptied the database. Only the
// reset it names: another one asked for since then is still to be done there.
function finishReset_(body) {
  const refused = jobRefusal_(body);
  if (refused !== null) return refused;
  const mark = factoryMark_();
  const finished = mark !== null && mark.state === FACTORY_CLEARED && mark.id === textOf_(body.reset_id).toLowerCase();
  if (finished) PropertiesService.getScriptProperties().deleteProperty(FACTORY_RESET_PROPERTY);
  console.log('finishReset_: finished=' + finished);
  return { ok: true, data: { finished: finished } };
}
