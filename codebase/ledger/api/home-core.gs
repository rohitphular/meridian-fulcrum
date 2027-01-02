// =============================================================================
// LEDGER — Home: where one month's income went, and whether the month is short
// or in surplus. Every figure, label, share and bar width is worked out here;
// the screen only draws.
// =============================================================================

// The transfers Home counts. Every other transfer (move-money, refinance,
// investment-move) and every adjustment appears nowhere on the screen.
const HOME_DEBT_REPAYMENT = 'debt-repayment';
const HOME_INVEST         = 'invest';
const HOME_WITHDRAW       = 'investment-withdrawal';
const HOME_BORROWING      = 'borrowing';

const HOME_ESSENTIAL     = 'essential';
const HOME_DISCRETIONARY = 'discretionary';

// ── view_home ─────────────────────────────────────────────────────────────────

// Cached until the next change, per month and display currency. Net worth is
// as of today, so today is part of the key: the first request of a new day
// works it out again.
function viewHome_(params) {
  const display = settingValue_('display_currency');
  const month = isMonth_(params.month) ? textOf_(params.month) : currentMonth_();
  const today = todayText_();
  // Not cached: every figure depends on the transactions, the rates and
  // today, and a cell changed by hand in the sheet moves none of the things a
  // cache could be keyed by.
  return { ok: true, data: buildHomeView_(month, display, today) };
}

// A share of a whole as text with two places, '0.00' when there is no whole.
function homePercent_(part, whole) {
  return whole > 0 ? (part / whole * 100).toFixed(2) : '0.00';
}

// A part's share of Home's bar for its legend: '62%', '<1%', '0%' for nothing,
// or '' for a part below zero (Left over in a short month), which keeps its
// amount in the legend. `percent` is homePercent_'s text.
function homeBarShare_(amount, percent) {
  if (!(amount > 0)) return amount < 0 ? '' : '0%';
  const whole = Math.round(Number(percent));
  return (whole < 1 ? '<1' : String(whole)) + '%';
}

// '15% of income', to the whole percent; a share that rounds to nothing reads
// '<1% of income'. Empty when there is no income to be a share of.
function homeShare_(amount, income) {
  if (!(income > 0)) return '';
  const percent = Math.round(amount / income * 100);
  return (percent < 1 ? '<1' : String(percent)) + '% of income';
}

// The months that have left the sheet, newest first, as the monthly-summary
// report has them: { rows, card }. `rows` is empty, and the card has only its
// title, until a sync has moved a month out and written its report. Each figure is shown in
// the currency the report was made in; nothing is added up or converted here.
function earlierMonths_(display, today) {
  const cutoff = currentCutoff_();
  const byKey = readReports_().byKey;
  const found = Object.prototype.hasOwnProperty.call(byKey, REPORT_MONTHLY) ? byKey[REPORT_MONTHLY] : {};
  const first = cutoff.slice(0, 7);
  const months = cutoff === '' ? [] : Object.keys(found).filter(function(period) { return isMonth_(period) && period < first; }).sort().reverse();
  const card = { title: 'Earlier months', sub: '', columns: ['Month', 'Income', 'Spending', 'Debt repaid', 'Invested', 'Left over'], generated_at: '', old: false, old_text: '', currency_mismatch: false, note: '' };
  if (months.length === 0) return { rows: [], card: card };

  const money = moneyFormatter_();
  const rows = months.map(function(month) {
    const payload = found[month].payload;
    const code = reportCurrency_(payload, display).code;
    const cell = function(key, value, tone) {
      const amount = reportAmount_(value);
      return { key: key, amount: amount === null ? '' : amountText_(amount), text: amount === null ? '\u2013' : money(amount, code, 0), tone: amount === null ? '' : tone(amount) };
    };
    const plain = function() { return ''; };
    return {
      month: month,
      label: monthOption_(month).label,
      currency_code: code,
      cells: [
        cell('income', payload.income, function(amount) { return amount > 0 ? 'pos' : ''; }),
        cell('spending', payload.spending, plain),
        cell('debt', payload.debt_repaid, plain),
        cell('invest', payload.invested, plain),
        // Red only when the month was short.
        cell('left', payload.left_over, function(amount) { return amount < 0 ? 'neg' : amount > 0 ? 'pos' : ''; }),
      ],
    };
  });
  const newest = found[months[0]];
  const age = reportAge_(newest.generated_at, today);
  const currency = reportCurrency_(newest.payload, display);
  return {
    rows: rows,
    card: Object.assign(card, {
      sub:      'No longer in the sheet. These figures come from the report generated ' + age.generated_text + '.',
      generated_at: age.generated_at,
      old:      age.old,
      old_text: age.old_text,
      currency_mismatch: currency.mismatch,
      note:     currency.text,
    }),
  };
}

