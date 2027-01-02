// =============================================================================
// LEDGER — Safe to spend (0.90): what the everyday accounts can spare before
// the next pay day, and what that is a day. On Home, for this month only.
// It is the forecast (forecast_, forecast-core.gs) of what is known, without
// the everyday spending Forecast estimates (1.6): that is what this is for.
// So it is the everyday accounts together, day by day
// from today to the day before pay, and the least they hold at the end of any
// of those days. What is above zero then can be spent and every expected
// payment still be met.
// Which accounts are for everyday spending, and which income is pay, are
// settings; with neither chosen it is the largest income in Recurring, and the
// account that income is paid into. Nothing is stored.
// =============================================================================

const SAFE_ICON = 'wallet';
const SAFE_GO = 'forecast';
// How many months ahead the next pay day is looked for (a yearly income is not pay).
const SAFE_MONTHS_AHEAD = 4;

// { accounts, pay, account_ids, pay_id, options }: the accounts that count and
// the recurring income that is pay (null when there is none).
function safeChoices_(accounts, recurring, display, today) {
  const open = accounts.filter(function(row) { return isActive_(row) && accountTypeKey_(row) === CASH_BANK_TYPE; });
  const isOpen = function(id) { return open.some(function(row) { return String(row.id) === id; }); };
  const categories = categoryIndex_();
  const incomes = recurring.filter(function(row) {
    const category = categories[textOf_(row.subcategory_key)];
    return isActive_(row) && category !== undefined && textOf_(category.kind_key) === INCOME_KIND && isOpen(textOf_(row.to_account_id))
      && (dayText_(row.end_on) === '' || dayText_(row.end_on) > today);
  });
  const byId = {};
  accounts.forEach(function(row) { byId[String(row.id)] = row; });
  const worth = function(row) {
    const amount = Number(row.amount) || 0;
    try { return convert_(amount, textOf_(byId[textOf_(row.to_account_id)].currency_code), display, today); }
    catch (error) { if (error.message !== 'no_rate') throw error; return 0; }
  };
  const largest = incomes.slice().sort(function(a, b) { return worth(b) - worth(a) || (textOf_(a.name) < textOf_(b.name) ? -1 : 1); })[0];
  const chosenPay = settingValue_('pay_income');
  const asked = incomes.filter(function(row) { return String(row.id) === chosenPay; })[0];
  const pay = asked !== undefined ? asked : largest === undefined ? null : largest;
  const chosen = settingValue_('everyday_accounts').split(',').filter(isOpen);
  const current = open.filter(function(row) { return textOf_(row.subtype_key) === 'current'; });
  const fallback = pay !== null ? open.filter(function(row) { return String(row.id) === textOf_(pay.to_account_id); }) : current.length > 0 ? current : open;
  return {
    open: open, incomes: incomes, pay: pay, pay_by_default: asked === undefined,
    accounts: chosen.length > 0 ? open.filter(function(row) { return chosen.indexOf(String(row.id)) !== -1; }) : fallback,
    accounts_by_default: chosen.length === 0,
  };
}

// The first day after today this income is still expected on, or ''. One that
// was skipped, or has arrived before its day, is not it (0.97); one that may
// have arrived is taken as arrived.
function nextPayDay_(pay, recurring, today) {
  if (pay === null) return '';
  const book = occurrenceBook_(recurring);
  let month = today.slice(0, 7);
  for (let i = 0; i < SAFE_MONTHS_AHEAD; i++) {
    const day = occurrencesIn_(pay, month).filter(function(one) {
      if (one <= today) return false;
      const found = book.of(pay, one);
      return found.state === 'open' && found.possible === null;
    })[0];
    if (day !== undefined) return day;
    month = nextMonth_(month);
  }
  return '';
}

// What pay is still to come this month, for Home's Left over (1.19):
// '£2,500 pay to come on 25 Jan', or '' when it is in, not expected, or less than
// the month is `short` of: then it is short, pay or none.
function payToCome_(short, accounts, recurring, display, today, money) {
  const pay = safeChoices_(accounts, recurring, display, today).pay;
  const day = nextPayDay_(pay, recurring, today);
  if (day === '' || day.slice(0, 7) !== today.slice(0, 7)) return '';
  const currency = textOf_(accounts.find(function(row) { return String(row.id) === textOf_(pay.to_account_id); }).currency_code);
  const amount = roundMoney_(Number(pay.amount) || 0);
  try { if (roundMoney_(convert_(amount, currency, display, today)) < short) return ''; }
  catch (error) { if (error.message !== 'no_rate') throw error; return ''; }
  return money(amount, currency, 0) + ' pay to come on ' + shortDay_(day).split(' ').slice(0, 2).join(' ');
}

