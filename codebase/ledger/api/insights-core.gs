// =============================================================================
// LEDGER — Insights: trends over several months, one question per card. Every
// figure, series, bar position, label, sentence and tone is worked out here;
// the screen only draws.
//
// Where a month's figures come from:
//   - a month the sheet still holds is worked out from the sheet, exactly as
//     Home works it out (monthSums_), each transaction at its own day's rate;
//   - a month that has left the sheet is read from the reports the sync wrote
//     (monthly-summary, net-worth), as they were written;
//   - a month that is in neither is a gap: it is marked and named in one
//     sentence, never drawn as zero.
// =============================================================================

const INSIGHT_DEFAULT_SPAN = '6m';

// Spending groups drawn on their own; the rest are added up in one last group.
const INSIGHT_GROUPS_SHOWN = 5;
const INSIGHT_OTHER_KEY = '_other';
// Payees named; the rest are added up in one row.
const INSIGHT_PAYEES_SHOWN = 8;
// The biggest increases, and decreases, that are named.
const INSIGHT_CHANGES_SHOWN = 3;
// "What changed" compares with the average of at least this many earlier months.
const INSIGHT_MIN_EARLIER = 2;

const INSIGHT_EMPTY_ICON = 'bars';

// The spans offered. `months` 0 means since January of this year.
function insightSpans_() {
  return [
    { value: '6m',   label: 'Last 6 months',  months: 6 },
    { value: '12m',  label: 'Last 12 months', months: 12 },
    { value: 'year', label: 'This year',      months: 0 },
  ];
}

// The tones a spending group is drawn in, in order; each is a design token.
function insightGroupTones_() {
  return ['ember', 'slate', 'amber', 'teal', 'ink'];
}

// The months of a span, oldest first, ending with `current`.
function insightMonths_(span, current) {
  const months = [current];
  if (span.months === 0) {
    while (months[0].slice(5, 7) !== '01') months.unshift(previousMonth_(months[0]));
    return months;
  }
  while (months.length < span.months) months.unshift(previousMonth_(months[0]));
  return months;
}

// The last day of 'yyyy-MM'.
function monthEnd_(month) {
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
}

// 'Jul 2026 to Dec 2026'; one month is just its name.
function insightRange_(months) {
  if (months.length === 0) return '';
  const first = monthOption_(months[0]).short_label, last = monthOption_(months[months.length - 1]).short_label;
  return months.length === 1 ? first : first + ' to ' + last;
}

// 'Jun 2026', 'Jun 2026 and Jul 2026', 'Jun 2026, Jul 2026 and Aug 2026'.
function insightList_(words) {
  if (words.length <= 1) return words.join('');
  return words.slice(0, -1).join(', ') + ' and ' + words[words.length - 1];
}

// A share as '18%'; below one percent '<1%'.
function insightShare_(part, whole) {
  if (!(whole > 0)) return '';
  const percent = part / whole * 100;
  return (percent > 0 && percent < 1 ? '<1' : String(Math.round(percent))) + '%';
}

// What was kept of the income: (income − spending) ÷ income, to the whole
// percent. '' when there was no income to be a share of.
function savingsRate_(income, spending) {
  if (!(income > 0)) return '';
  const percent = Math.round((income - spending) / income * 100);
  return (percent < 0 ? '\u2212' : '') + Math.abs(percent) + '%';
}

// ── Drawing: where each bar sits ──────────────────────────────────────────────

// A chart of columns, one per month, each with one bar per series. `series`
// is [{ key, label, tone }]; `columns` is [{ month, gap, values, texts }] with
// one value per series. Bars above nothing rise from the zero line and bars
// below it hang from it: `zero` is how far up the plot that line is, `from`
// where a bar starts and `size` how tall it is, all as a percent of the plot's
// height. A value below zero is drawn in the warning tone. A gap has no bars.
function insightChart_(title, label, series, columns, gapText) {
  let high = 0, low = 0;
  columns.forEach(function(column) {
    if (column.gap) return;
    column.values.forEach(function(value) { high = Math.max(high, value); low = Math.min(low, value); });
  });
  const range = high - low;
  const zero = range > 0 ? -low / range * 100 : 0;
  return {
    title: title,
    label: label,
    zero:  zero.toFixed(2),
    series: series.map(function(entry) { return { key: entry.key, label: entry.label, tone: entry.tone }; }),
    columns: columns.map(function(column, i) {
      const option = monthOption_(column.month);
      const name = option.short_label.slice(0, 3);
      // The year is written under the first column and under every January.
      const year = i === 0 || column.month.slice(5, 7) === '01' ? column.month.slice(0, 4) : '';
      if (column.gap) return { month: column.month, label: name, year: year, gap: true, gap_text: gapText, text: option.label + ': ' + gapText, bars: [] };
      return {
        month: column.month, label: name, year: year, gap: false, gap_text: '',
        // The column in words, for a screen reader and for the pointer.
        text: option.label + ': ' + series.map(function(entry, n) { return entry.label + ' ' + column.texts[n]; }).join(', '),
        bars: series.map(function(entry, n) {
          const value = column.values[n];
          const size = range > 0 ? Math.abs(value) / range * 100 : 0;
          return {
            key:   entry.key,
            label: entry.label,
            // The figure to the penny; `text` is how it is shown.
            amount: amountText_(value),
            text:  column.texts[n],
            tone:  value < 0 ? 'neg' : entry.tone,
            from:  (value < 0 ? zero - size : zero).toFixed(2),
            size:  size.toFixed(2),
          };
        }),
      };
    }),
  };
}

