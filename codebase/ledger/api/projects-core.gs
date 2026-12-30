// =============================================================================
// LEDGER — Projects: the tab; which project a transaction belongs to; what the
// forms offer; and the changes:
//   create_project   a new one (the same create sent twice is one row)
//   update_project   changes one, open or closed
//   close_project    it is offered no more; everything recorded for it stays
//   reopen_project   offers it again
//   remove_project   takes out one that nothing names: made by mistake
// The Projects screen's payload is in projects-view.gs. No name and no amount
// is ever logged.
// =============================================================================

function projectsSheet_() {
  return getOrCreateSheet(PROJECTS_SHEET, PROJECT_COLUMNS, { keyColumns: PROJECT_KEY_COLUMNS });
}

// Every project that was not removed, closed ones included. Asking never makes
// the tab: it first appears with the first project.
function readProjects_() {
  return accountMemo_('projects', function() {
    if (existingSheet_(PROJECTS_SHEET) === null) return [];
    return liveRows_(sheetToObjects(projectsSheet_())).filter(function(row) { return textOf_(row.id) !== ''; });
  });
}

function forgetProjects_() {
  delete ACCOUNT_MEMO_.projects;
}

function isOpenProject_(row) {
  return dayText_(row.closed_on) === '';
}

function findProject_(rows, id) {
  const wanted = textOf_(id);
  return wanted === '' ? undefined : rows.find(function(row) { return String(row.id) === wanted; });
}

// Name by project id, closed ones included.
function projectNames_() {
  const names = {};
  readProjects_().forEach(function(row) { names[String(row.id)] = textOf_(row.name); });
  return names;
}

// `id` when it is a project that is open now, otherwise ''. What fills a form
// in is only ever something the form offers.
function openProjectId_(id) {
  const row = findProject_(readProjects_(), id);
  return row !== undefined && isOpenProject_(row) ? String(row.id) : '';
}

// ── Which project a row names ─────────────────────────────────────────────────

// The projects a check looks in: read once for a whole file of rows.
function contextProjects_(context) {
  if (!Array.isArray(context.projects)) context.projects = readProjects_();
  return context.projects;
}

// The project a form names, checked: { ok: true, projectId } or the refusal.
// A field sent empty means none. No field at all (a page or a file that knows
// nothing of projects) keeps `current`, the one the row has. A closed project
// stays on the row that already has it, and can be put on no other.
function projectSent_(body, current, context) {
  const kept = textOf_(current);
  if (!Object.prototype.hasOwnProperty.call(body, 'project_id')) return { ok: true, projectId: kept };
  const id = textOf_(body.project_id);
  if (id === '' || id === kept) return { ok: true, projectId: id };
  const row = findProject_(contextProjects_(context), id);
  if (row === undefined || !isOpenProject_(row)) return { ok: false, error: 'project_invalid' };
  return { ok: true, projectId: id };
}

// The project of a transaction. One that is sent is taken; an edited row sent
// without the field keeps its own. A new one sent without it is given the
// project of, in this order:
//   1. the recurring transaction it confirms;
//   2. its account. With two accounts, the one that has a project; none when
//      they have different ones, since either would be a guess;
//   3. its payee.
// A closed project is never given. An adjustment has none.
// `context`: { projects (optional), currentProjectId (an edited row's; absent
// for a new one), recurring (the row confirmed, or undefined) }.
function transactionProject_(body, kindKey, context, sides, payee) {
  if (kindKey === ADJUSTMENT_KIND) return textOf_(body.project_id) !== '' ? { ok: false, error: 'project_not_allowed' } : { ok: true, projectId: '' };
  const edited = context.currentProjectId !== undefined;
  if (edited || Object.prototype.hasOwnProperty.call(body, 'project_id')) return projectSent_(body, edited ? context.currentProjectId : '', context);
  const projects = contextProjects_(context);
  const open = function(row) {
    const project = row === null || row === undefined ? undefined : findProject_(projects, row.project_id);
    return project !== undefined && isOpenProject_(project) ? String(project.id) : '';
  };
  const own = open(context.recurring);
  if (own !== '') return { ok: true, projectId: own };
  const named = [sides.from, sides.to].map(function(side) { return side === null ? '' : open(side.account); }).filter(function(id) { return id !== ''; });
  if (named.length === 2 && named[0] !== named[1]) return { ok: true, projectId: '' };
  return { ok: true, projectId: named.length > 0 ? named[0] : open(payee.row) };
}

