// =============================================================================
// LEDGER — Home's four figures, each with the months beside it, and where
// everything on Home leads (0.56).
//   Each figure of the month (Income, Spending, Debt repaid, Invested) is sent
//   with its icon, the month before in words, and a column for each of a few
//   months: the bar's length is worked out here, the page only draws it.
//   Every figure on Home names the place that shows what it is made of (`go`,
//   a link as app/core/places.js reads it): Transactions narrowed by the same
//   rule Home counts by (transactions-group.gs), Accounts, or an insight.
// =============================================================================

// How many months stand beside a figure.
const HOME_TILE_MONTHS = 3;

// Where the figures lead.
const HOME_GO_FLOW     = 'insights:flow';
const HOME_GO_WORTH    = 'insights:worth';
const HOME_GO_ACCOUNTS = 'accounts';
function homeGoKind_(kind) { return 'transactions:kind:' + kind; }
function homeGoGroup_(group) { return 'transactions:group:' + group; }

// The four figures, in order: `sum` is the name monthSums_ gives it, `report`
// the name the monthly report gives it.
function homeTileList_() {
  return [
    { key: 'income',   label: 'Income',      sum: 'income',   report: 'income',      icon: 'in',    tone: 'pos', go: homeGoKind_(INCOME_KIND) },
    { key: 'spending', label: 'Spending',    sum: 'spending', report: 'spending',    icon: 'out',   tone: '',    go: homeGoKind_(SPENDING_KIND) },
    { key: 'debt',     label: 'Debt repaid', sum: 'repaid',   report: 'debt_repaid', icon: 'card',  tone: '',    go: homeGoGroup_(TRANSACTION_GROUP_DEBT) },
    { key: 'invest',   label: 'Invested',    sum: 'invested', report: 'invested',    icon: 'chart', tone: '',    go: homeGoGroup_(TRANSACTION_GROUP_INVEST) },
  ];
}

// The months before the cut-off have left the sheet; the monthly report still
// has their figures. By month, only those in the currency on screen.
function homeReportMonths_(display) {
  const byKey = readReports_().byKey;
  const found = Object.prototype.hasOwnProperty.call(byKey, REPORT_MONTHLY) ? byKey[REPORT_MONTHLY] : {};
  const first = currentCutoff_().slice(0, 7);
  const months = {};
  Object.keys(found).forEach(function(month) {
    if (isMonth_(month) && month < first && reportCurrency_(found[month].payload, display).code === display) months[month] = found[month].payload;
  });
  return months;
}

// The months shown beside `month`: it and the two before it. Where the book
// does not go back that far, the months after it fill the row, up to this one.
// A book of one month has nothing to stand beside it.
function homeTileMonths_(month, reported) {
  let first = month;
  const cutoff = currentCutoff_().slice(0, 7);
  liveRows_(readTransactions_()).forEach(function(row) {
    const at = wallTimeText_(row.occurred_at).slice(0, 7);
    if (isMonth_(at) && at >= cutoff && at < first) first = at;
  });
  Object.keys(reported).forEach(function(at) { if (at < first) first = at; });
  const current = currentMonth_();
  const last = current > month ? current : month;
  // From the shown month back, then forward: never more than the row holds.
  const months = [month];
  while (months.length < HOME_TILE_MONTHS && previousMonth_(months[0]) >= first) months.unshift(previousMonth_(months[0]));
  while (months.length < HOME_TILE_MONTHS && nextMonth_(months[months.length - 1]) <= last) months.push(nextMonth_(months[months.length - 1]));
  return { months: months, first: first };
}

// `own` is the shown month's sums; `sumsOf(months)` answers those of others.
function homeTiles_(month, own, display, money, sumsOf) {
  const reported = homeReportMonths_(display);
  const shown = homeTileMonths_(month, reported);
  const others = {};
  shown.months.forEach(function(at) { if (at !== month && !Object.prototype.hasOwnProperty.call(reported, at)) others[at] = true; });
  const sums = Object.keys(others).length === 0 ? {} : sumsOf(others);
  const before = previousMonth_(month);

  return homeTileList_().map(function(tile) {
    const amountOf = function(at) {
      if (at === month) return own[tile.sum];
      return Object.prototype.hasOwnProperty.call(reported, at) ? reportAmount_(reported[at][tile.report]) || 0 : sums[at][tile.sum];
    };
    let largest = 0;
    shown.months.forEach(function(at) { largest = Math.max(largest, amountOf(at)); });
    return {
      key: tile.key, label: tile.label, icon: tile.icon, tone: tile.tone, go: tile.go,
      amount: amountText_(own[tile.sum]),
      text: money(own[tile.sum], display, 0),
      before_text: before < shown.first ? 'First month' : monthOption_(before).short_label.slice(0, 3) + ' ' + money(amountOf(before), display, 0),
      months: shown.months.length < 2 ? [] : shown.months.map(function(at) {
        const amount = amountOf(at);
        return {
          month: at, label: monthOption_(at).short_label.slice(0, 3), name: monthOption_(at).label,
          amount: amountText_(amount), text: money(amount, display, 0),
          percent: homePercent_(Math.max(0, amount), largest), current: at === month,
        };
      }),
    };
  });
}
