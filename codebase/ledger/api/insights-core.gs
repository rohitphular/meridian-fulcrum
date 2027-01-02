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
//
// A period of days (the last 7 or 30 days, last week, last month) is cut into
// days or weeks in place of months, and is always worked out from the sheet:
// insights-days.gs.
//
// This file holds the months, the drawing helpers and view_insights; the six
// cards it puts together are in insights-cards.gs.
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

// The spans offered, shortest first. A span of months: `months` 0 means since
// January of this year. A span of days (`by` says how it is cut up, `days`
// how many end today; insightDays_ has the two calendar ones).
function insightSpans_() {
  return [
    { value: '7d',         label: 'Last 7 days',    months: 0,  days: 7,  by: 'day' },
    { value: 'last_week',  label: 'Last week',      months: 0,  days: 7,  by: 'day' },
    { value: '30d',        label: 'Last 30 days',   months: 0,  days: 30, by: 'week' },
    { value: 'last_month', label: 'Last month',     months: 0,  days: 31, by: 'week' },
    { value: '6m',         label: 'Last 6 months',  months: 6,  days: 0,  by: 'month' },
    { value: '12m',        label: 'Last 12 months', months: 12, days: 0,  by: 'month' },
    { value: 'year',       label: 'This year',      months: 0,  days: 0,  by: 'month' },
  ];
}

// The calendar years with records (0.87), newest first, this one always among
// them. `start` is the first month with a record, '' when that is not known.
function insightYears_(start, current) {
  const now = Number(current.slice(0, 4)), years = [];
  for (let year = now; year >= (start === '' ? now : Number(start.slice(0, 4))); year--) {
    years.push({ value: 'y' + year, label: year + (year === now ? ' so far' : ''), months: 0, days: 0, by: 'month', year: String(year), current: year === now });
  }
  return years;
}

// The year a review opens on: this one, and in January the one just ended.
function insightYearFirst_(years, current) {
  return (current.slice(5, 7) === '01' && years.length > 1 ? years[1] : years[0]).value;
}

// The tones a spending group is drawn in, in order; each is a design token.
function insightGroupTones_() {
  return ['ember', 'slate', 'amber', 'teal', 'ink'];
}