// Net worth at each month end, newest first, as the net-worth report has it:
// what was owned minus what was owed on the last day of the month (the day of
// the sync, for the month it ran in), with the change from the month before.
// Nothing here is worked out again from the accounts: the report is shown as
// it was written, in the currency it was made in. Not shown until a sync has
// written the report. `percent` is the bar's length, against the largest
// figure in the list.
function netWorthMonths_(display, today) {
  const card = { show: false, title: 'Net worth by month', sub: '', label: '', old: false, old_text: '', note: '', rows: [] };
  const byKey = readReports_().byKey;
  const found = Object.prototype.hasOwnProperty.call(byKey, REPORT_NET_WORTH) ? byKey[REPORT_NET_WORTH] : {};
  const months = Object.keys(found).filter(function(period) { return isMonth_(period) && reportAmount_(found[period].payload.net_worth) !== null; }).sort().reverse();
  if (months.length === 0) return card;

  const money = moneyFormatter_();
  const newest = found[months[0]];
  const age = reportAge_(newest.generated_at, today);
  const currency = reportCurrency_(newest.payload, display);
  const worth = function(month) { return reportAmount_(found[month].payload.net_worth); };
  let largest = 0;
  months.forEach(function(month) { largest = Math.max(largest, Math.abs(worth(month))); });
  const rows = months.map(function(month, i) {
    const payload = found[month].payload;
    const code = reportCurrency_(payload, display).code;
    const net = worth(month);
    const previous = i + 1 < months.length ? months[i + 1] : '';
    const change = previous === '' ? null : roundMoney_(net - worth(previous));
    const before = previous === '' ? '' : monthOption_(previous).short_label.slice(0, 3);
    // The month the sync ran in stops at that day.
    const asOf = dayText_(payload.as_of);
    const whole = asOf === '' || new Date(Date.parse(asOf + 'T00:00:00Z') + 86400000).toISOString().slice(0, 7) !== asOf.slice(0, 7);
    const missing = Array.isArray(payload.missing_rates) ? payload.missing_rates.filter(function(code) { return typeof code === 'string' && code !== ''; }) : [];
    return {
      month:       month,
      go:          HOME_GO_WORTH,
      label:       monthOption_(month).short_label + (whole ? '' : ', to ' + shortDay_(asOf).split(' ').slice(0, 2).join(' ')),
      amount:      amountText_(net),
      text:        money(net, code, 0),
      owned_text:  reportAmount_(payload.owned) === null ? '' : money(reportAmount_(payload.owned), code, 0),
      owed_text:   reportAmount_(payload.owed) === null ? '' : money(reportAmount_(payload.owed), code, 0),
      negative:    net < 0,
      percent:     homePercent_(Math.abs(net), largest),
      change:      change === null ? '' : amountText_(change),
      change_text: [change === null ? 'First month recorded' : change === 0 ? 'Same as ' + before : (change > 0 ? '+' : '') + money(change, code, 0) + ' from ' + before,
        missing.length === 0 ? '' : 'no rate for ' + missing.join(', ')].filter(function(part) { return part !== ''; }).join(' \u00b7 '),
    };
  });
  const sub = 'What you owned minus what you owed at each month end, from the report generated ' + age.generated_text + '.';
  return {
    show:     true,
    title:    'Net worth by month',
    sub:      sub,
    // The one fact at the right of the card's head (0.46), and what the card
    // is, behind its disclosure.
    meta:     months.length === 1 ? '' : countText_(months.length, 'month', 'months'),
    how:      screenHow_([sub]),
    // With one month there is nothing to compare: one line says so, and the
    // list starts with the second month.
    single_text: rows.length !== 1 ? '' : rows[0].label + ': ' + rows[0].text + '. The first month recorded; the list starts with the next month end.',
    label:    'Net worth at each month end, newest first',
    old:      age.old,
    old_text: age.old_text,
    note:     currency.text,
    rows:     rows,
  };
}

