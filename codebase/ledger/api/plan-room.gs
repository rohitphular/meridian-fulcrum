// =============================================================================
// LEDGER — Can the extra be afforded? (1.5) Debts asks the forecast: from the
// day the extra goes to the day before the pay that follows, the least the
// everyday accounts hold together, with the bills and the everyday spending of
// the budget taken off. What is there then without the extra is what is spare.
// =============================================================================

// Said in round figures: it is an estimate.
const ROOM_STEP = 10;

// { note, warning } in words, or null when it cannot be said. `tried` as in planChosen_.
function extraRoom_(accounts, recurring, display, today, money, tried) {
  const estimates = forecastEstimates_(accounts, recurring, display, today, tried), choices = safeChoices_(accounts, recurring, display, today);
  if (choices.pay === null || choices.accounts.length === 0) return null;
  const month = today.slice(0, 7), now = estimates.extraOf(month), chosen = planChosen_(tried).extra;
  // This month's is paid already: the next one is looked at.
  const on = now.amount > 0 || chosen === 0 ? now.on : estimates.extraOf(nextMonth_(month)).on;
  let until = '', at = on.slice(0, 7);
  for (let i = 0; i < SAFE_MONTHS_AHEAD && until === ''; i++) {
    until = occurrencesIn_(choices.pay, at).filter(function(day) { return day > on; })[0] || '';
    at = nextMonth_(at);
  }
  if (until === '') return null;
  const ids = estimates.account_ids, rates = {};
  const found = forecast_(accounts, recurring, today, daysBetween_(today, until) - 1, estimates);
  let held = 0;
  try {
    found.accounts.forEach(function(one) {
      const id = String(one.row.id);
      if (ids.indexOf(id) === -1) return;
      rates[id] = convert_(1, textOf_(one.row.currency_code), display, today);
      held += one.now * rates[id];
    });
  } catch (error) { if (error.message !== 'no_rate') throw error; return null; }
  const byDay = {};
  const extras = {};
  found.moves.forEach(function(move) {
    const id = String(move.account.row.id);
    if (rates[id] === undefined) return;
    if (byDay[move.on] === undefined) byDay[move.on] = 0;
    byDay[move.on] += move.amount * rates[id];
    if (move.kind === 'extra') extras[move.on] = (extras[move.on] || 0) - move.amount * rates[id];
  });
  // `free` is the least there is when no extra is paid at all.
  let low = Infinity, lowOn = '', free = Infinity, taken = 0;
  const count = daysBetween_(today, until);
  for (let i = 0; i < count; i++) {
    const day = attentionDayAfter_(today, i);
    held += byDay[day] || 0;
    taken += extras[day] || 0;
    if (day >= on && held + taken < free) free = held + taken;
    if (day >= on && roundMoney_(held) < low) { low = roundMoney_(held); lowOn = day; }
  }
  const spare = Math.floor(free / ROOM_STEP) * ROOM_STEP, name = choices.accounts.length === 1 ? textOf_(choices.accounts[0].name) : 'The everyday accounts';
  const dayName = function(day) { return shortDay_(day).split(' ').slice(0, 2).join(' '); };
  return {
    // Which days it is about is said: it is not what can be spent from today (1.16).
    note: (spare > 0 ? 'About ' + money(spare, display, 0) : 'Nothing') + ' is spare from ' + dayName(on) + ' until pay on ' + dayName(until) + ', after bills and everyday spending.',
    warning: taken > 0 && low < 0 ? name + ' would be about ' + money(Math.ceil(-low), display, 0) + ' short on ' + dayName(lowOn) + ', before pay, with this much extra.' : '',
  };
}