// The extra for debts that goes before `until`, each on its own day (1.16): what
// is left of this month's, and that of a month to come while anything is owed.
// One whose day is pay day or later is paid from that pay.
function safeExtras_(plan, today, until) {
  const found = { amount: 0, days: [] };
  for (let n = 0, month = plan.month; month <= until.slice(0, 7); n++, month = nextMonth_(month)) {
    const on = extraDay_(plan.chosen, month), day = on < today ? today : on;
    const amount = n === 0 ? plan.toPay : plan.run.done && n > plan.run.months ? 0 : plan.inside.length === 0 ? 0 : plan.chosen.extra;
    if (!(amount > 0) || day >= until) continue;
    found.amount = roundMoney_(found.amount + amount);
    found.days.push(day);
  }
  return found;
}

// The card of Home, or null when there is no open bank or cash account. Only
// what is before `until` counts: pay itself is not there to be spent yet.
// `plan` is the debt plan (plan-core.gs, 0.91): what it pays on top of the
// repayments before then is set aside as far as it fits. It never makes the
// month short: it is a choice, and a bill is not.
function safeToSpend_(accounts, recurring, display, today, money, plan) {
  const choices = safeChoices_(accounts, recurring, display, today);
  if (choices.accounts.length === 0) return null;
  const payDay = nextPayDay_(choices.pay, recurring, today);
  const until = payDay !== '' ? payDay : nextMonth_(today.slice(0, 7)) + '-01';
  const days = daysBetween_(today, until), extras = safeExtras_(plan, today, until), extra = extras.amount;
  const found = forecast_(accounts, recurring, today, days);
  const unrated = found.unrated.slice();
  const ids = choices.accounts.map(function(row) { return String(row.id); });
  const inDisplay = function(amount, currency) {
    try { return roundMoney_(convert_(amount, currency, display, today)); }
    catch (error) { if (error.message !== 'no_rate') throw error; if (unrated.indexOf(currency) === -1) unrated.push(currency); return 0; }
  };
  const counted = function(one) { return ids.indexOf(String(one.row.id)) !== -1; };
  let held = 0;
  found.accounts.filter(counted).forEach(function(one) { held = roundMoney_(held + inDisplay(one.now, textOf_(one.row.currency_code))); });

  // The days to the one before pay, each as it ends; the first of the lowest is what counts.
  // Income that is overdue may never have come: what is due today is not met from it, only what comes after (0.97).
  const byDay = {};
  let late = 0;
  found.moves.forEach(function(move) {
    if (!counted(move.account) || move.on >= until) return;
    if (byDay[move.on] === undefined) byDay[move.on] = [];
    const amount = inDisplay(move.amount, textOf_(move.account.row.currency_code));
    if (amount > 0 && move.kind === 'overdue' && ids.indexOf(move.from) === -1) late = roundMoney_(late + amount);
    else byDay[move.on].push(amount);
  });
  const order = Object.keys(byDay).sort();
  let running = held, low = held, lowOn = today, out = 0, into = 0, payments = 0, sumOut = 0, sumIn = 0, seen = 0;
  order.forEach(function(day) {
    byDay[day].forEach(function(amount) {
      running = roundMoney_(running + amount);
      if (amount < 0) { sumOut = roundMoney_(sumOut - amount); seen++; } else sumIn = roundMoney_(sumIn + amount);
    });
    // Never more than is held: income due today that is not recorded yet may not be there.
    if (running < low) { low = running; lowOn = day; out = sumOut; into = sumIn; payments = seen; }
    if (day === today) { running = roundMoney_(running + late); sumIn = roundMoney_(sumIn + late); }
  });
  const later = order.some(function(day) { return day > lowOn; });
  const short = low < 0;
  // Never said to be more than it is: whole units, rounded down.
  const aside = short ? 0 : Math.min(extra, low);
  const spare = short ? 0 : Math.floor(roundMoney_(low - aside)), daily = Math.floor(spare / Math.max(1, days));
  const whole = function(amount) { return money(amount, display, 0); };
  const dayName = function(day) { return shortDay_(day).split(' ').slice(0, 2).join(' '); };
  const named = payDay !== '' ? 'pay on ' + dayName(payDay) : 'the end of ' + monthOption_(today.slice(0, 7)).label.split(' ')[0];
  const names = choices.accounts.map(function(row) { return textOf_(row.name); });
  // What the budget has for everyday spending until then, as Forecast takes it off (1.20). Said only when this is less.
  const need = payDay === '' ? 0 : everydayNeed_(accounts, recurring, display, today, days), lacking = short ? 0 : Math.round(need - roundMoney_(low - aside));
  const card = {
    title: 'Safe to spend', icon: SAFE_ICON, go: SAFE_GO, go_label: 'Open Forecast',
    amount: amountText_(spare), text: whole(spare), tone: short ? 'neg' : '',
    line: short ? whole(Math.ceil(-low)) + ' short ' + (lowOn === today ? 'today' : 'on ' + dayName(lowOn)) + ', before ' + named
        : 'until ' + named + (days > 1 && daily > 0 ? ' \u00b7 ' + whole(daily) + ' a day' : ''),
    rows: [
      { key: 'held', label: names.length === 1 ? 'In ' + names[0] : 'In ' + names.length + ' accounts', text: money(held, display) },
      { key: 'out', label: later ? (lowOn === today ? 'Going out today' : 'Going out by ' + dayName(lowOn)) : payDay !== '' ? 'Going out before pay' : 'Going out this month', text: out === 0 ? 'nothing' : money(-out, display), note: payments === 0 ? '' : countText_(payments, 'payment', 'payments') },
    ].concat(into === 0 ? [] : [{ key: 'in', label: later ? 'Coming in by then' : 'Coming in before then', text: '+' + money(into, display), note: '' }])
      .concat(aside === 0 ? [] : [{ key: 'extra', label: 'Extra for debts', text: money(-aside, display), note: aside < extra ? 'of ' + money(extra, display) : extras.days.map(dayName).join(' and ') }]),
    note: unrated.length > 0 ? 'There is no exchange rate for ' + unrated.join(', ') + ', so those amounts are left out.'
        : found.unsure.length > 0 ? found.unsure.join(', ') + (found.unsure.length === 1 ? ' may be recorded already, so it is not counted.' : ' may be recorded already, so they are not counted.') : '',
    hint: choices.pay === null ? 'Add your pay to Recurring and this runs to your next pay day.' : lacking > 0 ? whole(lacking) + ' less than your everyday budget needs until then.' : '',
  };
  if (choices.pay === null) card.hint_link = { label: 'Open Recurring', icon: RECURRING_ICON, section: 'recurring' };
  return explained_(card, safeInfo_({ names: names, before: named, short: short, later: later, into: into, extra: aside, need: need > 0 ? whole(need) : '' }));
}

