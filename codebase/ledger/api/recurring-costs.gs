// =============================================================================
// LEDGER — What recurring spending costs (0.86): a price that went up, for
// Alerts, and what the next twelve months take, for the Recurring screen.
// Reads only: nothing is stored, and a rise goes when the next payment is made.
// =============================================================================

// The subcategories that are subscriptions: a price someone else sets, paid until it is cancelled.
const SUBSCRIPTION_KEYS = ['streaming', 'apps-software', 'gym', 'internet', 'mobile-phone', 'tv-licence'];

// How many days a price rise stays in Alerts.
const PRICE_RISE_DAYS = 30;

const TIMES_A_YEAR = { weekly: 52, monthly: 12, quarterly: 4, yearly: 1 };

function recurringSpending_(recurring, categories) {
  return recurring.filter(function(row) {
    const key = textOf_(row.subcategory_key);
    return isActive_(row) && Object.prototype.hasOwnProperty.call(categories, key) && textOf_(categories[key].kind_key) === SPENDING_KIND;
  });
}

// What was paid for it, oldest first, as { date, day, amount }: one for each
// occurrence up to today that a transaction in the sheet stands for. `date` is
// the day it was expected on, `day` the day it was paid.
function recurringPaid_(row, book, today) {
  const start = dayText_(row.start_on);
  if (start === '') return [];
  const cutoff = currentCutoff_();
  const paid = [];
  // One expected early next month may be paid already.
  for (let month = (cutoff > start ? cutoff : start).slice(0, 7); month <= nextMonth_(today.slice(0, 7)); month = nextMonth_(month)) {
    occurrencesIn_(row, month).forEach(function(date) {
      const transaction = book.of(row, date).transaction;
      if (transaction === null) return;
      const day = wallTimeText_(transaction.occurred_at).slice(0, 10);
      if (day <= today) paid.push({ date: date, day: day, amount: roundMoney_(Number(textOf_(row.from_account_id) !== '' ? transaction.from_amount : transaction.to_amount) || 0) });
    });
  }
  return paid;
}

// The last price rise of one recurring transaction, or null: { date, day,
// before, now }. What was paid last is set against the payment before it, or
// against the expected amount when that one has left the sheet. The price must
// have stood still before: a bill that is different every month (electricity)
// has no price that could rise.
function priceRise_(row, paid) {
  if (paid.length === 0) return null;
  const last = paid[paid.length - 1], expected = roundMoney_(Number(row.amount) || 0);
  const before = paid.length > 1 ? paid[paid.length - 2].amount : expected;
  const steady = paid.length < 2 || before === expected || (paid.length > 2 && paid[paid.length - 3].amount === before);
  return steady && before > 0 && last.amount > before ? { date: last.date, day: last.day, before: before, now: last.amount } : null;
}

// Alerts: spending that went up in the last PRICE_RISE_DAYS days.
function attentionRises_(accounts, recurring, today, money) {
  const spending = recurringSpending_(recurring, categoryIndex_());
  if (spending.length === 0) return [];
  const book = occurrenceBook_(recurring);
  const currencies = {};
  accounts.forEach(function(row) { currencies[String(row.id)] = textOf_(row.currency_code); });
  const items = [];
  spending.forEach(function(row) {
    const rise = priceRise_(row, recurringPaid_(row, book, today));
    if (rise === null || daysBetween_(rise.day, today) > PRICE_RISE_DAYS) return;
    const currency = currencies[textOf_(row.from_account_id)], name = textOf_(row.name);
    if (currency === undefined) return;
    const more = roundMoney_((rise.now - rise.before) * (TIMES_A_YEAR[textOf_(row.frequency)] || 0));
    items.push({
      key: 'rise:' + row.id + ':' + rise.date, kind: 'rise', tone: '', icon: RECURRING_ICON,
      text: name + ' went up from ' + money(rise.before, currency) + ' to ' + money(rise.now, currency) + ' on ' + shortDay_(rise.day) + ': ' + money(more, currency) + ' more in a year.',
      section: 'recurring', open: String(row.id) + ':' + rise.date, month: rise.date.slice(0, 7),
      _rank: 2, _date: rise.day, _name: name.toLowerCase(),
    });
  });
  return items;
}

// What recurring spending takes in the twelve months after this one: each
// subscription, dearest first, and all of it beside them. A subscription is
// counted at what was paid last, everything else at its expected amount: a
// last electricity bill says nothing of a year. null when nothing is a
// subscription. `inDisplay(amount, currency)` converts at the latest rate;
// `currencyOf(row)` is the currency of its account.
function yearlyCost_(recurring, book, categories, today, money, inDisplay, currencyOf) {
  const display = settingValue_('display_currency');
  const months = [];
  for (let month = nextMonth_(today.slice(0, 7)); months.length < 12; month = nextMonth_(month)) months.push(month);
  let all = 0, total = 0;
  const lines = [];
  recurringSpending_(recurring, categories).forEach(function(row) {
    const times = months.reduce(function(sum, month) { return sum + expectedDays_(row, month).length; }, 0);
    if (times === 0) return;
    const category = categories[textOf_(row.subcategory_key)], currency = currencyOf(row);
    const subscription = SUBSCRIPTION_KEYS.indexOf(textOf_(row.subcategory_key)) !== -1;
    const paid = subscription ? recurringPaid_(row, book, today) : [];
    const price = paid.length === 0 ? roundMoney_(Number(row.amount) || 0) : paid[paid.length - 1].amount;
    const cost = roundMoney_(inDisplay(price, currency) * times);
    all += cost;
    if (!subscription) return;
    total += cost;
    const rise = priceRise_(row, paid);
    lines.push({ cost: cost, name: textOf_(row.name), row: {
      icon: textOf_(category.icon) === '' ? RECURRING_ICON : textOf_(category.icon), name: textOf_(row.name),
      line: [textOf_(category.subcategory_value), times + ' \u00d7 ' + money(price, currency), rise === null ? '' : 'up from ' + money(rise.before, currency) + ' on ' + shortDay_(rise.day)]
        .filter(function(part) { return part !== ''; }).join(' \u00b7 '),
      amount_text: money(cost, display),
    } });
  });
  if (lines.length === 0) return null;
  lines.sort(function(a, b) { return b.cost - a.cost || a.name.toLowerCase().localeCompare(b.name.toLowerCase()); });
  const span = monthOption_(months[0]).label + ' to ' + monthOption_(months[11]).label;
  return {
    title: 'Subscriptions in a year', count_text: money(roundMoney_(total), display, 0),
    text: span + '. All recurring spending: ' + money(roundMoney_(all), display, 0) + '.',
    rows: lines.map(function(line) { return line.row; }),
    how: 'Subscriptions in a year: streaming, apps, gym, internet, phone and TV licence, from ' + span + ', each at what was paid last. Other spending is counted at its expected amount.',
  };
}
