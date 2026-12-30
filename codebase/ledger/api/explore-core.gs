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
  const groups = {}, projects = {}, names = payeeNames_(), endsAs = mergedPayeeId_();
  // The icon of each, as its own screen draws it (0.68, app-icons.gs).
  const icons = { group: categoryIcons_(context.categories), payee: payeeIcons_(), account: accountIcons_() };
  const iconIn = function(list) { return function(key) { return has(list, key) ? list[key] : NO_ICON; }; };
  Object.keys(context.categories).forEach(function(key) { groups[textOf_(context.categories[key].category_key)] = textOf_(context.categories[key].category_value); });
  readProjects_().forEach(function(row) { projects[String(row.id)] = row; });
  const named = function(list) { return function(key) { return has(list, key) ? list[key] : key; }; };
  return [
    { value: 'group',   label: 'Category group', none: 'No category',  next: 'sub',     of: function(line) { const row = category(line.sub); return row === null ? '' : textOf_(row.category_key); }, name: named(groups), icon: iconIn(icons.group) },
    { value: 'sub',     label: 'Category',       none: 'No category',  next: 'payee',   of: function(line) { return line.sub; }, name: function(key) { const row = category(key); return row === null ? key : textOf_(row.subcategory_value); },
      icon: function(key) { return subcategoryIcon_(context.categories, key); } },
    { value: 'payee',   label: 'Payee',          none: 'No payee',     next: 'month',   of: function(line) { return line.payee === '' ? '' : endsAs(line.payee); }, name: named(names), icon: iconIn(icons.payee) },
    { value: 'person',  label: 'Beneficiary',    none: 'Nobody chosen',     next: 'group',   of: function(line) { return line.person; }, name: named(context.beneficiaryNames), icon: function() { return PERSON_ICON; } },
    { value: 'project', label: 'Project',        none: 'No project',   next: 'group',   of: function(line) { return line.project; }, name: function(key) { return has(projects, key) ? textOf_(projects[key].name) : key; },
      icon: function(key) { return projectIcon_(has(projects, key) ? textOf_(projects[key].type_key) : ''); } },
    { value: 'type',    label: 'Project type',   none: 'No project',   next: 'project', of: function(line) { return has(projects, line.project) ? textOf_(projects[line.project].type_key) : ''; },
      name: function(key) { const type = projectType_(key); return type === undefined ? key : type.label; }, icon: projectIcon_ },
    { value: 'account', label: 'Account',        none: 'No account',   next: 'group',   of: function(line) { return line.account; }, name: function(key) { return has(context.accountOf, key) ? textOf_(context.accountOf[key].name) : key; },
      icon: function(key) { return has(context.accountOf, key) ? iconIn(icons.account)(textOf_(context.accountOf[key].subtype_key)) : NO_ICON; } },
    { value: 'month',   label: 'Month',          none: '',             next: 'group',   of: function(line) { return line.month; }, name: function(key) { return isMonth_(key) ? monthOption_(key).short_label : key; }, icon: function() { return MONTH_ICON; } },
  ].filter(function(dim) { return Object.keys(projects).length > 0 || (dim.value !== 'project' && dim.value !== 'type'); });
}

// A row, or a filter, of lines with none of something: '' cannot say it, for an empty filter is no filter.
const EXPLORE_NONE = '-';

// A line's key in `dim`.
function exploreKey_(dim, line) {
  const key = dim.of(line);
  return key === '' ? EXPLORE_NONE : key;
}