// The two rows of Settings → Preferences: which accounts, and which income.
// The empty choice is the one worked out above, and says what that is.
function safeSettingRows_(today) {
  const accounts = existingSheet_(ACCOUNTS_SHEET) === null ? [] : readAccounts_();
  const recurring = existingSheet_(RECURRING_SHEET) === null ? [] : readRecurring_();
  const choices = safeChoices_(accounts, recurring, settingValue_('display_currency'), today);
  const names = choices.accounts.map(function(row) { return textOf_(row.name); });
  const auto = function(text, byDefault) { return text + (byDefault && text !== '' ? ' (chosen for you)' : ''); };
  return {
    everyday_accounts: {
      value: choices.accounts.map(function(row) { return String(row.id); }).join(','),
      // What the row of Settings says: the names, or how many.
      row_text: names.length === 0 ? 'None yet' : names.length < 3 ? names.join(', ') : countText_(names.length, 'account', 'accounts'),
      text: auto(names.join(', '), choices.accounts_by_default) || 'No bank or cash account yet',
      options: choices.open.map(function(row) { return { value: String(row.id), label: textOf_(row.name) }; }),
      hint: 'Safe to spend on Home counts what is in these.',
    },
    pay_income: {
      value: choices.pay === null ? '' : String(choices.pay.id),
      row_text: choices.pay === null ? 'Not set' : textOf_(choices.pay.name) + (Number(choices.pay.day_of_month) > 0 ? ', ' + ordinal_(Number(choices.pay.day_of_month)) : ''),
      text: auto(choices.pay === null ? '' : textOf_(choices.pay.name), choices.pay_by_default) || 'No income in Recurring yet',
      options: choices.incomes.map(function(row) { return { value: String(row.id), label: textOf_(row.name) }; }),
      hint: 'Safe to spend runs to the next day this is due.',
    },
  };
}

// What may be stored for either: ids that are there to choose; null for anything else.
function cleanSafeSetting_(key, text) {
  const options = safeSettingRows_(todayText_())[key].options.map(function(one) { return one.value; });
  const asked = text === '' ? [] : text.split(',').map(function(id) { return id.trim(); });
  if (!asked.every(function(id) { return options.indexOf(id) !== -1; })) return null;
  return key === 'pay_income' ? (asked.length > 1 ? null : asked.join('')) : options.filter(function(id) { return asked.indexOf(id) !== -1; }).join(',');
}
