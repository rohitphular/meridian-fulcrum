// ─────────────────────────────────────────────────────────────────────────────
// LEDGER: what a figure means (1.17): the sentences behind the "i" beside it.
// A figure has one when it is worked out from others, leaves something out, or
// can be taken for another figure; a count or a plain total has none. What is
// about the whole screen stays in the screen's own disclosure (screenHow_), and
// nothing is said in both. Each line must say what the code does: change one
// with the other. No figure is worked out here. Home's Left over and Net worth are
// said again in jobs/views/screens.py, for a month read from Postgres.
// ─────────────────────────────────────────────────────────────────────────────

// The figure with its explanation, as the screens draw it: `info` is
// { label, lines }. With nothing to say the figure is left as it was.
function explained_(figure, lines) {
  const said = lines.filter(function(line) { return textOf_(line) !== ''; });
  // (A figure of a sum starts with its sign: '= Planned surplus'.)
  return said.length === 0 ? figure : Object.assign({}, figure, { info: { label: 'About ' + (figure.label === undefined ? figure.title : figure.label).replace(/^[\u2212=] /, ''), lines: said } });
}

// A strip's figures; without their explanations while nothing is entered (`any` is false): there is nothing to explain.
function explainedIf_(any, figures) {
  return any ? figures : figures.map(function(figure) { const plain = Object.assign({}, figure); delete plain.info; return plain; });
}

// ── Home ─────────────────────────────────────────────────────────────────────

// `state`: { names, before ('pay on 29 Jan'), short, later, into, extra, need ('£1,375', '' for none) }, as safeToSpend_ found them.
function safeInfo_(state) {
  const where = state.names.length === 1 ? state.names[0] : 'your ' + state.names.length + ' everyday accounts';
  const extra = state.extra > 0 ? ', less the extra for debts' : '';
  return [
    state.short ? 'More goes out before ' + state.before + ' than ' + where + ' will hold, so nothing is safe to spend.'
      : state.later || state.into > 0 ? 'The lowest ' + where + ' will hold before ' + state.before + ', once each payment has gone out' + extra + '.'
      : 'What is in ' + where + ' now, less what goes out before ' + state.before + extra + '.',
    'What goes out is what Recurring still expects, and anything entered with a later date. A bill that is in neither is not known here.',
    'Food, travel and other everyday spending are not taken off: they come out of this money.' + (state.need === '' ? '' : ' Your budget has ' + state.need + ' for them until then.'),
    'Planned surplus on Budget is another figure: a plan for the whole month, with all the pay you expect and your budget targets taken off.',
  ];
}

// `extra`: what is set aside for debts each month on top of the repayments.
function debtFreeInfo_(extra) {
  return ['The month the last debt in the plan is paid off, if you go on paying what you pay now' + (extra > 0 ? ' and the extra' : '') + '.',
    'An estimate: new spending on cards and fees are not in it.'];
}

// `monthLabel` when the month is over or still to come, '' when it is this one.
function leftOverInfo_(monthLabel) {
  return ['Income less spending, debt repaid and invested: what is recorded ' + (monthLabel === '' ? 'so far this month' : 'in ' + monthLabel) + '.',
    'Spending is everything bought, from an account or on a card, with interest and fees. Paying a card is not counted again.',
    monthLabel === '' ? 'Pay and bills still to come are not in it. For what you can spend now, see Safe to spend.' : ''];
}

// Home's and Accounts' net worth today; nothing for a book with no account yet.
function netWorthInfo_(accounts) {
  return accounts.length === 0 ? [] : ['Everything you own less everything you owe today, in all your accounts.',
    accounts.some(function(row) { return ownershipOf_(row) < 100; }) ? 'An account you share counts for your part of it.' : ''];
}

// ── Budget and Recurring ─────────────────────────────────────────────────────

// `planned` is budgetPlan_'s: its own sum first, then what it is not.
function plannedInfo_(planned) {
  return [planned.line,
    'It is a plan for the whole month, from all your accounts, whether the money has come yet or not.',
    'It is not money to spend now: that is Safe to spend on Home.', planned.note];
}

function budgetSpentInfo_(monthLabel) {
  return ['Everything bought in ' + monthLabel + ', from an account or on a card, with interest and fees.',
    'Paying off a debt, investing and moving money between your accounts are not spending.'];
}