// The figures of a chart as a table: `head` is the column names, each row a
// month (or a name) with one cell per further column.
function insightTable_(caption, head, rows) {
  return { caption: caption, toggle_label: 'Show the figures', head: head, rows: rows };
}

function insightCell_(text, tone) {
  return { text: text, tone: tone === undefined ? '' : tone };
}

// ── view_insights ─────────────────────────────────────────────────────────────

// Not cached, for Home's reason: every figure depends on the transactions,
// the rates and today, and a cell changed by hand in the sheet moves none of
// the things a cache could be keyed by. Each tab is read once: the
// transactions, rates, checkpoints, valuations and reports through their
// per-version memos, the others here.
function viewInsights_(params) {
  const display = settingValue_('display_currency');
  return { ok: true, data: buildInsightsView_(textOf_(params.span), display, todayText_()) };
}

function buildInsightsView_(spanValue, display, today) {
  const has = function(object, key) { return Object.prototype.hasOwnProperty.call(object, key); };
  const spans = insightSpans_();
  const span = spans.filter(function(entry) { return entry.value === spanValue; })[0]
    || spans.filter(function(entry) { return entry.value === INSIGHT_DEFAULT_SPAN; })[0];
  const current = today.slice(0, 7);
  const money = moneyFormatter_();
  const whole = function(amount) { return money(amount, display, 0); };
  const categories = categoryIndex_();
  const accounts = readAccounts_();
  const accountOf = {};
  accounts.forEach(function(row) { accountOf[String(row.id)] = row; });
  const cardLike = spendableDebtSubtypes_(categories);
  const transactions = liveRows_(readTransactions_());

  // ── Which months, and where each one's figures are ─────────────────────────
  const cutoffMonth = currentCutoff_().slice(0, 7);
  const inSheet = function(month) { return cutoffMonth === '' || month >= cutoffMonth; };
  const reports = readReports_().byKey;
  const monthly = has(reports, REPORT_MONTHLY) ? reports[REPORT_MONTHLY] : {};
  const worthReport = has(reports, REPORT_NET_WORTH) ? reports[REPORT_NET_WORTH] : {};

  // Where the records begin: the first month with a transaction, in the sheet
  // or in the monthly report. Months of the span before it are not drawn at
  // all. With a cut-off and no monthly report, where they begin is not known,
  // and nothing is left out.
  let firstInSheet = '';
  transactions.forEach(function(row) {
    const month = transactionDay_(row).slice(0, 7);
    if (isMonth_(month) && inSheet(month) && (firstInSheet === '' || month < firstInSheet)) firstInSheet = month;
  });
  const reported = Object.keys(monthly).filter(function(period) { return isMonth_(period); }).sort();
  let start = '';
  if (cutoffMonth === '' || reported.length > 0) {
    start = [firstInSheet].concat(cutoffMonth === '' ? [] : reported.slice(0, 1)).filter(function(month) { return month !== ''; }).sort()[0] || '';
  }
  const spanMonths = insightMonths_(span, current);
  const months = spanMonths.filter(function(month) { return start === '' || month >= start || month === current; });
  const trimmed = spanMonths.length - months.length;

  // ── Income, spending and the rest, per month ───────────────────────────────
  const noRate = {};
  const wanted = {};
  months.filter(inSheet).forEach(function(month) { wanted[month] = true; });
  const sums = monthSums_(wanted, display, categories, accountOf, cardLike, noRate);
  let reportAt = '';       // the newest report a figure was taken from
  let reportRates = false; // a report's month had an amount left out for want of a rate
  let wrongCurrency = '';  // the currency a report that could not be used is in
  const cardKinds = {};
  const flows = months.map(function(month) {
    if (inSheet(month)) {
      const sum = sums[month];
      const groups = {};
      Object.keys(sum.byCategory).forEach(function(key) { groups[key] = { label: sum.byCategory[key].label, amount: roundMoney_(sum.byCategory[key].amount) }; });
      Object.keys(sum.cardKinds).forEach(function(key) { cardKinds[key] = true; });
      return { month: month, gap: false, source: 'sheet', count: sum.count, income: sum.income, spending: sum.spending, left: sum.left, cards: sum.cards, groups: groups };
    }
    const report = has(monthly, month) ? monthly[month] : null;
    const payload = report === null ? null : report.payload;
    const income = payload === null ? null : reportAmount_(payload.income), spending = payload === null ? null : reportAmount_(payload.spending);
    const left = payload === null ? null : reportAmount_(payload.left_over);
    if (payload !== null && reportCurrency_(payload, display).mismatch) { wrongCurrency = reportCurrency_(payload, display).code; return { month: month, gap: true }; }
    if (income === null || spending === null || left === null) return { month: month, gap: true };
    if (report.generated_at > reportAt) reportAt = report.generated_at;
    if (Array.isArray(payload.missing_rates) && payload.missing_rates.length > 0) reportRates = true;
    const groups = {};
    (Array.isArray(payload.categories) ? payload.categories : []).forEach(function(entry) {
      if (!isPlainObject_(entry) || textOf_(entry.key) === '' || reportAmount_(entry.amount) === null) return;
      groups[textOf_(entry.key)] = { label: textOf_(entry.label) === '' ? textOf_(entry.key) : textOf_(entry.label), amount: reportAmount_(entry.amount) };
    });
    const cards = reportAmount_(payload.paid_to_cards);
    return { month: month, gap: false, source: 'report', count: Number(payload.count) || 0, income: income, spending: spending, left: left, cards: cards === null ? 0 : cards, groups: groups };
  });
  const known = flows.filter(function(flow) { return !flow.gap; });

  // ── Net worth and what is owed, at each month end ──────────────────────────
  // What moved on each account, by day: an account's value at a month end is
  // its balance now less what has moved since.
  const movesOf = {};
  const move = function(id, day, amount) {
    const key = String(id);
    if (key === '' || !has(accountOf, key)) return;
    if (!has(movesOf, key)) movesOf[key] = [];
    movesOf[key].push({ day: day, amount: amount });
  };
  transactions.forEach(function(row) {
    const day = transactionDay_(row);
    if (day === '') return;
    move(row.to_account_id, day, Number(row.to_amount) || 0);
    move(row.from_account_id, day, -(Number(row.from_amount) || 0));
  });
  const balanceNow = {};
  // An account's value at the end of `day`, in its own currency, before the
  // ownership share: for an investment its latest valuation on or before the
  // day plus what moved after it up to the day (valuedAt_), else its balance.
  const valueAt = function(account, day) {
    const id = String(account.id);
    const moves = has(movesOf, id) ? movesOf[id] : [];
    const valuation = latestValuation_(account, day);
    if (valuation !== null) {
      const carry = valuationCarry_(id, valuation.valued_on);
      let moved = carry.moved;
      moves.forEach(function(entry) {
        if (entry.day > valuation.valued_on && entry.day <= day && (carry.before === '' || entry.day >= carry.before)) moved += entry.amount;
      });
      return roundMoney_(valuation.value + moved);
    }
    if (!has(balanceNow, id)) balanceNow[id] = balanceOf_(account);
    let balance = balanceNow[id];
    moves.forEach(function(entry) { if (entry.day > day) balance -= entry.amount; });
    return roundMoney_(balance);
  };
  // Net worth and what is owed on `day`, in the display currency at that
  // day's rate. Today it is Home's own sum (the accounts in use, each by
  // netWorthContribution_) and Debts' own Total owed. At an earlier month end
  // an account counts from the day it is tracked until the day it was closed,
  // as the net-worth report counts it.
  const worthOn = function(day) {
    const isToday = day === today;
    let net = 0, owed = 0;
    accounts.forEach(function(row) {
      const type = accountTypeKey_(row);
      if (type === '') return;
      if (isToday) { if (!isActive_(row)) return; }
      else {
        const tracked = wallTimeText_(row.tracking_from).slice(0, 10), closed = dayText_(row.closed_on);
        if (tracked !== '' && tracked > day) return;
        if (closed !== '' ? closed <= day : !isActive_(row)) return;
      }
      const currency = textOf_(row.currency_code), share = Number(row.ownership_percent);
      try {
        const value = isToday ? valueOf_(row, today) : valueAt(row, day);
        net += roundMoney_(convert_(value * share / 100, currency, display, day));
        if (type === LIABILITY_TYPE) owed += roundMoney_(convert_(roundMoney_(-value * share / 100), currency, display, day));
      } catch (error) { if (error.message !== 'no_rate') throw error; noRate[currency] = true; }
    });
    return { net: roundMoney_(net), owed: roundMoney_(owed) };
  };
  const worths = months.map(function(month) {
    if (inSheet(month)) {
      const day = month === current ? today : monthEnd_(month);
      const worth = worthOn(day);
      return { month: month, gap: false, net: worth.net, owed: worth.owed };
    }
    const report = has(worthReport, month) ? worthReport[month] : null;
    const net = report === null ? null : reportAmount_(report.payload.net_worth), owed = report === null ? null : reportAmount_(report.payload.owed);
    if (report !== null && reportCurrency_(report.payload, display).mismatch) { wrongCurrency = reportCurrency_(report.payload, display).code; return { month: month, gap: true }; }
    if (net === null || owed === null) return { month: month, gap: true };
    if (report.generated_at > reportAt) reportAt = report.generated_at;
    if (Array.isArray(report.payload.missing_rates) && report.payload.missing_rates.length > 0) reportRates = true;
    return { month: month, gap: false, net: net, owed: owed };
  });

  // ── Payees and people: the months the sheet holds ──────────────────────────
  // The reports keep a payee's and a person's total over all time, not month
  // by month, so these two lists cover the months of the span that are still
  // in the sheet, and say so.
  const listMonths = months.filter(inSheet);
  const listed = {};
  listMonths.forEach(function(month) { listed[month] = true; });
  const beneficiaries = readLookup_('beneficiaries');
  const selfKey = selfKey_(beneficiaries);
  const names = beneficiaryNames_(beneficiaries);
  const spentWith = {}, spentFor = {};
  let listTotal = 0, noPayee = 0;
  transactions.forEach(function(row) {
    const at = wallTimeText_(row.occurred_at);
    if (!has(listed, at.slice(0, 7))) return;
    const key = textOf_(row.subcategory_key);
    if (!has(categories, key) || textOf_(categories[key].kind_key) !== SPENDING_KIND) return;
    const account = has(accountOf, String(row.from_account_id)) ? accountOf[String(row.from_account_id)] : null;
    if (account === null) return;
    let amount;
    // Each row to the penny before it is added, as on Home and Payees.
    try { amount = roundMoney_(convert_(Number(row.from_amount) || 0, textOf_(account.currency_code), display, at.slice(0, 10))); }
    catch (error) { if (error.message !== 'no_rate') throw error; noRate[textOf_(account.currency_code)] = true; return; }
    listTotal += amount;
    const payee = textOf_(row.payee_id);
    if (payee === '') noPayee += amount; else spentWith[payee] = (has(spentWith, payee) ? spentWith[payee] : 0) + amount;
    const split = splitOf_(row, SPENDING_KIND, selfKey);
    beneficiaryAmounts_(amount, split).forEach(function(part, i) {
      const who = split[i].beneficiary_key;
      spentFor[who] = (has(spentFor, who) ? spentFor[who] : 0) + part;
    });
  });
  listTotal = roundMoney_(listTotal);

  // ── The page ───────────────────────────────────────────────────────────────
  const empty = firstInSheet === '' && known.every(function(flow) { return flow.source !== 'report'; });
  const range = insightRange_(months);
  const todayWords = shortDay_(today).split(' ').slice(0, 2).join(' ');
  const cards = empty ? [] : [
    insightEarning_(months, flows, known, cardKinds, whole),
    insightGroups_(months, flows, known, whole),
    insightChanges_(flows, current, whole),
    insightPeople_(listMonths, months, spentWith, spentFor, noPayee, listTotal, names, whole),
    insightWorth_(months, worths, flows, Object.keys(noRate).length > 0 || reportRates, today, whole),
    insightDebt_(months, worths, flows, whole),
  ];

  // What the reader should know before reading the cards.
  const missing = Object.keys(noRate);
  const flowGaps = flows.filter(function(flow) { return flow.gap; }).map(function(flow) { return monthOption_(flow.month).short_label; });
  const worthGaps = worths.filter(function(worth, i) { return worth.gap && !flows[i].gap; }).map(function(worth) { return monthOption_(worth.month).short_label; });
  const age = reportAge_(reportAt, today);
  const notes = [];
  if (!empty && flowGaps.length > 0) {
    notes.push({ tone: 'warn', text: 'No figures for ' + insightList_(flowGaps) + ': ' + (flowGaps.length === 1 ? 'it has' : 'they have') + ' left the sheet and '
      + (wrongCurrency !== '' ? 'the report for ' + (flowGaps.length === 1 ? 'it' : 'them') + ' is in ' + wrongCurrency + ', not ' + display : 'there is no report for ' + (flowGaps.length === 1 ? 'it' : 'them'))
      + '. ' + (flowGaps.length === 1 ? 'It is' : 'They are') + ' marked as a gap, not drawn as zero. Sync from your machine to bring ' + (flowGaps.length === 1 ? 'it' : 'them') + ' back.' });
  }
  if (!empty && worthGaps.length > 0) notes.push({ tone: 'warn', text: 'No net worth for ' + insightList_(worthGaps) + ' in the report. The next sync works it out.' });
  if (!empty && missing.length > 0) notes.push({ tone: 'warn', text: 'There is no exchange rate for ' + missing.join(', ') + ' on some of these dates, so those amounts are left out. Fetch today\u2019s rates in Settings.' });
  if (!empty && age.exists) {
    notes.push({ tone: age.old ? 'warn' : '', text: 'Months that have left the sheet come from the report generated ' + age.generated_text + '.' + (age.old ? ' ' + age.old_text : '') });
  }
  if (!empty && trimmed > 0 && months.length > 0) notes.push({ tone: '', text: 'Records start in ' + monthOption_(months[0]).label + ', so ' + countText_(months.length, 'month is', 'months are') + ' shown.' });

  return {
    title:            'Insights',
    sub:              empty ? '' : range + ', in ' + display + '. ' + monthOption_(current).label.split(' ')[0] + ' is up to today, ' + todayWords + '.',
    display_currency: display,
    today:            today,
    span:             span.value,
    span_label:       'Period',
    spans:            spans.map(function(entry) { return { value: entry.value, label: entry.label, selected: entry.value === span.value }; }),
    empty:            empty,
    empty_text:       'Nothing to show yet. Trends appear here once transactions are recorded.',
    empty_icon:       INSIGHT_EMPTY_ICON,
    add_label:        'Add transaction',
    notes:            notes,
    cards:            cards,
  };
}

