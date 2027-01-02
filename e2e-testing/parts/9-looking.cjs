// Insights and Explore: the same book, asked in every way they can be asked.
'use strict';
const assert = require('node:assert/strict');

const BOOK = 'transactions: saving one and starting the next keeps the form open';
const P = '\u00a3', M = '\u2212\u00a3';

module.exports = (steps, me) => {
  const { app, page } = me;

  // What each insight says of a period, worked out by hand from the book.
  const SIX_MONTHS = {
    'Spending by category': [`Spent ${P}5,589`, `Largest ${P}4,000 Housing \u00b7 72%`, `Travel ${P}1,070 19%`, `Food ${P}469 8%`, `Cost of debt ${P}50 <1%`],
    'Income and spending over time': [`Income ${P}12,500`, `Spending ${P}5,589`, `Left over ${P}3,511`, 'Savings rate 55%'],
    'Where the money went': [`Essential ${P}4,455 80%`, `Discretionary ${P}1,134 20%`],
    'By beneficiary': [`${P}5,529`, `Test Friend ${P}60 1%`],
    'Top payees': [`Test Lettings ${P}4,000 72%`, `Test Airline ${P}1,070 19%`, `Test Grocer ${P}405 7%`, `Test Bistro ${P}60 1%`, `No payee recorded ${P}54 <1%`],
    'Net worth over time': [`Net worth ${P}105,971`, `Change +${P}5,266`, `${P}100,705`, `${P}102,345`, `${P}102,905`, `${P}104,525`, `${P}105,995`],
    Debt: [`Owed ${P}5,870`, `Change ${M}180`, `Repaid ${P}200`, `Interest and fees ${P}50`],
  };
  const LAST_MONTH = {
    'Spending by category': [`Spent ${P}1,030`, `Housing ${P}800 78%`, `Food ${P}180 18%`, `Cost of debt ${P}50 5%`],
    'Income and spending over time': [`Income ${P}2,500`, `Spending ${P}1,030`, `Left over ${P}1,070`, 'Savings rate 59%'],
    'What changed': [`+${P}150`, '17%', `+${P}100`, `+${P}50`],
  };
  // Once the two oldest months have left the sheet, what needs each transaction covers the months still in it, and says so.
  const LEFT_THE_SHEET = {
    ...SIX_MONTHS,
    'Where the money went': [`Essential ${P}2,750 71%`, `Discretionary ${P}1,134 29%`, me.monthName(3).replace(/^(...)\S*/, '$1')],
    'By beneficiary': [`${P}3,824`, `Test Friend ${P}60 2%`],
    'Top payees': [`Test Lettings ${P}2,400 62%`, `Test Airline ${P}1,070 28%`, `Test Grocer ${P}300 8%`, `Test Bistro ${P}60 2%`],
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
    await explore({ '#expMeasure': 'Spending', '#expBy': 'Category group', '#expSpan': 'All time' }, [`Spending ${P}5,589`, `Housing 72% ${P}4,000.00`, `Travel 19% ${P}1,070.00`, `Food 8% ${P}469.40`, `Cost of debt <1% ${P}50.00`]);
    await explore({ '#expBy': 'Payee' }, [`Test Lettings 72% ${P}4,000.00`, `Test Airline 19% ${P}1,070.00`, `Test Grocer 7% ${P}405.40`, `Test Bistro 1% ${P}60.00`, `No payee <1% ${P}54.00`]);
    await explore({ '#expBy': 'Beneficiary' }, [`${P}5,529.20`, `Test Friend 1% ${P}60.20`]);
    await explore({ '#expBy': 'Project' }, [`No project 99% ${P}5,529.40`, `Test Holiday Trip 1% ${P}60.00`]);
    await explore({ '#expBy': 'Account' }, [`Test Current 97% ${P}5,419.00`, `Test Card 2% ${P}120.40`, `Test Loan <1% ${P}50.00`]);
    await explore({ '#expBy': 'Month' }, [`35% ${P}1,940.00`, `18% ${P}1,030.40`, `16% ${P}880.00`, `15% ${P}860.00`, `15% ${P}845.00`, `<1% ${P}34.00`]);
  };

  // The year in review, for each calendar year of the book: in January the one just ended opens, and both are there.
  // What was owned and owed as each month ended, `back` months ago (README.md, "The figures"). The first year is measured
  // from the end of its first month with transactions, the next from the December before.
  const WORTH = { 5: 100705, 4: 102345, 3: 102905, 2: 104525, 1: 105994.6, 0: 105970.6 };
  const OWED = { 5: 6050, 4: 6050, 3: 6050, 2: 6050, 1: 5870.4, 0: 5870.4 };
  me.years = async (looking = true) => {
    await me.open('insights');
    await me.pick('#insView', 'Year in review');
    await me.quiet();
    const now = me.today.slice(0, 4), before = String(Number(now) - 1);
    const past = me.month(5).slice(0, 4) === before;
    assert.equal(await page.eval(`document.getElementById('insSpan').selectedOptions[0].textContent.trim()`), past && me.today.slice(5, 7) === '01' ? before : `${now} so far`, 'the year that opens');
    for (const year of past ? [before, now] : [now]) {
      await me.pick('#insSpan', year);
      const months = [5, 4, 3, 2, 1, 0].filter(back => me.month(back).slice(0, 4) === year);
      const to = months[months.length - 1], from = year === now && past ? months[0] + 1 : months[0];
      const income = me.inYear(year, { 5: 2500, 4: 2500, 3: 2500, 2: 2500, 1: 2500 }), spent = me.inYear(year, { 5: 845, 4: 860, 3: 1940, 2: 880, 1: 1030.4, 0: 34 });
      const change = Math.round(WORTH[to] - WORTH[from]);
      await me.shows('#view', [`Income ${me.whole(income)}`, `Spending ${me.whole(spent)}`, `Debt cleared ${me.whole(OWED[from] - OWED[to])}`, `Interest and fees ${me.whole(me.inYear(year, { 1: 50 }))}`,
        ...(from === to ? [] : [`Net worth ${change < 0 ? '\u2212' : '+'}${me.whole(Math.abs(change))}`, `Since the end of ${me.shortMonth(from)}`])]);
      if (looking) await me.look(`insights Year in review ${year === now ? 'so far' : 'the last one'}`);
    }
  };

  steps.add('insights: eight views, for six months and for last month', { needs: [BOOK] }, () => me.insights());

  steps.add('insights: the year in review, for each year there is', { needs: [BOOK] }, () => me.years());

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
    await explore({ '#expMeasure': 'Spending', '#expBy': 'Category group', '#expSpan': 'All time' }, [`${P}5,589`]);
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
    await explore({ '#expSpan': 'All time', '#expOnly': 'Food' }, [`Spending ${P}469`, `${P}405.40`, `${P}60.00`, `${P}4.00`]);
    await me.look('explore, filtered');
    await app.idle();
    await page.click('#expList .row.tap');
    await me.quiet();
    await me.shows('#view', ['Category: Groceries', `Spending ${P}405`, `Test Grocer 100% ${P}405.40`]);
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
    const text_ = await me.text('#budRoot .bud-side');
    // Its strip is the plan (1.20); the month's spending is its two parts, essential and discretionary.
    const parts = ['Essential', 'Discretionary'].map(name => new RegExp(`${name} \\u00a3([\\d,.]+)`).exec(text_)?.[1].replace(',', ''));
    said.Budget = P + Math.round(parts.reduce((total, one) => total + Number(one), 0)).toLocaleString('en-GB');
    await me.open('insights'); await me.pick('#insView', 'Spending by category'); await me.quiet(); await me.pick('#insSpan', 'Last month'); await me.quiet();
    said.Insights = await me.figure('#view .ins-strip', 'Spent ');
    await me.open('explore'); await explore({ '#expMeasure': 'Spending', '#expBy': 'Category group', '#expSpan': 'Last month' }, []);
    await me.quiet();
    said.Explore = /Spending (\u00a3[\d,]+)/.exec(await me.text('#view'))?.[1];
    assert.deepEqual([...new Set(Object.values(said))], [`${P}1,030`], JSON.stringify(said));
  });
};
