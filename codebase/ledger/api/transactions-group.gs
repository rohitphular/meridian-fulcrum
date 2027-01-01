// =============================================================================
// LEDGER — Transactions narrowed to what one figure of Home is made of (0.56).
//   `group` on view_transactions and export_transactions is one of:
//     category:<category_key>   a line of Where it went
//     debt                      Debt repaid: repayments to a debt that is not a card
//     invest                    Invested: money invested, and money that came back
//     essential, discretionary  the two halves of Spending
//     project:<id>              everything recorded for a project (0.63)
//     account:<id>              everything that moved money in or out of an account (0.74)
//     payee:<id>                everything with a payee, and with those merged into it (0.93)
//   Each is the rule monthSums_ (home-core.gs) counts that figure by, so the
//   list adds up to the figure that was pressed. Debt repaid is the one figure
//   that is less than its transactions: the part that paid interest already in
//   Spending is taken off it, and the list says so in a sentence.
// =============================================================================

const TRANSACTION_GROUP_DEBT     = 'debt';
const TRANSACTION_GROUP_INVEST   = 'invest';
const TRANSACTION_GROUP_CATEGORY = 'category:';
const TRANSACTION_GROUP_PROJECT  = 'project:';
const TRANSACTION_GROUP_ACCOUNT  = 'account:';
const TRANSACTION_GROUP_PAYEE    = 'payee:';

// The group a request names, or null for none and for one the server does not
// know: { key, label, has(entry), side }. `side` is what the head adds up:
// 'spending' and 'income' as every list does, or the group's own total.
function transactionGroup_(value, context) {
  const key = textOf_(value);
  const subcategory = function(entry) { return textOf_(entry.row.subcategory_key); };
  if (key.indexOf(TRANSACTION_GROUP_CATEGORY) === 0) {
    const wanted = key.slice(TRANSACTION_GROUP_CATEGORY.length);
    const found = Object.keys(context.categories).map(function(sub) { return context.categories[sub]; })
      .filter(function(category) { return textOf_(category.category_key) === wanted; })[0];
    if (wanted === '' || found === undefined) return null;
    return {
      key: key, label: textOf_(found.category_value), side: textOf_(found.kind_key),
      has: function(entry) { return entry.category !== null && textOf_(entry.category.category_key) === wanted; },
    };
  }
  if (key.indexOf(TRANSACTION_GROUP_PROJECT) === 0) {
    const project = findProject_(readProjects_(), key.slice(TRANSACTION_GROUP_PROJECT.length));
    if (project === undefined) return null;
    return { key: key, label: textOf_(project.name), side: '', has: function(entry) { return textOf_(entry.row.project_id) === String(project.id); } };
  }
  if (key.indexOf(TRANSACTION_GROUP_PAYEE) === 0) {
    const id = key.slice(TRANSACTION_GROUP_PAYEE.length);
    const payee = readPayees_().filter(function(row) { return String(row.id) === id; })[0];
    if (payee === undefined) return null;
    return { key: key, label: textOf_(payee.name), side: '', has: function(entry) { return context.payeeIdOf(entry.row) === id; } };
  }
  if (key.indexOf(TRANSACTION_GROUP_ACCOUNT) === 0) {
    const id = key.slice(TRANSACTION_GROUP_ACCOUNT.length);
    const account = context.accountFor(id);
    if (account === null) return null;
    return {
      key: key, label: textOf_(account.name), side: TRANSACTION_GROUP_ACCOUNT, account: account,
      has: function(entry) { return textOf_(entry.row.from_account_id) === id || textOf_(entry.row.to_account_id) === id; },
    };
  }
  if (key === HOME_ESSENTIAL || key === HOME_DISCRETIONARY) {
    return {
      key: key, label: key === HOME_ESSENTIAL ? 'Essential spending' : 'Discretionary spending', side: SPENDING_KIND,
      has: function(entry) { return entry.category !== null && textOf_(entry.category.kind_key) === SPENDING_KIND && textOf_(entry.category.necessity) === key; },
    };
  }
  if (key === TRANSACTION_GROUP_DEBT) {
    const cardLike = spendableDebtSubtypes_(context.categories);
    return {
      key: key, label: 'Debt repaid', side: key,
      has: function(entry) { return subcategory(entry) === HOME_DEBT_REPAYMENT && !isSpendableDebt_(context.accountFor(entry.row.to_account_id), cardLike); },
    };
  }
  if (key === TRANSACTION_GROUP_INVEST) {
    return { key: key, label: 'Invested', side: key, has: function(entry) { return [HOME_INVEST, HOME_WITHDRAW].indexOf(subcategory(entry)) !== -1; } };
  }
  return null;
}

// What the head says after the count: the list's own total. `inDisplay` is the
// list's conversion of one side of an entry (null when there is no rate for that day).
function groupTotalText_(group, rows, context, inDisplay, income, spending) {
  if (group.side === SPENDING_KIND) return 'out ' + context.money(spending, context.display, 0);
  if (group.side === INCOME_KIND) return 'in ' + context.money(income, context.display, 0);
  // An account: what went into it and what came out, transfers among them, in its own currency.
  if (group.side === TRANSACTION_GROUP_ACCOUNT) {
    const id = String(group.account.id), currency = textOf_(group.account.currency_code);
    const moved = function(side) {
      return roundMoney_(rows.reduce(function(sum, entry) { return sum + (textOf_(entry.row[side + '_account_id']) === id ? Number(entry.row[side + '_amount']) || 0 : 0); }, 0));
    };
    return 'in ' + context.money(moved('to'), currency, 0) + ' \u00b7 out ' + context.money(moved('from'), currency, 0);
  }
  let total = 0;
  rows.forEach(function(entry) {
    const back = textOf_(entry.row.subcategory_key) === HOME_WITHDRAW;
    const side = back ? 'to' : 'from';
    if (context.accountFor(entry.row[side + '_account_id']) === null) return;
    const amount = inDisplay(entry, side);
    if (amount !== null) total += back ? -amount : amount;
  });
  const words = { debt: ' repaid', invest: ' invested' };
  return context.money(roundMoney_(total), context.display, 0) + (Object.prototype.hasOwnProperty.call(words, group.side) ? words[group.side] : ' moved');
}

// Why Home's Debt repaid is not what these repayments add up to, in a
// sentence; '' when it is. Only for the whole group: a list narrowed further
// is no longer the figure on Home.
function groupNote_(group, month, context) {
  if (group.key !== TRANSACTION_GROUP_DEBT) return '';
  const wanted = {};
  wanted[month] = true;
  const sums = monthSums_(wanted, context.display, context.categories, context.accountOf, spendableDebtSubtypes_(context.categories), {})[month];
  const money = function(amount, places) { return context.money(amount, context.display, places); };
  return [
    sums.costRepaid > 0 ? money(roundMoney_(sums.repaid + sums.costRepaid)) + ' was repaid. ' + money(sums.costRepaid) + ' of it paid interest and fees already counted in Spending, so Home shows ' + money(sums.repaid, 0) + ' as Debt repaid.' : '',
    sums.cards > 0 ? money(sums.cards, 0) + ' paid to ' + subtypeWords_(sums.cardKinds) + ' is left out: what was bought on them is already in Spending.' : '',
  ].filter(function(part) { return part !== ''; }).join(' ');
}
