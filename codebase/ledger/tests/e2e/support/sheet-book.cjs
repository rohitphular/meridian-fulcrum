// The money of a book, worked out a second time from the rows of its sheet:
// plain arithmetic over the tabs as they stand, with none of the backend's
// code. money-walk.e2e.cjs compares it with what the screens say, on the
// sample book and again after every change made through the page.
//
// (samples-book.cjs does the same from the sample CSV files; this one reads
// whatever the sheet holds, so it follows a book as it is changed.)
//
// The rules, as README.md and specification/tasks state them:
//   - a balance is the opening balance, plus what the account received, less
//     what it sent, over the rows that are not deleted;
//   - an investment with a valuation is worth its latest valuation, plus what
//     was paid in and less what was taken out on the days after it;
//   - what is owned and owed (balances, net worth, Total owed) counts for your
//     share of the account; a transaction counts in full;
//   - Income and Spending are the rows of those two kinds; a transfer or an
//     adjustment is neither;
//   - a repayment to a credit card or to buy now pay later is not Debt repaid:
//     what was bought on it is Spending already;
//   - a repayment to a loan or mortgage is Debt repaid only for what is over
//     the interest and fees added to that same debt in that month;
//   - Invested is what was invested less what was withdrawn;
//   - Left over = Income − Spending − Debt repaid − Invested;
//   - an amount in another currency is converted at the rate of its own day,
//     or the latest earlier one; what is held, at today's. A rate is the price
//     of one gram of gold in the currency. Each converted amount is kept to
//     0.01 before it is added to anything.
'use strict';

const REVOLVING = ['credit-card', 'bnpl'];
const COST_OF_DEBT = 'cost-of-debt';

// Every tab of the stand-in's sheet as a list of rows by column name.
function readSheets(runtime) {
  const tabs = {};
  for (const sheet of runtime.sheets) {
    const [header, ...rows] = sheet.rows;
    tabs[sheet.name] = rows.map(row => Object.fromEntries(header.map((name, index) => [name, row[index]])));
  }
  return tabs;
}

const live = rows => (rows ?? []).filter(row => String(row.deleted_at ?? '') === '');
const dayOf = value => String(value).slice(0, 10);
const num = value => (value === '' || value === null || value === undefined ? 0 : Number(value));
const yes = value => value === true || String(value).toLowerCase() === 'true';