// The Project field of a form: its label, its hint and what it lists. The
// closed ones are sent marked, so a row that has one can still show it. Null
// while there is no project at all: the form then has no such field.
function projectChoice_(hint) {
  const rows = readProjects_();
  if (rows.length === 0) return null;
  const byName = function(a, b) { return textOf_(a.name).toLowerCase().localeCompare(textOf_(b.name).toLowerCase()); };
  return {
    label: 'Project', hint: hint,
    options: [{ value: '', label: PROJECT_NONE, closed: false }].concat(rows.slice().sort(byName).map(function(row) {
      const open = isOpenProject_(row);
      return { value: String(row.id), label: textOf_(row.name) + (open ? '' : ' (closed)'), closed: !open };
    })),
  };
}

// ── Checks ────────────────────────────────────────────────────────────────────

// The fields of a create or an update: { ok: true, project } with the values
// to store, or the refusal. `existing` is the row being changed, or null.
// `context`: { projects (live rows), currencies (active rows) }. Shared with
// the import of a projects file.
function validateProject_(body, existing, context) {
  const fail = function(code) { return { ok: false, error: code }; };
  const name = textOf_(body.name);
  const key = normalise_(name);
  if (key === '') return fail('project_name_required');
  const long = textTooLong_(name, TEXT_LIMITS.name, 'The name') || textTooLong_(body.notes, TEXT_LIMITS.notes, 'The notes');
  if (long !== null) return long;
  const typeKey = textOf_(body.type_key);
  if (projectType_(typeKey) === undefined) return fail('project_type_invalid');

  const days = {};
  for (const field of ['starts_on', 'ends_on']) {
    days[field] = textOf_(body[field]) === '' ? '' : cleanDay_(body[field]);
    if (textOf_(body[field]) !== '' && days[field] === '') return fail('project_dates_invalid');
    const range = dayOutOfRange_(days[field]);
    if (range !== null) return range;
  }
  if (days.starts_on !== '' && days.ends_on !== '' && days.ends_on < days.starts_on) return fail('project_dates_invalid');

  let budget = '', currency = '';
  if (textOf_(body.budget_amount) !== '') {
    const typed = moneyField_(body.budget_amount, 'project_budget_invalid');
    if (typed.ok !== true) return typed;
    if (typed.value <= 0) return fail('project_budget_invalid');
    budget = typed.value;
    // A currency that has since been switched off stays on the row that has it.
    currency = textOf_(body.currency_code) === '' ? settingValue_('display_currency') : textOf_(body.currency_code);
    const known = currency !== GOLD_CODE && context.currencies.some(function(row) { return textOf_(row.currency_code) === currency; });
    if (!known && !(existing !== null && textOf_(existing.currency_code) === currency)) return fail('project_currency_invalid');
  }

  const taken = context.projects.some(function(row) { return (existing === null || String(row.id) !== String(existing.id)) && normalise_(row.name) === key; });
  if (taken) return fail('project_name_taken');
  return { ok: true, project: { name: name, type_key: typeKey, starts_on: days.starts_on, ends_on: days.ends_on, budget_amount: budget, currency_code: currency, notes: textOf_(body.notes) } };
}

// The row a new project is stored as, stamped and not yet written.
function newProjectRow_(checked, requestId) {
  return stampCreate_(Object.assign({}, checked.project, { closed_on: '', request_id: requestId }));
}

// How many rows name each project: { id: { accounts, payees, recurring,
// transactions } }, each a list of names but the transactions, a count. A
// deleted transaction counts for `held` alone: it can be restored.
function projectUses_() {
  const uses = {};
  const of = function(id) {
    if (!Object.prototype.hasOwnProperty.call(uses, id)) uses[id] = { accounts: [], payees: [], recurring: [], transactions: 0, held: 0 };
    return uses[id];
  };
  [['accounts', readAccounts_()], ['payees', readPayees_()], ['recurring', readRecurring_()]].forEach(function(part) {
    part[1].forEach(function(row) {
      const id = textOf_(row.project_id);
      if (id === '') return;
      of(id)[part[0]].push(textOf_(row.name));
      of(id).held++;
    });
  });
  const every = readTransactions_();   // the deleted ones too: a restore brings one back
  every.forEach(function(row) {
    const id = textOf_(row.project_id);
    if (id === '') return;
    of(id).held++;
    if (isoText_(row.deleted_at) === '') of(id).transactions++;
  });
  return uses;
}

