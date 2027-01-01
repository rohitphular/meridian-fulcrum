// =============================================================================
// LEDGER — Links between a payee, a beneficiary, a project or a category and
// what was recorded for it (0.93): Transactions and Explore in the menu of
// its row, and back from a transaction to each of the four. A link is a place
// as the page reads one (app/core/places.js):
//   transactions:all:<group|for|sub>:…   the list narrowed to it, over every month
//   explore:<measure>/<by>/all/<dim>=…   Explore filtered by it, all time
//   payees:find:<id> and the like        its own row on its own screen
// =============================================================================

// The place of one value of a place inside Explore: what the page writes too (core/trail.js).
function linkPart_(value) {
  return encodeURIComponent(textOf_(value));
}

// What was recorded for one of them: [{ key, label, icon, go }]. `list` is
// how Transactions is narrowed to it; `dim`, `by` and `measure` are Explore's
// (explore-core.gs), and with no measure Explore is not offered.
function recordLinks_(list, dim, value, by, measure) {
  const links = [{ key: 'transactions', label: 'Transactions', icon: 'list', go: 'transactions:all:' + list + value }];
  return measure === '' ? links : links.concat([{ key: 'explore', label: 'Explore', icon: 'compass', go: 'explore:' + measure + '/' + by + '/all/' + dim + '=' + linkPart_(value) }]);
}

// `received` is true for one that only ever paid you.
function payeeLinks_(id, received) {
  return recordLinks_('group:' + TRANSACTION_GROUP_PAYEE, 'payee', id, 'sub', received ? 'in' : 'spending');
}

function beneficiaryLinks_(key) {
  return recordLinks_('for:', 'person', key, 'group', 'spending');
}

function projectLinks_(id) {
  return recordLinks_('group:' + TRANSACTION_GROUP_PROJECT, 'project', id, 'group', 'cost');
}

// Explore measures money that comes in or is spent: a transfer or an adjustment is neither.
function categoryLinks_(key, kind) {
  return recordLinks_('sub:', 'sub', key, 'payee', kind === INCOME_KIND ? 'in' : kind === SPENDING_KIND ? 'spending' : '');
}

// From a transaction, to each of the four it names: [{ label, icon, go }].
// `split` is who it was for; what is for you alone names nobody.
function transactionLinks_(context, entry) {
  const row = entry.row, category = entry.category, links = [];
  if (context.payeeOf(row) !== '') links.push({ label: 'Payee', icon: 'store', go: 'payees:find:' + context.payeeIdOf(row) });
  if (category !== null) {
    const kind = textOf_(category.kind_key);
    links.push({ label: 'Category', icon: 'tag', go: 'categories:find:' + (kind === CATEGORY_DEFAULT_TYPE ? '' : kind) + ':' + textOf_(row.subcategory_key) });
  }
  const people = entry.split.filter(function(part) { return part.beneficiary_key !== context.self && Object.prototype.hasOwnProperty.call(context.beneficiaryNames, part.beneficiary_key); });
  // Shared between several, the first of them is the one marked on the screen.
  if (people.length > 0) links.push({ label: people.length === 1 ? 'Beneficiary' : 'Beneficiaries', icon: 'users', go: 'beneficiaries:find:' + people[0].beneficiary_key });
  if (context.projectOf(row) !== '') links.push({ label: 'Project', icon: 'briefcase', go: 'projects:find:' + textOf_(row.project_id) });
  return links;
}
