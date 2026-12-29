// The money of the sample import files (tests/support/import/, files 1 to 5), worked
// out a second time, from the CSV files alone: plain arithmetic, with none of
// the backend's code. samples-money.e2e.cjs compares it with what the screens
// say after the same files have been imported through the Import screen.
//
// The rules, as README.md states them:
//   - a balance is the opening balance plus everything since;
//   - Income and Spending are the rows of those two types; a transfer or an
//     adjustment is neither;
//   - a repayment to a credit card is counted once: what was bought on the card
//     is Spending already, so the repayment is not Debt repaid;
//   - a repayment to a loan is Debt repaid only for what is over the interest
//     and fees added to that same loan in that month (they are Spending);
//   - Invested is what was moved into an investment account;
//   - Left over = Income − Spending − Debt repaid − Invested;
//   - an amount in another currency is converted at the rate of its own day, or
//     the latest earlier one; a balance at today's;
//   - a shared account counts for your share in what is owned and owed.
//
// The exchange rates are an input (`rates`: [{ day, currency, rate }], each the
// price of one gram of gold in that currency on that day), not worked out here.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const SAMPLES = path.resolve(__dirname, '../../support/import');
const DISPLAY = 'GBP';
const SYMBOLS = { GBP: '\u00a3', INR: '\u20b9' };
// Accounts whose repayments are not Debt repaid: what they were used to buy is already Spending.
const REVOLVING_TYPES = ['Credit Card', 'Buy Now Pay Later'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// A CSV file as rows of cells; a quoted cell may hold commas and doubled quotes.
function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  const source = text.replace(/^\ufeff/, '');
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (quoted) {
      if (c === '"' && source[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && source[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length > 0) { row.push(cell); rows.push(row); }
  return rows.filter(cells => cells.some(value => value.trim() !== ''));
}

// The rows under a header line, each as { column name: value }.
function named(rows) {
  const [header, ...rest] = rows;
  return rest.map(cells => Object.fromEntries(header.map((name, index) => [name.trim(), (cells[index] ?? '').trim()])));
}

const readSample = name => parseCsv(fs.readFileSync(path.join(SAMPLES, name), 'utf8'));
// Money as whole pennies, so that sums are exact.
const pence = text => Math.round(Number(text) * 100);

// "£1,234.50", "−£847", "₹2,21,190.00": `places` is 2 or 0.
function money(amount, currency = DISPLAY, places = 2) {
  const [whole, decimals] = Math.abs(amount).toFixed(places).split('.');
  let grouped;
  if (currency === 'INR' && whole.length > 3) grouped = whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + whole.slice(-3);
  else grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const text = grouped + (decimals === undefined ? '' : '.' + decimals);
  return (amount < 0 && Number(text.replace(/,/g, '')) !== 0 ? '\u2212' : '') + SYMBOLS[currency] + text;
}

// "Tue 1 Dec 2026" for 2026-12-01.
function dayWords(day) {
  const date = new Date(`${day}T00:00:00Z`);
  return `${WEEKDAYS[date.getUTCDay()]} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

// The book after files 1 to 4, and the 13 rows of file 5 that can be imported
// without a person choosing anything. `today` is yyyy-MM-dd.
function sampleBook({ rates, today }) {
  // `amount` of `currency` in the display currency, at the rate of `day` or
  // the latest day before it on which both currencies have a rate.
  const converted = (amount, currency, day) => {
    if (currency === DISPLAY) return amount;
    const on = name => new Map(rates.filter(rate => rate.currency === name && rate.day <= day).map(rate => [rate.day, Number(rate.rate)]));
    const from = on(currency), to = on(DISPLAY);
    const latest = [...from.keys()].filter(key => to.has(key)).sort().pop();
    if (latest === undefined) throw new Error(`samples-book: no exchange rate for ${currency} on or before ${day}`);
    return amount * to.get(latest) / from.get(latest);
  };

  const accounts = named(readSample('1-accounts.csv')).map(row => ({
    name: row.Name, institution: row.Institution, type: row.Type, group: row.Group, currency: row.Currency,
    share: Number(row['Your share (%)'] || 100) / 100, pence: pence(row['Opening balance']),
  }));
  const account = name => {
    const found = accounts.find(entry => entry.name === name);
    if (found === undefined) throw new Error(`samples-book: no account named ${name}`);
    return found;
  };
  const isDebt = entry => entry.group === 'Liabilities';
  const isRevolving = entry => isDebt(entry) && REVOLVING_TYPES.includes(entry.type);

  // Every transaction of the book, the oldest first.
  const entries = [];
  for (const row of named(readSample('4-transactions-all-accounts.csv'))) {
    const amount = pence(row.Amount);
    const entry = { day: row.Date, type: row.Type, group: row['Category group'], category: row.Category, payee: row.Payee, description: row.Description, account: row.Account, who: row.For ?? '', amount, other: row['Other account'], otherAmount: 0 };
    // A transfer names the other account; what arrives there is Other amount when the currencies differ.
    if (row.Type === 'Transfer') entry.otherAmount = (row['Other amount'] === '' ? Math.abs(amount) : pence(row['Other amount'])) * (amount < 0 ? 1 : -1);
    entries.push(entry);
  }

  // File 5 is the bank's own statement of one account: a few lines about the
  // account, then the columns.
  const raw = readSample('5-bank-statement-current-account.csv');
  const statementAccount = raw.find(cells => cells[0] === 'Account')[1];
  const statement = named(raw.slice(raw.findIndex(cells => cells[0] === 'Date' && cells.includes('Money out')))).map(row => {
    const [d, m, y] = row.Date.split('/');
    return { day: `${y}-${m}-${d}`, description: row.Description, amount: row['Money out'] !== '' ? -pence(row['Money out']) : pence(row['Money in']) };
  });
  // A line is recorded already when the account has a transaction of the same
  // day and amount that no earlier line of the statement stands for.
  const free = new Map();
  for (const entry of entries) {
    for (const [name, amount] of [[entry.account, entry.amount], [entry.other, entry.otherAmount]]) {
      if (name === statementAccount) free.set(`${entry.day}|${amount}`, (free.get(`${entry.day}|${amount}`) ?? 0) + 1);
    }
  }
  // A new line can be imported untouched when its description names a payee
  // (the longest name found in it), and that payee's latest transaction was
  // money the same way: it takes that category. Otherwise a person chooses.
  const payees = [...new Set([...named(readSample('2-payees.csv')).map(row => row.Name), ...entries.map(entry => entry.payee)])].filter(name => name !== '').sort((a, b) => b.length - a.length);
  for (const line of statement) {
    const key = `${line.day}|${line.amount}`;
    if ((free.get(key) ?? 0) > 0) { free.set(key, free.get(key) - 1); line.status = 'recorded'; continue; }
    const payee = payees.find(name => line.description.toLowerCase().includes(name.toLowerCase()));
    const last = payee === undefined ? undefined : entries.filter(entry => entry.payee === payee).at(-1);
    const fits = last !== undefined && ((line.amount < 0 && last.type === 'Spending') || (line.amount > 0 && last.type === 'Income'));
    if (!fits) { line.status = 'uncategorised'; continue; }
    line.status = 'ready';
    line.category = last.category;
    entries.push({ day: line.day, type: last.type, group: last.group, category: last.category, payee, description: line.description, account: statementAccount, amount: line.amount, other: '', otherAmount: 0 });
  }

  for (const entry of entries) {
    account(entry.account).pence += entry.amount;
    if (entry.other !== '') account(entry.other).pence += entry.otherAmount;
  }

  // What an account's balance is worth to its owner today, in the display currency.
  const worth = entry => converted(entry.pence / 100, entry.currency, today) * entry.share;
  const groups = {};
  for (const entry of accounts) groups[entry.group] = (groups[entry.group] ?? 0) + worth(entry);
  const netWorth = accounts.reduce((sum, entry) => sum + worth(entry), 0);
  const owed = -accounts.filter(isDebt).reduce((sum, entry) => sum + worth(entry), 0);

  // One month's figures (yyyy-MM), in the display currency.
  const month = key => {
    const rows = entries.filter(entry => entry.day.startsWith(key));
    const inDisplay = (amount, name, day) => converted(Math.abs(amount) / 100, account(name).currency, day);
    const total = type => rows.filter(entry => entry.type === type).reduce((sum, entry) => sum + inDisplay(entry.amount, entry.account, entry.day), 0);
    // A transfer as { from, to, amount }: the account the money left, the one it reached, and what left.
    const moves = rows.filter(entry => entry.type === 'Transfer').map(entry => (entry.amount < 0
      ? { from: account(entry.account), to: account(entry.other), amount: inDisplay(entry.amount, entry.account, entry.day) }
      : { from: account(entry.other), to: account(entry.account), amount: inDisplay(entry.otherAmount, entry.other, entry.day) }));
    let debtRepaid = 0, cardPaid = 0, costRepaid = 0;
    for (const debt of accounts.filter(isDebt)) {
      const repaid = moves.filter(move => move.to === debt && !isDebt(move.from)).reduce((sum, move) => sum + move.amount, 0);
      if (isRevolving(debt)) { cardPaid += repaid; continue; }
      // Interest and fees added to the loan itself this month: Spending recorded on the loan.
      const cost = rows.filter(entry => entry.type === 'Spending' && entry.account === debt.name).reduce((sum, entry) => sum + inDisplay(entry.amount, entry.account, entry.day), 0);
      costRepaid += Math.min(repaid, cost);
      debtRepaid += Math.max(0, repaid - cost);
    }
    const invested = moves.filter(move => move.to.group === 'Investments' && move.from.group !== 'Investments').reduce((sum, move) => sum + move.amount, 0);
    const income = total('Income'), spending = total('Spending');
    return { count: rows.length, income, spending, debtRepaid, invested, cardPaid, costRepaid, leftOver: income - spending - debtRepaid - invested };
  };

  const months = [...new Set(entries.map(entry => entry.day.slice(0, 7)))].sort();
  // Every piece of spending, in the display currency at its own day's rate: what Insights breaks down
  // by category, by payee and by day. `from` and `to` (yyyy-MM-dd, both counted) keep a part of it.
  const spent = (from = '', to = '9999-12-31') => entries.filter(entry => entry.type === 'Spending' && entry.day >= from && entry.day <= to)
    .map(entry => ({ day: entry.day, group: entry.group, category: entry.category, payee: entry.payee, who: entry.who ?? '', amount: converted(Math.abs(entry.amount) / 100, account(entry.account).currency, entry.day) }));
  return { accounts, groups, netWorth, owed, worthOf: worth, statement, statementAccount, months, month, spent, counts: { accounts: accounts.length, payees: named(readSample('2-payees.csv')).length, recurring: named(readSample('3-recurring.csv')).length, transactions: named(readSample('4-transactions-all-accounts.csv')).length } };
}

module.exports = { sampleBook, money, dayWords, parseCsv, SAMPLES };
