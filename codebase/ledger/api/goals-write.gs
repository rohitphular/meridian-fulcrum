// ──────────────────────────────────────────────────────────────────────────────
// goals-write.gs: what changes a goal: create_goal, update_goal, close_goal,
// delete_goal and restore_goal. Reading goals, working out where each stands
// and view_goals are in goals-core.gs (the two were one file until 0.43).
//
// Every one checks the whole body before the sheet is touched, writes through
// getOrCreateSheet (goalsSheet_), and answers with ok true and the goal, or
// ok false and the code of what is wrong.
// ──────────────────────────────────────────────────────────────────────────────

function goalTomorrow_(today) {
  return new Date(Date.parse(today + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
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

// Takes a goal out of the list, open or closed: one made by mistake. The row
// stays in the sheet, marked deleted, and restore_goal brings it back; the
// answer says what the button that does so is called.
function deleteGoal_(body) {
  forgetGoals_();
  const row = findGoal_(readGoals_(), body.id);
  if (row === undefined) return { ok: false, error: 'goal_not_found' };
  const stale = checkFresh_(row, body.expected_updated_at);
  if (stale !== null) return stale;
  writeObject_(goalsSheet_(), softDelete_(row));
  forgetGoals_();
  console.log('deleteGoal_: id=' + row.id);
  return { ok: true, data: { id: String(row.id), message: 'Deleted ' + textOf_(row.name) + '.', undo_label: goalWords_().undo_label } };
}

// Brings a deleted goal back as it was. An open one is refused while its
// account backs another open goal: a balance is never counted twice.
function restoreGoal_(body) {
  forgetGoals_();
  const wanted = textOf_(body.id);
  if (wanted === '' || existingSheet_(GOALS_SHEET) === null) return { ok: false, error: 'goal_not_found' };
  const row = sheetToObjects(goalsSheet_()).find(function(entry) { return String(entry.id) === wanted; });
  if (row === undefined) return { ok: false, error: 'goal_not_found' };
  if (isoText_(row.deleted_at) === '') return { ok: false, error: 'goal_not_deleted' };
  if (isOpenGoal_(row)) {
    const other = readGoals_().find(function(entry) { return isOpenGoal_(entry) && textOf_(entry.account_id) === textOf_(row.account_id); });
    if (other !== undefined) {
      return { ok: false, error: 'goal_account_taken',
        message: 'Its account now backs the goal \u201c' + textOf_(other.name) + '\u201d, so ' + textOf_(row.name) + ' cannot be brought back. Close or delete that goal first.' };
    }
  }
  row.deleted_at = '';
  writeObject_(goalsSheet_(), stampUpdate_(row));
  forgetGoals_();
  console.log('restoreGoal_: id=' + row.id);
  return { ok: true, data: { id: String(row.id), updated_at: row.updated_at, message: textOf_(row.name) + ' is back.' } };
}