// ── 1. Am I spending less than I earn? ────────────────────────────────────────

// Income, Spending and Left over for each month, as Home has them, and the
// savings rate: what was kept of the income, (income − spending) ÷ income.
// Left over is Home's: what remains after debt repayments and investing too.
function insightEarning_(months, flows, known, cardKinds, whole) {
  const series = [
    { key: 'income',   label: 'Income',    tone: 'teal' },
    { key: 'spending', label: 'Spending',  tone: 'ember' },
    { key: 'left',     label: 'Left over', tone: 'slate' },
  ];
  let income = 0, spending = 0, left = 0, cards = 0;
  known.forEach(function(flow) { income += flow.income; spending += flow.spending; left += flow.left; cards += flow.cards; });
  income = roundMoney_(income); spending = roundMoney_(spending); left = roundMoney_(left); cards = roundMoney_(cards);
  const rate = savingsRate_(income, spending);
  const over = known.length === months.length ? countText_(months.length, 'month', 'months') : 'the ' + countText_(known.length, 'month', 'months') + ' with figures';
  const kept = roundMoney_(income - spending);
  const words = subtypeWords_(cardKinds);
  return {
    key:   'earning',
    title: 'Am I spending less than I earn?',
    sub:   'Income, Spending and Left over as on Home. Left over is what remains after debt repayments and investing as well.',
    needs_text: '',
    lines: [
      { text: 'Over ' + over + ': income ' + whole(income) + ', spending ' + whole(spending) + ', left over ' + whole(left) + '.' },
      { text: rate === '' ? 'No income was recorded, so there is no savings rate.'
        : kept >= 0 ? 'You kept ' + rate + ' of your income: ' + whole(kept) + ' more came in than was spent.'
        : 'You spent ' + whole(-kept) + ' more than came in: a savings rate of ' + rate + '.' },
    ].concat(cards > 0 ? [{ text: whole(cards) + ' paid to ' + (words === '' ? 'card accounts' : words) + ' is not taken off Left over: what was bought on them is already in Spending.' }] : []),
    legend: series.map(function(entry) { return { key: entry.key, label: entry.label, tone: entry.tone, text: whole(entry.key === 'income' ? income : entry.key === 'spending' ? spending : left), share_text: '' }; }),
    charts: [insightChart_('', 'Income, spending and what was left over, month by month', series, flows.map(function(flow) {
      return flow.gap ? { month: flow.month, gap: true } : { month: flow.month, gap: false, values: [flow.income, flow.spending, flow.left], texts: [whole(flow.income), whole(flow.spending), whole(flow.left)] };
    }), 'No figures')],
    stack: null,
    lists: [],
    tables: [insightTable_('Income, spending, left over and savings rate by month', ['Month', 'Income', 'Spending', 'Left over', 'Savings rate'], flows.map(function(flow) {
      const label = monthOption_(flow.month).short_label;
      if (flow.gap) return { label: label, cells: [insightCell_('No figures', 'mut'), insightCell_(''), insightCell_(''), insightCell_('')] };
      const monthRate = savingsRate_(flow.income, flow.spending);
      return { label: label, cells: [insightCell_(whole(flow.income)), insightCell_(whole(flow.spending)), insightCell_(whole(flow.left), flow.left < 0 ? 'neg' : ''), insightCell_(monthRate === '' ? '\u2013' : monthRate)] };
    }).concat([{ label: 'Total', cells: [insightCell_(whole(income)), insightCell_(whole(spending)), insightCell_(whole(left), left < 0 ? 'neg' : ''), insightCell_(rate === '' ? '\u2013' : rate)] }]))],
  };
}