// The months of a span, oldest first, ending with `current`.
function insightMonths_(span, current) {
  if (span.year !== undefined) return MONTH_NAMES.map(function(name, i) { return span.year + '-' + twoDigits_(i + 1); }).filter(function(month) { return month <= current; });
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

// 'Jul 2026 to Dec 2026'; one month is just its name. Days and weeks are
// named by their first and last day: '17 Dec to 23 Dec 2026'.
function insightRange_(months) {
  if (months.length === 0) return '';
  if (months[0].length !== 7) return insightDayRange_(insightPeriod_(months[0]).from, insightPeriod_(months[months.length - 1]).to);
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
// percent. '' when there was no income to be a share of, and when spending
// was more than twice the income (savingsRateMeans_): a rate below −100% says
// nothing about saving, only that hardly any income fell in the period.
function savingsRate_(income, spending) {
  if (!savingsRateMeans_(income, spending)) return '';
  const percent = Math.round((income - spending) / income * 100);
  return (percent < 0 ? '\u2212' : '') + Math.abs(percent) + '%';
}

// The finding when more came in than was spent and yet Left over is below
// zero (0.52): debt repayments and investing took more than what was kept.
// "You kept 9% of your income" beside Left over −£339 would read as a
// contradiction, so the one sentence says both: the share of income that
// spending took (100% less the savings rate shown beside it) and how far
// short the period ended. Answers the two as text, { took, short }, for the
// card's line and the view's headline; null when that is not the case.
function shortAfterKeeping_(income, spending, left, whole) {
  if (!(income > 0) || spending > income || !(left < 0)) return null;
  return { took: (100 - Math.round((income - spending) / income * 100)) + '%', short: whole(-left) };
}

// Whether a savings rate means anything for these two figures: there was
// income, and spending was at most twice it.
function savingsRateMeans_(income, spending) {
  return income > 0 && spending <= 2 * income;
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
      const option = insightPeriod_(column.month);
      const name = option.tick;
      // The year is written under the first column and under every January;
      // under a day its date, under a week its last day.
      const year = option.unit !== 'month' ? option.tick_sub : i === 0 || column.month.slice(5, 7) === '01' ? column.month.slice(0, 4) : '';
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
  return insightCardsPage_(insightFacts_(spanValue, display, today));
}

// Everything the cards (and, since 0.45, the single views of insight-view.gs)
// are put together from: the pieces of the period, their income, spending and
// net worth, and what the reader should be told first. `yearly` (0.87): only
// calendar years are offered.
function insightFacts_(spanValue, display, today, yearly) {
  const has = function(object, key) { return Object.prototype.hasOwnProperty.call(object, key); };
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
  const years = insightYears_(start, current);
  const spans = yearly === true ? years : insightSpans_().concat(years.filter(function(entry) { return !entry.current; }));
  const usual = yearly === true ? insightYearFirst_(years, current) : INSIGHT_DEFAULT_SPAN;
  const span = spans.filter(function(entry) { return entry.value === spanValue; })[0] || spans.filter(function(entry) { return entry.value === usual; })[0];
  // A period of days is cut into days or weeks, all of them drawn.
  const short = span.days > 0;
  const unit = insightUnit_(span.by);
  const spanMonths = short ? insightPieces_(span, today) : insightMonths_(span, current);
  const months = short ? spanMonths : spanMonths.filter(function(month) { return start === '' || month >= start || month === current; });
  const trimmed = spanMonths.length - months.length;
  const keyOf = short ? insightKeyOf_(months) : function(at) { return at.slice(0, 7); };

  // ── Income, spending and the rest, per month ───────────────────────────────
  const noRate = {};
  const wanted = {};
  months.filter(inSheet).forEach(function(month) { wanted[month] = true; });
  const sums = monthSums_(wanted, display, categories, accountOf, cardLike, noRate, keyOf);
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
      return { month: month, gap: false, source: 'sheet', count: sum.count, income: sum.income, spending: sum.spending, left: sum.left, cards: sum.cards, groups: groups,
        essential: sum.essential, discretionary: sum.discretionary, repaid: sum.repaid, invested: sum.invested };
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
    return { month: month, gap: false, source: 'report', count: Number(payload.count) || 0, income: income, spending: spending, left: left, cards: cards === null ? 0 : cards, groups: groups,
      essential: reportAmount_(payload.essential), discretionary: null, repaid: reportAmount_(payload.debt_repaid), invested: reportAmount_(payload.invested) };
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
  // `start` counts the accounts tracked from that day as they were the evening
  // before, with that day's rate: what the records begin with (1.16).
  const worthOn = function(day, start) {
    const isToday = day === today && start === undefined;
    let net = 0, owed = 0;
    const types = {}, parts = [];
    accounts.forEach(function(row) {
      const type = accountTypeKey_(row);
      if (type === '') return;
      if (isToday) { if (!isActive_(row)) return; }
      else {
        const tracked = dayText_(row.tracking_from), closed = dayText_(row.closed_on);
        if (tracked !== '' && tracked > (start === undefined ? day : start)) return;
        if (closed !== '' ? closed <= day : !isActive_(row)) return;
      }
      const currency = textOf_(row.currency_code), share = ownershipOf_(row);
      try {
        const value = isToday ? valueOf_(row, today) : valueAt(row, day);
        const worth = roundMoney_(convert_(value * share / 100, currency, display, start === undefined ? day : start));
        net += worth;
        types[type] = roundMoney_((has(types, type) ? types[type] : 0) + worth);
        parts.push({ id: String(row.id), name: textOf_(row.name), type: type, amount: worth });
        if (type === LIABILITY_TYPE) owed += roundMoney_(convert_(roundMoney_(-value * share / 100), currency, display, start === undefined ? day : start));
      } catch (error) { if (error.message !== 'no_rate') throw error; noRate[currency] = true; }
    });
    return { net: roundMoney_(net), owed: roundMoney_(owed), types: types, accounts: parts };
  };
  // The first day any account is counted from. Nothing was worth nothing before it: there is no figure (1.16).
  const firstTracked = accounts.map(function(row) { return dayText_(row.tracking_from); }).sort()[0] || '';
  const worthAt = function(month) {
    if (inSheet(month)) {
      const day = short ? insightPeriod_(month).to : month === current ? today : monthEnd_(month);
      if (day < firstTracked) return { month: month, gap: true, early: true };
      const worth = worthOn(day);
      return { month: month, gap: false, net: worth.net, owed: worth.owed, types: worth.types, accounts: worth.accounts };
    }
    const report = has(worthReport, month) ? worthReport[month] : null;
    const net = report === null ? null : reportAmount_(report.payload.net_worth), owed = report === null ? null : reportAmount_(report.payload.owed);
    if (report !== null && reportCurrency_(report.payload, display).mismatch) { wrongCurrency = reportCurrency_(report.payload, display).code; return { month: month, gap: true }; }
    if (net === null || owed === null) return { month: month, gap: true };
    if (report.generated_at > reportAt) reportAt = report.generated_at;
    if (Array.isArray(report.payload.missing_rates) && report.payload.missing_rates.length > 0) reportRates = true;
    return { month: month, gap: false, net: net, owed: owed, types: null, accounts: null };
  };
  const worths = months.map(worthAt);
  // A year is measured from the end of the December before it, when there are records of that (0.87).
  const december = yearly === true ? previousMonth_(months[0]) : '';
  const eveOfYear = december === '' || start === '' || december < start ? null : worthAt(december);
  // Over a period of days the change is measured from the evening before it
  // began, so the first day's own income and spending are part of it.
  const eve = short ? insightDayPlus_(insightPeriod_(months[0]).from, -1) : '';
  // When the records begin inside the period, from what they begin with.
  const opening = !short || !inSheet(months[0]) ? null : eve >= firstTracked ? Object.assign({ day: eve, starts: false }, worthOn(eve))
    : firstTracked <= today ? Object.assign({ day: firstTracked, starts: true }, worthOn(insightDayPlus_(firstTracked, -1), firstTracked)) : null;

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
    if (!has(listed, keyOf(at))) return;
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

  const empty = firstInSheet === '' && known.every(function(flow) { return flow.source !== 'report'; });
  // What the reader should know before reading the figures.
  const missing = Object.keys(noRate);
  const flowGaps = flows.filter(function(flow) { return flow.gap; }).map(function(flow) { return insightPeriod_(flow.month).short_label; });
  const worthGaps = worths.filter(function(worth, i) { return worth.gap && worth.early !== true && !flows[i].gap; }).map(function(worth) { return insightPeriod_(worth.month).short_label; });
  const age = reportAge_(reportAt, today);
  const notes = [];
  if (!empty && flowGaps.length > 0) {
    notes.push({ tone: 'warn', text: 'No figures for ' + insightList_(flowGaps) + ': ' + (flowGaps.length === 1 ? 'it has' : 'they have') + ' left the sheet and '
      + (wrongCurrency !== '' ? 'the report for ' + (flowGaps.length === 1 ? 'it' : 'them') + ' is in ' + wrongCurrency + ', not ' + display : 'there is no report for ' + (flowGaps.length === 1 ? 'it' : 'them'))
      + '. ' + (flowGaps.length === 1 ? 'It is' : 'They are') + ' marked as a gap, not drawn as zero. Sync from your machine to bring ' + (flowGaps.length === 1 ? 'it' : 'them') + ' back.' });
  }
  if (!empty && worthGaps.length > 0) notes.push({ tone: 'warn', text: 'No net worth for ' + insightList_(worthGaps) + ' in the report. The next sync works it out.' });
  if (!empty && missing.length > 0) notes.push({ tone: 'warn', text: 'There is no exchange rate for ' + missing.join(', ') + ' on some of these dates, so those amounts are left out. Fetch today\u2019s rates in Settings.', link: ratesLink_() });
  if (!empty && age.exists) {
    notes.push({ tone: age.old ? 'warn' : '', text: 'Months that have left the sheet come from the report generated ' + age.generated_text + '.' + (age.old ? ' ' + age.old_text : '') });
  }
  if (!empty && trimmed > 0 && months.length > 0) notes.push({ tone: '', text: 'Records start in ' + monthOption_(months[0]).label + ', so ' + countText_(months.length, 'month is', 'months are') + ' shown.' });


  return {
    spans: spans, span: span, short: short, unit: unit, months: months, flows: flows, known: known, worths: worths, opening: opening, eveOfYear: eveOfYear,
    listMonths: listMonths, spentWith: spentWith, spentFor: spentFor, noPayee: noPayee, listTotal: listTotal, names: names, cardKinds: cardKinds,
    ratesMissing: Object.keys(noRate).length > 0 || reportRates, empty: empty, notes: notes, display: display, today: today, current: current,
    whole: whole, money: money, categories: categories, accountOf: accountOf, inSheet: inSheet, keyOf: keyOf, firstInSheet: firstInSheet,
    selfKey: selfKey, worthOn: worthOn, cardLike: cardLike, monthly: monthly, transactions: transactions,
  };
}

// The line under the page title: the period, the currency and how far today has got.
function insightSub_(f) {
  if (f.empty) return '';
  const range = insightRange_(f.months), unit = f.unit;
  const todayWords = shortDay_(f.today).split(' ').slice(0, 2).join(' ');
  return f.short ? range + ', in ' + f.display + ', ' + unit.by + (unit.key === 'week' ? ' (Monday to Sunday)' : '') + '.' + (insightPeriod_(f.months[f.months.length - 1]).to === f.today ? ' Today, ' + todayWords + ', is not over.' : '')
    : range + ', in ' + f.display + '.' + (f.months[f.months.length - 1] !== f.current ? '' : ' ' + monthOption_(f.current).label.split(' ')[0] + ' is up to today, ' + todayWords + '.');
}

// The page of six cards (view_insights), from the facts.
function insightCardsPage_(f) {
  const spans = f.spans, span = f.span, short = f.short, unit = f.unit, months = f.months, flows = f.flows, known = f.known, empty = f.empty;
  const display = f.display, today = f.today, current = f.current, whole = f.whole, notes = f.notes;
  const cards = empty ? [] : [
    insightEarning_(months, flows, known, f.cardKinds, whole, unit),
    insightGroups_(months, flows, known, whole, unit),
    short ? insightChangesShort_(spans) : insightChanges_(flows, current, whole),
    insightPeople_(f.listMonths, months, f.spentWith, f.spentFor, f.noPayee, f.listTotal, f.names, whole, unit),
    insightWorth_(months, f.worths, flows, f.ratesMissing, today, whole, unit, f.opening),
    insightDebt_(months, f.worths, flows, whole, unit, f.opening),
  ];
  return {
    title:            'Insights',
    sub:              insightSub_(f),
    display_currency: display,
    today:            today,
    span:             span.value,
    span_label:       'Period',
    spans:            spans.map(function(entry) { return { value: entry.value, label: entry.label, selected: entry.value === span.value }; }),
    empty:            empty,
    empty_text:       'Nothing to show yet. Trends appear here once transactions are recorded.',
    empty_icon:       INSIGHT_EMPTY_ICON,
    add_label:        NEW_TRANSACTION_TITLE,
    notes:            notes,
    cards:            cards,
  };
}
