// Insights and Explore: the same book, asked in every way they can be asked.
'use strict';
const assert = require('node:assert/strict');

const BOOK = 'transactions: saving one and starting the next keeps the form open';
const P = '\u00a3', M = '\u2212\u00a3';

module.exports = (steps, me) => {
  const { app, page } = me;

  // What each insight says of a period, worked out by hand from the book.
  const SIX_MONTHS = {
    'Spending by category': [`Spent ${P}1,989`, `Largest ${P}1,600 Housing \u00b7 80%`, `Food ${P}339 17%`, `Cost of debt ${P}50 3%`],
    'Income and spending over time': [`Income ${P}5,000`, `Spending ${P}1,989`, `Left over ${P}2,611`, 'Savings rate 60%'],
    'Where the money went': [`Essential ${P}1,925 97%`, `Discretionary ${P}64 3%`],
    'By beneficiary': [`${P}1,929`, `Test Friend ${P}60 3%`],
    'Top payees': [`Test Lettings ${P}1,600 80%`, `Test Grocer ${P}275 14%`, `Test Bistro ${P}60 3%`, `No payee recorded ${P}54 3%`],
    'Net worth over time': [`Net worth ${P}105,971`, `Change +${P}3,066`, `${P}102,905`, `${P}104,525`, `${P}105,995`],
    Debt: [`Owed ${P}5,870`, `Change ${M}180`, `Repaid ${P}200`, `Interest and fees ${P}50`],
  };
  const LAST_MONTH = {
    'Spending by category': [`Spent ${P}1,030`, `Housing ${P}800 78%`, `Food ${P}180 18%`, `Cost of debt ${P}50 5%`],
    'Income and spending over time': [`Income ${P}2,500`, `Spending ${P}1,030`, `Left over ${P}1,070`, 'Savings rate 59%'],
    'What changed': [`+${P}150`, '17%', `+${P}100`, `+${P}50`],
  };
  // Once the oldest month has left the sheet, what needs each transaction covers the months still in it, and says so.
  const LEFT_THE_SHEET = {
    ...SIX_MONTHS,
    'Where the money went': [`Essential ${P}1,880 97%`, `Discretionary ${P}64 3%`, me.monthName(3).replace(/^(...)\S*/, '$1')],
    'By beneficiary': [`${P}1,884`, `Test Friend ${P}60 3%`],
    'Top payees': [`Test Lettings ${P}1,600 82%`, `Test Grocer ${P}230 12%`, `Test Bistro ${P}60 3%`],
  };
  me.insights = async ({ looking = true, synced = false } = {}) => {
    await me.open('insights');
    for (const [span, words] of [['Last 6 months', synced ? LEFT_THE_SHEET : SIX_MONTHS], ['Last month', LAST_MONTH]]) {
      for (const [view, figures] of Object.entries(words)) {
        await me.pick('#insView', view);
        await me.quiet();
        await me.pick('#insSpan', span);
        await me.quiet();
        await me.shows('#view', figures);
        // (A month with nothing in it, once it has left the sheet, is not a missing one.)
        if (synced) assert.doesNotMatch(await me.text('#view'), /No figures for/);
        if (looking) await me.look(`insights ${view} ${span}`);
      }
    }
  };
  const explore = async (choices, figures) => {
    for (const [field, words] of Object.entries(choices)) { await me.pick(field, words); await me.quiet(); }
    await me.shows('#view', figures).catch(error => { throw new Error(`Explore, ${Object.values(choices).join(', ')}: ${error.message}`); });
  };
  me.explore = async () => {
    await me.open('explore');
    await explore({ '#expMeasure': 'Spending', '#expBy': 'Category group', '#expSpan': 'All time' }, [`Spending ${P}1,989`, `Housing 80% ${P}1,600.00`, `Food 17% ${P}339.40`, `Cost of debt 3% ${P}50.00`]);
    await explore({ '#expBy': 'Payee' }, [`Test Lettings 80% ${P}1,600.00`, `Test Grocer 14% ${P}275.40`, `Test Bistro 3% ${P}60.00`, `No payee 3% ${P}54.00`]);
    await explore({ '#expBy': 'Beneficiary' }, [`${P}1,929.20`, `Test Friend 3% ${P}60.20`]);
    await explore({ '#expBy': 'Project' }, [`No project 97% ${P}1,929.40`, `Test Holiday Trip 3% ${P}60.00`]);
    await explore({ '#expBy': 'Account' }, [`Test Current 91% ${P}1,819.00`, `Test Card 6% ${P}120.40`, `Test Loan 3% ${P}50.00`]);
    await explore({ '#expBy': 'Month' }, [`52% ${P}1,030.40`, `44% ${P}880.00`, `2% ${P}45.00`, `2% ${P}34.00`]);
  };

  steps.add('insights: all eight, for six months and for last month', { needs: [BOOK] }, () => me.insights());

  steps.add('explore: by group, payee, beneficiary, project, account and month, of all time', { needs: [BOOK] }, () => me.explore());

  steps.add('explore: last month, money in, money out and the real cost', { needs: [BOOK] }, async () => {
    await me.open('explore');
    await explore({ '#expMeasure': 'Spending', '#expBy': 'Category group', '#expSpan': 'Last month' }, [`Spending ${P}1,030`, `+${P}150`, '17%']);
    await me.look('explore, last month');
    await explore({ '#expMeasure': 'Money in' }, [`Money in ${P}2,500`]);
    await explore({ '#expMeasure': 'Money out' }, [`Money out ${P}1,230`]);
    await explore({ '#expMeasure': 'Real cost' }, [`${M}1,470`]);
  });

  steps.add('explore: a range of dates, a filter, and from a group down to its transactions', { needs: [BOOK] }, async () => {
    await me.open('explore');
    await explore({ '#expMeasure': 'Spending', '#expBy': 'Category group', '#expSpan': 'All time' }, [`${P}1,989`]);
    await me.pick('#expSpan', 'Custom dates');
    await page.locate('#expDates');
    await me.set('#expFrom', me.day(1, 20)); await me.set('#expTo', me.day(1, 1));
    await page.click('#expApply');
    await me.says('#expDatesError', 'From is after To.');
    await me.look('explore, its dates');
    // The first to the ninth of last month: the pay is not spending, the rent and nothing after the ninth is.
    await me.set('#expFrom', me.day(1, 1)); await me.set('#expTo', me.day(1, 2));
    await me.send('#expApply');
    assert.equal(await me.has('#expDates'), false, 'the dates are put away again');
    await me.shows('#view', [`Spending ${P}800 `, /Housing .*\u00a3800\.00/]);
    await me.look('explore, a range of dates');
    await explore({ '#expSpan': 'All time', '#expOnly': 'Food' }, [`Spending ${P}339`, `${P}275.40`, `${P}60.00`, `${P}4.00`]);
    await me.look('explore, filtered');
    await app.idle();
    await page.click('#expList .row.tap');
    await me.quiet();
    await me.shows('#view', ['Category: Groceries', `Spending ${P}275`, `Test Grocer 100% ${P}275.40`]);
    await me.look('explore, one group opened');
  });

  steps.add('the same figure in two places: Home, Transactions, Budget, Insights and Explore agree on last month', { needs: [BOOK] }, async () => {
    const said = {};
    // (Loaded again, Explore has no filter left from the step before.)
    await page.reload(); await app.settled();
    await me.open('home'); await me.showMonth(1); await me.quiet();
    said.Home = /Spending (\u00a3[\d,]+)/.exec(await me.text('#view'))?.[1];
    await me.open('transactions'); await me.quiet();
    said.Transactions = await me.figure('#txRoot', 'out ');
    await me.open('budget'); await me.quiet();
    said.Budget = await me.figure('#budRoot', 'Spent ');
    await me.open('insights'); await me.pick('#insView', 'Spending by category'); await me.quiet(); await me.pick('#insSpan', 'Last month'); await me.quiet();
    said.Insights = await me.figure('#view .ins-strip', 'Spent ');
    await me.open('explore'); await explore({ '#expMeasure': 'Spending', '#expBy': 'Category group', '#expSpan': 'Last month' }, []);
    await me.quiet();
    said.Explore = /Spending (\u00a3[\d,]+)/.exec(await me.text('#view'))?.[1];
    assert.deepEqual([...new Set(Object.values(said))], [`${P}1,030`], JSON.stringify(said));
  });
};