// ── 2. Where is the money going? ──────────────────────────────────────────────

// Spending by category group: one bar per month, as long as that month's
// spending against the largest month's, cut into the groups. The groups with
// the most spending over the span are named; the rest are one last group.
function insightGroups_(months, flows, known, whole) {
  const totals = {}, labels = {};
  let spending = 0;
  known.forEach(function(flow) {
    spending += flow.spending;
    Object.keys(flow.groups).forEach(function(key) {
      totals[key] = (Object.prototype.hasOwnProperty.call(totals, key) ? totals[key] : 0) + flow.groups[key].amount;
      // The sheet's name for a group wins over a report's older one.
      if (!Object.prototype.hasOwnProperty.call(labels, key) || flow.source === 'sheet') labels[key] = flow.groups[key].label;
    });
  });
  spending = roundMoney_(spending);
  const ranked = Object.keys(totals).map(function(key) { return { key: key, label: labels[key], amount: roundMoney_(totals[key]) }; })
    .filter(function(group) { return group.amount > 0; })
    .sort(function(a, b) { return b.amount - a.amount || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0); });
  const tones = insightGroupTones_();
  const shown = ranked.slice(0, INSIGHT_GROUPS_SHOWN).map(function(group, i) { return { key: group.key, label: group.label, amount: group.amount, tone: tones[i % tones.length] }; });
  let named = 0;
  shown.forEach(function(group) { named += group.amount; });
  // What is in no named group, a category that could not be read included.
  const other = roundMoney_(spending - named);
  const groups = shown.concat(other > 0 ? [{ key: INSIGHT_OTHER_KEY, label: 'Everything else', amount: other, tone: 'muted' }] : []);
  const amountIn = function(flow, group) {
    if (group.key !== INSIGHT_OTHER_KEY) return Object.prototype.hasOwnProperty.call(flow.groups, group.key) ? flow.groups[group.key].amount : 0;
    let rest = flow.spending;
    shown.forEach(function(one) { rest -= Object.prototype.hasOwnProperty.call(flow.groups, one.key) ? flow.groups[one.key].amount : 0; });
    return roundMoney_(rest);
  };
  let largest = 0;
  known.forEach(function(flow) { largest = Math.max(largest, flow.spending); });
  const none = spending <= 0;
  return {
    key:   'groups',
    title: 'Where is the money going?',
    sub:   none ? '' : 'Spending by category. Each bar is one month, as long as its spending against the largest month.',
    needs_text: none ? 'No spending has been recorded in these months.' : '',
    lines: none ? [] : [{ text: whole(spending) + ' spent' + (ranked.length === 0 ? '.' : ', most of it on ' + ranked[0].label + ' (' + insightShare_(ranked[0].amount, spending) + ').') }],
    legend: none ? [] : groups.map(function(group) { return { key: group.key, label: group.label, tone: group.tone, text: whole(group.amount), share_text: insightShare_(group.amount, spending) }; }),
    charts: [],
    stack: none ? null : {
      label: 'Spending by category, month by month',
      rows: flows.map(function(flow) {
        const option = monthOption_(flow.month);
        if (flow.gap) return { month: flow.month, label: option.short_label, gap: true, gap_text: 'No figures', text: option.label + ': No figures', total_text: '', percent: '0.00', segments: [] };
        const parts = groups.map(function(group) { return { group: group, amount: amountIn(flow, group) }; }).filter(function(part) { return part.amount > 0; });
        return {
          month: flow.month, label: option.short_label, gap: false, gap_text: '',
          text: option.label + ': ' + whole(flow.spending) + (parts.length === 0 ? '' : ' (' + parts.map(function(part) { return part.group.label + ' ' + whole(part.amount); }).join(', ') + ')'),
          total_text: whole(flow.spending),
          percent: (largest > 0 ? Math.max(0, flow.spending) / largest * 100 : 0).toFixed(2),
          segments: parts.map(function(part) {
            return { key: part.group.key, label: part.group.label, tone: part.group.tone, text: whole(part.amount), percent: (flow.spending > 0 ? part.amount / flow.spending * 100 : 0).toFixed(2) };
          }),
        };
      }),
    },
    lists: [],
    tables: none ? [] : [insightTable_('Spending by category and month', ['Month'].concat(groups.map(function(group) { return group.label; })).concat(['Total']), flows.map(function(flow) {
      const label = monthOption_(flow.month).short_label;
      if (flow.gap) return { label: label, cells: [insightCell_('No figures', 'mut')].concat(groups.map(function() { return insightCell_(''); })) };
      return { label: label, cells: groups.map(function(group) { return insightCell_(whole(amountIn(flow, group))); }).concat([insightCell_(whole(flow.spending))]) };
    }).concat([{ label: 'Total', cells: groups.map(function(group) { return insightCell_(whole(group.amount)); }).concat([insightCell_(whole(spending))]) }]))],
  };
}

