// =============================================================================
// LEDGER — The line of Forecast (0.99): what all the bank and cash accounts
// together hold at the end of each day to come, with the lowest day marked,
// and the days of the list split into the next seven and the months after. Every
// place on the line is worked out here, as a share of its width and height;
// the screen only draws it.
// =============================================================================

const FORECAST_NEAR_DAYS = 7;

// null when a currency has no rate, or there is nothing to draw a line of.
function forecastLine_(found, display, today, days, money) {
  if (found.accounts.length === 0 || found.moves.length === 0) return null;
  const rates = {};
  try {
    found.accounts.forEach(function(one) { rates[String(one.row.id)] = convert_(1, textOf_(one.row.currency_code), display, today); });
  } catch (error) { if (error.message !== 'no_rate') throw error; return null; }
  let held = found.accounts.reduce(function(total, one) { return total + one.now * rates[String(one.row.id)]; }, 0);
  const byDay = {};
  found.moves.forEach(function(entry) { byDay[entry.on] = (byDay[entry.on] || 0) + entry.amount * rates[String(entry.account.row.id)]; });
  const line = [];
  for (let i = 0, day = today; i <= days; i++, day = attentionDayAfter_(today, i)) {
    held += byDay[day] || 0;
    line.push({ on: day, held: roundMoney_(held) });
  }
  let low = line[0], high = line[0];
  line.forEach(function(point) { if (point.held < low.held) low = point; if (point.held > high.held) high = point; });
  // The chart stands on zero, so a height is an amount; only where that would flatten the line does it start at the lowest day, and then nothing is filled under it.
  const filled = low.held >= 0 && low.held < high.held * 0.7;
  const bottom = filled ? 0 : low.held, top = Math.max(high.held, low.held < 0 ? 0 : low.held), range = top - bottom || 1;
  const across = function(i) { return Math.round(i / days * 10000) / 100; };
  const down = function(amount) { return Math.round((top - amount) / range * 10000) / 100; };
  const whole = function(amount) { return money(amount, display, 0); };
  // (Near a year ahead the day alone would read as today's.)
  const short = function(day) { const words = shortDay_(day).split(' '); return (days > 300 && day.slice(0, 4) !== today.slice(0, 4) ? words : words.slice(0, 2)).join(' '); };
  const at = line.indexOf(low), x = across(at), last = line[line.length - 1];
  return {
    title: 'All accounts together',
    // A balance stays where it is until the day it changes: a step, never a slope.
    points: line.reduce(function(points, point, i) {
      const x = across(i), y = down(point.held);
      if (i > 0 && y !== points[points.length - 1].y) points.push({ x: x, y: points[points.length - 1].y });
      if (i === 0 || i === line.length - 1 || y !== points[points.length - 1].y) points.push({ x: x, y: y });
      return points;
    }, []),
    filled: filled,
    zero: low.held < 0 ? down(0) : null,
    low: { x: x, y: down(low.held), side: x < 25 ? 'start' : x > 75 ? 'end' : 'middle', tone: low.held < 0 ? 'neg' : '', text: 'Lowest ' + whole(low.held) + (at === 0 ? ' today' : ' on ' + short(low.on)) },
    from: { label: 'End of today', text: whole(line[0].held) },
    to: { label: short(last.on), text: whole(last.held) },
    label: 'All accounts together: ' + whole(line[0].held) + ' today, lowest ' + whole(low.held) + (at === 0 ? ' today' : ' on ' + short(low.on)) + ', ' + whole(last.held) + ' on ' + short(last.on) + '.',
  };
}

// The days of the list: the next seven, open, and what is after them as one closed line a month (1.6).
function forecastParts_(groups, today) {
  const until = attentionDayAfter_(today, FORECAST_NEAR_DAYS - 1);
  const near = groups.filter(function(group) { return group.day <= until; }), later = [];
  groups.filter(function(group) { return group.day > until; }).forEach(function(group) {
    const month = group.day.slice(0, 7);
    if (later.length === 0 || later[later.length - 1].key !== month) later.push({ key: month, title: (month === until.slice(0, 7) ? 'Rest of ' : '') + monthOption_(month).label, count_text: '', open: false, days: [] });
    later[later.length - 1].days.push(group);
  });
  later.forEach(function(one) { one.count_text = String(one.days.reduce(function(total, group) { return total + group.rows.length; }, 0)); });
  return {
    title: 'Next ' + FORECAST_NEAR_DAYS + ' days',
    days: near,
    empty_text: near.length === 0 ? 'Nothing is expected in the next ' + FORECAST_NEAR_DAYS + ' days.' : '',
    later: later,
  };
}

// 'Everyday spending, about £18 a day', and what it comes to by the last day; null when there is none.
function everydayLine_(moves, today, last, display, money) {
  const daily = moves.filter(function(entry) { return entry.kind === 'everyday'; });
  if (daily.length === 0) return null;
  const first = daily[0], total = roundMoney_(daily.reduce(function(sum, entry) { return sum + entry.worth; }, 0)), later = first.on.slice(0, 7) !== today.slice(0, 7);
  return {
    icon: first.icon, title: 'Everyday spending', amount_text: money(-total, display, 0), small_text: 'by ' + last,
    line: 'about ' + money(first.worth, display, first.worth < 1 ? MONEY_DECIMALS : 0) + ' a day' + (later ? ' from ' + monthOption_(first.on.slice(0, 7)).label.split(' ')[0] : '') + ', from your budget',
  };
}
