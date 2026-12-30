// =============================================================================
// LEDGER — Projects (0.61): what money can belong to besides its category: a
// home, a trip, a piece of work, an event, a car. The tab's shape and every
// fixed word. Nothing here reads or writes.
// =============================================================================

// One row per project. It is open until it is closed (closed_on): a closed one
// is offered no more, and everything recorded for it keeps it. The days it
// starts and ends on are for reading only; an end that has passed closes
// nothing, because a trip's last bill often comes after the trip.
//   type_key       one of projectTypes_()
//   budget_amount  what it may cost in all, in currency_code, or empty
//   request_id     the id the form gave the draft, so the same create sent
//                  twice (its first answer was lost) is one row
// Accounts, payees, recurring transactions and transactions each name at most
// one project, in their column project_id.
const PROJECT_COLUMNS = ['name', 'type_key', 'starts_on', 'ends_on', 'budget_amount', 'currency_code', 'notes', 'closed_on', 'request_id'];
const PROJECT_KEY_COLUMNS = ['type_key', 'budget_amount', 'closed_on'];

const PROJECTS_TITLE = 'Projects';
const PROJECT_NONE   = 'None';
const PROJECT_DASH   = '\u2013';

// The kinds of project, in form order.
function projectTypes_() {
  return [
    { value: 'property', label: 'Property', icon: 'home' },
    { value: 'trip',     label: 'Trip',     icon: 'plane' },
    { value: 'project',  label: 'Project',  icon: 'briefcase' },
    { value: 'event',    label: 'Event',    icon: 'gift' },
    { value: 'vehicle',  label: 'Vehicle',  icon: 'car' },
  ];
}

function projectType_(key) {
  return projectTypes_().find(function(type) { return type.value === key; });
}

// The line under the Project field, by the form it is on.
const PROJECT_HINTS = {
  transaction: 'Filled in from the recurring transaction, the account or the payee. Change it if this one is different.',
  account:     'Set when everything on this account is for one project. New transactions on it start with this project.',
  payee:       'Set when this payee is only for one project. New transactions with it start with this project.',
  recurring:   'The project its transactions are for. With None, they take the account\u2019s or the payee\u2019s.',
};

// Categories that nearly always belong to a project: the form says so while none is chosen (0.63).
// It is a reminder, never a rule: the transaction saves either way.
const PROJECT_LIKELY = ['service-charge', 'repairs', 'rent-received', 'flights', 'accommodation', 'activities'];

// The reminder for a category (its row), or ''.
function projectReminder_(category) {
  return PROJECT_LIKELY.indexOf(textOf_(category.subcategory_key)) === -1 ? '' : 'This category usually belongs to a project. Choose one, or save it with none.';
}

// Every other word of the screen.
function projectWords_() {
  return {
    add_label:     'New project',
    empty_text:    'No projects yet. Add a home, a trip or a piece of work to keep what it costs together.',
    search_empty:  'No project matches.',
    search_label:  'Search projects',
    page_label:    'See what it cost',
    close_label:   'Close',
    reopen_label:  'Reopen',
    remove_label:  'Remove',
    keep_label:    'Keep',
    closed_note:   'Closed: no longer offered. What was recorded for it stays.',
  };
}