// ── 3. What changed this month? ───────────────────────────────────────────────

// This month so far against the average of the earlier months of the span
// that have figures, per category group: the biggest increases and decreases,
// each as a sentence. A difference of less than one unit of the currency says
// nothing and is left out.
function insightChanges_(flows, current, whole) {
  const latest = flows[flows.length - 1];
  const earlier = flows.slice(0, -1).filter(function(flow) { return !flow.gap; });
  const card = { key: 'changes', title: 'What changed this month?', sub: '', needs_text: '', lines: [], legend: [], charts: [], stack: null, lists: [], tables: [] };
  const name = monthOption_(current).label.split(' ')[0];
  if (latest.gap || earlier.length < INSIGHT_MIN_EARLIER) {
    card.needs_text = 'Not enough history yet: this compares ' + name + ' with the average of at least ' + INSIGHT_MIN_EARLIER + ' earlier months, and there '
      + (earlier.length === 1 ? 'is 1' : 'are ' + (earlier.length === 0 ? 'none' : earlier.length)) + ' so far.';
    return card;
  }
  const keys = {}, labels = {};
  [latest].concat(earlier).forEach(function(flow) {
    Object.keys(flow.groups).forEach(function(key) { keys[key] = true; if (!Object.prototype.hasOwnProperty.call(labels, key)) labels[key] = flow.groups[key].label; });
  });
  const amountIn = function(flow, key) { return Object.prototype.hasOwnProperty.call(flow.groups, key) ? flow.groups[key].amount : 0; };
  const changes = Object.keys(keys).map(function(key) {
    let sum = 0;
    earlier.forEach(function(flow) { sum += amountIn(flow, key); });
    const usual = roundMoney_(sum / earlier.length), now = amountIn(latest, key);
    // The difference is said in whole units, between the two figures as they
    // are shown, so the sentence adds up when it is read.
    return { key: key, label: labels[key], now: now, usual: usual, change: roundMoney_(now - usual), shown: Math.abs(Number(now.toFixed(0)) - Number(usual.toFixed(0))) };
  }).filter(function(change) { return Math.abs(change.change) >= 1 && change.shown > 0; });
  const byLabel = function(a, b) { return a.label < b.label ? -1 : a.label > b.label ? 1 : 0; };
  const up = changes.filter(function(change) { return change.change > 0; }).sort(function(a, b) { return b.change - a.change || byLabel(a, b); }).slice(0, INSIGHT_CHANGES_SHOWN);
  const down = changes.filter(function(change) { return change.change < 0; }).sort(function(a, b) { return a.change - b.change || byLabel(a, b); }).slice(0, INSIGHT_CHANGES_SHOWN);
  const row = function(change) {
    const more = change.change > 0;
    return {
      key: change.key, label: change.label, icon: more ? 'chart' : 'down', tone: '',
      text: change.usual < 1 ? change.label + ' ' + whole(change.now) + ', where you usually spend nothing'
        : change.now < 1 ? 'Nothing on ' + change.label + ' so far, against your usual ' + whole(change.usual)
        : change.label + ' ' + whole(change.now) + ', ' + whole(change.shown) + (more ? ' more' : ' less') + ' than your usual ' + whole(change.usual),
      amount_text: (more ? '+' : '\u2212') + whole(change.shown), share_text: '', percent: '',
    };
  };
  card.sub = name + ' so far, against the average of ' + insightRange_(earlier.map(function(flow) { return flow.month; }))
    + (earlier.length === flows.length - 1 ? '' : ' (the ' + earlier.length + ' months with figures)') + '. The month is not over, so a category can still catch up.';
  card.lists = [
    { key: 'up', title: 'More than usual', note: '', empty_text: 'Nothing is running above its usual level.', rows: up.map(row) },
    { key: 'down', title: 'Less than usual', note: '', empty_text: 'Nothing is running below its usual level.', rows: down.map(row) },
  ];
  return card;
}