// `tabs` is readSheets(); `today` is yyyy-MM-dd; `display` the display currency.
function sheetBook(tabs, { today, display = 'GBP' }) {
  const rates = live(tabs.exchange_rates).map(row => ({ day: dayOf(row.rate_on), currency: String(row.currency_code), rate: Number(row.rate) }));
  // A rate is the price of one gram of gold, so gold itself (XAU) is 1 on every day that has a rate.
  const GOLD = 'XAU';
  const on = (code, day) => new Map(rates.filter(rate => rate.day <= day && (code === GOLD || rate.currency === code)).map(rate => [rate.day, code === GOLD ? 1 : rate.rate]));
  // At the latest day on or before `day` on which both currencies have a rate; null when there is none.
  // Kept to 0.01, as money is (and gold, to 0.01 g): a total is the sum of amounts that were each
  // converted and kept so, which is why a column of converted amounts adds up to its total.
  const converted = (amount, from, day, to = display) => {
    if (from === to) return amount;
    const a = on(from, day), b = on(to, day);
    const latest = [...a.keys()].filter(key => b.has(key)).sort().pop();
    if (latest === undefined) return null;
    const exact = amount * b.get(latest) / a.get(latest);
    return Math.sign(exact) * Math.round(Math.abs(exact) * 100 + 1e-7) / 100;
  };

  // A name is in the list its row belongs to (1.12).
  const byKey = (rows, key) => new Map(live(rows).map(row => [row[key], row]));
  const typeGroups = byKey(tabs.account_type_groups, 'type_key'), catGroups = byKey(tabs.category_groups, 'category_key'), kinds = byKey(tabs.category_kinds, 'kind_key');
  const types = new Map(live(tabs.account_types).map(row => [row.subtype_key, { ...row, type_value: typeGroups.get(row.type_key)?.type_value }]));
  const categories = new Map(live(tabs.categories).map(row => [row.subcategory_key, { ...row, category_value: catGroups.get(row.category_key)?.category_value, kind_value: kinds.get(row.kind_key)?.kind_value }]));
  const accounts = live(tabs.accounts).map(row => ({
    id: row.id, name: String(row.name), subtype: row.subtype_key, type: types.get(row.subtype_key)?.type_key, group: types.get(row.subtype_key)?.type_value,
    currency: String(row.currency_code), share: num(row.ownership_percent === '' ? 100 : row.ownership_percent) / 100, opening: num(row.opening_balance), open: yes(row.is_active),
  }));
  const account = id => accounts.find(entry => entry.id === id);
  const named = name => {
    const found = accounts.find(entry => entry.name === name);
    if (found === undefined) throw new Error(`sheet-book: no account named ${name}`);
    return found;
  };
  const payees = new Map(live(tabs.payees).map(row => [row.id, row]));
  const splits = live(tabs.transaction_beneficiaries);
  // The people spending is for: their names by key, and which of them is "you" (README: spending with no split is yours).
  const persons = live(tabs.beneficiaries ?? []);
  const people = new Map(persons.map(row => [String(row.beneficiary_key), String(row.beneficiary_value)]));
  const self = String(persons.find(row => String(row.relationship_key) === 'self')?.beneficiary_key ?? '');

  const entries = live(tabs.transactions).map(row => {
    const category = categories.get(row.subcategory_key);
    return {
      id: row.id, day: dayOf(row.occurred_at), at: String(row.occurred_at), key: row.subcategory_key, kind: category?.kind_key, category: category?.category_value, categoryKey: category?.category_key,
      subcategory: category?.subcategory_value, necessity: category?.necessity, from: row.from_account_id || '', to: row.to_account_id || '',
      out: num(row.from_amount), in: num(row.to_amount), payee: row.payee_id === '' ? '' : String(payees.get(row.payee_id)?.name ?? ''), payeeId: row.payee_id, description: String(row.description),
    };
  });

  // What an account holds at the end of `day` (all of it, in its own currency).
  const balance = (entry, day = '9999-12-31') => {
    let pence = Math.round(entry.opening * 100);
    for (const row of entries) {
      if (row.day > day) continue;
      if (row.to === entry.id) pence += Math.round(row.in * 100);
      if (row.from === entry.id) pence -= Math.round(row.out * 100);
    }
    return pence / 100;
  };
  // What it is worth: an investment at its latest valuation plus what was paid in, less what was taken
  // out, on the days after it (decision of 0.23: money added since is still there); anything else at its balance.
  const value = entry => {
    const valued = live(tabs.account_valuations).filter(row => row.account_id === entry.id && dayOf(row.valued_on) <= today)
      .sort((a, b) => (dayOf(a.valued_on) < dayOf(b.valued_on) ? -1 : dayOf(a.valued_on) > dayOf(b.valued_on) ? 1 : String(a.created_at) < String(b.created_at) ? -1 : 1));
    if (entry.type !== 'investment' || valued.length === 0) return balance(entry);
    const last = valued.at(-1);
    return (Math.round(num(last.value) * 100) + Math.round(balance(entry) * 100) - Math.round(balance(entry, dayOf(last.valued_on)) * 100)) / 100;
  };
  // For its owner, in the display currency at today's rate.
  const worth = entry => converted(value(entry), entry.currency, today) * entry.share;
  const open = accounts.filter(entry => entry.open);
  const groups = {};
  for (const entry of open) groups[entry.group] = (groups[entry.group] ?? 0) + worth(entry);
  const netWorth = open.reduce((sum, entry) => sum + worth(entry), 0);
  const debts = open.filter(entry => entry.type === 'liability');
  const owed = -debts.reduce((sum, entry) => sum + worth(entry), 0);

  // A row's amount in the display currency at its own day's rate: what left the From account, or for money in, what arrived.
  const amountOf = row => (row.kind === 'income' ? converted(row.in, account(row.to).currency, row.day) : converted(row.out, account(row.from).currency, row.day));
  const sum = list => list.reduce((total, value_) => total + value_, 0);

  // One month's figures (yyyy-MM), or those of the days `from` to `to`.
  const figures = rows => {
    const income = sum(rows.filter(row => row.kind === 'income').map(amountOf));
    const spent = rows.filter(row => row.kind === 'spending');
    const spending = sum(spent.map(amountOf));
    // A repayment repays the debt only above the interest and fees added to it in the same calendar month, whatever
    // days the rows are taken from: a week that holds the interest on one day and the repayment on another counts
    // the interest once, as a month does.
    let debtRepaid = 0, cardPaid = 0, costRepaid = 0;
    for (const debt of accounts.filter(entry => entry.type === 'liability')) {
      for (const key of new Set(rows.map(row => row.day.slice(0, 7)))) {
        const repaid = sum(rows.filter(row => row.key === 'debt-repayment' && row.to === debt.id && row.day.startsWith(key)).map(amountOf));
        if (REVOLVING.includes(debt.subtype)) { cardPaid += repaid; continue; }
        const cost = sum(spent.filter(row => row.from === debt.id && row.day.startsWith(key)).map(amountOf));
        costRepaid += Math.min(repaid, cost);
        debtRepaid += Math.max(0, repaid - cost);
      }
    }
    const invested = sum(rows.filter(row => row.key === 'invest').map(amountOf)) - sum(rows.filter(row => row.key === 'investment-withdrawal').map(amountOf));
    const by = name => {
      const totals = new Map();
      for (const row of spent) totals.set(row[name], (totals.get(row[name]) ?? 0) + amountOf(row));
      return totals;
    };
    // Who it was for: each row's amount by each person's share of it, so a row split between people is counted once.
    // A row with no split recorded is yours. `shared` counts the rows each person has a part of.
    const forPeople = new Map(), shared = new Map();
    for (const row of spent) {
      const parts = splits.filter(one => one.transaction_id === row.id).map(one => [String(one.beneficiary_key), num(one.share_percent)]);
      for (const [key, percent] of parts.length > 0 ? parts : self === '' ? [] : [[self, 100]]) {
        forPeople.set(key, (forPeople.get(key) ?? 0) + amountOf(row) * percent / 100);
        shared.set(key, (shared.get(key) ?? 0) + 1);
      }
    }
    return {
      count: rows.length, income, spending, debtRepaid, invested, cardPaid, costRepaid, leftOver: income - spending - debtRepaid - invested,
      essential: sum(spent.filter(row => row.necessity === 'essential').map(amountOf)), discretionary: sum(spent.filter(row => row.necessity === 'discretionary').map(amountOf)),
      costOfDebt: sum(spent.filter(row => row.categoryKey === COST_OF_DEBT).map(amountOf)),
      byCategory: by('category'), bySubcategory: by('subcategory'), byPayee: by('payee'), people: forPeople, peopleRows: shared,
    };
  };
  const month = key => figures(entries.filter(row => row.day.startsWith(key)));
  const between = (from, to) => figures(entries.filter(row => row.day >= from && row.day <= to));

  // The budget target in force for a subcategory in a month, in the display currency at today's rate; null when none.
  const target = (subcategoryKey, key) => {
    const row = live(tabs.budgets).find(one => one.subcategory_key === subcategoryKey && dayOf(one.start_month).slice(0, 7) <= key && (String(one.end_month) === '' || dayOf(one.end_month).slice(0, 7) >= key));
    return row === undefined ? null : converted(num(row.amount), String(row.currency_code), today);
  };

  // What Recurring expects to be spent in a subcategory in a month, in the display currency at today's rate: one that
  // is on, on each of its days between its start and its end, except a day that was skipped.
  const skips = new Set(live(tabs.recurring_skips ?? []).map(row => `${row.recurring_id} ${dayOf(row.occurs_on ?? row.skipped_on ?? row.date)}`));
  const bills = (subcategoryKey, key) => {
    const last = new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)), 0)).getUTCDate();
    let total = 0;
    for (const row of live(tabs.recurring_transactions)) {
      if (row.subcategory_key !== subcategoryKey || !['true', '1'].includes(String(row.is_active).toLowerCase())) continue;
      for (let n = 1; n <= last; n++) {
        const day = `${key}-${String(n).padStart(2, '0')}`, month = Number(key.slice(5, 7)), from = Number(row.month_of_year);
        if (day < dayOf(row.start_on) || (String(row.end_on) !== '' && day > dayOf(row.end_on)) || skips.has(`${row.id} ${day}`)) continue;
        const weekday = (new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7 + 1, onDay = n === Math.min(Number(row.day_of_month), last);
        const falls = { weekly: weekday === Number(row.day_of_week), monthly: onDay, quarterly: onDay && (month - from + 12) % 3 === 0, yearly: onDay && month === from }[row.frequency];
        if (falls) total += converted(num(row.amount), account(row.from_account_id).currency, today);
      }
    }
    return total;
  };

  // Interest and fees so far on a debt: cost-of-debt spending from the debt itself, or to a payee tied to it.
  const costSoFar = debt => sum(entries.filter(row => row.kind === 'spending' && row.categoryKey === COST_OF_DEBT && (row.from === debt.id || payees.get(row.payeeId)?.linked_account_id === debt.id))
    .map(row => converted(row.out, account(row.from).currency, row.day, debt.currency)));

  const months = [...new Set(entries.map(row => row.day.slice(0, 7)))].sort();
  return { accounts, open, account, named, entries, balance, value, worth, groups, netWorth, owed, debts, month, between, months, target, bills, costSoFar, converted, categories, payees, people };
}

module.exports = { readSheets, sheetBook };
