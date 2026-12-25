// =============================================================================
// LEDGER — Insights over days: the short periods (the last 7 or 30 days, last
// week, last month). A period of months is cut into months; a short one is cut
// into days, or into weeks that run Monday to Sunday. Which days a period
// covers, how it is cut and how each piece is named is decided here.
//
// A piece is known by its key, and everything about it can be read from the
// key alone:
//   'yyyy-MM'                 a month
//   'yyyy-MM-dd'              a day
//   'yyyy-MM-dd/yyyy-MM-dd'   several days, first and last (a week, or the
//                             part of a week inside the period)
//
// The sheet holds this month and the three before it, so a short period is
// always worked out from the sheet, each transaction at its own day's rate
// (the rate of the day or the latest one before it). The sync's reports are
// by month and are not used for it.
// =============================================================================

// `day` moved by `count` days.
function insightDayPlus_(day, count) {
  return new Date(Date.parse(day + 'T00:00:00Z') + count * 86400000).toISOString().slice(0, 10);
}

// The Monday of the week `day` is in.
function insightMonday_(day) {
  return insightDayPlus_(day, -((new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7));
}

// The first and last day a short period covers, given today in the book's
// own timezone.
//   last_week   the calendar week before this one, Monday to Sunday
//   7d, 30d     that many days, ending today
//   last_month  the calendar month before this one
function insightDays_(span, today) {
  if (span.value === 'last_week') {
    const monday = insightMonday_(today);
    return { from: insightDayPlus_(monday, -7), to: insightDayPlus_(monday, -1) };
  }
  if (span.value === 'last_month') {
    const month = previousMonth_(today.slice(0, 7));
    return { from: month + '-01', to: monthEnd_(month) };
  }
  return { from: insightDayPlus_(today, 1 - span.days), to: today };
}

// The keys of a short period's pieces, oldest first: one per day, or one per
// week from Monday to Sunday. The first and last week are cut to the period,
// so they can be shorter than seven days.
function insightPieces_(span, today) {
  const range = insightDays_(span, today);
  const keys = [];
  if (span.by === 'day') {
    for (let day = range.from; day <= range.to; day = insightDayPlus_(day, 1)) keys.push(day);
    return keys;
  }
  let from = range.from;
  while (from <= range.to) {
    const sunday = insightDayPlus_(insightMonday_(from), 6);
    const to = sunday < range.to ? sunday : range.to;
    keys.push(from === to ? from : from + '/' + to);
    from = insightDayPlus_(to, 1);
  }
  return keys;
}

// '9 Dec' of 'yyyy-MM-dd'.
function insightDayWords_(day) {
  return shortDay_(day).split(' ').slice(0, 2).join(' ');
}

// '7 Dec to 13 Dec 2026', '28 Dec 2026 to 3 Jan 2027'; one day is '9 Dec 2026'.
function insightDayRange_(from, to) {
  if (from === to) return shortDay_(from);
  return (from.slice(0, 4) === to.slice(0, 4) ? insightDayWords_(from) : shortDay_(from)) + ' to ' + shortDay_(to);
}

// A piece from its key: its first and last day, its name in full and in
// short, and the two lines written under its column in a chart.
function insightPeriod_(key) {
  if (key.length === 7) {
    const option = monthOption_(key);
    return { key: key, unit: 'month', from: key + '-01', to: monthEnd_(key), label: option.label, short_label: option.short_label, tick: option.short_label.slice(0, 3), tick_sub: '' };
  }
  if (key.length === 10) {
    return { key: key, unit: 'day', from: key, to: key, label: dayLabel_(key), short_label: dayLabel_(key).split(' ').slice(0, 3).join(' '),
      tick: dayLabel_(key).split(' ')[0], tick_sub: insightDayWords_(key) };
  }
  const from = key.slice(0, 10), to = key.slice(11);
  return { key: key, unit: 'week', from: from, to: to, label: insightDayRange_(from, to), short_label: insightDayWords_(from) + ' to ' + insightDayWords_(to),
    tick: insightDayWords_(from), tick_sub: 'to ' + insightDayWords_(to) };
}

// The piece a moment ('yyyy-MM-ddTHH:mm…') falls in, among `keys`: a function
// from the moment to the key, or to '' for a moment outside them all.
function insightKeyOf_(keys) {
  const ofDay = {};
  keys.forEach(function(key) {
    const period = insightPeriod_(key);
    for (let day = period.from; day <= period.to; day = insightDayPlus_(day, 1)) ofDay[day] = key;
  });
  return function(at) {
    const day = at.slice(0, 10);
    return Object.prototype.hasOwnProperty.call(ofDay, day) ? ofDay[day] : '';
  };
}

// The words a card uses for the pieces of the period it is drawn over.
//   one, many   'month', 'months'
//   by          'month by month'
//   head        the first column of a table
//   ends        when a balance is taken: 'at each month end'
//   each        when a cost fell: 'in each month'
function insightUnit_(by) {
  if (by === 'day') return { key: 'day', one: 'day', many: 'days', by: 'day by day', head: 'Day', ends: 'at the end of each day', each: 'on each day' };
  if (by === 'week') return { key: 'week', one: 'week', many: 'weeks', by: 'week by week', head: 'Week', ends: 'at the end of each week', each: 'in each week' };
  return { key: 'month', one: 'month', many: 'months', by: 'month by month', head: 'Month', ends: 'at each month end', each: 'in each month' };
}

// What a total was added up over, after "over": '6 months', '7 days', 'the 3
// months with figures'. Weeks run Monday to Sunday, so a month touches five or
// six of them: a period drawn week by week is named by its days instead
// ('the 30 days from 1 Nov to 30 Nov 2026'), never as "6 weeks" (0.43).
function insightOver_(pieces, knownCount, unit) {
  if (knownCount !== pieces.length) return 'the ' + countText_(knownCount, unit.one, unit.many) + ' with figures';
  if (unit.key !== 'week' || pieces.length === 0) return countText_(pieces.length, unit.one, unit.many);
  const from = insightPeriod_(pieces[0]).from, to = insightPeriod_(pieces[pieces.length - 1]).to;
  return 'the ' + (daysBetween_(from, to) + 1) + ' days from ' + insightDayRange_(from, to);
}

// When a piece's closing balance was taken, in words that follow "between",
// "as at" or "since": 'the end of Nov 2026', '13 Dec', or 'today, 23 Dec'.
function insightWhen_(key, today) {
  const period = insightPeriod_(key);
  if (period.unit === 'month') return key === today.slice(0, 7) ? 'today, ' + insightDayWords_(today) : 'the end of ' + period.short_label;
  return period.to === today ? 'today, ' + insightDayWords_(today) : insightDayWords_(period.to);
}

// The same for "the same as …" and "more than …": 'at the end of Nov 2026', 'on 13 Dec'.
function insightAsAt_(key) {
  const period = insightPeriod_(key);
  return period.unit === 'month' ? 'at the end of ' + period.short_label : 'on ' + insightDayWords_(period.to);
}

// "What changed" compares a month with earlier months. Over a period of days
// it has nothing to compare, and says so in place of a list.
function insightChangesShort_(spans) {
  const longer = spans.filter(function(entry) { return entry.days === 0; }).map(function(entry) { return entry.label; });
  return { key: 'changes', title: 'What changed this month?', sub: '',
    needs_text: 'This compares a month with the average of the months before it, so it needs a period of months. Choose ' + longer.slice(0, -1).join(', ') + ' or ' + longer[longer.length - 1] + ' to see it.',
    lines: [], legend: [], charts: [], stack: null, lists: [], tables: [] };
}