// ── 4. Who gets the money? ────────────────────────────────────────────────────

// The payees most was spent with, and what was spent for each person, over
// the months of the span the sheet holds. A payee's share is of all spending
// in those months; spending with no payee is its own row, so the rows add up.
function insightPeople_(listMonths, months, spentWith, spentFor, noPayee, total, names, whole) {
  const has = function(object, key) { return Object.prototype.hasOwnProperty.call(object, key); };
  const payeeName = {};
  readPayees_().forEach(function(row) { payeeName[String(row.id)] = textOf_(row.name); });
  const bar = function(amount, largest) { return (largest > 0 ? Math.max(0, amount) / largest * 100 : 0).toFixed(2); };
  const ranked = Object.keys(spentWith).map(function(id) { return { key: id, label: has(payeeName, id) ? payeeName[id] : 'A payee that was removed', amount: roundMoney_(spentWith[id]) }; })
    .filter(function(entry) { return entry.amount > 0; })
    .sort(function(a, b) { return b.amount - a.amount || a.label.toLowerCase().localeCompare(b.label.toLowerCase()); });
  const top = ranked.slice(0, INSIGHT_PAYEES_SHOWN);
  let rest = 0;
  ranked.slice(INSIGHT_PAYEES_SHOWN).forEach(function(entry) { rest += entry.amount; });
  rest = roundMoney_(rest);
  const without = roundMoney_(noPayee);
  const payees = top.map(function(entry) { return { key: entry.key, label: entry.label, icon: 'store', amount: entry.amount }; })
    .concat(rest > 0 ? [{ key: '_rest', label: countText_(ranked.length - top.length, 'other payee', 'other payees'), icon: 'store', amount: rest }] : [])
    .concat(without > 0 ? [{ key: '_none', label: 'No payee recorded', icon: 'dot', amount: without }] : []);
  const people = Object.keys(spentFor).map(function(key) { return { key: key, label: has(names, key) ? names[key] : key, icon: BUDGET_BENEFICIARY_ICON, amount: roundMoney_(spentFor[key]) }; })
    .filter(function(entry) { return entry.amount > 0; })
    .sort(function(a, b) { return b.amount - a.amount || a.label.toLowerCase().localeCompare(b.label.toLowerCase()); });
  const rows = function(entries) {
    let largest = 0;
    entries.forEach(function(entry) { largest = Math.max(largest, entry.amount); });
    return entries.map(function(entry) {
      return { key: entry.key, label: entry.label, icon: entry.icon, tone: '', text: entry.label, amount_text: whole(entry.amount), share_text: insightShare_(entry.amount, total), percent: bar(entry.amount, largest) };
    });
  };
  const partial = listMonths.length < months.length;
  const none = !(total > 0);
  return {
    key:   'people',
    title: 'Who gets the money?',
    sub:   none ? '' : whole(total) + ' spent in ' + insightRange_(listMonths) + '.'
      + (partial ? ' Payees and people are kept month by month only while a month is in the sheet, so earlier months are not in these two lists.' : ''),
    needs_text: none ? 'No spending has been recorded in ' + (listMonths.length === 0 ? 'these months' : insightRange_(listMonths)) + '.' : '',
    lines: [],
    legend: [],
    charts: [],
    stack: null,
    lists: none ? [] : [
      { key: 'payees', title: 'Top payees', note: '', empty_text: 'No spending names a payee.', rows: rows(payees) },
      { key: 'people', title: 'Who it was for', note: '', empty_text: 'No spending says who it was for.', rows: rows(people) },
    ],
    tables: [],
  };
}