// The periods. All but the last are of whole months: a month that has left the sheet is known by the month only.
const EXPLORE_CUSTOM = 'custom';
function exploreSpans_() {
  return [
    { value: 'month', label: 'This month',     months: 1 },
    { value: 'last',  label: 'Last month',     months: 1, back: 1 },
    { value: '3m',    label: 'Last 3 months',  months: 3 },
    { value: '6m',    label: 'Last 6 months',  months: 6 },
    { value: '12m',   label: 'Last 12 months', months: 12 },
    { value: 'year',  label: 'This year',      months: 0 },
    { value: 'all',   label: 'All time',       all: true },
    { value: EXPLORE_CUSTOM, label: 'Custom dates\u2026', custom: true },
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

// Custom dates (0.66), asked for as '2026-12-03_2026-12-17', or as 'custom' for this month so far: { from, to, months, before,
// whole, widened }, or null when `text` asks for no dates.
//   from, to  the first and last day counted, the earlier first whichever way round they were asked for
//   before    { from, to } as long, just before it (whole months before whole months), or null when that was not recorded from
//             its start, or its days are not known one by one
//   whole     from the first of a month to the last of one
//   widened   a day asked for has left the sheet, so its whole month is counted
function exploreDates_(text, cutoff, first) {
  const asked = /^(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})$/.exec(text), today = todayText_();
  if (asked === null && text !== EXPLORE_CUSTOM) return null;
  const good = asked === null ? [] : [cleanDay_(asked[1]), cleanDay_(asked[2])].filter(function(day) { return day !== '' && dayOutOfRange_(day) === null; });
  const days = good.length === 2 ? good.sort() : [today.slice(0, 7) + '-01', today];
  const left = function(day) { return cutoff !== '' && day < cutoff; };
  const from = left(days[0]) ? days[0].slice(0, 7) + '-01' : days[0], to = left(days[1]) ? monthEnd_(days[1].slice(0, 7)) : days[1];
  const months = [from.slice(0, 7)];
  while (months[months.length - 1] < to.slice(0, 7)) months.push(nextMonth_(months[months.length - 1]));
  const whole = from.slice(8) === '01' && to === monthEnd_(to.slice(0, 7));
  const earlier = whole ? insightMonths_({ months: months.length }, previousMonth_(months[0])) : [];
  const before = whole ? { from: earlier[0] + '-01', to: monthEnd_(earlier[earlier.length - 1]) } : { from: addDays_(from, -1 - daysBetween_(from, to)), to: addDays_(from, -1) };
  // By the day, what came before must still be in the sheet, all of it.
  const known = first !== '' && first <= before.from.slice(0, 7) && (whole || !left(before.from));
  return { from: from, to: to, months: months, before: known ? before : null, whole: whole, widened: from !== days[0] || to !== days[1] };
}

// '3 Dec to 17 Dec 2026' (each with its year when they differ), and the months alone when they are whole.
function exploreRange_(from, to) {
  if (from.slice(8) === '01' && to === monthEnd_(to.slice(0, 7))) return insightRange_(from.slice(0, 7) === to.slice(0, 7) ? [from.slice(0, 7)] : [from.slice(0, 7), to.slice(0, 7)]);
  return from === to ? shortDay_(from) : (from.slice(0, 4) === to.slice(0, 4) ? shortDay_(from).slice(0, -5) : shortDay_(from)) + ' to ' + shortDay_(to);
}

// The Period control: with custom dates, the range itself stands above 'Custom dates' and is what is chosen (0.70).
function explorePeriod_(span, dates) {
  const options = exploreSpans_().map(function(one) { return { value: one.value, label: one.label }; });
  if (dates !== null) options.splice(options.length - 1, 0, { value: dates.from + '_' + dates.to, label: exploreRange_(dates.from, dates.to) });
  return { label: 'Period', value: dates === null ? span.value : dates.from + '_' + dates.to, options: options };
}

// The box 'Custom dates' opens (0.70): the two days it starts from (this month so far until some were chosen) and its words.
function exploreCustom_(dates) {
  const days = dates === null ? exploreDates_(EXPLORE_CUSTOM, '', '') : dates;
  return { value: EXPLORE_CUSTOM, title: 'Custom dates', from: { label: 'From', value: days.from }, to: { label: 'To', value: days.to }, apply_label: 'Apply',
    missing_text: 'Choose both dates.', order_text: 'From is after To.' };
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