// True when a project can be taken out: nothing names it, and no month that
// has left the sheet can either (it was made after the last one that did).
function projectRemovable_(row, uses) {
  const cutoff = currentCutoff_();
  if (cutoff !== '' && isoText_(row.created_at).slice(0, 10) < cutoff) return false;
  const used = uses[String(row.id)];
  return used === undefined || used.held === 0;
}

// ── create, update, close, reopen, remove ─────────────────────────────────────

function createProject_(body) {
  const request = requestIdOf_(body);
  if (request.ok !== true) return request;
  forgetProjects_();
  if (request.id !== '') {
    const saved = readProjects_().find(function(row) { return textOf_(row.request_id).toLowerCase() === request.id; });
    if (saved !== undefined) {
      console.log('createProject_: already_saved=' + saved.id);
      return { ok: true, data: { id: String(saved.id), updated_at: isoText_(saved.updated_at), already_saved: true, message: 'Already saved: ' + textOf_(saved.name) + '.' } };
    }
  }
  const checked = validateProject_(body, null, { projects: readProjects_(), currencies: activeCurrencies_() });
  if (checked.ok !== true) return checked;
  const row = appendObject_(projectsSheet_(), newProjectRow_(checked, request.id));
  forgetProjects_();
  console.log('createProject_: id=' + row.id);
  return { ok: true, data: { id: String(row.id), updated_at: row.updated_at, message: 'Added ' + row.name + '. It is offered on accounts, payees, recurring transactions and transactions.' } };
}

// The project a request names, with its copy checked as current, or the refusal.
function projectToChange_(body) {
  forgetProjects_();
  const row = findProject_(readProjects_(), body.id);
  if (row === undefined) return { ok: false, error: 'project_not_found' };
  const stale = checkFresh_(row, body.expected_updated_at);
  return stale !== null ? stale : { ok: true, row: row };
}

// Writes a changed project and answers with `message`.
function savedProject_(row, action, message) {
  writeObject_(projectsSheet_(), stampUpdate_(row));
  forgetProjects_();
  console.log(action + ': id=' + row.id);
  return { ok: true, data: { id: String(row.id), updated_at: row.updated_at, message: message } };
}

function updateProject_(body) {
  const found = projectToChange_(body);
  if (found.ok !== true) return found;
  const checked = validateProject_(body, found.row, { projects: readProjects_(), currencies: activeCurrencies_() });
  if (checked.ok !== true) return checked;
  Object.assign(found.row, checked.project);
  return savedProject_(found.row, 'updateProject_', 'Saved ' + textOf_(found.row.name) + '.');
}

function closeProject_(body) {
  const found = projectToChange_(body);
  if (found.ok !== true) return found;
  if (!isOpenProject_(found.row)) return { ok: false, error: 'project_closed' };
  found.row.closed_on = todayText_();
  return savedProject_(found.row, 'closeProject_', textOf_(found.row.name) + ' is closed. What was recorded for it stays.');
}

function reopenProject_(body) {
  const found = projectToChange_(body);
  if (found.ok !== true) return found;
  if (isOpenProject_(found.row)) return { ok: false, error: 'project_not_closed' };
  found.row.closed_on = '';
  return savedProject_(found.row, 'reopenProject_', textOf_(found.row.name) + ' is open again.');
}

// Marked deleted, as every removed row is: nothing is taken out of the sheet.
function removeProject_(body) {
  const found = projectToChange_(body);
  if (found.ok !== true) return found;
  if (!projectRemovable_(found.row, projectUses_())) return { ok: false, error: 'project_in_use' };
  writeObject_(projectsSheet_(), softDelete_(found.row));
  forgetProjects_();
  console.log('removeProject_: id=' + found.row.id);
  return { ok: true, data: { id: String(found.row.id), removed: true, message: 'Removed ' + textOf_(found.row.name) + '. Nothing was recorded for it.' } };
}
