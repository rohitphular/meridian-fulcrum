// =============================================================================
// LEDGER — Explore (0.64): what money can be grouped and narrowed by, and the
// sums. Every figure is added up from the money lines (lines-core.gs), so what
// Explore says of a project is what its page says, and a month reads the same
// before and after it leaves the sheet. The screen's payload is explore-view.gs.
// =============================================================================

// What is added up. `flows` count for it, `less` against it.
function exploreMeasures_() {
  return [
    { value: 'spending', label: 'Spending',  flows: ['spent', 'charged'], less: [] },
    { value: 'in',       label: 'Money in',  flows: ['income'],           less: [] },
    { value: 'out',      label: 'Money out', flows: ['spent', 'repaid'],  less: [] },
    { value: 'cost',     label: 'Real cost', flows: ['spent', 'charged'], less: ['income'] },
  ];
}

// What it can be grouped by, each also a way to narrow it. `of` is a line's key in it, '' for none;
// `none` is what the row of lines with none is called; `next` what a row opens into.
function exploreDims_(context) {
  const has = function(object, key) { return Object.prototype.hasOwnProperty.call(object, key); };
  const category = function(sub) { return has(context.categories, sub) ? context.categories[sub] : null; };
  const groups = {}, projects = {}, names = payeeNames_(), endsAs = mergedPayeeId_(), months = {};
  Object.keys(context.categories).forEach(function(key) { groups[textOf_(context.categories[key].category_key)] = textOf_(context.categories[key].category_value); });
  readProjects_().forEach(function(row) { projects[String(row.id)] = row; });
  const named = function(list) { return function(key) { return has(list, key) ? list[key] : key; }; };
  return [
    { value: 'group',   label: 'Category group', none: 'No category',  next: 'sub',     of: function(line) { const row = category(line.sub); return row === null ? '' : textOf_(row.category_key); }, name: named(groups) },
    { value: 'sub',     label: 'Category',       none: 'No category',  next: 'payee',   of: function(line) { return line.sub; }, name: function(key) { const row = category(key); return row === null ? key : textOf_(row.subcategory_value); } },
    { value: 'payee',   label: 'Payee',          none: 'No payee',     next: 'month',   of: function(line) { return line.payee === '' ? '' : endsAs(line.payee); }, name: named(names) },
    { value: 'person',  label: 'Beneficiary',    none: 'Nobody chosen',     next: 'group',   of: function(line) { return line.person; }, name: named(context.beneficiaryNames) },
    { value: 'project', label: 'Project',        none: 'No project',   next: 'group',   of: function(line) { return line.project; }, name: function(key) { return has(projects, key) ? textOf_(projects[key].name) : key; } },
    { value: 'type',    label: 'Project type',   none: 'No project',   next: 'project', of: function(line) { return has(projects, line.project) ? textOf_(projects[line.project].type_key) : ''; },
      name: function(key) { const type = projectType_(key); return type === undefined ? key : type.label; } },
    { value: 'account', label: 'Account',        none: 'No account',   next: 'group',   of: function(line) { return line.account; }, name: function(key) { return has(context.accountOf, key) ? textOf_(context.accountOf[key].name) : key; } },
    { value: 'month',   label: 'Month',          none: '',             next: 'group',   of: function(line) { return line.month; }, name: function(key) { return isMonth_(key) ? monthOption_(key).short_label : key; } },
  ].filter(function(dim) { return Object.keys(projects).length > 0 || (dim.value !== 'project' && dim.value !== 'type'); });
}

// A row, or a filter, of lines with none of something: '' cannot say it, for an empty filter is no filter.
const EXPLORE_NONE = '-';

// A line's key in `dim`.
function exploreKey_(dim, line) {
  const key = dim.of(line);
  return key === '' ? EXPLORE_NONE : key;
}

// The periods, all of whole months: a month that has left the sheet is known by the month only.
function exploreSpans_() {
  return [
    { value: 'month', label: 'This month',     months: 1 },
    { value: 'last',  label: 'Last month',     months: 1, back: 1 },
    { value: '3m',    label: 'Last 3 months',  months: 3 },
    { value: '6m',    label: 'Last 6 months',  months: 6 },
    { value: '12m',   label: 'Last 12 months', months: 12 },
    { value: 'year',  label: 'This year',      months: 0 },
    { value: 'all',   label: 'All time',       all: true },
  ];
}

// The months of a period and of the one as long just before it, oldest first; `first` and `last` are the first and
// last months with anything recorded (a day ahead can be the month after this one). There is nothing to compare with when the period before was not recorded from its start, and for all time.
function exploreMonths_(span, current, first, last) {
  if (span.all === true) {
    const months = [last > current ? last : current];
    while (first !== '' && months[0] > first) months.unshift(previousMonth_(months[0]));
    return { months: months, before: [] };
  }
  const months = insightMonths_(span, span.back === 1 ? previousMonth_(current) : current);
  const before = insightMonths_({ months: months.length }, previousMonth_(months[0]));
  return { months: months, before: first !== '' && first <= before[0] ? before : [] };
}

// What `lines` come to by a measure, in pence.
function explorePence_(lines, measure) {
  return lines.reduce(function(sum, line) { return sum + (measure.flows.indexOf(line.flow) !== -1 ? line.pence : measure.less.indexOf(line.flow) !== -1 ? -line.pence : 0); }, 0);
}

// The filters asked for, as [{ dim, key }] in the order of the dimensions: one value each, all of them together.
function exploreFilters_(params, dims) {
  return dims.filter(function(dim) { return textOf_(params[dim.value]) !== ''; }).map(function(dim) { return { dim: dim, key: textOf_(params[dim.value]) }; });
}

// What a row of `dim` opens into with `filters` and itself chosen: the first that is still open, or '' when the drill has ended.
function exploreNext_(dim, filters, dims) {
  const closed = {};
  filters.forEach(function(filter) { closed[filter.dim.value] = true; });
  closed[dim.value] = true;
  // A category says its group, and a project its type.
  if (closed.sub) closed.group = true;
  if (closed.project) closed.type = true;
  const order = [dim.next, 'group', 'sub', 'payee', 'month'];
  return order.filter(function(value) { return closed[value] !== true && dims.some(function(one) { return one.value === value; }); })[0] || '';
}
