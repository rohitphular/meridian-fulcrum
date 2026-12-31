// What has been used is retired or closed, never removed; and comes back.
'use strict';
const assert = require('node:assert/strict');

const BOOK = 'transactions: saving one and starting the next keeps the form open';
const FIGURES = 'the same figure in two places: Home, Transactions, Budget, Insights and Explore agree on last month';

module.exports = (steps, me) => {
  const { page } = me;

  steps.add('projects: a used one is closed and reopened, and keeps what it cost', { needs: [BOOK] }, async () => {
    await me.open('projects');
    await me.row('#proList', 'Test Holiday Trip');
    assert.equal(await page.eval(`[...document.querySelectorAll('#proList button')].some(b => b.getClientRects().length > 0 && b.textContent.trim() === 'Remove')`), false, 'a project in use can be removed');
    await me.rowPress('#proList', 'Test Holiday Trip', 'Close');
    await me.look('project, asked to close');
    if (await me.has('#proList [data-act="yes"]')) await me.send('#proList [data-act="yes"]');
    await me.rowPress('#proRoot', 'Test Holiday Trip', 'Reopen');
    await me.rowPress('#proRoot', 'Test Holiday Trip', 'See what it cost');
    await me.shows('#prpRoot', ['\u00a360']);
  });

  steps.add('beneficiaries: a used one is retired and brought back, and keeps what was spent', { needs: [BOOK] }, async () => {
    await me.open('beneficiaries');
    await me.rowPress('#benList', 'Test Friend', 'Retire');
    await me.look('beneficiary, asked to retire');
    if (await me.has('#benList [data-act="retire-yes"]')) await me.send('#benList [data-act="retire-yes"]');
    await me.row('#benRoot', 'Test Friend');
    await me.shows('#benRoot', ['Retired', '\u00a360.20']);
    await me.send('#benRoot [data-act="restore"]');
    await me.silent('#benRoot', 'Retired');
  });

  steps.add('payees: a used one is retired, and another takes the place of one with transactions', { needs: [BOOK, FIGURES] }, async () => {
    await me.enter({ what: 'Books', amount: '6', from: 'Test Current', payee: 'Test Corner', description: 'Release test corner' });
    me.kept.corner = 6;
    await me.open('payees');
    await me.rowPress('#payList', 'Test Corner', 'Merge into\u2026');
    await me.pick('#payInto', 'Test Bistro');
    await me.look('payee with transactions, asked to merge');
    await me.send('#payList [data-act="merge-yes"]');
    await me.told('Test Corner');
    await me.shows('#payRoot', ['\u00a366.00']);
    await me.open('transactions');
    await me.showMonth(0);
    await me.row('#txList', 'Release test corner');
    await me.shows('#txList', ['Test Bistro']);
    await me.open('payees');
    await me.rowPress('#payList', 'Test Lettings', 'Retire');
    await me.look('payee, asked to retire');
    const yes = '#payList [data-act="retire-yes"], #payList .row-acts button.danger';
    if (await me.has(yes)) await me.send(yes);
    await me.told('Test Lettings');
    await me.open('home');
    await me.showMonth(1);
    await me.shows('#view', ['Spending \u00a31,030']);
    assert.equal(await page.eval('document.title.includes("Home")'), true);
  });
};
