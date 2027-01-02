// The figures of the book on every money screen. Each was worked out by hand: README.md, "The figures", shows how.
'use strict';

// The last of the changes: the book is again as it was entered.
const BOOK = 'transactions: saving one and starting the next keeps the form open';

module.exports = (steps, me) => {
  const { page } = me;

  steps.add('accounts: every balance, each group and net worth', { needs: [BOOK] }, async () => {
    await me.open('accounts');
    await me.shows('#accRoot', ['Net worth today \u00a3105,971', 'Cash & Bank \u00a38,641', 'Investments \u00a3103,200', 'Liabilities \u2212\u00a35,870', '\u00a33,331.00', '\u00a35,300.00', '\u00a310.00', '\u00a33,200.00', '\u00a3200,000.00', '\u2212\u00a370.40', '\u2212\u00a35,800.00', '\u00a35,870.40']);
    await me.look('accounts, with the book');
  });

  // Test Current, last month: 2,500 in; 800, 60, 300, 250, 200 and 100 out.
  steps.add('accounts: Show Transactions lists what went in and out of one account', { needs: [BOOK] }, async () => {
    await me.open('home');
    await me.showMonth(1);
    await me.open('accounts');
    await me.rowPress('#accRoot', 'Test Current', 'Transactions');
    await me.says('#view h1', 'Transactions');
    await me.quiet();
    await me.shows('#txRoot', [/7 transactions \u00b7 in \u00a32,500 \u00b7 out \u00a31,710/, 'Test Current']);
    await me.silent('#txList', 'Interest charged');
    await me.look('transactions of one account');
    await page.click('#txGroupClear');
    await me.quiet();
    await me.shows('#txRoot', [/9 transactions \u00b7 in \u00a32,500 \u00b7 out \u00a31,030/]);
  });

  steps.add('Home: last month, the month before and this one', { needs: [BOOK] }, async () => {
    await me.open('home');
    await me.showMonth(1);
    await me.shows('#view', [me.monthName(1), 'Left over \u00a31,070', 'Net worth \u00a3105,971', 'Income \u00a32,500', 'Spending \u00a31,030', 'Debt repaid \u00a3200', 'Invested \u00a3200', '\u00a3100 paid to credit card accounts is not counted here', 'Of \u00a31,030 spent, \u00a3970 was essential and \u00a360 discretionary', 'Housing \u00a3800', 'Food \u00a3180', 'Cost of debt \u00a350']);
    await me.look('Home, last month');
    await me.showMonth(2);
    await me.shows('#view', ['Left over \u00a31,620', 'Income \u00a32,500', 'Spending \u00a3880', 'Debt repaid \u00a30', 'Invested \u00a30', 'Housing \u00a3800', 'Food \u00a380']);
    await me.showMonth(0);
    await me.shows('#view', ['Left over \u2212\u00a334', 'Income \u00a30', 'Spending \u00a334', 'Of \u00a334 spent, \u00a330 was essential and \u00a34 discretionary']);
    await me.look('Home, this month');
  });

  steps.add('debts: what is owed, and what the debt cost', { needs: [BOOK] }, async () => {
    await me.open('debts');
    // (Debts is about today: the 50 of interest was last month's, and is in what the loan has cost so far.)
    await me.shows('#debtRoot', ['Total owed \u00a35,870', 'Cost of debt']);
    await me.row('#debtRoot', 'Test Card');
    await me.shows('#debtRoot', ['Owed \u00a370.40']);
    await me.row('#debtRoot', 'Test Loan');
    await me.shows('#debtRoot', ['Owed \u00a35,800.00', 'Interest and fees so far \u00a350']);
    await me.look('debts');
  });

  steps.add('payees, beneficiaries and projects: what was spent with, for and on each', { needs: [BOOK] }, async () => {
    await me.open('payees');
    await me.shows('#payRoot', ['Test Lettings', '\u00a34,000.00', '\u00a3405.40', '\u00a360.00', '\u00a31,070.00', '+\u00a312,500.00']);
    await me.look('payees, with the book');
    await me.pick('#payShow', 'By type');
    await me.quiet();
    await me.shows('#payRoot', ['Landlord', '\u00a34,000']);
    await me.look('payees by type');
    await me.pick('#payShow', 'All payees');
    await me.open('beneficiaries');
    await me.shows('#benRoot', ['Test Friend', '\u00a360.20', 'Spent this month \u00a334', `Spent this year ${me.whole(me.inThisYear({ 5: 845, 4: 860, 3: 1940, 2: 880, 1: 1030.4, 0: 34 }))}`, me.pounds(5529.2)]);
    await me.look('beneficiaries, with the book');
    await me.open('projects');
    await me.menu('#proList', 'Test Holiday Trip');
    await page.click('#proList button[data-act="page"]');
    await me.says('#view h1', 'Test Holiday Trip');
    await me.shows('#prpRoot', ['\u00a360']);
    await me.look('a project and what it cost');
  });

  // Groceries over six months: 45 + 60 + 70 + 80 + 120.40 + 30 = 405.40.
  steps.add('links: from a payee, a beneficiary, a project and a category to what was recorded, and back from it', { needs: [BOOK] }, async () => {
    const back = async (list, name) => {
      await page.eval('history.back()');
      await page.waitFor(`document.querySelector('${list} .row.tap.open')?.textContent.includes(${JSON.stringify(name)}) === true`, { message: `Back to the row of ${name}` });
      await me.quiet();
    };
    for (const [section, list, name, words, explore] of [
      ['payees', '#payList', 'Test Grocer', [/6 transactions \u00b7 in \u00a30 \u00b7 out \u00a3405/], true],
      ['beneficiaries', '#benList', 'Test Friend', ['Test Grocer'], true],
      ['projects', '#proList', 'Test Holiday Trip', ['\u00a360'], true],
      ['categories', '#catList', 'Groceries', [/6 transactions \u00b7 in \u00a30 \u00b7 out \u00a3405/], false],
    ]) {
      await me.open(section);
      await me.rowPress(list, name, 'Transactions');
      await me.says('#view h1', 'Transactions');
      await me.shows('#txRoot', [name, ...words]);
      await me.look(`transactions of a ${section}`);
      await back(list, name);
      if (!explore) continue;
      await me.rowPress(list, name, 'Explore');
      await me.says('#view h1', 'Explore');
      await me.shows('#view', [name]);
      await back(list, name);
    }
    // And from a transaction to its payee and its category.
    for (const [go, list, name] of [['payees', '#payList', 'Test Grocer'], ['categories', '#catList', 'Groceries']]) {
      await me.open('home'); await me.open('transactions'); await me.showMonth(1);
      await me.row('#txList', 'Test Grocer');
      await page.click(`#view .row-acts [data-jump^="${go}:"]`);
      await page.waitFor(`document.querySelector('${list} .row.tap.open')?.textContent.includes(${JSON.stringify(name)}) === true`, { message: `the row of ${name}` });
      await me.quiet();
      await me.look(`${name}, from a transaction`);
    }
  });
};