// `any` is false while nothing is planned to be spent; `over` when bills count for more than the targets.
function budgetInfo_(any, monthLabel, over) {
  return !any ? [] : ['What you plan to spend in ' + monthLabel + ': your targets, added up. A target covers the bills in it, so none is counted twice.',
    over ? 'Bills that are more than their target, or have none, count in full.' : ''];
}

function necessityInfo_() {
  return ['Every subcategory is marked essential (rent, food, bills) or discretionary (what you could go without). Categories shows which.'];
}

// `detail` is what the month's commitments are made of (recurringView_).
function commitmentsInfo_(detail) {
  return ['The month\u2019s ' + detail + '.', 'What is confirmed and what is still to come are both in it. One that is skipped is not.'];
}

function leftAfterInfo_() {
  return ['Expected income less commitments, for the whole month.',
    'Everyday spending is not taken off. Planned surplus on Budget takes off your targets as well.'];
}

// ── Debts ────────────────────────────────────────────────────────────────────

// `debts` are the accounts that are debts.
function totalOwedInfo_(debts) {
  return ['What every debt stands at today' + (debts.some(function(row) { return ownershipOf_(row) < 100; }) ? ', for your part of the ones you share' : '') + '.', 'Interest still to come is not in it.'];
}

// `cards` says what goes to cards and is left out; '' when nothing does.
function monthlyRepaymentsInfo_(cards) {
  return ['The monthly repayments set up on Recurring.', cards === '' ? '' : cards + '.'];
}

function stillToPayInfo_() {
  return ['Every payment to the end, interest included. It is not the settlement figure, which is what it takes to clear them today.',
    'Only debts whose repayment has an end date are in it, so it can be less than Total owed.'];
}

function debtCostInfo_(monthLabel) {
  return ['The interest and fees recorded in ' + monthLabel + '. What a repayment takes off a debt is not a cost.'];
}

// ── Forecast, a project and Explore ──────────────────────────────────────────

function expectedInfo_(last) {
  return ['What your bank and cash accounts hold now, with all that Recurring expects until ' + last + ' and an estimate of everyday spending.',
    'Safe to spend on Home is another figure: only the accounts you spend from, only until pay, and everyday spending not taken off.'];
}

function projectCostInfo_() {
  return ['Everything spent on it, with the interest and fees of its loans, less what it brought in.'];
}

function projectOutInfo_() {
  return ['What you paid: spending, and repayments to a loan or a mortgage.',
    'Interest added to a loan is not paid out until a repayment, so it is in the real cost only. What a repayment takes off the debt itself is not a cost.'];
}

// `key` is the measure that is shown (EXPLORE_MEASURES).
function exploreTotalInfo_(key) {
  return [{ spending: 'Everything spent, from an account or on a card, with the interest and fees added to loans.', in: 'Your income.',
    out: 'What you paid: spending, and repayments to a loan or a mortgage.',
    cost: 'Everything spent, with the interest and fees of loans, less income. It says most about one project.' }[key]];
}

// ── Insights ─────────────────────────────────────────────────────────────────

function insightLeftInfo_() {
  return ['Income less spending, debt repayments and investing.', 'Paying a card is not taken off: what was bought on it is already in Spending.'];
}

function savingsRateInfo_() {
  return ['The part of your income you did not spend.', 'What went to debts and investments counts as kept, so this can be good while little is left over.'];
}

function dailyAverageInfo_() {
  return ['What was spent, divided by the days of the period that have gone by, today included.'];
}

function repaidInfo_() {
  return ['What took the debts down. The part of a repayment that paid interest and fees is in Interest and fees instead.'];
}

function interestInfo_() {
  return ['What the debts cost you. It is part of Spending, not on top of it.'];
}

// `added`: more is owed than at the start.
function debtClearedInfo_(added) {
  return [(added ? 'How much more you owe' : 'How much less you owe') + ' than at the start, cards included. Interest and new borrowing count against what you repaid.'];
}

function netWorthChangeInfo_() {
  return ['How much your net worth changed, not what it is. Net worth is what you own less what you owe.'];
}

function insightNetWorthInfo_() {
  return ['What you owned less what you owed at the end of the period.'];
}