// Home's figures for each month in `wanted` ({ 'yyyy-MM': true }), from the
// transactions the sheet holds, in one pass: { month: { count, income,
// spending, essential, discretionary, repaid, cards, costRepaid, invested,
// borrowed, left, cardKinds, byCategory } }. Every month asked for is answered, with zeros
// when nothing was recorded in it. This is the one place these figures are
// worked out: Home shows one month of it and Insights several, so the two
// cannot differ. `accountOf` is the accounts by id, `cardLike`
// spendableDebtSubtypes_(); a currency with no rate is remembered in `noRate`
// and its amount left out.
// Count once, for every other debt (a loan, a mortgage): interest or a fee
// added to the debt itself is Spending on the day it is added, and the
// repayment that later covers it would take the same money off Left over a
// second time. So, debt by debt, a month's repayments are Debt repaid only for
// what is over the interest and fees added to that debt in that month; the
// part left out is `costRepaid`. Interest paid from the bank is money that
// left the bank on its own and changes nothing here.
// The sentence under Home's figures when, as shown, they do not make Left
// over. { show, note }; nothing to say when they add up.
function homeRounding_(money, display, income, spending, repaid, invested, left) {
  const shown = function(amount) { return (Number(amount) < 0 ? -1 : 1) * Number(Math.abs(Number(amount)).toFixed(0)); };
  if (display === GOLD_CODE || shown(income) - shown(spending) - shown(repaid) - shown(invested) === shown(left)) return { show: false, note: '' };
  return { show: true, note: 'Each figure above is rounded on its own, so together they can be one away from Left over. To the penny: '
    + money(income, display) + ' \u2212 ' + money(spending, display) + ' \u2212 ' + money(repaid, display) + ' \u2212 ' + money(invested, display) + ' = ' + money(left, display) + '.' };
}

// Adds `amount` to tally[month][id].
function homeTally_(tally, month, id, amount) {
  if (!Object.prototype.hasOwnProperty.call(tally, month)) tally[month] = {};
  tally[month][id] = (Object.prototype.hasOwnProperty.call(tally[month], id) ? tally[month][id] : 0) + amount;
}