// ── 5. Is my net worth growing? ───────────────────────────────────────────────

// Net worth at each month end (today, for this month), and how it changed
// from the first month that has a figure to the last. The change is split in
// two when every month in between has its income and spending and no rate is
// missing: the part from saving is income − spending over the months after
// the first, and the rest is everything else (what investments are worth,
// exchange rates, adjustments, opening balances of accounts added, and the
// part of a shared account that is not yours). Without those figures the
// split is left out and the card says why.
function insightWorth_(months, worths, flows, ratesMissing, today, whole) {
  const series = [{ key: 'net', label: 'Net worth', tone: 'teal' }];
  const known = worths.filter(function(worth) { return !worth.gap; });
  const todayWords = shortDay_(today).split(' ').slice(0, 2).join(' ');
  const when = function(worth) { return worth.month === today.slice(0, 7) ? 'today, ' + todayWords : 'the end of ' + monthOption_(worth.month).short_label; };
  const lines = [];
  if (known.length >= 2) {
    const first = known[0], last = known[known.length - 1];
    const change = roundMoney_(last.net - first.net);
    lines.push({ text: change === 0 ? 'Net worth is the same as at ' + when(first) + ': ' + whole(last.net) + '.'
      : 'Net worth ' + (change > 0 ? 'rose' : 'fell') + ' by ' + whole(Math.abs(change)) + ' between ' + when(first) + ' and ' + when(last) + ', to ' + whole(last.net) + '.' });
    const from = months.indexOf(first.month), to = months.indexOf(last.month);
    const between = flows.slice(from + 1, to + 1);
    if (between.some(function(flow) { return flow.gap; })) lines.push({ text: 'How much of that came from saving is left out: a month in between has no income and spending figures.' });
    else if (ratesMissing) lines.push({ text: 'How much of that came from saving is left out: an exchange rate is missing, so the figures would not add up.' });
    else {
      let saved = 0;
      between.forEach(function(flow) { saved += flow.income - flow.spending; });
      saved = roundMoney_(saved);
      const rest = roundMoney_(change - saved);
      const signed = function(amount) { return (amount < 0 ? '\u2212' : '+') + whole(Math.abs(amount)); };
      lines.push({ text: signed(saved) + ' from saving (income minus spending since ' + when(first).replace(/^the end of /, '') + '), and ' + signed(rest)
        + ' from everything else: what investments are worth, exchange rates, adjustments, accounts added, and the part of a shared account that is not yours.' });
    }
  }
  return {
    key:   'worth',
    title: 'Is my net worth growing?',
    sub:   'What you owned minus what you owed at each month end, at that day\u2019s exchange rate.',
    needs_text: known.length === 0 ? 'There is no net worth figure for these months yet.' : known.length === 1 ? 'The change in net worth needs two months. This is the first.' : '',
    lines: lines,
    legend: [],
    charts: known.length === 0 ? [] : [insightChart_('', 'Net worth at each month end', series, worths.map(function(worth) {
      return worth.gap ? { month: worth.month, gap: true } : { month: worth.month, gap: false, values: [worth.net], texts: [whole(worth.net)] };
    }), 'No figure')],
    stack: null,
    lists: [],
    tables: known.length === 0 ? [] : [insightTable_('Net worth by month', ['Month', 'Net worth', 'Change'], worths.map(function(worth, i) {
      const label = monthOption_(worth.month).short_label;
      if (worth.gap) return { label: label, cells: [insightCell_('No figure', 'mut'), insightCell_('')] };
      const before = i > 0 && !worths[i - 1].gap ? worths[i - 1] : null;
      const change = before === null ? null : roundMoney_(worth.net - before.net);
      return { label: label, cells: [insightCell_(whole(worth.net), worth.net < 0 ? 'neg' : ''),
        insightCell_(change === null ? '\u2013' : change === 0 ? 'No change' : (change > 0 ? '+' : '\u2212') + whole(Math.abs(change)))] };
    }))],
  };
}