function monthSums_(wanted, display, categories, accountOf, cardLike, noRate, keyOf) {
  // An amount in the display currency at the rate on `day`, to the penny; 0
  // (and the currency remembered for the note) when there is no rate.
  const inDisplay = function(amount, accountId, day) {
    const account = Object.prototype.hasOwnProperty.call(accountOf, String(accountId)) ? accountOf[String(accountId)] : null;
    if (account === null) return 0;
    const currency = textOf_(account.currency_code);
    try { return roundMoney_(convert_(Number(amount) || 0, currency, display, day)); }
    catch (error) { if (error.message !== 'no_rate') throw error; noRate[currency] = true; return 0; }
  };

  const sums = {};
  Object.keys(wanted).forEach(function(month) {
    // cardKinds: the kinds of account the card repayments went to (the sentence names them).
    sums[month] = { count: 0, income: 0, spending: 0, essential: 0, discretionary: 0, repaid: 0, cards: 0, costRepaid: 0, invested: 0, borrowed: 0, left: 0, cardKinds: {}, byCategory: {}, repaidTo: {}, costOn: {} };
  });
  liveRows_(readTransactions_()).forEach(function(row) {
    const at = wallTimeText_(row.occurred_at);
    // Insights over days asks for other pieces than months (insights-days.gs).
    const piece = keyOf === undefined ? at.slice(0, 7) : keyOf(at);
    if (!Object.prototype.hasOwnProperty.call(sums, piece)) return;
    const sum = sums[piece];
    sum.count++;
    const key = textOf_(row.subcategory_key);
    const category = Object.prototype.hasOwnProperty.call(categories, key) ? categories[key] : null;
    if (category === null) return;
    const kind = textOf_(category.kind_key);
    const day = at.slice(0, 10);
    if (kind === INCOME_KIND) { sum.income += inDisplay(row.to_amount, row.to_account_id, day); return; }
    if (kind === SPENDING_KIND) {
      const amount = inDisplay(row.from_amount, row.from_account_id, day);
      sum.spending += amount;
      if (textOf_(category.necessity) === HOME_ESSENTIAL) sum.essential += amount;
      if (textOf_(category.necessity) === HOME_DISCRETIONARY) sum.discretionary += amount;
      const categoryKey = textOf_(category.category_key);
      if (!Object.prototype.hasOwnProperty.call(sum.byCategory, categoryKey)) {
        sum.byCategory[categoryKey] = { key: categoryKey, label: textOf_(category.category_value), icon: textOf_(category.icon), tone: SPENDING_KIND, badge: '', amount: 0 };
      }
      sum.byCategory[categoryKey].amount += amount;
      // Interest or a fee added to a debt itself: the repayment covers it later.
      const debt = Object.prototype.hasOwnProperty.call(accountOf, String(row.from_account_id)) ? accountOf[String(row.from_account_id)] : null;
      if (categoryKey === DEBT_COST_CATEGORY && debt !== null && accountTypeKey_(debt) === LIABILITY_TYPE && !isSpendableDebt_(debt, cardLike)) {
        homeTally_(sum.costOn, at.slice(0, 7), String(debt.id), amount);
      }
      return;
    }
    // Money that left the bank for a debt or an investment, and money that
    // came back into the bank from an investment or a lender.
    if (key === HOME_DEBT_REPAYMENT) {
      const amount = inDisplay(row.from_amount, row.from_account_id, day);
      const to = Object.prototype.hasOwnProperty.call(accountOf, String(row.to_account_id)) ? accountOf[String(row.to_account_id)] : null;
      if (isSpendableDebt_(to, cardLike)) { sum.cards += amount; sum.cardKinds[textOf_(to.subtype_key)] = true; }
      else { sum.repaid += amount; homeTally_(sum.repaidTo, at.slice(0, 7), String(row.to_account_id), amount); }
    }
    if (key === HOME_INVEST) sum.invested += inDisplay(row.from_amount, row.from_account_id, day);
    if (key === HOME_WITHDRAW) sum.invested -= inDisplay(row.to_amount, row.to_account_id, day);
    if (key === HOME_BORROWING) sum.borrowed += inDisplay(row.to_amount, row.to_account_id, day);
  });

  // What a month's repayments to a debt paid of the interest and fees added to
  // it that month. The rule is by calendar month whatever the pieces are: cut
  // into days or weeks (Insights over a short period), the interest and the
  // repayment that covered it are often in different pieces, and worked out
  // piece by piece the interest would be counted twice, in Spending and in
  // Debt repaid (0.49). The part taken off is taken from the pieces that hold
  // the repayments, oldest first, so the pieces still add up to the period.
  const pieces = Object.keys(sums).sort();
  const cost = {}, paid = {};
  pieces.forEach(function(piece) {
    [[sums[piece].costOn, cost], [sums[piece].repaidTo, paid]].forEach(function(pair) {
      Object.keys(pair[0]).forEach(function(month) {
        Object.keys(pair[0][month]).forEach(function(id) { homeTally_(pair[1], month, id, pair[0][month][id]); });
      });
    });
  });
  Object.keys(cost).forEach(function(month) {
    Object.keys(cost[month]).forEach(function(id) {
      const repaidThen = Object.prototype.hasOwnProperty.call(paid, month) && Object.prototype.hasOwnProperty.call(paid[month], id) ? paid[month][id] : 0;
      let covered = Math.min(roundMoney_(cost[month][id]), roundMoney_(repaidThen));
      pieces.forEach(function(piece) {
        const here = sums[piece].repaidTo;
        if (!(covered > 0) || !Object.prototype.hasOwnProperty.call(here, month) || !Object.prototype.hasOwnProperty.call(here[month], id)) return;
        const part = Math.min(covered, roundMoney_(here[month][id]));
        sums[piece].costRepaid += part;
        covered = roundMoney_(covered - part);
      });
    });
  });
  Object.keys(sums).forEach(function(month) {
    const sum = sums[month];
    sum.repaid -= sum.costRepaid;
    delete sum.repaidTo; delete sum.costOn;
    ['income', 'spending', 'essential', 'discretionary', 'repaid', 'cards', 'costRepaid', 'invested', 'borrowed'].forEach(function(name) { sum[name] = roundMoney_(sum[name]); });
    // Borrowed money is not income: it is not added here or taken off anywhere.
    sum.left = roundMoney_(sum.income - sum.spending - sum.repaid - sum.invested);
  });
  return sums;
}

// A month is decided by occurred_at as it was written, in its own timezone,
// as on the Transactions screen. Each transaction is converted at the rate on
// its own day and rounded to the penny before it is added, so the figures add
// up exactly: categories to Spending, and Income − Spending − Debt repaid −
// Invested to Left over. Net worth is at today's rate.
// A repayment to a debt that spending can be paid from (a card, buy now pay
// later: spendableDebtSubtypes_) is not Debt repaid and is not taken off Left
// over: what was bought on it was Spending when it was bought. It is added up
// on its own (`cards_paid`) so the screen can say where it went.
// The part of a repayment to any other debt that covered interest and fees
// added to that debt is left out the same way (`cost_repaid`, monthSums_).
function buildHomeView_(month, display, today) {
  const money = moneyFormatter_();
  const categories = categoryIndex_();
  const accountOf = {};
  const accounts = readAccounts_();
  accounts.forEach(function(row) { accountOf[String(row.id)] = row; });

  const noRate = {};
  const wanted = {};
  wanted[month] = true;
  const cardLike = spendableDebtSubtypes_(categories);
  const sums = monthSums_(wanted, display, categories, accountOf, cardLike, noRate)[month];
  const income = sums.income, spending = sums.spending, essential = sums.essential, discretionary = sums.discretionary;
  const repaid = sums.repaid, cards = sums.cards, costRepaid = sums.costRepaid, invested = sums.invested, borrowed = sums.borrowed, count = sums.count;
  const cardKinds = sums.cardKinds, byCategory = sums.byCategory, left = sums.left;

  // Net worth today: the accounts the Accounts screen adds up.
  let netWorth = 0;
  accounts.filter(isActive_).forEach(function(row) {
    if (accountTypeKey_(row) === '') return;   // its subtype was removed from the sheet
    try { netWorth += netWorthContribution_(row, today, display); }
    catch (error) { if (error.message !== 'no_rate') throw error; noRate[textOf_(row.currency_code)] = true; }
  });
  netWorth = roundMoney_(netWorth);
  const noAccount = !accounts.some(isActive_);

  const figure = function(amount) { return { amount: amountText_(amount), text: money(amount, display, 0) }; };
  const iconOf = function(key, fallback) { return Object.prototype.hasOwnProperty.call(categories, key) && textOf_(categories[key].icon) !== '' ? textOf_(categories[key].icon) : fallback; };

  // The bar: how the income was used. A part below zero has no segment; when
  // the month is short the three uses fill the bar between them.
  const parts = [
    { key: 'spending', label: 'Spending',    amount: spending, go: homeGoKind_(SPENDING_KIND) },
    { key: 'debt',     label: 'Debt repaid', amount: repaid,   go: homeGoGroup_(TRANSACTION_GROUP_DEBT) },
    { key: 'invest',   label: 'Invested',    amount: invested, go: homeGoGroup_(TRANSACTION_GROUP_INVEST) },
    { key: 'left',     label: 'Left over',   amount: left,     go: HOME_GO_FLOW },
  ];
  let whole = 0;
  parts.forEach(function(part) { whole += Math.max(0, part.amount); });

  // Where it went: spending by category, then the two transfers that use
  // income. Largest first; nothing at zero or below.
  const rows = Object.keys(byCategory).map(function(key) { return Object.assign(byCategory[key], { go: homeGoGroup_(TRANSACTION_GROUP_CATEGORY + key) }); }).concat([
    { key: HOME_DEBT_REPAYMENT, label: 'Debt repaid', icon: iconOf(HOME_DEBT_REPAYMENT, 'card'), tone: TRANSFER_KIND, badge: 'transfer', amount: repaid, go: homeGoGroup_(TRANSACTION_GROUP_DEBT) },
    { key: HOME_INVEST,         label: 'Invested',    icon: iconOf(HOME_INVEST, 'chart'),        tone: TRANSFER_KIND, badge: 'transfer', amount: invested, go: homeGoGroup_(TRANSACTION_GROUP_INVEST) },
  ]).map(function(row) { row.amount = roundMoney_(row.amount); return row; })
    .filter(function(row) { return row.amount > 0; })
    .sort(function(a, b) { return b.amount - a.amount || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0); });
  const largest = rows.length > 0 ? rows[0].amount : 0;

  const missing = Object.keys(noRate);
  const monthLabel = monthOption_(month).label;
  const earlier = earlierMonths_(display, today);
  // About today, so on this month only: the debt plan (plan-core.gs, 0.91), and what it leaves of Safe to spend.
  const now = month === today.slice(0, 7), recurring = !now || existingSheet_(RECURRING_SHEET) === null ? [] : readRecurring_();
  const plan = now ? debtPlan_(accounts, recurring, planChosen_(), display, today, true) : null;
  // Paid at the end of the month, a month is below zero until then: that is not being short (1.19).
  const toCome = now && left < 0 ? payToCome_(-left, accounts, recurring, display, today, money) : '';
  return {
    month:            month,
    title:            monthLabel,
    // The owner's quotes and their progress: about today, so on this month only (quotes-core.gs, 1.8).
    quotes:           now ? homeQuotes_(plan, accounts, display, today, money) : null,
    // What can be spent before the next pay day: about today, so on this month only (safe-core.gs, 0.90).
    safe:             now ? safeToSpend_(accounts, recurring, display, today, money, plan) : null,
    // The debt plan in one card (plan-home.gs, 0.92).
    debt:             now ? planHomeCard_(plan, accounts, display, today, money) : null,
    display_currency: display,
    count:            count,
    note:             missing.length === 0 ? '' : 'There is no exchange rate for ' + missing.join(', ') + ' on some of these dates, so those amounts are left out. Fetch today\u2019s rates in Settings.',
    // Where that is done, drawn with the sentence when there is one (0.53): Settings, on its Rates section.
    note_link:        ratesLink_(),
    left_over: explained_(Object.assign({
      go:          HOME_GO_FLOW,
      label:       'Left over',
      amount:      amountText_(left),
      text:        money(left, display, 0),
      // Red only when the month is short.
      tone:        left < 0 ? 'neg' : left > 0 ? 'pos' : '',
      status:      left < 0 ? 'short' : left > 0 ? 'surplus' : '',
      status_text: left < 0 ? 'Short this month' : left > 0 ? 'Surplus' : '',
      status_icon: left < 0 ? 'alert' : 'check',
    }, toCome === '' ? {} : { tone: '', status: 'waiting', status_text: toCome, status_icon: 'calendar' }), accounts.length === 0 ? [] : leftOverInfo_(now ? '' : monthLabel)),
    net_worth: explained_({ label: 'Net worth', go: HOME_GO_ACCOUNTS, amount: amountText_(netWorth), text: money(netWorth, display, 0), note: 'all accounts, today' }, netWorthInfo_(accounts)),
    // Nothing to draw a bar from: the sentence takes its place.
    bar: {
      label:      'How the month\u2019s income was used',
      show:       whole > 0,
      // A book with no account yet cannot take a transaction: the one thing to do is to add an account (0.52).
      empty_text: noAccount ? 'There is no account yet. Add your first account, then record what comes in and goes out.'
                : count === 0 ? 'Nothing recorded in ' + monthLabel + ' yet. Add the first transaction to see where the money goes.'
                              : 'No income, spending, repayment or investing recorded in ' + monthLabel + ' yet.',
      add_label:  noAccount ? 'New account' : NEW_TRANSACTION_TITLE,
      // The screen the button opens.
      add_section: noAccount ? 'accounts' : 'add',
      parts:      parts.map(function(part) {
        const percent = homePercent_(Math.max(0, part.amount), whole);
        // `share_text` (0.43): what the legend says beside the name, the part's share of the bar. The amounts are on the tiles and in Left over, so the legend does not say them again.
        return { key: part.key, label: part.label, go: part.go, amount: amountText_(part.amount), text: money(part.amount, display, 0), show: part.amount > 0, percent: percent, share_text: homeBarShare_(part.amount, percent) };
      }),
    },
    // The four figures with the months beside them (home-tiles.gs, 0.56). A rate
    // another month lacks is not this month's to warn about.
    tiles: homeTiles_(month, sums, display, money, function(months) { return monthSums_(months, display, categories, accountOf, cardLike, {}); }),
    essential:     figure(essential),
    discretionary: figure(discretionary),
    // The month was partly funded by debt. Empty text when nothing was borrowed.
    borrowed: {
      amount:  amountText_(borrowed),
      text:    money(borrowed, display, 0),
      warning: borrowed > 0,
      title:   borrowed > 0 ? money(borrowed, display, 0) + ' was borrowed this month.' : '',
      detail:  borrowed > 0 ? 'Borrowed money is a transfer from a debt account, not income, so it is not counted in what is left over.' : '',
    },
    // Paid to cards (and the like): in no figure above. Empty text when nothing
    // was. The sentence names the kinds of account that were paid, by their labels.
    cards_paid: {
      amount: amountText_(cards),
      text:   money(cards, display, 0),
      show:   cards > 0,
      note:   cards > 0 ? money(cards, display, 0) + ' paid to ' + subtypeWords_(cardKinds) + ' is not counted here: what was bought on them is already in Spending.' : '',
    },
    // Repayments that covered interest and fees added to a debt: in Spending,
    // so not in Debt repaid as well. Empty text when there were none.
    cost_repaid: {
      amount: amountText_(costRepaid),
      text:   money(costRepaid, display, 0),
      show:   costRepaid > 0,
      note:   costRepaid > 0 ? money(costRepaid, display, 0) + ' of the repayments paid interest and fees that were added to the debt. That is already in Spending, so it is not in Debt repaid as well.' : '',
    },
    // That sentence is drawn behind the disclosure under the tiles (0.52), as
    // on Budget and Recurring: it explains Debt repaid, and is nothing to act on.
    how: screenHow_([costRepaid > 0 ? money(costRepaid, display, 0) + ' of the repayments paid interest and fees that were added to the debt. That is already in Spending, so it is not in Debt repaid as well.' : '']),
    // The figures are shown to the whole unit, each rounded on its own, so on
    // screen they can be one apart from Left over: the sum is then said to the
    // penny (0.49). Gold keeps its two places and always adds up.
    rounding: homeRounding_(money, display, income, spending, repaid, invested, left),
    where: {
      title: 'Where it went',
      // The sentence in pieces, so the two amounts can stand out.
      split: spending > 0 ? [
        { text: 'Of ' + money(spending, display, 0) + ' spent, ', strong: false },
        { text: money(essential, display, 0), strong: true, go: homeGoGroup_(HOME_ESSENTIAL) },
        { text: ' was essential and ', strong: false },
        { text: money(discretionary, display, 0), strong: true, go: homeGoGroup_(HOME_DISCRETIONARY) },
        { text: ' discretionary.', strong: false },
      ] : [],
      rows: rows.map(function(row) {
        return {
          key:        row.key,
          label:      row.label,
          icon:       row.icon,
          tone:       row.tone,
          badge:      row.badge,
          go:         row.go,
          amount:     amountText_(row.amount),
          text:       money(row.amount, display, 0),
          share_text: homeShare_(row.amount, income),
          bar:        homePercent_(row.amount, largest),
        };
      }),
    },
    // The months before the cut-off, from the report; [] until there are any.
    earlier_months: earlier.rows,
    earlier:        earlier.card,
    // Net worth at each month end, from the report; not shown until there is one.
    worth_by_month: netWorthMonths_(display, today),
  };
}