// ── 6. Debt ───────────────────────────────────────────────────────────────────

// What was owed at each month end (Debts' Total owed, for today), and the
// cost of debt in each month: spending in the cost-of-debt category, interest
// and fees, as Debts adds it up.
function insightDebt_(months, worths, flows, whole) {
  const costOf = function(flow) { return Object.prototype.hasOwnProperty.call(flow.groups, DEBT_COST_CATEGORY) ? flow.groups[DEBT_COST_CATEGORY].amount : 0; };
  const owedKnown = worths.filter(function(worth) { return !worth.gap; });
  const costKnown = flows.filter(function(flow) { return !flow.gap; });
  let cost = 0, anyOwed = false;
  costKnown.forEach(function(flow) { cost += costOf(flow); });
  cost = roundMoney_(cost);
  owedKnown.forEach(function(worth) { if (worth.owed !== 0) anyOwed = true; });
  const card = { key: 'debt', title: 'Debt', sub: '', needs_text: '', lines: [], legend: [], charts: [], stack: null, lists: [], tables: [] };
  if (!anyOwed && cost === 0) { card.needs_text = 'No debt in these months: nothing was owed, and no interest or fees were recorded.'; return card; }
  card.sub = 'What you owed at each month end, and what the debt cost you in interest and fees each month.';
  if (owedKnown.length > 0) {
    const first = owedKnown[0], last = owedKnown[owedKnown.length - 1];
    const change = roundMoney_(last.owed - first.owed);
    card.lines.push({ text: 'You owe ' + whole(last.owed) + (owedKnown.length < 2 ? '.' : change === 0 ? ', the same as at the end of ' + monthOption_(first.month).short_label + '.'
      : ', ' + whole(Math.abs(change)) + (change < 0 ? ' less' : ' more') + ' than at the end of ' + monthOption_(first.month).short_label + '.') });
    card.charts.push(insightChart_('Total owed', 'What was owed at each month end', [{ key: 'owed', label: 'Owed', tone: 'slate' }], worths.map(function(worth) {
      return worth.gap ? { month: worth.month, gap: true } : { month: worth.month, gap: false, values: [worth.owed], texts: [whole(worth.owed)] };
    }), 'No figure'));
  }
  if (costKnown.length > 0) {
    card.lines.push({ text: cost === 0 ? 'No interest or fees were recorded in these months.'
      : 'Interest and fees came to ' + whole(cost) + ' over ' + (costKnown.length === flows.length ? '' : 'the ') + countText_(costKnown.length, 'month', 'months') + (costKnown.length === flows.length ? '' : ' with figures') + '.' });
    card.charts.push(insightChart_('Cost of debt', 'Interest and fees in each month', [{ key: 'cost', label: 'Interest and fees', tone: 'amber' }], flows.map(function(flow) {
      return flow.gap ? { month: flow.month, gap: true } : { month: flow.month, gap: false, values: [costOf(flow)], texts: [whole(costOf(flow))] };
    }), 'No figures'));
  }
  card.tables = [insightTable_('What was owed and what the debt cost, by month', ['Month', 'Owed', 'Interest and fees'], months.map(function(month, i) {
    return { label: monthOption_(month).short_label, cells: [
      worths[i].gap ? insightCell_('No figure', 'mut') : insightCell_(whole(worths[i].owed)),
      flows[i].gap ? insightCell_('No figures', 'mut') : insightCell_(whole(costOf(flows[i]))),
    ] };
  }))];
  return card;
}
